const test = require("node:test");
const assert = require("node:assert");
const R = require("../rhythm.js");

test("patterns are 16 steps with arp of 16", () => {
  for (const [id, p] of Object.entries(R.PATTERNS)) {
    for (const k of ["kick", "snare", "hat", "note"]) assert.equal(p[k].length, 16, `${id}.${k}`);
    assert.equal(p.arp.length, 16, id);
    assert.ok(p.bpm >= 100 && p.bpm <= 200, id);
  }
});

test("position follows the tempo", () => {
  assert.equal(R.stepMs(150), 100); // 150BPM の16分音符は100ms
  assert.deepEqual(R.position(0, 150), { bar: 0, step: 0, phase: 0, index: 0 });
  const p = R.position(1650, 150);
  assert.equal(p.bar, 1); assert.equal(p.step, 0); assert.ok(Math.abs(p.phase - 0.5) < 1e-9);
});

test("kick hits make the low bins jump, then decay", () => {
  const p = R.PATTERNS.pop, out = new Float32Array(32), ms = R.stepMs(p.bpm);
  R.levels(0, p, out);                 // 1拍目のキック直後
  const hit = out[0];
  R.levels(ms * 3.9, p, out);          // 次のキックの直前
  assert.ok(hit > 0.95, "kick at the start of the beat");
  assert.ok(out[0] < 0.01, "decayed before the next kick");
});

test("snare shows in the middle, hats in the highs", () => {
  const p = R.PATTERNS.pop, out = new Float32Array(32), ms = R.stepMs(p.bpm);
  R.levels(ms * 4, p, out);  // 2拍目：キック＋スネア
  assert.ok(out[13] > 0.6, "snare band");
  R.levels(ms * 2, p, out);  // ハイハットだけのステップ
  assert.ok(out[31] > 0.5 && out[0] < 0.1, "hat band high, kick low");
  for (const v of out) assert.ok(v >= 0 && v <= 1);
});

test("hasNote reads the note row", () => {
  assert.equal(R.hasNote(R.PATTERNS.pop, 0), true);
  assert.equal(R.hasNote(R.PATTERNS.pop, 1), false);
});
