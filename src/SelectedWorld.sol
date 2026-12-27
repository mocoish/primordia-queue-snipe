// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPool {
    function unlock(bytes calldata data) external returns (bytes memory);
    function take(address currency, address recipient, uint256 amount) external;
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function swap(PoolKey calldata key, SwapParams calldata params, bytes calldata hookData) external returns (int256);
}

interface IWorlds {
    function setSkipNFT(bool skip) external returns (bool);
    function dormantWorlds(uint256 start, uint256 count) external view returns (uint256[] memory);
    function rarityOf(uint256 id) external view returns (uint256, uint8);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IOwnership {
    function ownerOf(uint256 id) external view returns (address);
}

/// @notice Pay for one chosen world. Experimental and unaudited.
contract SelectedWorld {
    IPool private constant POOL = IPool(0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32);
    IWorlds private constant PRIM = IWorlds(0x7747667409567632A95a3b09f860966d0ed6b92e);
    IOwnership private constant MIRROR = IOwnership(0xCf485F69af7C7E797335279727263d1Caade2134);
    address private constant HOOK = 0xD3bF88E9770743F50674FCB8Bc993d805516e8Cc;
    uint256 private constant UNIT = 1 ether;
    uint256 private constant CHUNK = 64;
    bool private buying;
    event Purchased(address indexed buyer, uint256 indexed id, uint256 ahead, uint256 cost);

    constructor() {
        require(block.chainid == 57073, "wrong chain");
        PRIM.setSkipNFT(false);
    }

    /// @dev Only the selected ID, within the maximum number of preceding worlds, may be delivered.
    function buy(address payable buyer, uint256 id, uint256 maximumAhead, uint8 minimumTier, uint256 lastBlock)
        external
        payable
        returns (uint256 paid)
    {
        require(!buying, "busy");
        require(block.number <= lastBlock, "expired");
        require(maximumAhead < 2500 && msg.value > 0 && buyer != address(0) && buyer != address(this), "invalid terms");
        uint256[] memory ids = PRIM.dormantWorlds(0, maximumAhead + 1);
        uint256 ahead;
        while (ahead < ids.length && ids[ahead] != id) ++ahead;
        require(ahead < ids.length, "world unavailable");
        (, uint8 tier) = PRIM.rarityOf(id);
        require(tier >= minimumTier, "wrong tier");
        buying = true;
        uint256 beforeBalance = PRIM.balanceOf(address(this));
        paid = abi.decode(POOL.unlock(abi.encode(buyer, ahead, msg.value)), (uint256));
        require(PRIM.balanceOf(address(this)) == beforeBalance && MIRROR.ownerOf(id) == buyer, "wrong delivery");
        if (paid < msg.value) {
            (bool refunded,) = buyer.call{value: msg.value - paid}("");
            require(refunded, "refund failed");
        }
        buying = false;
        emit Purchased(buyer, id, ahead, paid);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(POOL) && buying, "pool only");
        (address buyer, uint256 ahead, uint256 cap) = abi.decode(data, (address, uint256, uint256));
        // Exact output. The hook includes the normal fee in the signed ETH delta.
        int256 delta =
            POOL.swap(PoolKey(address(0), address(PRIM), 0, 60, HOOK), SwapParams(true, int256(UNIT), 4295128740), "");
        int256 ethDelta = delta >> 128;
        require(ethDelta < 0 && int128(delta) == int256(UNIT), "partial swap");
        uint256 paid = uint256(-ethDelta);
        require(paid <= cap, "price above cap");
        // Each temporary batch is returned before the next. This bounds inventory
        // requirements while the queue moves forward. Only one net PRIM leaves.
        uint256 available = PRIM.balanceOf(address(POOL)) / UNIT;
        require(available > 0, "empty pool");
        uint256 batch = available < CHUNK ? available : CHUNK;
        for (uint256 left = ahead; left > 0;) {
            uint256 n = left > batch ? batch : left;
            POOL.take(address(PRIM), address(this), n * UNIT);
            POOL.sync(address(PRIM));
            require(PRIM.transfer(address(POOL), n * UNIT), "return failed");
            require(POOL.settle() == n * UNIT, "token settlement");
            left -= n;
        }
        POOL.take(address(PRIM), buyer, UNIT);
        require(POOL.settle{value: paid}() == paid, "ETH settlement");
        return abi.encode(paid);
    }
}

/// @notice First purchase and helper deployment in one transaction. No proxy or stored approvals.
contract BuySelected {
    constructor(uint256 id, uint256 maximumAhead, uint8 minimumTier, uint256 lastBlock) payable {
        SelectedWorld helper = new SelectedWorld();
        helper.buy{value: msg.value}(payable(msg.sender), id, maximumAhead, minimumTier, lastBlock);
        assembly { return(0, 0) }
    }
}
