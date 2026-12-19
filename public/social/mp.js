// Nimbus Multiplayer: lobby + rooms for Chess, Connect Four, Color Clash and Blackjack.
// The server (a GameRoom Durable Object) owns every game: this window only shows the state it sends and asks
// for moves. Nothing here decides who won.
const GAMES = {
  chess: { name: 'Chess', players: '2 players', blurb: 'The classic. Full rules: castling, en passant, promotion, checkmate and draws.' },
  connect4: { name: 'Connect Four', players: '2 players', blurb: 'Drop discs, line up four in a row before your opponent does.' },
  cards: { name: 'Color Clash', players: '2–6 players', blurb: 'Match colors and numbers, play Skips, Reverses and Wilds, empty your hand first.' },
  blackjack: { name: 'Blackjack', players: '1–5 players', blurb: 'Beat the dealer to 21. Virtual points only: no real money, ever.' },
};
const CC = { red: '#ef4444', yellow: '#eab308', green: '#22c55e', blue: '#3b82f6' };
const SEAT_COLORS = ['#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#f472b6', '#fb923c'];

export function multiplayerApp(core, body, win, arg) {
  const { esc, api, avatar } = core;
  injectCSS();
  body.classList.add('sx-app');
  let room = null;           // live connection to a room
  let lobbyT = 0, filter = '';
  win.cl.push(() => { leaveSocket(); clearInterval(lobbyT); });
  win.arg = a => { if (a && a.join) join(a.join); };
  const offMe = core.on(ev => { if (ev.t === 'me') { if (!ev.user) { leaveSocket(); core.signedOutView(core, body, 'Nimbus Multiplayer'); } else if (!room) lobby(); } });
  win.cl.push(offMe);
  core.ready.then(() => { if (!core.me) return core.signedOutView(core, body, 'Nimbus Multiplayer'); if (arg && arg.join) join(arg.join); else lobby(); });

  /* ================= lobby ================= */
  function lobby() {
    leaveSocket(); win.title('Nimbus Multiplayer');
    body.innerHTML = `<div class="mx-lobby">
      <header class="mx-hero"><div><h2>Play together</h2><p>Pick a game, jump into a quick match, or open a private room and send the code to a friend.</p></div>
        <form class="mx-code"><input name="code" maxlength="6" placeholder="ROOM CODE" aria-label="Room code" autocapitalize="characters" spellcheck="false"><button class="btn pri">Join</button></form></header>
      <div class="mx-games">${Object.entries(GAMES).map(([id, g]) => `<article class="mx-game" data-g="${id}"><div class="mx-art">${art(id)}</div><div class="mx-gb"><h3>${g.name}</h3><small>${g.players}</small><p>${g.blurb}</p>
        <div class="sx-row"><button class="btn pri" data-quick="${id}">Quick match</button><button class="btn" data-create="${id}">Create room</button></div></div></article>`).join('')}</div>
      <section class="mx-open"><div class="mx-open-h"><h3>Open rooms</h3><div class="mx-chips">${[['', 'All'], ...Object.entries(GAMES).map(([k, g]) => [k, g.name])].map(([k, l]) => `<button data-f="${k}" class="${k === filter ? 'on' : ''}">${l}</button>`).join('')}</div><button class="cx-ib" data-refresh title="Refresh" aria-label="Refresh">↻</button></div>
        <div class="mx-rooms"><div class="sx-dim">Loading…</div></div></section>
    </div>`;
    body.querySelector('.mx-code').addEventListener('submit', e => { e.preventDefault(); const c = e.target.code.value.trim().toUpperCase(); if (/^[A-Z2-9]{6}$/.test(c)) join(c); else core.host.toast('Room codes are 6 characters', 'Check the code and try again.', core.host.I.mp); });
    body.querySelectorAll('[data-quick]').forEach(b => b.onclick = () => core.btnBusy(b, async () => { try { const d = await api('POST', '/rooms/quick', { game: b.dataset.quick }); join(d.code); } catch (e) { core.host.toast('Couldn’t find a match', e.message, core.host.I.mp); } }));
    body.querySelectorAll('[data-create]').forEach(b => b.onclick = async () => {
      const g = b.dataset.create;
      const v = await core.modal(win, `<h3>New ${GAMES[g].name} room</h3><p class="sx-dim">Public rooms show up in the lobby. Private rooms can only be joined with the code or an invite.</p>
        <div class="mx-pick"><button class="mx-opt" data-v="public"><b>Public</b><small>Anyone can join from the lobby</small></button><button class="mx-opt" data-v="private"><b>Private</b><small>Friends join with the code</small></button></div>
        <div class="sx-actions"><button class="btn" data-v="">Cancel</button></div>`);
      if (!v) return;
      try { const d = await api('POST', '/rooms', { game: g, public: v === 'public' }); join(d.code); } catch (e) { core.host.toast('Couldn’t create a room', e.message, core.host.I.mp); }
    });
    body.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; body.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === b)); loadRooms(); });
    body.querySelector('[data-refresh]').onclick = loadRooms;
    loadRooms();
    clearInterval(lobbyT);
    lobbyT = setInterval(() => { if (!room && !win.min && !document.hidden && body.querySelector('.mx-rooms')) loadRooms(); }, 8000);
  }
  async function loadRooms() {
    const box = body.querySelector('.mx-rooms'); if (!box) return;
    try {
      const d = await api('GET', '/rooms' + (filter ? '?game=' + filter : ''));
      box.innerHTML = d.rooms.length ? d.rooms.map(r => `<div class="mx-row"><span class="mx-mini">${art(r.game)}</span><div class="sx-grow"><b>${esc(r.name)}</b><small>Hosted by ${esc(r.host)} · ${r.status === 'waiting' ? 'Waiting for players' : 'In progress'}</small></div>
        <span class="mx-count">${dots(r.players, r.max)}<small>${r.players}/${r.max}</small></span><button class="btn${r.players < r.max ? ' pri' : ''}" data-join="${esc(r.code)}">${r.players < r.max ? 'Join' : 'Watch'}</button></div>`).join('')
        : `<div class="sx-empty">No open rooms right now. Start one with Quick match.</div>`;
      box.querySelectorAll('[data-join]').forEach(b => b.onclick = () => join(b.dataset.join));
    } catch (e) { box.innerHTML = `<div class="sx-empty">${esc(e.message)}</div>`; }
  }
  const dots = (n, max) => `<span class="mx-dots">${Array.from({ length: max }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;

  /* ================= room ================= */
  function leaveSocket() { if (room) { room.closing = true; clearTimeout(room.retryT); clearInterval(room.pingT); clearInterval(room.tickT); try { room.ws.close(1000); } catch {} room = null; } }
  function join(code) {
    leaveSocket(); clearInterval(lobbyT);
    room = { code, st: null, retries: 0, sel: null, skew: 0 };
    body.innerHTML = `<div class="mx-room">
      <header class="mx-rh"><button class="btn" data-lobby>${core.host.G.back || '‹'}<span>Lobby</span></button>
        <div class="mx-title"><b>…</b><button class="mx-codechip" data-copy title="Copy room code">${esc(code)}</button><span class="mx-vis"></span></div>
        <span class="sx-grow"></span><button class="btn" data-invite>Invite friend</button><button class="btn" data-leave>Leave</button></header>
      <div class="mx-rb"><div class="mx-stage"><div class="mx-status" aria-live="polite">Connecting…</div><div class="mx-board"></div><div class="mx-toast" role="alert" hidden></div></div>
        <aside class="mx-rs"><div class="mx-players"></div><div class="mx-ctl"></div>
          <div class="mx-chat"><div class="mx-chatlog"></div><form><input maxlength="200" placeholder="Say something nice" aria-label="Room chat"><button class="btn">Send</button></form></div></aside></div></div>`;
    body.querySelector('[data-lobby]').onclick = lobby;
    body.querySelector('[data-leave]').onclick = async () => {
      const st = room && room.st, playing = st && st.room.status === 'playing' && st.you.seat !== null;
      if (playing && await core.modal(win, `<h3>Leave this game?</h3><p class="sx-dim">${st.room.max === 2 ? 'Leaving now counts as a loss.' : 'You’ll be taken out of the game.'}</p><div class="sx-actions"><button class="btn" data-v="">Stay</button><button class="btn sx-btn-danger" data-v="yes">Leave</button></div>`) !== 'yes') return;
      send({ t: 'leave' }); setTimeout(lobby, 150);
    };
    body.querySelector('[data-copy]').onclick = e => { navigator.clipboard?.writeText(code).then(() => { e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = code; }, 1200); }).catch(() => {}); };
    body.querySelector('[data-invite]').onclick = inviteDialog;
    body.querySelector('.mx-chat form').addEventListener('submit', e => { e.preventDefault(); const i = e.target.querySelector('input'); if (i.value.trim()) { send({ t: 'chat', text: i.value.trim() }); i.value = ''; } });
    connect();
  }
  function connect() {
    const r = room; if (!r) return;
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + `/api/social/rooms/${r.code}/ws`);
    r.ws = ws;
    ws.onopen = () => { r.retries = 0; r.pingT = setInterval(() => { try { ws.send('{"t":"ping"}'); } catch {} }, 40000); };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (room !== r) return;
      if (m.t === 'state') { if (m.now) r.skew = m.now - Date.now(); r.st = m; render(); }
      else if (m.t === 'error') flash(m.message);
    };
    ws.onclose = async e => {
      clearInterval(r.pingT);
      if (room !== r || r.closing) return;
      if (e.code === 4004 || e.code === 1000) { body.querySelector('.mx-status').textContent = 'This room has closed.'; return; }
      if (!r.st && r.retries === 0) {   // never connected: find out why
        try { await api('GET', '/rooms/' + r.code); } catch (err) { body.querySelector('.mx-status').innerHTML = `${esc(err.message)} <button class="btn" data-back>Back to lobby</button>`; body.querySelector('[data-back]').onclick = lobby; return; }
      }
      body.querySelector('.mx-status').textContent = 'Connection lost. Reconnecting…';
      r.retryT = setTimeout(connect, Math.min(15000, 800 * 2 ** r.retries++));
    };
  }
  const send = m => { try { room && room.ws.readyState === 1 && room.ws.send(JSON.stringify(m)); } catch {} };
  const act = a => send({ t: 'act', a });
  function flash(text) {
    const t = body.querySelector('.mx-toast'); if (!t) return;
    t.textContent = text; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => { t.hidden = true; }, 3500);
  }

  async function inviteDialog() {
    const p = core.modal(win, `<h3>Invite a friend</h3><p class="sx-dim">They get the invite in Nimbus Chat. Or share the room code <b class="mx-code-inline">${esc(room.code)}</b>.</p>
      <input class="sx-input sx-wide" placeholder="Search by name" data-q autofocus maxlength="30"><div class="mx-inv-list"><div class="sx-dim">Loading…</div></div>
      <div class="sx-actions"><button class="btn" data-v="">Done</button></div>`, { wide: true });
    const q = win.el.querySelector('.sx-modal [data-q]'), list = q.parentElement.querySelector('.mx-inv-list'), code = room.code;
    const show = users => {
      list.innerHTML = users.length ? users.map(u => `<div class="sx-li">${avatar(u, 34, u.online ? 'online' : 'offline')}<div class="sx-grow"><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></div><button class="btn pri" data-inv="${esc(u.username)}">Invite</button></div>`).join('')
        : `<div class="sx-empty">${q.value.trim() ? 'Nobody found.' : 'Search for someone to invite.'}</div>`;
      list.querySelectorAll('[data-inv]').forEach(b => b.onclick = async () => {
        b.disabled = true;
        try { await api('POST', `/rooms/${code}/invite`, { username: b.dataset.inv }); b.textContent = 'Invited'; b.classList.remove('pri'); }
        catch (e) { b.disabled = false; core.host.toast('Couldn’t invite', e.message, core.host.I.mp); }
      });
    };
    const recent = () => api('GET', '/chat/convs').then(d => show(d.convs.map(c => c.with))).catch(() => show([]));
    recent();
    let t = 0;
    q.addEventListener('input', () => { clearTimeout(t); const s = q.value.trim(); t = setTimeout(() => s.length >= 2 ? api('GET', '/users/search?q=' + encodeURIComponent(s)).then(d => { if (q.value.trim() === s) show(d.users); }).catch(() => {}) : recent(), 220); });
    await p;
  }

  function render() {
    const { st } = room, R = st.room, me = st.you.seat, g = GAMES[R.game];
    win.title(`${g.name} · Nimbus Multiplayer`);
    body.querySelector('.mx-title b').textContent = g.name;
    body.querySelector('.mx-vis').textContent = R.public ? 'Public room' : 'Private room';
    // players
    const turn = st.turn;
    body.querySelector('.mx-players').innerHTML = `<div class="sx-lbl">Players ${R.seats.filter(p => p && !p.left).length}/${R.max}${R.watchers ? ` · ${R.watchers} watching` : ''}</div>` +
      R.seats.map((p, i) => p && !p.left ? `<div class="mx-pl${turn === i ? ' turn' : ''}${i === me ? ' me' : ''}"><span class="mx-seat" style="--c:${seatColor(R.game, i)}"></span>${avatar(p, 32, p.connected ? 'online' : 'offline')}
        <div class="sx-grow"><b>${esc(p.name)}${i === me ? ' (you)' : ''}</b><small>${R.host === p.uid ? 'Host · ' : ''}${p.connected ? (turn === i ? (i === me ? 'Your turn' : 'Their turn') : 'Connected') : 'Reconnecting…'}${p.wins ? ` · ${p.wins} win${p.wins > 1 ? 's' : ''}` : ''}</small></div>${R.status === 'finished' && p.rematch ? '<span class="sx-tag">Rematch</span>' : ''}</div>` : '').join('') +
      (R.status === 'waiting' ? Array.from({ length: Math.max(0, R.min - R.seats.length) }, () => '<div class="mx-pl empty"><span class="mx-ghost"></span><small>Waiting for a player…</small></div>').join('') : '');
    // controls
    const ctl = body.querySelector('.mx-ctl'), isHost = R.host === core.me.id;
    if (R.status === 'waiting') ctl.innerHTML = isHost ? `<button class="btn pri sx-wide" data-start ${R.seats.length < R.min ? 'disabled' : ''}>${R.seats.length < R.min ? `Waiting for ${R.min - R.seats.length} more` : 'Start game'}</button>` : '<p class="sx-dim">Waiting for the host to start.</p>';
    else if (R.status === 'finished' && me !== null) ctl.innerHTML = `<button class="btn pri sx-wide" data-rematch ${R.seats[me]?.rematch ? 'disabled' : ''}>${R.seats[me]?.rematch ? 'Waiting for the others…' : 'Rematch'}</button>`;
    else ctl.innerHTML = '';
    ctl.querySelector('[data-start]')?.addEventListener('click', () => send({ t: 'start' }));
    ctl.querySelector('[data-rematch]')?.addEventListener('click', () => send({ t: 'rematch' }));
    // chat
    const log = body.querySelector('.mx-chatlog'), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.innerHTML = R.chat.length ? R.chat.map(c => `<div><b style="color:${seatColor(R.game, R.seats.findIndex(p => p && p.uid === c.uid))}">${esc(c.name)}</b> ${esc(c.text)}</div>`).join('') : '<div class="sx-dim">Room chat. Be a good sport.</div>';
    if (stick) log.scrollTop = log.scrollHeight;
    // status + board
    const status = body.querySelector('.mx-status');
    if (R.status === 'waiting') {
      status.innerHTML = `<b>Waiting for players</b> · share code <span class="mx-code-inline">${esc(R.code)}</span>`;
      body.querySelector('.mx-board').innerHTML = `<div class="mx-wait"><div class="mx-art big">${art(R.game)}</div><p>${R.seats.length}/${R.max} players here. ${isHost ? (R.seats.length >= R.min ? 'Start when everyone’s in.' : 'Invite a friend or wait for someone from the lobby.') : 'The host starts the game.'}</p></div>`;
      return;
    }
    const v = st.game;
    if (R.status === 'finished' && R.result) {
      const won = R.result.winners.includes(me);
      status.innerHTML = `<b class="${R.result.draw ? '' : won ? 'mx-win' : me === null ? '' : 'mx-lose'}">${R.result.draw ? 'Draw' : me === null ? `${esc(R.seats[R.result.winners[0]]?.name || '')} wins` : won ? 'You win!' : 'You lost'}</b> · ${esc(R.result.text || '')}`;
    } else status.innerHTML = statusLine(R, v, me, turn);
    ({ chess: chessBoard, connect4: c4Board, cards: cardsBoard, blackjack: bjBoard })[R.game](body.querySelector('.mx-board'), v, me, R, turn);
    timerBar(v);
  }
  function statusLine(R, v, me, turn) {
    if (R.game === 'blackjack') return v.phase === 'bet' ? '<b>Place your bets</b>' : v.phase === 'play' ? (turn === me ? '<b class="mx-yours">Your turn</b>: hit or stand' : `<b>${esc(R.seats[turn]?.name || '')}</b> is playing`) : v.phase === 'paused' ? '<b>Table paused</b>' : '<b>Round over</b>';
    if (me === null) return `Watching · <b>${esc(R.seats[turn]?.name || '')}</b> to move`;
    const extra = R.game === 'chess' && v.check ? ' · <b class="mx-lose">Check!</b>' : '';
    return turn === me ? `<b class="mx-yours">Your turn</b>${extra}` : `<b>${esc(R.seats[turn]?.name || '')}</b>’s turn${extra}`;
  }
  function timerBar(v) {
    clearInterval(room.tickT);
    const old = body.querySelector('.mx-timer'); old && old.remove();
    if (!v || !v.deadline) return;
    const bar = document.createElement('div'); bar.className = 'mx-timer'; bar.innerHTML = '<i></i><span></span>';
    body.querySelector('.mx-status').after(bar);
    const total = Math.max(1000, v.deadline - (Date.now() + room.skew)), start = Date.now();
    const tick = () => { const left = Math.max(0, total - (Date.now() - start)); bar.firstChild.style.width = (left / total) * 100 + '%'; bar.lastChild.textContent = Math.ceil(left / 1000) + 's'; bar.classList.toggle('low', left < 8000); };
    tick(); room.tickT = setInterval(tick, 250);
  }
  const seatColor = (game, i) => i < 0 ? 'var(--mu)' : game === 'connect4' ? ['#f59e0b', '#38bdf8'][i] : game === 'chess' ? ['#f1f5f9', '#94a3b8'][i] : SEAT_COLORS[i % SEAT_COLORS.length];

  /* ---------------- chess ---------------- */
  const PIECE = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  function chessBoard(el, v, me) {
    const flip = me === 1, files = 'abcdefgh';
    const sel = room.sel && v.moves.some(m => m.startsWith(room.sel)) ? room.sel : null; room.sel = sel;
    const targets = sel ? new Set(v.moves.filter(m => m.startsWith(sel)).map(m => m.slice(2, 4))) : new Set();
    const movable = new Set(v.moves.map(m => m.slice(0, 2)));
    const kingInCheck = v.check ? (v.turn === 0 ? 'K' : 'k') : null;
    let cells = '';
    for (let rr = 0; rr < 8; rr++) for (let ff = 0; ff < 8; ff++) {
      const r = flip ? rr : 7 - rr, f = flip ? 7 - ff : ff, sq = files[f] + (r + 1), p = v.board[r * 8 + f];
      const cls = ['mx-sq', (r + f) % 2 ? 'lt' : 'dk', v.last && v.last.includes(sq) ? 'last' : '', sel === sq ? 'sel' : '', targets.has(sq) ? (p ? 'cap' : 'tgt') : '', movable.has(sq) ? 'mv' : '', p && p === kingInCheck ? 'chk' : ''].join(' ');
      cells += `<button class="${cls}" data-sq="${sq}" aria-label="${sq}${p ? ' ' + pieceName(p) : ''}">${p ? `<span class="mx-pc ${p === p.toUpperCase() ? 'w' : 'b'}">${PIECE[p.toLowerCase()]}\uFE0E</span>` : ''}${ff === 0 ? `<small class="rk">${r + 1}</small>` : ''}${rr === 7 ? `<small class="fl">${files[f]}</small>` : ''}</button>`;
    }
    const pairs = []; for (let i = 0; i < v.history.length; i += 2) pairs.push(`<li><span>${i / 2 + 1}.</span><b>${esc(v.history[i])}</b><b>${esc(v.history[i + 1] || '')}</b></li>`);
    const cap = side => v.captured[side].map(p => PIECE[p.toLowerCase()] + '\uFE0E').join('');
    el.innerHTML = `<div class="mx-chess"><div class="mx-cbwrap"><div class="mx-capt">${cap(flip ? 'w' : 'b')}</div><div class="mx-cb">${cells}</div><div class="mx-capt">${cap(flip ? 'b' : 'w')}</div></div>
      <div class="mx-side2"><div class="sx-lbl">Moves</div><ol class="mx-hist">${pairs.join('') || '<li class="sx-dim">No moves yet</li>'}</ol>
      ${me !== null && !v.over ? `<div class="sx-row">${v.drawOffer === 1 - me ? '<button class="btn pri" data-draw="accept">Accept draw</button><button class="btn" data-draw="decline">Decline</button>' : `<button class="btn" data-draw="offer" ${v.drawOffer === me ? 'disabled' : ''}>${v.drawOffer === me ? 'Draw offered' : 'Offer draw'}</button>`}<button class="btn" data-resign>Resign</button></div>` : ''}</div></div>`;
    const hist = el.querySelector('.mx-hist'); hist.scrollTop = hist.scrollHeight;
    el.querySelector('.mx-cb').onclick = async e => {
      const b = e.target.closest('[data-sq]'); if (!b || me === null) return;
      const sq = b.dataset.sq;
      if (sel && targets.has(sq)) {
        const opts = v.moves.filter(m => m.startsWith(sel + sq));
        let mv = opts[0];
        if (opts.length > 1) {
          const w = me === 0;
          const pick = await core.modal(win, `<h3>Promote to</h3><div class="mx-promo">${['q', 'r', 'b', 'n'].map(k => `<button data-v="${k}" class="mx-pc ${w ? 'w' : 'b'}">${PIECE[k]}\uFE0E</button>`).join('')}</div>`);
          if (!pick) return; mv = sel + sq + pick;
        }
        room.sel = null; act({ move: mv }); return;
      }
      room.sel = movable.has(sq) && sel !== sq ? sq : null; render();
    };
    el.querySelectorAll('[data-draw]').forEach(b => b.onclick = () => act({ draw: b.dataset.draw }));
    el.querySelector('[data-resign]')?.addEventListener('click', async () => { if (await core.modal(win, `<h3>Resign?</h3><p class="sx-dim">Your opponent wins this game.</p><div class="sx-actions"><button class="btn" data-v="">Keep playing</button><button class="btn sx-btn-danger" data-v="y">Resign</button></div>`) === 'y') act({ resign: true }); });
  }
  const pieceName = p => (p === p.toUpperCase() ? 'white ' : 'black ') + { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }[p.toLowerCase()];

  /* ---------------- connect four ---------------- */
  function c4Board(el, v, me, R, turn) {
    const win4 = new Set((v.line || []).map(([r, c]) => r * v.cols + c));
    const mine = turn === me && !v.over;
    let html = '';
    for (let c = 0; c < v.cols; c++) {
      html += `<button class="mx-col${mine && v.grid[(v.rows - 1) * v.cols + c] === -1 ? ' can' : ''}" data-col="${c}" aria-label="Column ${c + 1}" ${mine ? '' : 'tabindex="-1"'}>`;
      for (let r = v.rows - 1; r >= 0; r--) {
        const k = r * v.cols + c, s = v.grid[k], last = v.last && v.last[0] === r && v.last[1] === c;
        html += `<span class="mx-hole">${s >= 0 ? `<i class="mx-disc${last ? ' drop' : ''}${win4.has(k) ? ' win' : ''}" style="--c:${seatColor('connect4', s)};--r:${v.rows - 1 - r}"></i>` : ''}</span>`;
      }
      html += '</button>';
    }
    el.innerHTML = `<div class="mx-c4wrap"><div class="mx-c4${mine ? ' live' : ''}" style="--ghost:${seatColor('connect4', me ?? 0)}">${html}</div></div>`;
    el.querySelectorAll('[data-col]').forEach(b => b.onclick = () => mine && act({ col: +b.dataset.col }));
  }

  /* ---------------- color clash ---------------- */
  function cardFace(c, extra = '') {
    if (!c) return '';
    const sym = { skip: icon('skip'), reverse: icon('reverse'), draw2: '+2', wild: icon('wild'), wild4: '+4' }[c.v] || c.v;
    const bg = c.v.startsWith('wild') && !c.c ? 'conic-gradient(#ef4444 0 25%,#eab308 0 50%,#22c55e 0 75%,#3b82f6 0)' : CC[c.c] || '#334155';
    return `<span class="mx-card${c.v.startsWith('wild') ? ' wild' : ''}" style="--cc:${CC[c.c] || '#64748b'};--bg:${c.v.startsWith('wild') && !c.c ? '#1f2937' : bg}" ${extra}>
      <small>${c.v === 'wild4' ? '+4' : c.v === 'draw2' ? '+2' : /^\d$/.test(c.v) ? c.v : ''}</small><span class="mx-card-c">${c.v === 'wild4' ? `<span class="mx-pin"></span><em>+4</em>` : c.v === 'wild' ? '<span class="mx-pin"></span>' : `<em>${sym}</em>`}</span><small class="br">${c.v === 'wild4' ? '+4' : c.v === 'draw2' ? '+2' : /^\d$/.test(c.v) ? c.v : ''}</small></span>`;
  }
  const cardName = c => (c.v === 'wild' ? 'Wild' : c.v === 'wild4' ? 'Wild draw four' : `${c.c} ${({ skip: 'skip', reverse: 'reverse', draw2: 'draw two' })[c.v] || c.v}`);
  function icon(n) {
    return n === 'skip' ? '<svg viewBox="0 0 24 24" width="30" height="30"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.8"/><path d="M6 18L18 6" stroke="currentColor" stroke-width="2.8"/></svg>'
      : n === 'reverse' ? '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h12l-3.5-3.5M19 15H7l3.5 3.5"/></svg>' : '';
  }
  function cardsBoard(el, v, me, R, turn) {
    const others = R.seats.map((p, i) => ({ p, i })).filter(x => x.p && x.i !== me);
    const mine = turn === me && !v.over, playable = new Set(v.playable || []);
    el.innerHTML = `<div class="mx-cc">
      <div class="mx-opps">${others.map(({ p, i }) => `<div class="mx-opp${turn === i ? ' turn' : ''}${v.out[i] ? ' out' : ''}">${avatar(p, 30)}<b>${esc(p.name)}</b><span class="mx-backs">${Array.from({ length: Math.min(v.counts[i], 12) }, () => '<i></i>').join('')}</span><small>${v.out[i] ? 'Left' : v.counts[i] + ' card' + (v.counts[i] === 1 ? '' : 's')}</small></div>`).join('')}</div>
      <div class="mx-table">
        <button class="mx-deck" data-draw ${mine && v.drew === false ? '' : 'disabled'} title="Draw a card"><span class="mx-back"></span><small>${v.deck} left</small></button>
        <div class="mx-pile">${cardFace(v.top)}<div class="mx-cur" style="--cc:${CC[v.color]}"><i></i>${v.color}</div></div>
        <div class="mx-dir" title="Direction of play">${v.dir === 1 ? '↻' : '↺'}</div>
      </div>
      <div class="mx-log">${v.log.slice(-3).map(l => `<div>${esc(l.replace(/Player (\d+)/g, (_, n) => R.seats[n - 1]?.name || 'Player ' + n))}</div>`).join('')}</div>
      ${me !== null ? `<div class="mx-handbar"><span class="sx-lbl">Your hand · ${v.hand.length}</span>${mine && v.drew !== false ? '<button class="btn" data-pass>Keep it & pass</button>' : ''}</div>
      <div class="mx-hand${mine ? ' live' : ''}">${v.hand.map(c => cardFace(c, `data-card="${c.id}" role="button" tabindex="0" aria-label="${cardName(c)}"`).replace('class="mx-card', `class="mx-card${playable.has(c.id) ? ' ok' : mine ? ' no' : ''}`)).join('')}</div>` : ''}
    </div>`;
    el.querySelector('[data-draw]')?.addEventListener('click', () => act({ draw: true }));
    el.querySelector('[data-pass]')?.addEventListener('click', () => act({ pass: true }));
    el.querySelectorAll('[data-card]').forEach(b => b.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } });
    el.querySelectorAll('[data-card]').forEach(b => b.onclick = async () => {
      if (!mine) return;
      const id = +b.dataset.card, card = v.hand.find(c => c.id === id);
      if (!playable.has(id)) { flash(v.drew !== false ? 'Play the card you drew, or pass.' : 'That card doesn’t match the color or symbol.'); return; }
      let color;
      if (!card.c) {
        color = await core.modal(win, `<h3>Choose a color</h3><div class="mx-colors">${Object.entries(CC).map(([k, c]) => `<button data-v="${k}" style="--c:${c}">${k}</button>`).join('')}</div>`);
        if (!color) return;
      }
      act({ play: id, color });
    });
  }

  /* ---------------- blackjack ---------------- */
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const pCard = c => c === '??' ? '<span class="mx-pcard back"></span>' : `<span class="mx-pcard ${'hd'.includes(c.slice(-1)) ? 'red' : ''}"><b>${c.slice(0, -1)}</b><i>${SUIT[c.slice(-1)]}</i></span>`;
  function bjBoard(el, v, me, R) {
    const meSeat = me !== null ? v.seats[me] : null;
    el.innerHTML = `<div class="mx-bj">
      <div class="mx-dealer"><div class="sx-lbl">Dealer${v.dealerTotal != null ? ' · ' + v.dealerTotal : ''}</div><div class="mx-hand2">${v.dealer.map(pCard).join('') || '<span class="sx-dim">Waiting for bets</span>'}</div><small class="mx-rule">Dealer stands on 17 · Blackjack pays 3:2 · virtual points only</small></div>
      <div class="mx-seats">${v.seats.map((s, i) => s && !s.left ? `<div class="mx-bseat${v.turn === i ? ' turn' : ''}${i === me ? ' me' : ''}">
        <div class="mx-bh">${avatar(R.seats[i], 26)}<b>${esc(R.seats[i]?.name || '')}</b><span class="mx-pts">${s.chips.toLocaleString()} pts</span></div>
        <div class="mx-hand2 sm">${s.cards.map(pCard).join('')}</div>
        <div class="mx-bf">${s.total != null ? `<b>${s.total}</b>` : ''}${s.bet ? `<span class="mx-chip">${s.bet}</span>` : ''}${s.doubled ? '<span class="sx-tag">Doubled</span>' : ''}<span class="sx-grow"></span>${s.result ? `<span class="mx-res ${s.delta > 0 ? 'w' : s.delta < 0 ? 'l' : ''}">${esc(s.result)} ${s.delta ? (s.delta > 0 ? '+' : '') + s.delta : ''}</span>` : s.state === 'betting' ? '<small class="sx-dim">Betting…</small>' : s.state === 'idle' ? '<small class="sx-dim">Sitting out</small>' : ''}</div>
      </div>` : '').join('')}</div>
      ${meSeat ? controls(v, meSeat, me) : ''}
    </div>`;
    el.querySelectorAll('[data-bet]').forEach(b => b.onclick = () => { const i = el.querySelector('.mx-betin'); i.value = Math.min(meSeat.chips, Math.min(v.limits.max, (+i.value || 0) + +b.dataset.bet)); });
    el.querySelector('[data-clear]')?.addEventListener('click', () => { el.querySelector('.mx-betin').value = ''; });
    el.querySelector('[data-place]')?.addEventListener('click', () => { const n = Math.floor(+el.querySelector('.mx-betin').value); if (n) act({ bet: n }); else flash(`Bet at least ${v.limits.min} points.`); });
    el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => act({ [b.dataset.a]: true }));
  }
  function controls(v, s, me) {
    if (v.phase === 'bet' && s.state === 'betting') return `<div class="mx-bjctl"><div class="mx-chips2">${[10, 25, 50, 100, 250].map(n => `<button class="mx-chip big" data-bet="${n}" ${n > s.chips ? 'disabled' : ''}>${n}</button>`).join('')}</div>
      <input class="sx-input mx-betin" type="number" min="${v.limits.min}" max="${Math.min(v.limits.max, s.chips)}" placeholder="Bet" value="${Math.min(50, s.chips)}" aria-label="Bet amount"><button class="btn" data-clear>Clear</button><button class="btn pri" data-place>Place bet</button></div>`;
    if (v.phase === 'bet' && s.state === 'ready') return `<div class="mx-bjctl"><span class="sx-dim">Bet placed: <b>${s.bet}</b>. Waiting for the others…</span></div>`;
    if (v.phase === 'play' && v.turn === me) return `<div class="mx-bjctl"><button class="btn pri big" data-a="hit">Hit</button><button class="btn big" data-a="stand">Stand</button>${s.cards.length === 2 && s.chips >= s.bet * 2 ? '<button class="btn big" data-a="double">Double</button>' : ''}</div>`;
    if (v.phase === 'paused') return `<div class="mx-bjctl"><span class="sx-dim">Nobody bet for a few rounds.</span><button class="btn pri" data-a="newRound">Deal again</button></div>`;
    return s.refilled && v.phase === 'bet' ? '<div class="mx-bjctl"><span class="sx-dim">You ran out, so your points were topped up to 1,000. They’re just for fun.</span></div>' : '';
  }

  /* ---------------- art ---------------- */
  function art(id) {
    if (id === 'chess') return `<svg viewBox="0 0 120 80"><defs><linearGradient id="ga" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#334155"/><stop offset="1" stop-color="#0f172a"/></linearGradient></defs><rect width="120" height="80" rx="10" fill="url(#ga)"/>${Array.from({ length: 24 }, (_, i) => `<rect x="${12 + (i % 6) * 16}" y="${8 + Math.floor(i / 6) * 16}" width="16" height="16" fill="${(i + Math.floor(i / 6)) % 2 ? '#cbd5e1' : '#475569'}" opacity=".5"/>`).join('')}<text x="44" y="62" font-size="46" fill="#f8fafc" text-anchor="middle" font-family="Segoe UI Symbol,serif">♞\uFE0E</text><text x="80" y="64" font-size="40" fill="#111827" stroke="#f1f5f9" stroke-width=".7" text-anchor="middle" font-family="Segoe UI Symbol,serif">♛\uFE0E</text></svg>`;
    if (id === 'connect4') return `<svg viewBox="0 0 120 80"><rect width="120" height="80" rx="10" fill="#1d4ed8"/>${Array.from({ length: 24 }, (_, i) => { const c = i % 6, r = Math.floor(i / 6); const fill = [[0, 3], [1, 3], [1, 2], [2, 3], [3, 1], [2, 2], [2, 1]].some(([a, b]) => a === c && b === r) ? (c + r) % 2 ? '#f59e0b' : '#38bdf8' : '#0b1220'; return `<circle cx="${17 + c * 17.2}" cy="${13 + r * 18}" r="6.6" fill="${fill}"/>`; }).join('')}</svg>`;
    if (id === 'cards') return `<svg viewBox="0 0 120 80"><rect width="120" height="80" rx="10" fill="#1e1b4b"/>${[['#ef4444', -16, 30], ['#eab308', -5, 46], ['#22c55e', 6, 62], ['#3b82f6', 17, 78]].map(([c, r, x]) => `<g transform="rotate(${r} ${x} 60)"><rect x="${x - 14}" y="18" width="28" height="42" rx="5" fill="${c}" stroke="#fff" stroke-width="2"/><circle cx="${x}" cy="39" r="8" fill="none" stroke="#fff" stroke-width="2.4"/></g>`).join('')}</svg>`;
    return `<svg viewBox="0 0 120 80"><defs><radialGradient id="gb" cx=".5" cy=".3" r=".9"><stop stop-color="#0f766e"/><stop offset="1" stop-color="#042f2e"/></radialGradient></defs><rect width="120" height="80" rx="10" fill="url(#gb)"/><g transform="rotate(-10 48 42)"><rect x="34" y="18" width="28" height="40" rx="4" fill="#fff"/><text x="41" y="34" font-size="12" font-weight="700" fill="#111">A</text><text x="48" y="50" font-size="16" fill="#111">♠\uFE0E</text></g><g transform="rotate(8 74 42)"><rect x="60" y="20" width="28" height="40" rx="4" fill="#fff"/><text x="65" y="36" font-size="12" font-weight="700" fill="#dc2626">K</text><text x="72" y="52" font-size="16" fill="#dc2626">♥\uFE0E</text></g><circle cx="98" cy="60" r="9" fill="#f59e0b" stroke="#fff" stroke-width="2" stroke-dasharray="3 3"/></svg>`;
  }
}

function injectCSS() {
  if (document.getElementById('mx-css')) return;
  const s = document.createElement('style'); s.id = 'mx-css';
  s.textContent = `
.mx-lobby{padding:22px 24px;overflow:auto;height:100%}
.mx-hero{display:flex;gap:20px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;margin-bottom:18px}
.mx-hero h2{margin:0 0 4px;font-size:24px;letter-spacing:-.3px}.mx-hero p{margin:0;color:var(--mu);max-width:520px}
.mx-code{display:flex;gap:8px}.mx-code input{width:150px;height:38px;text-transform:uppercase;letter-spacing:3px;font-family:ui-monospace,Consolas,monospace;font-weight:700;text-align:center;background:rgba(255,255,255,.06);border:1px solid var(--line2);border-radius:10px;outline:0}
.mx-code input:focus{border-color:var(--acl)}
.mx-games{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;margin-bottom:24px}
.mx-game{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column;transition:transform .15s,border-color .15s,box-shadow .15s}
.mx-game:hover{transform:translateY(-2px);border-color:var(--line2);box-shadow:0 12px 30px rgba(0,0,0,.3)}
.mx-art svg{display:block;width:100%;height:auto}.mx-art{padding:10px 10px 0}
.mx-gb{padding:12px 14px 14px;display:flex;flex-direction:column;flex:1}.mx-gb h3{margin:0;font-size:16px}.mx-gb small{color:var(--acl);font-size:12px;font-weight:600}.mx-gb p{color:var(--mu);font-size:13px;margin:6px 0 12px;flex:1}
.mx-open{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 16px}
.mx-open-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px}.mx-open-h h3{margin:0;font-size:15px}
.mx-chips{display:flex;gap:6px;flex-wrap:wrap;flex:1}.mx-chips button{padding:4px 11px;border-radius:999px;border:1px solid var(--line2);font-size:12.5px;color:var(--mu)}.mx-chips button:hover{color:var(--tx)}.mx-chips button.on{background:var(--tx);color:#0b0d16;border-color:transparent}
.mx-rooms{display:flex;flex-direction:column}
.mx-row{display:flex;gap:12px;align-items:center;padding:9px 4px;border-top:1px solid var(--line)}.mx-row:first-child{border-top:0}.mx-row b{display:block;font-size:14px}.mx-row small{color:var(--mu);font-size:12px}
.mx-mini{width:56px;flex:none}.mx-mini svg{width:56px;height:auto;display:block;border-radius:7px}
.mx-count{display:flex;flex-direction:column;align-items:flex-end;gap:3px;min-width:60px}.mx-dots{display:flex;gap:3px}.mx-dots i{width:8px;height:8px;border-radius:50%;background:var(--hov2)}.mx-dots i.on{background:var(--ok)}
.mx-pick{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:6px}
.mx-opt{text-align:left;padding:14px;border-radius:12px;border:1px solid var(--line2);background:var(--card)}.mx-opt:hover{border-color:var(--acl);background:var(--hov)}.mx-opt b{display:block}.mx-opt small{color:var(--mu)}
.mx-room{display:flex;flex-direction:column;height:100%;min-height:0}
.mx-rh{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.mx-rh .btn{display:inline-flex;align-items:center;gap:6px}.mx-rh .btn svg{width:14px;height:14px}
.mx-title{display:flex;align-items:center;gap:10px}.mx-title b{font-size:16px}.mx-vis{font-size:12px;color:var(--mu)}
.mx-codechip,.mx-code-inline{font-family:ui-monospace,Consolas,monospace;font-weight:700;letter-spacing:2px;padding:3px 9px;border-radius:8px;background:var(--hov2);font-size:12.5px}
.mx-codechip:hover{background:color-mix(in srgb,var(--acc) 35%,transparent)}
.mx-rb{flex:1;display:flex;min-height:0}
.mx-stage{flex:1;display:flex;flex-direction:column;min-width:0;padding:14px 18px;overflow:auto;position:relative}
.mx-status{font-size:15px;margin-bottom:10px;min-height:22px}.mx-yours{color:var(--ok)}.mx-win{color:var(--ok)}.mx-lose{color:#fb7185}
.mx-timer{height:4px;border-radius:4px;background:var(--hov2);margin:-4px 0 12px;position:relative}.mx-timer i{display:block;height:100%;background:var(--acl);border-radius:4px;transition:width .25s linear}
.mx-timer span{position:absolute;right:0;top:6px;font-size:11px;color:var(--mu)}.mx-timer.low i{background:#f59e0b}
.mx-board{flex:1;display:flex;align-items:flex-start;justify-content:center;min-height:0}
.mx-toast{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);background:var(--pane2);border:1px solid rgba(244,63,94,.4);color:#fda4af;padding:8px 14px;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.4);font-size:13px;animation:sxpop .15s;z-index:5;max-width:90%}
.mx-rs{width:280px;flex:none;border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0;padding:14px}
.mx-pl{display:flex;gap:9px;align-items:center;padding:7px 8px;border-radius:11px;margin-bottom:4px;border:1px solid transparent}
.mx-pl b{display:block;font-size:13.5px}.mx-pl small{color:var(--mu);font-size:11.5px}
.mx-pl.turn{border-color:color-mix(in srgb,var(--ok) 50%,transparent);background:color-mix(in srgb,var(--ok) 9%,transparent)}
.mx-pl.empty{color:var(--mu)}.mx-ghost{width:32px;height:32px;border-radius:50%;border:2px dashed var(--line2)}
.mx-seat{width:4px;align-self:stretch;border-radius:4px;background:var(--c)}
.mx-ctl{margin:8px 0 12px}.mx-ctl p{margin:4px 0;font-size:13px}
.mx-chat{flex:1;display:flex;flex-direction:column;min-height:120px;border-top:1px solid var(--line);padding-top:10px}
.mx-chatlog{flex:1;overflow:auto;font-size:13px;display:flex;flex-direction:column;gap:4px;-webkit-user-select:text;user-select:text;word-break:break-word}
.mx-chat form{display:flex;gap:6px;margin-top:8px}.mx-chat input{flex:1;min-width:0;height:34px;padding:0 10px;border-radius:9px;background:rgba(255,255,255,.06);border:1px solid var(--line2);outline:0}
.mx-wait{text-align:center;margin-top:30px;color:var(--mu)}.mx-art.big svg{width:260px;max-width:70vw;border-radius:14px}
.mx-inv-list{max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:6px;margin-top:10px}
/* chess */
.mx-chess{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap;justify-content:center;width:100%}
.mx-cbwrap{display:flex;flex-direction:column;gap:4px}
.mx-capt{min-height:22px;font-size:20px;color:var(--mu);letter-spacing:-2px;font-family:"Segoe UI Symbol",serif}
.mx-cb{display:grid;grid-template-columns:repeat(8,1fr);width:min(66vh,520px,100%);aspect-ratio:1;border-radius:10px;overflow:hidden;box-shadow:0 14px 40px rgba(0,0,0,.45);border:1px solid var(--line2)}
.mx-sq{position:relative;display:grid;place-items:center;aspect-ratio:1;padding:0}
.mx-sq.lt{background:#e3d6c1}.mx-sq.dk{background:#8c6f57}
.mx-sq.last{box-shadow:inset 0 0 0 100px rgba(250,204,21,.32)}.mx-sq.sel{box-shadow:inset 0 0 0 100px rgba(56,189,248,.45)}
.mx-sq.chk{background:radial-gradient(circle,#ef4444 0,#ef444488 45%,transparent 72%),var(--sqbg,#8c6f57)}
.mx-sq.tgt::after{content:"";width:28%;height:28%;border-radius:50%;background:rgba(15,23,42,.38)}
.mx-sq.cap::after{content:"";position:absolute;inset:6%;border-radius:50%;border:4px solid rgba(15,23,42,.4)}
.mx-sq small{position:absolute;font-size:10px;font-weight:700;opacity:.75;pointer-events:none}.mx-sq .rk{top:2px;left:3px}.mx-sq .fl{bottom:1px;right:4px}
.mx-sq.lt small{color:#8c6f57}.mx-sq.dk small{color:#e3d6c1}
.mx-pc{font-size:min(6.2vh,48px);line-height:1;font-family:"Segoe UI Symbol","Noto Sans Symbols 2","DejaVu Sans",serif;pointer-events:none;transition:transform .12s}
.mx-pc.w{color:#fafafa;text-shadow:0 0 1px #000,0 0 1px #000,0 2px 3px rgba(0,0,0,.45)}.mx-pc.b{color:#1f1a2e;text-shadow:0 0 1px #fff8,0 2px 3px rgba(0,0,0,.35)}
.mx-sq.mv:hover .mx-pc{transform:scale(1.08)}
.mx-side2{width:200px;display:flex;flex-direction:column;gap:10px}
.mx-hist{list-style:none;margin:0;padding:0;max-height:300px;overflow:auto;font-size:13px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 0}
.mx-hist li.sx-dim{display:block}
.mx-hist li{display:grid;grid-template-columns:30px 1fr 1fr;padding:3px 10px}.mx-hist li:nth-child(odd){background:rgba(255,255,255,.025)}.mx-hist span{color:var(--mu)}.mx-hist b{font-weight:500}
.mx-promo{display:flex;gap:10px;justify-content:center;margin:10px 0}.mx-promo button{width:64px;height:64px;border-radius:12px;background:#e3d6c1;font-size:44px;pointer-events:auto}
/* connect four */
.mx-c4wrap{width:min(100%,560px)}
.mx-c4{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;padding:12px;background:linear-gradient(180deg,#2563eb,#1d4ed8);border-radius:18px;box-shadow:0 16px 40px rgba(0,0,0,.45),inset 0 2px 0 rgba(255,255,255,.2)}
.mx-col{display:flex;flex-direction:column;gap:6px;padding:0;border-radius:12px;cursor:default}
.mx-c4.live .mx-col.can{cursor:pointer}.mx-c4.live .mx-col.can:hover{background:rgba(255,255,255,.1)}
.mx-hole{aspect-ratio:1;border-radius:50%;background:#0b1220;box-shadow:inset 0 3px 6px rgba(0,0,0,.6);position:relative;overflow:hidden}
.mx-disc{position:absolute;inset:6%;border-radius:50%;background:radial-gradient(circle at 35% 30%,color-mix(in srgb,var(--c) 70%,#fff),var(--c) 55%,color-mix(in srgb,var(--c) 70%,#000));box-shadow:inset 0 -3px 0 rgba(0,0,0,.25)}
.mx-disc.drop{animation:mxdrop .38s cubic-bezier(.4,0,.8,1.4)}
@keyframes mxdrop{from{transform:translateY(calc(var(--r) * -112% - 112%))}}
.mx-disc.win{box-shadow:inset 0 0 0 4px rgba(255,255,255,.92),inset 0 -3px 0 rgba(0,0,0,.25);animation:mxpulse .9s infinite alternate}
@keyframes mxpulse{to{filter:brightness(1.25)}}
/* color clash */
.mx-cc{width:100%;display:flex;flex-direction:column;align-items:center;gap:14px}
.mx-opps{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.mx-opp{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:12px;background:var(--card);border:1px solid var(--line);font-size:13px}.mx-opp.turn{border-color:var(--ok)}.mx-opp.out{opacity:.45}
.mx-opp small{color:var(--mu)}.mx-backs{display:flex}.mx-backs i{width:9px;height:14px;border-radius:2px;background:linear-gradient(135deg,#4f46e5,#7c3aed);border:1px solid #fff4;margin-left:-3px}
.mx-table{display:flex;align-items:center;gap:26px;padding:18px 26px;border-radius:24px;background:radial-gradient(ellipse at center,rgba(124,92,255,.18),transparent 70%)}
.mx-deck{display:flex;flex-direction:column;align-items:center;gap:6px}.mx-deck small{color:var(--mu);font-size:11.5px}.mx-deck:not(:disabled):hover .mx-back{transform:translateY(-4px)}
.mx-back{display:block;width:78px;height:116px;border-radius:11px;background:repeating-linear-gradient(45deg,#4338ca 0 8px,#4f46e5 8px 16px);border:3px solid #fff;box-shadow:0 8px 20px rgba(0,0,0,.4);position:relative;transition:transform .15s}
.mx-back::after{content:"N";position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-weight:800;font-size:30px;font-style:italic;text-shadow:0 2px 6px rgba(0,0,0,.4)}
.mx-pile{display:flex;flex-direction:column;align-items:center;gap:8px}
.mx-cur{display:flex;align-items:center;gap:6px;font-size:12.5px;text-transform:capitalize;color:var(--mu)}.mx-cur i{width:14px;height:14px;border-radius:50%;background:var(--cc);box-shadow:0 0 0 2px #fff3}
.mx-dir{font-size:30px;color:var(--mu)}
.mx-card{position:relative;flex:none;width:78px;height:116px;border-radius:11px;background:var(--bg);border:3px solid #fff;box-shadow:0 6px 16px rgba(0,0,0,.35);color:#fff;display:grid;place-items:center;font-weight:800;transition:transform .14s,box-shadow .14s,opacity .14s;cursor:default}
.mx-card small{position:absolute;top:4px;left:7px;font-size:14px;text-shadow:0 1px 2px rgba(0,0,0,.4)}.mx-card small.br{top:auto;left:auto;bottom:4px;right:7px;transform:rotate(180deg)}
.mx-card-c{width:52px;height:74px;border-radius:26px;background:rgba(255,255,255,.95);color:var(--cc);display:grid;place-items:center;transform:rotate(-12deg);box-shadow:inset 0 -3px 0 rgba(0,0,0,.08)}
.mx-card-c em{font-style:normal;font-size:30px;transform:rotate(12deg);display:grid;place-items:center}
.mx-card.wild .mx-card-c{background:#111827;color:#fff;position:relative}
.mx-pin{width:34px;height:34px;border-radius:50%;background:conic-gradient(#ef4444 0 25%,#eab308 0 50%,#22c55e 0 75%,#3b82f6 0)}
.mx-card.wild .mx-card-c em{position:absolute;font-size:16px;bottom:6px}
.mx-log{font-size:12.5px;color:var(--mu);text-align:center;min-height:54px}
.mx-handbar{display:flex;align-items:center;gap:12px;width:100%;max-width:760px}.mx-handbar .sx-lbl{margin:0;flex:1}
.mx-hand{display:flex;flex-wrap:wrap;justify-content:center;gap:4px;max-width:760px;padding:6px}
.mx-hand .mx-card{margin:0 -10px;cursor:pointer}.mx-hand.live .mx-card.ok{box-shadow:0 0 0 3px var(--ok),0 8px 20px rgba(0,0,0,.4)}
.mx-hand.live .mx-card.ok:hover{transform:translateY(-14px);z-index:2}.mx-hand.live .mx-card.no{filter:brightness(.5) saturate(.55)}
.mx-colors{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}.mx-colors button{height:64px;border-radius:14px;background:var(--c);color:#fff;font-weight:700;text-transform:capitalize;font-size:15px;text-shadow:0 1px 2px rgba(0,0,0,.4)}.mx-colors button:hover{filter:brightness(1.12)}
/* blackjack */
.mx-bj{width:100%;max-width:820px;display:flex;flex-direction:column;gap:16px;padding:18px;border-radius:26px;background:radial-gradient(120% 90% at 50% 0%,#0f766e,#042f2e 75%);box-shadow:inset 0 0 0 2px rgba(255,255,255,.06),0 16px 40px rgba(0,0,0,.4)}
.mx-dealer{text-align:center}.mx-dealer .sx-lbl{color:#99f6e4}.mx-rule{display:block;color:#5eead4;opacity:.75;font-size:11.5px;margin-top:8px}
.mx-hand2{display:flex;justify-content:center;gap:6px;min-height:84px;align-items:center}.mx-hand2.sm{min-height:62px;justify-content:flex-start}
.mx-pcard{width:56px;height:80px;border-radius:8px;background:#fff;color:#111827;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 4px 10px rgba(0,0,0,.35);animation:sxpop .2s}
.mx-pcard b{font-size:18px}.mx-pcard i{font-style:normal;font-size:22px;line-height:1}.mx-pcard.red{color:#dc2626}
.mx-pcard.back{background:repeating-linear-gradient(45deg,#7c3aed 0 7px,#6d28d9 7px 14px);border:3px solid #fff}
.mx-hand2.sm .mx-pcard{width:42px;height:60px}.mx-hand2.sm .mx-pcard b{font-size:14px}.mx-hand2.sm .mx-pcard i{font-size:16px}
.mx-seats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.mx-bseat{background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:10px}.mx-bseat.turn{border-color:#5eead4;box-shadow:0 0 0 2px #5eead455}.mx-bseat.me{background:rgba(0,0,0,.32)}
.mx-bh{display:flex;align-items:center;gap:7px;font-size:13px;margin-bottom:6px}.mx-bh b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mx-pts{color:#fde68a;font-size:12px;font-weight:600}
.mx-bf{display:flex;align-items:center;gap:7px;margin-top:6px;font-size:13px;min-height:24px}
.mx-chip{display:inline-grid;place-items:center;min-width:34px;height:24px;padding:0 6px;border-radius:999px;background:#f59e0b;color:#1c1917;font-weight:800;font-size:11.5px;border:2px dashed #fff8}
.mx-chip.big{min-width:52px;height:52px;border-radius:50%;font-size:14px;cursor:pointer;transition:transform .12s}.mx-chip.big:hover{transform:translateY(-3px)}.mx-chip.big:disabled{opacity:.35;cursor:default;transform:none}
.mx-chips2{display:flex;gap:8px}.mx-chips2 .mx-chip:nth-child(2){background:#38bdf8}.mx-chips2 .mx-chip:nth-child(3){background:#a78bfa}.mx-chips2 .mx-chip:nth-child(4){background:#34d399}.mx-chips2 .mx-chip:nth-child(5){background:#f472b6}
.mx-res{font-weight:700;font-size:12.5px}.mx-res.w{color:#86efac}.mx-res.l{color:#fda4af}
.mx-bjctl{display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;padding-top:4px}.mx-betin{width:96px}.btn.big{min-height:42px;padding:0 24px;font-size:15px}
@media (max-width:760px){
 .mx-rb{flex-direction:column}.mx-rs{width:auto;border-left:0;border-top:1px solid var(--line);max-height:42%}
 .mx-lobby{padding:14px}.mx-games{grid-template-columns:1fr 1fr;gap:10px}.mx-gb p{display:none}.mx-gb .sx-row{flex-direction:column;align-items:stretch}.mx-rh .btn span{display:none}.mx-side2{width:100%}
 .mx-card{width:60px;height:90px}.mx-card-c{width:40px;height:58px}.mx-card-c em{font-size:22px}.mx-back{width:60px;height:90px}
}`;
  document.head.append(s);
}
