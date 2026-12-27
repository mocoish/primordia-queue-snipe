import { once, config } from "../policy.mjs";
import { purchaseGas, purchaseCap, queueGasLimit } from "../queue-fees.mjs";
import { Wallet, keccak256, Transaction } from "ethers";
import assert from "node:assert/strict";
assert.equal(config([], {}), null);
assert.throws(() => config(["--arm-once"], {}));
assert.equal(purchaseCap(100n), 110n);
assert.equal(purchaseGas(11353422n), 12261696n);
assert.equal(purchaseGas(16000000n), queueGasLimit);
assert.throws(() => purchaseGas(17000000n));
const wallet = Wallet.createRandom(),
  events = [];
const scan = { price: "100", candidates: [{ id: 10, tier: 4 }] };
const task = {
  transaction: {
    nonce: 0,
    gasLimit: 21000n,
    type: 2,
    chainId: 57073,
    value: 110n,
    to: wallet.address,
    maxFeePerGas: 10n,
    maxPriorityFeePerGas: 1n,
  },
  preview: { id: 10 },
  fee: 210000n,
};
const run = once(
  { wallet, limit: 220000n, minTier: 5 },
  (order) => events.push(order.hash),
  async (raw) => {
    assert.equal(events[0], keccak256(raw));
    assert.equal(Transaction.from(raw).from, wallet.address);
    events.push("sent");
    throw Error("timeout");
  },
);
await run(
  scan,
  async () => task,
  () => true,
);
assert.equal(events.length, 0);
scan.candidates[0].tier = 5;
await run(
  scan,
  async () => task,
  () => false,
);
await assert.rejects(
  run(
    scan,
    async () => ({ ...task, fee: 220000n }),
    () => true,
  ),
);
await assert.rejects(
  Promise.all(
    [1, 2].map(() =>
      run(
        scan,
        async () => task,
        () => true,
      ),
    ),
  ),
  /timeout/,
);
await run(
  scan,
  async () => task,
  () => true,
);
assert.equal(events.length, 2);
