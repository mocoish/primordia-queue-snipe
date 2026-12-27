import { hints } from "../speed.mjs";
import { Interface, toBeHex, ZeroAddress } from "ethers";
import { genesis } from "../genesis.mjs";
import { purchaseFees } from "../queue-fees.mjs";
import { prepareRare } from "../rare.mjs";
import assert from "node:assert/strict";
const iface = new Interface([
  "event Transfer(address indexed from,address indexed to,uint256 indexed id)",
]);
const worldLog = (id, to = ZeroAddress) => ({
  address: "0xcf485f69af7c7e797335279727263d1caade2134",
  ...iface.encodeEventLog(iface.getEvent("Transfer"), [
    toBeHex(15, 20),
    to,
    id,
  ]),
});
const myth = genesis.findIndex((x) => x?.[0] === 5),
  epic = genesis.findIndex((x) => x?.[0] === 3);
assert.equal(genesis[2401][0], 4);
assert.equal(genesis.filter((x) => x?.[0] === 5).length, 5);
assert.deepEqual(
  hints({
    metadata: {
      receipts: {
        a: {
          status: "0x1",
          logs: [
            worldLog(2401),
            worldLog(2401),
            worldLog(epic),
            worldLog(myth),
            worldLog(2505),
            worldLog(2666, toBeHex(7, 20)),
          ],
        },
        b: { status: "0x0", logs: [worldLog(2701)] },
      },
    },
  }),
  [2401, myth, 2505],
);
assert.equal(purchaseFees(10008771n).signed.maxFeePerGas, 1020017542n);
assert.equal(purchaseFees(10008771n).display.gasPrice, "1010008771");
assert.throws(() => purchaseFees(null));
const world = { id: 2401, tier: 5, ahead: 369 },
  owner = toBeHex(222, 20);
const waiters = [];
const pending = prepareRare({
  owner,
  world,
  scan: { candidates: [world], block: 99, price: 100n },
  balance: 1000000000000000000n,
  header: { number: 99, baseFeePerGas: 7n },
  tag: "pending",
  call: (m, p) => new Promise((resolve) => waiters.push({ m, p, resolve })),
});
assert.equal(waiters.length, 10);
for (const { m, p, resolve } of waiters) {
  if (m === "eth_estimateGas") {
    assert.equal(p[1], "pending");
    assert.equal(BigInt(p[0].value), 110n);
    resolve("0xf4240");
  } else if (m === "eth_call") {
    if (p[0].from) {
      assert.equal(p[1], "pending");
      assert.equal(p[0].gas, "0x1000000");
      assert.equal(p[0].type, "0x2");
      assert.equal(p[0].gasPrice, undefined);
      assert.equal(BigInt(p[0].maxPriorityFeePerGas), 1000000000n);
      assert.equal(BigInt(p[0].maxFeePerGas), 1000000014n);
      resolve("0x");
    } else if (!p[0].to)
      resolve("0x" + [100].map((x) => toBeHex(x, 32).slice(2)).join(""));
    else if (p[0].data.startsWith("0xdd3b5f9a"))
      resolve("0x" + [26, 5].map((x) => toBeHex(x, 32).slice(2)).join(""));
    else resolve("0x1");
  } else
    resolve(
      {
        eth_chainId: "0xdef1",
        eth_blockNumber: "0x62",
        eth_getBalance: "0xde0b6b3a7640000",
        eth_getTransactionCount: "0x2",
      }[m],
    );
}
assert.equal((await pending).transaction.gasLimit, 1080000n);
assert.equal((await pending).transaction.maxPriorityFeePerGas, 1000000000n);
console.log(
  "Passed subblock filtering, 1 gwei priority, pending simulation, 10% purchase tolerance and dynamic gas.",
);
