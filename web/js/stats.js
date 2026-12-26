// Pure functions over game records; no DOM here, so they can be tested with `node --test`.

export const monthLabel = t =>
  ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][t % 12] + " " + Math.floor(t / 12);

// Adds what every chart needs: the best month and each month as a share of it.
export function prepare(game) {
  let top = -1, at = 0;
  game.a.forEach((v, i) => { if (v !== null && v > top) { top = v; at = i; } });
  return {...game, top, at, peakMonth: game.s + at, end: game.s + game.a.length - 1};
}

// Share of the best month still playing k months after it; null if not observed.
export function shareAfter(game, k) {
  const v = game.a[game.at + k];
  return v === undefined || v === null || game.top <= 0 ? null : v / game.top;
}

// Months until the average first drops to half of the best month; null if never seen.
export function halfLife(game) {
  for (let k = 1; game.at + k < game.a.length; k++) {
    const s = shareAfter(game, k);
    if (s !== null && s <= .5) return k;
  }
  return null;
}

export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const p = (sorted.length - 1) * q, i = Math.floor(p);
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * (p - i) : sorted[i];
}

// The games the filters keep. Games whose early months are missing stay out:
// their real best month may be one we can't see.
export function cohort(games, {size = 100, genre = "", from = 0, to = 9999} = {}) {
  return games.filter(g => {
    const year = Math.floor(g.peakMonth / 12);
    return !g.cut && g.top >= size && year >= from && year <= to && (!genre || (g.g || []).includes(genre));
  });
}

// Quantiles of the share left, for each month after the best one.
export function bands(games, months, qs = [.1, .5, .9]) {
  return Array.from({length: months + 1}, (_, k) => {
    const v = games.map(g => shareAfter(g, k)).filter(s => s !== null).sort((a, b) => a - b);
    return {k, n: v.length, q: qs.map(q => quantile(v, q))};
  });
}

export function summary(games) {
  const at = k => games.map(g => shareAfter(g, k)).filter(s => s !== null).sort((a, b) => a - b);
  const one = at(1), year = at(12);
  return {
    n: games.length,
    after1: quantile(one, .5),
    after12: quantile(year, .5),
    observed12: year.length,
    kept12: year.length ? year.filter(s => s >= .5).length / year.length : null,
  };
}

// Three-month average, so a giveaway weekend doesn't count as a comeback.
export function smooth3(a) {
  return a.map((v, i) => i > 0 && i < a.length - 1 && [a[i - 1], v, a[i + 1]].every(x => x !== null)
    ? (a[i - 1] + v + a[i + 1]) / 3 : null);
}

// The deepest dip a game climbed all the way out of: the low, and the highs on
// either side. `times` = the earlier high divided by the low. Null unless the later high beats
// the earlier one.
export function comeback(game) {
  const s = smooth3(game.a), later = new Array(s.length).fill(-1);
  for (let i = s.length - 1, best = -1; i >= 0; i--) {
    if (s[i] !== null && (best < 0 || s[i] >= s[best])) best = i;
    later[i] = best;
  }
  let high = -1, found = null;
  s.forEach((v, i) => {
    if (v === null) return;
    if (high < 0 || v > s[high]) high = i;
    const back = later[i], times = s[high] / Math.max(v, 1);
    if (s[back] >= s[high] && back > i && times > (found ? found.times : 1)) {
      found = {times, high, low: i, back, highValue: s[high], lowValue: v, backValue: s[back]};
    }
  });
  return found;
}

// Months on screen for a set of games, as [first, last].
export const span = games => [Math.min(...games.map(g => g.s)), Math.max(...games.map(g => g.end))];

export function compact(n) {
  if (n === null || n === undefined) return "n/a";
  const one = x => x.toFixed(1).replace(".0", "");
  if (n >= 999500) return one(n / 1e6) + "M";
  if (n >= 9950) return Math.round(n / 1e3) + "k";
  if (n >= 999.5) return one(n / 1e3) + "k";
  return String(Math.round(n));
}

export const percent = s => s === null || s === undefined ? "n/a"
  : s > 0 && s < .01 ? "<1%" : Math.round(s * 100) + "%";
