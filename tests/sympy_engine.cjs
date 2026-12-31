'use strict';
/* The shipped SymPy worker, run as a browser would run it with JavaScript eval forbidden and no network, asked through the
 * page's own bridge and checker. Needs the built page: python3 web/build_web.py, then node --test tests/sympy_engine.cjs */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Calculator = require('../web/calculator.js');
const SymCore = require('../web/sym-core.js');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'android/assets/index.html'), 'utf8');
const source = /<script id="sym" type="text\/plain">\n([\s\S]*?)\n<\/script>/.exec(page)[1];

/** A Worker built on a fresh context that has what a browser worker has, and neither Node's globals nor eval. */
class FakeWorker {
  constructor() {
    const context = vm.createContext({console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
      TextDecoder, TextEncoder, URL, Response, Headers, Request, Blob, performance, crypto, AbortController, AbortSignal, atob, btoa,
      location: {href: 'blob:https://app.invalid/worker', toString: () => 'blob:https://app.invalid/worker'}, navigator: {userAgent: 'test'}}, {codeGeneration: {strings: false, wasm: true}});
    vm.runInContext('globalThis.self = globalThis; globalThis.WorkerGlobalScope = function WorkerGlobalScope() {}; Object.defineProperty(WorkerGlobalScope, Symbol.hasInstance, {value: o => o === globalThis});', context);
    context.self.postMessage = data => (data.failed && t_log('BOOT ' + data.failed), 0) || setImmediate(() => this.onmessage && this.onmessage({data: structuredClone(data)}));
    vm.runInContext(source, context, {filename: 'sym-worker.js'});
    this.context = context;
  }
  postMessage(data) {
    const inside = vm.runInContext('(j) => JSON.parse(j)', this.context);
    const message = data.assets
      ? {assets: Object.fromEntries(Object.entries(data.assets).map(([name, bytes]) => {
        const copy = vm.runInContext(`new Uint8Array(${bytes.length})`, this.context);
        copy.set(bytes);
        return [name, copy];
      }))}
      : inside(JSON.stringify(data));
    Promise.resolve(this.context.self.onmessage({data: message})).catch(error => this.onerror && this.onerror(error));
  }
  terminate() { this.onmessage = null; }
}

const t_log = m => console.error(m);

/** The page's bridge, loaded with the browser pieces it uses replaced. */
function bridge() {
  const context = vm.createContext({
    document: {getElementById: () => ({textContent: source})},
    window: {MikajyMathAsset: (name, offset) => fs.readFileSync(path.join(root, 'android/assets/sympy', name)).subarray(offset, offset + 786432).toString('base64')},
    Worker: FakeWorker, Blob: class {}, URL: {createObjectURL: () => 'blob:test', revokeObjectURL: () => {}},
    WebAssembly, atob, Uint8Array, setTimeout, clearTimeout, Promise,
  });
  return vm.runInContext(fs.readFileSync(path.join(root, 'web/sym-bridge.js'), 'utf8') + '\nSymBridge', context);
}

const lex = s => s.match(/\d+(\.\d+)?|atan|sin|cos|tan|ln|log|sqrt|abs|\S/g).map(k => k === 'sqrt' ? '√' : k);
const settings = {mode: 'instant', angle: 'rad', fmt: 'frac', domain: 'real'};

test('SymPy in the worker: what the built-in engines cannot do, checked before it is shown', {timeout: 240000}, async t => {
  const Sym = bridge();
  assert.ok(Sym.available());
  const answer = async q => { const a = await Sym.ask(q); return a && Calculator.fromSymPy(q, a, settings); };
  const equation = async s => {
    const first = Calculator.compute(lex(s), settings, false);
    assert.equal(first.text, '= unsupported', s + ' is meant to be one the built-in engines refuse');
    assert.ok(first.cas, s);
    const shown = await answer(first.cas);
    return shown && shown.text;
  };
  await t.test('equations', async () => {
    assert.equal(await equation('e^(2*x)-3*e^x+2=0'), 'x=0, ln(2)');
    assert.equal(await equation('cos(2*x)=cos(x)').then(s => /n∈ℤ/.test(s)), true);
    assert.equal(await equation('3^(x+1)=2^x').then(s => /ln/.test(s)), true);
    assert.equal(await equation('x*e^x=1'), null);                       // LambertW: not a school answer
  });
  await t.test('differential equations', async () => {
    for (const [latex, want] of [['{ y } ^ { \\prime } + { y } ^ { 3 } = 0', /y/], ['{ y } ^ { \\prime } + { y } ^ { 2 } = 0 , y \\left( 0 \\right) = 1', /^y=/], ['x ^ { 2 } { y } ^ { \\prime \\prime } + x { y } ^ { \\prime } - y = 0', /^y=C1/]]) {
      const first = Calculator.computeLatex(latex.split(' '), settings, true);
      assert.ok(first, latex);
      const shown = first.cas ? await answer(first.cas) : first;
      console.error(latex, '|', first.text, '|', first.cas ? 'SymPy' : 'built in', '|', shown && shown.text);
      if (shown) assert.match(shown.text, want, latex);
    }
  });
  await t.test('calculus the CAS in the page refuses', async () => {
    const q = (op, parts) => SymCore.request(op, parts, settings);
    assert.equal((await answer(q('definite', {f: lex('1/(1+x^4)'), a: lex('0'), b: ['∞']}))).val.toFixed(9), (Math.PI / (2 * Math.SQRT2)).toFixed(9));
    assert.equal((await answer(q('limit', {f: lex('sqrt(x^2+x)-x'), at: ['∞']}))).val, 0.5);
    assert.ok((await answer(q('integral', {f: lex('1/cos(x)^3')}))).text.includes('+C'));
    assert.ok(await answer(q('derivative', {f: lex('atan(x)')})));
  });
  await t.test('a wrong answer is not shown', () => {
    const solve = SymCore.request('solve', {l: lex('x^2'), r: lex('4')}, settings);
    const roots = (...v) => ({ok: true, kind: 'roots', roots: v.map(x => ({text: String(x), value: x}))});
    assert.equal(Calculator.fromSymPy(solve, roots(2), settings), null);        // -2 is missing
    assert.equal(Calculator.fromSymPy(solve, roots(-2, 3), settings), null);    // 3 is not a root
    assert.equal(Calculator.fromSymPy(solve, roots(-2, 2), settings).text, 'x=-2, 2');
    assert.equal(Calculator.fromSymPy(solve, {ok: true, kind: 'none'}, settings), null);
  });
});
