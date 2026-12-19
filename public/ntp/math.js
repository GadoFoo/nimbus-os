/*
 * Nimbus Math: the personal math helper on the New Tab page (index.html loads this module on demand).
 * Everything runs in the browser: no requests, no dependencies.
 *
 *   Solve tab  - arithmetic with order-of-operations steps, exact fractions and radicals,
 *                linear and quadratic equations with worked steps, numeric solving for anything else,
 *                prime factors, GCD / LCM, simplifying fractions and radicals, percentages,
 *                expanding and factoring polynomials, polynomial derivatives.
 *   Graph tab  - up to three functions of x with pan, zoom (wheel, buttons, pinch) and a point readout.
 */

/* ======================================================================== engine */

export class MathError extends Error {}

const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
const sup = n => String(n).split('').map(c => SUP[c] || c).join('');
const MINUS = '−';

// Names the tokenizer knows, longest first so "ceil" is not read as "c", "e", ...
const ALIAS = { arcsin: 'asin', arccos: 'acos', arctan: 'atan', gcf: 'gcd', hcf: 'gcd' };
const FN1 = ['sqrt', 'cbrt', 'abs', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'ln', 'exp', 'floor', 'ceil', 'round'];
const FNN = ['gcd', 'lcm', 'max', 'min', 'log'];
const NAMES = [...new Set([...Object.keys(ALIAS), ...FN1, ...FNN, 'pi', 'e', 'x'])].sort((a, b) => b.length - a.length);

function normalize(src) {
  return String(src)
    .replace(/[×·∙⋅]/g, '*').replace(/÷/g, '/').replace(/[−–—]/g, '-')
    .replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/∛/g, 'cbrt')
    .replace(/²/g, '^2').replace(/³/g, '^3').replace(/\*\*/g, '^')
    .replace(/[\[{]/g, '(').replace(/[\]}]/g, ')');
}

function tokenize(src) {
  const s = normalize(src), out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+(?![a-z]))?)/i.exec(s.slice(i));
      if (!m) throw new MathError(`“${c}” is not a number.`);
      out.push({ t: 'num', v: parseFloat(m[1]) }); i += m[1].length; continue;
    }
    if (/[a-z]/i.test(c)) {
      const rest = s.slice(i).toLowerCase();
      const name = NAMES.find(n => rest.startsWith(n));
      if (!name) {
        const word = rest.match(/^[a-z]+/)[0];
        throw new MathError(word.length === 1
          ? `Use x as the variable (found “${word}”).`
          : `I don't know “${word}”. Try a function like sqrt, sin or log, or use x as the variable.`);
      }
      out.push({ t: 'id', v: ALIAS[name] || name }); i += name.length; continue;
    }
    if ('+-*/^()!%,'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    throw new MathError(`I can't read “${c}”.`);
  }
  return out;
}

export function parse(src) {
  const tk = tokenize(src);
  if (!tk.length) throw new MathError('Type a problem first.');
  let p = 0;
  const isOp = v => tk[p] && tk[p].t === 'op' && tk[p].v === v;
  const startsPrimary = () => { const t = tk[p]; return t && (t.t === 'num' || t.t === 'id' || (t.t === 'op' && t.v === '(')); };
  const close = () => {
    if (isOp(')')) { p++; return; }
    if (p >= tk.length) return; // forgive a missing ")" at the very end
    throw new MathError('A closing parenthesis “)” is missing.');
  };
  function expr() {
    let a = term();
    while (isOp('+') || isOp('-')) { const op = tk[p++].v; a = { k: 'bin', op, a, b: term() }; }
    return a;
  }
  function term() {
    let a = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) { const op = tk[p++].v; a = { k: 'bin', op, a, b: unary() }; }
      else if (startsPrimary()) a = { k: 'bin', op: '*', a, b: power(), imp: 1 };
      else break;
    }
    return a;
  }
  function unary() {
    if (isOp('-')) { p++; return { k: 'neg', a: unary() }; }
    if (isOp('+')) { p++; return unary(); }
    return power();
  }
  function power() {
    const base = postfix();
    if (isOp('^')) { p++; return { k: 'bin', op: '^', a: base, b: unary() }; }
    return base;
  }
  function postfix() {
    let a = primary();
    while (isOp('!') || isOp('%')) a = { k: tk[p++].v === '!' ? 'fact' : 'pct', a };
    return a;
  }
  function primary() {
    const t = tk[p];
    if (!t) throw new MathError('The problem ends too early. Is something missing at the end?');
    if (t.t === 'num') { p++; return { k: 'num', v: t.v }; }
    if (t.t === 'op' && t.v === '(') {
      p++;
      if (isOp(')')) throw new MathError('There is an empty pair of parentheses.');
      const e = expr(); close(); return e;
    }
    if (t.t === 'id') {
      p++;
      if (t.v === 'x') return { k: 'x' };
      if (t.v === 'pi' || t.v === 'e') return { k: 'const', n: t.v };
      let args;
      if (isOp('(')) {
        p++; args = [];
        if (!isOp(')')) { args.push(expr()); while (isOp(',')) { p++; args.push(expr()); } }
        close();
      } else args = [power()];
      if (FN1.includes(t.v) && args.length !== 1) throw new MathError(`${t.v}() takes one value.`);
      if (t.v === 'log' && args.length > 2) throw new MathError('log() takes a value and an optional base: log(8, 2).');
      if (FNN.includes(t.v) && t.v !== 'log' && args.length < 1) throw new MathError(`${t.v}() needs at least one value.`);
      return { k: 'call', f: t.v, args };
    }
    if (t.v === ')') throw new MathError('There is a “)” without a matching “(”.');
    if (t.v === ',') throw new MathError('Commas only go between the values of a function, like gcd(12, 18).');
    throw new MathError(`Something is missing before “${t.v}”.`);
  }
  const ast = expr();
  if (p < tk.length) {
    const t = tk[p];
    throw new MathError(t.v === ')' ? 'There is a “)” without a matching “(”.' : `I didn't expect “${t.v}” there.`);
  }
  return ast;
}

const hasX = n => n.k === 'x' || (n.a && hasX(n.a)) || (n.b && hasX(n.b)) || (n.args && n.args.some(hasX));
const hasFn = n => n.k === 'call' || n.k === 'const' || (n.a && hasFn(n.a)) || (n.b && hasFn(n.b));

function gcd2(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; }
const isInt = v => Number.isFinite(v) && Math.abs(v - Math.round(v)) < 1e-9;
function factorial(v) {
  if (!isInt(v) || v < 0) throw new MathError('Factorial (!) works on whole numbers 0, 1, 2, …');
  if (v > 170) return Infinity;
  let r = 1; for (let i = 2; i <= Math.round(v); i++) r *= i; return r;
}
function powr(a, b) {
  // Real odd roots of negative numbers: (−8)^(1/3) = −2.
  if (a < 0 && !isInt(b)) {
    const q = toFraction(b, 99);
    if (q && q[1] % 2 === 1) { const r = Math.pow(-a, b); return q[0] % 2 === 0 ? r : -r; }
  }
  return Math.pow(a, b);
}

export function evaluate(n, x, deg) {
  const toRad = v => deg ? v * Math.PI / 180 : v, fromRad = v => deg ? v * 180 / Math.PI : v;
  const ev = m => evaluate(m, x, deg);
  switch (n.k) {
    case 'num': return n.v;
    case 'x': if (x === undefined) throw new MathError('This needs a value for x.'); return x;
    case 'const': return n.n === 'pi' ? Math.PI : Math.E;
    case 'neg': return -ev(n.a);
    case 'fact': return factorial(ev(n.a));
    case 'pct': return ev(n.a) / 100;
    case 'bin': {
      const a = ev(n.a), b = ev(n.b);
      switch (n.op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': return a / b; case '^': return powr(a, b);
      }
      break;
    }
    case 'call': {
      const v = n.args.map(ev), a = v[0];
      switch (n.f) {
        case 'sqrt': return Math.sqrt(a); case 'cbrt': return Math.cbrt(a); case 'abs': return Math.abs(a);
        case 'sin': return snap(Math.sin(toRad(a))); case 'cos': return snap(Math.cos(toRad(a)));
        case 'tan': { const c = snap(Math.cos(toRad(a))); return c === 0 ? NaN : snap(Math.sin(toRad(a))) / c; }
        case 'asin': return fromRad(Math.asin(a)); case 'acos': return fromRad(Math.acos(a)); case 'atan': return fromRad(Math.atan(a));
        case 'ln': return Math.log(a); case 'exp': return Math.exp(a);
        case 'log': return v.length === 2 ? Math.log(a) / Math.log(v[1]) : Math.log10(a);
        case 'floor': return Math.floor(a); case 'ceil': return Math.ceil(a); case 'round': return Math.round(a);
        case 'max': return Math.max(...v); case 'min': return Math.min(...v);
        case 'gcd': case 'lcm': {
          if (!v.every(isInt)) throw new MathError(`${n.f.toUpperCase()} works on whole numbers.`);
          return v.map(Math.round).reduce((s, t) => n.f === 'gcd' ? gcd2(s, t) : (s && t ? Math.abs(s * t) / gcd2(s, t) : 0));
        }
      }
    }
  }
  throw new MathError('Something in this problem could not be worked out.');
}
const snap = v => Math.abs(v) < 1e-12 ? 0 : Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v;

/* ---------- number formatting ---------- */
export function fmt(v) {
  if (Number.isNaN(v)) return 'undefined';
  if (v === Infinity) return '∞';
  if (v === -Infinity) return MINUS + '∞';
  if (Object.is(v, -0) || Math.abs(v) < 1e-13) v = 0;
  const neg = v < 0, a = Math.abs(v);
  let s;
  if (a !== 0 && (a >= 1e15 || a < 1e-6)) {
    const [m, e] = a.toExponential(6).split('e');
    s = `${m.replace(/\.?0+$/, '')} × 10${sup(+e)}`;
  } else if (isInt(a) && a < 1e15) s = String(Math.round(a));
  else s = String(+a.toPrecision(10));
  return (neg ? MINUS : '') + s;
}
// Best fraction p/q with q <= maxDen that equals v (to floating-point accuracy), or null.
export function toFraction(v, maxDen = 10000) {
  if (!Number.isFinite(v)) return null;
  const sign = v < 0 ? -1 : 1; let x = Math.abs(v);
  let h1 = 1, h0 = 0, k1 = 0, k0 = 1, b = x;
  for (let i = 0; i < 40; i++) {
    const a = Math.floor(b);
    [h1, h0] = [a * h1 + h0, h1]; [k1, k0] = [a * k1 + k0, k1];
    if (k1 > maxDen) return null;
    if (Math.abs(x - h1 / k1) <= 1e-12 * Math.max(1, x)) return [sign * h1, k1];
    b = 1 / (b - a);
    if (!Number.isFinite(b)) break;
  }
  return Math.abs(x - h1 / k1) <= 1e-12 * Math.max(1, x) && k1 <= maxDen ? [sign * h1, k1] : null;
}
const fracStr = ([p, q]) => q === 1 ? fmt(p) : `${p < 0 ? MINUS : ''}${Math.abs(p)}/${q}`;
// "3/4" for clean fractions, otherwise the decimal.
function exact(v, maxDen = 1000) { const f = isInt(v) ? null : toFraction(v, maxDen); return f ? fracStr(f) : fmt(v); }
function exactApprox(v, maxDen = 1000) {
  const e = exact(v, maxDen), d = fmt(v);
  return e === d ? e : `${e} ≈ ${fmt(+v.toPrecision(6))}`;
}

/* ---------- printing expressions ---------- */
function prec(n) {
  switch (n.k) {
    case 'bin': return n.op === '+' || n.op === '-' ? 1 : n.op === '^' ? 4 : 2;
    case 'neg': return 3;
    case 'num': return n.v < 0 ? 3 : n.fr ? 2 : 6;
    case 'raw': return n.p;
    case 'fact': case 'pct': return 5;
    default: return 6;
  }
}
const wrap = (n, cond) => cond ? `(${show(n)})` : show(n);
const isXPow = n => n.k === 'x' || (n.k === 'bin' && n.op === '^' && n.a.k === 'x');
export function show(n) {
  switch (n.k) {
    case 'num': return n.fr ? `${n.fr[0] < 0 ? MINUS : ''}${Math.abs(n.fr[0])}/${n.fr[1]}` : fmt(n.v);
    case 'raw': return n.s;
    case 'x': return 'x';
    case 'const': return n.n === 'pi' ? 'π' : 'e';
    case 'neg': return MINUS + wrap(n.a, prec(n.a) <= 3);
    case 'fact': return wrap(n.a, prec(n.a) < 6) + '!';
    case 'pct': return wrap(n.a, prec(n.a) < 6) + '%';
    case 'bin': {
      const { a, b, op } = n;
      if (op === '+') return `${show(a)} + ${wrap(b, prec(b) === 3)}`;
      if (op === '-') return `${show(a)} ${MINUS} ${wrap(b, prec(b) <= 1 || prec(b) === 3)}`;
      if (op === '*') {
        if (a.k === 'num' && a.v >= 0 && (isXPow(b) || b.k === 'const' || b.k === 'call')) return show(a) + show(b);
        if (a.k === 'num' && a.v >= 0 && n.imp && prec(b) === 1) return `${show(a)}(${show(b)})`;
        return `${wrap(a, prec(a) < 2)} × ${wrap(b, prec(b) <= 3)}`;
      }
      if (op === '/') return `${wrap(a, prec(a) < 2)} ÷ ${wrap(b, prec(b) <= 3 || (b.k === 'bin' && b.op !== '^'))}`;
      if (op === '^') {
        const base = wrap(a, prec(a) <= 5);
        return b.k === 'num' && isInt(b.v) && b.v >= 0 ? base + sup(Math.round(b.v)) : `${base}^${wrap(b, prec(b) < 6)}`;
      }
      break;
    }
    case 'call': {
      if (n.f === 'sqrt') { const s = show(n.args[0]); return prec(n.args[0]) === 6 && !/\s/.test(s) ? '√' + s : `√(${s})`; }
      if (n.f === 'abs') return `|${show(n.args[0])}|`;
      return `${n.f}(${n.args.map(show).join(', ')})`;
    }
  }
  return '?';
}

/* ---------- polynomials (coefficient arrays, index = power of x) ---------- */
function ptrim(p) {
  p = p.map(c => Math.abs(c) < 1e-11 ? 0 : Math.abs(c - Math.round(c)) < 1e-9 ? Math.round(c) : c);
  while (p.length > 1 && p[p.length - 1] === 0) p.pop();
  return p;
}
const padd = (p, q) => ptrim(Array.from({ length: Math.max(p.length, q.length) }, (_, i) => (p[i] || 0) + (q[i] || 0)));
const pscale = (p, k) => ptrim(p.map(c => c * k));
const psub = (p, q) => padd(p, pscale(q, -1));
function pmul(p, q) {
  const r = new Array(p.length + q.length - 1).fill(0);
  p.forEach((a, i) => q.forEach((b, j) => { r[i + j] += a * b; }));
  return ptrim(r);
}
const pdeg = p => p.length - 1;
const peval = (p, x) => p.reduceRight((s, c) => s * x + c, 0);

function toPoly(n, deg) {
  switch (n.k) {
    case 'num': return [n.v];
    case 'x': return [0, 1];
    case 'const': return [evaluate(n, undefined, deg)];
    case 'neg': { const a = toPoly(n.a, deg); return a && pscale(a, -1); }
    case 'bin': {
      const A = toPoly(n.a, deg), B = toPoly(n.b, deg);
      if (!A || !B) return null;
      if (n.op === '+') return padd(A, B);
      if (n.op === '-') return psub(A, B);
      if (n.op === '*') return pdeg(A) + pdeg(B) > 12 ? null : pmul(A, B);
      if (n.op === '/') return pdeg(B) === 0 && B[0] !== 0 ? pscale(A, 1 / B[0]) : null;
      if (n.op === '^') {
        if (pdeg(B) !== 0) return null;
        if (pdeg(A) === 0) return [powr(A[0], B[0])];
        const k = B[0];
        if (!isInt(k) || k < 0 || pdeg(A) * k > 12) return null;
        let r = [1]; for (let i = 0; i < Math.round(k); i++) r = pmul(r, A); return r;
      }
      return null;
    }
    default:
      return hasX(n) ? null : [evaluate(n, undefined, deg)];
  }
}
function polyStr(p) {
  const terms = [];
  for (let d = p.length - 1; d >= 0; d--) {
    const c = p[d];
    if (c === 0) continue;
    const a = Math.abs(c);
    const coef = d > 0 && Math.abs(a - 1) < 1e-12 ? '' : exact(a, 100);
    const xs = d === 0 ? '' : d === 1 ? 'x' : 'x' + sup(d);
    const body = coef.includes('/') && xs ? `(${coef})${xs}` : coef + xs;
    terms.push({ neg: c < 0, body });
  }
  if (!terms.length) return '0';
  return terms.map((t, i) => i === 0 ? (t.neg ? MINUS : '') + t.body : (t.neg ? ` ${MINUS} ` : ' + ') + t.body).join('');
}

/* ---------- numeric root finding (anything that isn't a low-degree polynomial) ---------- */
function bisect(f, a, b) {
  let fa = f(a);
  for (let i = 0; i < 80; i++) {
    const m = (a + b) / 2, fm = f(m);
    if (fm === 0) return m;
    if ((fa < 0) === (fm < 0)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}
function findRoots(f, lo, hi, n = 40000) {
  const roots = [];
  let px = lo, pf = f(lo);
  const push = r => { if (!roots.some(q => Math.abs(q - r) < 1e-6 * Math.max(1, Math.abs(r)))) roots.push(r); };
  for (let i = 1; i <= n && roots.length < 12; i++) {
    const x = lo + (hi - lo) * i / n, fx = f(x);
    if (Number.isFinite(pf) && Number.isFinite(fx)) {
      if (pf === 0) push(px);
      else if ((pf < 0) !== (fx < 0)) {
        const r = bisect(f, px, x), fr = f(r);
        if (Number.isFinite(fr) && Math.abs(fr) < 1e-7 * Math.max(1, Math.abs(pf), Math.abs(fx))) push(r);
      }
    }
    px = x; pf = fx;
  }
  return roots.map(r => Math.abs(r - Math.round(r)) < 1e-9 ? Math.round(r) : r).sort((a, b) => a - b);
}

/* ---------- integer helpers ---------- */
function primeFactors(n) {
  const out = [];
  for (let d = 2; d * d <= n; d++) while (n % d === 0) { out.push(d); n /= d; }
  if (n > 1) out.push(n);
  return out;
}
const powersStr = fs => {
  const m = new Map(); fs.forEach(f => m.set(f, (m.get(f) || 0) + 1));
  return [...m].map(([b, e]) => e > 1 ? b + sup(e) : String(b)).join(' × ');
};
// √n = k√m with m square-free.
function radical(n) {
  let k = 1, m = n;
  for (let d = 2; d * d <= m; d++) while (m % (d * d) === 0) { m /= d * d; k *= d; }
  return [k, m];
}
const radStr = (k, m) => m === 1 ? String(k) : (k === 1 ? '' : k) + '√' + m;
const parseIntArg = s => {
  const v = evaluate(parse(s), undefined, false);
  if (!isInt(v)) throw new MathError('That needs a whole number.');
  return Math.round(v);
};

/* ======================================================================== solver */
// Returns { title, answer, alt, steps: [{text, math}], note, graph } or throws MathError.
export function solve(raw, deg) {
  let q = String(raw).trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, (m) => m.includes('!') && !/[?.]/.test(m) ? m : '');
  if (!q) throw new MathError('Type a problem first.');
  const low = q.toLowerCase();
  let m;

  // Percentages
  if ((m = /^(?:what is |what's |find |calculate )?(-?[\d.,]+) ?% of (.+)$/i.exec(q))) {
    const pct = +m[1].replace(/,/g, ''), base = evaluate(parse(m[2]), undefined, deg);
    const r = pct / 100 * base;
    return { title: 'Percentage', answer: fmt(r), steps: [
      { text: `Write ${fmt(pct)}% as a decimal`, math: `${fmt(pct)}% = ${fmt(pct)} ÷ 100 = ${fmt(pct / 100)}` },
      { text: `Multiply by ${fmt(base)}`, math: `${fmt(pct / 100)} × ${fmt(base)} = ${fmt(r)}` }] };
  }
  if ((m = /^(?:what percent(?:age)? is )?(.+?) is what percent(?:age)? of (.+)$/i.exec(q)) || (m = /^what percent(?:age)? of (.+?) is (.+)$/i.exec(q))) {
    let [part, whole] = [m[1], m[2]];
    if (/^what percent(?:age)? of/i.test(q)) [part, whole] = [m[2], m[1]];
    const a = evaluate(parse(part), undefined, deg), b = evaluate(parse(whole), undefined, deg);
    if (b === 0) throw new MathError("You can't take a percentage of 0.");
    const r = a / b * 100;
    return { title: 'Percentage', answer: fmt(+r.toPrecision(10)) + '%', steps: [
      { text: 'Divide the part by the whole', math: `${fmt(a)} ÷ ${fmt(b)} = ${fmt(+(a / b).toPrecision(10))}` },
      { text: 'Multiply by 100 to get a percent', math: `${fmt(+(a / b).toPrecision(10))} × 100 = ${fmt(+r.toPrecision(10))}%` }] };
  }
  if ((m = /^(.+?) is (-?[\d.]+) ?% of what$/i.exec(q))) {
    const a = evaluate(parse(m[1]), undefined, deg), p = +m[2];
    if (p === 0) throw new MathError('0% of a number is always 0.');
    const r = a / (p / 100);
    return { title: 'Percentage', answer: fmt(+r.toPrecision(10)), steps: [
      { text: `${fmt(p)}% of the number is ${fmt(a)}`, math: `${fmt(p / 100)} × n = ${fmt(a)}` },
      { text: `Divide both sides by ${fmt(p / 100)}`, math: `n = ${fmt(a)} ÷ ${fmt(p / 100)} = ${fmt(+r.toPrecision(10))}` }] };
  }
  if ((m = /^(?:percent(?:age)? )?(?:change|increase|decrease) from (.+) to (.+)$/i.exec(q))) {
    const a = evaluate(parse(m[1]), undefined, deg), b = evaluate(parse(m[2]), undefined, deg);
    if (a === 0) throw new MathError("Percent change from 0 isn't defined.");
    const r = (b - a) / Math.abs(a) * 100;
    return { title: 'Percent change', answer: `${r >= 0 ? '+' : MINUS}${fmt(Math.abs(+r.toPrecision(10)))}%`, steps: [
      { text: 'Find the change', math: `${fmt(b)} ${MINUS} ${fmt(a)} = ${fmt(b - a)}` },
      { text: 'Divide by the starting value', math: `${fmt(b - a)} ÷ ${fmt(Math.abs(a))} = ${fmt(+((b - a) / Math.abs(a)).toPrecision(10))}` },
      { text: 'Multiply by 100', math: `${fmt(+r.toPrecision(10))}% (${r >= 0 ? 'increase' : 'decrease'})` }] };
  }

  // Prime factorization / factoring
  if ((m = /^(?:prime factori[sz]ation(?: of)?|prime factors(?: of)?|factori[sz]e|factor) (.+)$/i.exec(q))) {
    const arg = m[1];
    if (/x/i.test(arg)) return factorPoly(arg, deg);
    const n = parseIntArg(arg);
    if (n < 2) throw new MathError('Prime factorization needs a whole number of 2 or more.');
    if (n > 1e12) throw new MathError('That number is too large to factor here (up to 1,000,000,000,000).');
    const fs = primeFactors(n);
    const steps = []; let cur = n;
    for (const f of fs) { if (cur === f) { steps.push({ text: `${fmt(cur)} is prime`, math: `${fmt(cur)} ÷ ${f} = 1` }); break; }
      steps.push({ text: `Divide by the prime ${f}`, math: `${fmt(cur)} ÷ ${f} = ${fmt(cur / f)}` }); cur /= f; }
    return { title: 'Prime factorization', answer: fs.length === 1 ? `${fmt(n)} is prime` : `${fmt(n)} = ${powersStr(fs)}`, steps };
  }
  if ((m = /^is (.+) (?:a )?prime$/i.exec(q))) {
    const n = parseIntArg(m[1]);
    const fs = n >= 2 ? primeFactors(n) : [];
    return { title: 'Prime check', answer: n < 2 ? `${fmt(n)} is not prime` : fs.length === 1 ? `${fmt(n)} is prime` : `${fmt(n)} is not prime`,
      steps: n < 2 ? [{ text: 'Prime numbers start at 2', math: `${fmt(n)} < 2` }] : fs.length === 1
        ? [{ text: `No whole number from 2 to √${fmt(n)} divides it`, math: `${fmt(n)} = 1 × ${fmt(n)}` }]
        : [{ text: `It divides by ${fs[0]}`, math: `${fmt(n)} = ${fs[0]} × ${fmt(n / fs[0])}` }, { text: 'Prime factors', math: powersStr(fs) }] };
  }

  // GCD / LCM written as words
  if ((m = /^(gcd|gcf|hcf|lcm|greatest common (?:divisor|factor)|least common multiple)(?: of)? (.+)$/i.exec(q)) && !/^\(/.test(m[2])) {
    const fn = /l/i.test(m[1][0]) ? 'lcm' : 'gcd';
    return gcdLcm(fn, m[2].split(/\s*(?:,|and|&)\s*/i).filter(Boolean).map(parseIntArg));
  }

  // Derivatives of polynomials
  if ((m = /^(?:derivative(?: of)?|differentiate|d\/dx) (.+)$/i.exec(q))) return derivative(m[1], deg);

  // Expand / simplify
  if ((m = /^(?:expand|simplify) (.+)$/i.exec(q))) {
    const arg = m[1];
    const fr = /^\s*(-?\d+)\s*\/\s*(-?\d+)\s*$/.exec(arg);
    if (fr) return simplifyFraction(+fr[1], +fr[2]);
    const ast = parse(arg);
    if (ast.k === 'call' && ast.f === 'sqrt' && ast.args[0].k === 'num' && isInt(ast.args[0].v)) return sqrtExact(ast.args[0].v);
    if (hasX(ast)) {
      const P = toPoly(ast, deg);
      if (!P) throw new MathError('I can expand and simplify polynomials in x, like (x + 2)(x − 3).');
      return { title: 'Simplified', answer: polyStr(P), steps: [{ text: 'Multiply out and combine like terms', math: `${show(ast)} = ${polyStr(P)}` }], graph: arg };
    }
    q = arg;
  }

  q = q.replace(/^(?:solve|what is|what's|calculate|evaluate|compute|find)\s*:?\s+/i, '');
  q = q.replace(/^(?:y|f\(x\))\s*=\s*(?=.*x)/i, (s) => (q.match(/=/g) || []).length === 1 ? '' : s);

  // Equations
  const eqs = q.split(/=+/);
  if (eqs.length > 2) throw new MathError('Use a single “=” in an equation.');
  if (eqs.length === 2) {
    if (!eqs[0].trim() || !eqs[1].trim()) throw new MathError('Both sides of “=” need something.');
    return equation(parse(eqs[0]), parse(eqs[1]), deg, q);
  }

  // Plain expression
  const ast = parse(q);
  if (hasX(ast)) {
    const P = toPoly(ast, deg);
    const res = { title: 'Expression in x', answer: P ? polyStr(P) : show(ast), steps: [], graph: q,
      note: 'Add “= 0” (or any value) to solve it, or graph it.' };
    if (P && polyStr(P) !== show(ast)) res.steps.push({ text: 'Expand and combine like terms', math: `${show(ast)} = ${polyStr(P)}` });
    if (P && pdeg(P) === 2) {
      const f = factorQuadratic(P);
      if (f) res.steps.push({ text: 'Factored form', math: f });
    }
    return res;
  }
  if (ast.k === 'call' && ast.f === 'sqrt' && ast.args[0].k === 'num' && isInt(ast.args[0].v) && ast.args[0].v >= 0) return sqrtExact(ast.args[0].v);
  if (ast.k === 'call' && (ast.f === 'gcd' || ast.f === 'lcm') && ast.args.every(a => !hasFn(a) && isInt(evaluate(a, undefined, deg))))
    return gcdLcm(ast.f, ast.args.map(a => Math.round(evaluate(a, undefined, deg))));
  return arithmetic(ast, deg);
}

const VERB = { '+': 'Add', '-': 'Subtract', '*': 'Multiply', '/': 'Divide', '^': 'Work out the power' };
function arithmetic(ast, deg) {
  // Exact fractions when the problem only uses rational operations (+ − × ÷ and whole-number powers).
  const rational = !hasFn(ast) && (function ok(n) {
    if (n.k === 'bin' && n.op === '^') return ok(n.a) && n.b.k === 'num' && isInt(n.b.v);
    return (!n.a || ok(n.a)) && (!n.b || ok(n.b)) && n.k !== 'fact';
  })(ast);
  const lit = n => n.k === 'num' && isInt(n.v) && n.v >= 0;
  // Read "3/4" as the number three quarters, like on paper, instead of as a division step.
  function fold(n) {
    if (n.k === 'bin' && n.op === '/' && lit(n.a) && lit(n.b) && n.b.v !== 0 && !isInt(n.a.v / n.b.v))
      return { k: 'num', v: n.a.v / n.b.v, fr: [n.a.v, n.b.v] };
    if (n.k === 'bin') return { ...n, a: fold(n.a), b: fold(n.b) };
    if (n.a) return { ...n, a: fold(n.a) };
    return n;
  }
  const start = fold(ast);
  if (start.k === 'num' && start.fr) return simplifyFraction(start.fr[0], start.fr[1]);
  const numNode = v => {
    if (!Number.isFinite(v)) return { k: 'num', v };
    const f = rational && !isInt(v) ? toFraction(v, 1e6) : null;
    return f ? { k: 'num', v, fr: f } : { k: 'num', v: +v.toPrecision(15) };
  };
  const frac = n => n.fr || (isInt(n.v) ? [Math.round(n.v), 1] : null);
  const isVal = n => n.k === 'num' || n.k === 'const' || n.k === 'raw';
  const steps = [];
  let extra = null;
  function step(n, parent) {
    if (isVal(n)) return null;
    if (n.k === 'call') {
      for (let i = 0; i < n.args.length; i++) { const r = step(n.args[i], n); if (r) { const args = n.args.slice(); args[i] = r; return { ...n, args }; } }
    } else for (const key of n.k === 'bin' ? ['a', 'b'] : ['a']) { const r = step(n[key], n); if (r) return { ...n, [key]: r }; }
    if (n.k === 'bin' && n.op === '/' && evaluate(n.b, undefined, deg) === 0) throw new MathError("Division by zero isn't defined.");
    const v = evaluate(n, undefined, deg);
    if (Number.isNaN(v)) throw new MathError(undefinedMsg(n));
    const res = numNode(v);
    // Adding or subtracting fractions: show the common denominator first.
    if (rational && n.k === 'bin' && (n.op === '+' || n.op === '-') && n.a.k === 'num' && n.b.k === 'num' && (n.a.fr || n.b.fr)) {
      const fa = frac(n.a), fb = frac(n.b);
      if (fa && fb) {
        const L = fa[1] * fb[1] / gcd2(fa[1], fb[1]);
        if (fa[1] !== L || fb[1] !== L) {
          const part = (p, q) => `${p < 0 ? MINUS : ''}${Math.abs(p * L / q)}/${L}`;
          const bp = part(fb[0], fb[1]);
          extra = { node: n, s: `${part(fa[0], fa[1])} ${n.op === '+' ? '+' : MINUS} ${fb[0] < 0 ? `(${bp})` : bp}`,
            text: `Use the common denominator ${L}` };
        }
      }
    }
    const inParens = parent && ((parent.k === 'bin' && prec(n) < prec(parent)) || parent.k === 'call');
    const what = n.k === 'bin' ? VERB[n.op] : n.k === 'call' ? `Work out ${n.f}` : n.k === 'fact' ? 'Work out the factorial' : n.k === 'pct' ? 'Turn the percent into a number' : 'Apply the minus sign';
    res.desc = extra && extra.node === n
      ? `${n.op === '+' ? 'Add' : 'Subtract'} the numerators: ${extra.s} = ${show(res)}`
      : `${inParens ? (parent.k === 'call' ? 'Inside the brackets first: ' : 'Parentheses first: ') + what.toLowerCase() : what}: ${show(n)} = ${show(res)}`;
    res.src = n;
    return res;
  }
  // Replace one node (by identity) for the common-denominator line.
  const swap = (n, target, s) => n === target ? { k: 'raw', s, p: 1 } : n.k === 'bin' ? { ...n, a: swap(n.a, target, s), b: swap(n.b, target, s) }
    : n.k === 'call' ? { ...n, args: n.args.map(a => swap(a, target, s)) } : n.a ? { ...n, a: swap(n.a, target, s) } : n;
  let cur = start, last = show(start), guard = 0, reduced = null;
  const findDesc = n => n.desc ? n : n.k === 'bin' ? findDesc(n.a) || findDesc(n.b) : n.k === 'call' ? n.args.map(findDesc).find(Boolean) : n.a ? findDesc(n.a) : null;
  const strip = n => { if (n.desc) { const { desc, src, ...r } = n; return r; } return n.k === 'bin' ? { ...n, a: strip(n.a), b: strip(n.b) } : n.k === 'call' ? { ...n, args: n.args.map(strip) } : n.a ? { ...n, a: strip(n.a) } : n; };
  while (!isVal(cur) && guard++ < 60) {
    extra = null;
    const before = cur;
    cur = step(cur, null);
    if (extra) steps.push({ text: extra.text, math: show(swap(before, extra.node, extra.s)) });
    reduced = findDesc(cur);
    const desc = reduced ? reduced.desc : '';
    cur = strip(cur);
    const s = show(cur);
    if (s !== last) { steps.push({ text: desc, math: s }); last = s; }
  }
  const v = cur.k === 'num' ? cur.v : evaluate(cur, undefined, deg);
  if (Number.isNaN(v)) throw new MathError(undefinedMsg(ast));
  if (!Number.isFinite(v)) throw new MathError('That number is too large to work with here.');
  const f = rational && !isInt(v) ? toFraction(v, 1e6) : null;
  const answer = f ? fracStr(f) : fmt(v);
  return {
    title: steps.length > 1 ? 'Step by step' : 'Result',
    answer, alt: f || (!isInt(v) && cur.k === 'const') ? fmt(+v.toPrecision(10)) : null,
    start: show(ast),
    steps: steps.length > 1 ? steps : [],
  };
}
function undefinedMsg(n) {
  const s = show(n);
  if (/tan/.test(s)) return 'That tangent is undefined (tan of 90°, 270°, … has no value).';
  if (/log|ln/.test(s)) return 'Logarithms are only defined for positive numbers.';
  if (/asin|acos/.test(s)) return 'asin and acos only take values from −1 to 1.';
  return "That result isn't a real number (for example, the square root of a negative number).";
}

function simplifyFraction(a, b) {
  if (b === 0) throw new MathError("A fraction can't have 0 on the bottom.");
  const g = gcd2(a, b), s = b < 0 ? -1 : 1;
  const p = s * a / g, qd = s * b / g;
  return { title: 'Simplify a fraction', answer: qd === 1 ? fmt(p) : `${p < 0 ? MINUS : ''}${Math.abs(p)}/${qd}`, steps: [
    { text: 'Find the greatest common divisor', math: `GCD(${Math.abs(a)}, ${Math.abs(b)}) = ${g}` },
    { text: `Divide the top and bottom by ${g}`, math: `${fmt(a)} ÷ ${g} = ${fmt(a / g)},  ${fmt(b)} ÷ ${g} = ${fmt(b / g)}` }],
    alt: fmt(+(a / b).toPrecision(10)) };
}

function sqrtExact(n) {
  n = Math.round(n);
  if (n > 1e12) return { title: 'Square root', answer: fmt(Math.sqrt(n)), steps: [] };
  const [k, mm] = radical(n);
  const steps = [];
  if (mm === 1) steps.push({ text: `${fmt(n)} is a perfect square`, math: `√${n} = √(${k}²) = ${k}` });
  else if (k > 1) steps.push({ text: `Find the largest perfect square that divides ${n}`, math: `${n} = ${k * k} × ${mm}` },
    { text: 'Take its square root out', math: `√${n} = √${k * k} × √${mm} = ${radStr(k, mm)}` });
  else steps.push({ text: `${n} has no square factor other than 1, so √${n} can't be simplified`, math: `√${n}` });
  return { title: 'Square root', answer: radStr(k, mm), alt: mm === 1 ? null : fmt(+Math.sqrt(n).toPrecision(10)), steps };
}

function gcdLcm(fn, nums) {
  if (nums.length < 2) throw new MathError(`${fn.toUpperCase()} needs at least two whole numbers, like ${fn}(12, 18).`);
  if (nums.some(n => Math.abs(n) > 1e12)) throw new MathError('Those numbers are too large.');
  const steps = [];
  let acc = Math.abs(nums[0]);
  for (let i = 1; i < nums.length; i++) {
    const b0 = Math.abs(nums[i]);
    let a = Math.max(acc, b0), b = Math.min(acc, b0);
    if (nums.length > 2) steps.push({ text: `Now combine ${acc} and ${b0}`, math: '' });
    while (b) { const r = a % b; steps.push({ text: 'Divide and keep the remainder', math: `${a} = ${Math.floor(a / b)} × ${b} + ${r}` }); [a, b] = [b, r]; }
    const g = a;
    if (fn === 'gcd') { steps.push({ text: 'The last non-zero remainder is the GCD', math: `GCD = ${g}` }); acc = g; }
    else { const l = acc && b0 ? acc * b0 / g : 0; steps.push({ text: 'LCM = a × b ÷ GCD', math: `${acc} × ${b0} ÷ ${g} = ${l}` }); acc = l; }
  }
  return { title: fn === 'gcd' ? 'Greatest common divisor' : 'Least common multiple',
    answer: `${fn.toUpperCase()}(${nums.map(Math.abs).join(', ')}) = ${acc}`, steps: steps.filter(s => s.math || s.text) };
}

function derivative(src, deg) {
  const ast = parse(src);
  const P = toPoly(ast, deg);
  if (!P) throw new MathError('I can differentiate polynomials, like x³ − 4x + 2.');
  const D = ptrim(P.slice(1).map((c, i) => c * (i + 1)));
  const steps = [{ text: 'Power rule: the derivative of axⁿ is n·a·xⁿ⁻¹, and constants become 0', math: `f(x) = ${polyStr(P)}` }];
  for (let d = P.length - 1; d >= 1; d--) if (P[d]) {
    const term = polyStr(Array.from({ length: d + 1 }, (_, i) => i === d ? P[d] : 0));
    const res = polyStr(Array.from({ length: d }, (_, i) => i === d - 1 ? P[d] * d : 0));
    steps.push({ text: `Bring the power ${d} down and lower it by one`, math: `${term}  →  ${res}` });
  }
  return { title: 'Derivative', answer: `f′(x) = ${polyStr(D)}`, steps, graph: src };
}

// Integer coefficients for a rational polynomial (or null).
function integerize(P) {
  const fr = P.map(c => isInt(c) ? [Math.round(c), 1] : toFraction(c, 1000));
  if (fr.some(f => !f)) return null;
  let L = 1; for (const [, q] of fr) L = L * q / gcd2(L, q);
  let Q = fr.map(([p, q]) => p * (L / q));
  const g = Q.reduce((s, c) => gcd2(s, c), 0) || 1;
  Q = Q.map(c => c / g);
  if (Q[Q.length - 1] < 0) Q = Q.map(c => -c);
  return Q.map(c => c || 0);
}
function factorQuadratic(P) {
  const Q = integerize(P);
  if (!Q) return null;
  const [c, b, a] = Q, D = b * b - 4 * a * c;
  if (D < 0) return null;
  const s = Math.round(Math.sqrt(D));
  if (s * s !== D) return null;
  if (b === 0 && c === 0) return null; // just a·x²: nothing to factor
  // Roots r = (-b ± s) / 2a as reduced fractions p/q -> factor (q·x − p)
  const lead = P[2] / a; // overall constant
  const fac = (num, den) => { const g = gcd2(num, den) || 1; let p = num / g, qd = den / g; if (qd < 0) { p = -p; qd = -qd; } return [p, qd]; };
  const [p1, q1] = fac(-b + s, 2 * a), [p2, q2] = fac(-b - s, 2 * a);
  const k = lead * a / (q1 * q2);
  const lin = (p, qd) => p === 0 ? `${qd === 1 ? '' : qd}x` : `(${qd === 1 ? '' : qd}x ${p > 0 ? MINUS : '+'} ${Math.abs(p)})`;
  const kk = Math.abs(k - 1) < 1e-12 ? '' : Math.abs(k + 1) < 1e-12 ? MINUS : exact(k, 100);
  // A bare "x" factor goes first: x(3x + 2), not (3x + 2)x.
  const fs = [[p1, q1], [p2, q2]].sort((u, v) => (u[0] === 0 ? -1 : 0) - (v[0] === 0 ? -1 : 0));
  const body = p1 === p2 && q1 === q2 ? (p1 === 0 ? lin(p1, q1) + '²' : lin(p1, q1) + '²') : fs.map(([p, qd]) => lin(p, qd)).join('');
  return kk + body;
}
function factorPoly(src, deg) {
  const P = toPoly(parse(src), deg);
  if (!P) throw new MathError('I can factor polynomials in x, like x² − 5x + 6.');
  if (pdeg(P) === 1) return { title: 'Factor', answer: polyStr(P), steps: [{ text: 'A linear expression is already fully factored', math: polyStr(P) }] };
  if (pdeg(P) !== 2) throw new MathError('I can factor quadratics (x² terms). For higher powers, try solving “… = 0”.');
  const f = factorQuadratic(P);
  const Q = integerize(P);
  if (!f || !Q) return { title: 'Factor', answer: polyStr(P), steps: [{ text: "It doesn't factor over whole numbers (its roots aren't rational)", math: polyStr(P) }], graph: src };
  const [c, b, a] = Q;
  return { title: 'Factor', answer: f, graph: src, steps: [
    { text: 'Look for two numbers that multiply to a·c and add to b', math: `a·c = ${fmt(a * c)}, b = ${fmt(b)}` },
    { text: 'Write it as a product', math: `${polyStr(P)} = ${f}` }] };
}

function equation(L, R, deg, src) {
  const xs = hasX(L) || hasX(R);
  if (!xs) {
    const a = evaluate(L, undefined, deg), b = evaluate(R, undefined, deg);
    const t = Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    return { title: 'Check an equation', answer: t ? 'True' : 'False', steps: [
      { text: 'Work out the left side', math: `${show(L)} = ${fmt(a)}` },
      { text: 'Work out the right side', math: `${show(R)} = ${fmt(b)}` },
      { text: t ? 'Both sides are equal' : 'The sides are different', math: `${fmt(a)} ${t ? '=' : '≠'} ${fmt(b)}` }] };
  }
  const PL = toPoly(L, deg), PR = toPoly(R, deg);
  const [lhs, rhs] = src.split('=').map(t => t.trim());
  const graphSrc = rhs === '0' ? lhs : lhs === '0' ? rhs : `(${lhs}) - (${rhs})`;
  if (PL && PR) {
    const P = psub(PL, PR);
    const d = pdeg(P);
    if (d === 0) return { title: 'Solve for x', answer: P[0] === 0 ? 'Every x is a solution' : 'No solution',
      steps: [{ text: 'Move every term to one side', math: `${fmt(P[0])} = 0` },
        { text: P[0] === 0 ? 'This is always true, whatever x is' : "This is never true, so there's no x that works", math: P[0] === 0 ? '0 = 0' : `${fmt(P[0])} ≠ 0` }] };
    if (d === 1) return { ...linear(L, R, PL, PR, deg), graph: graphSrc };
    if (d === 2) return quadratic(L, R, P, graphSrc);
    if (d >= 3) {
      const bound = 1 + Math.max(...P.slice(0, -1).map(c => Math.abs(c / P[d])));
      const roots = findRoots(x => peval(P, x), -bound - 1, bound + 1, 60000);
      return numericResult(roots, [{ text: 'Move every term to one side', math: `${polyStr(P)} = 0` },
        { text: `A degree-${d} polynomial has at most ${d} real solutions; find them numerically`, math: '' }], graphSrc, true);
    }
  }
  const f = x => { try { return evaluate(L, x, deg) - evaluate(R, x, deg); } catch { return NaN; } };
  evaluate(L, 1, deg); evaluate(R, 1, deg); // surface real errors (bad GCD arguments, ...) instead of "no solution"
  const roots = findRoots(f, -100, 100);
  return numericResult(roots, [{ text: 'Rewrite as f(x) = 0', math: `${show(L)} ${MINUS} (${show(R)}) = 0` },
    { text: 'Search −100 ≤ x ≤ 100 for where the sign changes, then narrow each one down', math: '' }], graphSrc, false);
}
function numericResult(roots, steps, graph, complete) {
  const list = roots.map(r => 'x ≈ ' + fmt(+r.toPrecision(8)).replace(/^(-?\d+)$/, '$1'));
  return { title: 'Solve for x', graph, steps: steps.filter(s => s.math || s.text),
    answer: roots.length ? roots.map(r => (isInt(r) ? 'x = ' : 'x ≈ ') + fmt(+r.toPrecision(8))).join(',  ') : 'No real solution found',
    note: roots.length ? (complete ? 'Found numerically.' : `Found numerically between −100 and 100${roots.length >= 12 ? ' (showing the first 12)' : ''}.`) : (complete ? '' : 'No solution between −100 and 100. Try graphing it.'),
    list };
}
function linear(L, R, PL, PR, deg) {
  const a = PL[1] || 0, b = PL[0] || 0, c = PR[1] || 0, d = PR[0] || 0;
  const steps = [];
  const shownStart = `${show(L)} = ${show(R)}`;
  const simple = `${polyStr(PL)} = ${polyStr(PR)}`;
  if (simple !== shownStart) steps.push({ text: 'Simplify each side', math: simple });
  let k = a, rhs = d;
  if (c !== 0) {
    k = a - c;
    steps.push({ text: `${c > 0 ? 'Subtract' : 'Add'} ${polyStr([0, Math.abs(c)])} ${c > 0 ? 'from' : 'to'} both sides`, math: `${polyStr([b, k])} = ${exact(d, 100)}` });
  }
  if (b !== 0) {
    rhs = d - b;
    steps.push({ text: `${b > 0 ? 'Subtract' : 'Add'} ${exact(Math.abs(b), 100)} ${b > 0 ? 'from' : 'to'} both sides`, math: `${polyStr([0, k])} = ${exact(rhs, 100)}` });
  }
  const x = rhs / k;
  if (Math.abs(k - 1) > 1e-12) steps.push({ text: `Divide both sides by ${exact(k, 100)}`, math: `x = ${exact(rhs, 100)} ÷ ${exact(k, 100).replace(/^−.*$/, '($&)')} = ${exact(x)}` });
  const lv = evaluate(L, x, deg), rv = evaluate(R, x, deg);
  steps.push({ text: `Check: put x = ${exact(x)} back in`, math: `left side = ${exact(lv)},  right side = ${exact(rv)}  ✓` });
  const f = isInt(x) ? null : toFraction(x, 1000);
  return { title: 'Solve for x', answer: `x = ${exact(x)}`, alt: f ? `x ≈ ${fmt(+x.toPrecision(8))}` : null, steps };
}
function quadratic(L, R, P, graph) {
  const steps = [{ text: 'Move every term to one side', math: `${polyStr(P)} = 0` }];
  const Q = integerize(P);
  const [c, b, a] = Q || [P[0], P[1], P[2]];
  if (Q && polyStr(Q) !== polyStr(P)) steps.push({ text: 'Scale to whole-number coefficients (same solutions)', math: `${polyStr(Q)} = 0` });
  steps.push({ text: 'Identify a, b and c', math: `a = ${fmt(a)},  b = ${fmt(b)},  c = ${fmt(c)}` });
  const D = b * b - 4 * a * c;
  const pb = v => v < 0 ? `(${fmt(v)})` : fmt(v);
  steps.push({ text: 'Find the discriminant', math: `D = b² ${MINUS} 4ac = ${pb(b)}² ${MINUS} 4·${pb(a)}·${pb(c)} = ${fmt(+D.toPrecision(12))}` });
  const formula = `x = (${MINUS}b ± √D) / 2a = (${fmt(-b)} ± √${pb(+D.toPrecision(12))}) / ${fmt(2 * a)}`;
  if (Math.abs(D) < 1e-12) {
    const x = -b / (2 * a);
    steps.push({ text: 'D = 0, so there is exactly one solution', math: `x = ${MINUS}b / 2a = ${fmt(-b)} / ${fmt(2 * a)} = ${exact(x)}` });
    return { title: 'Solve for x', answer: `x = ${exact(x)}`, alt: isInt(x) ? null : `x ≈ ${fmt(+x.toPrecision(8))}`, steps, graph };
  }
  const intAll = !!Q && Math.abs(D) <= 1e12;
  if (D > 0) {
    steps.push({ text: 'D > 0, so there are two real solutions. Use the quadratic formula', math: formula });
    const r1 = (-b + Math.sqrt(D)) / (2 * a), r2 = (-b - Math.sqrt(D)) / (2 * a);
    const s = Math.round(Math.sqrt(D));
    if (intAll && s * s === D) {
      const [x1, x2] = [r1, r2].sort((p, q) => p - q);
      steps.push({ text: `√${fmt(D)} = ${s}, so split the ±`, math: `x = (${fmt(-b)} + ${s}) / ${fmt(2 * a)} = ${exact(r1)}   or   x = (${fmt(-b)} ${MINUS} ${s}) / ${fmt(2 * a)} = ${exact(r2)}` });
      const f = factorQuadratic(P);
      if (f) steps.push({ text: 'Factored form', math: `${f} = 0` });
      return { title: 'Solve for x', answer: `x = ${exact(x1)}  or  x = ${exact(x2)}`,
        alt: isInt(x1) && isInt(x2) ? null : `x ≈ ${fmt(+x1.toPrecision(8))}  or  x ≈ ${fmt(+x2.toPrecision(8))}`, steps, graph };
    }
    let ex = null;
    if (intAll) {
      const [k, m] = radical(Math.round(D));
      if (k > 1) steps.push({ text: 'Simplify the square root', math: `√${fmt(D)} = ${radStr(k, m)}` });
      ex = radExpr(-b, k, m, 2 * a, false);
    }
    const lo = Math.min(r1, r2), hi = Math.max(r1, r2);
    return { title: 'Solve for x', answer: ex ? `x = ${ex}` : `x ≈ ${fmt(+lo.toPrecision(8))}  or  x ≈ ${fmt(+hi.toPrecision(8))}`,
      alt: ex ? `x ≈ ${fmt(+lo.toPrecision(8))}  or  x ≈ ${fmt(+hi.toPrecision(8))}` : null, steps, graph };
  }
  steps.push({ text: "D < 0, so there are no real solutions (the graph never touches the x-axis). The complex solutions use i = √−1", math: formula });
  let ex;
  if (intAll) {
    // x = −b/2a ± (k√m / 2a)·i
    const [k, m] = radical(Math.round(-D));
    const re = -b / (2 * a), den = Math.abs(2 * a), g = gcd2(k, den), kk = k / g, dd = den / g;
    const im = m === 1 ? (kk === dd ? '' : dd === 1 ? String(kk) : `(${kk}/${dd})`) : (dd === 1 ? `${kk === 1 ? '' : kk}√${m}` : `(${kk === 1 ? '' : kk}√${m}/${dd})`);
    ex = `${re === 0 ? '' : exact(re) + ' '}±${re === 0 ? '' : ' '}${im}i`;
  } else ex = `${fmt(+(-b / (2 * a)).toPrecision(8))} ± ${fmt(+(Math.sqrt(-D) / Math.abs(2 * a)).toPrecision(8))}i`;
  return { title: 'Solve for x', answer: 'No real solutions', alt: `Complex: x = ${ex}`, steps, graph };
}
// (p ± k√m [i]) / q, reduced.
function radExpr(p, k, m, q, imag) {
  const g = gcd2(gcd2(p, k), q) || 1;
  p /= g; k /= g; q /= g;
  if (q < 0) { p = -p; q = -q; }
  const rad = (m === 1 ? String(k) : (k === 1 ? '' : k) + '√' + m) + (imag ? 'i' : '');
  const num = p === 0 ? `±${rad}` : `${fmt(p)} ± ${rad}`;
  return q === 1 ? num : p === 0 ? `±${m === 1 ? k : (k === 1 ? '' : k) + '√' + m}${imag ? 'i' : ''}/${q}` : `(${num}) / ${q}`;
}

/* ---------- compile a function of x for graphing ---------- */
export function compileFn(src, deg) {
  let s = String(src).trim();
  if (!s) return null;
  s = s.replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '');
  if (s.includes('=')) throw new MathError('Write a function like y = x² − 3 (one “=” at the start).');
  const ast = parse(s);
  evaluate(ast, 1, deg); // surfaces unknown-function errors now
  return x => { try { return evaluate(ast, x, deg); } catch { return NaN; } };
}

/* ======================================================================== UI */

export const ICON = (id = 'nmathg') => `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8f7cff"/><stop offset="1" stop-color="#2cc8ea"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="64" height="64" rx="18" fill="url(#${id})"/><rect width="64" height="64" rx="18" fill="url(#${id}h)"/><g fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M21 14.5v13M14.5 21h13M36.5 21h13M16.8 38.3l8.4 8.4M25.2 38.3l-8.4 8.4M36.5 39h13M36.5 46h13"/></g></svg>`;

const EXAMPLES = [
  ['2x + 5 = 17', 'Linear equation'], ['x^2 - 5x + 6 = 0', 'Quadratic'], ['3/4 + 5/6', 'Fractions'],
  ['(2 + 3) × 4^2 - 10', 'Order of operations'], ['15% of 80', 'Percent'], ['factor 360', 'Prime factors'],
  ['gcd(48, 180)', 'Greatest common divisor'], ['sqrt(72)', 'Simplify a root'], ['derivative of x^3 - 4x', 'Derivative'],
  ['12 is what percent of 48', 'Percent'], ['expand (x + 3)(x - 2)', 'Expand'], ['sin(30) + cos(60)', 'Trig (degrees)'],
];
const KEYS = [['x', 'x'], ['x²', '^2'], ['^', '^'], ['√', 'sqrt('], ['π', 'π'], ['(', '('], [')', ')'], ['×', '×'], ['÷', '÷'], ['=', '=']];
const COLORS = ['#a594ff', '#3fd3f2', '#ffb454'];

const CSS = `
.nmath{position:fixed;inset:0;z-index:5;display:grid;place-items:center;padding:24px;background:rgba(5,6,12,.55);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);opacity:0;transition:opacity .22s ease}
.nmath.in{opacity:1}
.nmath-sheet{position:relative;display:flex;flex-direction:column;width:min(1040px,100%);height:min(860px,100%);border-radius:24px;background:linear-gradient(180deg,#141826,#0f121c);border:1px solid rgba(255,255,255,.09);box-shadow:0 40px 120px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.06);overflow:hidden;transform:translateY(18px) scale(.985);transition:transform .32s cubic-bezier(.2,.8,.2,1)}
.nmath.in .nmath-sheet{transform:none}
.nmath-hd{display:flex;align-items:center;gap:16px;padding:16px 18px 14px 20px;border-bottom:1px solid rgba(255,255,255,.07)}
.nmath-brand{display:flex;align-items:center;gap:12px;flex:1}
.nmath-brand svg{width:40px;height:40px;flex:none;filter:drop-shadow(0 6px 14px rgba(120,100,255,.35))}
.nmath-brand h2{margin:0;font-size:17px;font-weight:650;letter-spacing:-.01em}
.nmath-brand p{margin:1px 0 0;font-size:12.5px;color:var(--ntp-mu)}
.nmath-tabs{display:flex;gap:4px;padding:4px;border-radius:12px;background:rgba(255,255,255,.05)}
.nmath-tabs button{padding:7px 16px;border-radius:9px;font-size:13.5px;font-weight:600;color:var(--ntp-mu);transition:background .15s,color .15s}
.nmath-tabs button:hover{color:var(--ntp-tx)}
.nmath-tabs button[aria-selected=true]{background:rgba(255,255,255,.1);color:var(--ntp-tx);box-shadow:0 1px 0 rgba(255,255,255,.08) inset}
.nmath-hbtn{display:grid;place-items:center;min-width:38px;height:38px;padding:0 10px;border-radius:11px;color:var(--ntp-mu);font-size:12.5px;font-weight:700;letter-spacing:.04em;transition:background .15s,color .15s}
.nmath-hbtn:hover{background:rgba(255,255,255,.08);color:var(--ntp-tx)}
.nmath-hbtn svg{width:18px;height:18px}
.nmath-pane{flex:1;min-height:0;display:flex;flex-direction:column}
.nmath-pane[hidden]{display:none}
.nmath-scroll{flex:1;min-height:0;overflow:auto;padding:22px 24px 28px;-webkit-user-select:text;user-select:text}
.nmath-ask{display:flex;gap:10px;align-items:center;padding:8px 8px 8px 18px;border-radius:16px;background:rgba(255,255,255,.055);border:1px solid rgba(255,255,255,.1);transition:border-color .15s,box-shadow .15s}
.nmath-ask:focus-within{border-color:rgba(160,145,255,.65);box-shadow:0 0 0 4px rgba(140,120,255,.16)}
.nmath-ask input{flex:1;height:42px;border:0;outline:0;background:none;font-size:18px;letter-spacing:.01em}
.nmath-ask input::placeholder{color:var(--ntp-dim)}
.nmath-go{height:42px;padding:0 20px;border-radius:12px;background:linear-gradient(135deg,#8f7cff,#3fb9e8);color:#fff;font-weight:650;font-size:14px;box-shadow:0 6px 18px rgba(110,100,255,.3);transition:transform .12s,filter .15s}
.nmath-go:hover{filter:brightness(1.08)}.nmath-go:active{transform:scale(.97)}
.nmath-keys{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0}
.nmath-keys button{min-width:40px;height:34px;padding:0 10px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);font-size:15px;color:#d8dcef;transition:background .12s}
.nmath-keys button:hover{background:rgba(255,255,255,.1)}
.nmath-out{margin-top:20px}
.nmath-err{display:flex;gap:10px;align-items:flex-start;padding:14px 16px;border-radius:14px;background:rgba(244,63,94,.08);border:1px solid rgba(244,63,94,.25);color:#ffc2cc;font-size:14px}
.nmath-card{padding:20px 22px;border-radius:18px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);animation:nmup .3s cubic-bezier(.2,.8,.2,1)}
@keyframes nmup{from{opacity:0;transform:translateY(8px)}}
.nmath-k{font-size:11.5px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--ntp-mu)}
.nmath-q{margin-top:6px;font-size:15px;color:#c9cee3;word-break:break-word}
.nmath-ans{margin-top:10px;font-size:30px;font-weight:650;letter-spacing:-.01em;line-height:1.25;word-break:break-word;background:linear-gradient(90deg,#fff,#cfd5ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.nmath-alt{margin-top:4px;color:var(--ntp-mu);font-size:15px}
.nmath-note{margin-top:8px;color:var(--ntp-mu);font-size:13px}
.nmath-steps{list-style:none;margin:18px 0 0;padding:0;counter-reset:s}
.nmath-steps li{position:relative;padding:10px 0 10px 40px;border-top:1px solid rgba(255,255,255,.06);counter-increment:s}
.nmath-steps li::before{content:counter(s);position:absolute;left:0;top:10px;display:grid;place-items:center;width:26px;height:26px;border-radius:8px;background:rgba(143,124,255,.16);color:#c7bdff;font-size:12.5px;font-weight:700}
.nmath-steps .t{color:#aab1c9;font-size:13.5px}
.nmath-steps .m{margin-top:3px;font-size:16.5px;color:#eef0fa;font-variant-numeric:tabular-nums;word-break:break-word}
.nmath-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.nmath-chip{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);font-size:13px;color:#dfe3f3;transition:background .15s,border-color .15s}
.nmath-chip:hover{background:rgba(255,255,255,.11);border-color:rgba(255,255,255,.16)}
.nmath-chip svg{width:15px;height:15px}
.nmath-sec{margin:26px 0 10px;font-size:12px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--ntp-mu)}
.nmath-ex{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.nmath-ex button{display:flex;flex-direction:column;align-items:flex-start;gap:3px;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.07);text-align:left;transition:background .15s,border-color .15s,transform .15s}
.nmath-ex button:hover{background:rgba(255,255,255,.07);border-color:rgba(160,145,255,.35);transform:translateY(-1px)}
.nmath-ex b{font-weight:600;font-size:14.5px;color:#eef0fa}
.nmath-ex small{font-size:12px;color:var(--ntp-mu)}
.nmath-recent{display:flex;flex-wrap:wrap;gap:8px}
.nmath-g{flex:1;min-height:0;display:grid;grid-template-columns:300px 1fr}
.nmath-gside{padding:20px;border-right:1px solid rgba(255,255,255,.07);overflow:auto}
.nmath-fn{display:flex;align-items:center;gap:10px;padding:0 12px;height:46px;margin-bottom:10px;border-radius:13px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09)}
.nmath-fn:focus-within{border-color:rgba(160,145,255,.6)}
.nmath-fn i{width:11px;height:11px;border-radius:50%;flex:none;box-shadow:0 0 10px currentColor}
.nmath-fn span{color:var(--ntp-mu);font-size:14px;flex:none}
.nmath-fn input{flex:1;border:0;outline:0;background:none;font-size:15px;height:100%}
.nmath-fn.bad{border-color:rgba(244,63,94,.5)}
.nmath-gerr{min-height:18px;margin:-2px 0 10px;color:#ff9fb0;font-size:12.5px}
.nmath-ghelp{margin-top:14px;color:var(--ntp-mu);font-size:12.5px;line-height:1.6}
.nmath-ghelp b{color:#d6dbee;font-weight:600}
.nmath-gwrap{position:relative;min-height:0;overflow:hidden;touch-action:none;cursor:grab}
.nmath-gwrap.drag{cursor:grabbing}
.nmath-gwrap canvas{position:absolute;inset:0;width:100%;height:100%}
.nmath-gread{position:absolute;left:14px;top:12px;padding:6px 10px;border-radius:10px;background:rgba(12,14,22,.8);border:1px solid rgba(255,255,255,.08);font-size:13px;font-variant-numeric:tabular-nums;pointer-events:none}
.nmath-gread:empty{display:none}
.nmath-gz{position:absolute;right:14px;bottom:14px;display:flex;flex-direction:column;gap:6px}
.nmath-gz button{display:grid;place-items:center;width:38px;height:38px;border-radius:11px;background:rgba(20,23,35,.9);border:1px solid rgba(255,255,255,.1);font-size:18px;color:#dfe3f3}
.nmath-gz button:hover{background:rgba(40,44,62,.95)}
@media (max-width:760px){
 .nmath{padding:0}
 .nmath-sheet{width:100%;height:100%;border-radius:0;border:0}
 .nmath-hd{flex-wrap:wrap;gap:10px;padding:12px 12px 10px 14px}
 .nmath-brand p{display:none}
 .nmath-tabs{order:3;flex-basis:100%}
 .nmath-tabs button{flex:1}
 .nmath-scroll{padding:16px 14px 24px}
 .nmath-ask{padding:6px 6px 6px 14px}
 .nmath-ask input{font-size:16px}
 .nmath-go{padding:0 14px}
 .nmath-ans{font-size:25px}
 .nmath-g{grid-template-columns:1fr;grid-template-rows:auto 1fr}
 .nmath-gside{border-right:0;border-bottom:1px solid rgba(255,255,255,.07);padding:12px 14px 4px}
 .nmath-ghelp{display:none}
 .nmath-fn{height:42px;margin-bottom:8px}
}
@media (prefers-reduced-motion:reduce){.nmath,.nmath-sheet,.nmath-card{transition:none!important;animation:none!important}}
`;

// How the typed problem is echoed back: x^2 -> x², * -> ×, - -> −
const pretty = s => String(s).replace(/\^(\d+)(?![\d.])/g, (_, d) => sup(d)).replace(/\*/g, '×').replace(/(\s)-(\s)/g, '$1−$2').replace(/sqrt\s*\(/g, '√(');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const store = {
  get(k, d) { try { const v = localStorage.getItem('nimbusMath.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('nimbusMath.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

/**
 * Builds the Nimbus Math window. Returns { el, open(tab, query), close(), isOpen() }.
 * opts.onClose(): called after the user closes it (Escape, the close button or the backdrop).
 */
export function createNimbusMath(opts = {}) {
  if (!document.getElementById('nmath-css')) {
    const st = document.createElement('style'); st.id = 'nmath-css'; st.textContent = CSS; document.head.append(st);
  }
  let deg = store.get('deg', true);
  const el = document.createElement('div');
  el.className = 'nmath'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'nmath-title');
  el.innerHTML = `<div class="nmath-sheet">
   <header class="nmath-hd">
    <div class="nmath-brand">${ICON('nmathg-sheet')}<div><h2 id="nmath-title">Nimbus Math</h2><p>Your personal math helper.</p></div></div>
    <div class="nmath-tabs" role="tablist"><button role="tab" data-tab="solve" aria-selected="true">Solve</button><button role="tab" data-tab="graph" aria-selected="false">Graph</button></div>
    <button class="nmath-hbtn nmath-ang" title="Angle unit for sin, cos and tan when solving"></button>
    <button class="nmath-hbtn nmath-x" title="Close (Esc)" aria-label="Close Nimbus Math"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
   </header>
   <section class="nmath-pane" data-pane="solve"><div class="nmath-scroll">
    <form class="nmath-ask" autocomplete="off"><input class="nmath-in" type="text" inputmode="text" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="Type a problem, like 2x + 5 = 17" aria-label="Math problem"><button class="nmath-go" type="submit">Solve</button></form>
    <div class="nmath-keys">${KEYS.map(([l, v]) => `<button type="button" data-ins="${esc(v)}" aria-label="Insert ${esc(l)}">${esc(l)}</button>`).join('')}</div>
    <div class="nmath-out" aria-live="polite"></div>
    <div class="nmath-more"></div>
   </div></section>
   <section class="nmath-pane" data-pane="graph" hidden><div class="nmath-g">
    <div class="nmath-gside">
     ${COLORS.map((c, i) => `<label class="nmath-fn"><i style="color:${c};background:${c}"></i><span>y =</span><input data-fn="${i}" spellcheck="false" autocapitalize="off" autocorrect="off" aria-label="Function ${i + 1}" placeholder="${['x^2 - 3', 'sin(x)', '2x + 1'][i]}"></label>`).join('')}
     <div class="nmath-gerr" aria-live="polite"></div>
     <div class="nmath-ghelp"><b>Drag</b> to move, <b>scroll</b> or <b>pinch</b> to zoom. Hover the graph to read values. Graphs use radians for sin, cos and tan.</div>
    </div>
    <div class="nmath-gwrap"><canvas></canvas><div class="nmath-gread"></div>
     <div class="nmath-gz"><button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">${MINUS}</button><button type="button" data-z="reset" aria-label="Reset view" style="font-size:14px">⟲</button></div></div>
   </div></section></div>`;

  const q = s => el.querySelector(s);
  const input = q('.nmath-in'), out = q('.nmath-out'), more = q('.nmath-more');
  let tab = 'solve', graph = null;

  /* --- header --- */
  const angBtn = q('.nmath-ang');
  const paintAng = () => { angBtn.textContent = deg ? 'DEG' : 'RAD'; angBtn.setAttribute('aria-label', `Angle unit: ${deg ? 'degrees' : 'radians'}. Switch`); };
  paintAng();
  angBtn.onclick = () => { deg = !deg; store.set('deg', deg); paintAng(); if (input.value.trim() && out.firstChild) run(input.value, false); };
  q('.nmath-x').onclick = () => api.close(true);
  el.addEventListener('pointerdown', e => { if (e.target === el) api.close(true); });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); api.close(true); }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = [...el.querySelectorAll('button,input')].filter(x => !x.closest('[hidden]') && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => setTab(b.dataset.tab));
  function setTab(t) {
    tab = t;
    el.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== t; });
    angBtn.style.visibility = t === 'graph' ? 'hidden' : '';
    if (t === 'graph') { if (!graph) graph = makeGraph(); graph.resize(); setTimeout(() => q('[data-fn="0"]').focus({ preventScroll: true }), 30); }
    else setTimeout(() => input.focus({ preventScroll: true }), 30);
  }

  /* --- solve --- */
  q('.nmath-keys').addEventListener('click', e => {
    const b = e.target.closest('[data-ins]'); if (!b) return;
    const v = b.dataset.ins, s = input.selectionStart ?? input.value.length, t = input.selectionEnd ?? s;
    input.value = input.value.slice(0, s) + v + input.value.slice(t);
    input.focus(); input.setSelectionRange(s + v.length, s + v.length);
  });
  q('.nmath-ask').addEventListener('submit', e => { e.preventDefault(); run(input.value, true); });
  more.addEventListener('click', e => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    input.value = b.dataset.q; run(b.dataset.q, true); input.focus({ preventScroll: true });
    q('.nmath-scroll').scrollTo({ top: 0, behavior: 'smooth' });
  });
  out.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'graph') { setTab('graph'); graph.set(0, b.dataset.src); }
    else if (a === 'copy') {
      const txt = b.dataset.copy;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => {
        b.lastChild.textContent = 'Copied'; setTimeout(() => { b.lastChild.textContent = 'Copy answer'; }, 1400);
      }).catch(() => { b.lastChild.textContent = 'Copy failed'; });
    } else if (a === 'zero') { input.value = b.dataset.src + ' = 0'; run(input.value, true); }
  });

  function renderMore() {
    const hist = store.get('history', []);
    more.innerHTML = (hist.length ? `<div class="nmath-sec">Recent</div><div class="nmath-recent">${hist.map(h => `<button class="nmath-chip" data-q="${esc(h)}">${esc(h)}</button>`).join('')}</div>` : '') +
      `<div class="nmath-sec">Try an example</div><div class="nmath-ex">${EXAMPLES.map(([e, d]) => `<button data-q="${esc(e)}"><b>${esc(e.replace(/\^2/g, '²').replace(/\^3/g, '³'))}</b><small>${esc(d)}</small></button>`).join('')}</div>`;
  }
  function remember(s) {
    const h = store.get('history', []).filter(x => x !== s);
    h.unshift(s); store.set('history', h.slice(0, 10)); renderMore();
  }
  const ic = {
    copy: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M13 4.5V4a1.5 1.5 0 0 0-1.5-1.5h-7A1.5 1.5 0 0 0 3 4v7a1.5 1.5 0 0 0 1.5 1.5H5"/></svg>',
    graph: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3v14h14"/><path d="M5.5 13c2-6 4-6 5.5-2s3.5 3.5 5-3"/></svg>',
    zero: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 8h12M4 12h12"/></svg>',
  };
  function run(src, save) {
    const s = String(src).trim();
    if (!s) { out.innerHTML = ''; return; }
    let r;
    try { r = solve(s, deg); }
    catch (err) {
      const msg = err instanceof MathError ? err.message : "Something went wrong working that out. Check the problem and try again.";
      out.innerHTML = `<div class="nmath-err" role="alert"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" style="flex:none;margin-top:1px"><circle cx="10" cy="10" r="7.5"/><path d="M10 6v5M10 14v.01" stroke-linecap="round"/></svg><div>${esc(msg)}</div></div>`;
      return;
    }
    if (save) remember(s);
    const steps = (r.steps || []).filter(x => x.math || x.text);
    const copy = r.answer + (r.alt && !/^Complex/.test(r.alt) ? '' : '');
    out.innerHTML = `<div class="nmath-card">
      <div class="nmath-k">${esc(r.title)}</div>
      <div class="nmath-q">${esc(pretty(s))}</div>
      <div class="nmath-ans">${esc(r.answer)}</div>
      ${r.alt ? `<div class="nmath-alt">${esc(r.alt)}</div>` : ''}
      ${r.note ? `<div class="nmath-note">${esc(r.note)}</div>` : ''}
      ${steps.length ? `<ol class="nmath-steps">${steps.map(st => `<li>${st.text ? `<div class="t">${esc(st.text)}</div>` : ''}${st.math ? `<div class="m">${esc(st.math)}</div>` : ''}</li>`).join('')}</ol>` : ''}
      <div class="nmath-acts">
        <button class="nmath-chip" data-act="copy" data-copy="${esc(copy)}">${ic.copy}<span>Copy answer</span></button>
        ${r.graph ? `<button class="nmath-chip" data-act="graph" data-src="${esc(r.graph)}">${ic.graph}<span>Graph it</span></button>` : ''}
        ${r.title === 'Expression in x' ? `<button class="nmath-chip" data-act="zero" data-src="${esc(s)}">${ic.zero}<span>Solve = 0</span></button>` : ''}
      </div></div>`;
  }

  /* --- graph --- */
  function makeGraph() {
    const wrap = q('.nmath-gwrap'), cv = q('canvas'), ctx = cv.getContext('2d'), read = q('.nmath-gread'), gerr = q('.nmath-gerr');
    const inputs = [...el.querySelectorAll('[data-fn]')];
    const saved = store.get('graph', ['x^2 - 3', 'sin(x)', '']);
    inputs.forEach((inp, i) => { inp.value = saved[i] || ''; });
    let fns = [], W = 0, H = 0, dpr = 1;
    const view = { cx: 0, cy: 0, s: 40 }; // centre and pixels per unit
    let hover = null;
    function compile() {
      const errs = [];
      fns = inputs.map((inp, i) => {
        inp.closest('.nmath-fn').classList.remove('bad');
        if (!inp.value.trim()) return null;
        try { return compileFn(inp.value, false); }
        catch (e) { inp.closest('.nmath-fn').classList.add('bad'); errs.push(`y${i + 1}: ${e instanceof MathError ? e.message : 'Check this function.'}`); return null; }
      });
      gerr.textContent = errs[0] || '';
      store.set('graph', inputs.map(i => i.value));
    }
    const X = px => view.cx + (px - W / 2) / view.s, Y = py => view.cy - (py - H / 2) / view.s;
    const PX = x => W / 2 + (x - view.cx) * view.s, PY = y => H / 2 - (y - view.cy) * view.s;
    function niceStep(px) { const raw = px / view.s, p = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 5, 10].map(k => k * p).find(v => v >= raw); }
    const lab = v => { const s = Math.abs(v) < 1e-10 ? '0' : fmt(+v.toPrecision(6)); return s; };
    let raf = 0;
    const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); };
    function paint() {
      if (!W || !H) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const step = niceStep(80), minor = step / 5;
      // minor grid
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,.035)';
      ctx.beginPath();
      for (let x = Math.ceil(X(0) / minor) * minor; x <= X(W); x += minor) { const p = Math.round(PX(x)) + .5; ctx.moveTo(p, 0); ctx.lineTo(p, H); }
      for (let y = Math.ceil(Y(H) / minor) * minor; y <= Y(0); y += minor) { const p = Math.round(PY(y)) + .5; ctx.moveTo(0, p); ctx.lineTo(W, p); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.08)';
      ctx.beginPath();
      for (let x = Math.ceil(X(0) / step) * step; x <= X(W); x += step) { const p = Math.round(PX(x)) + .5; ctx.moveTo(p, 0); ctx.lineTo(p, H); }
      for (let y = Math.ceil(Y(H) / step) * step; y <= Y(0); y += step) { const p = Math.round(PY(y)) + .5; ctx.moveTo(0, p); ctx.lineTo(W, p); }
      ctx.stroke();
      // axes
      const ax = Math.min(Math.max(PY(0), 0), H), ay = Math.min(Math.max(PX(0), 0), W);
      ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(0, Math.round(ax) + .5); ctx.lineTo(W, Math.round(ax) + .5); ctx.moveTo(Math.round(ay) + .5, 0); ctx.lineTo(Math.round(ay) + .5, H); ctx.stroke();
      // labels
      ctx.fillStyle = 'rgba(214,219,238,.6)'; ctx.font = '11.5px system-ui,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const ly = ax > H - 20 ? H - 18 : ax + 5;
      for (let x = Math.ceil(X(0) / step) * step; x <= X(W); x += step) if (Math.abs(x) > step / 2) ctx.fillText(lab(x), PX(x), ly);
      ctx.textAlign = ay > W - 40 ? 'right' : 'left'; ctx.textBaseline = 'middle';
      const lx = ay > W - 40 ? W - 6 : ay + 6;
      for (let y = Math.ceil(Y(H) / step) * step; y <= Y(0); y += step) if (Math.abs(y) > step / 2) ctx.fillText(lab(y), lx, PY(y));
      // curves
      fns.forEach((f, i) => {
        if (!f) return;
        ctx.strokeStyle = COLORS[i]; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
        ctx.shadowColor = COLORS[i]; ctx.shadowBlur = 8;
        ctx.beginPath();
        let pen = false, prev = null;
        for (let px = 0; px <= W; px += .5) {
          const y = f(X(px)), py = PY(y);
          if (!Number.isFinite(y) || Math.abs(py) > H * 50) { pen = false; prev = null; continue; }
          if (pen && prev !== null && Math.abs(py - prev) > H * 1.5) pen = false; // asymptote
          pen ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
          pen = true; prev = py;
        }
        ctx.stroke(); ctx.shadowBlur = 0;
      });
      // hover readout
      read.textContent = '';
      if (hover) {
        let best = null;
        fns.forEach((f, i) => { if (!f) return; const x = X(hover.x), y = f(x); if (!Number.isFinite(y)) return; const d = Math.abs(PY(y) - hover.y); if (!best || d < best.d) best = { d, x, y, i }; });
        if (best && best.d < 60) {
          const px = PX(best.x), py = PY(best.y);
          ctx.fillStyle = COLORS[best.i]; ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#0f121c'; ctx.lineWidth = 2; ctx.stroke();
          read.textContent = `y${best.i + 1}:  x = ${lab(best.x)},  y = ${lab(best.y)}`;
        }
      }
    }
    function resize() {
      const r = wrap.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2); W = r.width; H = r.height;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      draw();
    }
    new ResizeObserver(resize).observe(wrap);
    inputs.forEach(inp => inp.addEventListener('input', () => { compile(); draw(); }));
    // pan / zoom
    const pts = new Map(); let pinch = null;
    const zoomAt = (k, px, py) => { const x = X(px), y = Y(py); view.s = Math.min(Math.max(view.s * k, 1e-3), 1e6); view.cx = x - (px - W / 2) / view.s; view.cy = y + (py - H / 2) / view.s; draw(); };
    wrap.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      wrap.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY }); wrap.classList.add('drag');
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) }; }
    });
    wrap.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') { hover = { x: e.offsetX, y: e.offsetY }; draw(); } return; }
      if (pts.size === 2 && pinch) {
        pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.d > 0) zoomAt(d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
        pinch.d = d; return;
      }
      view.cx -= (e.offsetX - p.x) / view.s; view.cy += (e.offsetY - p.y) / view.s;
      pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY }); hover = e.pointerType === 'mouse' ? { x: e.offsetX, y: e.offsetY } : null; draw();
    });
    const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) wrap.classList.remove('drag'); };
    wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);
    wrap.addEventListener('pointerleave', () => { hover = null; draw(); });
    wrap.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.pow(1.0015, -e.deltaY), e.offsetX, e.offsetY); }, { passive: false });
    q('.nmath-gz').addEventListener('click', e => {
      const b = e.target.closest('[data-z]'); if (!b) return;
      if (b.dataset.z === 'reset') { view.cx = 0; view.cy = 0; view.s = 40; draw(); } else zoomAt(b.dataset.z === 'in' ? 1.5 : 1 / 1.5, W / 2, H / 2);
    });
    compile();
    return {
      resize, recompile() { compile(); draw(); },
      set(i, src) {
        const s = String(src).replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '');
        inputs[i].value = s;
        // Show the result on its own: clear the starter examples (never anything the visitor typed).
        inputs.forEach((inp, j) => { if (j !== i && ['x^2 - 3', 'sin(x)'].includes(inp.value.trim())) inp.value = ''; });
        compile(); view.cx = 0; view.cy = 0; view.s = 40; draw();
      },
    };
  }

  /* --- open / close --- */
  let lastFocus = null, closeT = 0;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const api = {
    el,
    isOpen: () => !el.hidden && el.classList.contains('in'),
    open(t = 'solve', query = '') {
      clearTimeout(closeT);
      lastFocus = document.activeElement;
      if (!more.firstChild) renderMore();
      el.hidden = false; el.offsetWidth; el.classList.add('in');
      setTab(t);
      if (query) { input.value = query; run(query, true); }
    },
    close(byUser) {
      if (el.hidden) return;
      el.classList.remove('in');
      closeT = setTimeout(() => { el.hidden = true; }, reduce() ? 0 : 230);
      if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
      if (byUser && opts.onClose) opts.onClose();
    },
  };
  return api;
}
