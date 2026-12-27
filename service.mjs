import fs from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { getAddress, toQuantity as hex } from "ethers";
import { check, rpc, broadcastSigned } from "./engine.mjs";
import { newScanner, prepareRare, rareFill } from "./rare.mjs";
import { createFeed } from "./speed.mjs";
import { config, once } from "./policy.mjs";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
process.umask(0o077);
const port = Number(process.env.PORT || 8752);
check(Number.isInteger(port) && port >= 1024 && port <= 65535, "Invalid PORT");
const origin = "http://127.0.0.1:" + port;
const encode = (o) =>
  JSON.stringify(o, (_, v) => (typeof v === "bigint" ? String(v) : v));
const bot = config(process.argv.slice(2), process.env);
const state = {
  queue: null,
  updated: 0,
  error: "",
  mode: bot ? "Armed once" : "Watch only",
  limit: bot?.limit,
  minTier: bot?.minTier,
};
const journal = ".state/order.json";
let stopped = false,
  settled = false;
if (fs.existsSync(journal)) {
  state.order = JSON.parse(fs.readFileSync(journal, "utf8"));
  check(
    !bot,
    "Previous order saved. Check its hash and archive .state/order.json before rearming.",
  );
}
function persist(order) {
  fs.mkdirSync(".state", { recursive: true, mode: 0o700 });
  fs.writeFileSync(journal, encode(order), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  state.order = order;
  state.mode = "Submitted";
}
const attempt = bot && once(bot, persist, broadcastSigned);
async function receipt() {
  if (!state.order || settled) return;
  const r = await rpc("eth_getTransactionReceipt", [state.order.hash]);
  if (!r) {
    if (Date.now() - state.order.time > 60000)
      state.mode = "Unconfirmed · check receipt";
    return;
  }
  if (r.status === "0x1") {
    state.paid = rareFill(r, state.order).cost;
    state.mode = "Purchased";
  } else state.mode = "Reverted";
  settled = true;
}
const feed = createFeed(() => {
  void poll(true);
});
const scanners = [newScanner(feed.sealed), newScanner(feed.pending)];
const active = [false, false];
const fresh = (header) =>
  Math.abs(Date.now() - Number(header.timestamp) * 1000) < 4500;
let latest = 0;
async function poll(pending = false) {
  const lane = Number(pending);
  if (active[lane] || stopped || (pending && (!bot || state.order))) return;
  active[lane] = true;
  try {
    const call = pending ? feed.pending : feed.sealed;
    const header = await call("eth_getBlockByNumber", [
      pending ? "pending" : "latest",
      false,
    ]);
    check(fresh(header), "Stale Ink block");
    const height = Number(header.number);
    if (pending ? height <= latest : height <= latest && !state.error) return;
    const scan = await scanners[lane](
      header.number,
      pending ? "pending" : header.number,
    );
    if (!pending) {
      latest = height;
      state.queue = scan;
      state.updated = Date.now();
      state.error = "";
      await receipt();
    }
    if (!attempt || state.order) return;
    await attempt(
      scan,
      async (world) => {
        const owner = bot.wallet.address;
        const balance = BigInt(
          await call("eth_getBalance", [owner, "pending"]),
        );
        return prepareRare({
          owner,
          balance,
          world,
          scan,
          header,
          tag: pending ? "pending" : "latest",
          call,
        });
      },
      () => !stopped && fresh(header) && height >= latest,
    );
  } catch (e) {
    if (!pending)
      state.error =
        state.order && !settled
          ? "Check transaction receipt"
          : e.message.slice(0, 96);
  } finally {
    active[lane] = false;
  }
}

// Only return an unsigned, simulated transaction to the browser.
async function review(req) {
  check(
    req.headers.origin === origin &&
      req.headers["content-type"] === "application/json",
    "Invalid origin",
  );
  let text = "";
  for await (const part of req) {
    text += part;
    check(text.length < 512, "Oversized request");
  }
  const { address, id } = JSON.parse(text);
  const owner = getAddress(address);
  check(owner !== bot?.wallet.address, "Use a separate wallet while armed");
  const scan = state.queue;
  check(scan && Date.now() - state.updated < 3500, "Wait for a fresh queue");
  const world = scan.worlds.find((w) => w.id === id);
  check(world, "World left the queue");
  const balance = BigInt(await rpc("eth_getBalance", [owner, "pending"]));
  const {
    transaction: t,
    preview,
    fee,
  } = await prepareRare({ owner, manual: true, world, scan, balance });
  return {
    preview,
    fee,
    transaction: {
      from: owner,
      data: t.data,
      value: hex(t.value),
      gas: hex(t.gasLimit),
      maxPriorityFeePerGas: hex(t.maxPriorityFeePerGas),
      maxFeePerGas: hex(t.maxFeePerGas),
      chainId: hex(t.chainId),
    },
  };
}
const files = new Map([
  ["/", "text/html"],
  ["/app.js", "text/javascript"],
  ["/style.css", "text/css"],
]);
const server = http.createServer(async (req, res) => {
  function reply(code, data, type = "application/json") {
    res.writeHead(code, {
      "Content-Type": type + "; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(type === "application/json" ? encode(data) : data);
  }
  if (req.headers.host !== origin.slice(7)) return reply(403, {});
  try {
    if (req.method === "POST" && req.url === "/review")
      return reply(200, await review(req));
    if (req.method !== "GET") return reply(405, {});
    if (req.url === "/status")
      return reply(200, { ...state, feed: feed.status() });
    if (!files.has(req.url)) return reply(404, {});
    reply(
      200,
      fs.readFileSync("public" + (req.url === "/" ? "/index.html" : req.url)),
      files.get(req.url),
    );
  } catch (e) {
    reply(400, { error: e.message.slice(0, 120) });
  }
});
server.listen(port, "127.0.0.1", () => {
  console.log(origin, state.mode, bot?.wallet.address ?? "");
  feed.ensure();
  void poll();
  setInterval(() => {
    feed.ensure();
    void poll();
  }, 500);
  if (bot)
    setInterval(() => {
      if (!feed.status().live) void poll(true);
    }, 250);
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    stopped = true;
    feed.close();
    server.close();
    process.exit(0);
  });
