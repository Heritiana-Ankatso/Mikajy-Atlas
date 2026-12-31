# Third-party notices

What is **inside the shipped app** (the APK):

| Component | Licence | Notes |
|-----------|---------|-------|
| First-party Mikajy Atlas application code (excluding the vendored libraries, model weights and font) | PolyForm Noncommercial 1.0.0 (see [LICENSE](LICENSE)); original Mikajy has MIT code on `main` as of 2026-11-09, while its released `v5.0` source was GPL-3.0-or-later | Written for the project; see [docs/LICENSING.md](docs/LICENSING.md) for distribution and model restrictions |
| Caveat font, subset in `web/fonts/hand.woff2` | SIL Open Font License 1.1 — [licenses/OFL-Caveat.txt](licenses/OFL-Caveat.txt) | © 2014 The Caveat Project Authors. The licence text must travel with the font |
| CNN weights `web/model/model4.f16.json` | Own work, trained as described in [docs/LICENSING.md](docs/LICENSING.md) | Training-data provenance is documented there |
| Research weights (stroke-sequence model, any `*-research*` model file) | CC BY-NC-SA 4.0 | Trained on the datasets in the register of [docs/FREE.md](docs/FREE.md); credit those datasets, non-commercial use only |
| Nerdamer 2.1.0 CAS, `web/vendor/nerdamer.js` (698 KB, with decimal.js 10.6.0 bundled inside) | Apache-2.0 ([licenses/Apache-2.0-nerdamer.txt](licenses/Apache-2.0-nerdamer.txt)); decimal.js: MIT ([licenses/MIT-decimal.js.txt](licenses/MIT-decimal.js.txt)) | © Martin Donk and contributors; © Michael Mclaughlin. Unmodified build from npm (`nerdamer@2.1.0`, `dist/bundle.js`, sha256 ce269e0d…5b2f). Used only through `web/calculus.js`, whose answers are audited numerically |
| Pyodide 314.0.8 (`pyodide.asm.wasm`, `pyodide.js`, `pyodide.asm.mjs`, `pyodide-lock.json`; about 11 MB unpacked) | MPL-2.0 ([licenses/MPL-2.0-pyodide.txt](licenses/MPL-2.0-pyodide.txt)) | © Pyodide contributors. From the npm package `pyodide@314.0.8`, pinned by SHA-256 in `scripts/fetch_sympy.py`; the only change is removing the `export` line so the script runs in a classic worker. Source: https://github.com/pyodide/pyodide |
| CPython 3.14, compiled into Pyodide's runtime and `python_stdlib.zip`, with the C libraries Pyodide links into it | PSF-2.0 ([licenses/PSF-2.0-cpython.txt](licenses/PSF-2.0-cpython.txt)) | © Python Software Foundation |
| SymPy 1.14.0 (`sympy.zip`, 4.1 MB, its test suites left out) | BSD-3-Clause ([licenses/BSD-3-sympy.txt](licenses/BSD-3-sympy.txt)) | © SymPy Development Team. Wheel from PyPI, pinned by SHA-256. Its answers are checked numerically by `web/sym-core.js` before they are shown |
| mpmath 1.3.0 (`mpmath.zip`, 0.4 MB, its tests left out) | BSD-3-Clause ([licenses/BSD-3-mpmath.txt](licenses/BSD-3-mpmath.txt)) | © Fredrik Johansson and contributors. Wheel from PyPI, pinned by SHA-256 |
| Android platform classes | Apache-2.0 (Android Open Source Project) | Linked at build time through `android.jar`; no third-party library is bundled |

The app's runtime dependencies are the vendored Nerdamer bundle and the SymPy runtime above. The latter is not committed: `scripts/fetch_sympy.py` downloads it at build time and refuses anything whose SHA-256 differs from the pinned value (no `npm install`, no CDN at run time, no SDK, no Java library).

Training data credits: **MathWriting** © Google LLC, CC BY-NC-SA 4.0; mathematical expressions in its labels from **Wikipedia** contributors, CC BY-SA 4.0.

Used only to build, test or train (never shipped): Node.js (MIT), Playwright (Apache-2.0), JAX and Optax (Apache-2.0),
NumPy, SciPy and scikit-image (BSD-3-Clause), OpenCV (Apache-2.0), Pillow (HPND), fontTools (MIT).
