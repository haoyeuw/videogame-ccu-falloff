// Run: node --test "web/tests/*.test.js"
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {bands, cohort, comeback, compact, halfLife, percent, prepare, quantile, shareAfter, summary} from "../js/stats.js";

const game = (a, more = {}) => prepare({id: 1, n: "Test", s: 2020 * 12, a, ...more});

test("prepare finds the best month", () => {
  const g = game([10, 200, 50, null, 20]);
  assert.deepEqual([g.top, g.at, g.peakMonth, g.end], [200, 1, 2020 * 12 + 1, 2020 * 12 + 4]);
});

test("shareAfter counts from the best month and keeps holes empty", () => {
  const g = game([10, 200, 50, null, 20]);
  assert.equal(shareAfter(g, 0), 1);
  assert.equal(shareAfter(g, 1), .25);
  assert.equal(shareAfter(g, 2), null);      // missing month
  assert.equal(shareAfter(g, 9), null);      // after the data ends
});

test("halfLife is the first month at half or less", () => {
  assert.equal(halfLife(game([100, 80, 50, 60])), 2);
  assert.equal(halfLife(game([100, 80, 70])), null);
});

test("quantile interpolates", () => {
  assert.equal(quantile([1, 2, 3, 4], .5), 2.5);
  assert.equal(quantile([], .5), null);
});

test("cohort applies filters and leaves out cut histories", () => {
  const games = [game([500], {id: 1, g: ["RPG"]}), game([50], {id: 2}), game([500], {id: 3, cut: 1}), game([500], {id: 4})];
  const ids = f => cohort(games, f).map(g => g.id);
  assert.deepEqual(ids({}), [1, 4]);
  assert.deepEqual(ids({genre: "RPG"}), [1]);
  assert.deepEqual(ids({size: 10}), [1, 2, 4]);
  assert.deepEqual(ids({from: 2021}), []);
});

test("bands uses only the games seen in each month", () => {
  const b = bands([game([100, 40]), game([100, 60, 20])], 2);
  assert.deepEqual(b.map(x => x.n), [2, 2, 1]);
  assert.equal(b[1].q[1], .5);
});

test("comeback needs a new high after the dip, not a one-month spike", () => {
  const back = comeback(game([90, 90, 90, 30, 30, 30, 120, 120, 120]));
  assert.equal(back.times, 3);
  assert.deepEqual([back.highValue, back.lowValue, back.backValue], [90, 30, 120]);
  assert.equal(comeback(game([90, 90, 90, 30, 30, 30, 60, 60, 60])), null);
  assert.equal(comeback(game([90, 90, 90, 10, 10, 200, 10, 10, 10])), null);
});

test("number formats", () => {
  assert.deepEqual([950, 1000, 1234, 67401, 1580000].map(compact), ["950", "1k", "1.2k", "67k", "1.6M"]);
  assert.deepEqual([.004, 0, .456, null].map(percent), ["<1%", "0%", "46%", "n/a"]);
});

// The page states these findings in fixed text. If new data breaks one, reword the page.
const all = JSON.parse(readFileSync(new URL("../data/games.json", import.meta.url))).map(prepare);

test("finding: the typical game loses more than half its players within a month", () => {
  assert.ok(summary(cohort(all)).after1 < .5);
});

test("finding: big games do not hold on better", () => {
  const left = [[100, 1e3], [1e3, 1e4], [1e4, 1e9]]
    .map(([lo, hi]) => summary(cohort(all, {size: lo}).filter(g => g.top < hi)).after12);
  assert.ok(Math.max(...left) - Math.min(...left) < .05, `share left after a year by size: ${left}`);
});
