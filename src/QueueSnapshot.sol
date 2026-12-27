// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IReadQueue {
    function dormantWorlds(uint256, uint256) external view returns (uint256[] memory);
}

// Read-only constructor for eth_call. Return the queue as consecutive big-endian uint16 IDs.
contract QueueSnapshot {
    constructor() {
        uint256[] memory ids = IReadQueue(0x7747667409567632A95a3b09f860966d0ed6b92e).dormantWorlds(0, 2500);
        assembly ("memory-safe") {
            let len := mload(ids)
            let out := add(ids, 32)
            let ptr := out
            let end := add(out, mul(len, 32))
            for { let p := out } lt(p, end) { p := add(p, 32) } {
                let id := mload(p)
                if or(iszero(id), gt(id, 4999)) { revert(0, 0) }
                mstore8(ptr, shr(8, id))
                mstore8(add(ptr, 1), id)
                ptr := add(ptr, 2)
            }
            return(out, mul(len, 2))
        }
    }
}
