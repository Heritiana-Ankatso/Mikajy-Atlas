'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Calculus = require('../web/calculus.js');
const Calculator = require('../web/calculator.js');
const MathCore = require('../web/math-core.js');
const T = s => s.split(' ');
const ask = s => { const r = Calculator.compute(T(s), {mode: 'instant', angle: 'rad', fmt: 'frac', domain: 'real'}, true); return r && r.text; };
const refuses = f => assert.throws(f, e => e instanceof MathCore.MathError);

test('"expression =" with x gives the factorised, expanded or simplified form', () => {
  assert.equal(ask('x ^ ( 2 ) - 5 * x + 6 ='), '(x-3)·(x-2)');
  assert.equal(ask('( x + 1 ) ^ ( 2 ) ='), 'x^2+2·x+1');
  assert.equal(ask('2 * x + x ='), '3·x');
  assert.equal(ask('sin ( x ) ^ ( 2 ) + cos ( x ) ^ ( 2 ) ='), '1');
  assert.equal(ask('1 / x + 1 / ( x + 1 ) ='), '(2·x+1)/(x·(x+1))');
});
test('a value the original forbids stays forbidden', () => {
  assert.equal(ask('( x ^ ( 2 ) - 4 ) / ( x - 2 ) ='), 'x+2,  x≠2');
  assert.equal(ask('x / x ='), '1,  x≠0');
});
test('nothing new, or a different domain, says nothing', () => {
  for (const s of ['x ^ ( 2 ) + 1 =', 'x =', 'sin ( x ) =', '√ ( x ) ^ ( 2 ) =', 'ln ( x ^ ( 2 ) ) =', 'tan ( x ) * cos ( x ) =']) assert.equal(ask(s), null, s);
});
test('improper integrals: converging ones are answered, diverging ones refused', () => {
  assert.equal(Calculus.definite(T('1 / x ^ ( 2 )'), ['1'], ['∞']).text, '1');
  assert.equal(Calculus.definite(T('e ^ ( - x )'), ['0'], ['∞']).text, '1');
  assert.equal(Calculus.definite(T('e ^ ( - x ^ ( 2 ) )'), ['-', '∞'], ['∞']).value.toFixed(9), Math.sqrt(Math.PI).toFixed(9));
  assert.equal(Calculus.definite(T('1 / √ ( x )'), ['0'], ['1']).text, '2');
  assert.equal(Calculus.definite(T('√ ( 1 - x ^ ( 2 ) )'), ['-', '1'], ['1']).value.toFixed(9), (Math.PI / 2).toFixed(9));
  refuses(() => Calculus.definite(T('1 / x'), ['1'], ['∞']));
  refuses(() => Calculus.definite(T('sin ( x )'), ['0'], ['∞']));
  refuses(() => Calculus.definite(T('1 / ( x - 1 / 3 )'), ['0'], ['1']));
});
test('limits: cancellation near the point, the edge of the domain, infinity and one side', () => {
  assert.equal(Calculus.limit(T('( 1 - cos ( x ) ) / x ^ ( 2 )'), ['0']).text, '1/2');
  assert.equal(Calculus.limit(T('( sin ( x ) - x ) / x ^ ( 3 )'), ['0']).text, '-1/6');
  assert.equal(Calculus.limit(T('x * ln ( x )'), ['0']).value, 0);
  assert.equal(Calculus.limit(T('e ^ ( x ) / x ^ ( 2 )'), ['∞']).text, '∞');
  assert.equal(Calculus.limit(T('ln ( x )'), ['0'], undefined, '+').text, '-∞');
  assert.equal(Calculus.limit(T('1 / x'), ['0'], undefined, '-').value, -Infinity);
  refuses(() => Calculus.limit(T('1 / x'), ['0']));
});
