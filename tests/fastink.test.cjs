const test = require('node:test');
const assert = require('node:assert/strict');
const FastInk = require('../web/fastink.js');

/** A pen moving through `path(t)`, sampled every `dt` ms. */
function run(path, ms, dt = 8) {
  const tip = FastInk.tracker();
  let t = 0;
  for (; t <= ms; t += dt) tip.add(...path(t), t);
  t -= dt;
  return {tip, t, at: path(t)};
}

test('a steady line is predicted ahead along the line', () => {
  const {tip, t, at} = run(u => [u * .5, 100], 100);
  const p = tip.predict(t);
  assert.ok(Math.abs(p[0] - (at[0] + .5 * FastInk.HORIZON)) < 1e-6 && Math.abs(p[1] - 100) < 1e-6, String(p));
});

test('the predicted piece is capped', () => {
  const {tip, t, at} = run(u => [u * 5, 0], 100);
  assert.ok(Math.abs(tip.predict(t)[0] - at[0] - FastInk.MAX_AHEAD) < 1e-6);
});

test('nothing is predicted for a slow pen, a stopped pen, a sharp turn or a single touch', () => {
  assert.equal(run(u => [u * .05, 0], 100).tip.predict(96), null);
  const moving = run(u => [u * .5, 0], 100);
  assert.equal(moving.tip.predict(moving.t + FastInk.STALE + 1), null);
  const corner = run(u => u <= 80 ? [u * .5, 0] : [40, (u - 80) * .5], 96);
  assert.equal(corner.tip.predict(corner.t), null);
  const one = FastInk.tracker();
  one.add(1, 1, 0);
  assert.equal(one.predict(0), null);
});

test('out of order and repeated time stamps do not disturb the guess', () => {
  const {tip, t, at} = run(u => [u * .5, 0], 100);
  tip.add(0, 500, t - 50);
  tip.add(at[0], at[1], t);
  assert.ok(Math.abs(tip.predict(t)[1]) < 1e-6);
});

/* How far the drawn tip is from where the pen will be one frame later, on the recorded strokes of the sequence tests
 * (a synthetic hand with timing). A model of the pen, not a measurement on a device. */
test('the predicted tip is closer to where the pen is going than the last sample', () => {
  const {strokes} = require('./fixtures/seq_strokes.json');
  let plain = 0, guessed = 0, n = 0;
  for (const s of strokes) {
    const at = t => {
      let i = 1;
      while (i < s.length - 1 && s[i][2] < t) i++;
      const u = Math.max(0, Math.min(1, (t - s[i - 1][2]) / (s[i][2] - s[i - 1][2] || 1)));
      return [s[i - 1][0] + u * (s[i][0] - s[i - 1][0]), s[i - 1][1] + u * (s[i][1] - s[i - 1][1])];
    };
    const tip = FastInk.tracker();
    for (const [x, y, t] of s) {
      tip.add(x, y, t);
      if (t + FastInk.HORIZON > s[s.length - 1][2]) break;
      const next = at(t + FastInk.HORIZON), p = tip.predict(t) || [x, y];
      plain += Math.hypot(next[0] - x, next[1] - y);
      guessed += Math.hypot(next[0] - p[0], next[1] - p[1]);
      n++;
    }
  }
  console.log(`tip ${(plain / n).toFixed(1)} px behind without prediction, ${(guessed / n).toFixed(1)} px off with it (${n} samples, ${strokes.length} strokes)`);
  assert.ok(n > 100);
  assert.ok(guessed < .8 * plain);
});
