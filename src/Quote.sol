// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import "./SelectedWorld.sol";

// A deployed probe is needed for the unlock callback. Revert the swap to get
// its exact ETH cost without requiring settlement or a funded caller.
contract PriceProbe {
    IPool constant POOL = IPool(0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32);
    error Price(uint256 weiAmount);

    function quote() external {
        POOL.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        require(msg.sender == address(POOL));
        int256 delta = POOL.swap(
            PoolKey(
                address(0),
                0x7747667409567632A95a3b09f860966d0ed6b92e,
                0,
                60,
                0xD3bF88E9770743F50674FCB8Bc993d805516e8Cc
            ),
            SwapParams(true, 1 ether, 4295128740),
            ""
        );
        require(delta >> 128 < 0 && int128(delta) == 1 ether);
        revert Price(uint256(-(delta >> 128)));
    }
}

// Read through eth_call only. No contract is persisted on Ink.
contract Quote {
    constructor() {
        PriceProbe probe = new PriceProbe();
        try probe.quote() {
            revert();
        }
        catch (bytes memory reason) {
            require(reason.length == 36 && bytes4(reason) == PriceProbe.Price.selector, "quote failed");
            assembly { return(add(reason, 36), 32) }
        }
    }
}
