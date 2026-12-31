"""SymPy side of Mikajy Atlas, run by Pyodide in a Web Worker for what the built-in engines cannot do.

The request is JSON built from MathCore's syntax tree (never from text the user typed), the answer is JSON.
Nothing here is trusted on its own: web/sym-core.js re-checks every answer numerically before it is shown.
"""
import json
import re

import sympy as sp
from sympy.parsing.sympy_parser import parse_expr

X = sp.Symbol('x', real=True)
N = sp.Symbol('n', integer=True)
FUNCTIONS = {
    'sin': sp.sin, 'cos': sp.cos, 'tan': sp.tan, 'cot': sp.cot, 'sec': sp.sec, 'csc': sp.csc,
    'asin': sp.asin, 'acos': sp.acos, 'atan': sp.atan, 'sinh': sp.sinh, 'cosh': sp.cosh, 'tanh': sp.tanh,
    'ln': sp.log, 'log': lambda a: sp.log(a, 10), 'exp': sp.exp, 'sqrt': sp.sqrt, 'abs': sp.Abs,
}


class Refuse(Exception):
    pass


def build(node):
    kind = node['type']
    if kind == 'number':
        return sp.Rational(node['raw'])
    if kind == 'symbol':
        return {'x': X, 'π': sp.pi, 'e': sp.E}.get(node['name']) if node['name'] in ('x', 'π', 'e') else _refuse()
    if kind == 'negate':
        return -build(node['arg'])
    if kind == 'factorial':
        return sp.factorial(build(node['arg']))
    if kind == 'function':
        return FUNCTIONS.get(node['name'], _refuse)(build(node['arg']))
    if kind == 'binary':
        a, b = build(node['left']), build(node['right'])
        op = node['op']
        if op == '+':
            return a + b
        if op == '-':
            return a - b
        if op == '*':
            return a * b
        if op == '/':
            return a / b
        if op == '^':
            return a ** b
    return _refuse()


def _refuse(*_):
    raise Refuse()


def text(expr):
    """SymPy's string in the notation the app typesets: powers with ^, e^(...), ln, |..| kept as abs()."""
    s = str(expr).replace('**', '^')
    s = re.sub(r'\bexp\(', 'e^(', s)
    s = re.sub(r'\bE\b', 'e', s)
    s = re.sub(r'\blog\(', 'ln(', s)
    s = re.sub(r'\bAbs\(', 'abs(', s)
    s = re.sub(r'\boo\b', '∞', s)
    s = re.sub(r'\bpi\b', 'π', s)
    s = s.replace('*', '·').replace('·π', 'π').replace(' ', '')
    s = re.sub(r'(\d*)π·n\b', r'\1nπ', s)
    if len(s) > 160 or re.search(r'Integral|Piecewise|LambertW|RootOf|CRootOf|Sum\(|Limit|zoo|nan|\bI\b', s):
        raise Refuse()
    return s


def number(expr):
    v = sp.N(expr, 20)
    if not v.is_real or not v.is_finite:
        raise Refuse()
    return float(v)


def value_at(expr, x):
    """expr at x as a float, or None where it has no finite real value."""
    try:
        v = sp.N(expr.subs(X, sp.Rational(str(x))), 20)
        return float(v) if v.is_real and v.is_finite else None
    except (TypeError, ValueError, ZeroDivisionError):
        return None


def periodic_families(solutions):
    parts = solutions.args if isinstance(solutions, sp.Union) else [solutions]
    for part in parts:
        if not (isinstance(part, sp.ImageSet) and part.base_sets == (sp.S.Integers,)):
            raise Refuse()
        (var,), body = part.lamda.variables, part.lamda.expr
        yield sp.expand(body.subs(var, N))


def solve(q):
    eq = build(q['l']) - build(q['r'])
    if not eq.has(X):
        raise Refuse()
    found = sp.solveset(eq, X, sp.S.Reals)
    if isinstance(found, sp.ConditionSet) or (isinstance(found, sp.Intersection)):
        found = sp.FiniteSet(*sp.solve(eq, X))
        if not found:
            raise Refuse()
    if found == sp.S.EmptySet:
        return {'kind': 'none'}
    if isinstance(found, sp.FiniteSet):
        roots = sorted(found, key=number)
        if len(roots) > 12:
            raise Refuse()
        return {'kind': 'roots', 'roots': [{'text': text(r), 'value': number(r)} for r in roots]}
    families = list(periodic_families(found))
    if len(families) > 6:
        raise Refuse()
    return {'kind': 'periodic', 'roots': [
        {'text': text(f), 'values': [number(f.subs(N, k)) for k in range(-3, 4)]} for f in families]}


def derivative(q):
    out = sp.simplify(sp.diff(build(q['f']), X))
    return {'text': text(out), 'samples': [value_at(out, x) for x in q['xs']]}


def integral(q):
    out = sp.integrate(build(q['f']), X)
    back = sp.diff(out, X)
    # over the reals ∫ tan x is -ln|cos x|: a logarithm of something that can be negative is shown with bars
    shown = text(out.replace(lambda e: isinstance(e, sp.log) and not e.args[0].is_positive,
                             lambda e: sp.log(sp.Abs(e.args[0]))))
    return {'text': shown, 'samples': [value_at(back, x) for x in q['xs']]}


def bound(b):
    return sp.oo if b == 'inf' else -sp.oo if b == '-inf' else build(b)


def definite(q):
    out = sp.integrate(build(q['f']), (X, bound(q['a']), bound(q['b'])))
    return {'text': text(out), 'value': number(out)}


def limit(q):
    side = q.get('side')
    at = bound(q['at'])
    if at in (sp.oo, -sp.oo):
        out = sp.limit(build(q['f']), X, at)
    else:
        out = sp.limit(build(q['f']), X, at, side or '+-')
    if out in (sp.oo, -sp.oo):
        return {'text': text(out), 'infinite': 1 if out == sp.oo else -1}
    return {'text': text(out), 'value': number(out)}


ODE_NAMES = {'x', 'Y0', 'Y1', 'Y2', 'e', 'pi', 'sin', 'cos', 'tan', 'ln', 'log', 'exp', 'sqrt', 'abs'}


def ode(q):
    """F(x, y, y', y'') = 0 as OdeCore writes it (CAS text over x, Y0, Y1, Y2), initial conditions as [order, at, value]."""
    source = q['F']
    texts = [source] + [s for c in q['ics'] for s in c[1:]]
    for t in texts:
        if len(t) > 400 or not re.fullmatch(r'[0-9A-Za-z+\-*/^(). ]*', t) or set(re.findall(r'[A-Za-z_]\w*', t)) - ODE_NAMES:
            raise Refuse()
    names = {'x': X, 'e': sp.E, 'pi': sp.pi, 'sin': sp.sin, 'cos': sp.cos, 'tan': sp.tan, 'ln': sp.log,
             'log': sp.log, 'exp': sp.exp, 'sqrt': sp.sqrt, 'abs': sp.Abs}
    y = sp.Function('y')
    Y = {'Y0': y(X), 'Y1': y(X).diff(X), 'Y2': y(X).diff(X, 2)}

    def read(t):
        return parse_expr(t.replace('^', '**'), local_dict={**names, **Y})

    equation = read(source)
    ics = {}
    for order, at, val in q['ics']:
        a = read(at)
        key = y(a) if order == 0 else y(X).diff(X, order).subs(X, a)
        ics[key] = read(val)
    sol = sp.dsolve(equation, y(X), ics=ics or None)
    if isinstance(sol, list):
        if len(sol) != 1:
            raise Refuse()
        sol = sol[0]
    if sol.lhs != y(X):
        raise Refuse()
    ok = sp.checkodesol(equation, sol, y(X))
    if not (isinstance(ok, tuple) and ok[0]):
        raise Refuse()
    for key, val in ics.items():
        order = 0 if key.func == y else 1 if len(key.args) and 'Derivative' in str(key) else None
        if order == 0 and sp.simplify(sol.rhs.subs(X, key.args[0]) - val) != 0:
            raise Refuse()
    return {'text': 'y=' + text(sol.rhs)}


OPS = {'solve': solve, 'derivative': derivative, 'integral': integral, 'definite': definite, 'limit': limit, 'ode': ode}


def ask(request):
    try:
        q = json.loads(request)
        answer = OPS[q['op']](q)
        answer['ok'] = True
    except Exception as error:   # anything SymPy cannot do is simply "unsupported"
        answer = {'ok': False, 'why': type(error).__name__}
    return json.dumps(answer)
