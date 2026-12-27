const $ = (id) => document.getElementById(id);
const names = ["Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythic"];
const eth = (wei) => (Number(wei) / 1e18).toFixed(7) + " ETH";
const chain = "0xdef1";
let state,
  account,
  minimum = 0,
  page = 0,
  renderKey = "",
  reviewId = 0,
  plan;
const pageSize = 10;
function drawSky() {
  const ctx = $("sky").getContext("2d");
  let seed = 42;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = 0; i < 340; i++) {
    ctx.fillStyle = "rgba(199,241,255," + rand() * 0.75 + ")";
    ctx.fillRect(rand() * 1040, rand() * 440, rand() * 3 + 1, 2);
  }
  ctx.translate(708, 237);
  ctx.rotate(-0.32);
  ctx.strokeStyle = "#88edd533";
  ctx.lineWidth = 2;
  for (const r of [304, 388, 538]) {
    ctx.beginPath();
    ctx.ellipse(0, 0, r, r * 0.32, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, 162, 0, Math.PI * 2);
  ctx.clip();
  const g = ctx.createLinearGradient(0, -162, 0, 152);
  ["#aaf5dc", "#57cec0", "#2f8baa", "#344677", "#222944"].forEach((c, i) =>
    g.addColorStop(i / 4, c),
  );
  ctx.fillStyle = g;
  ctx.fillRect(-170, -170, 340, 340);
  for (let i = 0; i < 135; i++) {
    ctx.strokeStyle = rand() > 0.5 ? "#113e6033" : "#c3fff626";
    const y = rand() * 350 - 170;
    ctx.lineWidth = rand() * 10;
    ctx.beginPath();
    ctx.moveTo(-170, y);
    ctx.bezierCurveTo(-40, y + 70, 70, y - 24, 170, y + 26);
    ctx.stroke();
  }
  const shade = ctx.createRadialGradient(-90, -120, 20, -90, -120, 290);
  shade.addColorStop(0, "#ffffff55");
  shade.addColorStop(0.55, "#00000000");
  shade.addColorStop(1, "#080d24ee");
  ctx.fillStyle = shade;
  ctx.fillRect(-166, -166, 332, 332);
  ctx.restore();
  for (let i = 0; i < 20; i++) {
    ctx.strokeStyle = i === 0 ? "#ffdc92" : "#ffd99544";
    ctx.lineWidth = i === 0 ? 4 : 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, 300 + i * 1.6, 58 + i * 0.56, 0, -0.5, 3.6);
    ctx.stroke();
  }
  ctx.fillStyle = "#ffd69d";
  ctx.beginPath();
  ctx.arc(-205, -152, 19, 0, Math.PI * 2);
  ctx.fill();
}
drawSky();
function render() {
  const q = state.queue;
  $("mode").textContent = state.mode;
  const stale = Date.now() - state.updated > 4500;
  $("network").textContent =
    q && !stale
      ? "Ink  /  " +
        q.block.toLocaleString() +
        "  /  " +
        (state.feed.live ? "Subblocks live" : "Block feed")
      : "Syncing Ink";
  const notice = $("notice");
  notice.textContent = state.error || "";
  if (state.limit)
    notice.append(
      " Auto-buy limit " +
        eth(state.limit) +
        " · " +
        names[state.minTier] +
        " or higher.",
    );
  if (state.order) {
    const a = document.createElement("a");
    a.href = "https://explorer.inkonchain.com/tx/" + state.order.hash;
    a.textContent = " View #" + state.order.id + " transaction ↗";
    a.rel = "noreferrer";
    a.target = "_blank";
    notice.append(a);
  }
  if (!q) return;
  $("price").textContent = eth(q.price);
  $("leg").textContent = q.candidates.filter((w) => w.tier === 4).length;
  $("myth").textContent = q.candidates.filter((w) => w.tier === 5).length;
  $("summary").textContent =
    q.count +
    " dormant worlds · " +
    (q.candidates.length
      ? "Worlds before next Legendary+ · " +
        Math.min(...q.candidates.map((w) => w.ahead)) +
        ""
      : "No Legendary or Mythic in the queue");
  const query = $("find").value.trim().replace(/^#/, "");
  const worlds = q.worlds.filter(
    (w) => w.tier >= minimum && String(w.id).includes(query),
  );
  const pages = Math.max(1, Math.ceil(worlds.length / pageSize));
  page = Math.min(page, pages - 1);
  $("prev").disabled = !page;
  $("next").disabled = page === pages - 1;
  $("page").textContent =
    worlds.length + " matches · " + (page + 1) + " / " + pages;
  const visible = worlds.slice(page * pageSize, page * pageSize + pageSize);
  const key = JSON.stringify([visible, stale]);
  if (key === renderKey) return;
  renderKey = key;
  const rows = $("rows");
  rows.replaceChildren();
  if (!visible.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "No matching worlds. Watching the next block.";
    rows.append(p);
  }
  for (const w of visible) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML =
      '<span></span><b><i class="orb"></i></b><span></span><span class="weight"></span><button>Review</button>';
    const [ahead, world, tier, weight, button] = row.children;
    ahead.textContent = w.ahead;
    world.firstChild.classList.add("t" + w.tier);
    world.append("#" + w.id);
    tier.className = "t" + w.tier;
    tier.textContent = names[w.tier];
    weight.textContent = w.weight;
    button.disabled = stale;
    button.onclick = () => review(w);
    rows.append(row);
  }
}
async function refresh() {
  try {
    const response = await fetch("/status", {
      signal: AbortSignal.timeout(3500),
    });
    state = await response.json();
    render();
  } catch {
    $("network").textContent = "Disconnected";
    $("buy").disabled = true;
  } finally {
    setTimeout(refresh, 1000);
  }
}
function invalidate() {
  reviewId++;
  plan = null;
  $("buy").disabled = true;
}
async function connect() {
  if (!window.ethereum) throw Error("Install MetaMask to review a purchase.");
  const [addr] = await window.ethereum.request({
    method: "eth_requestAccounts",
  });
  if ((await window.ethereum.request({ method: "eth_chainId" })) !== chain)
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chain }],
    });
  account = addr;
  $("wallet").textContent = addr.slice(0, 6) + "…" + addr.slice(-4);
}
$("wallet").onclick = async () => {
  try {
    await connect();
  } catch (e) {
    $("notice").textContent = e.message;
  }
};
for (const name of ["accountsChanged", "chainChanged"])
  window.ethereum?.on?.(name, () => {
    account = null;
    invalidate();
    $("wallet").textContent = "Connect MetaMask";
    $("review").close();
  });
async function review(w) {
  if (!account) {
    try {
      await connect();
    } catch (e) {
      $("notice").textContent = e.message;
      return;
    }
  }
  invalidate();
  const request = reviewId;
  $("title").textContent = names[w.tier] + " #" + w.id;
  $("details").textContent = "Simulating purchase…";
  $("feedback").textContent = "";
  $("review").showModal();
  try {
    const response = await fetch("/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: account, id: w.id }),
    });
    const result = await response.json();
    if (request !== reviewId) return;
    if (!response.ok) throw Error(result.error);
    const p = result.preview;
    $("details").textContent =
      p.ahead +
      " ahead · " +
      eth(p.quoted) +
      " quoted\nMaximum price (+10%) " +
      eth(p.price) +
      "\nGas budget including estimated L1 fee " +
      eth(result.fee) +
      "\n\nThis creates a purchase contract on Ink. Unused ETH is refunded. If another buyer wins, you can still lose gas.";
    plan = result;
    $("buy").disabled = false;
  } catch (e) {
    if (request === reviewId) $("details").textContent = e.message;
  }
}
$("buy").onclick = async () => {
  if (!plan) return;
  const { transaction, preview } = plan;
  invalidate();
  try {
    if (
      (await ethereum.request({ method: "eth_chainId" })) !== chain ||
      Number(await ethereum.request({ method: "eth_blockNumber" })) >=
        preview.expiry - 2
    )
      throw Error("Review again for a fresh quote on Ink.");
    const hash = await ethereum.request({
      method: "eth_sendTransaction",
      params: [transaction],
    });
    const link = document.createElement("a");
    link.href = "https://explorer.inkonchain.com/tx/" + hash;
    link.textContent = "Submitted · Check receipt ↗";
    link.rel = "noreferrer";
    link.target = "_blank";
    $("feedback").replaceChildren(link);
  } catch (e) {
    $("feedback").textContent = e.message;
  }
};
$("close").onclick = () => $("review").close();
$("review").onclose = invalidate;
for (const b of document.querySelectorAll("[data-min]"))
  b.onclick = () => {
    for (const t of document.querySelectorAll("[data-min]"))
      t.setAttribute("aria-pressed", String(t === b));
    minimum = Number(b.dataset.min);
    page = 0;
    if (state) render();
  };
$("find").oninput = () => {
  page = 0;
  if (state) render();
};
$("next").onclick = () => {
  if (state) {
    page++;
    render();
  }
};
$("prev").onclick = () => {
  if (state) {
    page = Math.max(0, page - 1);
    render();
  }
};
refresh();
