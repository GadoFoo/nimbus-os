// Nimbus Chat: direct messages between Nimbus accounts. Messages arrive live over the user's hub connection
// (see social.js); this window only renders and sends. All text is escaped before the small formatting pass.
import { reportDialog } from './social.js?v=1';

const GAMES = [['chess', 'Chess'], ['connect4', 'Connect Four'], ['cards', 'Color Clash'], ['blackjack', 'Blackjack']];

// **bold**, *italic*, ~~strike~~, `code`, and http(s) links. Runs on already-escaped text, so it can't create markup of its own.
export function format(text, esc) {
  let s = esc(text);
  const codes = [];
  s = s.replace(/`([^`\n]{1,200})`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/\*\*([^*\n]{1,300})\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]{1,300})\*(?=$|[\s.,!?)])/g, '$1<i>$2</i>').replace(/~~([^~\n]{1,300})~~/g, '<s>$1</s>');
  s = s.replace(/\bhttps?:\/\/[^\s<]{2,300}/g, u => {
    const clean = u.replace(/[.,!?)]+$/, ''), rest = u.slice(clean.length);
    return `<a href="${clean}" data-link="${clean}" rel="noopener noreferrer nofollow" target="_blank">${clean}</a>${rest}`;
  });
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
  return s.replace(/\n/g, '<br>');
}

export function chatApp(core, body, win, arg) {
  const { esc, api, avatar } = core;
  body.classList.add('sx-app');
  let convs = [], active = null, msgs = [], more = false, theirRead = 0, peer = null, blocked = false, search = '', results = null, loadingConv = 0, profileOpen = false;
  const wanted = { with: arg && arg.with };
  injectCSS();

  const offs = [core.on(onEvent)];
  win.cl.push(() => { offs.forEach(f => f()); core.chatFocus = null; });
  win.arg = a => { if (a && a.with) openWith(a.with); };
  win.vis.push(v => { if (v && active) markRead(); });

  core.ready.then(() => core.me ? start() : core.signedOutView(core, body, 'Nimbus Chat'));
  function onEvent(ev) {
    if (ev.t === 'me') { if (!ev.user) { core.signedOutView(core, body, 'Nimbus Chat'); active = null; } else start(); return; }
    if (!core.me || !body.querySelector('.cx-app')) return;
    if (ev.t === 'convs') { convs = ev.convs; renderList(); }
    else if (ev.t === 'msg') {
      const m = ev.message;
      if (active && m.conv === active.id) {
        if (!msgs.some(x => x.id === m.id)) { msgs.push(m); renderMsgs(true); }
        if (m.sender !== core.me.id) markRead();
      }
      loadConvs();
    } else if (ev.t === 'seen' && active && ev.conv === active.id) { theirRead = Math.max(theirRead, ev.upto); renderMsgs(); }
    else if (ev.t === 'cleared') loadConvs();
    else if (ev.t === 'connection') body.querySelector('.cx-conn')?.toggleAttribute('hidden', ev.up);
  }

  function start() {
    if (body.querySelector('.cx-app')) return;
    body.innerHTML = `<div class="cx-app">
      <aside class="cx-side">
        <div class="cx-side-h"><b>Chats</b><span class="cx-conn" hidden title="Reconnecting…">Reconnecting…</span></div>
        <label class="cx-search">${core.host.G.search || ''}<input placeholder="Find people by name" aria-label="Find people" maxlength="30"></label>
        <div class="cx-list" role="list"></div>
      </aside>
      <section class="cx-main"></section>
    </div>`;
    const inp = body.querySelector('.cx-search input');
    let t = 0;
    inp.addEventListener('input', () => {
      clearTimeout(t); search = inp.value.trim();
      if (search.length < 2) { results = null; renderList(); return; }
      t = setTimeout(async () => { try { const d = await api('GET', '/users/search?q=' + encodeURIComponent(search)); if (inp.value.trim() === search) { results = d.users; renderList(); } } catch {} }, 250);
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Escape') { inp.value = ''; search = ''; results = null; renderList(); } });
    body.querySelector('.cx-list').addEventListener('click', e => {
      const b = e.target.closest('[data-user]'); if (!b) return;
      openWith(b.dataset.user);
      if (results) { inp.value = ''; search = ''; results = null; }
    });
    renderMain();
    loadConvs().then(() => { if (wanted.with) openWith(wanted.with); else if (convs[0] && innerWidth > 640) openWith(convs[0].with.username); });
  }

  let convT = 0;
  function loadConvs() {
    clearTimeout(convT);
    return new Promise(res => { convT = setTimeout(() => api('GET', '/chat/convs').then(d => { convs = d.convs; renderList(); core.unread = convs.reduce((a, c) => a + c.unread, 0); core.host.setBadge('chat', core.unread); }).catch(() => {}).finally(res), 120); });
  }
  function renderList() {
    const list = body.querySelector('.cx-list'); if (!list) return;
    if (results) {
      list.innerHTML = `<div class="cx-sec">People</div>` + (results.length ? results.map(u => `<button class="cx-item" data-user="${esc(u.username)}" role="listitem">${avatar(u, 40, u.online ? 'online' : 'offline')}<div class="cx-it"><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></div></button>`).join('')
        : `<div class="sx-empty">Nobody called “${esc(search)}”.</div>`);
      return;
    }
    list.innerHTML = convs.length ? convs.map(c => {
      const last = c.last ? (c.last.kind === 'invite' ? '🎮 Game invite' : c.last.body.replace(/[*`~]/g, '')) : '';
      return `<button class="cx-item${active && active.id === c.id ? ' on' : ''}${c.unread ? ' unread' : ''}" data-user="${esc(c.with.username)}" role="listitem">
        ${avatar(c.with, 40, c.with.online ? 'online' : 'offline')}
        <div class="cx-it"><div class="cx-it1"><b>${esc(c.with.displayName)}</b><small>${c.last ? shortTime(c.last.created) : ''}</small></div>
        <div class="cx-it2"><span>${c.last && c.last.mine ? 'You: ' : ''}${esc(last)}</span>${c.unread ? `<i class="cx-badge">${c.unread > 99 ? '99+' : c.unread}</i>` : ''}</div></div></button>`;
    }).join('') : `<div class="sx-empty">No conversations yet.<br>Search for someone above to start one.</div>`;
  }
  const shortTime = t => { const d = Date.now() / 1000 - t; return d < 86400 && new Date(t * 1000).getDate() === new Date().getDate() ? core.clock(t) : d < 7 * 86400 ? new Date(t * 1000).toLocaleDateString([], { weekday: 'short' }) : new Date(t * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }); };

  async function openWith(username) {
    if (!body.querySelector('.cx-app')) { wanted.with = username; return; }
    const my = ++loadingConv;
    body.querySelector('.cx-app').classList.add('in-conv');
    try {
      const d = await api('GET', '/chat/with/' + encodeURIComponent(username));
      if (my !== loadingConv) return;
      peer = d.with; active = d.conv ? { id: d.conv } : { id: null }; msgs = []; more = false; theirRead = 0; blocked = false;
      core.chatFocus = active.id;
      renderMain(); renderList();
      if (d.conv) {
        const m = await api('GET', `/chat/convs/${d.conv}/messages`);
        if (my !== loadingConv) return;
        msgs = m.messages; more = m.more; theirRead = m.theirRead; peer = m.with; blocked = m.blocked;
        renderMain(); markRead();
      }
    } catch (e) { core.host.toast('Couldn’t open chat', e.message, core.host.I.chat); }
  }
  function markRead() {
    if (!active || !active.id || document.hidden || win.min) return;
    const c = convs.find(x => x.id === active.id);
    if (c && !c.unread && !msgs.some(m => m.sender !== core.me.id && !m._seen)) return;
    msgs.forEach(m => { m._seen = true; });
    api('POST', `/chat/convs/${active.id}/read`).then(loadConvs).catch(() => {});
  }

  function renderMain() {
    const main = body.querySelector('.cx-main'); if (!main) return;
    if (!peer) {
      main.innerHTML = `<div class="sx-center"><div class="sx-gate"><div class="sx-gate-ic">${core.host.I.chat}</div><h2>Nimbus Chat</h2><p>Pick a conversation, or search for someone by name to send them a message.</p></div></div>`;
      return;
    }
    main.innerHTML = `<header class="cx-head">
        <button class="cx-back" aria-label="Back to chats">${core.host.G.back || '‹'}</button>
        <button class="cx-who" data-profile>${avatar(peer, 38, peer.online ? 'online' : 'offline')}<div><b>${esc(peer.displayName)}</b><small>${peer.online ? 'Online' : peer.lastSeen ? 'Last seen ' + core.timeAgo(peer.lastSeen) : '@' + esc(peer.username)}</small></div></button>
        <span class="sx-grow"></span>
        <button class="btn" data-invite ${blocked ? 'disabled' : ''}>${core.host.I.mp}<span>Invite to play</span></button>
        <button class="cx-ib" data-menu aria-label="More options" title="More">⋯</button>
      </header>
      <div class="cx-body"><div class="cx-msgs" aria-live="polite"></div>${profileOpen ? '<aside class="cx-prof"></aside>' : ''}</div>
      ${blocked ? `<div class="cx-blocked">You blocked @${esc(peer.username)}. <button class="btn" data-unblock>Unblock</button></div>` : `
      <form class="cx-compose">
        <div class="cx-fmt"><button type="button" data-w="**" title="Bold (Ctrl+B)" aria-label="Bold"><b>B</b></button><button type="button" data-w="*" title="Italic (Ctrl+I)" aria-label="Italic"><i>I</i></button><button type="button" data-w="~~" title="Strikethrough" aria-label="Strikethrough"><s>S</s></button><button type="button" data-w="\`" title="Code" aria-label="Code"><code>{}</code></button></div>
        <textarea rows="1" maxlength="2000" placeholder="Message ${esc(peer.displayName)}" aria-label="Message"></textarea>
        <button class="cx-send" type="submit" aria-label="Send" title="Send (Enter)"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M3.5 20.5l18-8.5-18-8.5 2.6 7.3L15 12l-8.9 1.2z" fill="currentColor"/></svg></button>
      </form>`}`;
    main.querySelector('.cx-back').onclick = () => { body.querySelector('.cx-app').classList.remove('in-conv'); };
    main.querySelector('[data-profile]').onclick = () => { profileOpen = !profileOpen; renderMain(); };
    main.querySelector('[data-unblock]')?.addEventListener('click', e => core.btnBusy(e.currentTarget, async () => { await api('DELETE', `/users/${encodeURIComponent(peer.username)}/block`); blocked = false; renderMain(); }));
    main.querySelector('[data-menu]').onclick = e => more_(e.currentTarget);
    main.querySelector('[data-invite]').onclick = e => invite(e.currentTarget);
    const ta = main.querySelector('textarea');
    if (ta) {
      const form = main.querySelector('form');
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
      ta.addEventListener('input', grow);
      ta.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
        if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'i')) { e.preventDefault(); wrap(ta, e.key === 'b' ? '**' : '*'); }
      });
      main.querySelectorAll('[data-w]').forEach(b => b.onclick = () => wrap(ta, b.dataset.w));
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return;
        const btn = form.querySelector('.cx-send'); btn.disabled = true;
        try {
          const d = await api('POST', '/chat/send', { to: peer.username, body: text });
          ta.value = ''; grow();
          if (!active.id) { active.id = d.message.conv; core.chatFocus = active.id; }
          if (!msgs.some(x => x.id === d.message.id)) msgs.push(d.message);
          renderMsgs(true); loadConvs();
        } catch (err) { flash(err.message); }
        finally { btn.disabled = false; ta.focus(); }
      });
      setTimeout(() => ta.focus(), 30);
    }
    if (profileOpen) renderProfile(main.querySelector('.cx-prof'));
    renderMsgs(true);
  }
  function wrap(ta, w) {
    const a = ta.selectionStart, b = ta.selectionEnd, sel = ta.value.slice(a, b) || 'text';
    ta.setRangeText(w + sel + w, a, b, 'select'); ta.setSelectionRange(a + w.length, a + w.length + sel.length); ta.focus(); ta.dispatchEvent(new Event('input'));
  }
  function flash(text) {
    const main = body.querySelector('.cx-main'); main.querySelector('.cx-flash')?.remove();
    const el = document.createElement('div'); el.className = 'cx-flash'; el.setAttribute('role', 'alert'); el.textContent = text;
    main.querySelector('.cx-compose, .cx-blocked')?.before(el); setTimeout(() => el.remove(), 6000);
  }

  function renderMsgs(scroll) {
    const box = body.querySelector('.cx-msgs'); if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (!msgs.length) { box.innerHTML = `<div class="cx-hello">${avatar(peer, 72)}<b>${esc(peer.displayName)}</b><small>@${esc(peer.username)}</small><p>This is the start of your conversation. Be kind, and don’t share passwords or personal details.</p></div>`; return; }
    let html = more ? '<button class="btn cx-older">Load earlier messages</button>' : '', lastDay = '', lastSender = null, lastT = 0;
    const lastMine = [...msgs].reverse().find(m => m.sender === core.me.id);
    for (const m of msgs) {
      const day = core.dayLabel(m.created);
      if (day !== lastDay) { html += `<div class="cx-day"><span>${day}</span></div>`; lastDay = day; lastSender = null; }
      const mine = m.sender === core.me.id, cont = m.sender === lastSender && m.created - lastT < 300;
      lastSender = m.sender; lastT = m.created;
      const content = m.kind === 'invite' && m.body ? inviteCard(m, mine) : `<div class="cx-bub">${format(m.body, esc)}</div>`;
      html += `<div class="cx-msg${mine ? ' me' : ''}${cont ? ' cont' : ''}" data-id="${m.id}">${!mine && !cont ? avatar(peer, 28) : '<span class="cx-gap"></span>'}
        <div class="cx-col">${content}<div class="cx-meta"><time title="${new Date(m.created * 1000).toLocaleString()}">${core.clock(m.created)}</time>${mine && lastMine && m.id === lastMine.id && theirRead >= m.id ? ' · Seen' : ''}${!mine ? `<button class="cx-rep" data-rep="${m.id}" title="Report message" aria-label="Report message">Report</button>` : ''}</div></div></div>`;
    }
    box.innerHTML = html;
    box.querySelector('.cx-older')?.addEventListener('click', async e => core.btnBusy(e.currentTarget, async () => {
      const h = box.scrollHeight;
      const d = await api('GET', `/chat/convs/${active.id}/messages?before=${msgs[0].id}`);
      msgs = d.messages.concat(msgs); more = d.more; renderMsgs(); box.scrollTop = box.scrollHeight - h;
    }));
    box.querySelectorAll('[data-join]').forEach(b => b.onclick = () => core.host.openApp('mp', { join: b.dataset.join }));
    box.querySelectorAll('[data-rep]').forEach(b => b.onclick = async () => {
      const f = await reportDialog(core, win, 'this message'); if (!f || !f.reason) return;
      try { await api('POST', `/chat/messages/${b.dataset.rep}/report`, f); core.host.toast('Report sent', 'Thanks. A moderator will review it.', core.host.I.chat); }
      catch (e) { core.host.toast('Couldn’t report', e.message, core.host.I.chat); }
    });
    box.querySelectorAll('a[data-link]').forEach(a => a.onclick = e => { e.preventDefault(); core.host.openApp('browser', a.dataset.link); });
    if (scroll || atBottom) box.scrollTop = box.scrollHeight;
  }
  function inviteCard(m, mine) {
    const b = m.body;
    return `<div class="cx-inv"><div class="cx-inv-ic">${core.host.I.mp}</div><div><small>${mine ? 'You sent an invite' : 'Game invite'}</small><b>${esc(b.name || b.game)}</b><span>Room ${esc(b.code)}</span></div>${mine ? `<button class="btn" data-join="${esc(b.code)}">Open</button>` : `<button class="btn pri" data-join="${esc(b.code)}">Join</button>`}</div>`;
  }

  async function renderProfile(el) {
    el.innerHTML = '<div class="sx-dim" style="padding:20px">Loading…</div>';
    try {
      const { user: p } = await api('GET', '/users/' + encodeURIComponent(peer.username));
      el.innerHTML = `<button class="sx-x" data-close aria-label="Close profile">✕</button>${avatar(p, 84, p.online ? 'online' : 'offline')}<b>${esc(p.displayName)}</b><small>@${esc(p.username)}</small>
        ${p.bio ? `<p>${esc(p.bio)}</p>` : ''}
        <dl><dt>Status</dt><dd>${p.online ? 'Online now' : p.lastSeen ? 'Last seen ' + core.timeAgo(p.lastSeen) : 'Offline'}</dd><dt>Member since</dt><dd>${new Date(p.created * 1000).toLocaleDateString([], { month: 'long', year: 'numeric' })}</dd><dt>App reviews</dt><dd>${p.reviews}</dd></dl>`;
      el.querySelector('[data-close]').onclick = () => { profileOpen = false; renderMain(); };
    } catch (e) { el.innerHTML = `<p class="sx-dim" style="padding:20px">${esc(e.message)}</p>`; }
  }

  async function more_(btn) {
    const v = await core.menu(btn, [
      { label: 'View profile', value: 'profile' },
      blocked ? { label: 'Unblock', value: 'unblock' } : { label: 'Block', value: 'block', danger: true },
      { label: 'Report', value: 'report', danger: true }, null,
      ...(active && active.id ? [{ label: 'Delete conversation', value: 'clear', danger: true }] : []),
    ]);
    if (v === 'profile') { profileOpen = true; renderMain(); }
    else if (v === 'block') {
      if (await core.modal(win, `<h3>Block ${esc(peer.displayName)}?</h3><p class="sx-dim">They won’t be able to message you or find you in search, and you won’t see their reviews. They aren’t told.</p><div class="sx-actions"><button class="btn" data-v="">Cancel</button><button class="btn sx-btn-danger" data-v="yes">Block</button></div>`) !== 'yes') return;
      await api('POST', `/users/${encodeURIComponent(peer.username)}/block`); blocked = true; renderMain(); loadConvs();
    } else if (v === 'unblock') { await api('DELETE', `/users/${encodeURIComponent(peer.username)}/block`); blocked = false; renderMain(); }
    else if (v === 'report') {
      const f = await reportDialog(core, win, '@' + peer.username); if (!f || !f.reason) return;
      try { await api('POST', `/users/${encodeURIComponent(peer.username)}/report`, f); core.host.toast('Report sent', 'Thanks. You can also block them so they can’t contact you.', core.host.I.chat); }
      catch (e) { core.host.toast('Couldn’t report', e.message, core.host.I.chat); }
    } else if (v === 'clear') {
      if (await core.modal(win, `<h3>Delete this conversation?</h3><p class="sx-dim">It’s removed from your chats on all your devices. ${esc(peer.displayName)} keeps their copy. New messages will start a fresh conversation.</p><div class="sx-actions"><button class="btn" data-v="">Cancel</button><button class="btn sx-btn-danger" data-v="yes">Delete</button></div>`) !== 'yes') return;
      await api('POST', `/chat/convs/${active.id}/clear`);
      msgs = []; more = false; renderMsgs(); loadConvs();
    }
  }

  async function invite(btn) {
    const v = await core.menu(btn, GAMES.map(([id, name]) => ({ label: name, value: id })));
    if (!v) return;
    core.btnBusy(btn, async () => {
      try {
        const { code } = await api('POST', '/rooms', { game: v, public: false });
        await api('POST', `/rooms/${code}/invite`, { username: peer.username });
        core.host.openApp('mp', { join: code });
        loadConvs();
      } catch (e) { flash(e.message); }
    });
  }
}

function injectCSS() {
  if (document.getElementById('cx-css')) return;
  const s = document.createElement('style'); s.id = 'cx-css';
  s.textContent = `
.cx-app{display:flex;height:100%;min-height:0}
.cx-side{width:290px;flex:none;border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0;background:rgba(255,255,255,.015)}
.cx-side-h{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 8px}.cx-side-h b{font-size:18px;letter-spacing:-.2px}
.cx-conn{font-size:11.5px;color:#fbbf24}
.cx-search{display:flex;align-items:center;gap:8px;margin:0 12px 8px;padding:0 11px;height:36px;border-radius:10px;background:rgba(255,255,255,.06);border:1px solid var(--line);color:var(--mu)}
.cx-search:focus-within{border-color:var(--acl)}.cx-search svg{width:15px;height:15px;flex:none}.cx-search input{flex:1;background:none;border:0;outline:0;height:100%}
.cx-list{flex:1;overflow:auto;padding:2px 8px 10px}
.cx-sec{font-size:11.5px;font-weight:600;color:var(--mu);text-transform:uppercase;letter-spacing:.6px;padding:8px 8px 4px}
.cx-item{display:flex;gap:11px;align-items:center;width:100%;padding:9px 9px;border-radius:12px;text-align:left;transition:background .12s}
.cx-item:hover{background:var(--hov)}.cx-item.on{background:var(--hov2)}
.cx-it{flex:1;min-width:0}.cx-it b{font-size:14px;font-weight:600}.cx-it small{color:var(--mu)}
.cx-it1,.cx-it2{display:flex;align-items:center;gap:6px}.cx-it1 b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cx-it1 small{font-size:11.5px;flex:none}
.cx-it2 span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--mu);font-size:13px}
.cx-item.unread .cx-it2 span{color:var(--tx);font-weight:500}
.cx-badge{font-style:normal;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--acc);color:#fff;font-size:11.5px;font-weight:700;display:grid;place-items:center;flex:none}
.cx-main{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
.cx-head{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--line)}
.cx-head .btn{display:inline-flex;align-items:center;gap:7px}.cx-head .btn svg{width:18px;height:18px}
.cx-who{display:flex;gap:10px;align-items:center;text-align:left;padding:4px 8px 4px 4px;border-radius:10px}.cx-who:hover{background:var(--hov)}
.cx-who b{display:block;font-size:14.5px}.cx-who small{color:var(--mu);font-size:12px}
.cx-back{display:none;width:32px;height:32px;border-radius:9px;place-items:center}.cx-back svg{width:16px;height:16px}
.cx-ib{width:34px;height:34px;border-radius:9px;font-size:18px;color:var(--mu)}.cx-ib:hover{background:var(--hov2);color:var(--tx)}
.cx-body{flex:1;display:flex;min-height:0}
.cx-msgs{flex:1;overflow:auto;padding:16px 18px 8px;display:flex;flex-direction:column;gap:2px;-webkit-user-select:text;user-select:text}
.cx-older{align-self:center;margin-bottom:10px}
.cx-day{display:flex;justify-content:center;margin:14px 0 8px}.cx-day span{font-size:11.5px;color:var(--mu);background:var(--hov);padding:3px 10px;border-radius:999px}
.cx-msg{display:flex;gap:8px;align-items:flex-end;margin-top:8px;max-width:78%}.cx-msg.cont{margin-top:2px}
.cx-msg.me{align-self:flex-end;flex-direction:row-reverse}
.cx-gap{width:28px;flex:none}.cx-msg.me .cx-gap{display:none}
.cx-col{display:flex;flex-direction:column;min-width:0}.cx-msg.me .cx-col{align-items:flex-end}
.cx-bub{padding:8px 12px;border-radius:16px 16px 16px 5px;background:rgba(255,255,255,.075);border:1px solid var(--line);word-break:break-word;font-size:14px;line-height:1.45}
.cx-msg.me .cx-bub{background:var(--grad);border-color:transparent;color:var(--on-acc);border-radius:16px 16px 5px 16px}
.cx-msg.cont .cx-bub{border-radius:16px}
.cx-bub code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;background:rgba(0,0,0,.28);padding:1px 5px;border-radius:5px}
.cx-bub a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.cx-meta{font-size:11px;color:var(--dim);margin:3px 4px 0;display:flex;gap:6px;align-items:center;opacity:0;transition:opacity .15s}
.cx-msg:hover .cx-meta,.cx-msg:last-child .cx-meta,.cx-msg:focus-within .cx-meta{opacity:1}
.cx-rep{color:var(--dim);font-size:11px}.cx-rep:hover{color:#fb7185;text-decoration:underline}
.cx-hello{margin:auto;text-align:center;display:flex;flex-direction:column;align-items:center;gap:4px;max-width:320px}.cx-hello b{font-size:17px;margin-top:8px}.cx-hello small{color:var(--mu)}.cx-hello p{color:var(--mu);font-size:13px}
.cx-inv{display:flex;gap:12px;align-items:center;padding:12px 14px;border-radius:16px;background:var(--card);border:1px solid var(--line2);min-width:250px}
.cx-inv-ic svg{width:40px;height:40px}.cx-inv small{display:block;color:var(--mu);font-size:11.5px}.cx-inv b{display:block}.cx-inv span{font-size:12px;color:var(--mu);font-family:ui-monospace,Consolas,monospace}
.cx-inv>div:nth-child(2){flex:1}
.cx-compose{display:flex;align-items:flex-end;gap:8px;padding:10px 14px 14px;flex-wrap:wrap}
.cx-fmt{display:flex;gap:2px;width:100%}
.cx-fmt button{width:30px;height:26px;border-radius:7px;color:var(--mu);font-size:13px}.cx-fmt button:hover{background:var(--hov2);color:var(--tx)}.cx-fmt code{font-size:11px}
.cx-compose textarea{flex:1;resize:none;max-height:140px;min-height:42px;padding:10px 14px;border-radius:14px;background:rgba(255,255,255,.06);border:1px solid var(--line2);outline:0;line-height:1.4}
.cx-compose textarea:focus{border-color:var(--acl)}
.cx-send{width:42px;height:42px;border-radius:13px;background:var(--grad);color:var(--on-acc);display:grid;place-items:center;flex:none;transition:filter .12s,transform .1s}.cx-send:hover{filter:brightness(1.1)}.cx-send:active{transform:scale(.95)}.cx-send:disabled{opacity:.5}
.cx-flash{margin:0 14px;padding:8px 12px;border-radius:10px;background:rgba(244,63,94,.12);border:1px solid rgba(244,63,94,.3);color:#fda4af;font-size:13px}
.cx-blocked{padding:14px;text-align:center;color:var(--mu);border-top:1px solid var(--line);display:flex;gap:10px;align-items:center;justify-content:center}
.cx-prof{width:260px;flex:none;border-left:1px solid var(--line);padding:22px 18px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;position:relative;overflow:auto}
.cx-prof .sx-x{position:absolute;top:8px;right:8px}.cx-prof b{font-size:17px;margin-top:10px}.cx-prof>small{color:var(--mu)}.cx-prof p{font-size:13.5px;margin:10px 0 0;white-space:pre-wrap}
.cx-prof dl{width:100%;text-align:left;margin:16px 0 0;font-size:13px;display:grid;grid-template-columns:auto 1fr;gap:6px 12px}.cx-prof dt{color:var(--mu)}.cx-prof dd{margin:0}
@media (max-width:700px){
 .cx-side{width:100%;border-right:0}.cx-main{display:none}.cx-app.in-conv .cx-side{display:none}.cx-app.in-conv .cx-main{display:flex}
 .cx-back{display:grid}.cx-head .btn span{display:none}.cx-msg{max-width:90%}.cx-prof{position:absolute;inset:0;width:auto;background:var(--pane2);z-index:3}
}`;
  document.head.append(s);
}
