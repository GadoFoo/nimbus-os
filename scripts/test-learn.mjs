#!/usr/bin/env node
// Checks every Nimbus Math practice generator: the correct answer is accepted, distractors are rejected,
// prompts contain no NaN/undefined, and every method id a generator points to exists.
//   node scripts/test-learn.mjs
const E = await import(new URL('../public/ntp/math.js', import.meta.url).href);
const { _test: T, METHODS } = await import(new URL('../public/ntp/learn.js', import.meta.url).href);
let fails = 0; const bad = (...a) => { fails++; if (fails < 25) console.log('FAIL', ...a); };
for (const c of T.COURSES) for (const id of c.gens) {
  if (!T.BY_ID[T.GENS[id].method]) bad(id, 'unknown method', T.GENS[id].method);
  for (let i = 0; i < 300; i++) {
    const q = T.makeQ(id, E);
    const txt = q.prompt + ' ' + q.show + ' ' + JSON.stringify(q.steps);
    if (/NaN|undefined|Infinity/.test(txt)) { bad(id, 'bad text', txt.slice(0, 160)); continue; }
    if (!q.steps.length) bad(id, 'no steps', q.prompt);
    const ok = T.checkPractice(E, q, q.show);
    if (ok !== true) bad(id, 'correct answer rejected', q.prompt, '|', q.show, '->', ok);
    const opts = new Set(); for (const w of q.wrong || []) if (w !== q.show && T.checkPractice(E, q, w) !== true) opts.add(w);
    if (opts.size < 3 && q.kind !== 'num') bad(id, 'too few distinct distractors', q.prompt, [...opts]);
    if (q.kind === 'num' && T.checkPractice(E, q, String(+q.ans.toFixed(2))) !== true && Number.isInteger(+q.ans.toFixed(2))) bad(id, 'plain number rejected', q.prompt, q.ans);
  }
}
for (const [qq, want] of [['pythagorean theorem', 'pythagorean'], ['how do i find slope', 'slope'], ['area of a circle', 'circles'], ['percent change', 'percent-change'], ['quadratic formula', 'quadratic-formula'], ['mean median mode', 'statistics']]) {
  const r = T.searchMethods(qq); if (!r.length || r[0].id !== want) bad('search', qq, '->', r.map(x => x.id).join(','));
}
console.log(`${METHODS.length} methods, ${T.COURSES.reduce((a, c) => a + c.gens.length, 0)} generators; ${fails ? fails + ' failures' : 'all checks passed'}`);
process.exit(fails ? 1 : 0);
