// Reads the historical public queue. Signing is restricted to a disposable local Anvil account.
import { once } from "../policy.mjs";
import { Wallet, toQuantity, Transaction } from "ethers";
import { newScanner, targets, prepareRare, rareFill } from "../rare.mjs";
import assert from "node:assert/strict";
const call = async (method, params = []) => {
  const d = await (
    await fetch("http://127.0.0.1:18877", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
    })
  ).json();
  if (d.error) throw Error(d.error.message);
  return d.result;
};
assert.match(await call("web3_clientVersion"), /anvil/i);
const b = await call("eth_blockNumber");
assert.equal(Number(b), 64594599);
const scan = await newScanner(call)(b);
const world = scan.candidates.find((w) => w.id === 2401);
console.log("Selected", world);
assert.equal(world.tier, 4);
assert.equal(world.ahead, 369);
assert.deepEqual(
  targets([3, 4, 5, 6, 0].map((tier) => ({ tier }))).map((x) => x.tier),
  [5, 4],
);
const buyer = Wallet.createRandom(),
  owner = buyer.address,
  balance = 10n ** 18n;
const ctx = { owner, world, scan, balance, call };
await assert.rejects(prepareRare({ ...ctx, balance: 1n }), /Insufficient/);
await assert.rejects(
  prepareRare({ ...ctx, world: { ...world, tier: 3 } }),
  /Invalid world/,
);
await call("anvil_setBalance", [owner, toQuantity(balance)]);
const header = await call("eth_getBlockByNumber", [b, false]);
const task = await prepareRare({ ...ctx, header });
const pendingHeader = await call("eth_getBlockByNumber", ["pending", false]);
const pendingScan = await newScanner(call)(pendingHeader.number, "pending");
const fastTask = await prepareRare({
  ...ctx,
  tag: "pending",
  header: pendingHeader,
  scan: pendingScan,
});
assert.equal(
  fastTask.transaction.maxFeePerGas,
  1000000000n + 2n * BigInt(pendingHeader.baseFeePerGas),
);
assert.equal(fastTask.transaction.value, task.transaction.value);
assert.equal(fastTask.preview.id, 2401);
console.log("Pending simulation and 1 gwei preconfirmed priority fee passed");

assert.equal(task.transaction.value, (BigInt(scan.price) * 110n) / 100n);
let signed, hash;
const attempt = once(
  { wallet: buyer, limit: balance, minTier: 4 },
  (order) => {
    hash = order.hash;
  },
  async (raw) => {
    signed = raw;
    return call("eth_sendRawTransaction", [raw]);
  },
);
assert.equal(scan.candidates[0].id, world.id);
await attempt(
  scan,
  async (candidate) => prepareRare({ ...ctx, world: candidate, header }),
  () => true,
);
assert(hash);
const base = BigInt(
  (await call("eth_getBlockByNumber", [b, false])).baseFeePerGas,
);
const decoded = Transaction.from(signed);
assert.equal(decoded.type, 2);
assert.equal(decoded.maxPriorityFeePerGas, 1000000000n);
assert.equal(decoded.maxFeePerGas, 1000000000n + 2n * base);
console.log(
  "signed priority and max fee",
  decoded.maxPriorityFeePerGas,
  decoded.maxFeePerGas,
);

let r;
for (let i = 0; i < 100 && !r; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  r = await call("eth_getTransactionReceipt", [hash]);
}
assert.equal(r.status, "0x1");
const included = await call("eth_getBlockByNumber", [r.blockNumber, false]);
assert.equal(
  BigInt(r.effectiveGasPrice) - BigInt(included.baseFeePerGas),
  1000000000n,
);
const fill = rareFill(r, task.preview);
assert.equal(fill.cost, BigInt(scan.price));
const paidGas =
  BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice) + BigInt(r.l1Fee || 0);
assert.equal(
  BigInt(await call("eth_getBalance", [owner, "latest"])),
  balance - fill.cost - paidGas,
);
assert.equal(
  BigInt(
    await call("eth_call", [
      {
        to: "0xcf485f69af7c7e797335279727263d1caade2134",
        data: "0x6352211e" + (2401).toString(16).padStart(64, "0"),
      },
      "latest",
    ]),
  ),
  BigInt(owner),
);
await assert.rejects(prepareRare({ ...ctx, helper: fill.helper }));
console.log(
  "Passed: tiers, insufficient funds, selected ID, signed local transaction, NFT ownership, exact price, no repeat",
  fill.cost,
  Number(r.gasUsed),
);
