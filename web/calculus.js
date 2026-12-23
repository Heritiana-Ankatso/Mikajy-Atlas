/* Symbolic calculus through the bundled Nerdamer CAS (web/vendor/nerdamer.js, Apache-2.0), behind a numeric audit.
 * Nothing the CAS says is shown unless an independent numeric check of the *original* expression agrees:
 *   derivative -> central finite differences      antiderivative -> derivative of the answer equals the integrand
 *   definite integral -> adaptive quadrature (must converge)                   limit -> values approaching the point
 *   factorised / expanded / simplified form -> same value and same domain at sample points
 *   trigonometric / periodic equations -> substitute the answer back (several values of the integer parameter n)
 * Anything unverified, unevaluated or non-real is refused ('unsupported'), never guessed.
 * Radians only. Input is token arrays from the recogniser; they are parsed by MathCore, never by the CAS. */
const Calculus = (() => {
  'use strict';
  const Core = typeof module !== 'undefined' && module.exports ? require('./math-core.js') : MathCore;
  const CAS = typeof module !== 'undefined' && module.exports ? require('./vendor/nerdamer.js') : nerdamer;
  const {MathError} = Core;
  const fail = code => { throw new MathError(code); };
  const MAX_TOKENS = 80;
  const TRIG = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc']);
  const NAME = {ln: 'log', log: 'log10'};
  const SAMPLES = [-3.1371, -2.2093, -1.5137, -0.9013, -0.4127, -0.1371, 0.0931, 0.2713, 0.5231, 0.7619, 1.1317, 1.4973, 1.9037, 2.4613, 3.2931, 4.1079];

  let casComplex = false;                    // set only while exactComplexValue translates: then the symbol i is the imaginary unit
  function toCas(n) {
    switch (n.type) {
      case 'number': {
        const [a, b = ''] = n.raw.split('.');
        return b ? `(${a}${b}/1${'0'.repeat(b.length)})` : a;
      }
      case 'symbol':
        if (n.name === 'π') return 'pi';
        if (n.name === 'i' && casComplex) return 'i';
        if (n.name === 'e' || n.name === 'x') return n.name;
        return fail('unsupported');
      case 'negate': return `(-${toCas(n.arg)})`;
      case 'binary':
        if (n.right.type === 'percent') fail('unsupported');
        return `(${toCas(n.left)}${n.op}${toCas(n.right)})`;
      case 'function': return `${NAME[n.name] || n.name}(${toCas(n.arg)})`;
      default: return fail('unsupported');   // factorial, percent
    }
  }

  function hasTrig(n) {
    if (!n || typeof n !== 'object') return false;
    if (n.type === 'function' && TRIG.has(n.name)) return true;
    return [n.arg, n.left, n.right].some(hasTrig);
  }

  // The CAS runs synchronously on the page's thread and expands powers: x^99999 = 2 exhausted the heap, sin(x)^200 = 1 ran for
  // minutes, (1/3)^999999 for seconds. Anything whose expansion could be that large is refused before the CAS sees it.
  // The bounds were measured: no closed form was ever found past them, and everything below them answers in about a second or less.
  const MAX_CAS_DEGREE = 16;      // polynomial degree in x ((x²-3)^8 = 1 still gets its radicals)
  const MAX_CAS_FN_POWER = 6;     // power of an expression holding a function of x (sin(x)^6 = 1 still solves)
  const MAX_CAS_EXPONENT = 4096;  // any constant exponent, e.g. (1/3)^4096
  const hasX = n => !!n && typeof n === 'object' && (n.type === 'symbol' ? n.name === 'x' : [n.arg, n.left, n.right].some(hasX));
  const hasFnOfX = n => !!n && typeof n === 'object' && (n.type === 'function' ? hasX(n.arg) : [n.arg, n.left, n.right].some(hasFnOfX));
  /** Upper bound on the degree in x the CAS could expand `n` to; Infinity when an exponent is too large to be worth trying. */
  function casDegree(n) {
    switch (n && n.type) {
      case 'symbol': return n.name === 'x' ? 1 : 0;
      case 'negate': case 'percent': case 'factorial': case 'function': return casDegree(n.arg);
      case 'binary': {
        const a = casDegree(n.left), b = casDegree(n.right);
        if (n.op === '+' || n.op === '-') return Math.max(a, b);
        if (n.op === '*' || n.op === '/') return a + b;
        if (hasX(n.right)) return a + b;                       // 2^x, x^x: not a polynomial power, nothing to expand
        let k;
        try { k = Math.abs(Core.evaluateAst(n.right, 'rad')); } catch (e) {
          return e && e.code === 'unsupported' ? a + b : Infinity;   // e^(iπ/3): not a real power, nothing to expand; 9^999 overflowed: far too large
        }
        if (Number.isNaN(k)) return a + b;
        if (k > MAX_CAS_EXPONENT || (k > MAX_CAS_FN_POWER && hasFnOfX(n.left))) return Infinity;
        return a * Math.ceil(k);
      }
      default: return 0;
    }
  }
  const casAffordable = ast => casDegree(ast) <= MAX_CAS_DEGREE;

  /** `expands`: the CAS will expand the expression (solve, integrate, simplify); differentiation and limits do not, and are not capped. */
  function parseExpr(tokens, settings, expands = true) {
    if (!Array.isArray(tokens) || !tokens.length || tokens.length > MAX_TOKENS) fail('unsupported');
    const ast = Core.parse(tokens);
    if (settings && settings.angle === 'deg' && hasTrig(ast)) fail('unsupported');   // calculus is done in radians
    if (expands && !casAffordable(ast)) fail('unsupported');
    return ast;
  }
  const numeric = ast => x => { try { return Core.evaluateAst(ast, 'rad', x); } catch (_) { return NaN; } };

  /** Number from a CAS expression at x (and optional extra variables); NaN if it is not a finite real. */
  function casValue(text, vars) {
    try {
      const s = CAS(text).evaluate(vars || {}).text('decimals');
      // an exact rational stays a fraction even when decimals are asked for ("1/2")
      const m = /^(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:\/(\d+))?$/i.exec(s);
      if (!m) return NaN;                                   // complex, symbolic or non-numeric
      const v = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
      return Number.isFinite(v) ? v : NaN;
    } catch (_) { return NaN; }
  }
  const close = (a, b, rel) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= rel * (1 + Math.max(Math.abs(a), Math.abs(b)));
  const unevaluated = s => /\b(integrate|defint|diff|limit|solve|sum|product)\s*\(/.test(s) || /\b(undefined|NaN|Infinity)\b/.test(s);

  function run(source) {
    let r;
    try { r = CAS(source); } catch (_) { return fail('unsupported'); }
    const text = r.toString();
    if (unevaluated(text)) fail('unsupported');
    return {text, expr: r};
  }

  /** Display form: π, ·, ln, n for the integer parameter. */
  function pretty(s) {
    return s.replace(/log10\(/g, '\u0001(').replace(/log\(/g, 'ln(').replace(/\u0001\(/g, 'log(')
      .replace(/_n/g, 'n').replace(/\bpi\b/g, 'π').replace(/\*/g, '·').replace(/·π/g, 'π').replace(/sqrt\(/g, '√(').replace(/ /g, '');
  }

  function derivative(tokens, settings) {
    const ast = parseExpr(tokens, settings, false), f = numeric(ast);
    const out = run(`diff(${toCas(ast)},x)`);
    let ok = 0;
    for (const x of SAMPLES) {
      const h = 1e-5 * Math.max(1, Math.abs(x)), a = f(x - h), b = f(x + h);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const want = (b - a) / (2 * h), got = casValue(out.text, {x});
      if (!Number.isFinite(got)) continue;
      if (!close(got, want, 1e-4)) fail('unsupported');
      ok++;
    }
    if (ok < 4) fail('unsupported');
    return {kind: 'derivative', text: pretty(out.text)};
  }

  function antiderivative(tokens, settings) {
    const ast = parseExpr(tokens, settings), f = numeric(ast);
    const out = run(`integrate(${toCas(ast)},x)`);
    let ok = 0;
    for (const x of SAMPLES) {
      const h = 1e-5 * Math.max(1, Math.abs(x)), want = f(x);
      const a = casValue(out.text, {x: x - h}), b = casValue(out.text, {x: x + h});
      if (!Number.isFinite(want) || !Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (!close((b - a) / (2 * h), want, 1e-4)) fail('unsupported');
      ok++;
    }
    if (ok < 4) fail('unsupported');
    return {kind: 'integral', text: pretty(out.text) + '+C'};
  }

  // 16-point Gauss-Legendre nodes/weights on [-1, 1] (positive half; the rule is symmetric).
  const GL = [[0.0950125098376374, 0.1894506104550685], [0.2816035507792589, 0.1826034150449236], [0.4580167776572274, 0.1691565193950025],
    [0.6178762444026438, 0.1495959888165767], [0.7554044083550030, 0.1246289712555339], [0.8656312023878318, 0.0951585116824928],
    [0.9445750230732326, 0.0622535239386479], [0.9894009349916499, 0.0271524594117541]];
  function gauss(g, a, b) {
    let v = 0, abs = 0; const m = (a + b) / 2, hw = (b - a) / 2;
    for (const [t, wt] of GL) for (const sgn of [-1, 1]) {
      const y = g(m + sgn * t * hw);
      v += wt * hw * y; abs += wt * hw * Math.abs(y);
    }
    return {v, abs};
  }
  const MIN_SPLITS = 4, MAX_SPLITS = 40, MAX_PIECES = 4000;
  /** Adaptive quadrature of g on [a, b]: a piece is kept when splitting it changes neither the integral nor the integral of |g|.
   * A singularity that cannot be integrated never settles (1/x on [-1, 1] does not cancel to 0), and null is returned. */
  function adaptive(g, a, b) {
    const stack = [[a, b, gauss(g, a, b), 0]];
    let v = 0, pieces = 0, tol = null;
    while (stack.length) {
      const [lo, hi, whole, depth] = stack.pop(), mid = (lo + hi) / 2;
      const l = gauss(g, lo, mid), r = gauss(g, mid, hi);
      if (!Number.isFinite(l.v) || !Number.isFinite(r.v) || ++pieces > MAX_PIECES) return null;
      if (tol === null) tol = 1e-11 * (1 + l.abs + r.abs);
      if (depth >= MIN_SPLITS && Math.abs(l.v + r.v - whole.v) <= tol && Math.abs(l.abs + r.abs - whole.abs) <= 100 * tol) { v += l.v + r.v; continue; }
      if (depth >= MAX_SPLITS) return null;
      stack.push([lo, mid, l, depth + 1], [mid, hi, r, depth + 1]);
    }
    return v;
  }
  /** The integral of f from a to b (either may be infinite), by a change of variable onto a bounded interval.
   * Returns null when it does not converge; fails 'undefined' when f has no value inside the interval. */
  function integrate(f, a, b) {
    const at = x => {
      if (x === a || x === b) return 0;                       // a node rounded onto an end: f need not exist there
      const y = f(x);
      if (!Number.isFinite(y)) fail('undefined');
      return y;
    };
    if (Number.isFinite(a) && Number.isFinite(b))             // x = a + (b-a)(3u²-2u³) flattens √ and 1/√ behaviour at the ends
      return adaptive(u => at(a + (b - a) * u * u * (3 - 2 * u)) * (b - a) * 6 * u * (1 - u), 0, 1);
    if (Number.isFinite(a)) return adaptive(u => at(a + u / (1 - u)) / ((1 - u) * (1 - u)), 0, 1);
    if (Number.isFinite(b)) return adaptive(u => at(b - u / (1 - u)) / ((1 - u) * (1 - u)), 0, 1);
    return adaptive(u => at(u / (1 - u * u)) * (1 + u * u) / ((1 - u * u) * (1 - u * u)), -1, 1);
  }

  /** integrate() for a caller that only wants a number or nothing. */
  const quadrature = (f, a, b) => { try { return integrate(f, a, b); } catch (e) { if (e instanceof MathError) return null; throw e; } };

  /** ∞ written as a bound or a point: 'inf', '-inf' or the tokens ∞, -∞. 0 when the tokens are an ordinary expression. */
  function infinity(t) {
    const s = Array.isArray(t) ? t.join('') : t;
    return s === 'inf' || s === '∞' || s === '+∞' ? Infinity : s === '-inf' || s === '-∞' ? -Infinity : 0;
  }

  /** Limit of the CAS's antiderivative F at an end of the interval: F(x) at a finite end, lim F(±x) as x → ∞ at an infinite one. */
  function endValue(F, end, endText) {
    if (Number.isFinite(end)) return run(`(${F.replace(/\bx\b/g, `(${endText})`)})`).text;
    // constant factors are kept out of the CAS's limit: nerdamer 2.1.0 says lim 2·erf(x) = 1
    const factors = splitTop(F, '*'), constant = factors.filter(t => !/\bx\b/.test(t)), rest = factors.filter(t => /\bx\b/.test(t)).join('*') || '1';
    const text = run(`limit(${end > 0 ? rest : rest.replace(/\bx\b/g, '(-x)')},x,Infinity)`).text;
    if (/Inf/.test(text)) fail('unsupported');
    return [...constant, `(${text})`].join('*');
  }

  function definite(tokens, loTokens, hiTokens, settings) {
    const ast = parseExpr(tokens, settings), f = numeric(ast);
    const bound = t => {
      const inf = infinity(t);
      if (inf) return {v: inf};
      const tree = parseExpr(t, settings);
      return {v: Core.evaluateAst(tree, 'rad'), cas: toCas(tree)};
    };
    const lo = bound(loTokens), hi = bound(hiTokens);
    if (!(hi.v > lo.v) || (Number.isFinite(hi.v - lo.v) && hi.v - lo.v > 1e6)) fail('unsupported');
    const want = integrate(f, lo.v, hi.v);
    if (want === null) fail('undefined');                     // does not converge: the CAS value would mean nothing
    let out;
    if (Number.isFinite(lo.v) && Number.isFinite(hi.v)) {
      try { out = run(`defint(${toCas(ast)},x,${lo.cas},${hi.cas})`); } catch (e) { out = null; }
      if (out && !close(casValue(out.text), want, 1e-7)) out = null;
    }
    if (!out) {                                               // through the antiderivative, with limits at infinite ends
      const src = toCas(ast), between = (s, a, b) => {
        const F = run(`integrate(${s},x)`).text;
        return `(${endValue(F, b.v, b.cas)})-(${endValue(F, a.v, a.cas)})`;
      };
      // over the whole line, the left half is the mirrored function's right half (the CAS cannot take x → -∞ of erf)
      const zero = {v: 0, cas: '0'};
      out = run(lo.v === -Infinity && hi.v === Infinity ? `${between(src, zero, hi)}+${between(src.replace(/\bx\b/g, '(-x)'), zero, hi)}` : between(src, lo, hi));
    }
    const got = casValue(out.text);
    if (!close(got, want, 1e-7)) fail('unsupported');
    return {kind: 'definite', text: pretty(out.text), value: got};
  }

  /** at: tokens of the point, or 'inf' / '-inf'. side: '+' or '-' for a one-sided limit. */
  function limit(tokens, at, settings, side) {
    const ast = parseExpr(tokens, settings, false), f = numeric(ast);
    const inf = infinity(at);
    const pointTree = inf ? null : parseExpr(at, settings);
    const point = inf || Core.evaluateAst(pointTree, 'rad');
    const target = inf ? (inf > 0 ? 'Infinity' : '-Infinity') : toCas(pointTree);
    const out = run(`limit(${toCas(ast)},x,${target}${!inf && side ? (side === '+' ? ',right' : ',left') : ''})`);
    if (/^-?Inf(inity)?$/.test(out.text)) {
      const sign = out.text.startsWith('-') ? -1 : 1;
      if (!approaches(f, point, side, sign * Infinity)) fail('unsupported');
      return {kind: 'limit', text: sign > 0 ? '∞' : '-∞', value: sign * Infinity};
    }
    const got = casValue(out.text);
    if (!Number.isFinite(got) || !approaches(f, point, side, got)) fail('undefined');
    return {kind: 'limit', text: pretty(out.text), value: got};
  }

  /** Does f approach `got` (which may be ±Infinity) as x goes to `point` (which may be ±Infinity)? side: '+', '-' or both. */
  function approaches(f, point, side, got) {
    const inf = !Number.isFinite(point);
    const sides = inf ? [Math.sign(point)] : side === '+' ? [1] : side === '-' ? [-1] : [-1, 1];
    const values = (s, steps) => steps.map(k => f(inf ? s * k : point + s * k));
    const near = inf ? [10, 1e2, 1e3, 1e4, 1e5, 1e6] : [1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6];
    let seqs = sides.map(s => values(s, near));
    // The limit is taken inside the domain: x·ln x at 0 has nothing on the left, and that side says nothing.
    const inside = sides.filter((s, i) => !seqs[i].every(Number.isNaN));
    if (!inside.length) return false;
    seqs = seqs.filter(v => !v.every(Number.isNaN));
    if (!Number.isFinite(got)) {
      const sign = Math.sign(got);
      // Grows without bound: same sign, strictly larger, and the steps do not die away (1 - 1/x creeps up but settles).
      const far = inf ? [10, 20, 40, 80, 160, 320] : near;
      const grows = v => v.every(Number.isFinite) && v.every((y, i) => !i || sign * (y - v[i - 1]) > 0)
        && sign * v[v.length - 1] > 0 && v.every((y, i) => i < 2 || Math.abs(y - v[i - 1]) >= 0.5 * Math.abs(v[i - 1] - v[i - 2]));
      return inside.every(s => grows(values(s, far)));
    }
    // Each side must reach the value: either it has settled on it (last two samples agree), or a steep but convergent
    // function ((1+x)^400 at 0 moves by 4e-3 between the last two samples) closes in on it, the gap shrinking at every step.
    // |x|/x at 0 has two different one-sided limits and sin(1/x) none: their gap does not shrink, so they stay 'undefined'.
    const settled = v => close(v[4], v[5], 1e-3) && close(v[5], got, 1e-3);
    // Very close to the point, rounding can swamp the difference ((1-cos x)/x² at 1e-6), so the closing-in may be seen
    // earlier: three samples in a row, each gap a third of the one before or less, the last within a thousandth.
    const closesIn = v => {
      const gap = v.map(y => Math.abs(y - got));
      return gap.some((g, i) => i >= 2 && g <= 1e-3 * (1 + Math.abs(got)) && g <= gap[i - 1] / 3 && gap[i - 1] <= gap[i - 2] / 3);
    };
    return seqs.every(v => v.slice(-2).every(Number.isFinite) && (settled(v) || closesIn(v)));
  }

  // ---- "expression =" with x in it: factorised, expanded or simplified, whichever says something new ----
  const kids = n => [n.arg, n.left, n.right].filter(c => c && typeof c === 'object');
  const some = (n, test) => test(n) || kids(n).some(c => some(c, test));
  /** AST -> fully bracketed tokens, for asking MathCore where a denominator vanishes */
  function astTokens(n) {
    switch (n.type) {
      case 'number': return [n.raw];
      case 'symbol': return [n.name];
      case 'negate': return ['(', '-', ...astTokens(n.arg), ')'];
      case 'binary': return ['(', ...astTokens(n.left), n.op, ...astTokens(n.right), ')'];
      case 'function': return [n.name, '(', ...astTokens(n.arg), ')'];
      default: return fail('unsupported');
    }
  }
  function denominators(n, out = []) {
    if (n.type === 'binary' && n.op === '/' && hasX(n.right)) out.push(n.right);
    if (n.type === 'binary' && n.op === '^' && hasX(n.left) && n.right.type === 'negate') out.push(n.left);
    kids(n).forEach(c => denominators(c, out));
    return out;
  }
  /** Terms of each bracket-free sum in falling powers of x: "6-5*x+x^2" -> "x^2-5*x+6". */
  function fallingPowers(s) {
    const sortSum = sum => {
      const terms = sum.match(/[+-]?(\^-|[^+-])+/g);
      if (!terms || terms.length < 2) return sum;
      const degree = t => { const m = /\bx\^(\d+)/.exec(t); return m ? Number(m[1]) : /\bx\b/.test(t) ? 1 : 0; };
      return terms.map((t, i) => ({t: /^[+-]/.test(t) ? t : '+' + t, d: degree(t), i}))
        .sort((p, q) => q.d - p.d || p.i - q.i).map(o => o.t).join('').replace(/^\+/, '');
    };
    return /[()]/.test(s) ? s.replace(/\(([^()]*)\)/g, (m, inner) => '(' + sortSum(inner) + ')') : sortSum(s);
  }
  /** true when one pair of brackets encloses all of s */
  function wrapped(s) {
    if (s[0] !== '(' || !s.endsWith(')')) return false;
    for (let i = 0, depth = 0; i < s.length - 1; i++) { if (s[i] === '(') depth++; else if (s[i] === ')' && --depth === 0) return false; }
    return true;
  }
  /** A lone product with negative powers is written over a bar: "(x+1)^-1*(2*x+1)" -> "(2*x+1)/(x+1)". */
  function overBar(s) {
    if (splitTop(s.replace(/\^-/g, '^~'), '+').length > 1 || splitTop(s.replace(/\^-/g, '^~'), '-').length > 1) return s;
    const above = [], below = [];
    for (const f of splitTop(s, '*')) {
      const m = /^(x|\(.*\))\^\(?-(\d+)\)?$/.exec(f);
      if (m) below.push(m[2] === '1' ? m[1] : `${m[1]}^${m[2]}`); else above.push(f);
    }
    if (!below.length) return s;
    const part = fs => fs.length === 1 && (/^\w+(\^\d+)?$/.test(fs[0]) || wrapped(fs[0])) ? fs[0] : `(${fs.join('*') || '1'})`;
    return `${part(above)}/${part(below)}`;
  }
  const weight = list => list.filter(t => t !== '(' && t !== ')' && t !== '*' && t !== '·').length;

  /** {text, excluded: [rationals x may not equal]} or null when there is nothing new to say or it cannot be verified. */
  function rewrite(tokens, settings) {
    try {
      const ast = parseExpr(tokens, settings);
      // tan, cot, sec, csc have holes a simplification would silently fill
      if (!hasX(ast) || some(ast, n => n.type === 'factorial' || n.type === 'percent' || (n.type === 'function' && /^(tan|cot|sec|csc)$/.test(n.name)))) return null;
      const src = toCas(ast), f = numeric(ast);
      const algebraic = !some(ast, n => n.type === 'function' || (n.type === 'symbol' && n.name !== 'x') || (n.type === 'binary' && n.op === '^' && hasX(n.right)));
      const simple = run(`simplify(${src})`).text;
      const length = t => weight(t.match(/\d+(\.\d+)?|[A-Za-z]+\d*|\S/g) || []);
      const shorter = length(simple) < weight(tokens);
      let text = null;
      if (algebraic) {
        const sum = n => n.type === 'negate' ? sum(n.arg) : n.type === 'binary' && (n.op === '+' || n.op === '-');
        const toExpand = some(ast, n => n.type === 'binary' && (n.op === '*' || n.op === '^') && kids(n).some(c => sum(c) && hasX(c)));
        const rational = denominators(ast).length > 0;
        if (rational) text = simple;
        else if (toExpand) text = run(`expand(${src})`).text;
        else {
          const factors = run(`factor(${simple})`).text;
          if (/\)\*|\*\(|\)\^/.test(factors)) text = factors; else if (shorter) text = simple;
        }
      } else if (shorter) text = simple;
      if (!text || text.length > 120) return null;
      // equal wherever the expression has a value, and no value where it has none
      let seen = 0;
      for (const x of SAMPLES) {
        const want = f(x), got = casValue(text, {x});
        if (Number.isFinite(want) !== Number.isFinite(got)) return null;
        if (!Number.isFinite(want)) continue;
        if (!close(got, want, 1e-9)) return null;
        seen++;
      }
      if (seen < 4) return null;
      // values the original forbids but the result would accept: (x²-4)/(x-2) = x+2 only for x ≠ 2
      const excluded = [];
      for (const d of denominators(ast)) {
        const r = Core.solve(astTokens(d), ['0'], {});
        if (r.kind === 'none') continue;
        if (r.kind !== 'roots') return null;
        for (const root of r.roots) {
          if (!root.rational) return null;
          const {n, d: q} = root.rational;
          if (Number.isFinite(casValue(text, {x: `(${n}/${q})`})) && !excluded.some(e => e.n === n && e.d === q)) excluded.push(root.rational);
        }
      }
      return {text: pretty(overBar(fallingPowers(text))), excluded};
    } catch (e) {
      if (e instanceof MathError) return null;
      throw e;
    }
  }

  /** left = right solved for x with trigonometric / periodic answers (x = a + k·n, n ∈ ℤ). */
  function solveEquation(leftTokens, rightTokens, settings) {
    const L = parseExpr(leftTokens, settings), R = parseExpr(rightTokens, settings), fL = numeric(L), fR = numeric(R);
    let sols;
    try { sols = CAS.solve(`${toCas(L)}-${toCas(R)}`, 'x').toString(); } catch (_) { return fail('unsupported'); }
    if (unevaluated(sols) || !/^\{.*\}$/.test(sols)) fail('unsupported');
    const list = splitTop(sols.slice(1, -1));
    if (!list.length) fail('unsupported');
    const periodic = [];
    for (const s of list) {
      if (/\bi\b/.test(s)) fail('unsupported');   // complex answers belong to the ℂ mode
      // A decimal is the CAS's numeric scan of a window (sin x + cos x = 1 gave 20 roots in [-32, 18] and skipped -π):
      // never the whole solution set of a periodic equation, so it is not shown as one.
      if (looksNumeric(s)) fail('unsupported');
      const ns = /_n/.test(s) ? [-2, -1, 0, 1, 2] : [0];
      for (const n of ns) {
        const x = casValue(s, {_n: n});
        const err = Math.abs(fL(x) - fR(x));
        if (!Number.isFinite(x) || !(err <= 1e-8 * (1 + Math.abs(fL(x)) + Math.abs(fR(x))))) fail('unsupported');
      }
      periodic.push(/_n/.test(s));
    }
    return {kind: 'equation', solutions: list.map(pretty), periodic: periodic.some(Boolean)};
  }
  function splitTop(s, separator = ',') {
    const out = []; let depth = 0, cur = '';
    for (const c of s) {
      if (c === '(') depth++; else if (c === ')') depth--;
      if (c === separator && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  // ---- exact (symbolic) forms: shown first, and only when they agree with the certified numeric value ----
  const prettyExact = s => pretty(s).replace(/([A-Za-z0-9]+|\([^()]*\))\^\(1\/2\)/g, '√$1').replace(/√\(([A-Za-z0-9]+)\)/g, '√$1').replace(/·√/g, '√').replace(/^\(1\/(\d+)\)(√?[A-Za-z0-9]+)$/, '$2/$1');
  const looksNumeric = s => /^-?\d+\.\d+(e[+-]?\d+)?$/i.test(s) || /\d\.\d{3,}/.test(s);   // a bare decimal / float noise is not a closed form

  /** Closed form of a constant expression (√8 -> 2√2, sin(π/4) -> √2/2), or null. `value` is the numeric result the form must reproduce. */
  function exactValue(tokens, value, settings) {
    try {
      const ast = parseExpr(tokens, settings);
      if (Core.parse(tokens) && JSON.stringify(ast).includes('"x"')) return null;
      const r = CAS(toCas(ast)), text = r.toString();
      if (unevaluated(text) || looksNumeric(text) || /\bi\b/.test(text)) return null;
      if (!close(casValue(text), value, 1e-12)) return null;
      return prettyExact(text);
    } catch (_) { return null; }
  }

  /** Closed forms of the real and imaginary parts of a complex constant (√(-8) -> 0, 2√2; (1+i)/√2 -> √2/2, √2/2), or null.
   * `z` is the certified double result {re, im}: each part must reproduce it, so nothing unverified is claimed. Parts are CAS text; neg is the negated imaginary part. */
  function exactComplexValue(tokens, z, settings) {
    casComplex = true;
    try {
      const ast = parseExpr(tokens, settings);
      if (JSON.stringify(ast).includes('"x"')) return null;
      const src = toCas(ast);
      const num = t => { const m = /^(-?\d+)\/(\d+)$/.exec(t); return m ? Number(m[1]) / Number(m[2]) : casValue(t); };   // the CAS leaves a bare fraction undecimalised
      const part = (fn, want) => {
        const t = CAS(`${fn}(${src})`).toString();
        if (unevaluated(t) || looksNumeric(t) || /\bi\b/.test(t) || /\bln\b(?!\()/.test(t) || /atan|asin|acos|\barg\b/.test(t)) return null;   // inverse-trig names are not a closed form worth claiming
        return close(num(t), want, 1e-9) ? t : null;
      };
      const re = part('realpart', z.re), im = part('imagpart', z.im);
      if (re === null || im === null) return null;
      const abs = z.im < 0 ? CAS(`expand(-(${im}))`).toString() : im;
      if (z.im < 0 && !close(num(abs), -z.im, 1e-9)) return null;
      return {re: prettyExact(re), im: prettyExact(im), imAbs: prettyExact(abs)};
    } catch (_) { return null; }
    finally { casComplex = false; }
  }

  /** √(n/d) for positive integers as a closed form ("2√11/9", "√3/2"), or null. */
  function sqrtRational(n, d) {
    try {
      const t = CAS(`sqrt(${n}/${d})`).toString();
      if (unevaluated(t) || looksNumeric(t) || /\bi\b/.test(t)) return null;
      const num = u => { const m = /^(-?\d+)\/(\d+)$/.exec(u); return m ? Number(m[1]) / Number(m[2]) : casValue(u); };
      if (!close(num(t), Math.sqrt(Number(n) / Number(d)), 1e-12)) return null;
      let out = prettyExact(t);
      const m = /^\((\d+)\/(\d+)\)(.+)$/.exec(out);                      // (2/9)√11 -> 2√11/9
      if (m) out = (m[1] === '1' ? '' : m[1]) + m[3] + '/' + m[2];
      return out;
    } catch (_) { return null; }
  }

  /** Constant statement a = b: true / false when it can be decided (exactly or symbolically), else null. */
  function compare(leftTokens, rightTokens, settings) {
    if ([leftTokens, rightTokens].some(t => !Array.isArray(t) || !t.length || t.length > MAX_TOKENS)) fail('unsupported');
    const L = Core.parse(leftTokens), R = Core.parse(rightTokens);
    const mark = JSON.stringify([L, R]);
    if (mark.includes('"x"')) return null;
    try {
      const a = Core.evaluate(leftTokens, settings), b = Core.evaluate(rightTokens, settings);
      if (a.rational && b.rational) return a.rational.n * b.rational.d === b.rational.n * a.rational.d;
      if (settings && settings.angle === 'deg' && (hasTrig(L) || hasTrig(R))) return null;   // the CAS works in radians
      if (!casAffordable(L) || !casAffordable(R)) return null;   // too large for the CAS: left to the ordinary engine
      const diff = CAS(`(${toCas(L)})-(${toCas(R)})`).toString();
      if (diff === '0') return true;
      if (!unevaluated(diff) && !close(a.value, b.value, 1e-9)) return false;
    } catch (e) { if (!(e instanceof MathError)) return null; throw e; }
    return null;
  }

  /** Radicals / closed forms for the real roots Core already found. Returns an array parallel to `roots` (null where no closed form). */
  function exactRoots(leftTokens, rightTokens, roots, settings) {
    const none = roots.map(() => null);
    try {
      const L = parseExpr(leftTokens, settings), R = parseExpr(rightTokens, settings);
      const sols = CAS.solve(`${toCas(L)}-${toCas(R)}`, 'x').toString();
      if (unevaluated(sols) || /_n/.test(sols) || !/^\{.*\}$/.test(sols)) return none;
      const cands = splitTop(sols.slice(1, -1)).map(t => ({t, v: casValue(t)})).filter(c => Number.isFinite(c.v) && !looksNumeric(c.t) && c.t.length <= 48);
      const simplified = t => { try { const e = CAS(`expand(${t})`).toString(); return unevaluated(e) || !close(casValue(e), casValue(t), 1e-12) ? t : e; } catch (_) { return t; } };
      return roots.map(r => { const m = cands.find(c => close(c.v, r, 1e-9)); return m ? prettyExact(simplified(m.t)) : null; });
    } catch (_) { return none; }
  }

  return Object.freeze({derivative, antiderivative, definite, limit, rewrite, quadrature, approaches, solveEquation, exactValue, exactComplexValue, sqrtRational, compare, exactRoots, casValue, splitTopList: splitTop, prettyExact});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Calculus;
