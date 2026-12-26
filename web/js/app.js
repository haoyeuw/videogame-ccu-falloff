// Page state and controls. Data and maths: stats.js. Drawing: charts.js.
import {drawCloud, drawSizes, drawTimeline, esc, spark} from "./charts.js";
import {cohort, comeback, compact, monthLabel, percent, prepare, shareAfter, summary} from "./stats.js";

const $ = id => document.getElementById(id);
const SLOTS = 4, PAGE = 20, FILTERS = {size: 100, genre: "", from: 2012, to: 2026};
const COMEBACK = {high: 1000, low: 100, times: 3, show: 12};

const state = {...FILTERS, picks: [], scale: "share", sort: "top", down: true, page: 0};
let games = [], byId = new Map(), shown = [];

// ------------------------------- data -------------------------------

async function load() {
  const response = await fetch("data/games.json");
  if (!response.ok) throw new Error(`games.json: ${response.status}`);
  const reader = response.body.getReader(), parts = [];
  for (let got = 0; ;) {
    const {done, value} = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    $("loading").textContent = `Loading player counts… ${(got / 1e6).toFixed(1)} MB`;
  }
  return JSON.parse(await new Blob(parts).text()).map(prepare);
}

// ------------------------------- picks -------------------------------

function toggle(id) {
  const i = state.picks.findIndex(p => p.game.id === id);
  if (i >= 0) state.picks.splice(i, 1);
  else {
    if (state.picks.length === SLOTS) state.picks.shift();       // the oldest makes room
    const used = state.picks.map(p => p.slot);
    state.picks.push({game: byId.get(id), slot: [0, 1, 2, 3].find(s => !used.includes(s))});
  }
  render();
}

function renderPicks() {
  $("picks").innerHTML = state.picks.map(({game, slot}) =>
    `<button type="button" data-id="${game.id}" aria-label="Remove ${esc(game.n)}"><i style="background:var(--p${slot})"></i>${esc(game.n)} <span aria-hidden="true">×</span></button>`).join("")
    || "<p>Search above, or click the cloud, to add up to four games.</p>";
}

// ------------------------------- sections -------------------------------

function renderFigures() {
  const s = summary(shown);
  const rows = [
    [percent(s.after1), "of players left one month after the best month, for the typical game"],
    [percent(s.after12), "left after a year"],
    [percent(s.kept12), "of games still have at least half their players after a year"],
  ];
  $("figures").innerHTML = rows.map(([v, t]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join("");
  $("counts").textContent = `${shown.length.toLocaleString("en")} of ${games.length.toLocaleString("en")} games match the filters. ` +
    "Games whose early months are missing are left out, because their real best month may be one we can't see. They can still be searched and compared.";
}

function renderSizeNote() {
  const groups = [["100 to 1,000", 100, 1e3], ["1,000 to 10,000", 1e3, 1e4], ["10,000 or more", 1e4, 1e9]]
    .map(([name, lo, hi]) => ({name, ...summary(shown.filter(g => g.top >= lo && g.top < hi))}))
    .filter(g => g.observed12 >= 8);
  $("sizenote").textContent = groups.length
    ? "Typical share of players left after a year, by average players in the best month: " +
      groups.map(g => `${percent(g.after12)} for ${g.name}`).join(", ") + "."
    : "Too few games in this selection to compare sizes.";
}

function renderComebacks() {
  const found = shown.map(game => ({game, c: comeback(game)}))
    .filter(({c}) => c && c.highValue >= COMEBACK.high && c.lowValue >= COMEBACK.low && c.times >= COMEBACK.times)
    .sort((a, b) => b.c.times - a.c.times).slice(0, COMEBACK.show);
  $("nocomebacks").hidden = found.length > 0;
  $("comebacks").innerHTML = found.map(({game, c}) =>
    `<button type="button" data-id="${game.id}"><b>${esc(game.n)}</b>${spark(game, 84, c.low)}` +
    `<span>${compact(c.highValue)} in ${monthLabel(game.s + c.high)}, down to ${compact(c.lowValue)}, ` +
    `then ${compact(c.backValue)} in ${monthLabel(game.s + c.back)}</span></button>`).join("");
}

const latest = g => g.a.at(-1) / g.top;
const COLUMNS = [
  ["n", "Game", g => g.n.toLowerCase(), g => `<button type="button" data-id="${g.id}">${esc(g.n)}</button>`],
  ["peak", "Best month", g => g.peakMonth, g => monthLabel(g.peakMonth)],
  ["top", "Players then", g => g.top, g => Math.round(g.top).toLocaleString("en")],
  ["one", "After 1 month", g => shareAfter(g, 1), g => percent(shareAfter(g, 1))],
  ["year", "After a year", g => shareAfter(g, 12), g => percent(shareAfter(g, 12))],
  ["now", "Last seen", latest, g => `${percent(latest(g))}, ${monthLabel(g.end)}`],
  [null, "History", null, g => spark(g, 28)],
];

function renderTable() {
  const value = COLUMNS.find(c => c[0] === state.sort)[2], way = state.down ? -1 : 1;
  const rows = shown.map(g => [value(g), g]).sort(([a], [b]) =>
    a === null ? (b === null ? 0 : 1) : b === null ? -1 : a < b ? -way : a > b ? way : 0);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  state.page = Math.min(state.page, pages - 1);
  $("heads").innerHTML = COLUMNS.map(([key, name]) => key === null ? `<th scope="col">${name}</th>`
    : `<th scope="col"${key === state.sort ? ` aria-sort="${state.down ? "descending" : "ascending"}"` : ""}>` +
      `<button type="button" data-sort="${key}">${name}${key === state.sort ? (state.down ? " ↓" : " ↑") : ""}</button></th>`).join("");
  $("rows").innerHTML = rows.slice(state.page * PAGE, (state.page + 1) * PAGE)
    .map(([, g]) => `<tr>${COLUMNS.map(c => `<td>${c[3](g)}</td>`).join("")}</tr>`).join("");
  $("pageno").textContent = `Page ${state.page + 1} of ${pages}`;
  $("prev").disabled = state.page === 0;
  $("next").disabled = state.page === pages - 1;
}

function renderCharts() {
  drawCloud($("cloud"), shown, state.picks, toggle);
  drawTimeline($("timeline"), state.picks, state.scale);
  drawSizes($("sizes"), shown, state.picks, toggle);
}

function render() {
  renderPicks();
  renderCharts();
}

function applyFilters() {
  shown = cohort(games, state);
  state.page = 0;
  $("reset").hidden = Object.keys(FILTERS).every(k => state[k] === FILTERS[k]);
  renderFigures();
  renderSizeNote();
  renderComebacks();
  renderTable();
  render();
}

// ------------------------------- search -------------------------------

const plain = s => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N} ]/gu, "");
let hits = [], active = 0;

function search() {
  const q = plain($("find").value).trim();
  hits = !q ? [] : games.filter(g => g.key.includes(q))
    .sort((a, b) => (b.key.startsWith(q) - a.key.startsWith(q)) || b.top - a.top).slice(0, 8);
  active = 0;
  showHits(q);
}

function showHits(q) {
  $("hits").hidden = !q;
  $("find").setAttribute("aria-expanded", String(Boolean(q)));
  $("hits").innerHTML = hits.map((g, i) =>
    `<li role="option" id="hit${i}" data-id="${g.id}" aria-selected="${i === active}">${esc(g.n)}<span>${compact(g.top)} at best</span></li>`).join("")
    || `<li>Not in this data set</li>`;
  if (hits.length) $("find").setAttribute("aria-activedescendant", `hit${active}`);
  else $("find").removeAttribute("aria-activedescendant");
}

function choose(id) {
  if (!state.picks.some(p => p.game.id === id)) toggle(id);
  $("find").value = "";
  search();
}

// ------------------------------- events -------------------------------

function bind() {
  $("find").addEventListener("input", search);
  $("find").addEventListener("keydown", event => {
    if (event.key === "Escape") { $("find").value = ""; search(); }
    if (!hits.length) return;
    if (event.key === "Enter") choose(hits[active].id);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      showHits(true);
    }
  });
  $("find").addEventListener("blur", () => { $("hits").hidden = true; $("find").setAttribute("aria-expanded", "false"); });
  $("find").addEventListener("focus", search);
  $("hits").addEventListener("pointerdown", event => {
    event.preventDefault();                       // keep focus in the field
    const li = event.target.closest("li[data-id]");
    if (li) choose(Number(li.dataset.id));
  });

  for (const key of Object.keys(FILTERS)) {
    $(key).addEventListener("change", () => {
      state[key] = key === "genre" ? $(key).value : Number($(key).value);
      if (state.from > state.to) state[key === "from" ? "to" : "from"] = state[key];
      $("from").value = state.from;
      $("to").value = state.to;
      applyFilters();
    });
  }
  $("reset").addEventListener("click", () => {
    Object.assign(state, FILTERS);
    for (const key of Object.keys(FILTERS)) $(key).value = FILTERS[key];
    applyFilters();
  });

  $("picks").addEventListener("click", event => {
    const b = event.target.closest("[data-id]");
    if (b) toggle(Number(b.dataset.id));
  });
  for (const id of ["comebacks", "rows"]) {
    $(id).addEventListener("click", event => {
      const b = event.target.closest("[data-id]");
      if (!b) return;
      choose(Number(b.dataset.id));
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      $("picks").scrollIntoView({behavior: still ? "auto" : "smooth", block: "start"});
    });
  }
  document.querySelector(".switch").addEventListener("click", event => {
    const b = event.target.closest("[data-scale]");
    if (!b) return;
    state.scale = b.dataset.scale;
    for (const x of document.querySelectorAll("[data-scale]")) x.setAttribute("aria-pressed", String(x === b));
    drawTimeline($("timeline"), state.picks, state.scale);
  });
  $("heads").addEventListener("click", event => {
    const key = event.target.closest("[data-sort]")?.dataset.sort;
    if (!key) return;
    state.down = key === state.sort ? !state.down : key !== "n";
    Object.assign(state, {sort: key, page: 0});
    renderTable();
    $("heads").querySelector(`[data-sort="${key}"]`).focus();
  });
  $("prev").addEventListener("click", () => { state.page--; renderTable(); });
  $("next").addEventListener("click", () => { state.page++; renderTable(); });

  let queued = 0;
  const redraw = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(renderCharts); };
  const boxes = new ResizeObserver(redraw);
  for (const id of ["cloud", "timeline", "sizes"]) boxes.observe($(id));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  const theme = new MutationObserver(redraw);
  theme.observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
}

function fillFilters() {
  const counts = new Map();
  for (const g of cohort(games, FILTERS)) for (const x of g.g || []) counts.set(x, (counts.get(x) || 0) + 1);
  $("genre").innerHTML += [...counts].filter(([, n]) => n >= 30).sort(([a], [b]) => a < b ? -1 : 1)
    .map(([x, n]) => `<option value="${esc(x)}">${esc(x)} (${n})</option>`).join("");
  const years = Array.from({length: FILTERS.to - FILTERS.from + 1}, (_, i) => `<option>${FILTERS.from + i}</option>`).join("");
  $("from").innerHTML = $("to").innerHTML = years;
  $("to").value = FILTERS.to;
}

const FIRST = [275850, 578080, 252490];        // No Man's Sky, PUBG, Rust

try {
  games = (await load()).map(g => ({...g, key: plain(g.n)}));
  byId = new Map(games.map(g => [g.id, g]));
  state.picks = FIRST.filter(id => byId.has(id)).map((id, slot) => ({game: byId.get(id), slot}));
  fillFilters();
  $("loading").hidden = true;
  $("page").hidden = false;
  bind();
  applyFilters();
} catch (error) {
  $("loading").textContent = `The player counts could not be loaded (${error.message}). Reload the page to try again.`;
  console.error(error);
}
