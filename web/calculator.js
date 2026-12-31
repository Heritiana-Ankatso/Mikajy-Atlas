/* UI-facing calculation adapter. Does not know about canvas or recognition. */
const Calculator = (() => {
  'use strict';
  const Core = typeof module !== 'undefined' && module.exports ? require('./math-core.js') : MathCore;
  const Calc = typeof module !== 'undefined' && module.exports ? require('./calculus.js') : Calculus;
  const Latex = typeof module !== 'undefined' && module.exports ? require('./latex-eval.js') : LatexEval;
  const TS = typeof module !== 'undefined' && module.exports ? require('./typeset.js') : Typeset;
  const Board = typeof module !== 'undefined' && module.exports ? require('./board-core.js') : BoardCore;
  const Prob = typeof module !== 'undefined' && module.exports ? require('./prob-core.js') : ProbCore;
  const Ode = typeof module !== 'undefined' && module.exports ? require('./ode-core.js') : OdeCore;
  const SeqC = typeof module !== 'undefined' && module.exports ? require('./seq-core.js') : SeqCore;
  const Linalg = typeof module !== 'undefined' && module.exports ? require('./linalg-core.js') : LinalgCore;
  const I18 = typeof module !== 'undefined' && module.exports ? require('./i18n.js') : I18n;
  const Sym = typeof module !== 'undefined' && module.exports ? require('./sym-core.js') : SymCore;
  const textPiece = s => ({s: String(s)});
  const textOf = pieces => pieces.map(p => p.tex ? p.text : p.m ? '[' + p.m.rows.map(row => row.map(cell => textOf(cell)).join(' ')).join('; ') + ']' : p.s === undefined ? p.f.join('/') : p.sup ? '^' + (p.s.length > 1 ? '(' + p.s + ')' : p.s) : p.s).join('').replace(/⁄/g, '/');
  const niceNumber = v => {
    if (!Number.isFinite(v)) return '?';
    if (Object.is(v, -0)) v = 0;
    return String(Number(v.toPrecision(10)));
  };
  function numberPieces(result, format) {
    const {value, rational} = result;
    if (rational && format !== 'dec' && rational.d !== 1n) {
      const n = rational.n, d = rational.d, sign = n < 0n ? [textPiece('-')] : [];
      const p = n < 0n ? -n : n;
      if (p.toString().length + d.toString().length <= 28) {
        if (format === 'mixed' && p > d) {
          const whole = p / d, remain = p % d;
          return remain === 0n ? [...sign, textPiece(whole)] : [...sign, textPiece(whole), textPiece(' '), {f: [String(remain), String(d)]}];
        }
        return [...sign, {f: [String(p), String(d)]}];
      }
    }
    // An exact value is written exactly, every digit of it (2^34 is 17179869184, not ≈17179869180); only one too long to read is rounded.
    const exactDisplay = rational && Core.exactText(rational, rational.d === 1n ? 36 : 21);
    if (exactDisplay) return [textPiece(exactDisplay)];
    // Never quietly turn a numeric approximation into an exact claim. A power of ten is written ×10ⁿ: "e+30" on the board reads as Euler's e.
    const text = niceNumber(value), sci = /^(-?[\d.]+)e([+-])(\d+)$/.exec(text);
    return sci ? [textPiece('≈' + sci[1] + '×10'), {s: (sci[2] === '-' ? '-' : '') + sci[3], sup: true}] : [textPiece('≈' + text)];
  }
  /** a+bi for a complex number {re, im, eRe, eIm} (eRe/eIm: exact rationals or null); one leading ≈ when anything is approximate. */
  function complexPieces(c, format) {
    const exactAll = !!(c.eRe && c.eIm);
    const tiny = (a, b) => Math.abs(a) < 1e-12 * Math.max(1, Math.abs(b));
    const real = exactAll ? c.eIm.n === 0n : tiny(c.im, c.re), pure = exactAll ? c.eRe.n === 0n : tiny(c.re, c.im);
    if (real) return numberPieces({value: c.re, rational: c.eRe}, format);
    const out = exactAll ? [] : [textPiece('≈')];
    const part = (v, r) => exactAll ? numberPieces({value: v, rational: r}, format) : [textPiece(niceNumber(v))];
    if (!pure) out.push(...part(c.re, c.eRe));
    const negative = c.im < 0;
    out.push(textPiece(pure ? (negative ? '-' : '') : (negative ? '-' : '+')));
    const unit = exactAll ? (c.eIm.n === 1n || c.eIm.n === -1n) && c.eIm.d === 1n : Math.abs(Math.abs(c.im) - 1) < 1e-12;
    if (!unit) out.push(...part(Math.abs(c.im), exactAll ? (c.eIm.n < 0n ? {n: -c.eIm.n, d: c.eIm.d} : c.eIm) : null));
    out.push(textPiece('i'));
    return out;
  }
  /** closed-form parts {re, im, imAbs} (CAS text) -> pieces: re ± im·i, either part omitted when it is zero */
  function complexClosed(cf) {
    const tiny = v => v === '0', sum = /[^(]*[+-]/.test(cf.imAbs.replace(/\([^()]*\)/g, '')) ;
    const imag = cf.imAbs === '1' ? [textPiece('i')] : [...(sum ? [textPiece('('), ...typeset(cf.imAbs), textPiece(')')] : typeset(cf.imAbs)), textPiece(/^\d+$/.test(cf.imAbs) ? 'i' : '·i')];
    const neg = cf.im.startsWith('-') || cf.imAbs !== cf.im;
    if (tiny(cf.re)) return neg ? [textPiece('-'), ...imag] : imag;
    if (tiny(cf.im)) return typeset(cf.re);
    return [...typeset(cf.re), textPiece(neg ? '-' : '+'), ...imag];
  }
  const asComplex = r => ({re: r.re, im: r.im, eRe: r.exact ? r.exact.re : r.exactRe || null, eIm: r.exact ? r.exact.im : r.exactIm || null});
  function asResponse(pieces, value) {
    return {pieces, text: textOf(pieces), val: value};
  }
  /** CAS-style text ("(1/3)·e^x+(2/3)·e^(-2·x)", "√2/2") -> pieces: integer fractions stacked, exponents raised, and a slash that stays a slash. */
  function rich(str) {
    const out = []; let buf = '';
    const flush = () => { if (buf) { out.push(textPiece(buf.replace(/\//g, '⁄'))); buf = ''; } };
    for (let i = 0; i < str.length;) {
      const m = /^\((-?)(\d+)\/(\d+)\)/.exec(str.slice(i)) || (/[A-Za-z0-9)√π]$/.test(buf) || (!buf && out.length && /[A-Za-z0-9]$/.test(out[out.length - 1].s || '')) ? null : /^(-?)(\d+)\/(\d+)(?![\d\/])/.exec(str.slice(i)));
      if (m) { flush(); if (m[1]) out.push(textPiece('-')); out.push({f: [m[2], m[3]]}); i += m[0].length; continue; }
      if (str[i] === '^') {
        let j = i + 1, inner;
        if (str[j] === '(') { let d = 0, k = j; for (; k < str.length; k++) { if (str[k] === '(') d++; else if (str[k] === ')' && --d === 0) break; } inner = str.slice(j + 1, k); j = k + 1; }
        else { const t = /^-?[A-Za-z0-9.π]+/.exec(str.slice(j)); inner = t ? t[0] : ''; j += inner.length; }
        if (inner) { flush(); out.push({s: inner.replace(/·/g, '').replace(/\//g, '⁄'), sup: true}); i = j; continue; }
      }
      buf += str[i++];
    }
    flush();
    return out;
  }
  /** CAS-style text -> pieces drawn like paper: stacked fractions, roots with the bar over the whole radicand, raised powers (typeset.js); plain text when it cannot be parsed. */
  function typeset(str) { const t = TS.tokens(str); return t ? [{tex: t, text: str}] : rich(str); }
  /** "x=…" / "y=…": the name stays text, the right-hand side is typeset */
  function argPieces(v) { const t = piText(v); return t === '0' ? [textPiece('0')] : typeset(t); }
  function typesetEq(str) { const m = /^([a-zA-Z]\w*=)(.*)$/.exec(str); return m ? [textPiece(m[1]), ...typeset(m[2])] : typeset(str); }
  /** v as a rational multiple of π ("π/4", "-3π/4", "π", "0") when it is one to double precision (denominators up to 12), else null. Used for arg(z). */
  function piText(v) {
    if (!Number.isFinite(v)) return null;
    if (Math.abs(v) < 1e-14) return '0';
    for (let q = 1; q <= 12; q++) {
      const p = Math.round(v / Math.PI * q);
      if (p !== 0 && Math.abs(v - p * Math.PI / q) < 1e-12) {
        const g = ((a, b) => { while (b) [a, b] = [b, a % b]; return Math.abs(a); })(p, q), n = p / g, d = q / g;
        return (n < 0 ? '-' : '') + (Math.abs(n) === 1 ? '' : Math.abs(n)) + 'π' + (d === 1 ? '' : '/' + d);
      }
    }
    return null;
  }

  /* ---------- inequalities: x^2 - 4 < 0  ->  S = ]-2 ; 2[  (French lycée brackets) or (-2, 2) ---------- */
  const REL_CH = ['<', '>', '≤', '≥'];
  /** "<" followed by "=" is "≤" (the classic recogniser reads the two strokes apart) */
  function joinRel(tokens) {
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      if ((tokens[i] === '<' || tokens[i] === '>') && tokens[i + 1] === '=') { out.push(tokens[i] === '<' ? '≤' : '≥'); i++; } else out.push(tokens[i]);
    }
    return out;
  }
  function setPieces(res, settings) {
    if (res.kind === 'none') return [textPiece('S=∅')];
    if (res.kind === 'all') return [textPiece('S=ℝ')];
    const fmt = settings.fmt || 'dec', fr = settings.lang === 'fr';
    const pts = [];
    res.parts.forEach(p => [p.lo, p.hi].forEach(e => { if (e && !e.rational && e.eq && !pts.includes(e)) pts.push(e); }));
    const closed = new Map();
    if (fmt !== 'dec') {
      const groups = new Map();
      pts.forEach(e => { if (!groups.has(e.eq)) groups.set(e.eq, []); groups.get(e.eq).push(e); });
      for (const [eq, es] of groups) {
        const forms = Calc.exactRoots(eq.left, eq.right, es.map(e => e.value), settings);
        es.forEach((e, k) => { if (forms[k]) closed.set(e, forms[k]); });
      }
    }
    const end = e => closed.has(e) ? typeset(closed.get(e)) : numberPieces({value: e.value, rational: e.rational}, fmt);
    const sep = fr ? ' ; ' : ', ';
    const out = [textPiece('S=')];
    res.parts.forEach((p, i) => {
      if (i) out.push(textPiece(' ∪ '));
      if (p.lo && p.lo === p.hi) { out.push(textPiece('{'), ...end(p.lo), textPiece('}')); return; }
      out.push(textPiece(!p.lo || !p.loClosed ? (fr ? ']' : '(') : '['));
      out.push(...(p.lo ? end(p.lo) : [textPiece('-∞')]), textPiece(sep), ...(p.hi ? end(p.hi) : [textPiece(fr ? '+∞' : '∞')]));
      out.push(textPiece(!p.hi || !p.hiClosed ? (fr ? '[' : ')') : ']'));
    });
    return out;
  }
  /** a relation between two expressions: True / False for constants, the solution set for x */
  function relation(tokens, i, settings, W) {
    if (tokens.includes('=') || tokens.slice(i + 1).some(t => REL_CH.includes(t))) return null;
    const left = tokens.slice(0, i), right = tokens.slice(i + 1), op = tokens[i];
    if (!left.length || !right.length) return null;
    if (!tokens.includes('x')) {
      const a = Core.evaluate(left, settings), b = Core.evaluate(right, settings);
      let c;
      if (a.rational && b.rational) { const d = a.rational.n * b.rational.d - b.rational.n * a.rational.d; c = d > 0n ? 1 : d < 0n ? -1 : 0; }
      else { const d = a.value - b.value; c = Math.abs(d) <= 1e-12 * Math.max(1, Math.abs(a.value), Math.abs(b.value)) ? 0 : Math.sign(d); }
      const verdict = op === '<' ? c < 0 : op === '>' ? c > 0 : op === '≤' ? c <= 0 : c >= 0;
      return asResponse([textPiece(W(verdict ? 'true' : 'false'))], undefined);
    }
    return asResponse(setPieces(Core.inequality(left, op, right, settings), settings), undefined);
  }
  function compute(tokens, settings = {}, trailingEquals = false) {
    tokens = joinRel(tokens);
    if (!tokens.length) return null;
    const W = key => I18.t(settings.lang, key);   // result words follow the interface language
    const eqIndex = tokens.indexOf('=');
    const relIdx = tokens.findIndex(t => REL_CH.includes(t));
    const explicit = trailingEquals || eqIndex >= 0 || relIdx >= 0;   // the symbol itself is the question, like the = of an equation
    if (settings.mode === 'demand' && !explicit) return null;
    try {
      if (relIdx >= 0) return relation(tokens, relIdx, {...settings, domain: 'real'}, W);   // an order exists on the reals only, whatever the numbers setting
      // "x² - 5x + 6 =" asks for another way of writing it, not for a number
      const bare = tokens[tokens.length - 1] === '=' ? tokens.slice(0, -1) : tokens;
      if ((trailingEquals || bare !== tokens) && settings.domain !== 'complex' && bare.includes('x') && !bare.includes('=')) {
        const other = Calc.rewrite(bare, settings);
        if (other) {
          const excluded = other.excluded.flatMap((q, i) => [textPiece(i ? ', x≠' : ',  x≠'), ...numberPieces({value: Number(q.n) / Number(q.d), rational: q}, 'frac')]);
          return asResponse([...typeset(other.text), ...excluded], undefined);
        }
        if (bare !== tokens) return null;                                    // nothing new to say: stay silent
      }
      if (eqIndex >= 0) {
        if (tokens.indexOf('=', eqIndex + 1) >= 0) return null;
        const left = tokens.slice(0, eqIndex), right = tokens.slice(eqIndex + 1);
        // A statement about constants is True or False (4 = 2 -> False), decided exactly where possible.
        if (left.length && right.length && !tokens.includes('x')) {
          const verdict = Calc.compare(left, right, settings);
          if (verdict !== null) return asResponse([textPiece(W(verdict ? 'true' : 'false'))], undefined);
        }
        let result;
        try { result = Core.solve(left, right, settings); } catch (error) {
          // Trigonometric / periodic equations (sin x = 0 -> x = nπ, n ∈ ℤ): only answers that substitute back are shown.
          if (!(error instanceof Core.MathError) || error.code !== 'unsupported' || !tokens.includes('x') || settings.domain === 'complex') throw error;
          let periodic;
          try { periodic = Calc.solveEquation(left, right, settings); } catch (_) { throw error; }
          const pieces = [textPiece('x=')];
          periodic.solutions.forEach((t, i) => { if (i) pieces.push(textPiece(', ')); pieces.push(...typeset(t)); });
          if (periodic.periodic) pieces.push(textPiece(',  n∈ℤ'));
          return asResponse(pieces, undefined);
        }
        if (result.kind === 'croots') {
          const pieces = [textPiece('x=')];
          const fmt = settings.fmt === 'mixed' ? 'mixed' : 'frac';   // exact roots are written exactly in every format
          const realForms = Calc.exactRoots(left, right, result.roots.filter(r => Math.abs(r.im) < 1e-12 && !r.exactRe).map(r => r.re), settings);
          const realIdx = result.roots.filter(r => Math.abs(r.im) < 1e-12 && !r.exactRe);
          result.roots.forEach((r, i) => {
            if (i) pieces.push(textPiece(', '));
            // a + b√c·i with rational a: the radical is written exactly (closed-form formats only)
            const ri = realIdx.indexOf(r);
            if (ri >= 0 && realForms[ri]) { pieces.push(...typeset(realForms[ri])); return; }
            const rad = r.exactRe && !r.exactIm && r.imSq && r.imSq.n > 0n ? Calc.sqrtRational(r.imSq.n, r.imSq.d) : null;
            if (!rad) { pieces.push(...complexPieces(asComplex(r), settings.fmt || 'dec')); return; }
            if (r.exactRe.n !== 0n) pieces.push(...numberPieces({value: r.re, rational: r.exactRe}, fmt));
            pieces.push(textPiece(r.im < 0 ? '-' : r.exactRe.n !== 0n ? '+' : ''), ...typeset(rad), textPiece('·i'));
          });
          return asResponse(pieces, result.roots.length === 1 && Math.abs(result.roots[0].im) < 1e-12 ? result.roots[0].re : undefined);
        }
        if (result.kind === 'identity') return asResponse([textPiece('x∈ℝ')], undefined);
        if (result.kind === 'none') return asResponse([textPiece('S=∅')], undefined);
        const pieces = [textPiece('x=')];
        // Symbolic first: radicals / closed forms for the irrational roots, when they match the certified numeric roots.
        const closed = (settings.fmt || 'dec') !== 'dec' && result.roots.some(r => !r.rational)
          ? Calc.exactRoots(left, right, result.roots.map(r => r.value), settings) : [];
        result.roots.forEach((r, i) => {
          if (i) pieces.push(textPiece(', '));
          if (!r.rational && closed[i]) pieces.push(...typeset(closed[i]));   // an exact answer is shown alone, no decimal beside it
          else pieces.push(...numberPieces(r, settings.fmt || 'dec'));
        });
        return asResponse(pieces, result.roots[0]?.value);
      }
      if (tokens.includes('x') && !tokens.some(t => ['Σ', '∫', 'lim', '∞', '→'].includes(t))) return null;
      if (tokens.length === 1 && !trailingEquals) return null;
      if (settings.domain === 'complex') {
        const z = Core.evaluateComplex(tokens, settings);
        if (tokens.includes('arg') && !z.exact && Math.abs(z.im) < 1e-12 && piText(z.re)) return asResponse([...(!trailingEquals ? [textPiece('=')] : []), ...argPieces(z.re)], z.re);
        const eq = !trailingEquals ? [textPiece('=')] : [];
        const val = Math.abs(z.im) < 1e-12 ? z.re : undefined;
        // not exact in Q(i): the ℂ mode gives radicals exactly (√2+i, 2√2·i) whatever the decimal/fraction setting, and ≈ only when no closed form exists
        if (!z.exact) {
          const cf = Calc.exactComplexValue(tokens, z, settings);
          if (cf) return asResponse([...eq, ...complexClosed(cf)], val);
        }
        return asResponse([...eq, ...complexPieces(asComplex(z), settings.fmt || 'dec')], val);
      }
      const result = Core.evaluate(tokens, settings);
      if (tokens.includes('arg') && !result.rational && piText(result.value)) return asResponse([...(!trailingEquals ? [textPiece('=')] : []), ...argPieces(result.value)], result.value);
      // Symbolic first: an irrational value gets its closed form (√8 -> 2√2) with the decimal as a secondary reading.
      if (!result.rational && (settings.fmt || 'dec') !== 'dec') {
        const closedForm = Calc.exactValue(tokens, result.value, settings);
        if (closedForm) return asResponse([...(!trailingEquals ? [textPiece('=')] : []), ...typeset(closedForm)], result.value);
      }
      return asResponse([...(!trailingEquals ? [textPiece('=')] : []), ...numberPieces(result, settings.fmt || 'dec')], result.value);
    } catch (error) {
      if (!(error instanceof Core.MathError)) throw error;
      if (error.code === 'syntax' || !explicit) return null;
      const response = asResponse([textPiece('= ' + W(error.code === 'undefined' ? 'undefined' : 'unsupported'))], undefined);
      // an equation in x that the engines here cannot solve may be one SymPy can: the page asks it and checks the answer
      if (error.code === 'unsupported' && eqIndex >= 0 && tokens.includes('x')) {
        const request = Sym.request('solve', {l: tokens.slice(0, eqIndex), r: tokens.slice(eqIndex + 1)}, settings);
        if (request) return {...response, cas: request};
      }
      return response;
    }
  }

  /** SymPy's answer to a request, checked and written like the other answers; null when it does not pass. */
  function fromSymPy(request, answer, settings = {}) {
    const result = Sym.verify(request, answer);
    if (!result) return null;
    const format = settings.fmt || 'dec';
    if (result.kind === 'none') return asResponse([textPiece('S=∅')], undefined);
    if (result.kind === 'roots' || result.kind === 'periodic') {
      const pieces = [textPiece('x=')];
      result.roots.forEach((r, i) => {
        if (i) pieces.push(textPiece(', '));
        if (result.kind === 'roots' && (format === 'dec' || r.text.length > 48)) pieces.push(...numberPieces({value: r.value, rational: null}, 'dec'));
        else pieces.push(...typeset(r.text));
      });
      if (result.kind === 'periodic') pieces.push(textPiece(',  n∈ℤ'));
      return asResponse(pieces, result.kind === 'roots' ? result.roots[0].value : undefined);
    }
    const named = /^([a-zA-Z]\w*=)/.test(result.text);
    return asResponse([...(named || settings.trailingEquals ? [] : [textPiece('=')]), ...(named ? typesetEq(result.text) : typeset(result.text))], result.value);
  }

  /** What the recogniser's LaTeX means beyond plain arithmetic: user functions (f(x) = ..., f(3)), probability (X ~ B(n, p), P(X = 2)), differential
   *  equations (y' + 2y = e^x, y(0) = 1), matrices, modular arithmetic and congruences. `store` is the board's memory (board-core.js).
   *  Returns undefined when the reading is not for these engines (the token engine handles it), null when there is nothing to show, else a response. */
  const FUSED = {'\\left(': ['\\left', '('], '\\left[': ['\\left', '('], '\\right)': ['\\right', ')'], '\\right]': ['\\right', ')']};   // the model's fused bracket tokens

  /* ---------- calculus, as it is read from the ink (calc-ink.js for the signs, the model for the rest) ----------
   *   \\int [_ {a}] [^ {b}] f d x      \\lim _ {x \\to a} f      \\frac {d} {d x} f      -> a call to calculus.js, or null when not one of these
   * (braces around f are not needed: the reading is kept in one spelling, without braces that group nothing) */
  function calculusParts(tokens) {
    const t = tokens.slice(); while (t.length && t[t.length - 1] === '=') t.pop();
    let i = 0;
    const group = () => {                           // the inside of the {...} at i
      if (t[i] !== '{') return null;
      for (let k = i, depth = 0; k < t.length; k++) {
        if (t[k] === '{') depth++; else if (t[k] === '}' && --depth === 0) { const inside = t.slice(i + 1, k); i = k + 1; return inside; }
      }
      return null;
    };
    const variable = v => typeof v === 'string' && /^[a-df-hj-wyz]$|^x$/.test(v);                      // not e, not i
    const inX = (f, v) => v === 'x' ? f : f.includes('x') ? null : f.map(u => u === v ? 'x' : u);    // the engines know one variable, x
    if (t[0] === '\\int') {
      i = 1; let lo = null, hi = null;
      if (t[i] === '_') { i++; lo = group(); if (!lo) return null; }
      if (t[i] === '^') { i++; hi = group(); if (!hi) return null; }
      const n = t.length; if (n < i + 2 || t[n - 2] !== 'd' || !variable(t[n - 1])) return null;
      const g = inX(n === i + 2 ? ['1'] : t.slice(i, n - 2), t[n - 1]); return g && {kind: 'integral', f: g, lo, hi, v: t[n - 1]};
    }
    if (t[0] === '\\lim') {
      i = 1; if (t[i++] !== '_') return null;
      const sub = group(); if (!sub || !variable(sub[0]) || sub[1] !== '\\to' || sub.length < 3) return null;
      if (i >= t.length) return null;
      const g = inX(t.slice(i), sub[0]); return g && {kind: 'limit', f: g, at: sub.slice(2), v: sub[0]};
    }
    if (t[0] === '\\frac') {
      i = 1; const top = group(), bottom = top && group();
      if (!bottom || top.join('') !== 'd' || bottom.length !== 2 || bottom[0] !== 'd' || !variable(bottom[1]) || i >= t.length) return null;
      const g = inX(t.slice(i), bottom[1]); return g && {kind: 'derivative', f: g, v: bottom[1]};
    }
    return null;
  }
  /** pieces for a value the CAS returned: an exact fraction stays one, otherwise its closed form; ≈ when the CAS only found a number, or in decimal mode */
  function calcValue(r, settings) {
    if (r.text === '∞' || r.text === '-∞') return [textPiece(r.text)];
    if (/\d\.\d/.test(r.text)) return [textPiece('≈' + niceNumber(r.value))];
    const m = /^(-?\d{1,15})(?:\/(\d{1,15}))?$/.exec(r.text);
    if (m) return numberPieces({value: r.value, rational: {n: BigInt(m[1]), d: BigInt(m[2] || 1)}}, settings.fmt || 'dec');
    if ((settings.fmt || 'dec') === 'dec') return [textPiece('≈' + niceNumber(r.value))];
    return typeset(r.text);
  }
  /** F(hi) − F(lo) worked out by the exact engine from the antiderivative's text, so that ∫₀¹x² is 1/3 and not ≈0.333…; null unless it agrees
   * with the value the quadrature certified and has an exact form. */
  function exactDefinite(f, lo, hi, value, settings) {
    try {
      const text = Calc.antiderivative(f, settings).text.slice(0, -2);
      const F = text.match(/\d+(\.\d+)?|sin|cos|tan|ln|log|√|π|e|x|[-+*\/^()·]|./g).map(u => u === '·' ? '*' : u);
      if (!F.every(u => /^(\d+(\.\d+)?|sin|cos|tan|ln|log|√|π|e|x|[-+*\/^()])$/.test(u))) return null;
      const at = bound => F.flatMap(u => u === 'x' ? ['(', ...bound, ')'] : [u]);
      const tokens = ['(', ...at(hi), ')', '-', '(', ...at(lo), ')'], r = Core.evaluate(tokens, {...settings, angle: 'rad'});
      if (!(Math.abs(r.value - value) <= 1e-9 * (1 + Math.abs(value)))) return null;
      if (r.rational) return numberPieces(r, settings.fmt || 'dec');
      const closed = (settings.fmt || 'dec') !== 'dec' && Calc.exactValue(tokens, r.value, settings);
      return closed ? typeset(closed) : null;
    } catch (_) { return null; }
  }
  const infinite = u => ({'\\infty': 'inf', '+ \\infty': 'inf', '- \\infty': '-inf'})[u.join(' ')];
  function calculus(c, settings, st) {
    const math = u => SeqC.toMathTokens(Board.expand(u, st), {});
    const eq = [textPiece('=')], named = text => c.v === 'x' ? text : text.replace(/\bx\b/g, c.v);   // the answer is in the variable that was written
    if (c.kind === 'derivative') return asResponse([...eq, ...typeset(named(Calc.derivative(math(c.f), settings).text))], undefined);
    if (c.kind === 'limit') {
      const r = Calc.limit(math(c.f), infinite(c.at) || math(c.at), settings);
      return asResponse([...eq, ...calcValue(r, settings)], Number.isFinite(r.value) ? r.value : undefined);
    }
    if (!c.lo && !c.hi) {                                                          // an antiderivative: "…+C"
      const text = Calc.antiderivative(math(c.f), settings).text;
      return asResponse([...eq, ...typeset(named(text.slice(0, -2))), textPiece('+C')], undefined);
    }
    if (!c.lo || !c.hi) throw Object.assign(new Error('bounds'), {code: 'unsupported'});
    const value = u => infinite(u) ? (infinite(u) === 'inf' ? Infinity : -Infinity) : Core.evaluate(math(u), {...settings, angle: 'rad'}).value;
    const bound = u => infinite(u) || math(u);
    const lo = value(c.lo), hi = value(c.hi);
    if (lo === hi) return asResponse([...eq, textPiece('0')], 0);
    const flip = lo > hi;                                                          // ∫ from b to a is minus ∫ from a to b
    const r = Calc.definite(math(c.f), bound(flip ? c.hi : c.lo), bound(flip ? c.lo : c.hi), settings);
    const exact = Number.isFinite(lo) && Number.isFinite(hi) && exactDefinite(math(c.f), math(c.lo), math(c.hi), flip ? -r.value : r.value, settings);
    if (exact) return asResponse([...eq, ...exact], flip ? -r.value : r.value);
    if (!flip) return asResponse([...eq, ...calcValue(r, settings)], r.value);
    const text = r.text.startsWith('-') ? r.text.slice(1) : /^[\w./]+$/.test(r.text) ? '-' + r.text : '-(' + r.text + ')';
    return asResponse([...eq, ...calcValue({text, value: -r.value}, settings)], -r.value);
  }

  function computeLatex(tokens, settings = {}, trailingEquals = false, store) {
    tokens = tokens.flatMap(t => FUSED[t] || [t]);
    const st = store || Board.empty();
    const W = key => I18.t(settings.lang, key);
    const explicit = trailingEquals || tokens[tokens.length - 1] === '=';
    const fail = error => {
      const code = error && error.code;
      if (!code || code === 'syntax' || !explicit) return null;
      const response = asResponse([textPiece('= ' + W(code === 'undefined' ? 'undefined' : 'unsupported'))], undefined);
      if (code === 'unsupported' && Ode.applies(tokens)) {            // a differential equation beyond OdeCore: ask SymPy
        try { return {...response, cas: Sym.odeRequest(Ode.parse(Ode.prepare(tokens)))}; } catch (_) { /* not readable as one */ }
      }
      return response;
    };
    const eq = [...(!trailingEquals && tokens[tokens.length - 1] !== '=' ? [textPiece('=')] : [])];
    try {
      const sum = calculusParts(tokens);
      if (sum) {                                                                       // the sign itself asks for the answer, like an inequality's
        try { return calculus(sum, {...settings, domain: 'real'}, st); }
        catch (error) { return error && (error.code || error.unsupported) ? asResponse([textPiece('= ' + W('unsupported'))], undefined) : null; }
      }
      if (tokens[0] === '\\int' || tokens[0] === '\\lim') return null;
      if (Board.parseStatement(tokens)) return null;                                   // f(x) = ... and X ~ B(...) only declare
      if (tokens.includes('\\arg') || tokens.includes('\\overline')) {                  // conjugate and argument go through the token engine (ℂ mode gives the full answer)
        if (settings.mode === 'demand' && !explicit) return null;
        let math; try { math = SeqC.toMathTokens(Board.expand(tokens, st), {complex: settings.domain === 'complex'}); } catch (e) { return fail(e.unsupported ? {code: 'unsupported'} : e); }
        return compute(math, settings, trailingEquals);
      }
      if (Ode.applies(tokens)) {
        if (settings.mode === 'demand' && !explicit) return null;
        const sol = Ode.solve(tokens).text;
        return asResponse(typesetEq(/C2/.test(sol) ? sol : sol.replace(/\bC1\b/g, 'C')), undefined);   // one arbitrary constant is written C; two keep their numbers
      }
      if (Prob.applies(tokens)) {
        if (settings.mode === 'demand' && !explicit) return null;
        const r = Prob.evaluate(tokens, st), fmt = settings.fmt || 'dec';
        if (r.kind === 'int') return asResponse([...eq, textPiece(String(r.n))], Number(r.n));
        const asQ = q => numberPieces({value: Number(q.n) / Number(q.d), rational: {n: q.n, d: q.d}}, fmt);
        if (r.kind === 'q') return asResponse([...eq, ...asQ(r.q)], Number(r.q.n) / Number(r.q.d));
        const v = Prob.value(r.v);
        if (Prob.isApprox(r.v)) return asResponse([...eq, textPiece('≈' + niceNumber(v))], v);
        if (r.v.c.n === 0n) return asResponse([...eq, ...asQ(r.v.q)], v);
        return asResponse([...eq, ...typeset(Prob.valText(r.v))], v);
      }
      if (Board.usesDefs(tokens, st)) {                                                // f(3), f(g(2)): expand, then the ordinary engines
        if (settings.mode === 'demand' && !explicit) return null;
        let math;
        try { math = SeqC.toMathTokens(Board.expand(tokens, st), {complex: settings.domain === 'complex'}); } catch (e) { return fail(e.unsupported ? {code: 'unsupported'} : e); }
        return compute(math, settings, trailingEquals);
      }
      if (!Latex.applies(tokens)) return undefined;
      if (settings.mode === 'demand' && !explicit) return null;
      const r = Latex.evaluate(tokens);
      const eq2 = !(explicit && trailingEquals) && !tokens.includes('\\equiv') ? [textPiece('=')] : [];
      switch (r.kind) {
        case 'scalar': return asResponse([...eq2, ...numberPieces({value: Number(r.q.n) / Number(r.q.d), rational: r.q}, settings.fmt || 'dec')], Number(r.q.n) / Number(r.q.d));
        case 'matrix': return asResponse([...eq2, {m: {br: '[', rows: r.rows.map(row => row.map(q => numberPieces({value: Number(q.n) / Number(q.d), rational: q}, settings.fmt || 'frac')))}}], undefined);
        case 'bool': return asResponse([textPiece(W(r.value ? 'true' : 'false'))], undefined);
        case 'congruence': return asResponse([textPiece(`x≡${r.r} (mod ${r.m})`)], undefined);
        case 'all': return asResponse([textPiece('x∈ℤ')], undefined);
        case 'none': return asResponse([textPiece('S=∅')], undefined);
        default: return null;
      }
    } catch (error) { return fail(error); }
  }
  return Object.freeze({compute, computeLatex, fromSymPy, numberPieces});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Calculator;
