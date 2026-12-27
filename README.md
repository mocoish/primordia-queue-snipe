# Primordia Queue

Find a dormant world on [Ink](https://explorer.inkonchain.com/), simulate its purchase, and choose whether to buy it. The dashboard shows the queue in order, with the number of worlds ahead of each ID, its tier, and its weight.

![Primordia Queue dashboard in watch-only mode](docs/dashboard.png)

## Run locally

Install Node.js 22.15 or newer and [Foundry](https://getfoundry.sh/). Foundry compiles the Solidity source locally with Solidity 0.8.28. The service reads the resulting artifacts.

```sh
git clone https://github.com/itsMarcoSolis/primordia-queue.git
cd primordia-queue
npm ci
npm run build
npm test
npm start
```

Open [127.0.0.1:8752](http://127.0.0.1:8752). Set `PORT` to use another port. The server listens on loopback only. Keep it private.

**Watching requires no wallet.** To buy manually, connect MetaMask on Ink (chain ID 57073), choose a world and click **Review**. The service simulates the exact ID and returns an unsigned transaction. Check the maximum ETH spend and gas estimate before confirming. Your wallet will show contract creation because the purchase deploys a helper in the same transaction. The browser never needs your private key.

## How one purchase moves the queue

Suppose the queue is A, B, C, D and you want C.

1. The contract checks that C is still within the allowed depth and meets the tier requirement. It requests exactly one PRIM in an ETH swap through Uniswap v4.
2. Inside the pool manager callback it temporarily takes two PRIM. Primordia assigns A and B to the helper. Returning the two PRIM sends those IDs back into the dormant queue.
3. C is now first. The contract takes the one PRIM owed from the swap directly into your wallet and settles the ETH bill. It verifies ownership of C and refunds unused ETH.

For longer queues the helper cycles up to 64 PRIM at a time. [Uniswap v4 flash accounting](https://developers.uniswap.org/docs/protocols/v4/concepts/flash-accounting) requires the balances to settle before the callback ends. Primordia handles the world assignments. A merge can also emit a burn, so the service checks the actual queue before buying.

Read [the purchase contract](src/SelectedWorld.sol), [the price simulation](src/Quote.sol), and [the scanner](rare.mjs). The service caches the original 2,500 worlds’ tiers and weights from Ink block 64595647 and reads newer IDs from the token. It rechecks the selected tier on-chain.

## Optional automatic purchase

**This mode spends real ETH without a wallet prompt.** Use a dedicated, minimally funded Ink wallet. Keep its raw hex key in a file outside this checkout, owned by you with permissions `0600`. Never use a seed phrase or your main wallet. The command below illustrates a budget, not a price recommendation.

```sh
KEY_FILE="$HOME/.config/primordia-queue/buyer.key" \
MAX_TOTAL_ETH=0.10 MIN_TIER=4 npm start -- --arm-once
```

- Stop the watch-only process first. Use a single process per wallet. The service considers worlds already in the queue as well as new entries.
- Tier 4 includes Legendary and Mythic. Tier 5 selects Mythic only. Within a tier the nearest world comes first. If the preferred world cannot pass simulation, the scanner waits for another update.
- The service checks sealed blocks, listens for Ink subblock hints and falls back to pending reads. The ordinary browser controls cannot arm the signer.
- The signer checks the 10% purchase allowance plus the gas budget against `MAX_TOTAL_ETH`. The gas limit uses the estimate plus 8%, capped at 16,777,216. The priority fee is 1 gwei. Ink L1 data fees are estimated and can change.
- Each run permits **one signed attempt**, including a reverted attempt. Identical signed bytes go to two RPC endpoints. The local journal at `.state/order.json` records the hash before broadcast. If a receipt is missing, verify the hash and wallet nonce independently. Only archive the journal and rearm after resolving that transaction. Ctrl+C stops monitoring but cannot cancel a broadcast.

## Test on a fork

```sh
npm run test:fork
```

The integration test starts a private Anvil fork at Ink block 64594599, generates a disposable wallet, and buys Legendary #2401 with 369 worlds ahead. It checks the price, refund, gas, ownership and duplicate rejection. It never uses your wallet. Set `INK_ARCHIVE_RPC` if the default provider cannot serve historical state. The first run can take several minutes.

## Limits and risk

This is independent, unaudited software. A faster buyer, a price change, insufficient liquidity or a deep queue can cause a revert. Failed transactions can still cost gas. Public RPCs can lag, throttle or disagree. The service cannot guarantee inclusion or resale value. Purchases deliver the world to the buying wallet. Activation is a separate action in [Primordia](https://primordia.ink/app.html).
