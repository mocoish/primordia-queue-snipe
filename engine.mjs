import { keccak256, toBeHex } from "ethers";
export const lower = (x) => String(x).toLowerCase();
export function check(ok, message) {
  if (!ok) throw Error(message);
}
const feeOracle = "0x420000000000000000000000000000000000000f";
const endpoints = [
  "https://ink-rpc.publicnode.com",
  "https://rpc-gel.inkonchain.com",
  "https://ink.drpc.org",
];
// Send the identical signed bytes to both routes. No second signature or nonce.
export async function broadcastSigned(raw, send = fetch) {
  const expected = keccak256(raw);
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "eth_sendRawTransaction",
    params: [raw],
  });
  return Promise.any(
    [endpoints[1], endpoints[0]].map(async (endpoint) => {
      const res = await send(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      });
      check(res.ok, "Broadcast endpoint unavailable");
      const j = await res.json();
      check(
        !j.error && j.result?.toLowerCase() === expected,
        "Unverified transaction hash",
      );
      return expected;
    }),
  );
}
export async function rpc(method, params = [], index = 0) {
  if (method === "eth_sendRawTransaction") return broadcastSigned(params[0]);
  try {
    const res = await fetch(endpoints[index], {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(4000),
    });
    const j = await res.json();
    if (j.error)
      throw Error(
        method +
          " failed" +
          (j.error.message?.includes("revert") ? " (reverted)" : ""),
      );
    return j.result;
  } catch (e) {
    if (
      index + 1 < endpoints.length &&
      method !== "eth_sendRawTransaction" &&
      !e.message.includes("revert")
    )
      return rpc(method, params, index + 1);
    throw e;
  }
}
export async function dataFee(bytes, call = rpc) {
  return BigInt(
    await call("eth_call", [
      { to: feeOracle, data: "0xf1c7a58b" + toBeHex(bytes, 32).slice(2) },
      "latest",
    ]),
  );
}
