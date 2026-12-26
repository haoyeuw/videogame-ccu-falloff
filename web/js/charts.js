// The three big charts. Each one draws into a box: marks too many for SVG go on
// a canvas, everything else is an SVG on top.
import {bands, compact, monthLabel, percent, quantile, shareAfter, span} from "./stats.js";

export const MONTHS = 36;       // months after the peak shown in the cloud
export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const tip = document.getElementById("tip"), probe = document.getElementById("probe");

// Canvas can't read CSS variables, so resolve one to the colour it has inside `box`.
function colour(box, name) {
  box.append(probe);
  probe.style.color = `var(${name})`;
  return getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number);
}

export function showTip(event, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const {width, height} = tip.getBoundingClientRect();
  const x = event.clientX + 16 + width > innerWidth ? event.clientX - width - 16 : event.clientX + 16;
  tip.style.left = Math.max(8, x) + "px";
  tip.style.top = Math.max(8, event.clientY - height - 12) + "px";
}
export const hideTip = () => { tip.hidden = true; };

// Moves labels apart so none overlap, staying inside [top, bottom].
export function spread(labels, gap, top, bottom) {
  labels.sort((a, b) => a.y - b.y);
  labels.forEach((l, i) => { l.y = Math.max(l.y, i ? labels[i - 1].y + gap : top); });
  for (let i = labels.length - 1, limit = bottom; i >= 0; i--, limit = labels[i + 1].y - gap) {
    labels[i].y = Math.min(labels[i].y, limit);
  }
  return labels;
}

// "M" after every hole, so a missing month breaks the line.
function path(points) {
  let pen = false, d = "";
  for (const p of points) {
    if (!p) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    pen = true;
  }
  return d;
}

function canvas(box, w, h) {
  const el = box.querySelector("canvas") || box.appendChild(document.createElement("canvas"));
  const dpr = Math.min(devicePixelRatio || 1, 2);
  el.width = Math.round(w * dpr);
  el.height = Math.round(h * dpr);
  return {ctx: el.getContext("2d"), dpr};
}

function overlay(box, label) {
  let svg = box.querySelector("svg");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("role", "img");
    svg.innerHTML = "<g></g><g></g>";       // the chart, then what follows the pointer
    box.append(svg);
  }
  svg.setAttribute("aria-label", label);
  return svg;
}

const line = (d, slot, width = 2.5) =>
  `<path d="${d}" fill="none" stroke="var(--bg)" stroke-width="${width + 3}" stroke-linejoin="round" opacity=".7"/>` +
  `<path d="${d}" fill="none" stroke="var(--p${slot})" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;

function nameLabels(labels, x, top, bottom) {
  return spread(labels, 17, top, bottom).map(l =>
    `<circle cx="${x + 5}" cy="${l.y}" r="4" fill="${l.fill}"/>` +
    `<text class="name halo" x="${x + 14}" y="${l.y + 4}">${esc(l.text)}</text>`).join("");
}

const clip = (s, n) => s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;

// ------------------------------- the cloud -------------------------------

export function drawCloud(box, games, picks, onPick) {
  const w = box.clientWidth, h = box.clientHeight, narrow = w < 620;
  const m = {l: 44, r: narrow ? 12 : 180, t: 12, b: 44};
  const x = k => m.l + (w - m.l - m.r) * k / MONTHS, y = s => m.t + (h - m.t - m.b) * (1 - s);

  // Count curves per pixel, then map counts to opacity: thousands of lines stay
  // readable, and it is fast enough to redraw on every filter change.
  const {ctx, dpr} = canvas(box, w, h);
  const x0 = Math.round(x(0) * dpr), x1 = Math.round(x(MONTHS) * dpr);
  const y0 = Math.round(y(1) * dpr), y1 = Math.round(y(0) * dpr);
  const cw = x1 - x0, ch = y1 - y0 + 1, count = new Float32Array(cw * ch);
  for (const g of games) {
    for (let k = 0; k < MONTHS; k++) {
      const a = shareAfter(g, k), b = shareAfter(g, k + 1);
      if (a === null || b === null) continue;
      const from = Math.round(cw * k / MONTHS), to = Math.round(cw * (k + 1) / MONTHS);
      let last = (1 - a) * (ch - 1);
      for (let px = from; px < to; px++) {
        const now = (1 - (a + (b - a) * (px + 1 - from) / (to - from))) * (ch - 1);
        // Share one unit of ink over the rows a steep line crosses in this column.
        const lo = Math.floor(Math.min(last, now)), hi = Math.ceil(Math.max(last, now)) || 1;
        const ink = 1 / (hi - lo + 1);
        for (let r = lo; r <= hi && r < ch; r++) count[r * cw + px] += ink;
        last = now;
      }
    }
  }
  const image = ctx.createImageData(cw, ch), cold = colour(box, "--mist"), hot = colour(box, "--glow");
  // Full strength is reserved for the busiest 2% of pixels, so the crowded bottom keeps its shape.
  const inked = count.filter(c => c > 0).sort(), full = inked[Math.floor(inked.length * .98)] || 1;
  for (let i = 0; i < count.length; i++) {
    if (!count[i]) continue;
    const heat = Math.min(1, count[i] / full) ** .7;      // more curves: lighter and more solid
    image.data.set([...cold.map((c, j) => c + (hot[j] - c) * heat ** 1.5), 245 * heat], i * 4);
  }
  ctx.putImageData(image, x0, y0);

  const mid = bands(games, MONTHS).map(b => ({...b, ok: b.n >= 5}));
  const band = i => path(mid.map(b => b.ok ? [x(b.k), y(b.q[i])] : null));
  const last = mid.findLast(b => b.ok);
  const labels = [], early = [];
  if (last) labels.push({y: y(last.q[1]), text: "Typical game", fill: "var(--ink)"});
  const drawn = picks.map(({game, slot}) => {
    const pts = Array.from({length: MONTHS + 1}, (_, k) => {
      const s = shareAfter(game, k);
      return s === null ? null : [x(k), y(s)];
    });
    const end = pts.findLast(p => p), text = clip(game.n, 19);
    if (end[0] > x(MONTHS - 3)) labels.push({y: end[1], text, fill: `var(--p${slot})`});
    // A curve that stops early (a recent peak) is named where it stops.
    else early.push(`<circle cx="${end[0]}" cy="${end[1]}" r="4" fill="var(--p${slot})"/>` +
      `<text class="name halo" x="${end[0] + 9}" y="${end[1] + 4}">${esc(text)}</text>`);
    return line(path(pts), slot);
  });
  const svg = overlay(box, `Share of best-month players left over ${MONTHS} months, for ${games.length} games`);
  svg.children[0].innerHTML =
    [0, .25, .5, .75, 1].map(s => `<line class="grid" x1="${m.l}" x2="${x(MONTHS)}" y1="${y(s)}" y2="${y(s)}"/>` +
      `<text x="${m.l - 8}" y="${y(s) + 4}" text-anchor="end">${s * 100}%</text>`).join("") +
    [0, 6, 12, 18, 24, 30, 36].map(k => `<text x="${x(k)}" y="${h - 24}" text-anchor="middle">${k === 0 ? "Best" : k}</text>`).join("") +
    `<text x="${x(MONTHS / 2)}" y="${h - 5}" text-anchor="middle">Months after the best one</text>` +
    (last ? `<path d="${band(2)}" fill="none" stroke="var(--ink)" stroke-width="1"/>` +
      `<path d="${band(1)}" fill="none" stroke="var(--bg)" stroke-width="8" stroke-linejoin="round" opacity=".75"/>` +
      `<path d="${band(1)}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round"/>` : "") +
    drawn.join("") + early.join("") +
    (mid[9].ok ? `<text class="name halo" x="${x(9)}" y="${y(mid[9].q[2]) - 10}">The top tenth of games</text>` : "") +
    (!narrow ? nameLabels(labels, x(MONTHS), y(1), y(0))
      : last ? `<text class="name halo" x="${x(last.k) - 4}" y="${y(last.q[1]) + 20}" text-anchor="end">Typical game</text>` : "");

  // Pointer: the game whose curve is nearest at the month under the cursor.
  const all = [...games, ...picks.map(p => p.game).filter(p => !games.includes(p))];
  const nearest = event => {
    const at = box.getBoundingClientRect();
    const px = event.clientX - at.left, py = event.clientY - at.top;
    const k = Math.round((px - m.l) / (x(MONTHS) - m.l) * MONTHS);
    if (k < 0 || k > MONTHS || py < y(1) - 10 || py > y(0) + 10) return null;
    let best = null, gap = 14;
    for (const game of all) {
      const s = shareAfter(game, k);
      if (s === null) continue;
      const d = Math.abs(y(s) - py);
      if (d < gap) { gap = d; best = game; }
    }
    return best && {game: best, k};
  };
  const live = svg.children[1];
  const clear = () => { live.innerHTML = ""; hideTip(); box.classList.remove("pickable"); };
  box.onpointermove = event => {
    const hit = nearest(event);
    if (!hit) return clear();
    const {game, k} = hit, s = shareAfter(game, k);
    const pts = Array.from({length: MONTHS + 1}, (_, i) => {
      const v = shareAfter(game, i);
      return v === null ? null : [x(i), y(v)];
    });
    live.innerHTML = `<path d="${path(pts)}" fill="none" stroke="var(--ink)" stroke-width="1.8"/>` +
      `<circle cx="${x(k)}" cy="${y(s)}" r="5" fill="var(--ink)" stroke="var(--bg)" stroke-width="2"/>`;
    box.classList.add("pickable");
    showTip(event, `<b>${esc(game.n)}</b>${k ? `${percent(s)} left after ${k} month${k > 1 ? "s" : ""}` : "Best month"} · ` +
      `${compact(game.a[game.at + k])} players, ${monthLabel(game.peakMonth + k)}`);
  };
  box.onpointerleave = clear;
  box.onclick = event => { const hit = nearest(event); if (hit) onPick(hit.game.id); };
}

// ------------------------------- calendar -------------------------------

function niceTicks(max, n = 4) {
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(f => f * p >= raw) * p;
  return Array.from({length: Math.ceil(max / step) + 1}, (_, i) => i * step);
}

export function drawTimeline(box, picks, scale) {
  const w = box.clientWidth, h = box.clientHeight, narrow = w < 620;
  const svg = overlay(box, `Monthly average players of ${picks.map(p => p.game.n).join(", ") || "no games"}`);
  svg.children[1].innerHTML = "";
  box.onpointermove = box.onpointerleave = null;
  if (!picks.length) {
    svg.children[0].innerHTML = `<text x="0" y="24">Add a game to see its history here.</text>`;
    return;
  }
  const m = {l: 48, r: narrow ? 12 : 180, t: 12, b: 28};
  const [t0, t1] = span(picks.map(p => p.game));
  const value = (g, t) => {
    const v = g.a[t - g.s];
    return v === undefined || v === null ? null : scale === "share" ? v / g.top : v;
  };
  const ticks = scale === "share" ? [0, .25, .5, .75, 1] : niceTicks(Math.max(...picks.map(p => p.game.top)));
  const x = t => m.l + (w - m.l - m.r) * (t - t0) / Math.max(t1 - t0, 1);
  const y = v => m.t + (h - m.t - m.b) * (1 - v / ticks.at(-1));
  const labels = [];
  const lines = picks.map(({game, slot}) => {
    const pts = game.a.map((_, i) => { const v = value(game, game.s + i); return v === null ? null : [x(game.s + i), y(v)]; });
    const [ex, ey] = pts.findLast(p => p);
    labels.push({y: ey, text: clip(game.n, 19), fill: `var(--p${slot})`});
    // A faint lead to the name when the data ends before the axis does.
    return line(path(pts), slot, 2) + (narrow || x(t1) - ex < 8 ? ""
      : `<path d="M${ex + 4} ${ey}H${x(t1)}" stroke="var(--p${slot})" stroke-dasharray="1 5" stroke-linecap="round" stroke-width="2"/>`);
  });
  const years = [];
  const every = Math.ceil((t1 - t0) / 12 / ((w - m.l - m.r) / 56));
  for (let yr = Math.ceil(t0 / 12); yr * 12 <= t1; yr++) if (yr % every === 0) years.push(yr);
  svg.children[0].innerHTML =
    ticks.map(v => `<line class="grid" x1="${m.l}" x2="${x(t1)}" y1="${y(v)}" y2="${y(v)}"/>` +
      `<text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${scale === "share" ? v * 100 + "%" : compact(v)}</text>`).join("") +
    years.map(yr => `<text x="${x(yr * 12)}" y="${h - 6}" text-anchor="middle">${yr}</text>`).join("") +
    lines.join("") + (narrow ? "" : nameLabels(labels, x(t1), y(ticks.at(-1)), y(0)));

  box.onpointermove = event => {
    const px = event.clientX - box.getBoundingClientRect().left;
    const t = Math.round(t0 + (px - m.l) / (x(t1) - m.l) * (t1 - t0));
    const seen = t < t0 || t > t1 ? [] : picks.filter(p => value(p.game, t) !== null);
    if (!seen.length) { svg.children[1].innerHTML = ""; return hideTip(); }
    svg.children[1].innerHTML = `<line x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${h - m.b}" stroke="var(--ink)"/>` +
      seen.map(p => `<circle cx="${x(t)}" cy="${y(value(p.game, t))}" r="5" fill="var(--p${p.slot})" stroke="var(--bg)" stroke-width="2"/>`).join("");
    showTip(event, `<b>${monthLabel(t)}</b>` + seen.map(p => {
      const v = p.game.a[t - p.game.s];
      return `<div>${esc(p.game.n)}: ${compact(v)} (${percent(v / p.game.top)})</div>`;
    }).join(""));
  };
  box.onpointerleave = () => { svg.children[1].innerHTML = ""; hideTip(); };
}

// ----------------------------- size vs. staying -----------------------------

export function drawSizes(box, games, picks, onPick) {
  const w = box.clientWidth, h = box.clientHeight, m = {l: 44, r: 16, t: 12, b: 44};
  const dots = [...new Set([...games, ...picks.map(p => p.game)])]
    .map(game => ({game, s: shareAfter(game, 12)})).filter(d => d.s !== null && d.game.top >= 1);
  const lo = Math.log10(Math.min(100, ...dots.map(d => d.game.top))), hi = Math.log10(2e6);
  const x = v => m.l + (w - m.l - m.r) * (Math.log10(v) - lo) / (hi - lo);
  const y = s => m.t + (h - m.t - m.b) * (1 - s);
  const {ctx, dpr} = canvas(box, w, h);
  ctx.scale(dpr, dpr);
  ctx.fillStyle = `rgba(${colour(box, "--mist")},.4)`;
  for (const d of dots) {
    d.x = x(d.game.top); d.y = y(d.s);
    ctx.beginPath(); ctx.arc(d.x, d.y, 3, 0, 7); ctx.fill();
  }
  // Median of the games in each half power of ten.
  const steps = [];
  for (let e = Math.floor(lo * 2) / 2; e < hi; e += .5) {
    const v = dots.filter(d => games.includes(d.game) && d.game.top >= 10 ** e && d.game.top < 10 ** (e + .5))
      .map(d => d.s).sort((a, b) => a - b);
    if (v.length >= 8) steps.push([x(10 ** (e + .25)), y(quantile(v, .5))]);
  }
  const svg = overlay(box, `Best month against share of players left a year later, for ${dots.length} games`);
  const marked = dots.filter(d => picks.some(p => p.game === d.game));
  svg.children[0].innerHTML =
    [0, .25, .5, .75, 1].map(s => `<line class="grid" x1="${m.l}" x2="${w - m.r}" y1="${y(s)}" y2="${y(s)}"/>` +
      `<text x="${m.l - 8}" y="${y(s) + 4}" text-anchor="end">${s * 100}%</text>`).join("") +
    [1, 10, 100, 1e3, 1e4, 1e5, 1e6].filter(v => Math.log10(v) >= lo - .01).map(v =>
      `<text x="${x(v)}" y="${h - 24}" text-anchor="middle">${compact(v)}</text>`).join("") +
    `<text x="${(m.l + w - m.r) / 2}" y="${h - 5}" text-anchor="middle">Average players in the best month</text>` +
    (steps.length > 1 ? `<path d="${path(steps)}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round"/>` +
      `<text class="name halo" x="${steps[0][0]}" y="${steps[0][1] - 12}">Typical share left after a year</text>` : "") +
    marked.map(d => {
      const {slot} = picks.find(p => p.game === d.game), left = d.x > w - 190;
      return `<circle cx="${d.x}" cy="${d.y}" r="7" fill="var(--p${slot})" stroke="var(--bg)" stroke-width="2"/>` +
        `<text class="name halo" x="${d.x + (left ? -12 : 12)}" y="${d.y + 4}" text-anchor="${left ? "end" : "start"}">${esc(clip(d.game.n, 24))}</text>`;
    }).join("");
  const nearest = event => {
    const at = box.getBoundingClientRect(), px = event.clientX - at.left, py = event.clientY - at.top;
    let best = null, gap = 18;
    for (const d of dots) { const far = Math.hypot(d.x - px, d.y - py); if (far < gap) { gap = far; best = d; } }
    return best;
  };
  const clear = () => { svg.children[1].innerHTML = ""; hideTip(); box.classList.remove("pickable"); };
  box.onpointermove = event => {
    const d = nearest(event);
    if (!d) return clear();
    box.classList.add("pickable");
    svg.children[1].innerHTML = `<circle cx="${d.x}" cy="${d.y}" r="7" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
    showTip(event, `<b>${esc(d.game.n)}</b>${compact(d.game.top)} players in ${monthLabel(d.game.peakMonth)}, ${percent(d.s)} left a year later`);
  };
  box.onpointerleave = clear;
  box.onclick = event => { const d = nearest(event); if (d) onPick(d.game.id); };
}

// ------------------------------- small lines -------------------------------

export function spark(game, height, mark = null) {
  const n = Math.max(game.a.length - 1, 1), W = 300;
  const at = i => [W * i / n, 4 + (height - 8) * (1 - game.a[i] / game.top)];
  const dot = mark === null || game.a[mark] === null ? ""
    : `<line x1="${at(mark)[0]}" x2="${at(mark)[0]}" y1="${at(mark)[1]}" y2="${at(mark)[1]}" stroke="var(--strong)" stroke-width="9" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
  return `<svg viewBox="0 0 ${W} ${height}" preserveAspectRatio="none" aria-hidden="true">` +
    `<path class="spark" d="${path(game.a.map((v, i) => v === null ? null : at(i)))}"/>${dot}</svg>`;
}
