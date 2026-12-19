// Blackjack for 1-5 players against the dealer, with VIRTUAL POINTS ONLY: there is no real money, nothing to buy,
// deposit or withdraw. Everyone starts each table with 1,000 points and is topped back up to 1,000 if they run out.
// Six-deck shoe, dealer stands on all 17s, blackjack pays 3:2, double down on the first two cards.
// Rounds: betting (20 s) -> each player acts in turn (25 s, then auto-stand) -> dealer -> results (6 s) -> next round.
const START = 1000, MIN_BET = 10, MAX_BET = 500, BET_MS = 20000, TURN_MS = 25000, RESULT_MS = 6000;
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'], SUITS = ['s', 'h', 'd', 'c'];

function shoe(rng) {
  const d = [];
  for (let k = 0; k < 6; k++) for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  for (let i = d.length - 1; i > 0; i--) { const j = rng(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
export function total(hand) {
  let t = 0, aces = 0;
  for (const c of hand) { const r = c.slice(0, -1); if (r === 'A') { aces++; t += 11; } else t += 'JQK'.includes(r) || r === '10' ? 10 : +r; }
  while (t > 21 && aces) { t -= 10; aces--; }
  return t;
}
const isBJ = h => h.length === 2 && total(h) === 21;
const seatObj = () => ({ chips: START, bet: 0, cards: [], state: 'idle', result: null, delta: 0, doubled: false, left: false });

function deal(s, rng) { if (s.shoe.length < 80) s.shoe = shoe(rng); return s.shoe.pop(); }
function startBetting(s, now) {
  s.phase = 'bet'; s.dealer = []; s.turn = null; s.deadline = now + BET_MS; s.round++;
  for (const p of s.seats) if (p && !p.left) { if (p.chips < MIN_BET) { p.chips = START; p.refilled = true; } Object.assign(p, { bet: 0, cards: [], state: 'betting', result: null, delta: 0, doubled: false }); }
}
function startPlay(s, rng, now) {
  const players = s.seats.filter(p => p && !p.left && p.state === 'ready');
  for (const p of s.seats) if (p && !p.left && p.state === 'betting') p.state = 'idle';   // didn't bet: sits out this round
  if (!players.length) { s.idle++; if (s.idle >= 3) { s.phase = 'paused'; s.deadline = null; } else startBetting(s, now); return; }
  s.idle = 0; s.phase = 'play';
  for (let k = 0; k < 2; k++) { for (const p of players) p.cards.push(deal(s, rng)); s.dealer.push(deal(s, rng)); }
  for (const p of players) p.state = isBJ(p.cards) ? 'blackjack' : 'playing';
  // Dealer peeks under an Ace or ten: with blackjack the round ends at once.
  if (isBJ(s.dealer)) return finish(s, rng, now);
  advance(s, rng, now, -1);
}
function advance(s, rng, now, from) {
  for (let i = from + 1; i < s.seats.length; i++) { const p = s.seats[i]; if (p && !p.left && p.state === 'playing') { s.turn = i; s.deadline = now + TURN_MS; return; } }
  finish(s, rng, now);
}
function finish(s, rng, now) {
  s.turn = null;
  const live = s.seats.some(p => p && p.cards.length && ['stand', 'playing', 'doubled'].includes(p.state));
  if (live && !isBJ(s.dealer)) while (total(s.dealer) < 17) s.dealer.push(deal(s, rng));
  const d = total(s.dealer), dBJ = isBJ(s.dealer);
  for (const p of s.seats) {
    if (!p || !p.cards.length || p.state === 'idle') continue;
    const t = total(p.cards), bj = p.state === 'blackjack';
    let delta;
    if (p.state === 'bust') { delta = -p.bet; p.result = 'Bust'; }
    else if (bj && !dBJ) { delta = Math.floor(p.bet * 1.5); p.result = 'Blackjack!'; }
    else if (dBJ && !bj) { delta = -p.bet; p.result = 'Dealer blackjack'; }
    else if (bj && dBJ) { delta = 0; p.result = 'Push'; }
    else if (d > 21 || t > d) { delta = p.bet; p.result = d > 21 ? 'Dealer busts: you win' : 'Win'; }
    else if (t === d) { delta = 0; p.result = 'Push'; }
    else { delta = -p.bet; p.result = 'Dealer wins'; }
    p.chips += delta; p.delta = delta; p.state = 'done';
  }
  s.phase = 'done'; s.deadline = now + RESULT_MS;
}

export const blackjack = {
  id: 'blackjack', name: 'Blackjack', min: 1, max: 5, lateJoin: true, endless: true,
  init(n, { rng, now }) {
    const s = { shoe: shoe(rng), seats: Array.from({ length: n }, seatObj), dealer: [], phase: 'bet', turn: null, deadline: null, round: 0, idle: 0 };
    startBetting(s, now); return s;
  },
  join(s, seat, { now }) {
    s.seats[seat] = seatObj();
    if (s.phase === 'bet') s.seats[seat].state = 'betting';
    if (s.phase === 'paused') startBetting(s, now);
  },
  act(s, seat, a, { rng, now }) {
    const p = s.seats[seat];
    if (!p || p.left) throw new Error('Take a seat first.');
    if ('bet' in a) {
      if (s.phase !== 'bet' || p.state !== 'betting') throw new Error('Bets are closed. Wait for the next round.');
      const b = a.bet;
      if (!Number.isInteger(b) || b < MIN_BET || b > MAX_BET) throw new Error(`Bet between ${MIN_BET} and ${MAX_BET} points.`);
      if (b > p.chips) throw new Error('You don’t have that many points.');
      p.bet = b; p.state = 'ready';
      if (s.seats.every(q => !q || q.left || q.state !== 'betting')) startPlay(s, rng, now);
      return;
    }
    if (a.newRound) { if (s.phase !== 'paused') throw new Error('A round is already running.'); startBetting(s, now); return; }
    if (s.phase !== 'play' || s.turn !== seat) throw new Error('It’s not your turn.');
    if (a.hit) {
      p.cards.push(deal(s, rng));
      const t = total(p.cards);
      if (t > 21) { p.state = 'bust'; advance(s, rng, now, seat); }
      else if (t === 21) { p.state = 'stand'; advance(s, rng, now, seat); }
      else s.deadline = now + TURN_MS;
    } else if (a.stand) { p.state = 'stand'; advance(s, rng, now, seat); }
    else if (a.double) {
      if (p.cards.length !== 2) throw new Error('You can only double down on your first two cards.');
      if (p.chips < p.bet * 2) throw new Error('Not enough points to double.');
      p.bet *= 2; p.doubled = true; p.cards.push(deal(s, rng));
      p.state = total(p.cards) > 21 ? 'bust' : 'stand'; advance(s, rng, now, seat);
    } else throw new Error('Choose hit, stand or double.');
  },
  view(s, seat) {
    const hide = s.phase === 'play' && s.dealer.length === 2;
    return {
      phase: s.phase, turn: s.turn, deadline: s.deadline, round: s.round,
      dealer: hide ? [s.dealer[0], '??'] : s.dealer, dealerTotal: hide ? null : (s.dealer.length ? total(s.dealer) : null),
      seats: s.seats.map(p => p && { chips: p.chips, bet: p.bet, cards: p.cards, total: p.cards.length ? total(p.cards) : null, state: p.state, result: p.result, delta: p.delta, doubled: p.doubled, left: p.left, refilled: !!p.refilled }),
      limits: { min: MIN_BET, max: MAX_BET }, me: seat,
    };
  },
  turnOf: s => s.phase === 'play' ? s.turn : null,
  deadline: s => s.deadline,
  tick(s, { rng, now }) {
    if (!s.deadline || now < s.deadline) return false;
    if (s.phase === 'bet') startPlay(s, rng, now);
    else if (s.phase === 'play') { const p = s.seats[s.turn]; if (p) p.state = 'stand'; advance(s, rng, now, s.turn); }
    else if (s.phase === 'done') startBetting(s, now);
    return true;
  },
  result: () => null,   // tables run until everyone leaves
  leave(s, seat, ctx) {
    const p = s.seats[seat]; if (!p) return;
    p.left = true;
    if (s.phase === 'play' && s.turn === seat) { p.state = 'stand'; advance(s, ctx.rng, ctx.now, seat); }
    else if (s.phase === 'bet' && s.seats.every(q => !q || q.left || q.state !== 'betting')) startPlay(s, ctx.rng, ctx.now);
  },
};
