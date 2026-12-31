#!/usr/bin/env python3
"""Fetch the pinned SymPy runtime the app bundles (Pyodide, SymPy, mpmath), check every file against its SHA-256,
and write what the APK needs into android/assets/sympy/. Downloads are cached in .cache/sympy/ (ignored by git).
The wheels' own test suites are left out, which saves about 2 MB of the APK."""
import hashlib
import io
import pathlib
import tarfile
import urllib.request
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "sympy"
ASSETS = ROOT / "android" / "assets" / "sympy"

PINS = {
    "pyodide-314.0.8.tgz": ("https://registry.npmjs.org/pyodide/-/pyodide-314.0.8.tgz",
                            "9a52704e0ae5b07aaacb8e4fed9f1658e8024694a078695ea45ac79dee4cefcb"),
    "sympy-1.14.0-py3-none-any.whl": ("https://files.pythonhosted.org/packages/a2/09/77d55d46fd61b4a135c444fc97158ef34a095e5681d0a6c10b75bf356191/sympy-1.14.0-py3-none-any.whl",
                                      "e091cc3e99d2141a0ba2847328f5479b05d94a6635cb96148ccb3f34671bd8f5"),
    "mpmath-1.3.0-py3-none-any.whl": ("https://files.pythonhosted.org/packages/43/e3/7d92a15f894aa0c9c4b49b8ee9ac9850d6e63b03c9c32c0367a13ae62209/mpmath-1.3.0-py3-none-any.whl",
                                      "a0b2b9fe80bbcd81a6647ff13108738cfb482d481d826cc0e02f5b35e5c88d2c"),
}
RUNTIME = ("pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json")   # assets, read by the app at run time
SCRIPTS = ("pyodide.asm.mjs", "pyodide.js")                                # inlined into the page by web/build_web.py


def fetch(name):
    url, digest = PINS[name]
    path = CACHE / name
    if not path.is_file():
        CACHE.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as response:
            path.write_bytes(response.read())
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        path.unlink()
        raise SystemExit(f"{name}: SHA-256 does not match the pinned value; refusing to use it")
    return data


def trimmed(wheel):
    """The wheel without its test suites, byte-for-byte reproducible."""
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(wheel)) as source, zipfile.ZipFile(out, "w") as target:
        for name in sorted(source.namelist()):
            parts = name.split("/")[:-1]
            if "tests" in parts or "benchmarks" in parts:
                continue
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            target.writestr(info, source.read(name), compresslevel=9)
    return out.getvalue()


def main():
    """Returns {script name: source} for the page build."""
    ASSETS.mkdir(parents=True, exist_ok=True)
    scripts = {}
    with tarfile.open(fileobj=io.BytesIO(fetch("pyodide-314.0.8.tgz")), mode="r:gz") as tar:
        for name in RUNTIME + SCRIPTS:                     # named members only: nothing else is extracted
            data = tar.extractfile("package/" + name).read()
            if name in SCRIPTS:
                scripts[name] = data.decode("utf-8")
            else:
                (ASSETS / name).write_bytes(data)
    (ASSETS / "sympy.zip").write_bytes(trimmed(fetch("sympy-1.14.0-py3-none-any.whl")))
    (ASSETS / "mpmath.zip").write_bytes(trimmed(fetch("mpmath-1.3.0-py3-none-any.whl")))
    return scripts


if __name__ == "__main__":
    main()
    for path in sorted(ASSETS.iterdir()):
        print(f"{path.stat().st_size:>10}  {path.relative_to(ROOT)}")
