// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Lms} from "./Lms.sol";

/// Hookit's router on Ink. Every coin trade goes through it.
interface IHookitRouter {
    struct Hop {
        address factory;
        uint256 id;
        uint8 market;
        uint160 sqrtPriceLimitX96;
    }

    function swapExactIn(
        address currencyIn,
        address currencyOut,
        uint256 amountIn,
        uint256 minOut,
        Hop[] calldata hops,
        address recipient,
        address hint,
        uint256 deadline
    ) external payable returns (uint256);
}

interface IHookitFactory {
    function tokenLaunchId(address token) external view returns (uint256);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
}

/// What the owner allows. All amounts are in wei of ETH.
struct Limits {
    uint96 perBuy; // most ETH in one buy
    uint96 perDay; // most ETH spent on buys in one UTC day
    uint96 maxLoss; // buys stop once the writer's booked loss reaches this
    uint16 maxSaleLossBps; // the writer cannot sell further below average cost than this
    uint40 expiry; // the writer can do nothing after this time
}

/// A quantum-safe public key (LMS, see Lms.sol). An empty root means there is no key.
struct QuantumKey {
    bytes16 id;
    bytes32 root;
}

struct Setup {
    address writer;
    string name;
    Limits limits;
    address[] tokens;
    address[] factories;
    QuantumKey writerKey; // the agent signs every trade with this too
    QuantumKey ownerKey; // the owner signs every withdrawal and change with this too
    bytes readerKey; // sealed notes are encrypted to this (X25519 with ML-KEM-768)
}

/// One pen: a small wallet with one owner and one writer (the agent's key).
/// The writer can buy and sell the coins on the owner's list, inside the limits.
/// The writer has no function that sends money anywhere except to Hookit's router,
/// and what the router pays out comes back to this contract.
///
/// Wallet signatures (ECDSA) would fall to a large quantum computer. A pen can therefore ask for a
/// second, hash-based signature: from the writer on every trade, from the owner on everything that
/// moves money out or loosens a limit. Both signatures are needed, so neither key is enough alone.
contract Pen {
    enum Kind {
        Buy,
        Sell,
        OwnerSell
    }

    struct Coin {
        bool listed;
        address factory;
        uint256 launchId;
        uint256 held; // bought through this pen and not sold yet
        uint256 cost; // ETH paid for `held`
    }

    struct Line {
        uint40 at;
        Kind kind;
        address coin;
        uint128 ethAmount;
        uint256 coinAmount;
        int128 result; // profit or loss booked by this line, in wei
        bool quantum; // also signed with a quantum-safe key
        address sealedNote; // contract whose code holds the encrypted note, or zero
        string note; // the writer's reason, in its own words
    }

    struct KeyState {
        bytes16 id;
        uint32 next; // leaves below this are spent
        bytes32 root;
    }

    uint256 public constant MAX_NOTE = 160;
    uint256 public constant MAX_COINS = 24;
    uint256 public constant MAX_SEALED = 2048;
    uint256 public constant READER_KEY_BYTES = 1216;
    uint256 public constant UNLOCK_WAIT = 7 days;

    IHookitRouter public immutable router;
    address public immutable hub;

    address public owner;
    address public writer;
    bool public capped;
    mapping(bytes32 => uint32) private spentLeaves; // of keys that were replaced
    bool private busy;
    bool private unlocked; // true only while asOwner runs
    string public name;
    Limits public limits;

    uint256 public day;
    uint256 public spentToday;
    uint256 public totalBought;
    uint256 public totalSold;
    int256 public booked; // the writer's booked result over all its sells

    KeyState public writerKey;
    KeyState public ownerKey;
    uint256 public unlockAt; // when the owner's key can be removed without it; zero if not asked
    address public readerKeyAt;

    address[] private coinList;
    mapping(address => Coin) public coins;
    Line[] private ledger;

    event Wrote(uint256 indexed line, Kind kind, address indexed coin, uint256 ethAmount, uint256 coinAmount, int256 result, string note);
    event LimitsSet(Limits limits);
    event CoinSet(address indexed coin, bool listed);
    event CapSet(bool capped);
    event Withdrawn(address indexed coin, uint256 amount, address indexed to);
    event KeySet(bool indexed ofOwner, bytes16 id, bytes32 root);
    event UnlockAsked(uint256 at);
    event UnlockCancelled();

    error NotOwner();
    error NotWriter();
    error OnlyHub();
    error Busy();
    error Capped();
    error Expired();
    error CoinNotListed();
    error NotAHookitCoin();
    error TooManyCoins();
    error OverPerBuy();
    error OverPerDay();
    error LossLimitReached();
    error SaleTooFarBelowCost(uint256 got, uint256 floor);
    error NeedsMinOut();
    error NeedsNote();
    error BadLimits();
    error ZeroAmount();
    error TransferFailed();
    error QuantumLocked();
    error QuantumKeyMissing();
    error QuantumLeafSpent();
    error QuantumSignatureWrong();
    error QuantumTooLate();
    error BadQuantumKey();
    error BadSealedNote();
    error UnlockNotReady();

    /// The owner's wallet, and the owner's quantum-safe key if one is set.
    modifier onlyOwner() {
        _checkOwner();
        _;
    }

    /// The owner's wallet alone. Only for actions that stop the writer.
    modifier onlyOwnerWallet() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier oneAtATime() {
        if (busy) revert Busy();
        busy = true;
        _;
        busy = false;
    }

    constructor(IHookitRouter router_) {
        router = router_;
        hub = msg.sender;
        owner = address(0xdead); // the template itself can never be used
    }

    receive() external payable {}

    function open(address owner_, Setup calldata s) external {
        if (msg.sender != hub || owner != address(0)) revert OnlyHub();
        owner = owner_;
        writer = s.writer;
        name = s.name;
        _setLimits(s.limits);
        for (uint256 i; i < s.tokens.length; ++i) _list(s.tokens[i], s.factories[i]);
        _setKey(writerKey, s.writerKey, false);
        _setKey(ownerKey, s.ownerKey, true);
        _setReader(s.readerKey);
    }

    // ───────────────────────────── writer ─────────────────────────────

    /// `sealedNote` may be empty. `quantumSig` is needed when the pen has a writer key.
    function buy(
        address coin,
        uint256 ethIn,
        uint256 minOut,
        uint256 deadline,
        string calldata note,
        bytes calldata sealedNote,
        bytes calldata quantumSig
    ) external oneAtATime returns (uint256 got) {
        _checkWriter(note);
        _signedTrade(Kind.Buy, coin, ethIn, minOut, deadline, note, sealedNote, quantumSig);
        Coin storage c = coins[coin];
        if (!c.listed) revert CoinNotListed();
        if (ethIn == 0) revert ZeroAmount();
        if (minOut == 0) revert NeedsMinOut();
        if (ethIn > limits.perBuy) revert OverPerBuy();
        if (booked < 0 && uint256(-booked) >= limits.maxLoss) revert LossLimitReached();
        uint256 today = block.timestamp / 1 days;
        if (today != day) {
            day = today;
            spentToday = 0;
        }
        if (spentToday + ethIn > limits.perDay) revert OverPerDay();
        spentToday += ethIn;

        uint256 before = IERC20(coin).balanceOf(address(this));
        router.swapExactIn{value: ethIn}(
            address(0), coin, ethIn, minOut, _hop(c), address(this), address(this), deadline
        );
        got = IERC20(coin).balanceOf(address(this)) - before;
        if (got < minOut) revert NeedsMinOut();

        c.held += got;
        c.cost += ethIn;
        totalBought += ethIn;
        _write(Kind.Buy, coin, ethIn, got, 0, note, sealedNote);
    }

    /// The writer sells inside the limits. The owner can sell at any time, at any price.
    function sell(
        address coin,
        uint256 amount,
        uint256 minOut,
        uint256 deadline,
        string calldata note,
        bytes calldata sealedNote,
        bytes calldata quantumSig
    ) external oneAtATime returns (uint256 got) {
        bool byOwner = msg.sender == owner;
        if (byOwner) {
            _checkOwner();
            if (bytes(note).length > MAX_NOTE) revert NeedsNote();
        } else {
            _checkWriter(note);
            _signedTrade(Kind.Sell, coin, amount, minOut, deadline, note, sealedNote, quantumSig);
        }
        Coin storage c = coins[coin];
        if (c.factory == address(0)) revert CoinNotListed();
        if (amount == 0) revert ZeroAmount();
        if (minOut == 0) revert NeedsMinOut();

        uint256 before = address(this).balance;
        _approve(coin, amount);
        router.swapExactIn(coin, address(0), amount, minOut, _hop(c), address(this), address(this), deadline);
        _approve(coin, 0);
        got = address(this).balance - before;
        if (got < minOut) revert NeedsMinOut();

        uint256 cost = _release(c, amount);
        if (!byOwner) {
            uint256 floor = cost * (10_000 - limits.maxSaleLossBps) / 10_000;
            if (got < floor) revert SaleTooFarBelowCost(got, floor);
        }
        int256 result = int256(got) - int256(cost);
        if (!byOwner) {
            totalSold += got;
            booked += result;
        }
        _write(byOwner ? Kind.OwnerSell : Kind.Sell, coin, got, amount, result, note, sealedNote);
    }

    // ───────────────────────────── owner ─────────────────────────────

    /// Runs one owner function after checking the owner's quantum-safe signature over it.
    function asOwner(bytes calldata data, uint256 deadline, bytes calldata quantumSig) external onlyOwnerWallet {
        if (unlocked) revert Busy();
        if (ownerKey.root == 0) revert QuantumKeyMissing();
        if (block.timestamp > deadline) revert QuantumTooLate();
        _spendLeaf(
            ownerKey,
            keccak256(abi.encode("INKgentic owner v1", block.chainid, address(this), keccak256(data), deadline)),
            quantumSig
        );
        unlocked = true;
        (bool ok, bytes memory ret) = address(this).delegatecall(data);
        unlocked = false;
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    /// An empty key takes the lock off. The first lock needs only the wallet.
    function setOwnerKey(QuantumKey calldata k) external onlyOwner {
        _setKey(ownerKey, k, true);
        unlockAt = 0;
    }

    function setWriterKey(QuantumKey calldata k) external onlyOwner {
        _setKey(writerKey, k, false);
    }

    function setReaderKey(bytes calldata k) external onlyOwner {
        _setReader(k);
    }

    /// For an owner who lost the recovery code. The wait gives the holder of the code time to object.
    function askUnlock() external onlyOwnerWallet {
        if (ownerKey.root == 0) revert QuantumKeyMissing();
        if (unlockAt != 0) revert UnlockNotReady();
        unlockAt = block.timestamp + UNLOCK_WAIT;
        emit UnlockAsked(unlockAt);
    }

    function cancelUnlock() external onlyOwner {
        unlockAt = 0;
        emit UnlockCancelled();
    }

    function finishUnlock() external onlyOwnerWallet {
        if (unlockAt == 0 || block.timestamp < unlockAt) revert UnlockNotReady();
        unlockAt = 0;
        _setKey(ownerKey, QuantumKey(0, 0), true);
    }

    function setLimits(Limits calldata limits_) external onlyOwner {
        _setLimits(limits_);
    }

    function listCoin(address coin, address factory) external onlyOwner {
        _list(coin, factory);
    }

    /// The writer can no longer buy this coin. It can still sell what the pen holds.
    function unlistCoin(address coin) external onlyOwnerWallet {
        if (coins[coin].factory == address(0)) revert CoinNotListed();
        coins[coin].listed = false;
        emit CoinSet(coin, false);
    }

    /// Cap on: the writer can do nothing at all. Needs only the wallet, so it is quick in an emergency.
    function capOn() public onlyOwnerWallet {
        capped = true;
        emit CapSet(true);
    }

    function capOff() external onlyOwner {
        capped = false;
        emit CapSet(false);
    }

    /// Stop the writer and take all ETH out, in one transaction.
    function capAndEmpty(address to) external onlyOwner {
        capOn();
        withdraw(address(this).balance, to);
    }

    /// `to` lets an owner whose wallet key is at risk send the money to a fresh wallet.
    function withdraw(uint256 amount, address to) public onlyOwner oneAtATime {
        if (to == address(0)) revert TransferFailed();
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(address(0), amount, to);
    }

    /// Works for any token, also one that is not on the list, such as an airdrop.
    function withdrawCoin(address coin, uint256 amount, address to) external onlyOwner oneAtATime {
        if (to == address(0)) revert TransferFailed();
        _release(coins[coin], amount);
        _call(coin, abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        emit Withdrawn(coin, amount, to);
    }

    // ───────────────────────────── views ─────────────────────────────

    struct CoinView {
        address coin;
        bool listed;
        address factory;
        uint256 launchId;
        uint256 held;
        uint256 cost;
        uint256 balance;
    }

    struct Snapshot {
        address owner;
        address writer;
        string name;
        bool capped;
        Limits limits;
        uint256 ethBalance;
        uint256 leftToday;
        uint256 totalBought;
        uint256 totalSold;
        int256 booked;
        uint256 lineCount;
        KeyState writerKey;
        KeyState ownerKey;
        uint256 unlockAt;
        address readerKeyAt;
        CoinView[] coins;
    }

    function snapshot() external view returns (Snapshot memory s) {
        s.owner = owner;
        s.writer = writer;
        s.name = name;
        s.capped = capped;
        s.limits = limits;
        s.ethBalance = address(this).balance;
        uint256 used = block.timestamp / 1 days == day ? spentToday : 0;
        s.leftToday = used >= limits.perDay ? 0 : limits.perDay - used;
        s.totalBought = totalBought;
        s.totalSold = totalSold;
        s.booked = booked;
        s.lineCount = ledger.length;
        s.writerKey = writerKey;
        s.ownerKey = ownerKey;
        s.unlockAt = unlockAt;
        s.readerKeyAt = readerKeyAt;
        s.coins = new CoinView[](coinList.length);
        for (uint256 i; i < coinList.length; ++i) {
            address a = coinList[i];
            Coin storage c = coins[a];
            s.coins[i] = CoinView(a, c.listed, c.factory, c.launchId, c.held, c.cost, IERC20(a).balanceOf(address(this)));
        }
    }

    /// Ledger lines, newest first.
    function lines(uint256 skip, uint256 take) external view returns (Line[] memory out) {
        uint256 n = ledger.length;
        if (skip >= n) return out;
        uint256 left = n - skip;
        if (take > left) take = left;
        out = new Line[](take);
        for (uint256 i; i < take; ++i) out[i] = ledger[left - 1 - i];
    }

    // ──────────────────────────── internal ────────────────────────────

    function _checkOwner() private view {
        if (msg.sender != owner) revert NotOwner();
        if (ownerKey.root != 0 && !unlocked) revert QuantumLocked();
    }

    /// The signature covers the whole trade, so nobody can reuse it for another one.
    function _signedTrade(
        Kind kind,
        address coin,
        uint256 amount,
        uint256 minOut,
        uint256 deadline,
        string calldata note,
        bytes calldata sealedNote,
        bytes calldata quantumSig
    ) private {
        if (writerKey.root == 0) return;
        bytes32 digest = keccak256(
            abi.encode(
                "INKgentic trade v1",
                block.chainid,
                address(this),
                uint256(kind),
                coin,
                amount,
                minOut,
                deadline,
                keccak256(bytes(note)),
                keccak256(sealedNote)
            )
        );
        _spendLeaf(writerKey, digest, quantumSig);
    }

    /// Each leaf signs once. Leaves may be skipped, never taken again.
    function _spendLeaf(KeyState storage k, bytes32 digest, bytes calldata sig) private {
        uint256 leaf = Lms.leafOf(sig);
        if (leaf < k.next) revert QuantumLeafSpent();
        if (!Lms.verify(k.id, k.root, abi.encodePacked(digest), sig)) revert QuantumSignatureWrong();
        k.next = uint32(leaf + 1);
    }

    function _setKey(KeyState storage k, QuantumKey memory n, bool ofOwner) private {
        if ((n.root == 0) != (n.id == 0)) revert BadQuantumKey();
        // putting an old key back must not make its spent leaves usable again
        spentLeaves[k.root] = k.next;
        k.id = n.id;
        k.root = n.root;
        k.next = n.root == 0 ? 0 : spentLeaves[n.root];
        emit KeySet(ofOwner, n.id, n.root);
    }

    function _setReader(bytes calldata k) private {
        if (k.length != 0 && k.length != READER_KEY_BYTES) revert BadQuantumKey();
        readerKeyAt = k.length == 0 ? address(0) : _store(k);
    }

    /// Keeps bytes as the code of a tiny contract: cheaper than storage, and any node can read it.
    function _store(bytes calldata data) private returns (address at) {
        bytes memory code = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df300", data);
        assembly {
            at := create(0, add(code, 32), mload(code))
        }
        if (at == address(0)) revert BadSealedNote();
    }

    function _checkWriter(string calldata note) private view {
        if (msg.sender != writer) revert NotWriter();
        if (capped) revert Capped();
        if (block.timestamp > limits.expiry) revert Expired();
        uint256 n = bytes(note).length;
        if (n == 0 || n > MAX_NOTE) revert NeedsNote();
    }

    function _setLimits(Limits calldata l) private {
        if (l.perBuy == 0 || l.perBuy > l.perDay || l.maxSaleLossBps > 10_000) revert BadLimits();
        limits = l;
        emit LimitsSet(l);
    }

    function _list(address coin, address factory) private {
        uint256 id = IHookitFactory(factory).tokenLaunchId(coin);
        if (id == 0) revert NotAHookitCoin();
        Coin storage c = coins[coin];
        if (c.factory == address(0)) {
            if (coinList.length == MAX_COINS) revert TooManyCoins();
            coinList.push(coin);
        }
        c.listed = true;
        c.factory = factory;
        c.launchId = id;
        emit CoinSet(coin, true);
    }

    /// Takes `amount` out of the tracked holding and returns its share of the cost.
    /// Coins that were sent in, not bought, have no cost.
    function _release(Coin storage c, uint256 amount) private returns (uint256 cost) {
        if (c.held == 0) return 0;
        if (amount >= c.held) {
            cost = c.cost;
            c.held = 0;
            c.cost = 0;
        } else {
            cost = c.cost * amount / c.held;
            c.held -= amount;
            c.cost -= cost;
        }
    }

    function _hop(Coin storage c) private view returns (IHookitRouter.Hop[] memory hops) {
        hops = new IHookitRouter.Hop[](1);
        hops[0] = IHookitRouter.Hop(c.factory, c.launchId, 0, 0);
    }

    function _write(
        Kind kind,
        address coin,
        uint256 ethAmount,
        uint256 coinAmount,
        int256 result,
        string calldata note,
        bytes calldata sealedNote
    ) private {
        if (sealedNote.length > MAX_SEALED) revert BadSealedNote();
        Line storage l = ledger.push();
        l.at = uint40(block.timestamp);
        l.kind = kind;
        l.coin = coin;
        l.ethAmount = uint128(ethAmount);
        l.coinAmount = coinAmount;
        l.result = int128(result);
        l.quantum = kind == Kind.OwnerSell ? unlocked : writerKey.root != 0;
        if (sealedNote.length != 0) l.sealedNote = _store(sealedNote);
        l.note = note;
        emit Wrote(ledger.length - 1, kind, coin, ethAmount, coinAmount, result, note);
    }

    function _approve(address coin, uint256 amount) private {
        _call(coin, abi.encodeWithSignature("approve(address,uint256)", address(router), amount));
    }

    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || token.code.length == 0 || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}

/// Opens pens and remembers them. No owner, no fee, no way to reach a pen after it is open.
contract Inkgentic {
    address public immutable template;
    address[] private pens;
    mapping(address => address[]) private byOwner;
    mapping(address => address[]) private byWriter;

    event Opened(address indexed pen, address indexed owner, address indexed writer, string name);

    error BadInput();
    error FundingFailed();

    constructor(IHookitRouter router) {
        template = address(new Pen(router));
    }

    function openPen(Setup calldata s) external payable returns (address pen) {
        if (
            s.writer == address(0) || s.writer == msg.sender || s.tokens.length != s.factories.length
                || bytes(s.name).length == 0 || bytes(s.name).length > 40
        ) revert BadInput();
        pen = _clone(template);
        Pen(payable(pen)).open(msg.sender, s);
        pens.push(pen);
        byOwner[msg.sender].push(pen);
        byWriter[s.writer].push(pen);
        if (msg.value != 0) {
            (bool ok,) = pen.call{value: msg.value}("");
            if (!ok) revert FundingFailed();
        }
        emit Opened(pen, msg.sender, s.writer, s.name);
    }

    function pensOf(address owner) external view returns (address[] memory) {
        return byOwner[owner];
    }

    function pensWrittenBy(address writer) external view returns (address[] memory) {
        return byWriter[writer];
    }

    function count() external view returns (uint256) {
        return pens.length;
    }

    /// Newest first.
    function latest(uint256 skip, uint256 take) external view returns (address[] memory out) {
        uint256 n = pens.length;
        if (skip >= n) return out;
        uint256 left = n - skip;
        if (take > left) take = left;
        out = new address[](take);
        for (uint256 i; i < take; ++i) out[i] = pens[left - 1 - i];
    }

    /// EIP-1167 minimal clone.
    function _clone(address target) private returns (address made) {
        bytes memory code =
            abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", target, hex"5af43d82803e903d91602b57fd5bf3");
        assembly {
            made := create(0, add(code, 0x20), mload(code))
        }
        if (made == address(0)) revert FundingFailed();
    }
}
