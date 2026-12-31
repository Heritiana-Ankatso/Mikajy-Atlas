/* The body of the SymPy worker. web/build_web.py puts Pyodide's two scripts above it and gives it ENGINE (engine.py) and
 * nothing else: there is no network. The runtime's files arrive from the page as bytes, and fetch() is replaced so that
 * Pyodide reads exactly those. */
'use strict';
const FILES = new Map();
self.fetch = async url => {
  const name = String(url).split('/').pop();
  if (!FILES.has(name)) throw new Error('offline: ' + name);
  return new Response(FILES.get(name), {headers: {'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'}});
};
let ask = null;
async function boot(assets) {
  for (const [name, bytes] of Object.entries(assets)) FILES.set(name, bytes);
  const py = await loadPyodide({indexURL: 'https://sympy.invalid/', createPyodideModule: _createPyodideModule,
    lockFileContents: new TextDecoder().decode(FILES.get('pyodide-lock.json'))});
  for (const wheel of ['mpmath.zip', 'sympy.zip']) py.unpackArchive(FILES.get(wheel), 'wheel');
  py.runPython(ENGINE);
  ask = py.globals.get('ask');
  FILES.clear();
}
self.onmessage = async e => {
  if (e.data.assets) {
    try { await boot(e.data.assets); self.postMessage({ready: true}); } catch (error) { self.postMessage({failed: String(error).slice(0, 300)}); }
    return;
  }
  let answer = null;
  try { answer = JSON.parse(ask(JSON.stringify(e.data.request))); } catch (_) { /* reported as no answer */ }
  self.postMessage({id: e.data.id, answer});
};
