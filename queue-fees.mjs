import { toQuantity } from "ethers";
// Ink Karst / EIP-7825. Upper bound for simulation and signing.
export const queueGasLimit = 1n << 24n;

export function purchaseFees(base, gas = queueGasLimit) {
  const tip = purchaseTip;
  if (base == null || BigInt(base) <= 0n)
    throw Error("Ink base fee unavailable");
  const fee = BigInt(base);
  const maxFeePerGas = tip + fee * 2n;
  const maxPriorityFeePerGas = tip;
  return {
    signed: { type: 2, gasLimit: gas, maxFeePerGas, maxPriorityFeePerGas },
    rpc: {
      gas: toQuantity(gas),
      type: "0x2",
      maxFeePerGas: toQuantity(maxFeePerGas),
      maxPriorityFeePerGas: toQuantity(maxPriorityFeePerGas),
    },
    display: {
      gasLimit: String(gas),
      gasPrice: String(fee + tip),
      maxFeePerGas: String(maxFeePerGas),
      maxPriorityFeePerGas: String(tip),
    },
  };
}

export const purchaseTip = 1_000_000_000n;
export const tolerance = 10;
export const gasBuffer = 8;
export const purchaseCap = (quote) =>
  (BigInt(quote) * (100n + BigInt(tolerance))) / 100n;
export function purchaseGas(estimate) {
  const n = BigInt(estimate);
  if (n < 21000n || n > queueGasLimit)
    throw Error("Invalid purchase gas estimate");
  const buffered = (n * (100n + BigInt(gasBuffer)) + 99n) / 100n;
  return buffered < queueGasLimit ? buffered : queueGasLimit;
}
