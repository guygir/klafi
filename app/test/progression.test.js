import assert from "node:assert/strict";
import test from "node:test";
import { climbCost, levelThresholds, rankAt } from "../server/progression.js";

const LADDER = [0, 5, 15, 26, 38, 50, 61, 72, 83, 94, 105, 116, 127, 138, 150];

test("the ladder: ראש הממשלה at 150 different cards, and every climb after the first costs 10 to 12", () => {
  assert.deepEqual(levelThresholds(171, 15), LADDER);
  assert.deepEqual(levelThresholds(171, 14), LADDER.slice(0, 14));
  assert.deepEqual(levelThresholds(171, 2), [0, 5]);
  for (let level = 2; level < 20; level += 1) assert.ok(climbCost(level) >= 10 && climbCost(level) <= 12, `level ${level}`);
  assert.equal(levelThresholds(171, 16)[15], 162, "levels past the table cost its last step");
  assert.equal(rankAt(4), 1, "one pack is not a level");
  assert.equal(rankAt(5), 2);
  assert.equal(rankAt(138), 14, "סגן רוה״מ at 138");
  assert.equal(rankAt(149), 14);
  assert.equal(rankAt(150), 15);
  assert.equal(rankAt(217), 15);
  assert.equal(levelThresholds(171, 15, { 15: 160 })[14], 160, "a hand-set total still replaces the table");
});
