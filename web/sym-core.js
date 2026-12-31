/* What may be asked of SymPy, and what is believed of its answers. Pure: no DOM, no worker.
 * A request is JSON made from MathCore's syntax tree. An answer is shown only when an independent numeric check of the
 * original expression agrees, as with the other engines: roots must satisfy the equation and none may be missed where the
 * two sides visibly cross, an antiderivative must differentiate back, a definite integral must match quadrature, and a
 * limit must be approached. Differential equations are checked by substitution inside SymPy (checkodesol). */
const SymCore = (() => {
  'use strict';
  const Core = typeof module !== 'undefined' && module.exports ? require('./math-core.js') : MathCore;
  const Calc = typeof module !== 'undefined' && module.exports ? require('./calculus.js') : Calculus;
  const SAMPLES = [-3.1371, -1.5137, -0.4127, 0.0931, 0.5231, 1.1317, 1.9037, 2.4613, 4.1079];
  const TRIG = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'asin', 'acos', 'atan']);
  const usesTrig = n => !!n && typeof n === 'object' && ((n.type === 'function' && TRIG.has(n.name)) || [n.arg, n.left, n.right].some(usesTrig));
  const unsupported = n => !!n && typeof n === 'object' && (n.type === 'percent' || (n.type === 'symbol' && !['x', 'π', 'e'].includes(n.name)) || [n.arg, n.left, n.right].some(unsupported));

  /** Parsed tokens, or null when SymPy should not be asked (degrees with trigonometry, complex numbers, percentages). */
  function tree(tokens, settings) {
    let ast;
    try { ast = Core.parse(tokens); } catch (_) { return null; }
    if (unsupported(ast) || ((settings || {}).angle === 'deg' && usesTrig(ast))) return null;
    return ast;
  }
  const infinity = t => { const s = Array.isArray(t) ? t.join('') : t; return s === 'inf' || s === '∞' || s === '+∞' ? 'inf' : s === '-inf' || s === '-∞' ? '-inf' : null; };

  /** op: 'solve' {l, r} | 'derivative' {f} | 'integral' {f} | 'definite' {f, a, b} | 'limit' {f, at, side}; values are token arrays. */
  function request(op, parts, settings) {
    if ((settings || {}).domain === 'complex') return null;
    const q = {op};
    for (const [name, v] of Object.entries(parts)) {
      if (name === 'side') { q.side = v || null; continue; }
      const inf = (name === 'a' || name === 'b' || name === 'at') && infinity(v);
      const value = inf || tree(v, settings);
      if (!value) return null;
      q[name] = value;
    }
    if (op === 'derivative' || op === 'integral') q.xs = SAMPLES;
    return q;
  }
  /** OdeCore's reading of a differential equation: F(x, Y0, Y1, Y2) = 0 and its initial conditions. */
  const odeRequest = parsed => ({op: 'ode', F: parsed.F, ics: parsed.ics.map(c => [c.order, c.at, c.value])});

  const at = (ast, x) => { try { return Core.evaluateAst(ast, 'rad', x); } catch (_) { return NaN; } };
  const close = (a, b, rel) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= rel * (1 + Math.max(Math.abs(a), Math.abs(b)));

  /** Every place in [-span, span] where the two sides visibly cross must be one of the values. */
  function nothingMissed(l, r, values, span) {
    const g = x => at(l, x) - at(r, x), step = span / 4000;
    let x0 = -span + step * 0.3137, y0 = g(x0);
    for (let i = 0; i < 8000; i++) {
      const x1 = x0 + step, y1 = g(x1);
      if (Number.isFinite(y0) && Number.isFinite(y1) && y0 * y1 < 0) {
        let lo = x0, hi = x1, ylo = y0;
        for (let k = 0; k < 60; k++) {
          const mid = (lo + hi) / 2, y = g(mid);
          if (!Number.isFinite(y)) break;
          if (y * ylo > 0) { lo = mid; ylo = y; } else hi = mid;
        }
        const root = (lo + hi) / 2;
        const scale = 1 + Math.abs(at(l, root)) + Math.abs(at(r, root));
        if (Math.abs(g(root)) <= 1e-6 * scale && !values.some(v => Math.abs(v - root) <= 1e-5 * (1 + Math.abs(root)))) return false;
      }
      x0 = x1; y0 = y1;
    }
    return true;
  }

  /** true: holds, false: does not, null: the equation has no value there (outside its domain) */
  function satisfies(l, r, v) {
    const a = at(l, v), b = at(r, v);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return Math.abs(a - b) <= 1e-8 * (1 + Math.abs(a) + Math.abs(b));
  }

  function solved(q, a) {
    const {l, r} = q;
    if (a.kind === 'none') return nothingMissed(l, r, [], 50) ? {kind: 'none'} : null;
    const periodic = a.kind === 'periodic', roots = [];
    for (const root of a.roots) {
      const checks = (periodic ? root.values : [root.value]).map(v => satisfies(l, r, v));
      if (checks.includes(false)) return null;
      if (checks.every(c => c === null)) continue;              // SymPy's root outside the domain (ln of a negative number)
      roots.push(root);
    }
    const values = roots.flatMap(root => periodic ? root.values : [root.value]);
    if (!nothingMissed(l, r, values, periodic ? 6 : 50)) return null;
    if (!roots.length) return {kind: 'none'};
    return {kind: periodic ? 'periodic' : 'roots', roots};
  }

  function matches(samples, want) {
    let seen = 0;
    for (let i = 0; i < SAMPLES.length; i++) {
      const w = want(SAMPLES[i]);
      if (!Number.isFinite(w) || samples[i] === null) continue;
      if (!close(samples[i], w, 1e-4)) return false;
      seen++;
    }
    return seen >= 4;
  }

  /** The verified result, or null: nothing is shown. */
  function verify(q, a) {
    if (!q || !a || !a.ok) return null;
    try {
      switch (q.op) {
        case 'solve': return solved(q, a);
        case 'ode': return {kind: 'value', text: a.text};
        case 'integral': return matches(a.samples, x => at(q.f, x)) ? {kind: 'value', text: a.text + '+C'} : null;
        case 'derivative': {
          const slope = x => { const h = 1e-5 * Math.max(1, Math.abs(x)); return (at(q.f, x + h) - at(q.f, x - h)) / (2 * h); };
          return matches(a.samples, slope) ? {kind: 'value', text: a.text} : null;
        }
        case 'definite': {
          const end = b => b === 'inf' ? Infinity : b === '-inf' ? -Infinity : Core.evaluateAst(b, 'rad');
          const want = Calc.quadrature(x => at(q.f, x), end(q.a), end(q.b));
          return want !== null && close(a.value, want, 1e-7) ? {kind: 'value', text: a.text, value: a.value} : null;
        }
        case 'limit': {
          const point = q.at === 'inf' ? Infinity : q.at === '-inf' ? -Infinity : Core.evaluateAst(q.at, 'rad');
          const got = a.infinite ? a.infinite * Infinity : a.value;
          return Calc.approaches(x => at(q.f, x), point, q.side, got) ? {kind: 'value', text: a.text, value: got} : null;
        }
        default: return null;
      }
    } catch (_) { return null; }
  }
  return Object.freeze({request, odeRequest, verify, SAMPLES});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SymCore;
