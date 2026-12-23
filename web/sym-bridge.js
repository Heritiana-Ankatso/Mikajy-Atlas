/* Page side of the SymPy worker. Nothing is loaded until the first question SymPy is needed for: then the runtime is read
 * from the APK's assets through the Android bridge, the worker starts, and it stays for the rest of the session. */
const SymBridge = (() => {
  'use strict';
  const FILES = ['pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json', 'mpmath.zip', 'sympy.zip'];
  const BOOT_MS = 90000, ANSWER_MS = 30000;
  const script = document.getElementById('sym');
  const answers = new Map(), waiting = new Map(), queue = [];
  let worker = null, ready = false, dead = false, current = null, timer = 0, nextId = 0;

  /** Where the runtime's bytes come from: the app's bridge, or (browser tests) window.MikajyMathAsset(name, offset). */
  const reader = () => window.Android && typeof Android.mathAsset === 'function' ? (n, o) => Android.mathAsset(n, o) : window.MikajyMathAsset || null;
  const available = () => !!script && !dead && !!reader() && typeof WebAssembly === 'object';
  const key = request => JSON.stringify(request);
  /** The answer already known for this request: an object, null when SymPy had none, undefined when not asked yet. */
  const peek = request => answers.get(key(request));

  async function read(name) {
    const read1 = reader(), chunks = [];
    let length = 0;
    for (;;) {
      const text = await read1(name, length);
      if (!text) break;
      const raw = atob(text), bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      chunks.push(bytes); length += bytes.length;
      await new Promise(resolve => setTimeout(resolve));          // let the pen keep drawing between chunks
    }
    if (!length) throw new Error('missing ' + name);
    const all = new Uint8Array(length);
    chunks.reduce((at, c) => (all.set(c, at), at + c.length), 0);
    return all;
  }

  function settle(k, answer) {
    answers.set(k, answer && answer.ok ? answer : null);
    if (answers.size > 200) answers.delete(answers.keys().next().value);
    const w = waiting.get(k);
    if (w) { waiting.delete(k); w.resolve(answers.get(k)); }
  }
  function stop() {
    clearTimeout(timer);
    if (worker) { worker.terminate(); worker = null; }
    ready = false;
  }
  function fail() {                                               // the runtime cannot start here: stop offering it
    stop(); dead = true; current = null; queue.length = 0;
    for (const k of [...waiting.keys()]) settle(k, null);
  }
  function pump() {
    if (!ready || current || !queue.length) return;
    const k = queue.shift();
    current = {id: ++nextId, k};
    timer = setTimeout(() => {                                    // Python cannot be interrupted: give up and start again
      settle(current.k, null); current = null; stop();
      if (queue.length) boot();
    }, ANSWER_MS);
    worker.postMessage({id: current.id, request: waiting.get(k).request});
  }
  async function boot() {
    if (worker || dead) return;
    try {
      const url = URL.createObjectURL(new Blob([script.textContent], {type: 'text/javascript'}));
      const mine = worker = new Worker(url);
      timer = setTimeout(fail, BOOT_MS);
      mine.onerror = fail;
      mine.onmessage = e => {
        if (e.data.failed) { fail(); return; }
        if (e.data.ready) { URL.revokeObjectURL(url); clearTimeout(timer); ready = true; pump(); return; }
        if (!current || e.data.id !== current.id) return;
        clearTimeout(timer); settle(current.k, e.data.answer); current = null; pump();
      };
      const assets = {};
      for (const name of FILES) assets[name] = await read(name);
      if (worker === mine) mine.postMessage({assets}, Object.values(assets).map(a => a.buffer));
    } catch (_) { fail(); }
  }
  /** -> Promise of the answer (null when there is none). The same question is asked once. */
  function ask(request) {
    const k = key(request);
    if (answers.has(k)) return Promise.resolve(answers.get(k));
    if (waiting.has(k)) return waiting.get(k).promise;
    if (!available()) return Promise.resolve(null);
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    waiting.set(k, {promise, resolve, request});
    queue.push(k); boot(); pump();
    return promise;
  }
  return Object.freeze({available, peek, ask});
})();
