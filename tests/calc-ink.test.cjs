'use strict';
// Handwritten calculus: the signs the stroke model cannot read (calc-ink.js) and the answers to what is read (calculator.js).
const test = require('node:test');
const assert = require('node:assert');
const CalcInk = require('../web/calc-ink.js');
const Calculator = require('../web/calculator.js');
const EditCore = require('../web/edit-core.js');

const line = (...pts) => {                                      // a stroke through the given corners, sampled every couple of pixels
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i], pts[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  out.push(pts[pts.length - 1]);
  return out;
};
const bezier = (a, b, c, d) => Array.from({length: 24}, (_, i) => { const t = i / 23, u = 1 - t; return [0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]); });
const integral = (x, y, h) => [...bezier([x + .45 * h, y + .08 * h], [x + .4 * h, y - .04 * h], [x + .24 * h, y], [x + .24 * h, y + .28 * h]),
  ...line([x + .24 * h, y + .28 * h], [x + .2 * h, y + .72 * h]), ...bezier([x + .2 * h, y + .72 * h], [x + .19 * h, y + h], [x + .06 * h, y + 1.05 * h], [x, y + .92 * h])];
const cross = (x, y, s) => [line([x, y], [x + s, y + s]), line([x + s, y], [x, y + s])];
const dee = (x, y, s) => [line([x + .6 * s, y + .5 * s], [x + .2 * s, y + .5 * s], [x, y + .75 * s], [x + .2 * s, y + s], [x + .6 * s, y + .8 * s]), line([x + .6 * s, y - .4 * s], [x + .6 * s, y + s])];
const arrow = (x, y, w) => line([x, y], [x + w, y], [x + w - 10, y - 9], [x + w, y], [x + w - 10, y + 9]);
const reader = table => async strokes => { const key = strokes.map(s => table.strokes.indexOf(s)).join(); assert.ok(key in table.reads, 'unexpected group ' + key); return table.reads[key].split(' '); };

test('the integral sign is told from other tall strokes', () => {
  const sign = integral(20, 20, 130);
  assert.deepStrictEqual(CalcInk.integrals([sign, ...cross(100, 70, 34), ...dee(160, 70, 34)]), [0]);
  const bar = line([40, 20], [40, 150]), paren = bezier([60, 20], [25, 50], [25, 120], [60, 150]), slash = line([80, 20], [30, 150]);
  for (const s of [bar, paren, slash]) assert.deepStrictEqual(CalcInk.integrals([s, ...cross(100, 70, 34)]), []);
});

test('∫ with bounds: the sign, the bounds and the integrand are told apart and put together', async () => {
  const strokes = [integral(20, 20, 130), line([42, 150], [52, 140], [52, 172]), line([92, 0], [102, -8], [102, 26]), ...cross(110, 70, 34), ...dee(170, 70, 34), ...cross(220, 70, 34)];
  const plan = CalcInk.plan(strokes);
  assert.strictEqual(plan.kind, 'int');
  assert.deepStrictEqual([plan.sign, plan.lower, plan.upper, plan.body], [0, [1], [2], [3, 4, 5, 6, 7, 8]]);
  const reads = {'1': '0', '2': '1', '3,4,5,6,7,8': 'x d x'};
  assert.deepStrictEqual(await CalcInk.read(strokes, plan, reader({strokes, reads})), '\\int _ { 0 } ^ { 1 } x d x'.split(' '));
  // without "dx" it is not yet an integral: the line is read the ordinary way
  assert.strictEqual(await CalcInk.read(strokes, plan, reader({strokes, reads: {...reads, '3,4,5,6,7,8': 'x + 1'}})), null);
  // a round letter in a bound is a zero, and the x of dx is often taken for ×
  assert.deepStrictEqual(await CalcInk.read(strokes, plan, reader({strokes, reads: {'1': 'O', '2': '1', '3,4,5,6,7,8': 'x d \\times'}})), '\\int _ { 0 } ^ { 1 } x d x'.split(' '));
});

test('lim with "x → 0" under it: the arrow is found and the parts put together', async () => {
  const strokes = [line([20, 20], [20, 60]), line([34, 38], [34, 60]), line([46, 60], [46, 38], [56, 42], [58, 60], [60, 42], [70, 40], [70, 60]),   // l i m
    ...cross(10, 80, 18), arrow(36, 89, 34), line([80, 80], [74, 88], [80, 98], [88, 90], [80, 80]),                                                 // x → 0
    ...cross(120, 30, 34)];                                                                                                                          // the body
  const plan = CalcInk.plan(strokes);
  assert.strictEqual(plan.kind, 'lim');
  assert.deepStrictEqual([plan.word, plan.variable, plan.arrow, plan.point, plan.body], [[0, 1, 2], [3, 4], [5], [6], [7, 8]]);
  const reads = {'0,1,2': 'l i m', '3,4': 'x', '6': '0', '7,8': 'x'};
  assert.deepStrictEqual(await CalcInk.read(strokes, plan, reader({strokes, reads})), '\\lim _ { x \\to 0 } x'.split(' '));
  assert.strictEqual(await CalcInk.read(strokes, plan, reader({strokes, reads: {...reads, '6': '1 = 2'}})), null);   // not something a limit is taken at
});

test('calculus readings are answered, and survive the one spelling every reading is kept in', () => {
  const answer = (latex, settings = {fmt: 'frac'}) => { const r = Calculator.computeLatex(EditCore.normalise(latex.split(' ')).toks, settings, false); return r && r.text; };
  assert.strictEqual(answer('\\int _ { 0 } ^ { 1 } { x } ^ { 2 } d x'), '=1/3');
  assert.strictEqual(answer('\\int _ { 1 } ^ { 0 } { x } ^ { 2 } d x'), '=-1/3');
  assert.strictEqual(answer('\\int _ { 1 } ^ { 2 } \\frac { 1 } { x } d x'), '=ln(2)');
  assert.strictEqual(answer('\\int 2 t d t'), '=t^2+C');
  assert.strictEqual(answer('\\int d x'), '=x+C');
  assert.strictEqual(answer('\\lim _ { x \\to 0 } \\frac { \\sin x } { x }'), '=1');
  assert.strictEqual(answer('\\lim _ { n \\to + \\infty } { \\left ( 1 + \\frac { 1 } { n } \\right ) } ^ { n }'), '=e');
  assert.strictEqual(answer('\\frac { d } { d x } { x } ^ { 3 }'), '=3·x^2');
  assert.strictEqual(answer('\\frac { d } { d t } { e } ^ { 2 t }'), '=2·e^(2·t)');
  // improper integrals and infinite limits, in both directions
  assert.strictEqual(answer('\\int _ { 0 } ^ { \\infty } { e } ^ { - x } d x'), '=1');
  assert.strictEqual(answer('\\int _ { \\infty } ^ { 0 } { e } ^ { - x } d x'), '=-1');
  assert.strictEqual(answer('\\lim _ { x \\to 0 } \\frac { 1 } { { x } ^ { 2 } }'), '=∞');
  assert.strictEqual(answer('\\lim _ { x \\to - \\infty } x'), '=-∞');
  // refused, never guessed
  assert.strictEqual(answer('\\int _ { - 1 } ^ { 1 } \\frac { 1 } { x } d x'), '= unsupported');
  assert.strictEqual(answer('\\lim _ { x \\to 0 } \\frac { 1 } { x }'), '= unsupported');
  assert.strictEqual(answer('\\int _ { 0 } ^ { 1 } x'), null);      // still being written
});
