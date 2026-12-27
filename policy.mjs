import { parseEther, Wallet, keccak256 } from "ethers";
import fs from "node:fs";
import { resolve } from "node:path";
import { check } from "./engine.mjs";
import { purchaseCap } from "./queue-fees.mjs";

export function config(args, env) {
  if (!args.length) return null;
  check(
    args.length === 1 && args[0] === "--arm-once",
    "Expected --arm-once or no arguments",
  );
  const limit = parseEther(env.MAX_TOTAL_ETH || "0");
  const minTier = Number(env.MIN_TIER || 4);
  check(
    limit > 0n && (minTier === 4 || minTier === 5),
    "Set MAX_TOTAL_ETH and choose MIN_TIER 4 or 5",
  );
  const path = resolve(env.KEY_FILE || ".");
  check(
    !path.startsWith(process.cwd() + "/"),
    "Store KEY_FILE outside the project",
  );
  const file = fs.lstatSync(path);
  check(
    file.isFile() && file.uid === process.getuid() && !(file.mode & 0o077),
    "Expected a private key file owned by you, mode 600",
  );
  let wallet;
  try {
    wallet = new Wallet(fs.readFileSync(path, "utf8").trim());
  } catch {
    throw Error("Invalid key file");
  }
  return { limit, minTier, wallet };
}

// The CLI can authorize a single attempt. HTTP requests can never arm the signer.
export function once({ wallet, limit, minTier }, persist, send) {
  let busy = false,
    spent = false;
  return async function attempt(scan, prepare, fresh) {
    if (spent || busy || !fresh()) return;
    const world = scan.candidates.find((w) => w.tier >= minTier);
    if (!world) return;
    check(purchaseCap(scan.price) < limit, "Target above the configured limit");
    busy = true;
    try {
      const task = await prepare(world);
      const tx = task.transaction;
      check(
        tx.chainId === 57073 &&
          tx.value === purchaseCap(scan.price) &&
          tx.value + task.fee <= limit &&
          tx.gasLimit * tx.maxFeePerGas <= task.fee,
        "Purchase and fees exceed the limit",
      );
      if (!fresh()) return;
      const raw = await wallet.signTransaction(tx);
      if (!fresh()) return;
      const hash = keccak256(raw);
      spent = true;
      // Commit the hash first. A timeout is never permission to sign again.
      persist({ ...task.preview, hash, time: Date.now() });
      check((await send(raw)) === hash, "Check the saved hash before retrying");
    } finally {
      busy = false;
    }
  };
}
