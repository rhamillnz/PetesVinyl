/* Pete's Vinyl - front end. Plain JavaScript, no frameworks, no build step. */
"use strict";

// ------------------------------------------------------------------ helpers
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const app = $("#app");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(path, options = {}) {
  const opts = { headers: {}, ...options };
  if (opts.body && typeof opts.body !== "string") {
    opts.body = JSON.stringify(opts.body);
    opts.headers["Content-Type"] = "application/json";
  }
  const resp = await fetch(path, opts);
  let data = null;
  try { data = await resp.json(); } catch (_) { /* empty body */ }
  if (!resp.ok) {
    const detail = data && data.detail ? (typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail)) : resp.statusText;
    throw new Error(detail || "Something went wrong");
  }
  return data;
}

function money(value, currency = "NZD") {
  if (value === null || value === undefined || value === "" || isNaN(value)) return "—";
  const v = Number(value);
  const prefix = { NZD: "$", USD: "US$", AUD: "A$", GBP: "£", EUR: "€" }[currency] ?? currency + " ";
  return prefix + (Number.isInteger(v) ? v.toString() : v.toFixed(2));
}

let toastTimer;
$("#toast").addEventListener("click", () => { $("#toast").hidden = true; });
function toast(message, isError = false) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 9000 : 5000);
}

function loadingHTML(message) {
  return `<div class="panel loading"><div class="big-disc spin"></div><div>${esc(message)}</div></div>`;
}

const store = {
  get(key, fallback = null) { try { return localStorage.getItem(key) ?? fallback; } catch (_) { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch (_) { /* private mode */ } },
};

// ------------------------------------------------------------------ modal
function openModal(html, { wide = false } = {}) {
  const modal = $("#modal");
  const box = $("#modalBox");
  box.className = "modal-box" + (wide ? " wide" : "");
  box.innerHTML = html;
  modal.hidden = false;
  const first = box.querySelector("input, button, a");
  if (first) first.focus();
  return box;
}
function closeModal() { $("#modal").hidden = true; $("#modalBox").innerHTML = ""; }
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });

function confirmBox(message, yesLabel = "Yes", danger = false) {
  return new Promise((resolve) => {
    const box = openModal(`
      <h2>${esc(message)}</h2>
      <div class="row" style="margin-top:24px">
        <button class="btn ${danger ? "btn-red" : "btn-green"}" data-yes>${esc(yesLabel)}</button>
        <button class="btn btn-ghost" data-no>No, go back</button>
      </div>`);
    box.querySelector("[data-yes]").onclick = () => { closeModal(); resolve(true); };
    box.querySelector("[data-no]").onclick = () => { closeModal(); resolve(false); };
  });
}

function showPhoto(url) {
  openModal(`<img src="${esc(url)}" alt="Record photo"><div class="row" style="justify-content:center;margin-top:12px"><button class="btn" onclick="closeModal()">Close</button></div>`, { wide: true });
}

async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove();
  }
  toast(`Copied the ${what}! Now click in the website box and press Ctrl + V to paste.`);
}

// ------------------------------------------------------------------ shared data
const CONDITIONS = [
  ["NM", "Like new", "Barely played"],
  ["VG+", "Very good", "Light wear, plays great"],
  ["VG", "Good", "Some crackle"],
  ["G+", "Well played", "Noticeable noise"],
  ["G", "Rough", "Heavily played"],
];
const COVER_CONDITIONS = [
  ["NM", "Like new", "Crisp and clean"],
  ["VG+", "Very good", "Light wear"],
  ["VG", "Good", "Some wear"],
  ["G+", "Well worn", "Noticeable wear"],
  ["G", "Rough", "Heavy wear"],
];
const STATE_LABEL = { collection: "In my collection", ready: "Ready to list", for_sale: "For sale", away: "Away", sold: "Sold" };
const GENRES = ["Blues", "Brass & Military", "Children's", "Classical", "Electronic", "Folk, World, & Country", "Funk / Soul",
  "Hip Hop", "Jazz", "Latin", "Non-Music", "Pop", "Reggae", "Rock", "Stage & Screen"];
const STATUS_WORDS = { not_listed: "Not listed", ready: "Ready to paste", draft: "Draft saved", listed: "For sale ✅", sold: "Sold 🎉", ended: "Taken down" };
let platformsCache = null;

async function getPlatforms() {
  if (!platformsCache) platformsCache = (await api("/api/platforms")).platforms;
  return platformsCache;
}
function platformName(id) {
  if (id === "fair") return "a record fair";
  const p = (platformsCache || []).find((x) => x.id === id);
  return p ? p.name : id;
}

async function refreshStats() {
  try {
    const s = await api("/api/stats");
    $("#stats").innerHTML = `
      <div class="stat"><b>${s.total}</b><span>Records</span></div>
      <div class="stat"><b>${s.for_sale}</b><span>For sale</span></div>
      ${s.away ? `<div class="stat"><b>${s.away}</b><span>Away</span></div>` : ""}
      <div class="stat"><b>${money(s.collection_value)}</b><span>Worth</span></div>
      <div class="stat"><b>${money(s.sold_total)}</b><span>Sold so far</span></div>`;
  } catch (_) { /* header stats are optional */ }
}

async function refreshBackup() {
  try {
    const b = await api("/api/backup");
    const dot = $("#backupDot");
    dot.className = "dot " + (!b.folder ? "bad" : b.last_result.startsWith("Backed up") ? "ok" : "warn");
    $("#backupBtn").title = b.last_backup ? `Last backed up ${b.last_backup}` : "Not backed up yet";
  } catch (_) { /* ignore */ }
}

$("#backupBtn").addEventListener("click", async () => {
  const btn = $("#backupBtn");
  btn.disabled = true;
  toast("Backing up to Google Drive…");
  try {
    const res = await api("/api/backup", { method: "POST" });
    toast(res.message, !res.ok);
  } catch (e) { toast(e.message, true); }
  btn.disabled = false;
  refreshBackup();
});

$("#quitBtn").addEventListener("click", async () => {
  if (!(await confirmBox("Close Pete's Vinyl?", "Yes, close it", true))) return;
  toast("Saving a backup and closing…");
  let note = "";
  try {
    note = (await api("/api/quit", { method: "POST" })).message || "";
  } catch (e) {
    // A network error (TypeError) means the server has already gone, which is what we wanted.
    // Any other error means it did NOT close, so say so instead of pretending.
    if (!(e instanceof TypeError)) {
      toast(`It didn't close: ${e.message}. This may be an older copy of the app. Run Stop_PetesVinyl.bat instead.`, true);
      return;
    }
  }
  document.body.innerHTML = `
    <main style="min-height:100vh;display:grid;place-items:center;text-align:center">
      <div class="panel" style="max-width:640px">
        <div class="big-disc" style="margin:0 auto 20px"></div>
        <h1>Pete's Vinyl has closed.</h1>
        <p style="font-size:1.2rem">${note ? esc(note) + "<br>" : ""}You can now close this window.<br>
        To open it again, double-click <b>Pete's Vinyl</b> on the desktop.</p>
      </div></main>`;
  setTimeout(() => window.close(), 800);
});

// Links to other websites (TradeMe, eBay, Discogs, Popsike, Facebook...) open in Pete's NORMAL Chrome, where he's
// already logged in, instead of a new window of the app's own private browser profile.
document.addEventListener("click", async (e) => {
  const a = e.target.closest("a[href]");
  if (!a) return;
  let url;
  try { url = new URL(a.getAttribute("href"), location.href); } catch (_) { return; }
  if (!/^https?:$/.test(url.protocol) || url.host === location.host) return;
  e.preventDefault();
  try {
    const r = await api("/api/open-url", { method: "POST", body: { url: url.href } });
    toast(`Opening it in ${r.browser}. Look for the new tab there.`);
  } catch (_) {
    window.open(url.href, "_blank", "noopener");     // fall back to the old way
  }
});

// ------------------------------------------------------------------ router
const flags = { identify: new Set(), value: new Set() };
let cleanup = null;

async function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  closeModal();
  refreshStats();
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  window.scrollTo(0, 0);
  if (Date.now() - lastVersionCheck > 20000) { lastVersionCheck = Date.now(); checkVersion(); }
  try {
    if (parts[0] === "add") return await renderPhotos(null);
    if (parts[0] === "recheck") return await renderRecheck();
    if (parts[0] === "settings") return await renderSettings(parts[1] === "find");
    if (parts[0] === "logs") return await renderLogs();
    if (parts[0] === "cordys") return await renderCordys();
    if (parts[0] === "groups") return await renderGroups();
    if (parts[0] === "group" && parts[1]) return await renderGroup(Number(parts[1]));
    if (parts[0] === "print") return await renderPrint(parts[1] ? Number(parts[1]) : null);
    if (parts[0] === "record" && parts[1]) {
      const id = Number(parts[1]);
      const page = parts[2] || "";
      if (page === "photos") return await renderPhotos(id);
      if (page === "details") return await renderDetails(id);
      if (page === "price") return await renderPrice(id);
      if (page === "sell") return await renderSell(id);
      return await renderRecord(id);
    }
    return await renderHome();
  } catch (e) {
    if (e.message === "Not Found") showRestartBanner();
    const stale = e.message === "Not Found"
      ? "This page needs a newer version of the app than the one that's running. Please restart Pete's Vinyl (see the message at the top)."
      : e.message;
    app.innerHTML = `<div class="panel"><h2>Oops, something went wrong</h2><p>${esc(stale)}</p><a class="btn" href="#/">Back to my records</a></div>`;
  }
}
window.addEventListener("hashchange", route);

function stepsBar(id, current) {
  const steps = [["photos", "Photos"], ["details", "Check details"], ["price", "Price"], ["sell", "Sell"]];
  const idx = steps.findIndex((s) => s[0] === current);
  return `<nav class="steps" aria-label="Steps">${steps.map(([key, label], i) => {
    const cls = i < idx ? "done" : i === idx ? "current" : "";
    const inner = `<span class="num">${i < idx ? "✓" : i + 1}</span>${label}`;
    return id ? `<a class="step ${cls}" href="#/record/${id}/${key}">${inner}</a>` : `<span class="step ${cls}">${inner}</span>`;
  }).join("")}</nav>`;
}

// ------------------------------------------------------------------ HOME: the jukebox wall
const home = { state: store.get("pv.filter", "").replace("cordys", "away"), band: store.get("pv.band", ""), q: "", selecting: false,
  picked: new Set(), group: "", genre: store.get("pv.genre", ""), sort: store.get("pv.sort", "artist") };
function inGenre(r, genre) {
  if (!genre) return true;
  return genre === "none" ? !genresOf(r).length : genresOf(r).includes(genre);
}
// Records worth this much or more are the rare ones: too good for a general auction.
const RARE_FROM = 100;
const isRare = (r) => Number(r.suggested_price) >= RARE_FROM;
function inBand(r, band) {
  if (!band) return true;
  if (band === "none") return !r.suggested_price;
  if (band === "rare") return isRare(r);
  return !!r.suggested_price && !isRare(r);
}

async function renderHome() {
  app.innerHTML = loadingHTML("Loading your records…");
  const [data, groupList] = await Promise.all([api(`/api/records?q=${encodeURIComponent(home.q)}`), getGroups(true)]);
  await getPlatforms();
  if (home.group && !groupList.some((g) => g.id === Number(home.group))) home.group = "";
  const everything = data.records;
  const all = everything.filter((r) => (!home.group || r.group_ids.includes(Number(home.group))) && inGenre(r, home.genre));
  const counts = { "": all.length, collection: 0, ready: 0, for_sale: 0, away: 0, sold: 0 };
  all.forEach((r) => { counts[r.state] += 1; });
  counts.collection += counts.ready;
  const inState = all.filter((r) => !home.state || r.state === home.state || (home.state === "collection" && r.state === "ready"));
  const shown = inState.filter((r) => inBand(r, home.band));
  const bands = [["", "Any price"], ["under", `Under $${RARE_FROM}`], ["rare", `⭐ Rare: $${RARE_FROM} and over`], ["none", "No price yet"]];
  const tabs = [["", "All"], ["collection", "In my collection"], ["for_sale", "For sale"], ["away", "📦 Away"], ["sold", "Sold"]];
  const genreCount = new Map();
  everything.forEach((r) => genresOf(r).forEach((g) => genreCount.set(g, (genreCount.get(g) || 0) + 1)));
  const noGenre = everything.filter((r) => !genresOf(r).length).length;
  const genreOptions = [["", "All genres"], ...[...genreCount.keys()].sort().map((g) => [g, `${g} (${genreCount.get(g)})`]),
    ...(noGenre ? [["none", `No genre yet (${noGenre})`]] : [])];
  const groupOptions = [["", "All records"], ...groupList.map((g) => [String(g.id), `${KIND_ICON[g.kind]} ${g.name}`])];
  const select = (id, label, options, value) => `<label class="home-select">${label}
    <select id="${id}">${options.map(([v, w]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(w)}</option>`).join("")}</select></label>`;

  app.innerHTML = `
    <div class="home-bar">
      <a class="btn btn-huge" href="#/add">➕ Add a Record</a>
      <input class="search" id="search" type="search" placeholder="🔍  Find a record…" value="${esc(home.q)}" aria-label="Find a record">
      <a class="btn btn-green" href="#/recheck">🔄 Recheck prices</a>
      <a class="btn btn-chrome" href="#/cordys">🔨 Export to Cordy's Auction</a>
      <button class="btn ${home.selecting ? "" : "btn-chrome"}" id="selToggle">${home.selecting ? "✖ Stop selecting" : "☑ Select several records"}</button>
    </div>
    ${home.selecting ? `<div class="select-bar" id="selectBar">
      <b id="selCount"></b>
      <button class="btn btn-chrome btn-small" id="selAll">Tick all ${shown.length} shown</button>
      <button class="btn btn-chrome btn-small" id="selNone">Untick all</button>
      <span class="spacer"></span>
      <button class="btn btn-small" id="selOut">📦 Check out to an auction or fair</button>
      <button class="btn btn-chrome btn-small" id="selCol">⭐ Add to a collection</button>
      <div class="hint">Tap records to tick them. Use the buttons below (For sale, Under $100, a genre and so on) to show just the ones you want first.</div>
    </div>` : ""}
    <div class="home-bar">
      <div class="tabs" role="group" aria-label="Show">
        ${tabs.map(([key, label]) => `<button class="tab" data-state="${key}" aria-pressed="${home.state === key}">${label} (${counts[key]})</button>`).join("")}
      </div>
    </div>
    <div class="home-bar">
      <div class="tabs" role="group" aria-label="Price">
        ${bands.map(([key, label]) => `<button class="tab band ${key === "rare" ? "rare" : ""}" data-band="${key}" aria-pressed="${home.band === key}">${label} (${inState.filter((r) => inBand(r, key)).length})</button>`).join("")}
      </div>
    </div>
    <div class="home-bar home-filters">
      ${select("genreSel", "🎸 Genre", genreOptions, home.genre)}
      ${select("groupSel", "📦 Show", groupOptions, home.group)}
      ${select("sortSel", "Sort", [["artist", "Artist A–Z"], ["genre", "By genre"]], home.sort)}
      <span class="spacer"></span>
      <a class="btn btn-chrome btn-small" href="#/groups">📦 Auctions, fairs &amp; collections</a>
      <a class="btn btn-chrome btn-small" href="#/print">🖨 Print a list</a>
      <button class="btn btn-chrome btn-small" type="button" onclick="showWhatsNew()">🆕 What's new</button>
    </div>
    ${home.band === "rare" && shown.length ? `<p class="rare-note">⭐ These are the rare ones. Keep them out of the general auction and sell them on a specialist record site instead.</p>` : ""}
    ${shown.length ? jukeboxHTML(shown, home.sort) : emptyHTML(everything.length)}`;

  $("#selToggle").addEventListener("click", () => { home.selecting = !home.selecting; home.picked = new Set(); renderHome(); });
  if (home.selecting) {
    const known = new Set(all.map((r) => r.id));
    home.picked = new Set([...home.picked].filter((rid) => known.has(rid)));
    const paintSel = () => {
      const n = home.picked.size;
      $("#selCount").textContent = `${n} ticked`;
      $("#selOut").disabled = !n; $("#selCol").disabled = !n;
      $$(".card[data-id]").forEach((c) => c.classList.toggle("chosen", home.picked.has(Number(c.dataset.id))));
    };
    $$(".card[data-id]").forEach((c) => c.addEventListener("click", (e) => {
      e.preventDefault();
      const rid = Number(c.dataset.id);
      if (home.picked.has(rid)) home.picked.delete(rid); else home.picked.add(rid);
      paintSel();
    }));
    $("#selAll").addEventListener("click", () => { shown.forEach((r) => home.picked.add(r.id)); paintSel(); });
    $("#selNone").addEventListener("click", () => { home.picked = new Set(); paintSel(); });
    const afterPick = () => { home.picked = new Set(); renderHome(); };
    $("#selOut").addEventListener("click", () => chooseGroup([...home.picked], "event", afterPick));
    $("#selCol").addEventListener("click", () => chooseGroup([...home.picked], "collection", afterPick));
    paintSel();
  }
  $$(".tab[data-state]").forEach((t) => t.addEventListener("click", () => { home.state = t.dataset.state; store.set("pv.filter", home.state); renderHome(); }));
  $$(".tab[data-band]").forEach((t) => t.addEventListener("click", () => { home.band = t.dataset.band; store.set("pv.band", home.band); renderHome(); }));
  $("#genreSel").addEventListener("change", (e) => { home.genre = e.target.value; store.set("pv.genre", home.genre); renderHome(); });
  $("#groupSel").addEventListener("change", (e) => { home.group = e.target.value; renderHome(); });
  $("#sortSel").addEventListener("change", (e) => { home.sort = e.target.value; store.set("pv.sort", home.sort); renderHome(); });
  let timer;
  $("#search").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(async () => { home.q = e.target.value; await renderHome(); const s = $("#search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 350);
  });
  $$(".letter-bar button[data-letter]").forEach((b) => b.addEventListener("click", () => {
    const target = document.getElementById(`letter-${b.dataset.letter}`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  $$(".letter-bar button[data-genre]").forEach((b) => b.addEventListener("click", () => {
    const target = document.getElementById(b.dataset.genre);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  refreshStats();
}

// Sort key: artist then album, ignoring case and a leading "The ". Unnamed records go last, under "?".
function sortKey(r) {
  const clean = (t) => (t || "").trim().toLowerCase().replace(/^(the|a|an)\s+/, "");
  return `${clean(r.artist) || "\uffff"}\u0000${clean(r.album_title)}`;
}
function letterOf(r) {
  const c = ((r.artist || "").trim().toLowerCase().replace(/^(the|a|an)\s+/, "")[0] || "").toUpperCase();
  if (!c) return "?";
  return /[A-Z]/.test(c) ? c : "#";
}

// A Wurlitzer-style selection window: records in A-Z order, each with a selection code like A1, A2, B1...
function jukeboxHTML(records, sort = "artist") {
  const sorted = [...records].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  if (sort === "genre") return genreBoxHTML(sorted);
  const groups = new Map();
  sorted.forEach((r) => {
    const l = letterOf(r);
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l).push(r);
  });
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ#?"];
  const bar = letters.map((l) => groups.has(l)
    ? `<button type="button" data-letter="${l === "#" ? "num" : l === "?" ? "unknown" : l}" title="Jump to ${l}">${l}</button>`
    : `<span class="off">${l}</span>`).join("");
  const anchor = (l) => (l === "#" ? "num" : l === "?" ? "unknown" : l);
  const sections = [...groups.entries()].map(([l, list]) => `
    <section class="letter-group" id="letter-${anchor(l)}">
      <h2 class="letter-heading"><span>${l === "?" ? "Not named yet" : l}</span></h2>
      <div class="wall">${list.map((r, i) => cardHTML(r, `${l === "?" ? "•" : l}${i + 1}`)).join("")}</div>
    </section>`).join("");
  return `<div class="jukebox-window">
    <div class="letter-bar" role="navigation" aria-label="Jump to a letter">${bar}</div>
    ${sections}
  </div><div class="grille" aria-hidden="true"></div>`;
}

// The same wall of records, in one section per genre (a record with two genres shows under its first one).
function genreBoxHTML(sorted) {
  const groups = new Map();
  sorted.forEach((r) => {
    const g = genresOf(r)[0] || "";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
  });
  const names = [...groups.keys()].sort((a, b) => (a === "") - (b === "") || a.localeCompare(b));
  const anchor = (g) => `genre-${(g || "none").replace(/[^A-Za-z0-9]+/g, "-")}`;
  const bar = names.map((g) => `<button type="button" data-genre="${anchor(g)}">${esc(g || "No genre yet")}</button>`).join("");
  const sections = names.map((g) => `
    <section class="letter-group" id="${anchor(g)}">
      <h2 class="letter-heading"><span>${esc(g || "No genre yet")}</span></h2>
      <div class="wall">${groups.get(g).map((r) => cardHTML(r)).join("")}</div>
    </section>`).join("");
  return `<div class="jukebox-window">
    <div class="letter-bar genre-bar" role="navigation" aria-label="Jump to a genre">${bar}</div>
    ${sections}
  </div><div class="grille" aria-hidden="true"></div>`;
}

function emptyHTML(total) {
  if (total) return `<div class="panel empty"><h2>No records here</h2><p>Try another button above, or clear the search box.</p></div>`;
  return `<div class="panel empty"><div class="big-disc"></div><h2>Welcome, ${esc(settingsName())}!</h2>
    <p style="font-size:1.2rem">You haven't added any records yet.<br>Press the big gold <b>Add a Record</b> button to start.</p>
    <p style="margin-top:22px"><a class="btn btn-chrome" href="#/settings/find">📚 Had records before? Find your old library</a></p></div>`;
}
function settingsName() { return store.get("pv.name", "Pete"); }

function cardHTML(r, code = "") {
  const img = r.images.front ? `<img src="${esc(r.images.front)}" alt="" loading="lazy">` : "";
  const listedOn = (platformsCache || []).filter((p) => r[`${p.id}_status`] === "listed").map((p) => p.name);
  let badge = `<span class="badge ${r.state}">${STATE_LABEL[r.state]}</span>`;
  if (r.state === "away" && r.away) badge = `<span class="badge away" title="Away at ${esc(r.away.name)}">${KIND_ICON[r.away.kind]} ${esc(r.away.name)}</span>`;
  let price = r.suggested_price ? money(r.suggested_price) : "";
  if (r.state === "sold") price = money(r.sold_price);
  const priceTag = price ? `<span class="price">${price}</span>` : `<span class="price none">No price yet</span>`;
  return `
    <a class="card" href="#/record/${r.id}" data-id="${r.id}">
      <div class="card-img"><span class="tick" aria-hidden="true">✓</span>${img}${isRare(r) && r.state !== "sold" ? `<div class="rare-flag">⭐ Rare</div>` : ""}${r.state === "sold" ? `<div class="sold-stamp">SOLD ${money(r.sold_price)}</div>` : ""}</div>
      <div class="strip">
        ${code ? `<span class="code">${esc(code)}</span>` : ""}
        <div class="artist">${esc(r.artist || "Unknown artist")}</div>
        <div class="album">${esc(r.album_title || "Untitled")}</div>
      </div>
      <div class="card-foot">${priceTag}${badge}</div>
      ${listedOn.length ? `<div class="sites">On: ${esc(listedOn.join(", "))}</div>` : ""}
    </a>`;
}

// ------------------------------------------------------------------ Cordy's auction export
const CORDYS_STYLES = [
  ["template", "⭐ Cordy's own template (what they asked for)", "One zip file: their spreadsheet (item number, heading, description) with the records numbered 1, 2, 3… and square photos named to match: 1.jpg, then 1-1.jpg, 1-2.jpg for extra photos of the same record."],
  ["sheet", "📊 Spreadsheet and photos", "One zip file: a spreadsheet with a row for each record, and all the photos numbered to match. Best if Cordy's want to load everything into their own system."],
  ["folders", "📁 One folder per record", "One zip file with a folder for each record, holding its photos and a description. Best if they enter each record by hand."],
  ["pdf", "📖 PDF catalogue", "One file with a page for each record, showing its photos and details. Easy to read, print or email."],
];
const cordysChoice = { ids: new Set(), style: "template", small: true, prices: false };

function fileSize(bytes) {
  return bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

async function renderCordys() {
  app.innerHTML = loadingHTML("Loading your records…");
  const data = await api("/api/records");
  await getPlatforms();
  const records = data.records.filter((r) => r.state !== "sold").sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const known = new Set(records.map((r) => r.id));
  cordysChoice.ids = new Set([...cordysChoice.ids].filter((id) => known.has(id)));

  const rowHTML = (r) => {
    const listed = (platformsCache || []).filter((p) => p.id !== "cordys" && r[`${p.id}_status`] === "listed").map((p) => p.name);
    const notes = [r.away ? `<span class="badge away">${KIND_ICON[r.away.kind]} ${esc(r.away.name)}</span>` : "",
      r.suggested_price ? money(r.suggested_price) : "No price yet",
      isRare(r) ? `<span class="badge ready">⭐ Rare: better on a specialist site</span>` : "",
      r.cordys_exported_at ? `Exported ${esc(ago(r.cordys_exported_at))}` : "",
      listed.length ? `For sale on ${esc(listed.join(", "))}` : ""].filter(Boolean).join(" · ");
    return `<label class="cordys-row">
      <input type="checkbox" data-id="${r.id}" ${cordysChoice.ids.has(r.id) ? "checked" : ""}>
      <span class="cordys-thumb">${r.images.front ? `<img src="${esc(r.images.front)}" alt="" loading="lazy">` : ""}</span>
      <span><b>${esc(r.artist || "Unknown artist")}</b><br>${esc(r.album_title || "Untitled")}
      ${notes ? `<br><small class="muted">${notes}</small>` : ""}</span></label>`;
  };

  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/">⬅ Back to all my records</a></div>
    <div class="panel">
      <h1>Export to Cordy's Auction</h1>
      <p>Wrap up your photos and descriptions into one file to send to Cordy's. Your records aren't changed.</p>
      <h2>1. Tick the records</h2>
      ${records.length ? `<div class="row" style="margin-bottom:12px">
        <button class="btn btn-small" id="cordysUnder">Tick all under $${RARE_FROM}</button>
        <button class="btn btn-chrome btn-small" id="cordysSent">Tick the ones I've wrapped up</button>
        <button class="btn btn-chrome btn-small" id="cordysAll">Tick all</button>
        <button class="btn btn-chrome btn-small" id="cordysNone">Untick all</button>
        <b id="cordysCount"></b></div>
      <div class="cordys-list">${records.map(rowHTML).join("")}</div>
      <div id="cordysRare"></div>` : `<p>You have no unsold records to export yet.</p>`}
      <h2>2. Choose a style</h2>
      ${CORDYS_STYLES.map(([key, name, about]) => `<label class="cordys-style">
        <input type="radio" name="cordysStyle" value="${key}" ${cordysChoice.style === key ? "checked" : ""}>
        <span><b>${name}</b><br>${about}</span></label>`).join("")}
      <h2>3. Extras</h2>
      <label class="cordys-style" id="cordysSmallRow"><input type="checkbox" id="cordysSmall" ${cordysChoice.small ? "checked" : ""}>
        <span><b>Make the photos smaller</b><br>Easier to email. Untick to send the full-size photos. (The PDF and Cordy's own template always use smaller photos; the template's are square and under 1 MB each.)</span></label>
      <label class="cordys-style"><input type="checkbox" id="cordysPrices" ${cordysChoice.prices ? "checked" : ""}>
        <span><b>Include my suggested prices</b><br>Left off to begin with, because Cordy's set their own estimates with you.</span></label>
      <p style="margin-top:20px"><button class="btn btn-green btn-block" id="cordysGo">🎁 Wrap them up</button></p>
      <div id="cordysResult"></div>
      <h2 style="margin-top:28px">4. When they go to Cordy's</h2>
      <p>Check the ticked records out to the auction they're in, so the app shows them as <b>away</b>.
        After the sale, open the auction (📦 Auctions, fairs &amp; collections on the home screen) and say which ones sold.</p>
      <div class="row">
        <button class="btn" id="cordysMark">📦 Check the ticked records out to an auction</button>
      </div>
    </div>`;

  const paint = () => {
    const n = cordysChoice.ids.size;
    const count = $("#cordysCount");
    if (count) count.textContent = `${n} of ${records.length} ticked`;
    $("#cordysGo").disabled = !n;
    $("#cordysMark").disabled = !n;
    const rare = records.filter((r) => cordysChoice.ids.has(r.id) && isRare(r));
    const unpriced = records.filter((r) => cordysChoice.ids.has(r.id) && !r.suggested_price);
    const warn = $("#cordysRare");
    if (warn) warn.innerHTML = [
      rare.length ? `<div class="ai-box warn" style="margin-top:14px"><span class="icon">⭐</span><div><b>${rare.length} rare record${rare.length === 1 ? " is" : "s are"} ticked</b> (worth $${RARE_FROM} or more): ${esc(rare.map((r) => `${r.artist || "Unknown artist"} - ${r.album_title || "Untitled"}`).join("; "))}.<br>
        These usually do better on a specialist record site than in a general auction. <button class="btn btn-small" id="cordysDropRare" style="margin-top:8px">Untick the rare ones</button></div></div>` : "",
      unpriced.length ? `<div class="ai-box warn" style="margin-top:14px"><span class="icon">❓</span><div><b>${unpriced.length} ticked record${unpriced.length === 1 ? " has" : "s have"} no price yet</b>, so I can't tell whether ${unpriced.length === 1 ? "it's" : "they're"} rare. Check the price first if you're not sure.</div></div>` : "",
    ].join("");
    if ($("#cordysDropRare")) $("#cordysDropRare").addEventListener("click", () => setOnly((r) => cordysChoice.ids.has(r.id) && !isRare(r)));
    const fixedSize = cordysChoice.style === "pdf" || cordysChoice.style === "template";
    $("#cordysSmallRow").style.opacity = fixedSize ? ".5" : "1";
    $("#cordysSmall").disabled = fixedSize;
  };
  const setOnly = (want) => {
    cordysChoice.ids = new Set(records.filter(want).map((r) => r.id));
    $$(".cordys-row input").forEach((box) => { box.checked = cordysChoice.ids.has(Number(box.dataset.id)); });
    paint();
  };
  const setAll = (on) => setOnly(() => on);
  $$(".cordys-row input").forEach((box) => box.addEventListener("change", () => {
    const id = Number(box.dataset.id);
    if (box.checked) cordysChoice.ids.add(id); else cordysChoice.ids.delete(id);
    paint();
  }));
  if (records.length) {
    $("#cordysAll").addEventListener("click", () => setAll(true));
    $("#cordysUnder").addEventListener("click", () => setOnly((r) => !!r.suggested_price && !isRare(r)));
    $("#cordysSent").addEventListener("click", () => {
      setOnly((r) => !!r.cordys_exported_at && !r.away);
      if (!cordysChoice.ids.size) toast("Every record you've wrapped up is already checked out to an auction or fair.");
    });
    $("#cordysNone").addEventListener("click", () => setAll(false));
  }
  const checkOut = (ids) => chooseGroup(ids, "event", () => { cordysChoice.ids = new Set(); renderCordys(); });
  $("#cordysMark").addEventListener("click", () => checkOut([...cordysChoice.ids]));
  $$('input[name="cordysStyle"]').forEach((r) => r.addEventListener("change", () => { cordysChoice.style = r.value; paint(); }));
  $("#cordysSmall").addEventListener("change", (e) => { cordysChoice.small = e.target.checked; });
  $("#cordysPrices").addEventListener("change", (e) => { cordysChoice.prices = e.target.checked; });

  $("#cordysGo").addEventListener("click", async () => {
    const go = $("#cordysGo");
    const box = $("#cordysResult");
    go.disabled = true;
    box.innerHTML = loadingHTML("Wrapping up your records. With lots of photos this can take a few minutes…");
    box.scrollIntoView({ behavior: "smooth", block: "center" });
    try {
      const res = await api("/api/cordys/export", { method: "POST", body: {
        record_ids: [...cordysChoice.ids], style: cordysChoice.style,
        small_photos: cordysChoice.small, include_prices: cordysChoice.prices } });
      box.innerHTML = `<div class="helper-card done">
        <h3>✅ All wrapped up</h3>
        <p>${res.records} record${res.records === 1 ? "" : "s"}, ${res.photos} photo${res.photos === 1 ? "" : "s"}, ${fileSize(res.size)}.</p>
        <p>${res.fits_email ? "This is small enough to email." : "This is too big for most email. Share it from Google Drive or put it on a USB stick instead."}</p>
        ${res.warnings.length ? `<p><b>Worth checking:</b></p><ul>${res.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
        <div class="row">
          <a class="btn btn-small" href="/api/cordys/file/${encodeURIComponent(res.file)}" download>💾 Save a copy</a>
          <button class="btn btn-chrome btn-small" id="cordysFolder">📂 Show me the file</button>
        </div>
        <p style="margin-top:14px">Once you've sent it and Cordy's have the records:</p>
        <button class="btn btn-small" id="cordysMarkThese">📦 Check these ${res.records} out to an auction</button></div>`;
      $("#cordysMarkThese").addEventListener("click", () => checkOut(res.record_ids));
      $("#cordysFolder").addEventListener("click", () => api("/api/cordys/open-folder", { method: "POST" }));
      box.scrollIntoView({ behavior: "smooth", block: "center" });
      toast("All wrapped up.");
    } catch (e) {
      box.innerHTML = `<div class="helper-card"><p>${esc(e.message)}</p></div>`;
    }
    go.disabled = false;
  });
  paint();
}

// ------------------------------------------------------------------ auctions, fairs and collections
// An auction or fair is somewhere records go away to, then sell or come home. A collection is just a list.
const KIND_ICON = { auction: "🔨", fair: "🎪", collection: "⭐" };
const KIND_NAME = { auction: "Auction", fair: "Record fair", collection: "Collection" };
const KIND_ABOUT = { auction: "Records go to Cordy's for a sale", fair: "Records go with you, then sell or come home",
  collection: "A list of your own, like Keepers" };
let groupsCache = null;
async function getGroups(fresh = false) {
  if (!groupsCache || fresh) groupsCache = (await api("/api/groups")).groups;
  return groupsCache;
}
function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function niceDate(iso) {
  if (!iso) return "";
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}
function pvRef(id) { return `PV${String(id).padStart(4, "0")}`; }
// Genres are kept as "Rock; Pop" (one of Discogs' genres, "Folk, World, & Country", has commas in it).
function genresOf(r) { return (r.genre || "").split(";").map((g) => g.trim()).filter(Boolean); }
function groupDates(g) {
  return [g.drop_off ? `Leaves home ${niceDate(g.drop_off)}` : "", g.sale_date ? `Sale ${niceDate(g.sale_date)}` : ""].filter(Boolean).join(" · ");
}
const isPast = (g) => g.kind !== "collection" && !!g.sale_date && g.sale_date < today();

function groupForm(group, kind, onSaved) {
  const g = group || { name: "", kind: kind || "auction", code: "", drop_off: "", sale_date: "", notes: "" };
  let k = g.kind;
  const box = openModal(`
    <h2>${group ? "✏️ Change the details" : "➕ New auction, fair or collection"}</h2>
    <div class="field"><span class="label">What is it?</span>
      <div class="choices" id="gKind">${Object.keys(KIND_NAME).map((key) => `<button type="button" class="choice" data-k="${key}" aria-pressed="${k === key}">${KIND_ICON[key]} ${KIND_NAME[key]}<small>${KIND_ABOUT[key]}</small></button>`).join("")}</div></div>
    <div class="field"><label for="gName">Name</label>
      <input type="text" id="gName" value="${esc(g.name)}" placeholder="e.g. Cordy's February auction"></div>
    <div id="gEvent">
      <div class="field" id="gAuction"><label for="gCode">Cordy's auction number (if you know it)</label>
        <input type="text" id="gCode" value="${esc(g.code)}" placeholder="e.g. X0039">
        <span class="hint">It's in the auction's web address on cordys.co.nz, and lets the app open the auction's page for you.</span></div>
      <div class="row">
        <div class="field"><label for="gDrop">Records leave home on</label><input type="date" id="gDrop" value="${esc(g.drop_off)}"></div>
        <div class="field"><label for="gSale">Sale day (or the day it ends)</label><input type="date" id="gSale" value="${esc(g.sale_date)}"></div>
      </div>
    </div>
    <div class="field"><label for="gNotes">Notes</label><textarea id="gNotes" style="min-height:70px">${esc(g.notes)}</textarea></div>
    <div class="row"><button class="btn btn-green" id="gSave">Save</button><button class="btn btn-ghost" onclick="closeModal()">Cancel</button></div>`);
  const paint = () => { $("#gEvent", box).hidden = k === "collection"; $("#gAuction", box).hidden = k !== "auction"; };
  $("#gKind", box).addEventListener("click", (e) => {
    const b = e.target.closest(".choice"); if (!b) return;
    k = b.dataset.k;
    $$("#gKind .choice", box).forEach((x) => x.setAttribute("aria-pressed", x === b));
    paint();
  });
  $("#gSave", box).addEventListener("click", async () => {
    const body = { name: $("#gName", box).value.trim(), kind: k, notes: $("#gNotes", box).value.trim(),
      code: k === "auction" ? $("#gCode", box).value.trim() : "",
      drop_off: k === "collection" ? "" : $("#gDrop", box).value, sale_date: k === "collection" ? "" : $("#gSale", box).value };
    try {
      const saved = await api(group ? `/api/groups/${group.id}` : "/api/groups", { method: group ? "PUT" : "POST", body });
      groupsCache = null;
      closeModal();
      onSaved(saved);
    } catch (e) { toast(e.message, true); }
  });
  paint();
  $("#gName", box).focus();
}

// Check ticked records out to an auction or fair (mode "event"), or add them to a collection (mode "collection").
async function chooseGroup(ids, mode, done, pick = null) {
  const all = await getGroups(true);
  const list = all.filter((g) => (mode === "collection" ? g.kind === "collection" : g.kind !== "collection" && (!isPast(g) || g.id === pick)));
  const n = ids.length;
  const s = n === 1 ? "" : "s";
  const chosen = pick || (list[0] && list[0].id);
  const box = openModal(`
    <h2>${mode === "collection" ? `⭐ Add ${n} record${s} to a collection` : `📦 Check out ${n} record${s}`}</h2>
    ${list.length ? `<div class="field"><span class="label">${mode === "collection" ? "Which collection?" : "Where are they going?"}</span>
      <div class="pick-list">${list.map((g) => `<label class="cordys-style"><input type="radio" name="gPick" value="${g.id}" ${g.id === chosen ? "checked" : ""}>
        <span><b>${KIND_ICON[g.kind]} ${esc(g.name)}</b>${groupDates(g) ? `<br><small class="muted">${esc(groupDates(g))}</small>` : ""}</span></label>`).join("")}</div></div>`
      : `<p>${mode === "collection" ? "You haven't made any collections yet." : "There are no auctions or fairs coming up yet."}</p>`}
    <p><button class="btn btn-chrome btn-small" id="gNew">➕ Make a new ${mode === "collection" ? "collection" : "auction or fair"}</button></p>
    ${mode === "collection" ? "" : `<div class="field"><label for="gWhen">The day they leave home</label>
      <input type="date" id="gWhen" value="${today()}">
      <span class="hint">Change this if you're catching up afterwards, for example after a fair.</span></div>`}
    <div class="row"><button class="btn btn-green" id="gGo" ${list.length ? "" : "disabled"}>${mode === "collection" ? "Add them" : "Check them out"}</button>
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button></div>`);
  const dropOff = () => {
    const g = list.find((x) => x.id === Number(($('input[name="gPick"]:checked', box) || {}).value));
    if (g && g.drop_off && $("#gWhen", box)) $("#gWhen", box).value = g.drop_off;
  };
  $$('input[name="gPick"]', box).forEach((r) => r.addEventListener("change", dropOff));
  dropOff();
  $("#gNew", box).addEventListener("click", () => groupForm(null, mode === "collection" ? "collection" : "auction",
    (g) => chooseGroup(ids, mode, done, g.id)));
  $("#gGo", box).addEventListener("click", async () => {
    const picked = $('input[name="gPick"]:checked', box);
    if (!picked) { toast("Pick one first.", true); return; }
    const g = list.find((x) => x.id === Number(picked.value));
    try {
      const res = await api(`/api/groups/${g.id}/add`, { method: "POST", body: { record_ids: ids, date: $("#gWhen", box) ? $("#gWhen", box).value : "" } });
      closeModal();
      toast([`${res.added} record${res.added === 1 ? "" : "s"} ${mode === "collection" ? "added to" : "checked out to"} ${g.name}.`,
        res.moved ? `${res.moved} moved there from ${res.moved_from.join(", ")}.` : "",
        res.skipped_sold ? `${res.skipped_sold} already sold, so left alone.` : ""].filter(Boolean).join(" "));
      refreshStats();
      if (done) done(res, g);
    } catch (e) { toast(e.message, true); }
  });
}

function groupCardHTML(g) {
  const counts = g.kind === "collection" ? `${g.out_now} record${g.out_now === 1 ? "" : "s"}`
    : [g.out_now ? `${g.out_now} away` : "", g.sold ? `${g.sold} sold (${money(g.sold_total)})` : "", g.back ? `${g.back} back` : ""].filter(Boolean).join(" · ") || "No records yet";
  return `<a class="group-card ${isPast(g) && !g.out_now ? "past" : ""}" href="#/group/${g.id}">
    <span class="g-icon">${KIND_ICON[g.kind]}</span>
    <span><b>${esc(g.name)}</b>${g.code ? ` <small class="muted">${esc(g.code)}</small>` : ""}<br>
      <small>${esc([groupDates(g), counts].filter(Boolean).join(" · "))}</small>
      ${isPast(g) && g.out_now ? `<br><small class="warn-text">The sale's over: say what happened to the ${g.out_now} still away.</small>` : ""}</span></a>`;
}

async function renderGroups() {
  const all = await getGroups(true);
  const section = (kinds, title, empty) => {
    const list = all.filter((g) => kinds.includes(g.kind));
    return `<h2>${title}</h2>${list.length ? `<div class="group-list">${list.map(groupCardHTML).join("")}</div>` : `<p class="muted">${empty}</p>`}`;
  };
  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/">⬅ Back to all my records</a>
      <span class="spacer"></span><a class="btn btn-chrome btn-small" href="#/print">🖨 Print a list</a></div>
    <div class="panel">
      <h1>📦 Auctions, fairs and collections</h1>
      <p>Make one for each Cordy's auction or record fair, then check records out to it. You'll always know which records are away and where,
        and afterwards you say which ones sold. Collections are your own lists, like <i>Keepers</i>, and a record can be in as many as you like.</p>
      <div class="row"><button class="btn btn-green" id="newEvent">➕ New auction or fair</button><button class="btn btn-chrome" id="newCol">⭐ New collection</button></div>
      ${section(["auction", "fair"], "Auctions and fairs", "None yet. Press ➕ New auction or fair, and type in the dates Cordy's gave you.")}
      ${section(["collection"], "Collections", "None yet.")}
    </div>`;
  const open = (g) => { location.hash = `#/group/${g.id}`; };
  $("#newEvent").addEventListener("click", () => groupForm(null, "auction", open));
  $("#newCol").addEventListener("click", () => groupForm(null, "collection", open));
}

async function renderGroup(id) {
  const data = await api(`/api/groups/${id}`);
  const g = data.group;
  const isEvent = g.kind !== "collection";
  const lots = g.kind === "auction";
  const members = data.members.sort((a, b) => {
    if (lots && (a.trip.lot || b.trip.lot)) return (a.trip.lot || "￿").localeCompare(b.trip.lot || "￿", undefined, { numeric: true });
    return sortKey(a.record).localeCompare(sortKey(b.record));
  });
  const others = isEvent ? (await getGroups(true)).filter((x) => x.kind !== "collection" && x.id !== g.id && !isPast(x)) : [];
  const away = members.filter((m) => !m.trip.back_at);
  const notSold = members.filter((m) => m.record.state !== "sold");
  const row = ({ record: r, trip: t }) => {
    const out = !t.back_at;
    const status = out ? `<span class="badge away">Away</span>`
      : t.outcome === "sold" ? `<span class="badge sold">Sold ${money(t.price)}</span>`
      : `<span class="badge collection">${t.outcome === "moved" ? "Moved on" : "Came home"}</span>`;
    return `<div class="g-row" data-id="${r.id}">
      <a class="cordys-thumb" href="#/record/${r.id}">${r.images.front ? `<img src="${esc(r.images.front)}" alt="" loading="lazy">` : ""}</a>
      <div class="g-what"><small class="muted">${pvRef(r.id)}</small> <b>${esc(r.artist || "Unknown artist")}</b><br>${esc(r.album_title || "Untitled")}
        <br><small class="muted">${esc([genresOf(r).join(", "), r.suggested_price ? `Price ${money(r.suggested_price)}` : ""].filter(Boolean).join(" · "))}</small></div>
      ${!isEvent ? `<div class="g-actions"><button class="btn btn-ghost btn-small" data-act="remove">✕ Take out of this collection</button></div>` : `
      ${lots ? `<label class="g-lot">Lot<input type="text" class="lot" value="${esc(t.lot || "")}" inputmode="numeric"></label>` : ""}
      <div class="g-status">${status}</div>
      <div class="g-actions">${out ? `
        <input type="number" class="price" min="0" step="1" placeholder="$" aria-label="What it sold for">
        <button class="btn btn-green btn-small" data-act="sold">💰 Sold</button>
        <button class="btn btn-chrome btn-small" data-act="home">🏠 Came home</button>
        ${others.length ? `<button class="btn btn-chrome btn-small" data-act="move">➡ Next sale</button>` : ""}
        <button class="btn btn-ghost btn-small" data-act="remove" title="Checked out by mistake? This takes it off as if it never went.">✕</button>`
        : `<button class="btn btn-ghost btn-small" data-act="out" title="Pressed the wrong button? This puts it back to away.">↩ Undo</button>`}</div>`}
    </div>`;
  };
  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/groups">⬅ All auctions, fairs and collections</a></div>
    <div class="panel">
      <h1>${KIND_ICON[g.kind]} ${esc(g.name)}</h1>
      <p class="muted">${esc([KIND_NAME[g.kind], g.code, groupDates(g)].filter(Boolean).join(" · "))}</p>
      ${g.notes ? `<p>${esc(g.notes)}</p>` : ""}
      ${isEvent ? `<p class="g-sums"><b>${away.length}</b> away · <b>${g.sold}</b> sold${g.sold ? ` for ${money(g.sold_total)}` : ""} · <b>${g.back}</b> back</p>`
        : `<p class="g-sums"><b>${members.length}</b> record${members.length === 1 ? "" : "s"}</p>`}
      <div class="row">
        <button class="btn btn-small" id="gAdd">➕ Add records</button>
        <a class="btn btn-chrome btn-small" href="#/print/${g.id}">🖨 Print this list</a>
        ${lots && notSold.length ? `<button class="btn btn-chrome btn-small" id="gCordys">🎁 Wrap these up for Cordy's</button>` : ""}
        ${g.code ? `<a class="btn btn-chrome btn-small" href="https://www.cordys.co.nz/auctions/${encodeURIComponent(g.code)}/catalogue?category=Music" target="_blank" rel="noopener">🌐 Open it on Cordy's website</a>` : ""}
        <button class="btn btn-chrome btn-small" id="gEdit">✏️ Change details</button>
        <button class="btn btn-ghost btn-small" id="gDelete">🗑 Delete</button>
      </div>
      ${isEvent && away.length ? `<div class="ai-box" style="margin-top:18px"><span class="icon">🧾</span><div>
        <b>After the sale:</b> for each record that sold, type the price and press <b>💰 Sold</b>. Then press <b>🏠 Came home</b>${others.length ? " or <b>➡ Next sale</b>" : ""} for the rest.
        <div class="row" style="margin-top:12px"><label>Date of the sale <input type="date" id="gDay" value="${esc(g.sale_date && g.sale_date <= today() ? g.sale_date : today())}"></label>
          <button class="btn btn-chrome btn-small" id="gAllHome">🏠 All ${away.length} still away came home</button></div></div></div>` : ""}
      <div class="g-list">${members.length ? members.map(row).join("")
        : `<p class="muted">Nothing in here yet. Press <b>➕ Add records</b>, tick the records, then press ${isEvent ? "<b>📦 Check out</b>" : "<b>⭐ Add to a collection</b>"}.</p>`}</div>
    </div>`;

  const send = async (items, msg) => {
    try {
      await api(`/api/groups/${id}/checkin`, { method: "POST", body: { items, date: $("#gDay") ? $("#gDay").value : "" } });
      if (msg) toast(msg);
      renderGroup(id);
      refreshStats();
    } catch (e) { toast(e.message, true); }
  };
  $$(".g-row").forEach((rowEl) => {
    const rid = Number(rowEl.dataset.id);
    const lot = $(".lot", rowEl);
    const price = $(".price", rowEl);
    if (lot) lot.addEventListener("change", () => api(`/api/groups/${id}/checkin`, { method: "POST", body: { items: [{ record_id: rid, lot: lot.value }] } })
      .then(() => toast("Lot number saved.")).catch((e) => toast(e.message, true)));
    if (price) price.addEventListener("keydown", (e) => { if (e.key === "Enter") $('[data-act="sold"]', rowEl).click(); });
    rowEl.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-act]"); if (!b) return;
      const act = b.dataset.act;
      if (act === "sold") {
        if (price.value === "") { toast("Type what it sold for first.", true); price.focus(); return; }
        send([{ record_id: rid, outcome: "sold", price: Number(price.value), lot: lot ? lot.value : null }], "Marked as sold. Nice one!");
      } else if (act === "home") {
        send([{ record_id: rid, outcome: "home" }], "Back in your collection.");
      } else if (act === "out") {
        send([{ record_id: rid, outcome: "out" }], "Okay, it's back to being away here.");
      } else if (act === "move") {
        moveDialog(others, (to) => send([{ record_id: rid, outcome: "move", move_to: to.id }], `Moved to ${to.name}.`));
      } else if (act === "remove") {
        const ask = isEvent ? "Take this record off the list, as if it was never checked out?" : "Take this record out of this collection?";
        if (!(await confirmBox(ask, "Yes, take it off"))) return;
        await api(`/api/groups/${id}/remove`, { method: "POST", body: { record_ids: [rid] } });
        renderGroup(id);
        refreshStats();
      }
    });
  });
  $("#gAdd").addEventListener("click", () => {
    Object.assign(home, { selecting: true, picked: new Set(), state: "", group: "" });
    location.hash = "#/";
    toast(`Tick the records, then press ${isEvent ? "📦 Check out" : "⭐ Add to a collection"} and pick ${g.name}.`);
  });
  if ($("#gCordys")) $("#gCordys").addEventListener("click", () => {
    cordysChoice.ids = new Set(notSold.map((m) => m.record.id));
    location.hash = "#/cordys";
  });
  if ($("#gAllHome")) $("#gAllHome").addEventListener("click", async () => {
    if (await confirmBox(`Mark all ${away.length} records still away as back home?`, "Yes, they came home")) {
      send(away.map((m) => ({ record_id: m.record.id, outcome: "home" })), `${away.length} records are back in your collection.`);
    }
  });
  $("#gEdit").addEventListener("click", () => groupForm(g, g.kind, () => renderGroup(id)));
  $("#gDelete").addEventListener("click", async () => {
    const ask = isEvent ? `Delete ${g.name}? Records still away there come back to your collection. Sales already saved stay saved.`
      : `Delete the collection ${g.name}? The records themselves stay in your library.`;
    if (!(await confirmBox(ask, "Yes, delete it", true))) return;
    await api(`/api/groups/${id}`, { method: "DELETE" });
    groupsCache = null;
    toast("Deleted.");
    location.hash = "#/groups";
  });
}

function moveDialog(others, onPick) {
  const box = openModal(`
    <h2>➡ Which sale is it going to next?</h2>
    <div class="pick-list">${others.map((g, i) => `<label class="cordys-style"><input type="radio" name="mPick" value="${g.id}" ${i === 0 ? "checked" : ""}>
      <span><b>${KIND_ICON[g.kind]} ${esc(g.name)}</b>${groupDates(g) ? `<br><small class="muted">${esc(groupDates(g))}</small>` : ""}</span></label>`).join("")}</div>
    <div class="row" style="margin-top:18px"><button class="btn btn-green" id="mGo">Move it</button><button class="btn btn-ghost" onclick="closeModal()">Cancel</button></div>`);
  $("#mGo", box).addEventListener("click", () => {
    const to = others.find((g) => g.id === Number($('input[name="mPick"]:checked', box).value));
    closeModal();
    onPick(to);
  });
}

// ------------------------------------------------------------------ printable lists
async function renderPrint(groupId) {
  const opts = { sort: store.get("pv.printSort", "artist"), which: store.get("pv.printWhich", "unsold"), boxes: store.get("pv.printBoxes", "") };
  let records;
  let title;
  let g = null;
  if (groupId) {
    const data = await api(`/api/groups/${groupId}`);
    g = data.group;
    const isEvent = g.kind !== "collection";
    records = data.members.filter((m) => !isEvent || !m.trip.back_at).map((m) => ({ ...m.record, lot: m.trip.lot || "" }));
    title = g.name;
    if (opts.boxes === "") opts.boxes = isEvent ? "yes" : "no";
  } else {
    records = (await api("/api/records")).records.filter((r) => r.state !== "sold" && (opts.which === "unsold" || (opts.which === "home" ? r.state !== "away" : r.state === "away")));
    title = `${settingsName()}'s records`;
    if (opts.boxes === "") opts.boxes = "no";
  }
  const lots = !!g && g.kind === "auction";   // always a Lot column for an auction, to write the numbers in by hand
  const byLot = (a, b) => (a.lot || "￿").localeCompare(b.lot || "￿", undefined, { numeric: true });
  const firstGenre = (r) => genresOf(r)[0] || "￿";
  records.sort((a, b) => (opts.sort === "lot" && lots ? byLot(a, b)
    : opts.sort === "genre" ? firstGenre(a).localeCompare(firstGenre(b)) || sortKey(a).localeCompare(sortKey(b))
    : sortKey(a).localeCompare(sortKey(b))));
  const boxes = opts.boxes === "yes";
  const cols = 6 + (lots ? 1 : 0) + (boxes ? 2 : 1);   // Ref, Artist, Title, Year, Genre, Price + Lot + tick boxes
  let lastGenre = null;
  const rows = records.map((r) => {
    let head = "";
    if (opts.sort === "genre" && firstGenre(r) !== lastGenre) {
      lastGenre = firstGenre(r);
      head = `<tr class="p-head"><td colspan="${cols}">${esc(lastGenre === "￿" ? "No genre yet" : lastGenre)}</td></tr>`;
    }
    return `${head}<tr>
      ${boxes ? `<td class="p-box">☐ $______</td><td class="p-box">☐</td>` : `<td class="p-box">☐</td>`}
      <td>${pvRef(r.id)}</td>${lots ? `<td>${esc(r.lot)}</td>` : ""}
      <td><b>${esc(r.artist || "Unknown artist")}</b></td><td>${esc(r.album_title || "Untitled")}${r.disc_count > 1 ? ` (${r.disc_count}LP)` : ""}</td>
      <td>${esc(r.year_pressed || "")}</td><td>${esc(genresOf(r).join(", "))}</td>
      <td class="p-price">${r.suggested_price ? money(r.suggested_price) : ""}</td></tr>`;
  }).join("");
  const select = (key, label, options) => `<label>${label} <select data-opt="${key}">${options.map(([v, w]) =>
    `<option value="${v}" ${opts[key] === v ? "selected" : ""}>${w}</option>`).join("")}</select></label>`;
  app.innerHTML = `
    <div class="row no-print" style="margin-bottom:18px">
      <a class="btn btn-chrome btn-small" href="${g ? `#/group/${g.id}` : "#/"}">⬅ Back</a>
      ${select("sort", "Sort by", [["artist", "Artist A–Z"], ["genre", "Genre"], ...(lots ? [["lot", "Lot number"]] : [])])}
      ${g ? "" : select("which", "Which records", [["unsold", "Everything not sold"], ["home", "Only the ones at home"], ["away", "Only the ones away"]])}
      ${select("boxes", "Tick boxes", [["yes", "Sold $ and Came home"], ["no", "Just one"]])}
      <span class="spacer"></span><button class="btn btn-green" id="printGo">🖨 Print</button></div>
    <div class="print-sheet">
      <h1>${esc(title)}</h1>
      <p>${records.length} record${records.length === 1 ? "" : "s"}${g && groupDates(g) ? ` · ${esc(groupDates(g))}` : ""} · printed ${esc(niceDate(today()))}</p>
      <table class="print-table"><thead><tr>
        ${boxes ? "<th>Sold</th><th>Came home</th>" : "<th>✓</th>"}<th>Ref</th>${lots ? "<th>Lot</th>" : ""}<th>Artist</th><th>Title</th><th>Year</th><th>Genre</th><th>Price</th>
      </tr></thead><tbody>${rows || `<tr><td colspan="${cols}">No records to show.</td></tr>`}</tbody></table>
      ${boxes ? `<p class="p-total">Total sold: $____________</p>` : ""}
    </div>`;
  $$("[data-opt]").forEach((s) => s.addEventListener("change", () => {
    const keys = { sort: "pv.printSort", which: "pv.printWhich", boxes: "pv.printBoxes" };
    store.set(keys[s.dataset.opt], s.value);
    renderPrint(groupId);
  }));
  $("#printGo").addEventListener("click", () => window.print());
}

// ------------------------------------------------------------------ genres (Settings)
async function genresPanel(el) {
  const s = await api("/api/genres");
  const busy = s.running;
  el.innerHTML = `
    <p><b>${s.have}</b> record${s.have === 1 ? " has" : "s have"} a genre.
      ${s.waiting ? `<b>${s.waiting}</b> can be filled in from Discogs (about ${s.minutes} minute${s.minutes === 1 ? "" : "s"}).` : ""}
      ${s.no_discogs ? `${s.no_discogs} ha${s.no_discogs === 1 ? "s" : "ve"} no Discogs pressing picked, so pick their genre by hand under ✏️ Change details.` : ""}</p>
    ${busy ? `<p>⏳ Filling in genres: <b>${s.done}</b> of ${s.total} done. You can keep using the app while it works.</p>
      <button type="button" class="btn btn-ghost btn-small" id="genreStop">Stop for now</button>`
      : `${s.message ? `<p>${esc(s.message)}</p>` : ""}${s.waiting ? `<button type="button" class="btn btn-green" id="genreGo">🎸 Fill in genres from Discogs</button>` : ""}`}`;
  if ($("#genreGo", el)) $("#genreGo", el).addEventListener("click", async () => { await api("/api/genres/fill", { method: "POST" }); genresPanel(el); });
  if ($("#genreStop", el)) $("#genreStop", el).addEventListener("click", async () => { await api("/api/genres/stop", { method: "POST" }); setTimeout(() => genresPanel(el), 500); });
  if (busy) setTimeout(() => { if (document.body.contains(el)) genresPanel(el); }, 3000);
}

// ------------------------------------------------------------------ STEP 1: photos
const SLOTS = [
  { key: "front", label: "Front cover", say: "the FRONT COVER", tip: "Hold the record sleeve up so it fills the picture.", icon: "🖼️" },
  { key: "back", label: "Back cover", say: "the BACK COVER", tip: "Turn the sleeve over. Make sure the small writing is in focus.", icon: "📜" },
  { key: "disc_a", label: "Side A label", say: "the SIDE A LABEL", tip: "Take the record out and show the middle label of Side A.", icon: "💿" },
  { key: "disc_b", label: "Side B label", say: "the SIDE B LABEL", tip: "Flip the record over and show the Side B label.", icon: "💿" },
];

// Quick way (all Cordy's auction needs): one photo of the front cover with the record pulled part-way out,
// so the middle label shows too.
const QUICK_SLOT = { key: "front", label: "Cover + record", say: "the FRONT COVER with the RECORD POKING OUT",
  tip: "Slide the record part-way out of the cover so its middle label shows, then hold both up together.", icon: "🖼️" };

// Look records up one after another in the background, so Pete can keep photographing.
let lookupQueue = Promise.resolve();
function lookUpLater(recordId) {
  lookupQueue = lookupQueue
    .then(() => api(`/api/records/${recordId}/identify`, { method: "POST" }))
    .then(() => api("/api/estimate-value", { method: "POST", body: { record_id: recordId } }))
    .then(() => { if (!location.hash.replace(/^#\/?/, "")) renderHome(); else refreshStats(); })
    .catch(() => { /* it stays in the library; opening it tries again */ });
}

async function renderPhotos(id) {
  const rec = id ? await api(`/api/records/${id}`) : null;
  const shots = {};          // new photos taken this visit (data URLs)
  const existing = { ...(rec ? rec.images : {}) };
  const hasFullSet = ["back", "disc_a", "disc_b"].some((k) => existing[k]);
  let mode = hasFullSet ? "full" : store.get("pv.photoMode", "full");   // "quick" = one photo, "full" = covers and labels
  const baseSlots = () => (mode === "quick"
    ? [QUICK_SLOT, ...SLOTS.slice(1).filter((s) => shots[s.key] || existing[s.key])]   // never hide a photo already taken
    : SLOTS);
  const slots = [...baseSlots()];  // the standard photos, plus any extras (more discs, inserts, close-ups)
  let extraSeq = 0;
  let discCount = rec ? rec.disc_count : 1;
  ((rec && rec.extras) || []).forEach((e) => {
    extraSeq = Math.max(extraSeq, Number(e.key.split("_")[1]));
    slots.push({ key: e.key, label: e.label, say: e.label, tip: "Tap the red button to retake this photo.", icon: "📷", extra: true });
    existing[e.key] = e.url;
  });
  let current = 0;
  let stream = null;

  app.innerHTML = `
    ${stepsBar(id, "photos")}
    <div class="mode-bar" role="group" aria-label="How many photos">
      <button type="button" class="mode" data-mode="quick"><b>⚡ Quick: one photo</b><small>Front cover with the record poking out. All Cordy's needs.</small></button>
      <button type="button" class="mode" data-mode="full"><b>📚 Full set: four photos</b><small>Front, back and both labels. Best for selling online.</small></button>
    </div>
    <div class="grid-2">
      <div>
        <div class="camera-frame">
          <video id="video" autoplay playsinline muted></video>
          <div class="flash" id="flash"></div>
          <div class="camera-msg" id="camMsg">Starting the camera…</div>
        </div>
        <div class="sharp-row" id="sharpRow" aria-live="polite">
          <span class="sharp-title">Focus</span>
          <div class="sharp-bar"><i id="sharpFill"></i></div>
          <b id="sharpLabel">…</b>
        </div>
        <details class="cam-controls" id="camControls"><summary>🎛️ Focus and light controls</summary><div id="camControlsBody"></div></details>
        <div class="thumbs" id="thumbs"></div>
        <div class="extras-bar">
          <span class="label">More to photograph?</span>
          <button class="btn btn-chrome btn-small" data-extra="disc">💿 Another record in the cover</button>
          <button class="btn btn-chrome btn-small" data-extra="art">🖼️ Poster, insert or artwork</button>
          <button class="btn btn-chrome btn-small" data-extra="inner">📄 Inner sleeve</button>
          <button class="btn btn-chrome btn-small" data-extra="damage">🔍 Close-up of a scratch or crease</button>
        </div>
      </div>
      <div class="panel">
        <div class="instruction" id="instruction"></div>
        <button class="btn btn-huge btn-block btn-red" id="snap">📷 Take Photo</button>
        <p class="muted" style="text-align:center">or press the <span class="kbd">Space bar</span></p>
        <button class="btn btn-huge btn-block btn-green" id="next" style="margin-top:14px">${id ? "Save photos ✓" : "Next: Look it up ➜"}</button>
        ${id ? "" : `<button class="btn btn-block" id="saveNext" style="margin-top:14px">💾 Save it and photograph the next record</button>
        <p class="muted" style="text-align:center;margin:8px 0 0">I'll look it up and price it in the background while you carry on.</p>`}
        <div class="row" style="margin-top:22px;justify-content:center">
          <label class="btn btn-ghost btn-small">🖼️ Use a saved picture instead
            <input type="file" id="upload" accept="image/*" hidden>
          </label>
          <a class="btn btn-ghost btn-small" href="${id ? `#/record/${id}` : "#/"}">Cancel</a>
        </div>
      </div>
    </div>`;

  function addExtra(kind) {
    const add = (label, say, tip, icon) => {
      extraSeq += 1;
      slots.push({ key: `extra_${extraSeq}`, label, say, tip, icon, extra: true });
      current = slots.length - 1;
    };
    if (kind === "disc" && mode === "quick") {
      discCount += 1;
      add(`Disc ${discCount} label`, `the label of DISC ${discCount}`, "Take the next record out of the cover and show its middle label.", "💿");
    } else if (kind === "disc") {
      discCount += 1;
      add(`Disc ${discCount} - Side A`, `DISC ${discCount}, SIDE A label`, "Take the next record out of the cover and show the Side A label.", "💿");
      add(`Disc ${discCount} - Side B`, `DISC ${discCount}, SIDE B label`, "Flip it over and show the Side B label.", "💿");
      current = slots.length - 2;
    } else if (kind === "art") {
      add("Poster / insert / artwork", "the POSTER, INSERT or ARTWORK", "Show anything extra that came with the record: poster, booklet, lyric sheet or printed inner.", "🖼️");
    } else if (kind === "inner") {
      add("Inner sleeve", "the INNER SLEEVE", "Show the paper or plastic sleeve the record sits in.", "📄");
    } else {
      add("Close-up of damage", "a CLOSE-UP of the scratch or crease", "Hold the damage close to the camera in good light so buyers can see exactly what it is.", "🔍");
    }
    paint();
  }
  // Give the keyboard back to the camera afterwards, so Space takes the photo instead of pressing this button again.
  $$("[data-extra]").forEach((b) => b.addEventListener("click", () => { addExtra(b.dataset.extra); b.blur(); }));

  function setMode(next) {
    mode = next;
    store.set("pv.photoMode", mode);
    slots.splice(0, slots.length, ...baseSlots(), ...slots.filter((s) => s.extra));
    const empty = slots.findIndex((s) => !shots[s.key] && !existing[s.key]);
    current = empty === -1 ? 0 : empty;
    paint();
  }
  $$(".mode").forEach((b) => b.addEventListener("click", () => { setMode(b.dataset.mode); b.blur(); }));

  async function removeCurrentExtra() {
    const slot = slots[current];
    if (!slot.extra) return;
    if (existing[slot.key] && !(await confirmBox(`Delete the photo "${slot.label}" for good?`, "Yes, delete it", true))) return;
    if (existing[slot.key] && id) await api(`/api/records/${id}/extra/${slot.key}`, { method: "DELETE" });
    delete existing[slot.key]; delete shots[slot.key];
    slots.splice(current, 1);
    current = Math.min(current, slots.length - 1);
    paint();
  }

  function paint() {
    const slot = slots[current];
    $("#instruction").innerHTML = `
      <div class="muted" style="color:#6b4a2a;font-weight:700">Photo ${current + 1} of ${slots.length}</div>
      <div class="which">${slot.icon} Show me ${esc(slot.say)}</div>
      <div style="margin-top:8px;font-size:1.05rem">${esc(slot.tip)}</div>
      ${slot.extra ? `<button type="button" class="btn btn-ghost btn-small" id="dropExtra" style="margin-top:10px;color:#6b1a10;border-color:#6b1a10">✕ I don't need this photo</button>` : ""}`;
    if (slot.extra) $("#dropExtra").addEventListener("click", removeCurrentExtra);
    $("#thumbs").innerHTML = slots.map((s, i) => {
      const url = shots[s.key] || existing[s.key];
      return `<button class="thumb ${i === current ? "active" : ""} ${url ? "has" : ""}" data-i="${i}" title="${url ? "Click to retake" : "Click to take this one"}">
        <span class="pic">${url ? `<img src="${esc(url)}" alt="">` : s.icon}</span>
        <span class="lbl">${url ? "✓ " : ""}${s.label}</span></button>`;
    }).join("");
    $$(".thumb").forEach((b) => b.addEventListener("click", () => { current = Number(b.dataset.i); paint(); b.blur(); }));
    const haveFront = shots.front || existing.front;
    $("#next").disabled = !haveFront && !Object.keys(shots).length;
    if ($("#saveNext")) $("#saveNext").disabled = $("#next").disabled;
    $$(".mode").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode));
  }

  function addShot(dataUrl) {
    shots[slots[current].key] = dataUrl;
    const nextEmpty = slots.findIndex((s) => !shots[s.key] && !existing[s.key]);
    if (nextEmpty === -1) {
      toast(slots.length === 1 ? "Got it! Press a green or gold button, or add more photos below."
        : "All the photos are done! Add more if there's another record or a poster, or press the green button.");
      // Space now presses the next step: in quick mode that is "save and do the next record", so a pile of
      // records is just Space, Space, Space...
      ((mode === "quick" && $("#saveNext")) || $("#next")).focus();
    } else {
      current = nextEmpty;
    }
    paint();
  }

  // ---- focus and light controls (only what this camera's driver offers) + a live sharpness meter
  let sharpTimer = null;
  let sharpPeak = 30;
  let lastSharp = "none";        // none | blurry | nearly | sharp
  const sharpCanvas = document.createElement("canvas");
  sharpCanvas.width = 320; sharpCanvas.height = 180;
  const sharpCtx = sharpCanvas.getContext("2d", { willReadFrequently: true });

  function startSharpness() {
    clearInterval(sharpTimer);
    sharpTimer = setInterval(() => {
      const v = $("#video");
      if (!v || !v.videoWidth) return;
      // measure the middle of the picture, where the record is held
      const sw = v.videoWidth * 0.6, sh = v.videoHeight * 0.6;
      sharpCtx.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, 320, 180);
      const value = laplacianVariance(sharpCtx.getImageData(0, 0, 320, 180));
      sharpPeak = Math.max(sharpPeak * 0.99, value, 30);     // best recent value; slowly forgets so it adapts to the scene
      const ratio = Math.min(1, value / sharpPeak);
      const fill = $("#sharpFill"), label = $("#sharpLabel"), row = $("#sharpRow");
      if (!fill) return;
      let state = "blurry", text = "Blurry";
      if (value < 8) { state = "none"; text = "Hold something up"; }
      else if (ratio >= 0.8) { state = "sharp"; text = "Sharp ✓"; }
      else if (ratio >= 0.5) { state = "nearly"; text = "Nearly"; }
      fill.style.width = `${state === "none" ? 0 : Math.round(ratio * 100)}%`;
      label.textContent = text;
      row.dataset.state = state;
      lastSharp = state;
    }, 400);
  }

  async function setupCameraControls() {
    const track = stream && stream.getVideoTracks()[0];
    const body = $("#camControlsBody");
    if (!track || !body) return;
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    const settings = track.getSettings ? track.getSettings() : {};
    const key = `pv.camctl.${settings.deviceId || "default"}`;
    const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
    const dist = caps.focusDistance && caps.focusDistance.max > caps.focusDistance.min ? caps.focusDistance : null;
    const bright = caps.brightness && caps.brightness.max > caps.brightness.min ? caps.brightness : null;
    let saved = {};
    try { saved = JSON.parse(store.get(key, "{}")) || {}; } catch (_) { saved = {}; }
    const apply = async (advanced) => {
      try { await track.applyConstraints({ advanced: [advanced] }); return true; } catch (e) { return false; }
    };
    const remember = (patch) => { saved = { ...saved, ...patch }; store.set(key, JSON.stringify(saved)); };

    const html = [];
    if (modes.includes("continuous")) html.push(`<button type="button" class="btn btn-small" id="ccAuto">🔄 Auto-focus (let the camera decide)</button>`);
    if (modes.includes("single-shot") || modes.includes("continuous")) html.push(`<button type="button" class="btn btn-small btn-chrome" id="ccNow">🎯 Focus now</button>`);
    if (dist && modes.includes("manual")) html.push(`<div class="field"><label for="ccDist">Focus by hand: closer ⟷ further away</label>
      <input type="range" id="ccDist" min="${dist.min}" max="${dist.max}" step="${dist.step || 1}" value="${saved.focusDistance ?? settings.focusDistance ?? dist.min}">
      <span class="hint">Hold the record still and slide until the <b>Focus</b> bar turns green.</span></div>`);
    if (bright) html.push(`<div class="field"><label for="ccBright">Brightness</label>
      <input type="range" id="ccBright" min="${bright.min}" max="${bright.max}" step="${bright.step || 1}" value="${saved.brightness ?? settings.brightness ?? bright.min}"></div>`);
    if (!html.length) {
      body.innerHTML = `<p class="muted">This camera doesn't let the app change its focus. That's the camera's driver, not the app.
        The <b>Focus</b> bar still works, so move the record slowly closer and further until it turns green. Tips: good light on the cover helps a lot,
        most webcams can't focus closer than about 10 to 15 cm, and the camera maker's own program (Logitech, Razer, and so on) often has focus controls.</p>`;
    } else {
      body.innerHTML = `<div class="row">${html.filter((h) => h.startsWith("<button")).join("")}</div>${html.filter((h) => !h.startsWith("<button")).join("")}`;
    }
    const auto = $("#ccAuto"), now = $("#ccNow"), range = $("#ccDist"), br = $("#ccBright");
    if (auto) auto.addEventListener("click", async () => { await apply({ focusMode: "continuous" }); remember({ focusMode: "continuous", focusDistance: undefined }); sharpPeak = 30; toast("Auto-focus is on."); });
    if (now) now.addEventListener("click", async () => {
      sharpPeak = 30;
      if (modes.includes("single-shot")) { await apply({ focusMode: "single-shot" }); }
      else { await apply({ focusMode: "manual" }); await new Promise((r) => setTimeout(r, 150)); await apply({ focusMode: "continuous" }); }
      toast("Focusing…");
    });
    if (range) {
      let t;
      range.addEventListener("input", () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const v = Number(range.value);
          await apply({ focusMode: "manual", focusDistance: v });
          remember({ focusMode: "manual", focusDistance: v });
          sharpPeak = 30;
        }, 80);
      });
    }
    if (br) {
      let t;
      br.addEventListener("input", () => { clearTimeout(t); t = setTimeout(async () => { const v = Number(br.value); await apply({ brightness: v }); remember({ brightness: v }); }, 80); });
    }
    // put back what was chosen last time with this camera
    if (saved.focusMode === "manual" && saved.focusDistance !== undefined && dist) await apply({ focusMode: "manual", focusDistance: saved.focusDistance });
    if (saved.brightness !== undefined && bright) await apply({ brightness: saved.brightness });
    if (html.length) $("#camControls").open = !!saved.focusMode;   // open by default only once Pete has used it
  }

  async function startCamera() {
    const deviceId = store.get("pv.camera");
    const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (e) {
      if (deviceId) { store.set("pv.camera", ""); return startCamera(); }
      $("#camMsg").innerHTML = `<div>📷 I can't see the camera.<br><span class="muted">Check it's plugged in, then press Try Again. If the browser asks, click <b>Allow</b>.</span><br><br>
        <button class="btn" id="retryCam">Try Again</button></div>`;
      $("#retryCam").onclick = startCamera;
      return;
    }
    const v = $("#video");
    if (!v) { stream.getTracks().forEach((t) => t.stop()); return; }
    v.srcObject = stream;
    $("#camMsg").classList.add("hidden");
    setupCameraControls();
    startSharpness();
  }

  function snap() {
    const v = $("#video");
    if (!stream || !v.videoWidth) { toast("The camera isn't ready yet.", true); return; }
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    canvas.getContext("2d").drawImage(v, 0, 0);
    const f = $("#flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go");
    shutterSound();
    const wasBlurry = lastSharp === "blurry";
    addShot(canvas.toDataURL("image/jpeg", 0.9));
    if (wasBlurry) toast("That photo may be a bit blurry. Tap its picture below to retake it.", true);
  }

  $("#snap").addEventListener("click", snap);
  $("#upload").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (file) addShot(await fileToJpeg(file));
    e.target.value = "";
  });
  const onKey = (e) => {
    if (e.code === "Space" && !["INPUT", "TEXTAREA", "BUTTON", "SELECT"].includes(document.activeElement.tagName)) {
      e.preventDefault(); snap();
    }
  };
  document.addEventListener("keydown", onKey);

  const labelsFor = () => Object.fromEntries(slots.filter((x) => x.extra && shots[x.key]).map((x) => [x.key, x.label]));
  $("#next").addEventListener("click", async () => {
    const btn = $("#next");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      if (id) {
        if (Object.keys(shots).length || discCount !== rec.disc_count) await api(`/api/records/${id}`, { method: "PUT", body: { images: shots, extra_labels: labelsFor(), disc_count: discCount } });
        toast("Photos saved.");
        location.hash = `#/record/${id}`;
      } else {
        const created = await api("/api/records", { method: "POST", body: { images: shots, extra_labels: labelsFor(), disc_count: discCount, is_first_owner: true } });
        flags.identify.add(created.id);
        location.hash = `#/record/${created.id}/details`;
      }
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false; btn.textContent = "Try saving again";
    }
  });

  if ($("#saveNext")) $("#saveNext").addEventListener("click", async () => {
    const btn = $("#saveNext");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      const created = await api("/api/records", { method: "POST", body: { images: shots, extra_labels: labelsFor(), disc_count: discCount, is_first_owner: true } });
      lookUpLater(created.id);
      toast("Saved! I'm looking it up in the background. Ready for the next record.");
      route();   // a fresh photo page for the next record
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false; btn.textContent = "Try saving again";
    }
  });

  cleanup = () => {
    document.removeEventListener("keydown", onKey);
    clearInterval(sharpTimer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
  };
  paint();
  startCamera();
}

// How sharp is a picture? The variance of the Laplacian: crisp edges give a big number, a blurry picture a small one.
function laplacianVariance(img) {
  const { data, width: w, height: h } = img;
  const gray = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) gray[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  let sum = 0, sumSq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      sum += lap; sumSq += lap * lap; n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

function shutterSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.type = "square"; osc.frequency.value = 900;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain).connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.12);
    setTimeout(() => ctx.close(), 300);
  } catch (_) { /* no sound is fine */ }
}

function fileToJpeg(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1920 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.9));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// ------------------------------------------------------------------ STEP 2: check details
async function renderDetails(id) {
  let aiInfo = null;
  let matches = [];
  let rec;
  let pre = null;
  if (!flags.identify.has(id)) {
    // Photos but no name yet (e.g. opened from the record page)? Let the AI have a look automatically.
    pre = await api(`/api/records/${id}`);
    if (!pre.artist && !pre.album_title && pre.images.front && !pre.ai_summary) flags.identify.add(id);
  }
  if (flags.identify.has(id)) {
    flags.identify.delete(id);
    app.innerHTML = stepsBar(id, "details") + loadingHTML("Having a good look at your record… this can take up to a minute.");
    const res = await api(`/api/records/${id}/identify`, { method: "POST" });
    rec = res.record; aiInfo = res.ai; matches = res.discogs_matches || [];
  } else {
    rec = pre;
  }
  paintDetails(id, rec, aiInfo, matches);
}

function paintDetails(id, rec, aiInfo, matches) {
  // Nobody has answered the condition questions yet (older records): start from "one owner, like new".
  const ungraded = !rec.media_scratches && !rec.media_play && !rec.cover_creases
    && (rec.condition_media || "VG+") === "VG+" && (rec.condition_sleeve || "VG+") === "VG+";
  if (ungraded) rec = { ...rec, media_scratches: "none", media_play: "perfect", cover_creases: "none", condition_media: "NM", condition_sleeve: "NM" };
  const field = (key, label, hint = "") => `
    <div class="field"><label for="f_${key}">${label}</label>
      <input type="text" id="f_${key}" name="${key}" value="${esc(rec[key])}">
      ${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
  const condPicker = (key, label, options = CONDITIONS) => `
    <div class="field"><span class="label">${label}</span>
      <div class="choices" data-cond="${key}">${options.map(([code, word, sub]) =>
        `<button type="button" class="choice" data-code="${code}" aria-pressed="${(rec[key] || "VG+") === code}">${word}<small>${sub}</small></button>`).join("")}</div></div>`;

  const choiceGroup = (key, label, options) => `
    <div class="field"><span class="label">${label}</span>
      <div class="choices" data-cond="${key}">${options.map(([code, word, sub]) =>
        `<button type="button" class="choice" data-code="${code}" aria-pressed="${rec[key] === code}">${word}<small>${sub}</small></button>`).join("")}</div></div>`;
  const issueChips = ISSUE_OPTIONS.map(([code, word]) =>
    `<button type="button" class="choice chip" data-issue="${code}" aria-pressed="${(rec.cover_issues || []).includes(code)}">${word}</button>`).join("");
  detailsDiscs = rec.disc_count || 1;
  let aiBox = "";
  if (aiInfo && aiInfo.error) {
    aiBox = `<div class="ai-box warn"><span class="icon">✍️</span><div>${esc(aiInfo.error)}</div></div>`;
  } else if (aiInfo || rec.ai_summary) {
    const conf = aiInfo && aiInfo.confidence ? ` <span class="badge ${aiInfo.confidence === "high" ? "for_sale" : "ready"}">${esc(aiInfo.confidence)} confidence</span>` : "";
    aiBox = `<div class="ai-box"><span class="icon">🤖</span><div><b>Here's what I found.</b>${conf}<br>${esc((aiInfo && aiInfo.explanation) || rec.ai_summary)}<br>
      <span class="muted">Please check the details below and fix anything that's wrong.</span></div></div>`;
  }

  app.innerHTML = `
    ${stepsBar(id, "details")}
    <div class="grid-2">
      <form class="panel" id="detailsForm" autocomplete="off">
        ${aiBox}
        <div class="form-grid">
          ${field("artist", "Artist / Band")}
          ${field("album_title", "Album title")}
          ${field("year_pressed", "Year this copy was pressed", "Check the small print on the label or back cover.")}
          ${field("pressing_location", "Where it was pressed", "For example: New Zealand, UK, USA")}
          <div class="field"><label for="f_genre">Genre</label>
            <select id="f_genre" name="genre"><option value="">Not set</option>
              ${[...new Set([...GENRES, ...(rec.genre && !GENRES.includes(rec.genre) ? [rec.genre] : [])])].map((g) =>
                `<option value="${esc(g)}" ${rec.genre === g ? "selected" : ""}>${esc(g.replace(/; /g, ", "))}</option>`).join("")}</select>
            <span class="hint">Filled in from Discogs when you pick the pressing.</span></div>
          ${field("style", "Style", "For example: Punk, New Wave")}
        </div>
        <label class="check-big"><input type="checkbox" id="firstOwner" ${rec.is_first_owner ? "checked" : ""}> I'm the first owner (I bought it new)</label>
        <div class="field ${rec.is_first_owner ? "hidden" : ""}" id="ownersField">
          <span class="label">How many owners has it had, counting you?</span>
          <div class="stepper">
            <button type="button" class="btn btn-small" id="ownMinus" aria-label="Fewer">−</button>
            <span class="val" id="ownVal">${Math.max(2, rec.number_of_owners || 2)}</span>
            <button type="button" class="btn btn-small" id="ownPlus" aria-label="More">+</button>
          </div>
        </div>
        <div class="field"><span class="label">How many records are in the cover?</span>
          <div class="stepper">
            <button type="button" class="btn btn-small" id="discMinus" aria-label="Fewer">−</button>
            <span class="val" id="discVal">${detailsDiscs}</span>
            <button type="button" class="btn btn-small" id="discPlus" aria-label="More">+</button>
          </div>
          <span class="hint">A double album has 2. Take a photo of each disc's labels on the photos step.</span></div>
        <p class="cond-note">✨ Condition starts as <b>like new</b>: no scratches, plays perfectly, no creases. Only tap below if this one is worn.</p>
        <div class="cond-block"><h3>💿 The RECORD (the vinyl itself)</h3>
          ${choiceGroup("media_scratches", "Is it scratched?", [["none", "Not at all", "Looks clean"], ["light", "A little", "Hairline marks"], ["some", "Some", "Visible scratches"], ["deep", "Badly", "You can feel them"]])}
          ${choiceGroup("media_play", "How does it play?", [["perfect", "Perfectly", "Silent"], ["crackle", "Slight crackle", "A little noise"], ["noisy", "Noisy", "Clicks and pops"], ["skips", "Skips", "Jumps or repeats"]])}
          ${condPicker("condition_media", "Overall grade (picked for you, change it if you like)")}
        </div>
        <div class="cond-block"><h3>🖼️ The COVER (dust cover / sleeve)</h3>
          ${choiceGroup("cover_creases", "Is it creased?", [["none", "Not at all", "Flat and crisp"], ["slight", "Slightly", "Small creases"], ["noticeable", "Noticeably", "Clear creases"], ["bad", "Badly", "Heavily creased"]])}
          <div class="field"><span class="label">Anything else wrong with the cover?</span><div class="choices">${issueChips}</div></div>
          ${condPicker("condition_sleeve", "Overall grade (picked for you, change it if you like)", COVER_CONDITIONS)}
        </div>
        <details class="more"><summary>More details (optional)</summary>
          <div class="form-grid">
            ${field("label", "Record label")}
            ${field("catalog_number", "Catalogue number")}
            ${field("original_year", "First released")}
            ${field("barcode", "Barcode")}
          </div>
          ${field("matrix_numbers", "Numbers scratched near the middle (matrix)")}
          <div class="field"><label for="f_notes">Notes for buyers</label>
            <textarea id="f_notes" name="notes" placeholder="e.g. Includes original inner sleeve and poster">${esc(rec.notes)}</textarea></div>
        </details>
        <button class="btn btn-huge btn-block btn-green" type="submit">Looks right - check the price ➜</button>
        <div class="row" style="margin-top:14px;justify-content:center">
          <button class="btn btn-small" type="button" id="saveNextRec">💾 Save it and add the next record</button>
          <button class="btn btn-ghost btn-small" type="button" id="justSave">Just save it to my collection</button>
        </div>
      </form>
      <div class="panel">
        <h2>Which one is yours?</h2>
        <p class="muted">These are records on Discogs that match. Tap the one that looks like yours to fill in the details.</p>
        ${rec.discogs_release_id ? `<div class="picked">✅ <b>Picked:</b> Discogs pressing ${esc(rec.discogs_release_id)}
            <a href="https://www.discogs.com/release/${encodeURIComponent(rec.discogs_release_id)}" target="_blank" rel="noopener">See it on Discogs ↗</a>
            <button class="btn btn-ghost btn-small" type="button" id="clearMatch">✕ That's the wrong one</button></div>` : ""}
        <div id="matchArea">${matchesHTML(matches, rec)}</div>
        <div class="manual-search">
          <label for="dq"><b>Not there? Search Discogs yourself</b></label>
          <div class="row">
            <input type="text" id="dq" placeholder="Artist, title, label or catalogue number" value="${esc([rec.artist, rec.album_title].filter(Boolean).join(" "))}">
            <button class="btn btn-small" type="button" id="dqGo">🔍 Search</button>
          </div>
          <span class="hint">Type any words, a catalogue number or a barcode. Or find the record on discogs.com and paste its web address here to pick that exact pressing.
            <a href="https://www.discogs.com/search/?type=release&format_exact=Vinyl&q=${encodeURIComponent([rec.artist, rec.album_title].filter(Boolean).join(" "))}" target="_blank" rel="noopener">Open Discogs ↗</a></span>
        </div>
        <button class="btn btn-small btn-chrome" id="findMatches">🔍 Search Discogs again</button>
        <button class="btn btn-small btn-chrome" id="askAI">🤖 Read the photos again</button>
        <div class="photos-big" style="margin-top:22px">${SLOTS.map((s) => rec.images[s.key]
          ? `<button type="button" data-photo="${esc(rec.images[s.key])}"><img src="${esc(rec.images[s.key])}" alt="${s.label}"></button>`
          : (rec.images.back || rec.images.disc_a || rec.images.disc_b) ? `<button type="button" disabled><span class="none">No ${s.label.toLowerCase()}</span></button>` : "").join("")}</div>
      </div>
    </div>`;

  let owners = Math.max(2, rec.number_of_owners || 2);
  $("#firstOwner").addEventListener("change", (e) => $("#ownersField").classList.toggle("hidden", e.target.checked));
  $("#ownMinus").addEventListener("click", () => { owners = Math.max(2, owners - 1); $("#ownVal").textContent = owners; });
  $("#ownPlus").addEventListener("click", () => { owners = Math.min(20, owners + 1); $("#ownVal").textContent = owners; });
  $("#discMinus").addEventListener("click", () => { detailsDiscs = Math.max(1, detailsDiscs - 1); $("#discVal").textContent = detailsDiscs; });
  $("#discPlus").addEventListener("click", () => { detailsDiscs = Math.min(20, detailsDiscs + 1); $("#discVal").textContent = detailsDiscs; });
  $$(".choices[data-cond]").forEach((group) => group.addEventListener("click", (e) => {
    const b = e.target.closest(".choice"); if (!b) return;
    $$(".choice", group).forEach((x) => x.setAttribute("aria-pressed", x === b));
    autoGrade();
  }));
  $$(".chip").forEach((chip) => chip.addEventListener("click", () => {
    chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") !== "true");
    autoGrade();
  }));
  $$("[data-photo]").forEach((b) => b.addEventListener("click", () => showPhoto(b.dataset.photo)));
  bindMatches(id);
  if ($("#clearMatch")) $("#clearMatch").addEventListener("click", async () => {
    await saveDetails(id, owners);
    const fresh = await api(`/api/records/${id}/discogs-match`, { method: "DELETE" });
    toast("Okay, I've forgotten that one. Pick the right one, or search for it.");
    paintDetails(id, fresh, null, lastMatches);
  });
  // Came back to change something? Show the Discogs choices straight away, so a wrong pick is easy to fix.
  if (!matches.length && (rec.artist || rec.album_title || rec.barcode)) {
    api(`/api/records/${id}/discogs-matches`).then((res) => {
      const area = $("#matchArea");
      if (!area || !res.matches.length || area.querySelector(".match, .loading")) return;
      area.innerHTML = matchesHTML(res.matches, rec);
      bindMatches(id);
    }).catch(() => {});
  }
  $("#askAI").addEventListener("click", async () => {
    await saveDetails(id, owners);
    flags.identify.add(id);
    renderDetails(id);
  });
  $("#findMatches").addEventListener("click", async () => {
    await saveDetails(id, owners);
    $("#matchArea").innerHTML = loadingHTML("Searching Discogs…");
    const res = await api(`/api/records/${id}/discogs-matches`);
    const fresh = await api(`/api/records/${id}`);
    $("#matchArea").innerHTML = res.configured ? matchesHTML(res.matches, fresh)
      : `<p class="muted">Discogs isn't connected yet. Ask for a Discogs token to be added in Settings ⚙️.</p>`;
    bindMatches(id);
  });

  const typedSearch = async () => {
    const q = $("#dq").value.trim();
    if (!q) { toast("Type something to search for first.", true); return; }
    await saveDetails(id, owners);
    $("#matchArea").innerHTML = loadingHTML("Searching Discogs…");
    try {
      const res = await api(`/api/records/${id}/discogs-search?q=${encodeURIComponent(q)}`);
      const fresh = await api(`/api/records/${id}`);
      $("#matchArea").innerHTML = !res.configured ? `<p class="muted">Discogs isn't connected yet. Ask for a Discogs token to be added in Settings ⚙️.</p>`
        : res.matches.length ? matchesHTML(res.matches, fresh)
        : `<p class="muted">Discogs found nothing for that. Try fewer words, just the catalogue number, or paste the record's Discogs web address.</p>`;
      bindMatches(id, true);
    } catch (e) { $("#matchArea").innerHTML = ""; toast(e.message, true); }
  };
  $("#dqGo").addEventListener("click", typedSearch);
  $("#dq").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); typedSearch(); } });

  $("#detailsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveDetails(id, owners);
    flags.value.add(id);
    location.hash = `#/record/${id}/price`;
  });
  $("#saveNextRec").addEventListener("click", async () => {
    await saveDetails(id, owners);
    toast("Saved to your collection. Ready for the next record.");
    location.hash = "#/add";
  });
  $("#justSave").addEventListener("click", async () => {
    await saveDetails(id, owners);
    toast("Saved to your collection.");
    location.hash = `#/record/${id}`;
  });
}

let lastMatches = [];   // the Discogs choices on screen, kept so the list survives picking one
function matchesHTML(matches, rec) {
  lastMatches = matches || [];
  if (!matches || !matches.length) return `<p class="muted">No matches to show yet.</p>`;
  return `<div class="matches">${matches.map((m) => `
    <button type="button" class="match" data-release="${esc(m.id)}" aria-pressed="${String(rec.discogs_release_id) === String(m.id)}">
      ${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy">` : ""}
      <b>${esc(m.title)}</b><br>${esc(m.year || "")} · ${esc(m.country || "")}<br>${esc(m.catno || "")}
    </button>`).join("")}</div>`;
}

// typed = the list came from a search Pete typed himself, so Discogs' artist and title replace what the AI read.
function bindMatches(id, typed = false) {
  $$(".match").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      const rec = await api(`/api/records/${id}/discogs-match`, { method: "POST", body: { release_id: b.dataset.release, overwrite: typed } });
      toast("Got it! I've filled in the details from Discogs.");
      paintDetails(id, rec, null, lastMatches);
    } catch (e) { toast(e.message, true); b.disabled = false; }
  }));
}

let detailsDiscs = 1;
const ISSUE_OPTIONS = [["seam_split", "Split seam"], ["ring_wear", "Ring wear"], ["writing", "Writing or stamp"], ["stain", "Stain or mould"], ["tear", "Tear"]];
const SCRATCH_W = { none: "no scratches", light: "light scratches", some: "some scratches", deep: "deep scratches" };
const PLAY_W = { perfect: "plays perfectly", crackle: "slight crackle", noisy: "noisy (clicks and pops)", skips: "skips" };
const CREASE_W = { none: "no creases", slight: "slight creasing", noticeable: "noticeable creases", bad: "heavily creased" };
const ISSUE_W = Object.fromEntries(ISSUE_OPTIONS.map(([c, w]) => [c, w.toLowerCase()]));

// Suggest the overall grades from the scratch / play / crease answers (Pete can still tap a different grade).
function autoGrade() {
  const pressed = (k) => { const g = $(`.choices[data-cond="${k}"]`); const b = g && $(".choice[aria-pressed='true']", g); return b ? b.dataset.code : ""; };
  const setGrade = (key, code) => $$(`.choices[data-cond="${key}"] .choice`).forEach((x) => x.setAttribute("aria-pressed", x.dataset.code === code));
  const sc = { none: 0, light: 1, some: 2, deep: 3 }[pressed("media_scratches")];
  const pl = { perfect: 0, crackle: 1, noisy: 2, skips: 4 }[pressed("media_play")];
  if (sc !== undefined && pl !== undefined) {
    const t = sc + pl;
    setGrade("condition_media", t === 0 ? "NM" : t <= 2 ? "VG+" : t <= 4 ? "VG" : t <= 6 ? "G+" : "G");
  }
  const cr = { none: 0, slight: 1, noticeable: 2, bad: 3 }[pressed("cover_creases")];
  if (cr !== undefined) {
    const t = cr + Math.min($$(".chip[aria-pressed='true']").length, 3) * 0.5;
    setGrade("condition_sleeve", t === 0 ? "NM" : t <= 1.5 ? "VG+" : t <= 2.5 ? "VG" : t <= 3.5 ? "G+" : "G");
  }
}

async function saveDetails(id, owners) {
  const form = $("#detailsForm");
  const body = {};
  $$("input[name], textarea[name], select[name]", form).forEach((el) => { body[el.name] = el.value.trim(); });
  body.is_first_owner = $("#firstOwner").checked;
  body.number_of_owners = body.is_first_owner ? 1 : owners;
  body.disc_count = detailsDiscs;
  body.cover_issues = $$(".chip[aria-pressed='true']", form).map((b) => b.dataset.issue);
  $$(".choices", form).forEach((g) => {
    const on = $(".choice[aria-pressed='true']", g);
    if (on) body[g.dataset.cond] = on.dataset.code;
  });
  return api(`/api/records/${id}`, { method: "PUT", body });
}

// ------------------------------------------------------------------ STEP 3: price
async function renderPrice(id) {
  let rec = await api(`/api/records/${id}`);
  let val = null;
  if (flags.value.has(id) || !rec.valued_at) {
    flags.value.delete(id);
    app.innerHTML = stepsBar(id, "price") + loadingHTML("Checking what this record sells for… this can take up to a minute.");
    try {
      val = await api("/api/estimate-value", { method: "POST", body: { record_id: id } });
    } catch (e) { toast(e.message, true); }
    rec = await api(`/api/records/${id}`);
  }
  const notes = (val ? val.notes : (rec.valuation_notes || "").split("\n")).filter(Boolean);
  const tile = (amount, label) => `<div class="value-tile"><div class="amt">${money(amount)}</div><div class="src">${label}</div></div>`;

  app.innerHTML = `
    ${stepsBar(id, "price")}
    <div class="panel">
      <h1>${esc(rec.artist)} — ${esc(rec.album_title)}</h1>
      <div class="value-tiles">
        ${tile(rec.discogs_median, rec.discogs_release_id ? "Discogs price" : "Discogs price (no pressing picked)")}
        ${tile(rec.popsike_median, "Popsike past auctions")}
        ${tile(rec.ebay_sold_average, "eBay recent sales")}
        ${tile(rec.ai_estimate, "Internet research")}
        ${tile(rec.nz_price, "Cheapest a NZ buyer can get")}
      </div>
      <div class="check-links" id="checkLinks"></div>
      <div class="nz-box">
        <h3>🇳🇿 What can a buyer in New Zealand really get it for?</h3>
        <p>The cheapest copies on Discogs often say <b>"Unavailable in New Zealand"</b>, so they don't count here.
          Open the copies for sale, skip those, and find the first one with a green <b>Add to Cart</b> button.
          Type its <b>"about NZ$"</b> price (that includes postage) below. Copies on TradeMe count too.</p>
        <div class="row" id="nzLinks"></div>
        <div class="row" style="margin-top:12px">
          <label for="nzInput"><b>Cheapest copy available in NZ: $</b></label>
          <input type="number" min="0" step="1" id="nzInput" value="${rec.nz_price || ""}" style="max-width:180px">
          <button class="btn btn-small" id="nzSave">Save and work out the price again</button>
          ${rec.nz_price ? `<button class="btn btn-ghost btn-small" id="nzClear">✕ Clear it</button>` : ""}
        </div>
      </div>
      <div class="price-hero">
        <div style="font-weight:700">I suggest listing it for</div>
        <div class="big">${money(rec.suggested_price)}</div>
        <label style="display:block;margin-top:10px">Want a different price? Type it here:<br>
          <input type="number" min="1" step="1" id="priceInput" value="${rec.suggested_price ?? ""}"></label>
      </div>
      ${notes.length ? `<ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      <div class="row">
        <button class="btn btn-huge btn-green" id="toSell">Sell it ➜</button>
        <button class="btn btn-chrome" id="again">🔄 Check the price again</button>
        <a class="btn btn-chrome" href="#/record/${id}/details">🔍 Wrong or no Discogs price? Pick the pressing</a>
        <span class="spacer"></span>
        <button class="btn" id="keepNext">💾 Keep it and add the next record</button>
        <button class="btn btn-ghost" id="keep">Keep it in my collection</button>
      </div>
    </div>`;

  const savePrice = async () => {
    const p = Number($("#priceInput").value);
    if (p > 0 && p !== rec.suggested_price) await api(`/api/records/${id}`, { method: "PUT", body: { suggested_price: p } });
  };
  api(`/api/records/${id}/price-links`).then((l) => {
    const el = $("#checkLinks"); if (!el) return;
    el.innerHTML = `<span class="label">See the real sold prices yourself:</span>
      <a class="btn btn-chrome btn-small" href="${esc(l.popsike)}" target="_blank" rel="noopener">🔎 Popsike</a>
      <a class="btn btn-chrome btn-small" href="${esc(l.ebay)}" target="_blank" rel="noopener">🔎 eBay sold items</a>
      ${l.discogs ? `<a class="btn btn-chrome btn-small" href="${esc(l.discogs)}" target="_blank" rel="noopener">🔎 Discogs sales history</a>` : ""}`;
    $("#nzLinks").innerHTML = `
      ${l.discogs_for_sale ? `<a class="btn btn-small" href="${esc(l.discogs_for_sale)}" target="_blank" rel="noopener">🛒 Open the Discogs copies for sale (cheapest first)</a>`
        : `<a class="btn btn-chrome btn-small" href="#/record/${id}/details">Pick the Discogs pressing first</a>`}
      <a class="btn btn-chrome btn-small" href="${esc(l.trademe)}" target="_blank" rel="noopener">🔎 TradeMe</a>`;
  }).catch(() => {});
  const saveNz = async (value) => {
    await api(`/api/records/${id}`, { method: "PUT", body: { nz_price: value } });
    flags.value.add(id);
    renderPrice(id);
  };
  $("#nzSave").addEventListener("click", () => {
    const v = Number($("#nzInput").value);
    if (!(v > 0)) { toast("Type the price of the cheapest copy you could really buy first.", true); return; }
    saveNz(v);
  });
  if ($("#nzClear")) $("#nzClear").addEventListener("click", () => saveNz(0));
  $("#again").addEventListener("click", () => { flags.value.add(id); renderPrice(id); });
  $("#toSell").addEventListener("click", async () => {
    await savePrice();
    if (!Number($("#priceInput").value)) { toast("Please type a price first.", true); return; }
    location.hash = `#/record/${id}/sell`;
  });
  $("#keepNext").addEventListener("click", async () => { await savePrice(); toast("Saved to your collection. Ready for the next record."); location.hash = "#/add"; });
  $("#keep").addEventListener("click", async () => { await savePrice(); toast("Saved to your collection."); location.hash = `#/record/${id}`; });
}

// ------------------------------------------------------------------ Recheck prices for records already in the library
async function renderRecheck() {
  app.innerHTML = loadingHTML("Loading your records…");
  const records = (await api("/api/records")).records.filter((r) => r.state !== "sold")
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const found = {};   // record id -> newly worked-out price
  let running = false;
  let stop = false;

  const rowHTML = (r) => `
    <div class="recheck-row" data-id="${r.id}">
      <input type="checkbox" class="pick" aria-label="Recheck this record" ${running ? "disabled" : ""}>
      <span class="cordys-thumb">${r.images.front ? `<img src="${esc(r.images.front)}" alt="" loading="lazy">` : ""}</span>
      <span class="who"><b>${esc(r.artist || "Unknown artist")}</b> · <i>${esc(r.album_title || "Untitled")}</i><br>
        <span class="muted">${r.valued_at ? `Price checked ${ago(r.valued_at)}` : "Never price checked"}${r.nz_price ? ` · NZ copy ${money(r.nz_price)}` : " · no NZ price entered"}</span></span>
      <span class="now">${r.suggested_price ? money(r.suggested_price) : "—"}</span>
      <span class="result"></span>
      <a class="btn btn-chrome btn-small" href="#/record/${r.id}/price">Open</a>
    </div>`;

  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/">⬅ Back to all my records</a></div>
    <div class="panel">
      <h1>🔄 Recheck prices</h1>
      <p style="font-size:1.1rem">Tick the records to look at again, then press the green button. I'll check each one and show the new price beside the old one.
        <b>Nothing changes until you press "Use" on a record</b>, so a price you typed yourself is safe.
        Press <b>Open</b> to see the details for one record, or to type in the cheapest copy a New Zealand buyer can get.</p>
      <div class="row" style="margin-bottom:14px">
        <button class="btn btn-chrome btn-small" data-tick="all">Tick all (${records.length})</button>
        <button class="btn btn-chrome btn-small" data-tick="nonz">Tick the ones with no NZ price</button>
        <button class="btn btn-chrome btn-small" data-tick="old">Tick the ones not checked this week</button>
        <button class="btn btn-chrome btn-small" data-tick="none">Untick all</button>
      </div>
      <div class="recheck-list">${records.length ? records.map(rowHTML).join("") : `<p class="muted" style="padding:12px">No records to recheck yet.</p>`}</div>
      <div class="row" style="margin-top:18px">
        <button class="btn btn-huge btn-green" id="rcGo">🔄 Recheck the ticked records</button>
        <button class="btn btn-red hidden" id="rcStop">✋ Stop</button>
        <button class="btn hidden" id="rcUseAll">✅ Use all the new prices</button>
        <span id="rcProgress" style="font-weight:700"></span>
      </div>
    </div>`;

  const rows = () => $$(".recheck-row");
  const byId = Object.fromEntries(records.map((r) => [r.id, r]));
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  $$("[data-tick]").forEach((b) => b.addEventListener("click", () => {
    if (running) return;
    rows().forEach((row) => {
      const r = byId[row.dataset.id];
      $(".pick", row).checked = b.dataset.tick === "all" || (b.dataset.tick === "nonz" && !r.nz_price)
        || (b.dataset.tick === "old" && (!r.valued_at || new Date(r.valued_at).getTime() < weekAgo));
    });
  }));

  async function usePrice(row) {
    const rid = Number(row.dataset.id);
    await api(`/api/records/${rid}`, { method: "PUT", body: { suggested_price: found[rid] } });
    $(".now", row).textContent = money(found[rid]);
    $(".result", row).innerHTML = `<span class="badge for_sale">Price updated ✓</span>`;
    delete found[rid];
    $("#rcUseAll").classList.toggle("hidden", !Object.keys(found).length);
    refreshStats();
  }

  $("#rcStop").addEventListener("click", () => { stop = true; $("#rcStop").disabled = true; });
  $("#rcUseAll").addEventListener("click", async () => {
    for (const row of rows()) if (found[Number(row.dataset.id)] !== undefined) await usePrice(row);
    toast("All the new prices are saved.");
  });
  $("#rcGo").addEventListener("click", async () => {
    const todo = rows().filter((row) => $(".pick", row).checked);
    if (!todo.length) { toast("Tick at least one record first.", true); return; }
    running = true; stop = false;
    $("#rcGo").disabled = true; $("#rcStop").disabled = false; $("#rcStop").classList.remove("hidden");
    let done = 0;
    for (const row of todo) {
      if (stop || !document.body.contains(row)) break;
      const rid = Number(row.dataset.id);
      $("#rcProgress").textContent = `Checking ${done + 1} of ${todo.length}…`;
      $(".result", row).innerHTML = `<span class="muted">Checking…</span>`;
      row.scrollIntoView({ block: "nearest" });
      try {
        const res = await api("/api/estimate-value", { method: "POST", body: { record_id: rid, apply: false } });
        const was = byId[rid].suggested_price;
        byId[rid].valued_at = new Date().toISOString();
        if (!$(".result", row)) break;   // Pete has left this page
        if (was && Math.round(was) === Math.round(res.suggested_price)) {
          $(".result", row).innerHTML = `<span class="badge collection">Still ${money(was)}</span>`;
        } else {
          found[rid] = res.suggested_price;
          const arrow = !was ? "" : res.suggested_price > was ? "⬆ " : "⬇ ";
          $(".result", row).innerHTML = `<b class="new">${arrow}${money(res.suggested_price)}</b>
            <button class="btn btn-small btn-green" data-use>Use ${money(res.suggested_price)}</button>`;
          $("[data-use]", row).addEventListener("click", () => usePrice(row));
          $("#rcUseAll").classList.remove("hidden");
        }
        $(".pick", row).checked = false;
      } catch (e) {
        if (!$(".result", row)) break;
        $(".result", row).innerHTML = `<span class="badge sold">Couldn't check</span>`;
      }
      done += 1;
    }
    running = false;
    if ($("#rcGo")) {
      $("#rcGo").disabled = false; $("#rcStop").classList.add("hidden");
      $("#rcProgress").textContent = `Checked ${done} record${done === 1 ? "" : "s"}${stop ? " (stopped)" : ""}.`;
    }
  });
  cleanup = () => { stop = true; };
}

// ------------------------------------------------------------------ STEP 4: sell
async function renderSell(id) {
  const rec = await api(`/api/records/${id}`);
  const platforms = (await getPlatforms()).filter((p) => p.enabled);
  const recommended = rec.recommended_platforms && rec.recommended_platforms.length ? rec.recommended_platforms : platforms.slice(0, 2).map((p) => p.id);
  const chosen = new Set(recommended);

  app.innerHTML = `
    ${stepsBar(id, "sell")}
    <div class="panel">
      <h1>Where shall we sell it?</h1>
      <p style="font-size:1.1rem">I've ticked the best places for a record worth about <b>${money(rec.suggested_price)}</b>. Tap a box to tick or untick it.</p>
      <div class="site-grid">${platforms.map((p) => `
        <button class="site" data-p="${p.id}" aria-pressed="${chosen.has(p.id)}">
          ${recommended.includes(p.id) ? `<span class="star">⭐ Best choice</span>` : ""}
          <div class="name">${esc(p.name)}</div><div class="muted">${esc(p.where)}</div>
        </button>`).join("")}</div>
      <button class="btn btn-huge btn-block btn-green" id="go">🚀 Get it listed!</button>
    </div>
    <div class="helper" id="helper"></div>`;

  $$(".site").forEach((b) => b.addEventListener("click", () => {
    const p = b.dataset.p;
    chosen.has(p) ? chosen.delete(p) : chosen.add(p);
    b.setAttribute("aria-pressed", chosen.has(p));
  }));
  $("#go").addEventListener("click", async () => {
    if (!chosen.size) { toast("Please tick at least one place to sell.", true); return; }
    const btn = $("#go");
    btn.disabled = true;
    $("#helper").innerHTML = loadingHTML("Getting your listings ready…");
    try {
      const res = await api("/api/syndicate", { method: "POST", body: { record_id: id, platforms: [...chosen] } });
      $("#helper").innerHTML = `<h2 style="margin-top:10px">Your listings</h2>` +
        Object.values(res.results).map((r) => helperCardHTML(r.listing, r)).join("") +
        `<div class="row"><a class="btn btn-huge" style="flex:1" href="#/add">➕ All done, add the next record</a>
          <a class="btn btn-chrome" href="#/record/${id}">All done, show me this record</a></div>`;
      bindHelpers(id);
      $("#helper").scrollIntoView({ behavior: "smooth" });
    } catch (e) {
      $("#helper").innerHTML = "";
      toast(e.message, true);
    }
    btn.disabled = false;
  });
}

function helperCardHTML(listing, result = null) {
  const status = result ? result.status : listing.status;
  const auto = result && result.automatic;
  const link = (result && result.url) || listing.link;
  const done = status === "listed" || status === "draft";
  const assist = ["facebook", "gumtree", "trademe", "ebay"].includes(listing.platform);
  return `
    <div class="helper-card ${done ? "done" : ""}" data-platform="${listing.platform}">
      <h3>${esc(listing.name)} <span class="badge ${done ? "for_sale" : "ready"}">${STATUS_WORDS[status] || status}</span></h3>
      ${result ? `<p>${esc(result.message)}</p>` : ""}
      ${auto && link ? `<p><a class="btn btn-green" href="${esc(link)}" target="_blank" rel="noopener">See it on ${esc(listing.name)} ↗</a></p>` : ""}
      ${auto ? "" : `
        <p class="muted">${esc(listing.tip)}</p>
        <div class="copy-row"><span class="what">Title</span><div class="box">${esc(listing.title)}</div>
          <button class="btn btn-small" data-copy="title">📋 Copy</button></div>
        <div class="copy-row"><span class="what">Price</span><div class="box">${esc(String(listing.price))} ${esc(listing.currency)}</div>
          <button class="btn btn-small" data-copy="price">📋 Copy</button></div>
        <div class="copy-row"><span class="what">Description</span><div class="box">${esc(listing.description)}</div>
          <button class="btn btn-small" data-copy="description">📋 Copy</button></div>
        <div class="row">
          <a class="btn btn-chrome btn-small" href="${esc(listing.sell_url)}" target="_blank" rel="noopener">🌐 Open ${esc(listing.name)}</a>
          <button class="btn btn-chrome btn-small" data-folder>📁 Show the photos</button>
          ${assist ? `<button class="btn btn-chrome btn-small" data-assist title="Opens its own Chrome window and types the listing in. The first time, log in to the site there; it's remembered.">🪄 Fill it in for me</button>` : ""}
          <span class="spacer"></span>
          ${status === "listed" ? "" : `<button class="btn btn-green btn-small" data-listed>✅ I've listed it</button>`}
        </div>`}
      <script type="application/json" class="listing-data">${JSON.stringify(listing).replace(/</g, "\\u003c")}</script>
    </div>`;
}

function bindHelpers(id) {
  $$(".helper-card").forEach((card) => {
    const listing = JSON.parse($(".listing-data", card).textContent);
    $$("[data-copy]", card).forEach((b) => b.addEventListener("click", () => {
      const what = b.dataset.copy;
      copyText(what === "price" ? String(listing.price) : listing[what], what);
    }));
    const folder = $("[data-folder]", card);
    if (folder) folder.addEventListener("click", async () => {
      const res = await api(`/api/records/${id}/open-folder`, { method: "POST" });
      toast(res.ok ? "I've opened the photos folder. Drag the photos into the website." : `Photos are in: ${res.folder}`);
    });
    const assist = $("[data-assist]", card);
    if (assist) assist.addEventListener("click", async () => {
      assist.disabled = true;
      toast(`Opening ${listing.name} in its own window. The first time, log in to ${listing.name} there; it's remembered after that.`);
      try {
        const res = await api(`/api/records/${id}/assist/${listing.platform}`, { method: "POST" });
        toast(res.message, !res.ok);
      } catch (e) { toast(e.message, true); }
      assist.disabled = false;
    });
    const listed = $("[data-listed]", card);
    if (listed) listed.addEventListener("click", () => markListed(id, listing));
  });
}

function markListed(id, listing) {
  const box = openModal(`
    <h2>🎉 Well done!</h2>
    <p>If you like, paste the web address of your ${esc(listing.name)} listing here so you can find it again. (You can leave this empty.)</p>
    <input type="text" id="linkInput" placeholder="https://…">
    <div class="row" style="margin-top:20px">
      <button class="btn btn-green" id="saveListed">Save</button>
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
    </div>`);
  $("#saveListed", box).addEventListener("click", async () => {
    const link = $("#linkInput", box).value.trim();
    await api(`/api/records/${id}/platform-status`, { method: "POST", body: { platform: listing.platform, status: "listed", link: link || null } });
    closeModal();
    toast(`Marked as for sale on ${listing.name}.`);
    const card = $(`.helper-card[data-platform="${listing.platform}"]`);
    if (card) {
      card.classList.add("done");
      const badge = $("h3 .badge", card);
      badge.className = "badge for_sale"; badge.textContent = STATUS_WORDS.listed;
      const btn = $("[data-listed]", card); if (btn) btn.remove();
    }
  });
}

// ------------------------------------------------------------------ RECORD PAGE
async function renderRecord(id) {
  const rec = await api(`/api/records/${id}`);
  const platforms = await getPlatforms();
  const row = (label, value) => value ? `<tr><th>${label}</th><td>${esc(value)}</td></tr>` : "";
  const condWord = (code) => (CONDITIONS.find((c) => c[0] === code) || [code, code])[1];
  const active = platforms.filter((p) => rec[`${p.id}_status`] !== "not_listed");

  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/">⬅ Back to all my records</a>
      <span class="spacer"></span><a class="btn" href="#/add">➕ Add the next record</a></div>
    <div class="grid-2">
      <div class="panel">
        <div class="photos-big">${SLOTS.map((s) => rec.images[s.key]
          ? `<button data-photo="${esc(rec.images[s.key])}" title="Click to make bigger"><img src="${esc(rec.images[s.key])}" alt="${s.label}"></button>`
          : (rec.images.back || rec.images.disc_a || rec.images.disc_b) ? `<button disabled><span class="none">No ${s.label.toLowerCase()}</span></button>` : "").join("")}
          ${(rec.extras || []).map((e) => `<button data-photo="${esc(e.url)}" title="Click to make bigger"><img src="${esc(e.url)}" alt="${esc(e.label)}"><span class="cap">${esc(e.label)}</span></button>`).join("")}</div>
        <div class="row" style="margin-top:16px"><a class="btn btn-chrome btn-small" href="#/record/${id}/photos">📷 Retake photos</a></div>
      </div>
      <div class="panel">
        ${rec.state === "sold" ? `<div class="sold-banner">🎉 SOLD for ${money(rec.sold_price)}${rec.sold_platform ? ` ${rec.sold_platform === "fair" ? "at" : "on"} ${esc(platformName(rec.sold_platform))}` : ""}</div>` : ""}
        ${rec.away ? `<div class="away-banner">${KIND_ICON[rec.away.kind]} Away at <a href="#/group/${rec.away.id}">${esc(rec.away.name)}</a> since ${esc(niceDate(rec.away.since))}</div>` : ""}
        <h1>${esc(rec.artist || "Unknown artist")}</h1>
        <h2 style="font-style:italic;font-weight:400">${esc(rec.album_title || "Untitled")}</h2>
        <table class="facts">
          ${row("Pressed in", rec.year_pressed)}
          ${row("Made in", rec.pressing_location)}
          ${row("First released", rec.original_year !== rec.year_pressed ? rec.original_year : "")}
          ${row("Label", rec.label)}
          ${row("Catalogue number", rec.catalog_number)}
          ${row("Genre", genresOf(rec).join(", "))}
          ${row("Style", rec.style)}
          <tr><th>Owners</th><td>${rec.is_first_owner ? "Just me - I bought it new" : `${rec.number_of_owners} owners`}</td></tr>
          ${rec.disc_count > 1 ? `<tr><th>Records in cover</th><td>${rec.disc_count} (a ${rec.disc_count}-record set)</td></tr>` : ""}
          <tr><th>Condition</th><td>Record: ${esc(condWord(rec.condition_media))} · Cover: ${esc(condWord(rec.condition_sleeve))}</td></tr>
          ${row("The record", [SCRATCH_W[rec.media_scratches], PLAY_W[rec.media_play]].filter(Boolean).join(", "))}
          ${row("The cover", [CREASE_W[rec.cover_creases], ...(rec.cover_issues || []).map((i) => ISSUE_W[i])].filter(Boolean).join(", "))}
          <tr><th>Suggested price</th><td style="font-size:1.5rem">${money(rec.suggested_price)}</td></tr>
        </table>
        ${active.length ? `<h3>Where it's listed</h3><ul class="status-list">${active.map((p) => {
          const link = (rec.listing_links || {})[p.id];
          return `<li><span class="nm">${esc(p.name)}</span><span class="badge ${rec[`${p.id}_status`] === "listed" ? "for_sale" : "ready"}">${STATUS_WORDS[rec[`${p.id}_status`]]}</span>
            ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open ↗</a>` : ""}
            <span class="spacer"></span>
            ${!p.auction && ["ready", "draft", "listed"].includes(rec[`${p.id}_status`]) ? `<button class="btn btn-small btn-chrome" data-helper="${p.id}">Show listing</button>` : ""}
            ${rec[`${p.id}_status`] === "sold" ? "" : `<button class="btn btn-small btn-ghost" data-unlist="${p.id}" title="Pressed the wrong button? This puts it back to not listed.">✕ Not listed there</button>`}</li>`;
        }).join("")}</ul>` : ""}
        <div class="action-grid">
          ${rec.state === "sold"
            ? `<button class="btn btn-chrome" id="unsold">↩ Not sold after all</button>`
            : `<button class="btn btn-red btn-huge" id="sold">💰 It sold!</button>
               <a class="btn btn-green" href="#/record/${id}/sell">🛒 Sell it</a>
               <button class="btn btn-chrome" id="toEvent">📦 ${rec.away ? "Move to another sale" : "Check out to an auction or fair"}</button>`}
          <button class="btn btn-chrome" id="toCol">⭐ Add to a collection</button>
          <a class="btn" href="#/record/${id}/details">✏️ Change details or condition</a>
          <a class="btn btn-chrome" href="#/record/${id}/price">💲 Change the price</a>
          <button class="btn btn-chrome" id="reprice">🔄 Check price again</button>
        </div>
        ${tripsHTML(rec)}
        <div id="helper"></div>
        <div id="dupeNote"></div>
        <details class="more"><summary>Entered this record twice?</summary>
          <p class="muted">If the same record is in the library twice, merge the two entries into one. Nothing is lost.</p>
          <button class="btn btn-chrome btn-small" id="merge">🔗 Merge with another entry</button></details>
        <details class="more"><summary>Remove this record</summary>
          <button class="btn btn-red btn-small" id="delete">🗑 Delete this record</button></details>
      </div>
    </div>`;

  $$("[data-photo]").forEach((b) => b.addEventListener("click", () => showPhoto(b.dataset.photo)));
  $$("[data-helper]").forEach((b) => b.addEventListener("click", async () => {
    const listing = await api(`/api/records/${id}/listing/${b.dataset.helper}`);
    $("#helper").innerHTML = helperCardHTML(listing);
    bindHelpers(id);
    $("#helper").scrollIntoView({ behavior: "smooth" });
  }));
  $$("[data-unlist]").forEach((b) => b.addEventListener("click", async () => {
    const name = platformName(b.dataset.unlist);
    if (!(await confirmBox(`Mark this record as NOT listed on ${name}?`, "Yes, it's not listed there"))) return;
    await api(`/api/records/${id}/platform-status`, { method: "POST", body: { platform: b.dataset.unlist, status: "not_listed", link: "" } });
    toast(`Okay, it's no longer marked as listed on ${name}.`);
    route();
  }));
  $("#reprice").addEventListener("click", () => { flags.value.add(id); location.hash = `#/record/${id}/price`; });
  if ($("#toEvent")) $("#toEvent").addEventListener("click", () => chooseGroup([id], "event", () => route()));
  $("#toCol").addEventListener("click", () => chooseGroup([id], "collection", () => route()));
  if ($("#sold")) $("#sold").addEventListener("click", () => soldDialog(rec, platforms));
  if ($("#unsold")) $("#unsold").addEventListener("click", async () => {
    if (await confirmBox("Mark this record as NOT sold?", "Yes, it's not sold")) {
      await api(`/api/records/${id}/unsold`, { method: "POST" }); route();
    }
  });
  $("#merge").addEventListener("click", () => mergeDialog(rec));
  api("/api/records").then((d) => {
    const twins = d.records.filter((o) => o.id !== rec.id && sameAlbum(o, rec));
    const el = $("#dupeNote");
    if (!el || !twins.length) return;
    el.innerHTML = `<div class="ai-box warn"><span class="icon">👯</span><div><b>This record looks like it's in the library ${twins.length === 1 ? "twice" : `${twins.length + 1} times`}.</b><br>
      If it's the same record entered again, merge them. If you really own two copies, leave them be.<br>
      <button class="btn btn-small" id="mergeTwin" style="margin-top:10px">🔗 Merge them into one</button></div></div>`;
    $("#mergeTwin").addEventListener("click", () => mergeDialog(rec, d.records));
  }).catch(() => {});
  $("#delete").addEventListener("click", async () => {
    if (await confirmBox("Delete this record and its photos for good?", "Yes, delete it", true)) {
      await api(`/api/records/${id}`, { method: "DELETE" });
      toast("Record deleted.");
      location.hash = "#/";
    }
  });
}

// Where a record has been (auctions and fairs) and which of Pete's collections it's in.
function tripsHTML(rec) {
  const trips = (rec.history || []).filter((h) => h.kind !== "collection");
  const cols = (rec.history || []).filter((h) => h.kind === "collection");
  const what = (h) => (!h.back_at ? "away now" : h.outcome === "sold" ? `sold for ${money(h.price)}` : h.outcome === "moved" ? "moved on" : "came home");
  return `${trips.length ? `<h3>Where it's been</h3><ul class="status-list">${trips.map((h) => `<li>
      <span class="nm"><a href="#/group/${h.id}">${KIND_ICON[h.kind]} ${esc(h.name)}</a></span>
      <span>${esc(niceDate(h.added_at))}${h.lot ? ` · lot ${esc(h.lot)}` : ""} · <b>${esc(what(h))}</b></span></li>`).join("")}</ul>` : ""}
    ${cols.length ? `<p>⭐ In ${cols.map((h) => `<a href="#/group/${h.id}">${esc(h.name)}</a>`).join(", ")}</p>` : ""}`;
}

// Same artist and album, ignoring capitals, punctuation and a leading "The".
function albumKey(r) {
  const clean = (t) => (t || "").toLowerCase().replace(/^(the|a|an)\s+/, "").replace(/[^a-z0-9]+/g, "");
  return clean(r.artist) && clean(r.album_title) ? `${clean(r.artist)}|${clean(r.album_title)}` : "";
}
function sameAlbum(a, b) { return albumKey(a) !== "" && albumKey(a) === albumKey(b); }

async function mergeDialog(rec, all = null) {
  const others = (all || (await api("/api/records")).records).filter((o) => o.id !== rec.id);
  others.sort((a, b) => (sameAlbum(b, rec) - sameAlbum(a, rec)) || sortKey(a).localeCompare(sortKey(b)));
  const rowHTML = (o) => `
    <label class="cordys-row" data-find="${esc(`${o.artist} ${o.album_title}`.toLowerCase())}">
      <input type="radio" name="mergeWith" value="${o.id}">
      <span class="cordys-thumb">${o.images.front ? `<img src="${esc(o.images.front)}" alt="" loading="lazy">` : ""}</span>
      <span><b>${esc(o.artist || "Unknown artist")}</b> · <i>${esc(o.album_title || "Untitled")}</i>
        ${sameAlbum(o, rec) ? `<span class="badge for_sale">Same album</span>` : ""}<br>
        <span class="muted">${[o.year_pressed, o.catalog_number, o.suggested_price ? money(o.suggested_price) : "", STATE_LABEL[o.state]].filter(Boolean).map(esc).join(" · ")}</span></span>
    </label>`;
  const box = openModal(`
    <h2>🔗 Merge another entry into this one</h2>
    <p>You're keeping <b>${esc(rec.artist || "Unknown artist")} · ${esc(rec.album_title || "Untitled")}</b>. Its details and photos stay as they are.
      Anything it's missing is copied from the entry you pick, and then that other entry is removed.</p>
    <input type="text" id="mergeFind" placeholder="🔍  Find the other entry…" style="margin-bottom:10px">
    <div class="cordys-list" style="max-height:340px">${others.length ? others.map(rowHTML).join("") : `<p class="muted" style="padding:12px">There are no other records to merge with.</p>`}</div>
    <label class="check-big" style="margin-top:14px;font-size:1rem"><input type="checkbox" id="mergePhotos" checked> Keep the other entry's photos too, as extra photos</label>
    <div class="row">
      <button class="btn btn-green" id="mergeGo" disabled>🔗 Merge them</button>
      <button class="btn btn-ghost" id="mergeNo">Cancel</button>
    </div>`);
  $("#mergeNo", box).onclick = closeModal;
  $("#mergeFind", box).addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    $$(".cordys-row", box).forEach((r) => r.classList.toggle("hidden", !!q && !r.dataset.find.includes(q)));
  });
  $$("input[name=mergeWith]", box).forEach((r) => r.addEventListener("change", () => { $("#mergeGo", box).disabled = false; }));
  $("#mergeGo", box).onclick = async () => {
    const picked = $("input[name=mergeWith]:checked", box);
    if (!picked) return;
    const btn = $("#mergeGo", box);
    btn.disabled = true; btn.textContent = "Merging…";
    try {
      await api(`/api/records/${rec.id}/merge`, { method: "POST", body: { other_id: Number(picked.value), keep_photos: $("#mergePhotos", box).checked } });
      closeModal();
      toast("Merged into one record.");
      route();
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = "🔗 Merge them"; }
  };
}

function soldDialog(rec, platforms) {
  const listedFirst = [...platforms].sort((a, b) => (rec[`${b.id}_status`] === "listed") - (rec[`${a.id}_status`] === "listed"));
  let where = rec.away && rec.away.kind === "fair" ? "fair" : rec.away && rec.away.kind === "auction" ? "cordys"
    : listedFirst.find((p) => rec[`${p.id}_status`] === "listed")?.id || "";
  const box = openModal(`
    <h2>💰 Congratulations!</h2>
    <div class="field"><label for="soldPrice">How much did it sell for? (${esc("NZ dollars")})</label>
      <input type="number" id="soldPrice" min="0" step="1" value="${rec.suggested_price ?? ""}" style="font-size:2rem;font-weight:900"></div>
    <div class="field"><span class="label">Where did it sell?</span>
      <div class="choices" id="soldWhere">${listedFirst.map((p) => `<button type="button" class="choice" data-p="${p.id}" aria-pressed="${where === p.id}">${esc(p.name)}</button>`).join("")}
        <button type="button" class="choice" data-p="fair" aria-pressed="${where === "fair"}">A record fair</button>
        <button type="button" class="choice" data-p="" aria-pressed="${where === ""}">Somewhere else</button></div></div>
    <div class="row"><button class="btn btn-green btn-huge" id="saveSold">Save</button><button class="btn btn-ghost" onclick="closeModal()">Cancel</button></div>`);
  $("#soldWhere", box).addEventListener("click", (e) => {
    const b = e.target.closest(".choice"); if (!b) return;
    where = b.dataset.p;
    $$(".choice", box).forEach((x) => x.setAttribute("aria-pressed", x === b));
  });
  $("#saveSold", box).addEventListener("click", async () => {
    const price = Number($("#soldPrice", box).value);
    if (!(price >= 0) || $("#soldPrice", box).value === "") { toast("Please type the price it sold for.", true); return; }
    const res = await api(`/api/records/${rec.id}/sold`, { method: "POST", body: { price, platform: where } });
    if (res.take_down.length) {
      openModal(`<h2>Nearly done!</h2>
        <p style="font-size:1.15rem">Remember to take the record off these other sites so nobody else buys it:</p>
        <ul style="font-size:1.2rem">${res.take_down.map((t) => `<li><b>${esc(t.name)}</b> ${t.link ? `<a href="${esc(t.link)}" target="_blank" rel="noopener">open listing ↗</a>` : ""}</li>`).join("")}</ul>
        <button class="btn btn-green" onclick="closeModal();route()">OK, I'll do that</button>`);
    } else {
      closeModal(); toast("Marked as sold. Nice one!"); route();
    }
    refreshStats();
  });
}

// ------------------------------------------------------------------ SETTINGS
const SETTINGS_SECTIONS = [
  ["About you", "These words are used in every listing.", [
    ["SELLER_NAME", "Your first name"], ["SELLER_LOCATION", "Where you post from (e.g. Tauranga, New Zealand)"],
    ["HOME_CURRENCY", "Your currency (NZD)"], ["SHIPPING_NOTE", "Postage note added to listings"]]],
  ["AI helper (OpenRouter)", "Reads the photos and researches prices on the internet. Create a key at openrouter.ai/keys and add a few dollars of credit.", [
    ["OPENROUTER_API_KEY", "OpenRouter API key"], ["OPENROUTER_MODEL", "AI model (must support images)"], ["OPENROUTER_FALLBACK_MODEL", "Backup AI model (used if the main one is busy or fails)"], ["AI_WEB_SEARCH", "Search the web (true/false)"]]],
  ["Discogs", "Free token from discogs.com/settings/developers. Finds exact pressings, prices, and posts Discogs listings.", [
    ["DISCOGS_API_TOKEN", "Discogs personal token"], ["DISCOGS_LISTING_STATUS", "New listings start as (Draft or For Sale)"]]],
  ["TradeMe (optional)", "Needs an approved TradeMe API application. Without it, TradeMe uses the copy & paste helper.", [
    ["TRADEME_CONSUMER_KEY", "Consumer key"], ["TRADEME_CONSUMER_SECRET", "Consumer secret"],
    ["TRADEME_OAUTH_TOKEN", "OAuth token"], ["TRADEME_OAUTH_TOKEN_SECRET", "OAuth token secret"],
    ["TRADEME_SANDBOX", "Use the TradeMe test site (true/false)"], ["TRADEME_CATEGORY", "Vinyl category number"], ["TRADEME_DURATION_DAYS", "Listing length in days"]]],
  ["eBay (optional)", "Needs an eBay developer account, a user token and business policies. Without it, eBay uses the copy & paste helper.", [
    ["EBAY_OAUTH_TOKEN", "User access token"], ["EBAY_SANDBOX", "Use the eBay test site (true/false)"],
    ["EBAY_MARKETPLACE_ID", "Marketplace (EBAY_US, EBAY_GB, EBAY_AU)"], ["EBAY_CURRENCY", "Currency (USD, GBP, AUD)"],
    ["EBAY_CATEGORY_ID", "Category (176985 = Vinyl Records)"], ["EBAY_FULFILLMENT_POLICY_ID", "Shipping policy ID"],
    ["EBAY_PAYMENT_POLICY_ID", "Payment policy ID"], ["EBAY_RETURN_POLICY_ID", "Return policy ID"], ["EBAY_LOCATION_KEY", "Inventory location key"]]],
  ["Selling sites", "Which sites appear when selling (comma separated: trademe, discogs, ebay, facebook, gumtree).", [
    ["ENABLED_PLATFORMS", "Sites to use"]]],
  ["Backup", "Leave the folder empty to find Google Drive automatically.", [
    ["BACKUP_FOLDER", "Backup folder"], ["BACKUP_EVERY_HOURS", "Back up at least every … hours"]]],
];

async function renderSettings(autoFind = false) {
  const [{ settings, secret_keys: secrets }, backupInfo] = await Promise.all([api("/api/settings"), api("/api/backup")]);
  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/">⬅ Back to my records</a></div>
    <form class="panel" id="settingsForm" autocomplete="off">
      <p class="muted" id="versionLine" style="float:right;margin:0"></p>
      <h1>⚙️ Settings</h1>
      <p class="muted">This page is for setting things up. Once it's done you won't need to come back here.</p>
      <div class="settings-section" id="librarySection"><h2>📚 Your library</h2>
        <p id="libState">Checking…</p>
        <button type="button" class="btn btn-small" id="libFind">🔍 Find an old library on this computer</button>
        <div id="libResults"></div></div>
      <div class="settings-section"><h2>🎸 Genres</h2><div id="genreBox">Checking…</div></div>
      <div class="settings-section"><h2>Camera</h2>
        <div class="field"><label for="camSel">Which camera to use</label><select id="camSel"><option value="">Default camera</option></select></div></div>
      <div class="settings-section"><h2>Popsike login</h2>
        <p id="popsikeState" class="muted">Checking…</p>
        <div class="row">
          <button type="button" class="btn btn-small" id="psLogin">🔑 Log in to Popsike</button>
          <button type="button" class="btn btn-green btn-small" id="psDone">✅ I've logged in</button>
          <button type="button" class="btn btn-chrome btn-small" id="psTest">🧪 Test Popsike</button>
        </div>
        <p class="muted" style="margin-top:10px">Press <b>Test Popsike</b> first: Popsike usually shows sold prices without logging in, so you may not need to log in at all.
        Only if the test says a login is needed, press <b>Log in to Popsike</b>. The price lookups run on their own in the background, and Chrome doesn't let
        any program take over your everyday Chrome (it blocks that to protect passwords), so this uses its own window: log in there once
        (with "Log in with Google" you type your Google password into Google's own page), then press <b>I've logged in</b>. It's remembered after that, even after updates.</p>
        <div class="field" style="margin-top:14px"><label for="s_POPSIKE_SEARCH_URL">Popsike search address</label>
          <input type="text" id="s_POPSIKE_SEARCH_URL" name="POPSIKE_SEARCH_URL" value="${esc(settings.POPSIKE_SEARCH_URL)}">
          <span class="hint">Only change this if Test Popsike can't read prices. In the Popsike window that opens when you press <b>Log in</b> (it has an address bar), search for a record, copy the address from the bar, paste it here, and replace the artist and album words in it with <b>{query}</b>. Then press <b>Save settings</b> at the bottom of this page.</span></div>
        <div class="field"><label for="s_POPSIKE_ENABLED">Use Popsike prices (true/false)</label>
          <input type="text" id="s_POPSIKE_ENABLED" name="POPSIKE_ENABLED" value="${esc(settings.POPSIKE_ENABLED)}"></div></div>
      <div class="settings-section"><h2>Activity</h2>
        <a class="btn btn-chrome" href="#/logs">📜 What has the app been doing?</a></div>
      <div class="settings-section"><h2>Backup status</h2>
        <p>${backupInfo.folder ? `Backing up to <b>${esc(backupInfo.folder)}</b>` : "⚠️ Google Drive for Desktop wasn't found on this computer."}<br>
        Last backup: <b>${esc(backupInfo.last_backup || "never")}</b> ${backupInfo.last_result ? `— ${esc(backupInfo.last_result)}` : ""}</p></div>
      ${SETTINGS_SECTIONS.map(([title, blurb, fields]) => `
        <div class="settings-section"><h2>${esc(title)}</h2><p>${esc(blurb)}</p>
          <div class="form-grid">${fields.map(([key, label]) => `
            <div class="field"><label for="s_${key}">${esc(label)}</label>
              <input type="${secrets.includes(key) ? "password" : "text"}" id="s_${key}" name="${key}" value="${esc(settings[key])}"></div>`).join("")}
          </div></div>`).join("")}
      <button class="btn btn-huge btn-green" type="submit">Save settings</button>
    </form>`;

  try {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const sel = $("#camSel");
    devices.forEach((d, i) => sel.insertAdjacentHTML("beforeend", `<option value="${esc(d.deviceId)}">${esc(d.label || `Camera ${i + 1}`)}</option>`));
    sel.value = store.get("pv.camera", "");
    sel.addEventListener("change", () => { store.set("pv.camera", sel.value); toast("Camera choice saved."); });
  } catch (_) { /* no camera API */ }

  const psState = async () => {
    try {
      const s = await api("/api/popsike/status");
      if (!$("#popsikeState")) return;   // Pete has already left Settings
      $("#popsikeState").textContent = !s.browser_found ? "⚠️ Google Chrome (or Microsoft Edge) wasn't found, so the Popsike login can't be saved."
        : s.connected ? "✅ Logged in to Popsike (press Test Popsike to check it still works)." : "Not logged in yet.";
    } catch (_) { if ($("#popsikeState")) $("#popsikeState").textContent = ""; }
  };
  // ---- library: where it lives, and finding / loading another one
  const libState = async () => {
    try {
      const l = await api("/api/library");
      $("#libState").innerHTML = `Your records, photos and settings are kept in <b>${esc(l.folder)}</b> (${l.records} record${l.records === 1 ? "" : "s"}).
        This folder stays put when you update or reinstall Pete's Vinyl. ${l.safety_copies ? `${l.safety_copies} automatic safety cop${l.safety_copies === 1 ? "y is" : "ies are"} kept as well.` : ""}`;
    } catch (_) { $("#libState").textContent = ""; }
  };
  libState();
  const findLibraries = async () => {
    const btn = $("#libFind");
    btn.disabled = true; btn.textContent = "Searching this computer… (up to half a minute)";
    try {
      const { libraries } = await api("/api/library/find", { method: "POST" });
      $("#libResults").innerHTML = libraries.length ? libraries.map((l, i) => `
        <div class="helper-card" style="margin-top:14px">
          <h3>${l.records} record${l.records === 1 ? "" : "s"} <span class="badge ${l.kind === "safety copy" ? "ready" : "collection"}">${esc(l.kind)}</span></h3>
          <p class="muted" style="margin:0 0 6px">${esc(l.folder)}<br>Last changed ${esc(niceTime(l.modified))}${l.photos ? ` · ${l.photos} photo${l.photos === 1 ? "" : "s"}` : ""}${l.has_keys ? " · includes your API keys" : ""}</p>
          ${l.examples.length ? `<p style="margin:0 0 10px">${l.examples.map(esc).join(" · ")}</p>` : ""}
          <button type="button" class="btn btn-green btn-small" data-load="${i}">📥 Load this library</button>
        </div>`).join("") : `<p class="muted" style="margin-top:12px">I couldn't find any other libraries on this computer.</p>`;
      $$("[data-load]").forEach((b) => b.addEventListener("click", async () => {
        const l = libraries[Number(b.dataset.load)];
        const ok = await confirmBox(`Load the library with ${l.records} record${l.records === 1 ? "" : "s"} from ${l.folder}? Your current library is saved as a safety copy first, so you can always go back.`, "Yes, load it");
        if (!ok) return;
        b.disabled = true; b.textContent = "Loading…";
        try {
          const r = await api("/api/library/load", { method: "POST", body: { path: l.path } });
          toast(r.message, !r.ok);
          if (r.ok) { platformsCache = null; location.hash = "#/"; }
        } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = "📥 Load this library"; }
      }));
    } catch (e) { toast(e.message, true); }
    btn.disabled = false; btn.textContent = "🔍 Find an old library on this computer";
  };
  $("#libFind").addEventListener("click", findLibraries);
  genresPanel($("#genreBox")).catch(() => {});
  if (autoFind) { $("#librarySection").scrollIntoView({ behavior: "smooth" }); findLibraries(); }

  psState();
  api("/api/version").then((v) => {
    const el = $("#versionLine"); if (!el) return;
    el.textContent = v.git && v.git.commit ? `Version ${v.git.commit} · ${v.git.date}` : `Version ${v.running}`;
  }).catch(() => {});
  $("#psLogin").addEventListener("click", async () => { const r = await api("/api/popsike/connect", { method: "POST" }); toast(r.message, !r.ok); });
  $("#psDone").addEventListener("click", async () => { const r = await api("/api/popsike/done", { method: "POST" }); toast(r.message, !r.ok); psState(); });
  $("#psTest").addEventListener("click", async () => {
    const b = $("#psTest"); b.disabled = true; b.textContent = "Testing… (up to a minute)";
    try { const r = await api("/api/popsike/test", { method: "POST" }); toast(r.message, !r.ok); } catch (e) { toast(e.message, true); }
    b.disabled = false; b.textContent = "🧪 Test Popsike";
  });

  // Only send fields that were actually edited, so masked secrets are never overwritten.
  const changed = new Set();
  $$("#settingsForm input[name]").forEach((el) => el.addEventListener("input", () => changed.add(el.name)));
  $("#settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = {};
    changed.forEach((name) => { body[name] = $(`#s_${name}`).value; });
    await api("/api/settings", { method: "PUT", body });
    store.set("pv.name", $("#s_SELLER_NAME").value || "Pete");
    platformsCache = null;
    toast("Settings saved.");
    renderSettings();
    refreshBackup();
  });
}

// ------------------------------------------------------------------ ACTIVITY LOG
function ago(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 90) return `${mins} minutes ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hours ago`;
  return `${Math.round(hrs / 24)} days ago`;
}
const niceTime = (iso) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function backupsHTML(log) {
  const last = log.last_ok;
  const stale = !last || Date.now() - new Date(last.at).getTime() > 24 * 3600 * 1000;
  const banner = last
    ? `<div class="backup-banner ${stale ? "warn" : "good"}">${stale ? "⚠️" : "✅"} Last successful backup: <b>${esc(niceTime(last.at))}</b> (${ago(last.at)})${stale ? " - it's been over a day. Press Back up now." : ""}</div>`
    : `<div class="backup-banner warn">⚠️ There hasn't been a successful backup yet. Press <b>Back up now</b>.</div>`;
  return `<div class="panel" id="backups" style="margin-bottom:22px">
    <h1>💾 Backups to Google Drive</h1>
    ${banner}
    <div class="row" style="margin:14px 0">
      <button class="btn btn-green btn-small" id="backupNow">💾 Back up now</button>
      <span class="muted">Saving to: ${esc(log.status.folder || "(Google Drive not found)")}</span>
    </div>
    ${log.entries.length ? `<table class="backup-table"><thead><tr><th>When</th><th></th><th>What happened</th><th>How</th></tr></thead><tbody>
      ${log.entries.map((e) => `<tr class="${e.ok ? "" : "bad"}"><td>${esc(niceTime(e.at))}<br><span class="muted">${ago(e.at)}</span></td>
        <td>${e.ok ? "✅" : "❌"}</td><td>${esc(e.message)}</td><td>${esc(e.kind)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">No backups recorded yet.</p>`}
  </div>`;
}

async function renderLogs() {
  const [{ events }, backupLog] = await Promise.all([api("/api/activity"), api("/api/backup-log")]);
  app.innerHTML = `
    <div class="row" style="margin-bottom:18px"><a class="btn btn-chrome btn-small" href="#/settings">⬅ Back to settings</a>
      <button class="btn btn-small" id="refreshLog">🔄 Refresh</button>
      <button class="btn btn-green btn-small" id="testKeys">🔌 Test my keys</button></div>
    <div id="testResult"></div>
    ${backupsHTML(backupLog)}
    <div class="panel"><h1>What has the app been doing?</h1>
      <p class="muted">Newest first. Every time the app asks Discogs, OpenRouter or eBay something, it shows up here. Red lines are problems. (Also saved in the <b>logs</b> folder as activity.log.)</p>
      ${events.length ? events.map((e) => `
        <div class="helper-card ${e.ok ? "done" : ""}" style="${e.ok ? "" : "border-color:var(--red)"}">
          <b>${e.ok ? "✅" : "❌"} ${esc(e.source)}</b> <span class="muted">${esc(e.time)}</span><br>${esc(e.what)}
          ${e.detail ? `<pre style="white-space:pre-wrap;margin:8px 0 0;font-size:.85rem;color:var(--text-dim)">${esc(e.detail)}</pre>` : ""}
        </div>`).join("") : "<p>Nothing yet. Look up a record and come back.</p>"}
    </div>`;
  $("#refreshLog").addEventListener("click", renderLogs);
  $("#backupNow").addEventListener("click", async () => {
    const btn = $("#backupNow");
    btn.disabled = true; btn.textContent = "Backing up…";
    try { const r = await api("/api/backup", { method: "POST" }); toast(r.message, !r.ok); } catch (e) { toast(e.message, true); }
    renderLogs();
  });
  $("#testKeys").addEventListener("click", async () => {
    const btn = $("#testKeys");
    btn.disabled = true; btn.textContent = "Testing…";
    let html;
    try {
      const r = await api("/api/test-connections", { method: "POST" });
      html = [["Discogs", r.discogs], ["OpenRouter", r.openrouter]].map(([n, x]) =>
        `<p style="font-size:1.2rem"><b>${x.ok ? "✅" : "❌"} ${n}:</b> ${esc(x.message)}</p>`).join("");
    } catch (e) {
      html = `<p style="font-size:1.2rem"><b>❌ The test couldn't run:</b> ${esc(e.message)}<br>
        <span class="muted">If it says "Not Found", the app is still running an older version. Run Stop_PetesVinyl.bat and start it again.</span></p>`;
    }
    await renderLogs();
    $("#testResult").innerHTML = `<div class="panel" style="margin-bottom:18px">${html}</div>`;
  });
}

// ------------------------------------------------------------------ start
// The version of the page files this window loaded (the script link carries it). If the files on disk have since
// changed, an update happened while this window stayed open, so offer a one-click reload.
const LOADED_V = (() => { try { return new URL(document.currentScript.src).searchParams.get("v") || ""; } catch (_) { return ""; } })();
let lastVersionCheck = 0;
function showReloadBanner() {
  if ($("#reloadBanner")) return;
  document.body.insertAdjacentHTML("afterbegin", `<div id="reloadBanner" class="restart-banner" style="cursor:pointer">
    ✨ <b>Pete's Vinyl was updated.</b> Click here to load the new version.</div>`);
  $("#reloadBanner").addEventListener("click", () => location.reload());
}

function showRestartBanner() {
  if ($("#restartBanner")) return;
  document.body.insertAdjacentHTML("afterbegin", `<div id="restartBanner" class="restart-banner">
    🔄 <b>Pete's Vinyl has been updated and needs a restart.</b> Close this window, then double-click
    <b>Pete's Vinyl</b> on the desktop. (If this message comes back, run <b>Stop_PetesVinyl.bat</b> first.)</div>`);
}
async function checkVersion() {
  try {
    const v = await api("/api/version");
    if (v.stale) showRestartBanner();
    else if (LOADED_V && v.static && v.static !== LOADED_V) showReloadBanner();
  } catch (e) {
    if (!(e instanceof TypeError)) showRestartBanner();   // "Not Found": this server predates the update
  }
}

// ------------------------------------------------------------------ what's new
const NEWS_ID = "2026-12-auctions";   // change this to show the popup again after the next big update
function showWhatsNew() {
  const box = openModal(`
    <h2>🆕 New in Pete's Vinyl</h2>
    <p>Hi Pete, here's what's new:</p>
    <ul class="news-list">
      <li><b>📦 Auctions and fairs.</b> Make one for each Cordy's auction or record fair (with its dates), then tick
        records on the home screen and press <b>Check out to an auction or fair</b>. They get a purple badge and show
        under the <b>Away</b> tab. You can set the date back, so a fair you've already been to can still go in.</li>
      <li><b>After the sale,</b> open it from <b>Auctions, fairs &amp; collections</b> and go down the list:
        <b>💰 Sold</b> (type the price), <b>🏠 Came home</b>, or <b>➡ Next sale</b> if Cordy's keep it for their
        next auction. There's a box for Cordy's lot numbers, and <b>↩ Undo</b> if you press the wrong one.
        Each record's page now shows where it's been.</li>
      <li><b>Your "at Cordy's" records</b> have been put into an auction called
        <i>"Cordy's auction (please add the date)"</i>. Open it, press edit, and give it its proper name and dates.</li>
      <li><b>⭐ Collections.</b> Group records however you like (e.g. "Keepers"), and use <b>📦 Show</b> on the
        home screen to see just one.</li>
      <li><b>🎸 Genres.</b> Go to <b>⚙️ Settings</b> and press <b>🎸 Fill in genres from Discogs</b> once. It looks every record up on
        Discogs in the background (about half an hour for 1000 records). Then use the <b>Genre</b> filter or
        <b>Sort → By genre</b> on the home screen. The genre is also added to the Cordy's description.</li>
      <li><b>🖨 Print a list.</b> Print your collection, or one auction or fair, with tick boxes for
        <b>sold $____</b> and <b>came home</b>. Handy to take to a fair.</li>
    </ul>
    <p class="hint">You can see this again any time with the 🆕 What's new button on the home screen.</p>
    <div class="row" style="margin-top:16px">
      <button class="btn btn-green" data-ok>Got it</button>
    </div>`);
  box.querySelector("[data-ok]").onclick = closeModal;
  box.querySelector("[data-ok]").focus({ preventScroll: true });
  box.scrollTop = 0;   // start at the top, not at the button
  store.set("pv.news", NEWS_ID);
}

(async function start() {
  checkVersion();
  try {
    const s = await api("/api/settings");
    store.set("pv.name", s.settings.SELLER_NAME || "Pete");
  } catch (_) { /* first run */ }
  refreshStats();
  refreshBackup();
  route();
  if (store.get("pv.news") !== NEWS_ID) {
    try {
      const st = await api("/api/stats");
      if ((st.total ?? 0) > 0) showWhatsNew();   // a brand-new library has nothing to explain yet
      else store.set("pv.news", NEWS_ID);
    } catch (_) { /* try again next time */ }
  }
})();
