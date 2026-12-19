// Connect Four: 7 columns x 6 rows, seat 0 drops first. Four in a row wins; a full board is a draw.
const COLS = 7, ROWS = 6;
export const connect4 = {
  id: 'connect4', name: 'Connect Four', min: 2, max: 2,
  init: () => ({ g: Array(COLS * ROWS).fill(-1), turn: 0, over: false, winner: null, line: null, last: null, moves: 0, reason: '' }),
  act(s, seat, a) {
    if (s.over) throw new Error('This game is over.');
    if (a.resign) { s.over = true; s.winner = 1 - seat; s.reason = 'Resigned'; return; }
    if (s.turn !== seat) throw new Error('It’s not your turn.');
    const c = a.col;
    if (!Number.isInteger(c) || c < 0 || c >= COLS) throw new Error('Pick a column.');
    let r = 0; while (r < ROWS && s.g[r * COLS + c] !== -1) r++;
    if (r === ROWS) throw new Error('That column is full.');
    s.g[r * COLS + c] = seat; s.last = [r, c]; s.moves++;
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const line = [[r, c]];
      for (const k of [1, -1]) for (let i = 1; i < 4; i++) {
        const rr = r + dr * i * k, cc = c + dc * i * k;
        if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS || s.g[rr * COLS + cc] !== seat) break;
        line.push([rr, cc]);
      }
      if (line.length >= 4) { s.over = true; s.winner = seat; s.line = line; s.reason = 'Four in a row'; return; }
    }
    if (s.moves === COLS * ROWS) { s.over = true; s.reason = 'The board is full: draw'; return; }
    s.turn = 1 - seat;
  },
  view: s => ({ grid: s.g, cols: COLS, rows: ROWS, turn: s.turn, over: s.over, winner: s.winner, line: s.line, last: s.last, reason: s.reason }),
  turnOf: s => s.over ? null : s.turn,
  result: s => s.over ? { winners: s.winner === null ? [] : [s.winner], draw: s.winner === null, text: s.reason } : null,
  leave(s, seat) { if (!s.over) { s.over = true; s.winner = 1 - seat; s.reason = 'Opponent left the game'; } },
};
