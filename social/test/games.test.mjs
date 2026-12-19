// Rule tests for the server-side game modules. Run: node test/games.test.mjs
import { GAMES, rng } from '../src/games/index.js';
import { legalMoves, inCheck } from '../src/games/chess.js';
import { total } from '../src/games/blackjack.js';

let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log('FAIL', msg); } };
const throws = (fn, msg) => { try { fn(); ok(false, msg + ' (did not throw)'); } catch { ok(true, msg); } };
const ctx = () => ({ rng, now: Date.now() });

/* ---- chess: perft counts from well-known positions ---- */
function fromFEN(fen) {
  const [pos, turn, castle, ep] = fen.split(' ');
  const b = Array(64).fill('');
  pos.split('/').forEach((row, i) => { let f = 0; for (const ch of row) { if (/\d/.test(ch)) f += +ch; else b[(7 - i) * 8 + f++] = ch; } });
  return { b, turn, castle: castle === '-' ? '' : castle, ep: ep === '-' ? -1 : (ep.charCodeAt(1) - 49) * 8 + ep.charCodeAt(0) - 97, half: 0, full: 1, hist: [], reps: {}, over: false, captured: { w: [], b: [] }, drawOffer: null };
}
const sq = i => 'abcdefgh'[i & 7] + ((i >> 3) + 1);
function perft(s, d) {
  if (!d) return 1;
  let n = 0;
  for (const m of legalMoves(s)) {
    const t = structuredClone(s);
    GAMES.chess.act(t, s.turn === 'w' ? 0 : 1, { move: sq(m.from) + sq(m.to) + (m.promo || '') });
    n += d === 1 ? 1 : perft(t, d - 1);
  }
  return n;
}
// The game ends on repetition etc., which perft ignores; these positions don't hit those rules at these depths.
const P = [
  ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', [20, 400, 8902]],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', [48, 2039]],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -', [14, 191, 2812]],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq -', [6, 264, 9467]],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ -', [44, 1486]],
];
for (const [fen, counts] of P) counts.forEach((c, i) => { const got = perft(fromFEN(fen), i + 1); ok(got === c, `perft ${fen} depth ${i + 1}: ${got} (want ${c})`); });

// Fool's mate: checkmate detection and SAN
{
  const s = GAMES.chess.init();
  for (const [seat, mv] of [[0, 'f2f3'], [1, 'e7e5'], [0, 'g2g4'], [1, 'd8h4']]) GAMES.chess.act(s, seat, { move: mv });
  ok(s.over && s.winner === 1 && s.reason === 'Checkmate', 'fool’s mate is checkmate');
  ok(s.hist.join(' ') === 'f3 e5 g4 Qh4#', 'SAN history: ' + s.hist.join(' '));
  throws(() => GAMES.chess.act(s, 0, { move: 'e2e4' }), 'no moves after mate');
}
{
  const s = GAMES.chess.init();
  throws(() => GAMES.chess.act(s, 1, { move: 'e7e5' }), 'black cannot move first');
  throws(() => GAMES.chess.act(s, 0, { move: 'e2e5' }), 'illegal pawn move');
  throws(() => GAMES.chess.act(s, 0, { move: 'zz' }), 'garbage move');
  GAMES.chess.act(s, 0, { move: 'e2e4' });
  ok(GAMES.chess.view(s, 0).moves.length === 0 && GAMES.chess.view(s, 1).moves.length === 20, 'only the side to move gets moves');
}
// Stalemate
{ const s = fromFEN('7k/5Q2/6K1/8/8/8/8/8 b - -'); ok(legalMoves(s).length === 0 && !inCheck(s), 'stalemate position has no moves and no check'); }
{ const s = fromFEN('k7/8/1K6/8/8/8/8/2Q5 w - -'); GAMES.chess.act(s, 0, { move: 'c1c7' }); ok(s.over && s.reason === 'Stalemate' && s.winner === null, 'stalemate detected: ' + s.reason); }
// Promotion (underpromotion to knight)
{ const s = fromFEN('8/P7/8/8/8/8/8/k6K w - -'); GAMES.chess.act(s, 0, { move: 'a7a8n' }); ok(s.b[56] === 'N', 'underpromotion to knight'); }
// Insufficient material
{ const s = fromFEN('8/8/8/8/8/8/1q6/K2k4 w - -'); GAMES.chess.act(s, 0, { move: 'a1b2' }); ok(s.over && /material/.test(s.reason), 'K vs K is a draw: ' + s.reason); }

/* ---- connect four ---- */
{
  const g = GAMES.connect4, s = g.init();
  for (const [seat, col] of [[0, 0], [1, 1], [0, 0], [1, 1], [0, 0], [1, 1]]) g.act(s, seat, { col });
  throws(() => g.act(s, 1, { col: 3 }), 'connect4 turn order');
  g.act(s, 0, { col: 0 });
  ok(s.over && s.winner === 0 && s.line.length === 4, 'vertical four wins');
  const d = g.init();
  for (let c = 0; c < 6; c++) { g.act(d, d.turn, { col: c }); g.act(d, d.turn, { col: c }); g.act(d, d.turn, { col: c }); }
  ok(!d.over, 'not over mid-board');
  const f = g.init();
  for (let i = 0; i < 6; i++) g.act(f, f.turn, { col: 6 });
  throws(() => g.act(f, f.turn, { col: 6 }), 'full column rejected');
  const dg = g.init(); // draw: fill the board in a pattern that never makes four
  const order = [0, 1, 2, 3, 4, 5, 6];
  let guard = 0;
  while (!dg.over && guard++ < 200) { const cols = order.filter(c => dg.g[5 * 7 + c] === -1); g.act(dg, dg.turn, { col: cols[(guard * 3) % cols.length] }); }
  ok(dg.over, 'connect4 game always ends');
}

/* ---- color clash (UNO-style) ---- */
for (let game = 0; game < 300; game++) {
  const g = GAMES.cards, n = 2 + (game % 5), c = ctx(), s = g.init(n, c);
  ok(s.hands.every(h => h.length >= 7) && s.discard.length === 1, 'deal');
  let moves = 0;
  while (!s.over && moves++ < 3000) {
    const v = g.view(s, s.turn);
    const totalCards = s.deck.length + s.discard.length + s.hands.reduce((a, h) => a + h.length, 0);
    if (totalCards !== 108) { ok(false, 'card count stays 108, got ' + totalCards); break; }
    if (v.playable.length) {
      const card = s.hands[s.turn].find(x => x.id === v.playable[0]);
      g.act(s, s.turn, { play: card.id, color: card.c ? undefined : 'blue' }, c);
    } else if (v.drew === false) g.act(s, s.turn, { draw: true }, c);
    else g.act(s, s.turn, { pass: true }, c);
  }
  ok(s.over && s.hands[s.winner].length === 0, `color clash ${n}p game ends with a winner (${moves} moves)`);
}
{
  const g = GAMES.cards, c = ctx(), s = g.init(3, c);
  const other = (s.turn + 1) % 3;
  throws(() => g.act(s, other, { draw: true }, c), 'cards: out-of-turn draw rejected');
  const bad = s.hands[s.turn].find(x => x.c && x.c !== s.color && x.v !== s.top.v);
  if (bad) throws(() => g.act(s, s.turn, { play: bad.id }, c), 'cards: non-matching card rejected');
  throws(() => g.act(s, s.turn, { play: 9999 }, c), 'cards: card not in hand rejected');
  const before = s.turn; g.leave(s, before, c); ok(s.turn !== before && s.out[before], 'cards: leaving passes the turn');
}

/* ---- blackjack ---- */
ok(total(['As', 'Kd']) === 21 && total(['As', 'Ad', '9c']) === 21 && total(['Kd', 'Qd', '5s']) === 25 && total(['As', '6d']) === 17, 'blackjack totals');
for (let round = 0; round < 300; round++) {
  const g = GAMES.blackjack, c = ctx(), s = g.init(3, c);
  const start = s.seats.map(p => p.chips);
  throws(() => g.act(s, 0, { bet: 5 }, c), 'bet below minimum rejected');
  throws(() => g.act(s, 0, { bet: 2000 }, c), 'bet above points rejected');
  g.act(s, 0, { bet: 100 }, c); g.act(s, 1, { bet: 50 }, c);
  throws(() => g.act(s, 0, { hit: true }, c), 'no hitting during betting');
  c.now += 21000; g.tick(s, c);                     // seat 2 never bets: sits out
  ok(s.phase === 'play' || s.phase === 'done', 'round starts after the betting timer');
  ok(s.seats[2].state === 'idle', 'non-bettor sits out');
  let guard = 0;
  while (s.phase === 'play' && guard++ < 30) {
    const p = s.seats[s.turn];
    if (p.total === undefined) { /* unused */ }
    if (total(p.cards) < 15) g.act(s, s.turn, { hit: true }, c); else g.act(s, s.turn, { stand: true }, c);
  }
  ok(s.phase === 'done', 'round reaches results');
  ok(s.dealer.length >= 2 && (total(s.dealer) >= 17 || s.seats.every(p => !p.cards.length || ['done'].includes(p.state))), 'dealer plays to 17');
  const net = s.seats.reduce((a, p, i) => a + p.chips - start[i], 0);
  ok(Number.isInteger(net) && s.seats[2].chips === 1000, 'points settle; sitter unchanged');
  const v = g.view(s, 0); ok(!v.dealer.includes('??'), 'hole card revealed at results');
  c.now += 7000; g.tick(s, c); ok(s.phase === 'bet' && s.round === 2, 'next round opens for bets');
}
{ // hole card hidden during play
  const g = GAMES.blackjack, c = ctx(); let seen = false;
  for (let i = 0; i < 50 && !seen; i++) { const s = g.init(1, c); g.act(s, 0, { bet: 10 }, c); if (s.phase === 'play') { seen = true; ok(g.view(s, 0).dealer[1] === '??' && g.view(s, 0).dealerTotal === null, 'dealer hole card hidden during play'); } }
}

console.log(`${checks} checks, ${fails ? fails + ' FAILED' : 'all passed'}`);
process.exit(fails ? 1 : 0);
