// Chess: full legal move generation (castling, en passant, promotion), check, checkmate, stalemate,
// fifty-move rule, threefold repetition and insufficient material. Seat 0 plays white, seat 1 black.
const FILES = 'abcdefgh';
const sqName = i => FILES[i & 7] + ((i >> 3) + 1);
const sqIndex = s => (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
const colorOf = p => p ? (p === p.toUpperCase() ? 'w' : 'b') : null;
const other = c => c === 'w' ? 'b' : 'w';
const N_OFF = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const K_OFF = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]], BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const at = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;

function startBoard() {
  const b = Array(64).fill('');
  'RNBQKBNR'.split('').forEach((p, f) => { b[f] = p; b[56 + f] = p.toLowerCase(); b[8 + f] = 'P'; b[48 + f] = 'p'; });
  return b;
}

export function attacked(b, sq, by) {
  const f = sq & 7, r = sq >> 3;
  const pr = by === 'w' ? r - 1 : r + 1, pawn = by === 'w' ? 'P' : 'p';
  for (const df of [-1, 1]) { const i = at(f + df, pr); if (i >= 0 && b[i] === pawn) return true; }
  const knight = by === 'w' ? 'N' : 'n', king = by === 'w' ? 'K' : 'k';
  for (const [df, dr] of N_OFF) { const i = at(f + df, r + dr); if (i >= 0 && b[i] === knight) return true; }
  for (const [df, dr] of K_OFF) { const i = at(f + df, r + dr); if (i >= 0 && b[i] === king) return true; }
  const slide = (dirs, kinds) => dirs.some(([df, dr]) => {
    for (let k = 1; k < 8; k++) {
      const i = at(f + df * k, r + dr * k); if (i < 0) return false;
      if (b[i]) return colorOf(b[i]) === by && kinds.includes(b[i].toUpperCase());
    }
    return false;
  });
  return slide(ROOK, 'RQ') || slide(BISHOP, 'BQ');
}
const kingSq = (b, c) => b.indexOf(c === 'w' ? 'K' : 'k');
export const inCheck = (s, c = s.turn) => attacked(s.b, kingSq(s.b, c), other(c));

function pseudo(s) {
  const out = [], b = s.b, c = s.turn;
  for (let i = 0; i < 64; i++) {
    const p = b[i]; if (!p || colorOf(p) !== c) continue;
    const f = i & 7, r = i >> 3, t = p.toUpperCase();
    const add = (to, extra = {}) => out.push({ from: i, to, ...extra });
    if (t === 'P') {
      const dir = c === 'w' ? 1 : -1, start = c === 'w' ? 1 : 6, last = c === 'w' ? 7 : 0;
      const push = (to, extra) => (to >> 3) === last ? 'qrbn'.split('').forEach(q => add(to, { ...extra, promo: q })) : add(to, extra);
      const one = at(f, r + dir);
      if (one >= 0 && !b[one]) { push(one); const two = at(f, r + 2 * dir); if (r === start && !b[two]) add(two, { double: true }); }
      for (const df of [-1, 1]) {
        const to = at(f + df, r + dir); if (to < 0) continue;
        if (b[to] && colorOf(b[to]) !== c) push(to);
        else if (to === s.ep) add(to, { ep: true });
      }
    } else if (t === 'N' || t === 'K') {
      for (const [df, dr] of t === 'N' ? N_OFF : K_OFF) { const to = at(f + df, r + dr); if (to >= 0 && colorOf(b[to]) !== c) add(to); }
      if (t === 'K' && i === (c === 'w' ? 4 : 60) && !attacked(b, i, other(c))) {
        const home = c === 'w' ? 0 : 56, [K, Q] = c === 'w' ? ['K', 'Q'] : ['k', 'q'];
        if (s.castle.includes(K) && !b[home + 5] && !b[home + 6] && b[home + 7] === (c === 'w' ? 'R' : 'r') && !attacked(b, home + 5, other(c)) && !attacked(b, home + 6, other(c))) add(home + 6, { castle: 'K' });
        if (s.castle.includes(Q) && !b[home + 1] && !b[home + 2] && !b[home + 3] && b[home] === (c === 'w' ? 'R' : 'r') && !attacked(b, home + 3, other(c)) && !attacked(b, home + 2, other(c))) add(home + 2, { castle: 'Q' });
      }
    } else {
      const dirs = t === 'R' ? ROOK : t === 'B' ? BISHOP : ROOK.concat(BISHOP);
      for (const [df, dr] of dirs) for (let k = 1; k < 8; k++) {
        const to = at(f + df * k, r + dr * k); if (to < 0) break;
        if (!b[to]) add(to); else { if (colorOf(b[to]) !== c) add(to); break; }
      }
    }
  }
  return out;
}

function apply(s, m) {
  const b = s.b.slice(), p = b[m.from], c = s.turn, captured = m.ep ? b[m.to + (c === 'w' ? -8 : 8)] : b[m.to];
  b[m.to] = m.promo ? (c === 'w' ? m.promo.toUpperCase() : m.promo) : p; b[m.from] = '';
  if (m.ep) b[m.to + (c === 'w' ? -8 : 8)] = '';
  if (m.castle) { const home = c === 'w' ? 0 : 56; if (m.castle === 'K') { b[home + 5] = b[home + 7]; b[home + 7] = ''; } else { b[home + 3] = b[home]; b[home] = ''; } }
  let castle = s.castle;
  const strip = chars => { for (const ch of chars) castle = castle.replace(ch, ''); };
  if (p === 'K') strip('KQ'); if (p === 'k') strip('kq');
  for (const [sq, ch] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) if (m.from === sq || m.to === sq) strip(ch);
  return { b, castle, ep: m.double ? (m.from + m.to) / 2 : -1, half: p.toUpperCase() === 'P' || captured ? 0 : s.half + 1, captured };
}

export function legalMoves(s) {
  return pseudo(s).filter(m => { const n = apply(s, m); return !attacked(n.b, kingSq(n.b, s.turn), other(s.turn)); });
}
const posKey = s => s.b.map(p => p || '.').join('') + s.turn + s.castle + s.ep;

function san(s, m, all) {
  const p = s.b[m.from].toUpperCase();
  if (m.castle) return m.castle === 'K' ? 'O-O' : 'O-O-O';
  const capture = !!s.b[m.to] || m.ep;
  let out = '';
  if (p === 'P') out = (capture ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
  else {
    const rivals = all.filter(o => o.to === m.to && o.from !== m.from && s.b[o.from] === s.b[m.from]);
    let dis = '';
    if (rivals.length) {
      if (!rivals.some(o => (o.from & 7) === (m.from & 7))) dis = FILES[m.from & 7];
      else if (!rivals.some(o => (o.from >> 3) === (m.from >> 3))) dis = String((m.from >> 3) + 1);
      else dis = sqName(m.from);
    }
    out = p + dis + (capture ? 'x' : '') + sqName(m.to);
  }
  return out;
}

function insufficient(b) {
  const pieces = b.map((p, i) => [p, i]).filter(([p]) => p && p.toUpperCase() !== 'K');
  if (!pieces.length) return true;
  if (pieces.length === 1 && 'NB'.includes(pieces[0][0].toUpperCase())) return true;
  if (pieces.every(([p]) => p.toUpperCase() === 'B')) {
    const shade = i => ((i & 7) + (i >> 3)) % 2;
    return new Set(pieces.map(([, i]) => shade(i))).size === 1;
  }
  return false;
}

export const chess = {
  id: 'chess', name: 'Chess', min: 2, max: 2,
  init() {
    const s = { b: startBoard(), turn: 'w', castle: 'KQkq', ep: -1, half: 0, full: 1, hist: [], last: null, reps: {}, over: false, winner: null, reason: '', drawOffer: null, captured: { w: [], b: [] } };
    s.reps[posKey(s)] = 1;
    return s;
  },
  act(s, seat, a) {
    if (s.over) throw new Error('This game is over.');
    const me = seat === 0 ? 'w' : 'b';
    if (a.resign) { s.over = true; s.winner = 1 - seat; s.reason = (me === 'w' ? 'White' : 'Black') + ' resigned'; return; }
    if (a.draw === 'offer') { if (s.drawOffer !== null) throw new Error('A draw offer is already open.'); s.drawOffer = seat; return; }
    if (a.draw === 'accept') { if (s.drawOffer !== 1 - seat) throw new Error('There’s no draw offer to accept.'); s.over = true; s.winner = null; s.reason = 'Draw agreed'; return; }
    if (a.draw === 'decline') { if (s.drawOffer !== 1 - seat) throw new Error('There’s no draw offer to decline.'); s.drawOffer = null; return; }
    if (typeof a.move !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(a.move)) throw new Error('That isn’t a move.');
    if (s.turn !== me) throw new Error('It’s not your turn.');
    const from = sqIndex(a.move.slice(0, 2)), to = sqIndex(a.move.slice(2, 4)), promo = a.move[4] || null;
    const all = legalMoves(s);
    const m = all.find(x => x.from === from && x.to === to && (x.promo || null) === (promo || (x.promo ? 'q' : null)));
    if (!m) throw new Error('That move isn’t legal.');
    let note = san(s, m, all);
    const n = apply(s, m);
    if (n.captured) s.captured[me].push(n.captured);
    Object.assign(s, { b: n.b, castle: n.castle, ep: n.ep, half: n.half, turn: other(s.turn), last: [from, to], drawOffer: null });
    if (me === 'b') s.full++;
    const key = posKey(s); s.reps[key] = (s.reps[key] || 0) + 1;
    const replies = legalMoves(s), check = inCheck(s);
    if (!replies.length) {
      s.over = true;
      if (check) { s.winner = seat; s.reason = 'Checkmate'; note += '#'; } else { s.winner = null; s.reason = 'Stalemate'; }
    } else {
      if (check) note += '+';
      if (s.half >= 100) { s.over = true; s.reason = 'Draw by the fifty-move rule'; }
      else if (s.reps[key] >= 3) { s.over = true; s.reason = 'Draw by threefold repetition'; }
      else if (insufficient(s.b)) { s.over = true; s.reason = 'Draw: not enough material to checkmate'; }
    }
    s.hist.push(note);
  },
  view(s, seat) {
    const mine = seat === 0 ? 'w' : seat === 1 ? 'b' : null;
    return {
      board: s.b, turn: s.turn === 'w' ? 0 : 1, history: s.hist, last: s.last && s.last.map(sqName), check: !s.over && inCheck(s),
      moves: !s.over && mine === s.turn ? legalMoves(s).map(m => sqName(m.from) + sqName(m.to) + (m.promo || '')) : [],
      over: s.over, winner: s.winner, reason: s.reason, drawOffer: s.drawOffer, captured: s.captured,
    };
  },
  turnOf: s => s.over ? null : (s.turn === 'w' ? 0 : 1),
  result: s => s.over ? { winners: s.winner === null ? [] : [s.winner], draw: s.winner === null, text: s.reason } : null,
  leave(s, seat) { if (!s.over) { s.over = true; s.winner = 1 - seat; s.reason = (seat === 0 ? 'White' : 'Black') + ' left the game'; } },
};
