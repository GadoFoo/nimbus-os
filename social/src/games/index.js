import { chess } from './chess.js';
import { connect4 } from './connect4.js';
import { cards } from './cards.js';
import { blackjack } from './blackjack.js';

// Every game implements: init(n, ctx), act(state, seat, action, ctx), view(state, seat), turnOf(state),
// result(state), leave(state, seat, ctx); optionally deadline(state) + tick(state, ctx) for timers and
// join(state, seat, ctx) for tables that seat players mid-game. ctx = { rng(n) -> 0..n-1, now (ms) }.
export const GAMES = { chess, connect4, cards, blackjack };
export const rng = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
