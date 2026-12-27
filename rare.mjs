import {
  purchaseFees,
  purchaseGas,
  purchaseCap,
  tolerance,
} from "./queue-fees.mjs";
import { compact, quote, selectedCode } from "./artifacts.mjs";
import { genesis } from "./genesis.mjs";

import {
  Interface,
  getCreateAddress,
  toQuantity as hex,
  toBeHex,
} from "ethers";
import { check, lower, rpc, dataFee } from "./engine.mjs";
const token = "0x7747667409567632a95a3b09f860966d0ed6b92e";
const mirror = "0xcf485f69af7c7e797335279727263d1caade2134";
const abi = new Interface([
  "function buy(address,uint256,uint256,uint8,uint256) payable returns(uint256)",
  "event Purchased(address indexed buyer,uint256 indexed id,uint256 ahead,uint256 cost)",
]);
const word = (n) => toBeHex(n, 32).slice(2);
const decode = (s) =>
  s
    .slice(2)
    .match(/.{64}/g)
    .map((x) => BigInt("0x" + x));
const read = (call, data, b, to = token) =>
  call("eth_call", [to ? { to, data } : { data }, b]).then(decode);
export const isRare = (t) => t === 4 || t === 5;
export function targets(worlds) {
  return worlds
    .filter((w) => isRare(w.tier))
    .sort((a, b) => b.tier - a.tier || a.ahead - b.ahead);
}
export function newScanner(call = rpc) {
  const cache = new Map();
  for (let id = 1; id < genesis.length; id++) {
    const [tier, weight] = genesis[id];
    cache.set(id, { id, tier, weight });
  }
  return async function scan(b, tag = b) {
    const [ids, q] = await Promise.all([
      call("eth_call", [{ data: compact }, tag])
        .then((data) => {
          check(
            /^0x([0-9a-f]{4})+$/i.test(data),
            "Empty or incomplete snapshot",
          );
          return data
            .slice(2)
            .match(/.{4}/g)
            .map((x) => parseInt(x, 16));
        })
        .catch(async () => {
          const raw = await read(
            call,
            "0x02c3d0d7" + word(0) + word(2500),
            tag,
          );
          check(
            raw[0] === 32n && raw[1] === BigInt(raw.length - 2),
            "Incomplete queue",
          );
          return raw.slice(2).map(Number);
        }),
      read(call, quote, tag, null),
    ]);
    check(
      new Set(ids).size === ids.length &&
        ids.length <= 2500 &&
        ids.every((x) => x > 0 && x < 5000),
      "Invalid queue",
    );
    check(q.length === 1 && q[0] > 0n, "Missing one-world price");
    const missing = ids.filter((id) => !cache.has(id));
    for (let j = 0; j < missing.length; j += 6) {
      await Promise.all(
        missing.slice(j, j + 6).map(async (id) => {
          const [score, weight] = await Promise.all([
            read(call, "0xdd3b5f9a" + word(id), tag),
            read(call, "0x0767d178" + word(id), tag),
          ]);
          const tier = Number(score[1]);
          check(tier >= 0 && tier <= 5 && weight[0] > 0n, "Unknown world");
          cache.set(id, { id, tier, weight: Number(weight[0]) });
        }),
      );
    }
    const worlds = ids.map((id, ahead) => ({ ...cache.get(id), ahead }));
    return {
      block: Number(b),
      count: ids.length,
      price: String(q[0]),
      worlds,
      candidates: targets(worlds),
    };
  };
}
export async function prepareRare({
  owner,
  manual = false,
  helper,
  world,
  scan,
  balance,
  header,
  tag = "latest",
  call = rpc,
}) {
  const { id, ahead, tier } = world;
  check(
    (isRare(tier) ||
      (manual && Number.isInteger(tier) && tier >= 0 && tier < 4)) &&
      Number.isSafeInteger(id) &&
      id > 0 &&
      Number.isSafeInteger(ahead) &&
      ahead >= 0 &&
      ahead < 2500,
    "Invalid world",
  );
  check(
    (manual ? scan.worlds : scan.candidates).some(
      (w) => w.id === id && w.tier === tier && w.ahead === ahead,
    ),
    "Unlisted world",
  );
  const quoted = BigInt(scan.price);
  const value = purchaseCap(quoted);
  check(value > 0n && balance > value, "Insufficient ETH");
  const deadline = scan.block + 30;
  header ||= await call("eth_getBlockByNumber", [tag, false]);
  check(
    Number(header.number) >= scan.block && Number(header.number) < deadline - 1,
    "Wrong simulation block",
  );
  const initial = purchaseFees(header.baseFeePerGas);
  const data = helper
    ? abi.encodeFunctionData("buy", [owner, id, ahead, tier, deadline])
    : selectedCode.first + word(id) + word(ahead) + word(tier) + word(deadline);
  const tx = {
    from: owner,
    value: hex(value),
    data,
    ...initial.rpc,
    ...(helper ? { to: helper } : {}),
  };
  // Estimate and simulate in parallel against the same calldata and value.
  const [
    estimate,
    l1,
    ret,
    chain,
    nonce,
    pending,
    price,
    rarity,
    code,
    latest,
    available,
  ] = await Promise.all([
    call("eth_estimateGas", [tx, tag]),
    dataFee(data.length / 2 + 256, call),
    call("eth_call", [tx, tag]),
    call("eth_chainId", []),
    call("eth_getTransactionCount", [owner, "latest"]),
    call("eth_getTransactionCount", [owner, "pending"]),
    read(call, quote, tag, null),
    read(call, "0xdd3b5f9a" + word(id), tag),
    helper ? call("eth_getCode", [helper, tag]) : null,
    call("eth_blockNumber", []),
    call("eth_getBalance", [owner, "pending"]),
  ]);
  check(
    chain === "0xdef1" && nonce === pending && Number(rarity[1]) === tier,
    "Changed chain, tier or nonce",
  );
  check(price[0] > 0n && price[0] <= value, "Requote");
  if (helper) check(lower(code) === selectedCode.runtime, "Helper mismatch");
  check(
    helper ? BigInt(ret) > 0n && BigInt(ret) <= value : ret === "0x",
    "Simulation changed",
  );
  const fees = purchaseFees(header.baseFeePerGas, purchaseGas(estimate));
  const fee = fees.signed.gasLimit * fees.signed.maxFeePerGas + l1;
  check(value + fee <= balance, "Insufficient ETH for gas");
  check(
    Number(latest) >= scan.block - (tag === "pending" ? 2 : 0) &&
      Number(latest) < deadline - 1 &&
      value + fee <= BigInt(available),
    "Stale quote or funds",
  );
  const emitter =
    helper ||
    getCreateAddress({
      from: getCreateAddress({ from: owner, nonce }),
      nonce: 1,
    });
  return {
    fee,
    preview: {
      kind: "rare",
      expiry: deadline,
      ...fees.display,
      baseFee: String(BigInt(header.baseFeePerGas)),
      gasBlock: Number(header.number),
      buyer: owner,
      id,
      tier,
      ahead,
      quoted: String(quoted),
      tolerancePercent: tolerance,
      estimatedGas: String(BigInt(estimate)),
      price: String(value),
      emitter,
      nonce,
    },
    transaction: {
      ...fees.signed,
      chainId: 57073,
      nonce: Number(nonce),
      value,
      data,
      to: helper || null,
    },
  };
}
export function rareFill(r, p) {
  const e = r.logs.find(
    (l) =>
      lower(l.address) === lower(p.emitter) &&
      l.topics[0] === abi.getEvent("Purchased").topicHash,
  );
  check(e, "Missing purchase event");
  const { buyer, id, ahead, cost } = abi.parseLog(e).args;
  check(
    lower(buyer) === lower(p.buyer) &&
      id === BigInt(p.id) &&
      ahead <= BigInt(p.ahead) &&
      cost > 0n &&
      cost <= BigInt(p.price),
    "Unexpected delivery",
  );
  check(
    r.logs.some(
      (l) =>
        lower(l.address) === mirror &&
        l.topics[0] ===
          "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" &&
        l.topics.length === 4 &&
        BigInt(l.topics[2]) === BigInt(buyer) &&
        BigInt(l.topics[3]) === id,
    ),
    "No NFT transfer",
  );
  return { cost, helper: p.emitter };
}
