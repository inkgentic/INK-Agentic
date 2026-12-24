// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// Checks LMS signatures (RFC 8554, approved in NIST SP 800-208) inside the EVM.
/// One parameter set: LMS_SHA256_M32_H10 with LMOTS_SHA256_N32_W4, so 1,024 signatures per key.
/// The security rests on SHA-256 alone, which quantum computers are not known to break.
/// A leaf must never sign two different messages. The caller has to enforce that.
library Lms {
    uint256 internal constant SIG_BYTES = 2508;
    uint256 internal constant LEAVES = 1024;

    function leafOf(bytes calldata sig) internal pure returns (uint256) {
        return sig.length < 4 ? type(uint256).max : uint32(bytes4(sig[0:4]));
    }

    /// `sig` is the LMS signature exactly as the RFC lays it out:
    /// q (4) | LM-OTS type (4) | C (32) | y (67 x 32) | LMS type (4) | path (10 x 32)
    function verify(bytes16 id, bytes32 root, bytes memory message, bytes calldata sig) internal view returns (bool) {
        if (sig.length != SIG_BYTES) return false;
        if (uint32(bytes4(sig[4:8])) != 3 || uint32(bytes4(sig[2184:2188])) != 6) return false;
        uint256 q = uint32(bytes4(sig[0:4]));
        if (q >= LEAVES) return false;

        uint256 digest = uint256(sha256(abi.encodePacked(id, uint32(q), hex"8181", bytes32(sig[8:40]), message)));
        uint256 sum;
        for (uint256 i; i < 64; ++i) sum += 15 - ((digest >> (4 * i)) & 15);
        sum <<= 4;

        bytes32 found;
        bool ok = true;
        assembly ("memory-safe") {
            let p := mload(0x40) // hash input: 16 id, 4 q, 2 chain, 1 step, 32 value
            let z := add(p, 96) // the 67 chain ends, after a 22-byte header
            mstore(0x40, add(z, 2208))
            let head := or(id, shl(96, q))
            mstore(z, or(head, shl(80, 0x8080)))
            let y := add(sig.offset, 40)

            for { let i := 0 } lt(i, 67) { i := add(i, 1) } {
                let digit
                switch lt(i, 64)
                case 1 { digit := and(shr(sub(252, shl(2, i)), digest), 15) }
                default { digit := and(shr(sub(12, shl(2, sub(i, 64))), sum), 15) }
                mstore(p, or(head, shl(80, i)))
                mstore(add(p, 23), calldataload(add(y, shl(5, i))))
                for { let j := digit } lt(j, 15) { j := add(j, 1) } {
                    mstore8(add(p, 22), j)
                    ok := and(ok, staticcall(gas(), 2, p, 55, add(p, 23), 32))
                }
                mstore(add(add(z, 22), shl(5, i)), mload(add(p, 23)))
            }
            ok := and(ok, staticcall(gas(), 2, z, 2166, 0, 32))

            let node := add(1024, q)
            mstore(p, or(or(id, shl(96, node)), shl(80, 0x8282)))
            mstore(add(p, 22), mload(0))
            ok := and(ok, staticcall(gas(), 2, p, 54, 0, 32))

            let path := add(sig.offset, 2188)
            for {} gt(node, 1) {} {
                mstore(p, or(or(id, shl(96, shr(1, node))), shl(80, 0x8383)))
                switch and(node, 1)
                case 1 {
                    mstore(add(p, 22), calldataload(path))
                    mstore(add(p, 54), mload(0))
                }
                default {
                    mstore(add(p, 22), mload(0))
                    mstore(add(p, 54), calldataload(path))
                }
                ok := and(ok, staticcall(gas(), 2, p, 86, 0, 32))
                path := add(path, 32)
                node := shr(1, node)
            }
            found := mload(0)
        }
        return ok && found == root;
    }
}

/// The same check on its own, so anybody can try it without a pen.
contract QuantumCheck {
    function verify(bytes16 id, bytes32 root, bytes calldata message, bytes calldata sig) external view returns (bool) {
        return Lms.verify(id, root, message, sig);
    }
}
