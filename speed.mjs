// Separate read transports for sealed and preconfirmed Ink state.
import { brotliDecompressSync } from "node:zlib";
import { genesis } from "./genesis.mjs";
import { rpc } from "./engine.mjs";
const mirror = "0xcf485f69af7c7e797335279727263d1caade2134",
  transfer =
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export function hints(d) {
  const ids = new Set();
  for (const receipt of Object.values(d.metadata?.receipts || {})) {
    if (Number(receipt.status) !== 1) continue;
    for (const log of receipt.logs || []) {
      const t = log.topics;
      if (
        log.address?.toLowerCase() !== mirror ||
        t?.length !== 4 ||
        t[0] !== transfer ||
        !/^0x0{64}$/.test(t[2])
      )
        continue;
      const id = Number(t[3]);
      // A transfer to zero is only a hint. Merges can also emit this event.
      if (id > 0 && id < 5000 && (!genesis[id] || genesis[id][0] >= 4))
        ids.add(id);
    }
  }
  return [...ids];
}
function decode(raw) {
  if (typeof raw === "string") return JSON.parse(raw);
  const buf = Buffer.from(raw);
  return JSON.parse(
    (buf[0] === 123
      ? buf
      : brotliDecompressSync(buf, { maxOutputLength: 16777216 })
    ).toString(),
  );
}
function socket(url, onMessage, onClose) {
  let ws = null,
    opened = 0,
    last = 0,
    attempt = 0;
  function close() {
    const old = ws;
    ws = null;
    if (old) {
      onClose?.();
      try {
        old.close();
      } catch {}
    }
  }
  function ensure() {
    if (typeof WebSocket === "undefined") return;
    if (ws?.readyState === 1 && Date.now() - Math.max(last, opened) < 25000)
      return;
    if (Date.now() - attempt < 5000) return;
    close();
    attempt = Date.now();
    try {
      const w = (ws = new WebSocket(url));
      w.binaryType = "arraybuffer";
      w.onopen = () => {
        if (w === ws) opened = Date.now();
      };
      w.onmessage = (e) => {
        if (w !== ws) return;
        try {
          const d = decode(e.data);
          last = Date.now();
          onMessage(d, last);
        } catch {}
      };
      w.onclose = w.onerror = () => {
        if (w === ws) close();
      };
    } catch {
      close();
    }
  }
  return {
    ensure,
    close,
    get open() {
      return ws?.readyState === 1;
    },
    send: (d) => ws.send(JSON.stringify(d)),
    get age() {
      return ws && last ? Date.now() - last : null;
    },
  };
}
function transport(url, isPending) {
  let seq = 0,
    rtt = null;
  const waiting = new Map();
  let lastHeartbeat = 0;
  const link = socket(
    url,
    (msg, now) => {
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      clearTimeout(w.timer);
      if (msg.error || msg.result == null)
        return w.reject(Error("Ink RPC response error"));
      rtt = now - w.time;
      w.resolve(msg.result);
    },
    () => {
      for (const w of waiting.values()) {
        clearTimeout(w.timer);
        w.reject(Error("Disconnected"));
      }
      waiting.clear();
    },
  );
  async function fallback(method, params) {
    if (!isPending) return rpc(method, params);
    const response = await fetch("https://rpc-gel.inkonchain.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id: ++seq }),
      signal: AbortSignal.timeout(1400),
    });
    const d = await response.json();
    if (d.result == null || d.error) throw Error("Pending RPC unavailable");
    return d.result;
  }
  async function call(method, params = []) {
    if (!method.startsWith("eth_") || method.startsWith("eth_send"))
      throw Error("Read transport only");
    if (!link.open) return fallback(method, params);
    const id = ++seq;
    try {
      return await new Promise((resolve, reject) => {
        const t = setTimeout(
          () => {
            waiting.delete(id);
            reject(Error("RPC timeout"));
          },
          isPending ? 950 : 1300,
        );
        waiting.set(id, { time: Date.now(), resolve, reject, timer: t });
        try {
          link.send({ jsonrpc: "2.0", id, method, params });
        } catch (e) {
          clearTimeout(t);
          waiting.delete(id);
          reject(e);
        }
      });
    } catch (e) {
      if (isPending || e.message.includes("response error")) throw e;
      return fallback(method, params);
    }
  }
  function heartbeat() {
    if (
      !isPending ||
      !link.open ||
      Date.now() - lastHeartbeat < 10000 ||
      waiting.size
    )
      return;
    lastHeartbeat = Date.now();
    call("eth_chainId")
      .then((id) => {
        if (id !== "0xdef1") link.close();
      })
      .catch(() => link.close());
  }
  return {
    call,
    heartbeat,
    link,
    get rtt() {
      return rtt;
    },
  };
}
export function createFeed(onHint, onFrame = () => {}) {
  const sealed = transport("wss://ink-rpc.publicnode.com", false);
  const pending = transport("wss://ws-gel.inkonchain.com", true);
  let payload = null,
    lastBlock = 0,
    lastIndex = -1,
    total = 0,
    relevant = 0,
    gaps = 0,
    interval = 0,
    previous = 0;
  const sub = socket("wss://subblocks.inkonchain.com/ws", (d, now) => {
    const height = Number(d.metadata?.block_number),
      index = Number(d.index);
    if (
      !Number.isSafeInteger(height) ||
      height <= 0 ||
      !Number.isInteger(index) ||
      index < 0 ||
      height < lastBlock
    )
      return;
    if (height === lastBlock && payload === d.payload_id && index <= lastIndex)
      return;
    if (
      lastBlock &&
      ((height === lastBlock && index > lastIndex + 1) ||
        height > lastBlock + 1)
    )
      gaps++;
    if (
      index > 0 &&
      index === lastIndex + 1 &&
      previous &&
      height === lastBlock
    )
      interval = interval
        ? interval * 0.85 + (now - previous) * 0.15
        : now - previous;
    previous = now;
    payload = d.payload_id;
    lastBlock = height;
    lastIndex = index;
    total++;
    try {
      onFrame(d);
    } catch {}
    const ids = hints(d);
    if (ids.length) {
      relevant++;
      onHint({ height, index, ids, at: now });
    }
  });
  return {
    sealed: sealed.call,
    pending: pending.call,
    ensure() {
      sealed.link.ensure();
      pending.link.ensure();
      pending.heartbeat();
      sub.ensure();
    },
    close() {
      sub.close();
      pending.link.close();
      sealed.link.close();
    },
    status() {
      return {
        live: sub.open && sub.age != null && sub.age < 1800,
        height: lastBlock,
        index: lastIndex,
        total,
        relevant,
        gaps,
        interval: Math.round(interval),
        sealedRtt: sealed.rtt,
        pendingRtt: pending.rtt,
        pendingOpen: pending.link.open,
      };
    },
  };
}
