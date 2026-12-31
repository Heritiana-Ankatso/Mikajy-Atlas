/* Handwritten calculus the stroke model has no symbols for. It reads digits, letters and fractions, but not the integral sign, the arrow of a
 * limit or infinity, so those are found here from the ink's shape and layout; the model then reads each part (bounds, integrand, point, body) on
 * its own, and the parts are put together as LaTeX tokens for calculator.js:
 *   \\int _ { a } ^ { b } f d x        \\lim _ { x \\to a } f        (d/dx is read by the model itself)
 * Pure: no DOM, no model. Strokes are arrays of [x, y] points; the caller supplies the function that reads a group of them. */
const CalcInk = (() => {
  'use strict';
  const Nets = typeof module !== 'undefined' && module.exports ? require('./calc-ink-research.js') : INK_NETS;
  const box = s => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of s) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } return {x0, y0, x1, y1, w: x1 - x0, h: y1 - y0}; };
  const median = a => { a = a.slice().sort((p, q) => p - q); return a.length ? a[a.length >> 1] : 0; };
  /** n points evenly spaced along a stroke */
  function resample(s, n = 32) {
    const d = [0]; for (let i = 1; i < s.length; i++) d.push(d[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
    const L = d[d.length - 1], out = [];
    for (let k = 0, j = 0; k < n; k++) {
      const u = L * k / (n - 1); while (j < s.length - 2 && d[j + 1] < u) j++;
      const span = d[j + 1] - d[j], f = span > 0 ? (u - d[j]) / span : 0, b = s[j + 1] || s[j];
      out.push([s[j][0] + f * (b[0] - s[j][0]), s[j][1] + f * (b[1] - s[j][1])]);
    }
    return out;
  }
  /** What the integral classifier sees of stroke i, or null for a stroke that cannot be one (too short beside the others, or wider than tall):
   * its path from the top end, centred and measured in its own height, then its proportions. */
  function features(strokes, i, boxes = strokes.map(box)) {
    const b = boxes[i], others = boxes.filter((_, k) => k !== i).map(o => Math.max(o.h, o.w * .7));
    const unit = median(others) || b.h / 2.5;
    if (strokes[i].length < 6 || b.h < 1.4 * unit || b.h < b.w) return null;
    let p = resample(strokes[i], 24); if (p[0][1] > p[p.length - 1][1]) p = p.reverse();
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, f = [];
    for (const q of p) f.push((q[0] - cx) / b.h * 3, (q[1] - cy) / b.h * 3);
    f.push(Math.min(4, b.h / Math.max(1, b.w)) - 2, Math.min(5, b.h / unit) - 2.5);
    return f;
  }
  const unionBox = (boxes, ids) => { const u = ids.map(i => boxes[i]); const x0 = Math.min(...u.map(o => o.x0)), y0 = Math.min(...u.map(o => o.y0)), x1 = Math.max(...u.map(o => o.x1)), y1 = Math.max(...u.map(o => o.y1)); return {x0, y0, x1, y1, w: x1 - x0, h: y1 - y0}; };
  const cx = b => (b.x0 + b.x1) / 2, cy = b => (b.y0 + b.y1) / 2;
  const flat = b => b.w > 0 && b.h <= .3 * b.w;
  /** the size of an ordinary character among these strokes */
  const unitOf = boxes => median(boxes.filter(b => !flat(b)).map(b => Math.max(b.h, b.w * .7)).filter(v => v > 4)) || 30;

  /** one hidden layer: the outputs of network N for the inputs f */
  function outputs(N, f) {
    const hidden = N.b1.map((bias, h) => { let a = bias; const w = N.w1[h]; for (let k = 0; k < f.length; k++) a += w[k] * f[k]; return Math.tanh(a); });
    const bias = [].concat(N.b2), rows = Array.isArray(N.w2[0]) ? N.w2 : [N.w2];
    return rows.map((w, o) => hidden.reduce((a, v, h) => a + w[h] * v, bias[o]));
  }
  const isSign = f => outputs(Nets.integral, f)[0] > .4;            // log-odds: a little better than even

  /** A group of strokes as the symbol network sees it: a 16×16 picture of the ink, its aspect and its number of strokes. */
  function raster(strokes) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of strokes) for (const p of s) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const N = 16, k = (N - 2) / Math.max(x1 - x0, y1 - y0, 1), ox = (N - 1) / 2 - k * (x0 + x1) / 2, oy = (N - 1) / 2 - k * (y0 + y1) / 2, g = new Array(N * N + 2).fill(0);
    const dot = (x, y) => {
      const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
      for (const [a, b, w] of [[i, j, (1 - fx) * (1 - fy)], [i + 1, j, fx * (1 - fy)], [i, j + 1, (1 - fx) * fy], [i + 1, j + 1, fx * fy]])
        if (a >= 0 && a < N && b >= 0 && b < N) g[b * N + a] = Math.max(g[b * N + a], Math.min(1, w * 2));
    };
    for (const s of strokes) for (let i = 0; i < s.length; i++) {
      const a = s[i], b = s[i + 1] || a, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * k * 2));
      for (let t = 0; t < n; t++) dot(ox + k * (a[0] + (b[0] - a[0]) * t / n), oy + k * (a[1] + (b[1] - a[1]) * t / n));
    }
    g[N * N] = Math.log((x1 - x0 + 1) / (y1 - y0 + 1)) / 2; g[N * N + 1] = strokes.length / 3;
    return g;
  }
  /** -> probabilities that the strokes are, together, {arrow, infinity} */
  function symbol(strokes) {
    const z = outputs(Nets.symbol, raster(strokes)), top = Math.max(...z), e = z.map(v => Math.exp(v - top)), sum = e[0] + e[1] + e[2];
    return {arrow: e[1] / sum, infinity: e[2] / sum};
  }

  /** Indices of the strokes that are integral signs, left to right. */
  function integrals(strokes) {
    const boxes = strokes.map(box), out = [];
    strokes.forEach((s, i) => {
      const f = features(strokes, i, boxes); if (!f || !isSign(f)) return;
      const b = boxes[i];
      // an f is the same long S with a bar through its middle
      if (boxes.some((o, k) => k !== i && flat(o) && o.x0 < cx(b) && o.x1 > cx(b) && cy(o) > b.y0 + .2 * b.h && cy(o) < b.y1 - .2 * b.h && o.w < 1.3 * b.w + 6)) return;
      out.push(i);
    });
    return out.sort((i, j) => boxes[i].x0 - boxes[j].x0);
  }

  const isInfinity = s => { const b = box(s); return b.w > 1.15 * b.h && symbol([s]).infinity > .25; };   // only asked where a number is expected
  /** Arrows "→" among the strokes, each one stroke, or a level shaft with the one or two strokes of its head at the right end. -> [[indices]] */
  function arrows(strokes) {
    const boxes = strokes.map(box), unit = unitOf(boxes), cands = [];
    boxes.forEach((s, i) => {
      if (s.w >= .35 * unit && s.w > .8 * s.h) cands.push([i]);
      if (!(s.w >= .35 * unit && s.h <= .45 * s.w)) return;
      const near = boxes.map((_, k) => k).filter(k => k !== i && Math.abs(cx(boxes[k]) - s.x1) < .5 * unit && boxes[k].x0 > s.x0 + .3 * s.w && Math.abs(cy(boxes[k]) - cy(s)) < .55 * unit && boxes[k].h < 1.4 * unit)
        .sort((a, c) => Math.abs(boxes[a].x1 - s.x1) - Math.abs(boxes[c].x1 - s.x1));
      if (near.length) cands.push([i, near[0]]);
      if (near.length > 1) cands.push([i, near[0], near[1]]);
    });
    const scored = cands.map(ids => ({ids, b: unionBox(boxes, ids)})).filter(o => o.b.w > .8 * o.b.h && o.b.h < 1.6 * unit)
      .map(o => ({ids: o.ids, p: symbol(o.ids.slice().sort((a, b) => a - b).map(i => strokes[i])).arrow})).filter(o => o.p > .6).sort((a, b) => b.p + .2 * b.ids.length - a.p - .2 * a.ids.length);   // a head drawn apart belongs to its shaft
    const used = new Set(), out = [];
    for (const o of scored) if (!o.ids.some(i => used.has(i))) { o.ids.forEach(i => used.add(i)); out.push(o.ids); }
    return out;
  }

  /** ∫ with its bounds and what follows it. Returns null unless there is a sign with something to its right. */
  function integralPlan(strokes) {
    const boxes = strokes.map(box), signs = integrals(strokes);
    if (!signs.length) return null;
    const sign = signs[0], S = boxes[sign], unit = unitOf(boxes.filter((_, i) => i !== sign));
    const rest = strokes.map((_, i) => i).filter(i => i !== sign);
    if (!rest.length || rest.some(i => cx(boxes[i]) < S.x0 - .9 * S.h)) return null;           // an integral sign opens the line
    const inBody = new Set();
    for (const i of rest) {                                                                    // a fraction after the sign: all of it is integrand
      const b = boxes[i];
      if (flat(b) && b.w > 1.2 * unit && b.x0 > cx(S) && cy(b) > S.y0 + .25 * S.h && cy(b) < S.y1 - .2 * S.h)
        rest.forEach(k => { if (cx(boxes[k]) > b.x0 - 4 && cx(boxes[k]) < b.x1 + 4) inBody.add(k); });
    }
    const bound = (zone) => {
      const got = [], cands = rest.filter(i => !inBody.has(i) && zone(boxes[i])).sort((i, j) => boxes[i].x0 - boxes[j].x0);
      let edge = S.x1 + Math.max(unit, .28 * S.h);
      for (const i of cands) if (boxes[i].x0 <= edge) { got.push(i); edge = Math.max(edge, boxes[i].x1 + .5 * unit); }
      return got;
    };
    const upper = bound(b => cy(b) < S.y0 + .24 * S.h && b.h < .6 * S.h), lower = bound(b => cy(b) > S.y1 - .24 * S.h && b.h < .6 * S.h);
    const body = rest.filter(i => !upper.includes(i) && !lower.includes(i));
    return body.length ? {kind: 'int', sign, lower, upper, body} : null;
  }

  /** "lim" with "x → a" written under it, then the expression. */
  function limitPlan(strokes) {
    const boxes = strokes.map(box), all = strokes.map((_, i) => i);
    for (const arrow of arrows(strokes)) {
      const A = unionBox(boxes, arrow), others = all.filter(i => !arrow.includes(i)), unit = unitOf(others.map(i => boxes[i]));
      const level = i => Math.abs(cy(boxes[i]) - cy(A)) < .85 * unit && boxes[i].h < 1.8 * unit, reach = Math.max(1.1 * unit, A.w);
      // the variable: the one character just left of the arrow (all its strokes overlap across)
      const near = others.filter(i => level(i) && cx(boxes[i]) < A.x0 + .1 * A.w && boxes[i].x1 > A.x0 - 1.3 * reach).sort((i, j) => boxes[j].x1 - boxes[i].x1);
      if (!near.length) continue;
      const first = boxes[near[0]];
      const variable = near.filter(i => Math.min(boxes[i].x1, first.x1) - Math.max(boxes[i].x0, first.x0) > .3 * Math.min(boxes[i].w, first.w));
      if (!variable.length) variable.push(near[0]);
      // the point: what follows the arrow on its level; a bar with ink above and below it is the body's fraction, not part of the point
      const fraction = i => flat(boxes[i]) && boxes[i].w > .5 * unit && others.some(k => cx(boxes[k]) > boxes[i].x0 && cx(boxes[k]) < boxes[i].x1 && cy(boxes[k]) < boxes[i].y0 - .15 * unit)
        && others.some(k => cx(boxes[k]) > boxes[i].x0 && cx(boxes[k]) < boxes[i].x1 && cy(boxes[k]) > boxes[i].y1 + .15 * unit);
      const after = others.filter(i => cx(boxes[i]) > A.x1 - .1 * A.w && level(i) && cy(boxes[i]) > A.y0 - .45 * unit).sort((i, j) => boxes[i].x0 - boxes[j].x0);
      const point = []; let edge = A.x1;
      const small = unionBox(boxes, variable);
      for (const i of after) {                                                  // the body is written larger and reaches higher than what is under "lim"
        if (boxes[i].x0 - edge > (point.length ? .8 * unit : reach) || fraction(i) || boxes[i].y0 < A.y0 - 1.3 * Math.max(small.h, .7 * unit)) break;
        point.push(i); edge = Math.max(edge, boxes[i].x1);
      }
      if (!point.length) continue;
      const sub = unionBox(boxes, [...variable, ...arrow, ...point]);
      const above = others.filter(i => !variable.includes(i) && !point.includes(i));
      // "lim" sits above the start of what is written under it, often reaching well to its left
      const lim = above.filter(i => cy(boxes[i]) < cy(A) - .3 * unit && boxes[i].y1 < cy(A) + .5 * unit && cx(boxes[i]) <= sub.x0 + .75 * sub.w && !fraction(i));
      if (!lim.length || above.some(i => !lim.includes(i) && cx(boxes[i]) < sub.x0)) continue;
      const top = unionBox(boxes, lim);
      if (top.w < .5 * unit) continue;
      const rest = above.filter(i => !lim.includes(i)).sort((i, j) => boxes[i].x0 - boxes[j].x0);
      while (rest.length && boxes[rest[0]].x0 - top.x1 < .2 * unit && boxes[rest[0]].x0 < sub.x1 - .5 * unit && boxes[rest[0]].y1 < sub.y0 + .3 * unit && boxes[rest[0]].h < 1.3 * top.h && !fraction(rest[0])) lim.push(rest.shift());
      return {kind: 'lim', word: lim, variable, arrow, point, body: rest};
    }
    return null;
  }
  const plan = strokes => strokes.length < 3 ? null : limitPlan(strokes) || integralPlan(strokes);

  const braced = t => ['{', ...t, '}'];
  const oneLetter = t => t.length === 1 && /^[a-z]$/.test(t[0]);
  /* what a limit can be taken at: a number, a constant, ∞ or a letter, perhaps signed or a fraction of these; anything else was not "x → a" */
  const isPoint = t => /^([-+] )?([0-9](?: [0-9.])*|\\pi|\\infty|[a-z]|\\frac \{ [0-9a-z\\pi ]+ \} \{ [0-9a-z\\pi ]+ \})$/.test(t.join(' '));
  /* "lim" as the model reads it: a few letters (it has never seen the word, so any of its letters will do), no digits or signs */
  const isLim = t => { const s = t.filter(u => !['_', '^', '{', '}'].includes(u)); return s.length > 0 && s.length <= 4 && s.every(u => /^([a-zA-Z]|\\ln)$/.test(u)) && s.some(u => /^([imIM]|\\ln)$/.test(u)); };
  const rename = (tokens, v) => v === 'x' ? tokens : tokens.includes('x') ? null : tokens.map(t => t === v ? 'x' : t);

  /* A bound or a point is a constant, and a character read on its own is easily taken for a letter of the same shape: a round letter is a zero,
   * a lone bar is a one, and otherwise the likeliest digit, π or e among the runners-up is preferred to a letter the engines cannot use. */
  const LOOKALIKE = {O: '0', o: '0', D: '0', Q: '0', l: '1', I: '1', '|': '1'};
  function asConstant(t) {
    if (t.length !== 1 || /^([0-9]|\\pi|\\infty|e)$/.test(t[0])) return t;
    if (LOOKALIKE[t[0]]) return [LOOKALIKE[t[0]]];
    const better = ((t.alts && t.alts[0]) || []).find(a => a.p > .02 && /^([0-9]|\\pi|e)$/.test(a.t));
    return better ? [better.t] : t;
  }
  /** The integrand and its "d x", as the model read them; the x of "dx" is often taken for ×, and a d is accepted from the runners-up. */
  function differential(body) {
    const t = body.slice(), n = t.length, alts = body.alts || [];
    if (n < 2) return null;
    if (t[n - 1] === '\\times' || t[n - 1] === 'X') t[n - 1] = 'x';
    if (t[n - 2] !== 'd' && (alts[n - 2] || []).some(a => a.t === 'd' && a.p > .05)) t[n - 2] = 'd';
    return t[n - 2] === 'd' && /^[a-ce-z]$/.test(t[n - 1]) ? t : null;
  }

  /** Reads each part of a plan with `run(strokes) -> Promise<tokens, with .alts per token>` and puts them together. null when the parts do not
   * make sense as calculus, so that the line is then read the ordinary way. */
  async function read(strokes, p, run) {
    const take = ids => { const s = ids.slice().sort((i, j) => i - j).map(i => strokes[i]); return run(s); };
    const value = async ids => {                                     // a bound or the point of a limit; ∞ with its sign is told by its shape
      const inf = ids.filter(i => isInfinity(strokes[i]));
      if (!inf.length) return ids.length ? asConstant(await take(ids)) : [];
      if (inf.length > 1) return null;
      const sign = ids.filter(i => i !== inf[0]);
      if (!sign.length) return ['\\infty'];
      if (sign.length === 1 && flat(box(strokes[sign[0]]))) return ['-', '\\infty'];
      return sign.length === 2 ? ['+', '\\infty'] : null;
    };
    if (p.kind === 'int') {
      const body = differential(await take(p.body)); if (!body) return null;                                   // without "dx" it is not (yet) an integral
      const n = body.length;
      const lower = await value(p.lower), upper = await value(p.upper);
      if (!lower || !upper) return null;
      const f = rename(body.slice(0, -2), body[n - 1]); if (!f) return null;
      return ['\\int', ...(lower.length ? ['_', ...braced(lower)] : []), ...(upper.length ? ['^', ...braced(upper)] : []), ...f, 'd', 'x'];
    }
    const read1 = await take(p.variable), variable = read1.map(t => /^[A-Z]$/.test(t) ? t.toLowerCase() : t), point = await value(p.point);
    if (!oneLetter(variable) || !point || !isPoint(point) || !p.body.length || !isLim(await take(p.word))) return null;
    const body = await take(p.body), f = rename(body, variable[0]);
    return f ? ['\\lim', '_', '{', 'x', '\\to', ...point, '}', ...f] : null;
  }
  return Object.freeze({box, resample, features, raster, symbol, integrals, isInfinity, arrows, plan, read});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CalcInk;
