// Offline. Neither network provider receives anything.
import assert from "node:assert/strict";
import { Wallet, keccak256, toBeHex } from "ethers";
import { broadcastSigned, rpc } from "../engine.mjs";
import { newScanner } from "../rare.mjs";
import { quote, compact } from "../artifacts.mjs";
const raw = await Wallet.createRandom().signTransaction({
  chainId: 57073,
  nonce: 0,
  gasLimit: 21000n,
  to: toBeHex(54, 20),
  value: 0n,
  gasPrice: 10000000n,
  type: 0,
});
const expected = keccak256(raw);
const response = (result) => ({ ok: true, json: async () => ({ result }) });
const requests = [];
const send = (url, options) =>
  new Promise((resolve) => requests.push({ url, options, resolve }));
const before = globalThis.fetch;
globalThis.fetch = send;
const job = rpc("eth_sendRawTransaction", [raw]);
globalThis.fetch = before;
assert.equal(requests.length, 2);
assert.deepEqual(
  requests.map((r) => r.url),
  ["https://rpc-gel.inkonchain.com", "https://ink-rpc.publicnode.com"],
);
for (const { options } of requests) {
  assert.equal(options.body, requests[0].options.body);
  assert.deepEqual(JSON.parse(options.body).params, [raw]);
}
requests[0].resolve(response(expected));
assert.equal(await job, expected);
requests[1].resolve(response(expected));
assert.equal(
  await broadcastSigned(raw, async (url) => {
    if (url.includes("rpc-gel")) throw Error("timed out");
    return response(expected);
  }),
  expected,
);
await assert.rejects(
  broadcastSigned(raw, async (url) =>
    url.includes("rpc-gel") ? response("0xdead") : { ok: false },
  ),
  AggregateError,
);
const reads = [];
const scan = newScanner(
  (method, params) =>
    new Promise((resolve) => reads.push({ method, params, resolve })),
);
const pending = scan("0x1234", "pending");
assert.equal(reads.length, 2);
for (const {
  method,
  params: [tx, tag],
  resolve,
} of reads) {
  assert.equal(method, "eth_call");
  assert.equal(tag, "pending");
  if (tx.data === compact) resolve(toBeHex(2401, 2));
  else {
    assert.equal(tx.data, quote);
    resolve(toBeHex(150, 32));
  }
}
const r = await pending;
assert.equal(r.price, "150");
assert.equal(r.candidates[0].id, 2401);
assert.equal(reads.length, 2);
console.log(
  "Concurrent queue and purchase quote; same signed bytes to both endpoints; first valid hash, failure and mismatch checks passed.",
);
