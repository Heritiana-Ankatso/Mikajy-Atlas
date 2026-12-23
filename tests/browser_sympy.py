#!/usr/bin/env python3
"""SymPy in real Chromium, from the assembled page: the Content-Security-Policy lets its WebAssembly run in a worker,
nothing is fetched, a question the built-in engines refuse is answered on the board's own path and checked.

The runtime files the app reads through its Android bridge are served here by an exposed function.
"""
import asyncio
import base64
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
PAGE = (ROOT / "android/assets/index.html").as_uri()
ASSETS = ROOT / "android/assets/sympy"
CHUNK = 768 * 1024


def asset(name, offset):
    return base64.b64encode((ASSETS / name).read_bytes()[offset:offset + CHUNK]).decode()


ASK = """async () => {
  const set = {mode: 'instant', angle: 'rad', fmt: 'frac', domain: 'real'};
  const first = Calculator.compute('e^(2*x)-3*e^x+2=0'.match(/\\d+|\\S/g), set, false);
  const before = SymBridge.peek(first.cas);
  const answer = await SymBridge.ask(first.cas);
  const shown = answer && Calculator.fromSymPy(first.cas, answer, set);
  return {first: first.text, before: before === undefined, shown: shown && shown.text};
}"""


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 412, "height": 840})
        errors, requests, console = [], [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: console.append(m.text) if m.type == "error" else None)
        page.on("request", lambda r: requests.append(r.url))
        await page.expose_function("MikajyMathAsset", asset)
        await page.goto(PAGE)
        await page.locator("#pad").wait_for()
        assert await page.evaluate("SymBridge.available()"), "SymPy should be available when the runtime can be read"
        got = await asyncio.wait_for(page.evaluate(ASK), 180)
        assert got == {"first": "= unsupported", "before": True, "shown": "x=0, ln(2)"}, (got, errors, console)
        assert not errors, errors
        assert not [u for u in requests if u.startswith("http")], requests
        await browser.close()
    print("SymPy in the worker: CSP, offline and a checked answer: PASS")


asyncio.run(main())
