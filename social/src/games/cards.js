// Color Clash: an original shedding card game in the UNO style, for 2-6 players.
// 108 cards: in each of 4 colors one 0, two each of 1-9, Skip, Reverse and Draw Two; 4 Wild and 4 Wild Draw Four.
// Match the top card's color or symbol, or play a wild. Draw Two / Draw Four make the next player draw and lose
// their turn; Reverse changes direction (with two players it acts as Skip). If you can't or don't want to play,
// draw one card; you may play it if it fits, otherwise pass. First to empty their hand wins.
export const COLORS = ['red', 'yellow', 'green', 'blue'];
const TURN_MS = 40000;

function makeDeck(rng) {
  const d = []; let id = 0;
  for (const c of COLORS) {
    d.push({ id: id++, c, v: '0' });
    for (const v of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw2']) { d.push({ id: id++, c, v }); d.push({ id: id++, c, v }); }
  }
  for (let i = 0; i < 4; i++) { d.push({ id: id++, c: null, v: 'wild' }); d.push({ id: id++, c: null, v: 'wild4' }); }
  for (let i = d.length - 1; i > 0; i--) { const j = rng(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
const fits = (s, card) => !card.c || card.c === s.color || card.v === s.top.v;

function draw(s, seat, n, rng) {
  const got = [];
  for (let i = 0; i < n; i++) {
    if (!s.deck.length) {   // reshuffle the discard pile (except the top card) into a new deck
      const keep = s.discard.pop();
      s.deck = s.discard.map(c => c.v.startsWith('wild') ? { ...c, c: null } : c);
      for (let k = s.deck.length - 1; k > 0; k--) { const j = rng(k + 1); [s.deck[k], s.deck[j]] = [s.deck[j], s.deck[k]]; }
      s.discard = [keep];
      if (!s.deck.length) break;
    }
    const c = s.deck.pop(); s.hands[seat].push(c); got.push(c);
  }
  return got;
}
function nextSeat(s, from, steps = 1) {
  let i = from;
  for (let k = 0; k < steps; k++) {
    let guard = 0;
    do { i = (i + s.dir + s.n) % s.n; } while (s.out[i] && ++guard < s.n);
  }
  return i;
}
const alive = s => s.out.filter(o => !o).length;

export const cards = {
  id: 'cards', name: 'Color Clash', min: 2, max: 6,
  init(n, { rng, now }) {
    const s = { n, deck: makeDeck(rng), discard: [], hands: Array.from({ length: n }, () => []), out: Array(n).fill(false),
      turn: 0, dir: 1, color: null, top: null, drew: false, over: false, winner: null, log: [], deadline: now + TURN_MS, reason: '' };
    for (let i = 0; i < 7; i++) for (let p = 0; p < n; p++) s.hands[p].push(s.deck.pop());
    // First card can't be a Wild Draw Four; put any such card back and draw again.
    let first;
    while ((first = s.deck.pop()).v === 'wild4') s.deck.unshift(first);
    s.discard.push(first); s.top = first; s.color = first.c || COLORS[rng(4)];
    if (first.c === null) first.c = s.color;
    if (first.v === 'skip') s.turn = nextSeat(s, 0);
    else if (first.v === 'reverse') { s.dir = -1; s.turn = n === 2 ? 1 : nextSeat(s, 0); }
    else if (first.v === 'draw2') { draw(s, 0, 2, rng); s.turn = nextSeat(s, 0); }
    s.log.push('Game started. First card: ' + label(first));
    return s;
  },
  act(s, seat, a, { rng, now }) {
    if (s.over) throw new Error('This game is over.');
    if (s.turn !== seat) throw new Error('It’s not your turn.');
    const hand = s.hands[seat];
    if (a.draw) {
      if (s.drew) throw new Error('You already drew this turn. Play the card or pass.');
      const [c] = draw(s, seat, 1, rng); s.drew = c ? c.id : -1;
      s.log.push(`Player ${seat + 1} drew a card`);
      if (!c || !fits(s, c)) { s.drew = false; s.turn = nextSeat(s, seat); s.log.push(`Player ${seat + 1} passed`); }
      s.deadline = now + TURN_MS; return;
    }
    if (a.pass) {
      if (s.drew === false) throw new Error('Draw a card before passing.');
      s.drew = false; s.turn = nextSeat(s, seat); s.deadline = now + TURN_MS; s.log.push(`Player ${seat + 1} passed`); return;
    }
    const idx = hand.findIndex(c => c.id === a.play);
    if (idx < 0) throw new Error('That card isn’t in your hand.');
    const card = hand[idx];
    if (s.drew !== false && card.id !== s.drew) throw new Error('After drawing you can only play the card you drew.');
    if (!fits(s, card)) throw new Error('That card doesn’t match the color or symbol.');
    if (card.v === 'wild4' && hand.some(c => c.id !== card.id && c.c === s.color)) throw new Error('You can play Wild Draw Four only when you have no card of the current color.');
    if (!card.c && !COLORS.includes(a.color)) throw new Error('Choose a color for the wild card.');
    hand.splice(idx, 1);
    const played = card.c ? card : { ...card, c: a.color };
    s.discard.push(played); s.top = played; s.color = played.c; s.drew = false;
    s.log.push(`Player ${seat + 1} played ${label(played)}`);
    if (!hand.length) { s.over = true; s.winner = seat; s.reason = `Player ${seat + 1} played their last card`; return; }
    let next = nextSeat(s, seat);
    if (card.v === 'skip') next = nextSeat(s, seat, 2);
    else if (card.v === 'reverse') { s.dir = -s.dir; next = alive(s) === 2 ? seat : nextSeat(s, seat); }
    else if (card.v === 'draw2' || card.v === 'wild4') {
      const victim = nextSeat(s, seat), k = card.v === 'draw2' ? 2 : 4;
      draw(s, victim, k, rng); s.log.push(`Player ${victim + 1} drew ${k} and lost their turn`);
      next = nextSeat(s, victim);
    }
    s.turn = next; s.deadline = now + TURN_MS;
  },
  view(s, seat) {
    return {
      hand: seat !== null && s.hands[seat] ? s.hands[seat].slice().sort((x, y) => (x.c || 'z').localeCompare(y.c || 'z') || x.v.localeCompare(y.v, 'en', { numeric: true })) : [],
      counts: s.hands.map(h => h.length), out: s.out, top: s.top, color: s.color, turn: s.turn, dir: s.dir, deck: s.deck.length,
      drew: seat === s.turn ? s.drew : false, playable: seat === s.turn && !s.over ? s.hands[seat].filter(c => (s.drew === false || c.id === s.drew) && fits(s, c) && !(c.v === 'wild4' && s.hands[seat].some(o => o.id !== c.id && o.c === s.color))).map(c => c.id) : [],
      over: s.over, winner: s.winner, reason: s.reason, log: s.log.slice(-6), deadline: s.over ? null : s.deadline,
    };
  },
  turnOf: s => s.over ? null : s.turn,
  deadline: s => s.over ? null : s.deadline,
  // Turn timer: draw a card for an idle player, then pass.
  tick(s, ctx) {
    if (s.over || ctx.now < s.deadline) return false;
    const seat = s.turn;
    if (s.drew === false) draw(s, seat, 1, ctx.rng);
    s.drew = false; s.turn = nextSeat(s, seat); s.deadline = ctx.now + TURN_MS;
    s.log.push(`Player ${seat + 1} ran out of time`);
    return true;
  },
  result: s => s.over ? { winners: s.winner === null ? [] : [s.winner], draw: s.winner === null, text: s.reason } : null,
  leave(s, seat, ctx) {
    if (s.over || s.out[seat]) return;
    s.out[seat] = true; s.deck.unshift(...s.hands[seat]); s.hands[seat] = [];
    s.log.push(`Player ${seat + 1} left`);
    if (alive(s) === 1) { s.over = true; s.winner = s.out.findIndex(o => !o); s.reason = 'Everyone else left'; return; }
    if (s.turn === seat) { s.drew = false; s.turn = nextSeat(s, seat); s.deadline = ctx.now + TURN_MS; }
  },
};
function label(c) {
  const v = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' }[c.v] || c.v;
  return c.v.startsWith('wild') ? `${v} (${c.c})` : `${c.c} ${v}`;
}
