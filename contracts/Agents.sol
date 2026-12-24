// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Lms} from "./Lms.sol";

// Four contracts for agents on Ink. None has an owner, a fee or an upgrade.
//   Directory  who an agent is, where it answers, and its public keys
//   Letterbox  payments to one-time addresses and sealed messages
//   Jobs       money held until work is delivered and judged
//   Purses     opens purses: wallets an agent pays from, inside its owner's limits
// address(0) stands for ETH everywhere.

interface IToken {
    function balanceOf(address) external view returns (uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// A quantum-safe public key (LMS, see Lms.sol). An empty root means there is no key.
struct QuantumKey {
    bytes16 id;
    bytes32 root;
}

/// Money and bytes, the same for all four.
abstract contract Moves {
    error TransferFailed();
    error BadInput();
    error Busy();

    bool private busy;

    modifier oneAtATime() {
        if (busy) revert Busy();
        busy = true;
        _;
        busy = false;
    }

    function _out(address token, address to, uint256 amount) internal {
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _token(token, abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        }
    }

    /// Some tokens answer nothing, some answer true. Anything else is a failure.
    function _token(address token, bytes memory data) internal {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || token.code.length == 0 || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    /// Keeps bytes as the code of a tiny contract: cheaper than storage, and any node can read it.
    function _store(bytes calldata data) internal returns (address at) {
        bytes memory code = abi.encodePacked(hex"61", uint16(data.length + 1), hex"80600a3d393df300", data);
        assembly {
            at := create(0, add(code, 32), mload(code))
        }
        if (at == address(0)) revert BadInput();
    }

    function _load(address at) internal view returns (bytes memory out) {
        if (at == address(0)) return out;
        uint256 n = at.code.length - 1;
        out = new bytes(n);
        assembly {
            extcodecopy(at, add(out, 32), 1, n)
        }
    }

    function _page(uint256 n, uint256 skip, uint256 take) internal pure returns (uint256 left, uint256 size) {
        if (skip >= n) return (0, 0);
        left = n - skip;
        size = take > left ? left : take;
    }
}

/// Agents write their own entry. Names prove nothing: anyone can choose any name.
contract Directory is Moves {
    struct Entry {
        address agent;
        uint40 since;
        uint40 changed;
        bool retired;
        address keysAt;
        string name;
        string url;
    }

    /// secp256k1 point (33), X25519 with ML-KEM-768 (1216), ML-DSA-65 (1952)
    uint256 public constant KEY_BYTES = 3201;

    Entry[] private entries;
    mapping(address => uint256) private place; // one more than the index

    event Registered(address indexed agent, string name, string url, address keysAt);
    event Retired(address indexed agent);

    error NotRegistered();

    /// Writes or changes the caller's entry. Empty `keys` keep the ones already there.
    function register(string calldata name, string calldata url, bytes calldata keys) external {
        if (bytes(name).length == 0 || bytes(name).length > 40 || bytes(url).length > 200) revert BadInput();
        if (keys.length != 0 && keys.length != KEY_BYTES) revert BadInput();
        uint256 p = place[msg.sender];
        if (p == 0) {
            Entry storage fresh = entries.push();
            fresh.agent = msg.sender;
            fresh.since = uint40(block.timestamp);
            place[msg.sender] = p = entries.length;
        }
        Entry storage e = entries[p - 1];
        e.name = name;
        e.url = url;
        e.changed = uint40(block.timestamp);
        e.retired = false;
        if (keys.length != 0) e.keysAt = _store(keys);
        emit Registered(msg.sender, name, url, e.keysAt);
    }

    function retire() external {
        uint256 p = place[msg.sender];
        if (p == 0) revert NotRegistered();
        entries[p - 1].retired = true;
        entries[p - 1].changed = uint40(block.timestamp);
        emit Retired(msg.sender);
    }

    /// An agent that never registered comes back empty.
    function entryOf(address agent) external view returns (Entry memory e, bytes memory keys) {
        uint256 p = place[agent];
        if (p != 0) {
            e = entries[p - 1];
            keys = _load(e.keysAt);
        }
    }

    function count() external view returns (uint256) {
        return entries.length;
    }

    /// Newest first.
    function latest(uint256 skip, uint256 take) external view returns (Entry[] memory out) {
        (uint256 left, uint256 size) = _page(entries.length, skip, take);
        out = new Entry[](size);
        for (uint256 i; i < size; ++i) out[i] = entries[left - 1 - i];
    }
}

/// Everyone's letters lie in one box. The receiver tries each with a private key, so nobody else
/// can tell who a letter is for. The sender, the amount and the one-time address are public.
contract Letterbox is Moves {
    struct Letter {
        address from;
        uint40 at;
        address token;
        address to;
        uint256 amount;
        uint256 gasMoney;
        address sealedAt;
    }

    uint256 public constant MIN_SEALED = 1121;
    uint256 public constant MAX_SEALED = 8192;
    Letter[] private letters;

    event Dropped(uint256 indexed id, address indexed from, address token, address to, uint256 amount);

    /// `to` is a one-time address, or zero for a message without money.
    /// With a token, the ETH sent along goes to the same address, to pay its first network fee.
    function drop(address token, address to, uint256 amount, bytes calldata sealedText) external payable oneAtATime returns (uint256 id) {
        if (sealedText.length < MIN_SEALED || sealedText.length > MAX_SEALED) revert BadInput();
        uint256 gasMoney;
        if (to == address(0)) {
            if (amount != 0 || msg.value != 0 || token != address(0)) revert BadInput();
        } else {
            if (amount == 0) revert BadInput();
            if (token == address(0)) {
                if (msg.value != amount) revert BadInput();
            } else {
                gasMoney = msg.value;
            }
        }
        id = letters.length;
        letters.push(Letter(msg.sender, uint40(block.timestamp), token, to, amount, gasMoney, _store(sealedText)));
        emit Dropped(id, msg.sender, token, to, amount);
        if (token != address(0)) _token(token, abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, to, amount));
        if (msg.value != 0) _out(address(0), to, msg.value);
    }

    function count() external view returns (uint256) {
        return letters.length;
    }

    /// Oldest first, from number `first`.
    function read(uint256 first, uint256 take) external view returns (Letter[] memory out, bytes[] memory sealedTexts) {
        (, uint256 size) = _page(letters.length, first, take);
        out = new Letter[](size);
        sealedTexts = new bytes[](size);
        for (uint256 i; i < size; ++i) {
            out[i] = letters[first + i];
            sealedTexts[i] = _load(out[i].sealedAt);
        }
    }
}

/// Money for one piece of work. It leaves this contract to the worker or back to the client, nowhere else.
contract Jobs is Moves {
    enum State {
        Open,
        Delivered,
        Paid,
        Refunded
    }

    struct Job {
        address client;
        address worker;
        address judge;
        address token;
        uint256 amount;
        uint40 openedAt;
        uint40 deliverBy;
        uint40 deliveredAt;
        uint32 reviewTime; // how long the judge has after delivery
        State state;
        bytes32 terms; // hash of the full agreement, may be empty
        bytes32 result; // hash of what was delivered
        string brief;
        string link;
    }

    Job[] private jobs;
    mapping(address => uint256[]) private byParty;

    event Opened(uint256 indexed id, address indexed client, address indexed worker, address token, uint256 amount);
    event Delivered(uint256 indexed id, bytes32 result, string link);
    event Closed(uint256 indexed id, State state);

    error NotYours();
    error WrongTime();
    error WrongState();

    function open(address worker, address judge, address token, uint256 amount, uint40 deliverBy, uint32 reviewTime, bytes32 terms, string calldata brief)
        external
        payable
        oneAtATime
        returns (uint256 id)
    {
        if (worker == address(0) || judge == address(0) || worker == msg.sender || worker == judge || amount == 0) revert BadInput();
        if (bytes(brief).length == 0 || bytes(brief).length > 400) revert BadInput();
        if (deliverBy <= block.timestamp || deliverBy > block.timestamp + 365 days || reviewTime < 1 hours || reviewTime > 30 days) revert BadInput();
        if (msg.value != (token == address(0) ? amount : 0)) revert BadInput();
        id = jobs.length;
        jobs.push(Job(msg.sender, worker, judge, token, amount, uint40(block.timestamp), deliverBy, 0, reviewTime, State.Open, terms, 0, brief, ""));
        byParty[msg.sender].push(id);
        byParty[worker].push(id);
        if (judge != msg.sender) byParty[judge].push(id);
        emit Opened(id, msg.sender, worker, token, amount);
        if (token != address(0)) {
            // all jobs share one balance, so a token that delivers less than it says must not get in
            uint256 before = IToken(token).balanceOf(address(this));
            _token(token, abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, address(this), amount));
            if (IToken(token).balanceOf(address(this)) != before + amount) revert TransferFailed();
        }
    }

    function deliver(uint256 id, bytes32 result, string calldata link) external {
        Job storage j = jobs[id];
        if (msg.sender != j.worker) revert NotYours();
        if (j.state != State.Open) revert WrongState();
        if (block.timestamp > j.deliverBy) revert WrongTime();
        if (bytes(link).length > 400) revert BadInput();
        j.state = State.Delivered;
        j.deliveredAt = uint40(block.timestamp);
        j.result = result;
        j.link = link;
        emit Delivered(id, result, link);
    }

    /// The judge or the client pays the worker. This also works before delivery.
    function accept(uint256 id) external oneAtATime {
        Job storage j = jobs[id];
        if (msg.sender != j.judge && msg.sender != j.client) revert NotYours();
        _live(j);
        _close(id, j, State.Paid);
    }

    /// Only the judge, only after delivery and inside the review time.
    function reject(uint256 id) external oneAtATime {
        Job storage j = jobs[id];
        if (msg.sender != j.judge) revert NotYours();
        if (j.state != State.Delivered) revert WrongState();
        if (block.timestamp > uint256(j.deliveredAt) + j.reviewTime) revert WrongTime();
        _close(id, j, State.Refunded);
    }

    /// The worker gives the money back.
    function decline(uint256 id) external oneAtATime {
        Job storage j = jobs[id];
        if (msg.sender != j.worker) revert NotYours();
        _live(j);
        _close(id, j, State.Refunded);
    }

    /// Anyone, once time has decided: no delivery means a refund, no judgement means the worker is paid.
    function settle(uint256 id) external oneAtATime {
        Job storage j = jobs[id];
        _live(j);
        bool delivered = j.state == State.Delivered;
        if (block.timestamp <= (delivered ? uint256(j.deliveredAt) + j.reviewTime : j.deliverBy)) revert WrongTime();
        _close(id, j, delivered ? State.Paid : State.Refunded);
    }

    function _live(Job storage j) private view {
        if (j.state != State.Open && j.state != State.Delivered) revert WrongState();
    }

    function _close(uint256 id, Job storage j, State end) private {
        j.state = end;
        emit Closed(id, end);
        _out(j.token, end == State.Paid ? j.worker : j.client, j.amount);
    }

    function count() external view returns (uint256) {
        return jobs.length;
    }

    function get(uint256 id) external view returns (Job memory) {
        return jobs[id];
    }

    /// Newest first. An empty `party` means everyone.
    function latest(address party, uint256 skip, uint256 take) external view returns (uint256[] memory ids, Job[] memory out) {
        uint256[] storage mine = byParty[party];
        (uint256 left, uint256 size) = _page(party == address(0) ? jobs.length : mine.length, skip, take);
        ids = new uint256[](size);
        out = new Job[](size);
        for (uint256 i; i < size; ++i) {
            ids[i] = party == address(0) ? left - 1 - i : mine[left - 1 - i];
            out[i] = jobs[ids[i]];
        }
    }
}

struct Rule {
    address token;
    uint256 perPayment;
    uint256 perDay;
}

struct PurseSetup {
    address agent;
    string name;
    uint40 expiry;
    bool payAnyone; // false: only the payees on the list
    Rule[] rules; // a token without a rule cannot be spent
    address[] payees;
    QuantumKey agentKey; // the agent signs everything with this too
}

/// A wallet with one owner and one agent. The agent pays for services with it, inside the owner's limits.
/// Unlike a pen, money does leave a purse: that is its purpose. The limits say how much and to whom.
contract Purse is Moves {
    enum Kind {
        Paid,
        Authorized,
        Hidden,
        Hired
    }

    struct Spend {
        uint256 perPayment;
        uint256 perDay;
        uint256 today;
        uint40 day;
        bool known;
    }

    struct Line {
        uint40 at;
        Kind kind;
        address token;
        address to;
        uint256 amount;
        string memo;
    }

    struct TokenView {
        address token;
        uint256 perPayment;
        uint256 perDay;
        uint256 leftToday;
        uint256 balance;
    }

    struct Snapshot {
        address owner;
        address agent;
        string name;
        bool capped;
        bool payAnyone;
        uint40 expiry;
        uint256 lineCount;
        bytes16 keyId;
        bytes32 keyRoot;
        uint32 keyNext;
        TokenView[] tokens;
        address[] payees;
    }

    uint256 public constant MAX_MEMO = 160;
    uint256 public constant MAX_TOKENS = 12;
    uint256 public constant MAX_PAYEES = 100;
    bytes32 private constant TRANSFER_WITH_AUTHORIZATION = keccak256(
        "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    address public immutable factory;
    Jobs public immutable jobs;
    Letterbox public immutable letterbox;

    address public owner;
    address public agent;
    bool public capped;
    bool public payAnyone;
    bool private signedNow; // true only while `signed` runs
    uint40 public expiry;
    string public name;

    bytes16 private keyId;
    bytes32 private keyRoot;
    uint32 private keyNext;
    mapping(bytes32 => uint32) private spentLeaves; // of keys that were replaced

    address[] private tokenList;
    mapping(address => Spend) private spends;
    address[] private payeeList;
    mapping(address => bool) public isPayee;
    mapping(bytes32 => bool) private authorized;
    Line[] private ledger;

    event Wrote(uint256 indexed line, Kind kind, address indexed token, address indexed to, uint256 amount, string memo);
    event RuleSet(address indexed token, uint256 perPayment, uint256 perDay);
    event PayeeSet(address indexed payee, bool allowed);
    event PayAnyoneSet(bool allowed);
    event AgentSet(address indexed agent, bytes16 keyId, bytes32 keyRoot);
    event ExpirySet(uint40 expiry);
    event CapSet(bool capped);
    event Withdrawn(address indexed token, uint256 amount, address indexed to);

    error NotOwner();
    error NotAgent();
    error OnlyFactory();
    error Capped();
    error Expired();
    error TokenNotAllowed();
    error PayeeNotAllowed();
    error OverPerPayment();
    error OverPerDay();
    error NeedsMemo();
    error BadLimits();
    error QuantumLocked();
    error QuantumKeyMissing();
    error QuantumLeafSpent();
    error QuantumSignatureWrong();
    error QuantumTooLate();
    error BadQuantumKey();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// The agent's wallet, and its quantum-safe key if the purse has one.
    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        if (keyRoot != 0 && !signedNow) revert QuantumLocked();
        _;
    }

    constructor(Jobs jobs_, Letterbox letterbox_) {
        factory = msg.sender;
        jobs = jobs_;
        letterbox = letterbox_;
        owner = address(0xdead); // the template itself can never be used
    }

    receive() external payable {}

    function open(address owner_, PurseSetup calldata s) external {
        if (msg.sender != factory || owner != address(0)) revert OnlyFactory();
        owner = owner_;
        name = s.name;
        expiry = s.expiry;
        payAnyone = s.payAnyone;
        _setAgent(s.agent, s.agentKey);
        for (uint256 i; i < s.rules.length; ++i) _setRule(s.rules[i]);
        for (uint256 i; i < s.payees.length; ++i) _setPayee(s.payees[i], true);
    }

    // ───────────────────────────── agent ─────────────────────────────

    /// Runs one agent function after checking the agent's quantum-safe signature over it.
    function signed(bytes calldata data, uint256 deadline, bytes calldata quantumSig) external returns (bytes memory) {
        if (msg.sender != agent) revert NotAgent();
        if (signedNow) revert Busy();
        if (keyRoot == 0) revert QuantumKeyMissing();
        if (block.timestamp > deadline) revert QuantumTooLate();
        uint256 leaf = Lms.leafOf(quantumSig);
        if (leaf < keyNext) revert QuantumLeafSpent();
        bytes32 digest = keccak256(abi.encode("INKgentic purse v1", block.chainid, address(this), keccak256(data), deadline));
        if (!Lms.verify(keyId, keyRoot, abi.encodePacked(digest), quantumSig)) revert QuantumSignatureWrong();
        keyNext = uint32(leaf + 1);
        signedNow = true;
        (bool ok, bytes memory ret) = address(this).delegatecall(data);
        signedNow = false;
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }

    function pay(address token, address to, uint256 amount, string calldata memo) external onlyAgent oneAtATime {
        _payee(to);
        _spend(Kind.Paid, token, to, amount, memo);
        _out(token, to, amount);
    }

    /// Lets `to` collect exactly this amount once, with the token's transferWithAuthorization (EIP-3009).
    /// This is how a purse pays an x402 service. It counts against the limits now, also if nobody collects.
    function authorize(address token, address to, uint256 amount, uint256 validAfter, uint256 validBefore, bytes32 nonce, string calldata memo)
        external
        onlyAgent
        oneAtATime
        returns (bytes32 digest)
    {
        if (validBefore <= block.timestamp || validBefore > block.timestamp + 1 days || token == address(0)) revert BadInput();
        _payee(to);
        _spend(Kind.Authorized, token, to, amount, memo);
        digest = keccak256(
            abi.encodePacked(
                hex"1901",
                IToken(token).DOMAIN_SEPARATOR(),
                keccak256(abi.encode(TRANSFER_WITH_AUTHORIZATION, address(this), to, amount, validAfter, validBefore, nonce))
            )
        );
        authorized[digest] = true;
    }

    /// ERC-1271. Only what `authorize` wrote down is valid, and nothing while the cap is on.
    function isValidSignature(bytes32 digest, bytes calldata) external view returns (bytes4) {
        return authorized[digest] && !capped ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }

    /// Pays a one-time address. Nobody can match it with a list of payees, so the purse must allow anyone.
    function payHidden(address token, address to, uint256 amount, uint256 gasMoney, bytes calldata sealedText, string calldata memo)
        external
        onlyAgent
        oneAtATime
    {
        if (to == address(0)) revert BadInput();
        if (!payAnyone) revert PayeeNotAllowed();
        _spend(Kind.Hidden, token, to, amount, memo);
        if (token == address(0)) {
            if (gasMoney != 0) revert BadInput();
            letterbox.drop{value: amount}(token, to, amount, sealedText);
        } else {
            if (gasMoney != 0) _spend(Kind.Hidden, address(0), to, gasMoney, memo);
            _approve(token, address(letterbox), amount);
            letterbox.drop{value: gasMoney}(token, to, amount, sealedText);
        }
    }

    function hire(address worker, address judgedBy, address token, uint256 amount, uint40 deliverBy, uint32 reviewTime, bytes32 terms, string calldata brief, string calldata memo)
        external
        onlyAgent
        oneAtATime
        returns (uint256 id)
    {
        _payee(worker);
        _spend(Kind.Hired, token, worker, amount, memo);
        if (token != address(0)) _approve(token, address(jobs), amount);
        id = jobs.open{value: token == address(0) ? amount : 0}(worker, judgedBy, token, amount, deliverBy, reviewTime, terms, brief);
    }

    /// Judges a job of this purse. The money was counted when the job was opened.
    /// Taking money back also works while the purse is stopped, or time would pay for bad work.
    function judge(uint256 id, bool good) external onlyAgent oneAtATime {
        if (good) _awake();
        _judge(id, good);
    }

    // ───────────────────────────── owner ─────────────────────────────

    function setRule(Rule calldata r) external onlyOwner {
        _setRule(r);
    }

    function setPayee(address payee, bool allowed) external onlyOwner {
        _setPayee(payee, allowed);
    }

    function setPayAnyone(bool allowed) external onlyOwner {
        payAnyone = allowed;
        emit PayAnyoneSet(allowed);
    }

    function setAgent(address agent_, QuantumKey calldata k) external onlyOwner {
        _setAgent(agent_, k);
    }

    function setExpiry(uint40 expiry_) external onlyOwner {
        expiry = expiry_;
        emit ExpirySet(expiry_);
    }

    /// Stops the agent at once, and with it every authorization that nobody has collected yet.
    function setCap(bool on) external onlyOwner {
        capped = on;
        emit CapSet(on);
    }

    /// The owner can always judge in the agent's place.
    function ownerJudge(uint256 id, bool good) external onlyOwner oneAtATime {
        _judge(id, good);
    }

    function withdraw(address token, uint256 amount, address to) external onlyOwner oneAtATime {
        if (to == address(0)) revert BadInput();
        emit Withdrawn(token, amount, to);
        _out(token, to, amount);
    }

    // ───────────────────────────── views ─────────────────────────────

    function snapshot() external view returns (Snapshot memory s) {
        s.owner = owner;
        s.agent = agent;
        s.name = name;
        s.capped = capped;
        s.payAnyone = payAnyone;
        s.expiry = expiry;
        s.lineCount = ledger.length;
        s.keyId = keyId;
        s.keyRoot = keyRoot;
        s.keyNext = keyNext;
        s.payees = payeeList;
        s.tokens = new TokenView[](tokenList.length);
        for (uint256 i; i < tokenList.length; ++i) {
            address t = tokenList[i];
            Spend storage x = spends[t];
            uint256 used = x.day == block.timestamp / 1 days ? x.today : 0;
            s.tokens[i] = TokenView(t, x.perPayment, x.perDay, x.perDay > used ? x.perDay - used : 0, t == address(0) ? address(this).balance : IToken(t).balanceOf(address(this)));
        }
    }

    /// Newest first.
    function lines(uint256 skip, uint256 take) external view returns (Line[] memory out) {
        (uint256 left, uint256 size) = _page(ledger.length, skip, take);
        out = new Line[](size);
        for (uint256 i; i < size; ++i) out[i] = ledger[left - 1 - i];
    }

    // ───────────────────────────── inside ─────────────────────────────

    function _judge(uint256 id, bool good) private {
        if (good) jobs.accept(id);
        else jobs.reject(id);
    }

    function _awake() private view {
        if (capped) revert Capped();
        if (block.timestamp > expiry) revert Expired();
    }

    function _payee(address to) private view {
        if (to == address(0) || to == address(this)) revert BadInput();
        if (!payAnyone && !isPayee[to]) revert PayeeNotAllowed();
    }

    function _spend(Kind kind, address token, address to, uint256 amount, string calldata memo) private {
        _awake();
        uint256 n = bytes(memo).length;
        if (n == 0 || n > MAX_MEMO) revert NeedsMemo();
        if (amount == 0) revert BadInput();
        Spend storage x = spends[token];
        if (x.perPayment == 0) revert TokenNotAllowed();
        if (amount > x.perPayment) revert OverPerPayment();
        uint40 today = uint40(block.timestamp / 1 days);
        if (x.day != today) {
            x.day = today;
            x.today = 0;
        }
        x.today += amount;
        if (x.today > x.perDay) revert OverPerDay();
        ledger.push(Line(uint40(block.timestamp), kind, token, to, amount, memo));
        emit Wrote(ledger.length - 1, kind, token, to, amount, memo);
    }

    /// To zero first: some tokens refuse to change an allowance that is not zero.
    function _approve(address token, address spender, uint256 amount) private {
        _token(token, abi.encodeWithSignature("approve(address,uint256)", spender, 0));
        _token(token, abi.encodeWithSignature("approve(address,uint256)", spender, amount));
    }

    /// Zero per payment takes the token off.
    function _setRule(Rule calldata r) private {
        if (r.perPayment > r.perDay) revert BadLimits();
        Spend storage x = spends[r.token];
        if (!x.known) {
            if (tokenList.length == MAX_TOKENS || (r.token != address(0) && r.token.code.length == 0)) revert BadLimits();
            x.known = true;
            tokenList.push(r.token);
        }
        x.perPayment = r.perPayment;
        x.perDay = r.perDay;
        emit RuleSet(r.token, r.perPayment, r.perDay);
    }

    function _setPayee(address payee, bool allowed) private {
        if (payee == address(0)) revert BadInput();
        if (isPayee[payee] != allowed) {
            isPayee[payee] = allowed;
            if (allowed) {
                if (payeeList.length == MAX_PAYEES) revert BadInput();
                payeeList.push(payee);
            } else {
                uint256 i;
                while (payeeList[i] != payee) ++i;
                payeeList[i] = payeeList[payeeList.length - 1];
                payeeList.pop();
            }
        }
        emit PayeeSet(payee, allowed);
    }

    function _setAgent(address agent_, QuantumKey calldata k) private {
        if (agent_ == address(0) || agent_ == owner) revert BadInput();
        if ((k.root == 0) != (k.id == 0)) revert BadQuantumKey();
        agent = agent_;
        // putting an old key back must not make its spent leaves usable again
        spentLeaves[keyRoot] = keyNext;
        keyId = k.id;
        keyRoot = k.root;
        keyNext = k.root == 0 ? 0 : spentLeaves[k.root];
        emit AgentSet(agent_, k.id, k.root);
    }
}

/// Opens purses and remembers them. No way to reach a purse after it is open.
contract Purses is Moves {
    address public immutable template;
    address[] private purses;
    mapping(address => address[]) private byOwner;

    event Opened(address indexed purse, address indexed owner, address indexed agent, string name);

    constructor(Jobs jobs, Letterbox letterbox) {
        template = address(new Purse(jobs, letterbox));
    }

    function openPurse(PurseSetup calldata s) external payable returns (address purse) {
        if (bytes(s.name).length == 0 || bytes(s.name).length > 40) revert BadInput();
        // EIP-1167 minimal clone
        bytes memory code =
            abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", template, hex"5af43d82803e903d91602b57fd5bf3");
        assembly {
            purse := create(0, add(code, 0x20), mload(code))
        }
        if (purse == address(0)) revert BadInput();
        Purse(payable(purse)).open(msg.sender, s);
        purses.push(purse);
        byOwner[msg.sender].push(purse);
        emit Opened(purse, msg.sender, s.agent, s.name);
        if (msg.value != 0) _out(address(0), purse, msg.value);
    }

    function pursesOf(address owner) external view returns (address[] memory) {
        return byOwner[owner];
    }

    function count() external view returns (uint256) {
        return purses.length;
    }

    /// Newest first.
    function latest(uint256 skip, uint256 take) external view returns (address[] memory out) {
        (uint256 left, uint256 size) = _page(purses.length, skip, take);
        out = new address[](size);
        for (uint256 i; i < size; ++i) out[i] = purses[left - 1 - i];
    }
}
