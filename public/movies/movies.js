/*
 * Nimbus Movies: the desktop app for discovering and watching movies. Loaded by desktop.html only when opened.
 *
 * Every request goes to the Nimbus Movies API on this site (/api/movies, the "nimbus-movies" Worker), never to a
 * movie provider directly, so no provider key exists in the browser. Responses are kept in memory for the session.
 *
 * What plays here: only openly licensed films (public domain / Creative Commons) from the Internet Archive, streamed
 * from archive.org, and official trailers through YouTube's own embedded player. Everything else shows its real
 * availability (free with ads, subscription, rent or buy, or unavailable) and Watch opens the official service.
 *
 * Stored in this browser: the watchlist ("nimbus.movies.watchlist") and playback positions ("nimbus.movies.progress").
 */
const API = '/api/movies';
const WL_KEY = 'nimbus.movies.watchlist';
const PROG_KEY = 'nimbus.movies.progress';
const TMDB_LOGO = 'https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg';
const IDENT = /^[A-Za-z0-9][\w.-]{2,99}$/;
const YT_KEY = /^[\w-]{11}$/;

export function init(host) {
  const { esc } = host;
  const toast = m => host.toast('Nimbus Movies', m, host.icon);
  injectCSS();

  /* ---------------- API ---------------- */
  const memo = new Map();   // path -> Promise of the response body (successes only)
  class ApiError extends Error { constructor(m, code, status) { super(m); this.code = code; this.status = status; } }
  function api(path, { signal } = {}) {
    if (memo.has(path)) return memo.get(path);
    const p = (async () => {
      let r;
      try { r = await fetch(API + path, { signal }); }
      catch (e) { if (e.name === 'AbortError') throw e; throw new ApiError('Can’t reach Nimbus Movies. Check your connection and try again.', 'offline', 0); }
      const b = await r.json().catch(() => null);
      if (!b) throw new ApiError('Nimbus Movies sent an unexpected answer. Try again.', 'bad_response', r.status);
      if (!b.success) throw new ApiError(b.error?.message || 'Something went wrong.', b.error?.code, r.status);
      for (const m of Array.isArray(b.data) ? b.data : []) if (m && m.free?.playable) freeIds.set(m.id, m.free.identifier);
      return b;
    })();
    memo.set(path, p);
    p.catch(() => memo.delete(path));
    return p;
  }
  const notSetUp = e => e && ['provider_not_configured', 'service_unavailable'].includes(e.code);
  const freeIds = new Map();   // TMDB id -> Archive identifier, for films this app can play

  /* ---------------- local stores ---------------- */
  const subs = new Set();
  const store = (key, fallback) => ({
    read() { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback(); } catch { return fallback(); } },
    write(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} subs.forEach(f => f(key)); },
  });
  const wlS = store(WL_KEY, () => []), progS = store(PROG_KEY, () => ({}));
  const wl = {
    all() { const v = wlS.read(); return Array.isArray(v) ? v.filter(x => x && /^\d+$/.test(x.id)) : []; },
    has(id) { return this.all().some(x => x.id === id); },
    toggle(m) {
      const list = this.all(), i = list.findIndex(x => x.id === m.id);
      if (i >= 0) { list.splice(i, 1); wlS.write(list); toast(`Removed “${m.title}” from your watchlist`); return false; }
      list.unshift({ id: m.id, title: m.title, release_year: m.release_year, poster_thumb: m.poster_thumb, rating: m.rating, genres: m.genres || [], added: Date.now() });
      wlS.write(list); toast(`Added “${m.title}” to your watchlist`); return true;
    },
  };
  // Where you stopped in each free film. Finished films (95%+) are forgotten.
  const prog = {
    all() { const v = progS.read(); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; },
    get(id) { const p = this.all()[id]; return p && IDENT.test(p.play_id || '') ? p : null; },
    list() { return Object.values(this.all()).filter(p => p && /^\d+$/.test(p.id) && IDENT.test(p.play_id || '')).sort((a, b) => b.at - a.at).slice(0, 20); },
    set(m, playId, t, d) {
      const all = this.all();
      if (d && t / d > 0.95) delete all[m.id];
      else if (t >= 15) all[m.id] = { id: m.id, title: m.title, release_year: m.release_year, poster_thumb: m.poster_thumb, rating: m.rating, play_id: playId, t: Math.floor(t), d: Math.floor(d || 0), at: Date.now() };
      else return;
      const keep = Object.values(all).sort((a, b) => b.at - a.at).slice(0, 40);
      progS.write(Object.fromEntries(keep.map(p => [p.id, p])));
    },
    remove(id) { const all = this.all(); if (all[id]) { delete all[id]; progS.write(all); } },
  };
  addEventListener('storage', e => { if (e.key === WL_KEY || e.key === PROG_KEY) subs.forEach(f => f(e.key)); });

  /* ---------------- small helpers ---------------- */
  const safeImg = u => (typeof u === 'string' && /^https:\/\/image\.tmdb\.org\/t\/p\/\w+\/[\w.-]+$/.test(u) ? u : null);
  const safeUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
  const archiveUrl = u => { const s = safeUrl(u); return s && /^https:\/\/([a-z0-9-]+\.)*archive\.org\//.test(s) ? s : null; };
  const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const year = m => m.release_year || '';
  const stars = r => (r && r.count && r.average != null ? `<span class="mv-r" title="${r.count.toLocaleString()} votes">★ ${r.average.toFixed(1)}</span>` : '');
  const hm = n => (n ? `${Math.floor(n / 60) ? Math.floor(n / 60) + 'h ' : ''}${n % 60}m` : '');
  const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const regionName = r => { try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(r) || r; } catch { return r; } };
  const fmtDate = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return d; } };
  const ICON = {
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    tv: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    play: '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    cc: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    film: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
  };
  const TYPE = { free: 'Free', free_with_ads: 'Free with ads', subscription: 'Subscription', rent: 'Rent', buy: 'Buy' };
  // The availability label on details pages: one per status the API reports.
  const AVAIL = {
    free: ['free', 'Free'], free_with_ads: ['free', 'Free with ads'], subscription: ['sub', 'Subscription'],
    rent_or_buy: ['rent', 'Rent or buy'], unavailable: ['none', 'Unavailable'],
  };

  function card(m, { wide } = {}) {
    const img = safeImg(wide ? m.backdrop_thumb : m.poster_thumb), playable = m.free?.playable || freeIds.has(m.id) || IDENT.test(m.play_id || ''), p = prog.get(m.id);
    return `<button class="mv-card${wide ? ' wide' : ''}" data-movie="${esc(m.id)}" title="${esc(m.title)}">
      <span class="mv-poster">${img ? `<img src="${img}" alt="" loading="lazy" decoding="async">` : `<span class="mv-noimg">${esc(m.title)}</span>`}
        ${playable ? `<span class="mv-badge" title="Free to watch in Nimbus Movies">${ICON.play}Free</span>` : ''}
        ${p && p.d ? `<span class="mv-prog" title="Watched ${clock(p.t)} of ${clock(p.d)}"><i style="width:${Math.min(100, Math.round(p.t / p.d * 100))}%"></i></span>` : ''}
        <span class="mv-hov">${ICON.play}</span></span>
      <span class="mv-ct">${esc(m.title)}</span><span class="mv-cm">${year(m)}${year(m) && stars(m.rating) ? ' · ' : ''}${stars(m.rating)}</span></button>`;
  }
  const skeleton = n => Array.from({ length: n }, () => '<span class="mv-card mv-sk"><span class="mv-poster"></span><span class="mv-ct"></span><span class="mv-cm"></span></span>').join('');
  function errorBox(e, retry) {
    const msg = notSetUp(e) ? 'Nimbus Movies isn’t set up on this server yet. The site owner needs to finish its setup.' : e.message;
    return `<div class="mv-err" role="alert"><b>${notSetUp(e) ? 'Not available yet' : 'Couldn’t load this'}</b><p>${esc(msg)}</p>${retry && !notSetUp(e) ? '<button class="mv-btn sm" data-retry>Try again</button>' : ''}</div>`;
  }
  const credit = () => `<footer class="mv-foot"><img src="${TMDB_LOGO}" alt="TMDB" height="10" loading="lazy"> This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch data by JustWatch. Free films from the Internet Archive.</footer>`;

  /* ---------------- the app ---------------- */
  function open(body, win, arg) {
    body.innerHTML = `<div class="mv-app">
      <header class="mv-top">
        <button class="mv-logo" data-go="home" aria-label="Nimbus Movies home"><span class="mv-mark">${ICON.film}</span><b>Nimbus</b><span>Movies</span></button>
        <nav class="mv-tabs-top" aria-label="Nimbus Movies">
          <button data-view="home">Home</button><button data-view="free">Free</button><button data-view="browse">Browse</button>
          <button data-view="watchlist">My list<em class="mv-count" hidden></em></button>
        </nav>
        <form class="mv-q" role="search"><span>${ICON.search}</span><input type="search" maxlength="100" placeholder="Search movies" aria-label="Search movies" autocomplete="off" spellcheck="false"></form>
        <button class="mv-ico" data-view="about" aria-label="About Nimbus Movies" title="About">${ICON.info}</button>
      </header>
      <main class="mv-main" tabindex="-1"></main>
      <div class="mv-player" hidden></div>
    </div>`;
    const root = body.firstElementChild, main = root.querySelector('main'), top = root.querySelector('.mv-top');
    const qIn = root.querySelector('.mv-q input'), playerEl = root.querySelector('.mv-player');
    let view = null, history = [], ctl = null, player = null;

    const count = () => { const n = wl.all().length, c = root.querySelector('.mv-count'); c.hidden = !n; c.textContent = n; };
    const onStore = key => {
      count();
      if (key === WL_KEY) { if (view?.name === 'watchlist') show(view, true); main.querySelectorAll('[data-wl]').forEach(paintWl); }
    };
    subs.add(onStore); count();
    win?.cl?.push(() => { subs.delete(onStore); ctl?.abort(); player?.close(true); });
    main.addEventListener('scroll', () => top.classList.toggle('solid', main.scrollTop > 30), { passive: true });

    function show(v, replace) {
      ctl?.abort(); ctl = new AbortController();
      if (v.name !== 'movie') win?.title?.('Nimbus Movies');
      if (view && !replace) history.push({ ...view, scroll: main.scrollTop });
      view = v;
      const tabName = v.name === 'movie' || v.name === 'list' ? v.from : v.name;
      root.querySelectorAll('.mv-top [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === tabName));
      root.classList.toggle('mv-onhero', v.name === 'home' || v.name === 'movie');
      if (v.name !== 'search' && document.activeElement !== qIn) qIn.value = '';
      main.scrollTop = 0; top.classList.remove('solid');
      ({ home, free, browse, search, watchlist, about, movie, list })[v.name](v, ctl.signal);
    }
    function back() { const v = history.pop(); if (!v) return show({ name: 'home' }, true); const s = v.scroll; show(v, true); requestAnimationFrame(() => { main.scrollTop = s || 0; }); }
    const tab = name => { history = []; show(typeof name === 'string' ? { name } : name, true); };

    /* ----- carousels ----- */
    function row(k, title, { sub, more } = {}) {
      return `<section class="mv-row" data-row="${esc(k)}"><div class="mv-rh"><h2>${esc(title)}</h2>${sub ? `<span class="mv-rsub">${esc(sub)}</span>` : ''}
        ${more ? `<button class="mv-seeall" data-more="${esc(k)}">See all${ICON.right}</button>` : ''}</div>
        <div class="mv-car"><button class="mv-arr l" aria-label="Scroll left" tabindex="-1">${ICON.left}</button><div class="mv-strip">${skeleton(8)}</div><button class="mv-arr r" aria-label="Scroll right" tabindex="-1">${ICON.right}</button></div></section>`;
    }
    function wireCarousel(sec) {
      const strip = sec.querySelector('.mv-strip'), l = sec.querySelector('.mv-arr.l'), r = sec.querySelector('.mv-arr.r');
      const upd = () => { l.classList.toggle('off', strip.scrollLeft < 8); r.classList.toggle('off', strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 8); };
      l.onclick = () => strip.scrollBy({ left: -strip.clientWidth * 0.85, behavior: 'smooth' });
      r.onclick = () => strip.scrollBy({ left: strip.clientWidth * 0.85, behavior: 'smooth' });
      strip.addEventListener('scroll', upd, { passive: true });
      new ResizeObserver(upd).observe(strip);
      return upd;
    }
    function fillRow(sec, path, { filter, empty = 'Nothing here right now.', hideEmpty, onData } = {}) {
      const el = sec.querySelector('.mv-strip'), upd = wireCarousel(sec);
      api(path).then(b => {
        if (!el.isConnected) return;
        const items = filter ? b.data.filter(filter) : b.data;
        if (!items.length && hideEmpty) { sec.remove(); return; }
        el.innerHTML = items.length ? items.map(m => card(m)).join('') : `<p class="mv-dim">${esc(empty)}</p>`;
        onData?.(b); upd();
      }).catch(e => {
        if (e.name === 'AbortError' || !el.isConnected) return;
        if (notSetUp(e)) { main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>Movies</h1></header>${errorBox(e)}</div>`; return; }
        el.classList.add('mv-strip-err');
        el.innerHTML = errorBox(e, true);
        el.querySelector('[data-retry]')?.addEventListener('click', () => { el.classList.remove('mv-strip-err'); el.innerHTML = skeleton(8); fillRow(sec, path, { filter, empty, hideEmpty, onData }); });
      });
    }
    // Rows below the fold load when they're about to scroll into view.
    function lazyRows(rows) {
      const io = new IntersectionObserver(es => es.forEach(e => {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        const r = rows.find(x => x.k === e.target.dataset.row);
        if (r) fillRow(e.target, r.path, r);
      }), { root: main, rootMargin: '0px 0px 500px 0px' });
      main.querySelectorAll('.mv-row[data-row]').forEach(s => { if (rows.some(r => r.k === s.dataset.row)) io.observe(s); });
      ctl.signal.addEventListener('abort', () => io.disconnect());
    }

    /* ----- Home ----- */
    const HOME_ROWS = [
      { k: 'free', t: 'Free to watch now', sub: 'Classic films that play right here', path: '/free', go: { name: 'free' } },
      { k: 'trending', t: 'Trending this week', path: '/trending', go: { name: 'list', path: '/trending', title: 'Trending this week' } },
      { k: 'freeads', t: 'Free on streaming services', sub: 'Free with ads where you are', path: '/discover?availability=free', go: { name: 'browse', avail: 'free' }, hideEmpty: true },
      { k: 'popular', t: 'Popular', path: '/popular', go: { name: 'list', path: '/popular', title: 'Popular' } },
      { k: 'latest', t: 'New releases', path: '/latest', go: { name: 'list', path: '/latest', title: 'New releases' } },
      ...[['action', 'Action'], ['comedy', 'Comedy'], ['science-fiction', 'Science fiction'], ['animation', 'Animation'], ['horror', 'Horror'], ['documentary', 'Documentaries']]
        .map(([g, t]) => ({ k: 'g-' + g, t, path: `/discover?genre=${g}`, go: { name: 'browse', genre: g } })),
    ];
    function home(v, signal) {
      const cont = prog.list();
      main.innerHTML = `<section class="mv-bill mv-loading"><div class="mv-bill-in"><span class="mv-skl" style="width:40%;height:34px"></span><span class="mv-skl" style="width:25%"></span><span class="mv-skl" style="width:60%"></span><span class="mv-skl" style="width:55%"></span></div></section>
        <div class="mv-rows">
          ${cont.length ? `<section class="mv-row" data-row="continue"><div class="mv-rh"><h2>Continue watching</h2></div><div class="mv-car"><button class="mv-arr l" aria-label="Scroll left" tabindex="-1">${ICON.left}</button><div class="mv-strip">${cont.map(m => card(m)).join('')}</div><button class="mv-arr r" aria-label="Scroll right" tabindex="-1">${ICON.right}</button></div></section>` : ''}
          ${HOME_ROWS.map(r => row(r.k, r.t, { sub: r.sub, more: !!r.go })).join('')}
        </div>${credit()}`;
      const c = main.querySelector('[data-row="continue"]'); if (c) wireCarousel(c)();
      lazyRows(HOME_ROWS);
      billboard(main.querySelector('.mv-bill'), signal);
    }
    // The big rotating feature at the top: a free film you can play now, then what's trending.
    function billboard(el, signal) {
      Promise.allSettled([api('/free'), api('/trending')]).then(([f, t]) => {
        if (!el.isConnected) return;
        const freeOnes = f.status === 'fulfilled' ? f.value.data.filter(m => safeImg(m.backdrop)).slice(0, 2) : [];
        const trend = t.status === 'fulfilled' ? t.value.data.filter(m => safeImg(m.backdrop) && m.description).slice(0, 4) : [];
        const slides = [...freeOnes.slice(0, 1), ...trend.slice(0, 2), ...freeOnes.slice(1), ...trend.slice(2)];
        if (!slides.length) { el.remove(); return; }
        let i = 0, timer = null;
        el.classList.remove('mv-loading');
        el.innerHTML = `${slides.map((m, k) => `<div class="mv-slide${k ? '' : ' on'}" aria-hidden="${k ? 'true' : 'false'}"><img class="mv-slide-bg" src="${safeImg(m.backdrop)}" alt="" ${k ? 'loading="lazy"' : ''} decoding="async"></div>`).join('')}
          <div class="mv-bill-shade"></div><div class="mv-bill-in"></div>
          ${slides.length > 1 ? `<div class="mv-dots" role="tablist" aria-label="Featured">${slides.map((m, k) => `<button role="tab" aria-label="${esc(m.title)}" data-dot="${k}"></button>`).join('')}</div>` : ''}`;
        const inner = el.querySelector('.mv-bill-in');
        const paint = () => {
          const m = slides[i], playable = m.free?.playable, rank = trend.indexOf(m);
          el.querySelectorAll('.mv-slide').forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', k !== i); });
          el.querySelectorAll('[data-dot]').forEach((d, k) => d.setAttribute('aria-selected', k === i));
          inner.innerHTML = `<div class="mv-bill-txt">
            <p class="mv-eyebrow">${playable ? `<span class="mv-pill free">${ICON.play}Free · Watch now</span>` : rank >= 0 ? `<span class="mv-pill">#${rank + 1} Trending this week</span>` : ''}</p>
            <h2>${esc(m.title)}</h2>
            <p class="mv-bill-meta">${[year(m), stars(m.rating), (m.genres || []).slice(0, 3).map(esc).join(' · ')].filter(Boolean).join('<i>·</i>')}</p>
            <p class="mv-bill-desc">${esc(m.description || '')}</p>
            <div class="mv-acts">${playable ? `<button class="mv-btn xl" data-playnow="${esc(m.id)}">${ICON.play}Watch now</button>` : ''}
              <button class="mv-btn xl ${playable ? 'ghost' : ''}" data-movie="${esc(m.id)}">${ICON.info}More info</button></div></div>`;
          inner.querySelector('[data-playnow]')?.addEventListener('click', () => openPlayer({ kind: 'film', m, playId: m.free.identifier }));
        };
        const go = k => { i = (k + slides.length) % slides.length; paint(); };
        const start = () => { clearInterval(timer); if (slides.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); if (!document.hidden && playerEl.hidden) go(i + 1); }, 9000); };
        el.querySelectorAll('[data-dot]').forEach(d => d.addEventListener('click', () => { go(+d.dataset.dot); start(); }));
        el.addEventListener('pointerenter', () => clearInterval(timer));
        el.addEventListener('pointerleave', start);
        signal.addEventListener('abort', () => clearInterval(timer));
        paint(); start();
      });
    }

    /* ----- A full list ("See all") ----- */
    function list(v) {
      main.innerHTML = `<div class="mv-pad"><button class="mv-back" data-back>${ICON.back}Back</button><header class="mv-head"><h1>${esc(v.title)}</h1></header><div class="mv-grid"></div><div class="mv-more"></div>${credit()}</div>`;
      paged(main.querySelector('.mv-grid'), main.querySelector('.mv-more'), p => `${v.path}${v.path.includes('?') ? '&' : '?'}page=${p}`);
    }

    /* ----- Free library ----- */
    function free(v) {
      const genre = v.genre || '';
      main.innerHTML = `<div class="mv-pad">
        <header class="mv-head mv-freehead"><div><p class="mv-eyebrow"><span class="mv-pill free">${ICON.play}Free · No account needed</span></p><h1>Free movies</h1>
          <p>Public-domain and openly licensed films from the Internet Archive. They play right here in Nimbus Movies.</p></div></header>
        <div class="mv-chips" role="listbox" aria-label="Genres"><button role="option" data-fgenre="" class="${genre ? '' : 'on'}" aria-selected="${!genre}">All</button></div>
        <div class="mv-grid"></div><div class="mv-more"></div>${credit()}</div>`;
      const chips = main.querySelector('.mv-chips'), grid = main.querySelector('.mv-grid'), more = main.querySelector('.mv-more');
      api('/genres').then(b => {
        if (!chips.isConnected) return;
        const keep = ['comedy', 'drama', 'horror', 'science-fiction', 'mystery', 'thriller', 'crime', 'romance', 'western', 'war', 'adventure', 'action', 'animation', 'family', 'documentary', 'fantasy', 'music', 'history'];
        chips.insertAdjacentHTML('beforeend', b.data.filter(g => keep.includes(g.slug)).map(g => `<button role="option" data-fgenre="${esc(g.slug)}" aria-selected="${g.slug === genre}" class="${g.slug === genre ? 'on' : ''}">${esc(g.name)}</button>`).join(''));
      }).catch(() => {});
      chips.addEventListener('click', e => { const b = e.target.closest('[data-fgenre]'); if (b) show({ name: 'free', genre: b.dataset.fgenre }, true); });
      // Pages are filtered here by genre, so keep fetching until there's a screenful (or the library ends).
      let page = 0, total = 1, shown = 0, busy = false;
      const seen = new Set();
      const next = async () => {
        if (busy) return; busy = true;
        more.innerHTML = page ? '<span class="mv-dim">Loading…</span>' : '';
        if (!page) grid.innerHTML = skeleton(12);
        let added = 0, tries = 0;
        try {
          while (added < 18 && page < total && tries < 6) {
            page++; tries++;
            const b = await api(`/free?page=${page}`);
            if (!grid.isConnected) return;
            total = b.meta.total_pages || 1;
            const items = b.data.filter(m => !seen.has(m.id) && (!genre || (m.genres || []).some(g => slug(g) === genre)));
            items.forEach(m => seen.add(m.id));
            if (!shown && items.length) grid.innerHTML = '';
            grid.insertAdjacentHTML('beforeend', items.map(m => card(m)).join(''));
            shown += items.length; added += items.length;
          }
          if (!shown) grid.innerHTML = `<p class="mv-dim mv-wide">${page < total ? 'No free films in this genre yet. Load more to keep looking.' : 'No free films in this genre.'}</p>`;
          more.innerHTML = page < total ? '<button class="mv-btn ghost">Load more</button>' : '';
          more.querySelector('button')?.addEventListener('click', next);
        } catch (e) {
          if (e.name === 'AbortError' || !grid.isConnected) return;
          page = Math.max(0, page - 1);
          (shown ? more : grid).innerHTML = errorBox(e, true);
          (shown ? more : grid).querySelector('[data-retry]')?.addEventListener('click', () => { if (!shown) grid.innerHTML = ''; more.innerHTML = ''; next(); });
        } finally { busy = false; }
      };
      next();
    }

    /* ----- Browse: genre, availability, sort ----- */
    function browse(v) {
      const genre = v.genre || '', avail = v.avail || '', sort = v.sort || 'popular';
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>Browse</h1><p>Every movie in the catalog, by genre and by where you can watch it.</p></header>
        <div class="mv-filters">
          <div class="mv-seg" role="radiogroup" aria-label="Availability">${[['', 'All movies'], ['free', 'Free to stream'], ['subscription', 'On subscription']].map(([k, t]) => `<button role="radio" data-avail="${k}" aria-checked="${k === avail}" class="${k === avail ? 'on' : ''}">${t}</button>`).join('')}</div>
          <label class="mv-sortl">Sort <select class="mv-sel"><option value="popular">Most popular</option><option value="rating">Highest rated</option><option value="newest">Newest</option></select></label>
        </div>
        <div class="mv-chips" role="listbox" aria-label="Genres"><button role="option" data-genre="" class="${genre ? '' : 'on'}" aria-selected="${!genre}">All genres</button><span class="mv-dim">Loading genres…</span></div>
        ${avail ? `<p class="mv-note">${avail === 'free' ? 'Films offered free (often with ads) by official services in your country, from JustWatch. Watch opens the service.' : 'Films included with a subscription service in your country, from JustWatch.'} For films that play right here, see <button class="mv-link" data-go="free">Free movies</button>.</p>` : ''}
        <div class="mv-grid"></div><div class="mv-more"></div>${credit()}</div>`;
      const chips = main.querySelector('.mv-chips'), sel = main.querySelector('.mv-sel'), grid = main.querySelector('.mv-grid');
      sel.value = sort;
      api('/genres').then(b => {
        chips.querySelector('.mv-dim')?.remove();
        chips.insertAdjacentHTML('beforeend', b.data.map(g => `<button role="option" data-genre="${esc(g.slug)}" aria-selected="${g.slug === genre}" class="${g.slug === genre ? 'on' : ''}">${esc(g.name)}</button>`).join(''));
      }).catch(e => { if (e.name !== 'AbortError') { chips.querySelector('.mv-dim').textContent = 'Couldn’t load genres.'; } });
      const go = o => show({ name: 'browse', genre, avail, sort: sel.value, ...o }, true);
      chips.addEventListener('click', e => { const b = e.target.closest('[data-genre]'); if (b) go({ genre: b.dataset.genre }); });
      main.querySelector('.mv-seg').addEventListener('click', e => { const b = e.target.closest('[data-avail]'); if (b) go({ avail: b.dataset.avail }); });
      sel.addEventListener('change', () => go({ sort: sel.value }));
      const qs = [genre && `genre=${encodeURIComponent(genre)}`, avail && `availability=${avail}`, `sort=${sort}`].filter(Boolean).join('&');
      paged(grid, main.querySelector('.mv-more'), p => (genre || avail) ? `/discover?${qs}&page=${p}` : `/popular?page=${p}`);
    }
    // A grid with "Load more" that keeps going until the last page.
    function paged(grid, more, pathFor, empty = 'No movies found.') {
      let page = 0;
      const next = () => {
        page++;
        if (page === 1) grid.innerHTML = skeleton(12);
        more.innerHTML = page > 1 ? '<span class="mv-dim">Loading…</span>' : '';
        api(pathFor(page)).then(b => {
          if (!grid.isConnected) return;
          if (page === 1) grid.innerHTML = '';
          grid.insertAdjacentHTML('beforeend', b.data.map(m => card(m)).join(''));
          if (page === 1 && !b.data.length) grid.innerHTML = `<p class="mv-dim mv-wide">${esc(empty)}</p>`;
          more.innerHTML = b.meta && b.meta.page < b.meta.total_pages ? '<button class="mv-btn ghost">Load more</button>' : '';
          more.querySelector('button')?.addEventListener('click', next);
        }).catch(e => {
          if (e.name === 'AbortError' || !grid.isConnected) return;
          page--;
          (page === 0 ? grid : more).innerHTML = errorBox(e, true);
          (page === 0 ? grid : more).querySelector('[data-retry]')?.addEventListener('click', () => { if (page === 0) grid.innerHTML = ''; more.innerHTML = ''; next(); });
        });
      };
      next();
    }

    /* ----- Search (the box is in the top bar) ----- */
    function search(v) {
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>Search</h1><p class="mv-sq"></p></header><div class="mv-grid"></div><div class="mv-more"></div>${credit()}</div>`;
      const q = (v.q || '').trim(), grid = main.querySelector('.mv-grid');
      if (document.activeElement !== qIn) qIn.value = q;
      main.querySelector('.mv-sq').textContent = q ? `Results for “${q}”` : '';
      if (q.length < 2) { grid.innerHTML = `<p class="mv-dim mv-wide">${q ? 'Keep typing…' : 'Type at least two letters of a title.'}</p>`; return; }
      paged(grid, main.querySelector('.mv-more'), p => `/search?q=${encodeURIComponent(q.toLowerCase())}&page=${p}`, `No movies match “${q}”.`);
    }
    let qt = null;
    qIn.addEventListener('input', () => {
      clearTimeout(qt);
      qt = setTimeout(() => {
        const q = qIn.value.replace(/\s+/g, ' ').trim();
        if (!q) { if (view?.name === 'search') back(); return; }
        if (view?.name === 'search') { view.q = q; show(view, true); } else show({ name: 'search', q });
      }, 350);
    });
    root.querySelector('.mv-q').addEventListener('submit', e => { e.preventDefault(); clearTimeout(qt); const q = qIn.value.trim(); if (q) view?.name === 'search' ? show({ name: 'search', q }, true) : show({ name: 'search', q }); });

    /* ----- My list ----- */
    function watchlist() {
      const list = wl.all(), cont = prog.list();
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>My list</h1><p>${list.length ? `${list.length} movie${list.length === 1 ? '' : 's'} saved in this browser.` : 'Movies you save show up here.'}</p></header>
        ${list.length ? `<div class="mv-grid">${list.map(m => card(m)).join('')}</div>` : `<div class="mv-empty">${ICON.list}<p>Open a movie and choose <b>My list</b>.</p><button class="mv-btn" data-go="home">Find something to watch</button></div>`}
        ${cont.length ? `<section class="mv-sec"><h2>Continue watching</h2><div class="mv-grid">${cont.map(m => card(m)).join('')}</div></section>` : ''}
      </div>`;
    }

    /* ----- About and credits ----- */
    function about() {
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>About Nimbus Movies</h1><p>Discover movies, see where each one can be watched, and watch free films right here.</p></header>
        <div class="mv-about">
          <div class="mv-credit-box"><h3>Free films</h3><p>Films marked <span class="mv-pill free sm">${ICON.play}Free</span> are public domain or Creative Commons licensed, from the <a href="https://archive.org/details/feature_films" target="_blank" rel="noopener">Internet Archive’s Feature Films</a> collection. They stream from archive.org into the Nimbus Movies player. Each film’s licence is checked before it plays.</p></div>
          <div class="mv-credit-box"><h3>Everything else</h3><p>Every other film shows where it’s really offered in your country, from <a href="https://www.justwatch.com/" target="_blank" rel="noopener">JustWatch</a>: free with ads, subscription, rent or buy, or unavailable. <b>Watch</b> opens that service’s official site. Nimbus Movies never hosts films and never links to unofficial copies.</p></div>
          <div class="mv-credit-box"><h3>Trailers</h3><p>Official trailers play through YouTube’s own embedded player.</p></div>
          <div class="mv-credit-box"><a href="https://www.themoviedb.org/" target="_blank" rel="noopener"><img src="${TMDB_LOGO}" alt="TMDB" height="14"></a><p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p></div>
          <p class="mv-dim">Your list and where you stopped watching stay in this browser.</p>
          <p><a href="/movies-api/" target="_blank" rel="noopener">API documentation</a> · <a href="/movies-api/status" target="_blank" rel="noopener">API status</a></p>
        </div></div>`;
    }

    /* ----- Movie details ----- */
    function movie(v, signal) {
      main.innerHTML = `<div class="mv-detail"><div class="mv-dhero mv-loading"><div class="mv-dhero-in"><div class="mv-hp mv-sk"><span class="mv-poster"></span></div><div class="mv-hi"><span class="mv-skl" style="width:60%;height:30px"></span><span class="mv-skl" style="width:35%"></span><span class="mv-skl" style="width:90%"></span><span class="mv-skl" style="width:80%"></span></div></div></div></div>`;
      api('/' + v.id, { signal }).then(b => { if (view === v) renderMovie(b.data); }).catch(e => {
        if (e.name === 'AbortError' || view !== v) return;
        main.querySelector('.mv-dhero').outerHTML = `<div class="mv-pad"><button class="mv-back" data-back>${ICON.back}Back</button>${errorBox(e, true)}</div>`;
        main.querySelector('[data-retry]')?.addEventListener('click', () => show(v, true));
      });
    }
    function renderMovie(m) {
      const bd = safeImg(m.backdrop), poster = safeImg(m.poster);
      const av = m.availability || { status: m.sources?.length ? 'subscription' : 'unavailable' };
      const playId = av.playable && IDENT.test(av.play_id || '') ? av.play_id : null;
      if (playId) freeIds.set(m.id, playId);
      const arch = (m.sources || []).find(s => s.playable);
      const facts = [m.content_rating ? `<span class="mv-cert" title="Rating in ${esc(m.content_rating_region || '')}">${esc(m.content_rating)}</span>` : '', hm(m.runtime), m.language ? esc(m.language.toUpperCase()) : ''].filter(Boolean);
      const regions = m.streaming?.regions_with_providers || [], reg = m.streaming?.region;
      const trailer = (m.trailers || []).find(t => YT_KEY.test(t.key || ''));
      const p = prog.get(m.id);
      // The main Watch button: play here when it's free, otherwise open the best official service.
      const best = (m.sources || []).find(s => !s.playable && safeUrl(s.url));
      const [cls, label] = AVAIL[av.status] || AVAIL.unavailable;
      let primary;
      if (playId) primary = `<button class="mv-btn xl" data-play>${ICON.play}${p ? `Resume <small>${clock(p.t)}</small>` : 'Watch now'}</button>${p ? '<button class="mv-btn xl ghost" data-restart>Start over</button>' : ''}`;
      else if (best) primary = `<a class="mv-btn xl" href="${esc(safeUrl(best.url))}" target="_blank" rel="noopener noreferrer" title="Opens ${esc(best.provider)}">${ICON.play}Watch on ${esc(best.provider)}${ICON.ext}</a>`;
      else primary = `<button class="mv-btn xl ghost" data-jump>${ICON.tv}Where to watch</button>`;
      const availText = playId ? 'Free · Plays in Nimbus' : av.status === 'unavailable' ? `Unavailable in ${esc(regionName(reg || 'US'))}` : best ? `${label} on ${esc(best.provider)}` : label;
      main.innerHTML = `<div class="mv-detail">
        <div class="mv-dhero">
          ${bd ? `<img class="mv-dbg" src="${bd}" alt="" decoding="async">` : ''}<div class="mv-dshade"></div>
          <div class="mv-dhero-in">
            <div class="mv-hp"><span class="mv-poster">${poster ? `<img src="${poster}" alt="Poster for ${esc(m.title)}" decoding="async">` : `<span class="mv-noimg">${esc(m.title)}</span>`}</span></div>
            <div class="mv-hi">
              <button class="mv-back" data-back>${ICON.back}Back</button>
              <h1>${esc(m.title)}</h1>
              ${m.original_title && m.original_title !== m.title ? `<p class="mv-dim">${esc(m.original_title)}</p>` : ''}
              <p class="mv-facts">${[m.release_date ? `<span title="Release date">${esc(fmtDate(m.release_date))}</span>` : year(m), ...facts, stars(m.rating)].filter(Boolean).join('<i>·</i>')}</p>
              <p class="mv-avail"><span class="mv-pill ${cls}">${playId ? ICON.play : ''}${availText}</span>${(m.genres || []).map(g => `<span class="mv-tag">${esc(g)}</span>`).join('')}</p>
              ${m.tagline ? `<p class="mv-tagline">${esc(m.tagline)}</p>` : ''}
              <p class="mv-desc">${esc(m.description || 'No description yet.')}</p>
              ${m.director ? `<p class="mv-dir"><span>Directed by</span> ${esc((m.directors || []).map(d => d.name).join(', ') || m.director)}</p>` : ''}
              <div class="mv-acts">${primary}
                ${trailer ? `<button class="mv-btn xl ghost" data-trailer>${ICON.film}Trailer</button>` : ''}
                <button class="mv-btn xl ghost mv-wlb" data-wl="${esc(m.id)}"></button>
              </div>
              ${playId && arch ? `<p class="mv-lic">${esc(arch.license_name || 'Openly licensed')} · streams from the <a href="${esc(archiveUrl(arch.url) || 'https://archive.org/')}" target="_blank" rel="noopener">Internet Archive</a></p>` : ''}
            </div>
          </div>
        </div>
        <div class="mv-dbody">
          <section class="mv-sec mv-where" id="mv-where-${esc(m.id)}">
            <div class="mv-wh"><h2>Where to watch</h2>
              ${regions.length > 1 || (regions.length && !regions.includes(reg)) ? `<label class="mv-reg">Country <select class="mv-sel" data-region>${[...new Set([reg, ...regions])].map(r => `<option value="${esc(r)}"${r === reg ? ' selected' : ''}>${esc(regionName(r))}</option>`).join('')}</select></label>` : ''}
            </div>
            <div class="mv-wbody"></div>
            <p class="mv-note">Availability from JustWatch. Watch opens the service’s official site in a new tab.</p>
          </section>
          ${m.recommendations?.length ? row('recs', 'More like this') : ''}
          ${m.cast?.length ? `<section class="mv-sec"><h2>Cast</h2><div class="mv-cast">${m.cast.slice(0, 16).map(c => { const ph = safeImg(c.photo);
            return `<div class="mv-person"><span class="mv-ph">${ph ? `<img src="${ph}" alt="" loading="lazy" decoding="async">` : `<span>${esc(c.name.split(' ').map(w => w[0]).slice(0, 2).join(''))}</span>`}</span><b>${esc(c.name)}</b><small>${esc(c.character || '')}</small></div>`; }).join('')}</div></section>` : ''}
          ${credit()}
        </div>
      </div>`;
      const wlBtn = main.querySelector('[data-wl]');
      paintWl(wlBtn);
      wlBtn.addEventListener('click', () => wl.toggle(m));
      const where = main.querySelector('.mv-where');
      main.querySelector('[data-jump]')?.addEventListener('click', () => where.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      main.querySelector('[data-play]')?.addEventListener('click', () => openPlayer({ kind: 'film', m, playId, resume: p?.play_id === playId ? p.t : 0 }));
      main.querySelector('[data-restart]')?.addEventListener('click', () => openPlayer({ kind: 'film', m, playId, resume: 0 }));
      main.querySelector('[data-trailer]')?.addEventListener('click', () => openPlayer({ kind: 'trailer', m, key: trailer.key }));
      renderWhere(where.querySelector('.mv-wbody'), m.sources || [], reg, regions, m);
      main.querySelector('[data-region]')?.addEventListener('change', e => {
        const body = where.querySelector('.mv-wbody'), r = e.target.value;
        body.innerHTML = '<p class="mv-dim">Loading…</p>';
        api(`/${m.id}/sources?region=${encodeURIComponent(r)}`).then(b => { if (body.isConnected) renderWhere(body, b.data.sources, r, regions, m); })
          .catch(err => { if (body.isConnected) body.innerHTML = errorBox(err); });
      });
      const recs = main.querySelector('[data-row="recs"]');
      if (recs) { recs.querySelector('.mv-strip').innerHTML = m.recommendations.map(x => card(x)).join(''); wireCarousel(recs)(); }
      win?.title?.(`${m.title} · Nimbus Movies`);
    }

    // Where to watch: filter by how it's offered, one row per service.
    const GROUPS = { all: () => true, stream: s => s.offers.some(o => ['free', 'free_with_ads', 'subscription'].includes(o)), rent: s => s.offers.includes('rent'), buy: s => s.offers.includes('buy') };
    function renderWhere(body, sources, region, regions, m) {
      if (!sources.length) {
        const others = (regions || []).filter(r => r !== region).length;
        body.innerHTML = `<div class="mv-none"><span class="mv-pill none">Unavailable</span><b>Not available to stream, rent or buy in ${esc(regionName(region))} right now.</b>${others ? `<p>It’s offered in ${others} other countr${others === 1 ? 'y' : 'ies'}; choose one above to see where.</p>` : '<p>No service we know of offers it yet.</p>'}</div>`;
        return;
      }
      const counts = Object.fromEntries(Object.entries(GROUPS).map(([k, f]) => [k, sources.filter(f).length]));
      let group = 'all', expanded = false;
      const draw = () => {
        const list = sources.filter(GROUPS[group]), shown = expanded ? list : list.slice(0, 8);
        body.innerHTML = `<div class="mv-tabs" role="tablist">${[['all', 'All'], ['stream', 'Stream'], ['rent', 'Rent'], ['buy', 'Buy']].filter(([k]) => k === 'all' || counts[k])
          .map(([k, t]) => `<button role="tab" aria-selected="${k === group}" class="${k === group ? 'on' : ''}" data-g="${k}">${t} <span>${counts[k]}</span></button>`).join('')}</div>
          <div class="mv-src">${shown.map(sourceRow).join('')}</div>
          ${list.length > shown.length ? `<button class="mv-btn ghost sm mv-showall" data-all>Show all ${list.length} services</button>` : ''}`;
        body.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => { group = b.dataset.g; expanded = false; draw(); }));
        body.querySelector('[data-all]')?.addEventListener('click', () => { expanded = true; draw(); });
        body.querySelectorAll('[data-srcplay]').forEach(b => b.addEventListener('click', () => openPlayer({ kind: 'film', m, playId: b.dataset.srcplay, resume: prog.get(m.id)?.play_id === b.dataset.srcplay ? prog.get(m.id).t : 0 })));
      };
      draw();
    }
    function sourceRow(s) {
      const logo = safeImg(s.logo), url = s.playable ? archiveUrl(s.url) : safeUrl(s.url);
      const hint = s.url_type === 'title' ? 'Opens the film’s page' : s.url_type === 'search' ? `Opens ${s.provider} search` : `Opens ${s.provider}`;
      const action = s.playable && IDENT.test(s.play_id || '')
        ? `<button class="mv-btn sm mv-watch" data-srcplay="${esc(s.play_id)}">${ICON.play}Play here</button>`
        : url ? `<a class="mv-btn sm ghost mv-watch" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(hint)}">Watch${ICON.ext}</a>`
        : `<span class="mv-noact" title="We don’t have an official web address for this service">In the ${esc(s.provider)} app</span>`;
      return `<div class="mv-s">
        <span class="mv-sl${s.playable ? ' ia' : ''}">${logo ? `<img src="${logo}" alt="" loading="lazy">` : s.playable ? ICON.film : esc((s.provider || '?')[0])}</span>
        <span class="mv-sn"><b>${esc(s.provider)}</b><span class="mv-offers">${(s.offers || []).map(o => `<em data-o="${esc(o)}">${esc(TYPE[o] || o)}</em>`).join('')}${s.license ? `<em>${esc(s.license_name || 'Public domain / CC')}</em>` : ''}${s.playable && url ? `<a href="${esc(url)}" target="_blank" rel="noopener" class="mv-srcl">archive.org</a>` : ''}</span></span>
        ${action}
      </div>`;
    }
    function paintWl(b) {
      if (!b) return;
      const on = wl.has(b.dataset.wl);
      b.classList.toggle('on', on);
      b.innerHTML = on ? `${ICON.check}My list` : `${ICON.plus}My list`;
      b.setAttribute('aria-pressed', on);
      b.title = on ? 'Remove from My list' : 'Add to My list';
    }

    /* ---------------- the player ---------------- */
    // Films: the Internet Archive's own MP4 files, after the API has re-checked the licence.
    // Trailers: YouTube's privacy-enhanced embedded player.
    function openPlayer(o) {
      player?.close(true);
      const m = o.m;
      playerEl.hidden = false;
      root.classList.add('mv-playing');
      playerEl.innerHTML = `<div class="mv-pl${o.kind === 'trailer' ? ' mv-pl-trailer' : ''}" tabindex="-1">
        <div class="mv-pl-top">
          <button class="mv-pl-x" data-plclose aria-label="Close player">${ICON.back}<span>Back</span></button>
          <div class="mv-pl-t"><b>${esc(m.title)}</b><small>${o.kind === 'trailer' ? 'Trailer · YouTube' : 'Loading…'}</small></div>
          <div class="mv-pl-ctl"></div>
        </div>
        <div class="mv-pl-stage"><div class="mv-spin" role="status" aria-label="Loading"></div></div>
        <div class="mv-pl-msg" hidden></div>
      </div>`;
      const pl = playerEl.firstElementChild, stage = pl.querySelector('.mv-pl-stage'), ctlEl = pl.querySelector('.mv-pl-ctl'), sub = pl.querySelector('.mv-pl-t small');
      const ac = new AbortController();
      let video = null, saveT = 0, idle = null, closed = false;
      const save = () => { if (video && o.kind === 'film' && video.duration && isFinite(video.duration)) prog.set(m, o.playId, video.currentTime, video.duration); };
      const close = quiet => {
        if (closed) return; closed = true;
        save(); ac.abort(); clearTimeout(idle);
        if (document.fullscreenElement && pl.contains(document.fullscreenElement)) document.exitFullscreen().catch(() => {});
        if (video) { video.pause(); video.removeAttribute('src'); video.querySelectorAll('track').forEach(t => { if (t.src.startsWith('blob:')) URL.revokeObjectURL(t.src); }); video.load(); }
        playerEl.innerHTML = ''; playerEl.hidden = true; root.classList.remove('mv-playing');
        player = null;
        // Refresh the page behind the player so Resume / Continue watching show where you stopped.
        if (!quiet && ((view?.name === 'movie' && view.id === m.id) || view?.name === 'home')) { const s = main.scrollTop; show(view, true); requestAnimationFrame(() => { main.scrollTop = s; }); }
      };
      player = { close };
      pl.querySelector('[data-plclose]').addEventListener('click', () => close());
      pl.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.fullscreenElement) { e.stopPropagation(); close(); } });
      // Controls fade out while a film plays and the pointer is still.
      const wake = () => { pl.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => { if (video && !video.paused) pl.classList.add('idle'); }, 2800); };
      pl.addEventListener('pointermove', wake, { signal: ac.signal });
      requestAnimationFrame(() => pl.focus());

      if (o.kind === 'trailer') {
        if (!YT_KEY.test(o.key)) return close();
        stage.innerHTML = `<iframe class="mv-yt" src="https://www.youtube-nocookie.com/embed/${o.key}?autoplay=1&rel=0&modestbranding=1&playsinline=1" title="${esc(m.title)} trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
        return;
      }

      api(`/play/${encodeURIComponent(o.playId)}`, { signal: ac.signal }).then(b => {
        if (closed) return;
        const d = b.data, sources = (d.sources || []).filter(s => archiveUrl(s.url));
        if (!sources.length) throw new ApiError('No playable copy of this film is available right now.', 'not_playable', 404);
        sub.innerHTML = `${esc(d.license_name || 'Openly licensed')} · <a href="${esc(archiveUrl(d.details_url) || 'https://archive.org/')}" target="_blank" rel="noopener">Internet Archive</a>${d.duration ? ` · ${esc(hm(Math.round(d.duration / 60)))}` : ''}`;
        const backdrop = safeImg(m.backdrop);
        stage.innerHTML = `<video class="mv-video" controls autoplay playsinline preload="metadata" ${backdrop ? `poster="${backdrop}"` : ''}></video>`;
        video = stage.querySelector('video');
        let si = 0;
        ctlEl.innerHTML = `${sources.length > 1 ? `<label class="mv-pl-q" title="Quality"><select aria-label="Quality">${sources.map((s, k) => `<option value="${k}">${esc(s.label)}</option>`).join('')}</select></label>` : ''}
          ${(d.subtitles || []).length ? `<button class="mv-pl-cc" aria-pressed="false" title="Subtitles">${ICON.cc}</button>` : ''}`;
        const load = (k, at) => {
          si = k; video.src = sources[k].url;
          if (at) video.addEventListener('loadedmetadata', () => { video.currentTime = Math.min(at, (video.duration || at + 1) - 5); }, { once: true });
          video.play().catch(() => {});
        };
        ctlEl.querySelector('select')?.addEventListener('change', e => { const t = video.currentTime, paused = video.paused; load(+e.target.value, t); if (paused) video.pause(); });
        // Each quality is tried in turn; if none plays, fall back to the Archive's official embedded player.
        video.addEventListener('error', () => {
          if (closed || !video.getAttribute('src')) return;
          if (si + 1 < sources.length) { const t = video.currentTime; load(si + 1, t); const s = ctlEl.querySelector('select'); if (s) s.value = si; return; }
          const embed = archiveUrl(d.embed_url);
          if (embed) { stage.innerHTML = `<iframe class="mv-yt" src="${esc(embed)}" title="${esc(m.title)}" allow="autoplay; fullscreen" allowfullscreen></iframe>`; ctlEl.innerHTML = ''; video = null; }
          else msg('This film couldn’t be played. Try again later.');
        });
        video.addEventListener('timeupdate', () => { const n = Date.now(); if (n - saveT > 5000) { saveT = n; save(); } }, { signal: ac.signal });
        video.addEventListener('pause', () => { save(); pl.classList.remove('idle'); }, { signal: ac.signal });
        video.addEventListener('play', wake, { signal: ac.signal });
        video.addEventListener('ended', () => { prog.remove(m.id); pl.classList.remove('idle'); }, { signal: ac.signal });
        const cc = ctlEl.querySelector('.mv-pl-cc');
        cc?.addEventListener('click', () => toggleSubs(video, o.playId, d.subtitles[0], cc, ac.signal));
        const at = o.resume && o.resume > 15 ? o.resume : 0;
        load(0, at);
        if (at) msg(`Resuming at ${clock(at)}`, { act: 'Start over', fn: () => { video.currentTime = 0; video.play().catch(() => {}); } }, 6000);
      }).catch(e => {
        if (e.name === 'AbortError' || closed) return;
        stage.innerHTML = `<div class="mv-pl-err">${errorBox(e)}</div>`;
        sub.textContent = 'Couldn’t start this film';
      });
      function msg(text, action, ms) {
        const el = pl.querySelector('.mv-pl-msg');
        el.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="mv-btn sm ghost">${esc(action.act)}</button>` : ''}`;
        el.hidden = false;
        el.querySelector('button')?.addEventListener('click', () => { action.fn(); el.hidden = true; });
        if (ms) setTimeout(() => { el.hidden = true; }, ms);
      }
    }
    // Subtitles: the Archive's subtitle file, converted to WebVTT by the API (archive.org doesn't allow the browser
    // to read it directly), then attached to the video as a track.
    async function toggleSubs(video, playId, s, btn, signal) {
      const t = video.querySelector('track');
      if (t) { const on = t.track.mode !== 'showing'; t.track.mode = on ? 'showing' : 'hidden'; btn.setAttribute('aria-pressed', on); btn.classList.toggle('on', on); return; }
      if (!s) return;
      btn.disabled = true;
      try {
        const b = await api(`/play/${encodeURIComponent(playId)}/subtitles/0`, { signal });
        const vtt = String(b.data?.vtt || '');
        if (!vtt.startsWith('WEBVTT')) throw new Error();
        const tr = document.createElement('track');
        tr.kind = 'subtitles'; tr.label = b.data.label || s.label || 'Subtitles'; tr.srclang = 'en'; tr.src = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
        video.append(tr);
        tr.track.mode = 'showing';
        btn.setAttribute('aria-pressed', 'true'); btn.classList.add('on');
      } catch (e) { if (e.name !== 'AbortError') toast('Subtitles couldn’t be loaded for this film.'); }
      finally { btn.disabled = false; }
    }

    /* ----- events ----- */
    root.addEventListener('click', e => {
      const t = e.target;
      if (t.closest('.mv-player')) return;
      const nav = t.closest('.mv-top [data-view]'); if (nav) return tab(nav.dataset.view);
      const go = t.closest('[data-go]'); if (go) return tab(go.dataset.go);
      const mo = t.closest('[data-more]');
      if (mo) { const r = HOME_ROWS.find(x => x.k === mo.dataset.more); if (r) return show({ ...r.go, from: r.go.name === 'list' ? 'home' : undefined }); }
      if (t.closest('[data-back]')) return back();
      const c = t.closest('[data-movie]'); if (c) return show({ name: 'movie', id: c.dataset.movie, from: ['movie', 'list'].includes(view.name) ? view.from : view.name });
    });
    // A poster or photo that fails to load shows the title (or nothing) instead of a broken image.
    root.addEventListener('error', e => {
      const img = e.target;
      if (img.tagName !== 'IMG') return;
      const c = img.closest('[data-movie]'), poster = img.closest('.mv-poster');
      if (poster) poster.querySelector('img')?.replaceWith(Object.assign(document.createElement('span'), { className: 'mv-noimg', textContent: c?.title || img.alt.replace(/^Poster for /, '') || '' }));
      else img.remove();
    }, true);
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !player && view?.name === 'movie') { e.stopPropagation(); back(); }
      if (e.key === '/' && !player && document.activeElement !== qIn && !/input|select|textarea/i.test(document.activeElement?.tagName || '')) { e.preventDefault(); qIn.focus(); }
    });

    const startOf = a => (typeof a === 'string' && /^\d{1,9}$/.test(a) ? { name: 'movie', id: a, from: 'home' }
      : { name: ['free', 'browse', 'watchlist', 'about'].includes(a) ? a : a === 'search' ? 'browse' : 'home' });
    // Opening the app again while it's open (it's single-window) jumps to what was asked for.
    if (win) win.arg = a => { if (a) { player?.close(true); const v = startOf(a); v.name === 'movie' ? show(v) : tab(v.name); } };
    show(startOf(arg), true);
  }
  return { movies: open };
}

function injectCSS() {
  if (document.getElementById('mv-css')) return;
  const s = document.createElement('style');
  s.id = 'mv-css';
  s.textContent = `
.mv-app{--mvbg:#0b0c12;--mvs:#14161f;--mvs2:#1c1f2b;--mvl:rgba(255,255,255,.08);--mvr:#e11d48;--mvr2:#fb7185;--pad:28px;position:relative;height:100%;min-height:0;overflow:hidden;background:var(--mvbg);color:var(--tx);font:14px/1.5 var(--f);white-space:normal;text-align:left;container-type:size}
.mv-app *{box-sizing:border-box}
.mv-app svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.mv-app svg.fill{fill:currentColor;stroke:none}
.mv-app a{color:#93c5fd}
.mv-app button{font:inherit}
/* top bar */
.mv-top{position:absolute;z-index:5;inset:0 0 auto;display:flex;align-items:center;gap:18px;height:58px;padding:0 var(--pad);background:linear-gradient(rgba(11,12,18,.92),rgba(11,12,18,.75));transition:background .25s,box-shadow .25s}
.mv-onhero .mv-top{background:linear-gradient(rgba(8,9,14,.85),rgba(8,9,14,0))}
.mv-onhero .mv-top.solid,.mv-top.solid{background:rgba(11,12,18,.96);box-shadow:0 1px 0 var(--mvl),0 8px 24px rgba(0,0,0,.35);backdrop-filter:blur(10px)}
.mv-logo{display:flex;align-items:center;gap:6px;padding:0;border:0;background:none;color:#fff;cursor:pointer;font-size:17px;letter-spacing:-.01em;white-space:nowrap}
.mv-logo b{font-weight:800}.mv-logo span:last-child{font-weight:400;color:#fda4af}
.mv-mark{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,#f43f5e,#be123c);box-shadow:0 4px 14px rgba(225,29,72,.45)}
.mv-mark svg{width:16px;height:16px;color:#fff}
.mv-tabs-top{display:flex;gap:2px}
.mv-tabs-top button{position:relative;height:34px;padding:0 12px;border:0;border-radius:8px;background:none;color:#c9cede;cursor:pointer;font-size:14px;font-weight:500;transition:color .15s,background .15s}
.mv-tabs-top button:hover{color:#fff;background:rgba(255,255,255,.07)}
.mv-tabs-top button.on{color:#fff;font-weight:650}
.mv-tabs-top button.on::after{content:"";position:absolute;left:12px;right:12px;bottom:3px;height:2px;border-radius:2px;background:var(--mvr)}
.mv-count{display:inline-block;min-width:18px;margin-left:6px;padding:0 5px;border-radius:9px;background:rgba(255,255,255,.14);color:#fff;font:600 11px/18px var(--f);text-align:center;font-style:normal}
.mv-q{display:flex;align-items:center;gap:8px;margin-left:auto;width:min(300px,34cqw);height:36px;padding:0 12px;border:1px solid rgba(255,255,255,.14);border-radius:18px;background:rgba(0,0,0,.35);transition:border-color .15s,background .15s}
.mv-q:focus-within{border-color:var(--mvr2);background:rgba(0,0,0,.6)}
.mv-q span{display:flex;color:var(--mu)}
.mv-q input{flex:1;min-width:0;height:100%;border:0;background:none;color:#fff;font:inherit;outline:0}
.mv-q input::-webkit-search-cancel-button{filter:invert(1) opacity(.6)}
.mv-ico{display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:none;color:#c9cede;cursor:pointer}
.mv-ico:hover,.mv-ico.on{background:rgba(255,255,255,.1);color:#fff}
/* scrolling area */
.mv-main{position:absolute;inset:0;overflow:auto;outline:0;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.18) transparent}
.mv-pad{padding:80px var(--pad) 28px;animation:mvin .25s ease}
.mv-rows{position:relative;z-index:1;margin-top:-70px;padding:0 0 10px}
.mv-head{margin:0 0 18px}.mv-head h1{margin:0;font-size:30px;font-weight:750;letter-spacing:-.025em}.mv-head p{margin:4px 0 0;color:var(--mu);max-width:70ch}
.mv-freehead{position:relative;padding:22px 24px;border-radius:16px;background:radial-gradient(120% 140% at 0% 0%,rgba(52,211,153,.18),transparent 55%),linear-gradient(135deg,#141a22,#111320);box-shadow:inset 0 0 0 1px rgba(52,211,153,.18)}
.mv-freehead .mv-eyebrow{margin:0 0 8px}
@keyframes mvin{from{opacity:0;transform:translateY(6px)}}
/* billboard */
.mv-bill{position:relative;height:min(78cqh,600px,62cqw);min-height:380px;overflow:hidden;background:#07080c}
.mv-slide{position:absolute;inset:0;opacity:0;transition:opacity 1s ease}
.mv-slide.on{opacity:1}
.mv-slide-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 22%;transform:scale(1.04);transition:transform 9s linear}
.mv-slide.on .mv-slide-bg{transform:scale(1.0)}
.mv-bill-shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(11,12,18,.95) 0,rgba(11,12,18,.75) 30%,rgba(11,12,18,.1) 65%),linear-gradient(0deg,var(--mvbg) 0,rgba(11,12,18,.4) 22%,transparent 45%)}
.mv-bill-in{position:absolute;left:var(--pad);right:var(--pad);bottom:96px;display:flex;flex-direction:column;max-width:600px}
.mv-bill-txt{animation:mvin .5s ease}
.mv-bill h2{margin:6px 0 6px;font-size:clamp(28px,5.2cqw,54px);line-height:1.02;font-weight:800;letter-spacing:-.035em;color:#fff;text-shadow:0 2px 24px rgba(0,0,0,.5)}
.mv-bill-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px;color:#d3d7e4}
.mv-bill-meta i,.mv-facts i{font-style:normal;color:var(--dim)}
.mv-bill-desc{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin:0;max-width:54ch;color:#e2e5ee;font-size:15px;text-shadow:0 1px 12px rgba(0,0,0,.6)}
.mv-dots{position:absolute;right:var(--pad);bottom:104px;display:flex;gap:6px}
.mv-dots button{width:8px;height:8px;padding:0;border:0;border-radius:4px;background:rgba(255,255,255,.35);cursor:pointer;transition:width .3s,background .3s}
.mv-dots button[aria-selected=true]{width:24px;background:#fff}
.mv-bill.mv-loading .mv-bill-in{gap:4px}
.mv-eyebrow{margin:0}
/* pills / labels */
.mv-pill{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 10px;border-radius:12px;background:rgba(255,255,255,.12);color:#fff;font:650 12px/1 var(--f);letter-spacing:.01em;white-space:nowrap;backdrop-filter:blur(6px)}
.mv-pill svg{width:12px;height:12px}
.mv-pill.free{background:rgba(16,185,129,.22);color:#6ee7b7;box-shadow:inset 0 0 0 1px rgba(52,211,153,.35)}
.mv-pill.sub{background:rgba(59,130,246,.2);color:#93c5fd;box-shadow:inset 0 0 0 1px rgba(96,165,250,.35)}
.mv-pill.rent{background:rgba(245,158,11,.18);color:#fcd34d;box-shadow:inset 0 0 0 1px rgba(251,191,36,.35)}
.mv-pill.none{background:rgba(148,163,184,.14);color:#cbd5e1;box-shadow:inset 0 0 0 1px rgba(148,163,184,.3)}
.mv-pill.sm{height:20px;padding:0 8px;font-size:11px;vertical-align:1px}
/* rows */
.mv-row{position:relative;margin:0 0 26px}
.mv-rh{display:flex;align-items:baseline;gap:10px;padding:0 var(--pad);margin:0 0 10px}
.mv-rh h2{margin:0;font-size:19px;font-weight:700;letter-spacing:-.015em}
.mv-rsub{color:var(--mu);font-size:13px}
.mv-seeall{display:inline-flex;align-items:center;gap:2px;margin-left:auto;padding:2px 4px;border:0;background:none;color:var(--mu);font-size:13px;font-weight:600;cursor:pointer}
.mv-seeall svg{width:14px;height:14px}.mv-seeall:hover{color:#fff}
.mv-car{position:relative}
.mv-strip{display:grid;grid-auto-flow:column;grid-auto-columns:168px;gap:14px;overflow-x:auto;overflow-y:visible;padding:6px var(--pad) 14px;scroll-padding:0 var(--pad);scroll-snap-type:x proximity;scrollbar-width:none}
.mv-strip::-webkit-scrollbar{display:none}
.mv-strip>*{scroll-snap-align:start}
.mv-strip.mv-strip-err{display:block}
.mv-arr{position:absolute;z-index:2;top:6px;bottom:62px;display:grid;place-items:center;width:44px;padding:0;border:0;color:#fff;cursor:pointer;opacity:0;transition:opacity .2s}
.mv-arr svg{width:28px;height:28px;stroke-width:2.2;filter:drop-shadow(0 2px 6px rgba(0,0,0,.6))}
.mv-arr.l{left:0;background:linear-gradient(90deg,rgba(11,12,18,.92),transparent)}
.mv-arr.r{right:0;background:linear-gradient(270deg,rgba(11,12,18,.92),transparent)}
.mv-car:hover .mv-arr:not(.off){opacity:1}
.mv-arr.off{pointer-events:none}
.mv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:22px 16px}
.mv-wide{grid-column:1/-1}
/* cards */
.mv-card{display:flex;flex-direction:column;gap:2px;min-width:0;padding:0;border:0;background:none;color:inherit;text-align:left;cursor:pointer}
.mv-poster{position:relative;display:block;aspect-ratio:2/3;border-radius:10px;overflow:hidden;background:var(--mvs2);box-shadow:0 0 0 1px var(--mvl);transition:transform .22s cubic-bezier(.2,.7,.3,1),box-shadow .22s}
.mv-poster img{display:block;width:100%;height:100%;object-fit:cover}
.mv-card:hover .mv-poster,.mv-card:focus-visible .mv-poster{transform:translateY(-4px) scale(1.035);box-shadow:0 0 0 1px rgba(255,255,255,.22),0 14px 30px rgba(0,0,0,.55)}
.mv-card:focus-visible{outline:0}.mv-card:focus-visible .mv-poster{box-shadow:0 0 0 2px var(--mvr2),0 14px 30px rgba(0,0,0,.55)}
.mv-hov{position:absolute;inset:0;display:grid;place-items:center;background:linear-gradient(0deg,rgba(0,0,0,.55),rgba(0,0,0,.05) 60%);opacity:0;transition:opacity .2s}
.mv-hov svg{width:44px;height:44px;padding:12px;border-radius:50%;background:rgba(255,255,255,.92);color:#111;stroke:none;fill:currentColor;box-shadow:0 6px 20px rgba(0,0,0,.4)}
.mv-card:hover .mv-hov{opacity:1}
.mv-badge{position:absolute;left:7px;top:7px;display:inline-flex;align-items:center;gap:3px;height:21px;padding:0 7px 0 6px;border-radius:6px;background:rgba(6,95,70,.92);color:#d1fae5;font:700 11px/1 var(--f);letter-spacing:.02em;text-transform:uppercase;box-shadow:0 2px 8px rgba(0,0,0,.35)}
.mv-badge svg{width:11px;height:11px}
.mv-prog{position:absolute;left:8px;right:8px;bottom:8px;height:4px;border-radius:2px;background:rgba(255,255,255,.3);overflow:hidden}
.mv-prog i{display:block;height:100%;background:var(--mvr)}
.mv-noimg{display:grid;place-items:center;height:100%;padding:10px;color:var(--mu);font-size:13px;font-weight:600;text-align:center}
.mv-ct{margin-top:8px;overflow:hidden;font-weight:600;white-space:nowrap;text-overflow:ellipsis}
.mv-cm{color:var(--dim);font-size:12.5px}
.mv-r{color:#fbbf24}
.mv-sk .mv-poster,.mv-sk .mv-ct,.mv-sk .mv-cm,.mv-skl{background:linear-gradient(90deg,var(--mvs2) 0,#272b3a 40%,var(--mvs2) 80%);background-size:300% 100%;animation:mvsh 1.3s linear infinite;border-radius:6px}
.mv-sk .mv-ct{height:13px;width:80%}.mv-sk .mv-cm{height:11px;width:45%;margin-top:4px}
.mv-skl{display:block;height:14px;margin:0 0 12px}
@keyframes mvsh{to{background-position:-150% 0}}
/* filters */
.mv-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}
.mv-chips button{height:32px;padding:0 14px;border:1px solid var(--line2);border-radius:16px;background:none;color:var(--tx);font-size:13px;cursor:pointer;transition:background .15s,border-color .15s}
.mv-chips button:hover{background:var(--hov)}
.mv-chips button.on{background:#fff;border-color:#fff;color:#111;font-weight:600}
.mv-filters{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin:0 0 14px}
.mv-seg{display:inline-flex;padding:3px;border-radius:11px;background:var(--mvs2);box-shadow:inset 0 0 0 1px var(--mvl)}
.mv-seg button{height:32px;padding:0 14px;border:0;border-radius:8px;background:none;color:var(--mu);font-size:13px;font-weight:550;cursor:pointer}
.mv-seg button:hover{color:#fff}
.mv-seg button.on{background:var(--mvr);color:#fff}
.mv-sortl{margin-left:auto;color:var(--mu);font-size:13px}
.mv-sel{margin-left:6px;height:32px;padding:0 8px;border:1px solid var(--line2);border-radius:8px;background:var(--mvs2);color:var(--tx);font:inherit}
.mv-link{padding:0;border:0;background:none;color:#93c5fd;cursor:pointer;text-decoration:underline}
.mv-more{display:flex;justify-content:center;margin:24px 0 0}
/* buttons */
.mv-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:38px;padding:0 18px;border:0;border-radius:9px;background:var(--mvr);color:#fff;font:600 14px var(--f);cursor:pointer;text-decoration:none!important;white-space:nowrap;transition:filter .15s,background .15s,transform .1s}
.mv-btn:hover{filter:brightness(1.12)}
.mv-btn:active{transform:scale(.98)}
.mv-btn.xl{height:46px;padding:0 24px;border-radius:10px;font-size:15.5px;font-weight:700}
.mv-btn.xl svg{width:20px;height:20px}
.mv-btn.xl small{font-weight:500;opacity:.85;font-size:13px}
.mv-btn.ghost{background:rgba(255,255,255,.12);color:#fff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16);backdrop-filter:blur(8px)}
.mv-btn.ghost:hover{background:rgba(255,255,255,.2);filter:none}
.mv-btn.ghost.on{color:#86efac}
.mv-btn.sm{height:32px;padding:0 12px;font-size:13px}
.mv-btn svg{width:16px;height:16px}
.mv-btn:disabled{opacity:.5;cursor:default}
.mv-dim{color:var(--mu)}
.mv-err{grid-column:1/-1;margin:0 var(--pad);padding:18px 20px;border:1px solid rgba(244,63,94,.3);border-radius:12px;background:rgba(244,63,94,.07)}
.mv-pad .mv-err,.mv-pl-err .mv-err,.mv-strip .mv-err{margin:0}
.mv-err b{display:block}.mv-err p{margin:2px 0 10px;color:var(--mu)}
.mv-empty{display:grid;justify-items:center;gap:6px;padding:50px 20px;color:var(--mu);text-align:center}
.mv-empty svg{width:40px;height:40px;stroke-width:1.4}
.mv-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:26px var(--pad) 0;padding:14px 0 24px;border-top:1px solid var(--mvl);color:var(--dim);font-size:11.5px}
.mv-pad .mv-foot,.mv-dbody .mv-foot{margin:26px 0 0}
.mv-foot img{height:10px;width:auto}
.mv-about{display:grid;gap:12px;max-width:680px}
.mv-credit-box{padding:16px 18px;border:1px solid var(--mvl);border-radius:12px;background:var(--mvs)}
.mv-credit-box h3{margin:0 0 4px;font-size:15px}
.mv-credit-box p{margin:6px 0 0}.mv-credit-box p:first-child{margin:0}
.mv-acts{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0 0}
.mv-back{display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 12px 0 6px;margin:0 0 14px;border:0;border-radius:8px;background:rgba(0,0,0,.4);color:var(--tx);cursor:pointer;backdrop-filter:blur(6px)}
.mv-back:hover{background:rgba(0,0,0,.6)}
/* details */
.mv-detail{animation:mvin .25s ease}
.mv-dhero{position:relative;min-height:min(560px,80cqh);display:flex;align-items:flex-end;overflow:hidden}
.mv-dbg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 20%;opacity:.55;animation:mvfade .6s ease}
@keyframes mvfade{from{opacity:0}}
.mv-dshade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(11,12,18,.97) 0,rgba(11,12,18,.82) 38%,rgba(11,12,18,.35) 75%),linear-gradient(0deg,var(--mvbg) 0,transparent 40%)}
.mv-dhero-in{position:relative;display:grid;grid-template-columns:230px minmax(0,1fr);gap:32px;align-items:end;width:100%;padding:84px var(--pad) 26px}
.mv-hp .mv-poster{box-shadow:0 0 0 1px var(--mvl),0 22px 50px rgba(0,0,0,.6)}
.mv-hi h1{margin:0 0 4px;font-size:clamp(26px,4cqw,44px);line-height:1.05;font-weight:800;letter-spacing:-.03em;color:#fff}
.mv-facts{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;color:#c9cede}
.mv-cert{padding:0 6px;border:1px solid rgba(255,255,255,.3);border-radius:4px;font-size:12px;line-height:18px}
.mv-avail{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:12px 0}
.mv-tag{padding:2px 10px;border-radius:12px;background:rgba(255,255,255,.08);color:#d7dbe7;font-size:12.5px}
.mv-tagline{margin:12px 0 4px;color:var(--mu);font-style:italic}
.mv-desc{margin:8px 0;max-width:70ch;color:#e0e3ec;font-size:15px}
.mv-dir{margin:10px 0}.mv-dir span{color:var(--mu)}
.mv-lic{margin:12px 0 0;color:var(--mu);font-size:12.5px}
.mv-dbody{padding:0 0 0}
.mv-dbody>.mv-sec,.mv-dbody>.mv-foot{margin-left:var(--pad);margin-right:var(--pad)}
.mv-sec{margin:30px 0 0}.mv-sec h2{margin:0 0 12px;font-size:19px;font-weight:700;letter-spacing:-.015em}
.mv-dbody .mv-row{margin:30px 0 0}
.mv-src{display:grid;gap:8px;max-width:820px}
.mv-s{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--mvl);border-radius:12px;background:var(--mvs)}
.mv-sl{display:grid;place-items:center;flex:none;width:42px;height:42px;border-radius:9px;overflow:hidden;background:var(--mvs2);font-weight:700}
.mv-sl.ia{background:rgba(16,185,129,.18);color:#6ee7b7}
.mv-sl img{width:100%;height:100%;object-fit:cover}
.mv-sn{flex:1;min-width:0;display:flex;flex-direction:column}
.mv-srcl{font-size:11.5px;line-height:19px;margin-left:4px}
.mv-note{margin:10px 0 0;color:var(--dim);font-size:12.5px}
.mv-pad>.mv-note{margin:-6px 0 16px}
.mv-wh{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px;max-width:820px}.mv-wh h2{margin:0}
.mv-reg{margin-left:auto;color:var(--mu);font-size:13px}
.mv-where{scroll-margin-top:70px}
.mv-tabs{display:flex;gap:6px;margin:0 0 12px;flex-wrap:wrap}
.mv-tabs button{height:30px;padding:0 12px;border:1px solid var(--line2);border-radius:15px;background:none;color:var(--tx);font-size:13px;cursor:pointer}
.mv-tabs button span{color:var(--dim);margin-left:2px}
.mv-tabs button:hover{background:var(--hov)}
.mv-tabs button.on{background:var(--tx);border-color:var(--tx);color:#11131d}.mv-tabs button.on span{color:#55596b}
.mv-offers{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
.mv-offers em{padding:0 7px;border-radius:5px;background:var(--hov);color:var(--mu);font:500 11.5px/19px var(--f);font-style:normal}
.mv-offers em[data-o=free],.mv-offers em[data-o=free_with_ads]{background:rgba(52,211,153,.14);color:#6ee7b7}
.mv-offers em[data-o=subscription]{background:rgba(96,165,250,.14);color:#93c5fd}
.mv-offers em[data-o=rent],.mv-offers em[data-o=buy]{background:rgba(251,191,36,.12);color:#fcd34d}
.mv-watch{min-width:104px}
.mv-noact{color:var(--dim);font-size:12.5px;white-space:nowrap}
.mv-showall{margin-top:10px}
.mv-none{display:grid;justify-items:start;gap:6px;max-width:820px;padding:16px 18px;border:1px dashed var(--line2);border-radius:12px}.mv-none p{margin:0;color:var(--mu)}
.mv-cast{display:grid;grid-auto-flow:column;grid-auto-columns:104px;gap:14px;overflow-x:auto;padding:0 0 8px;scrollbar-width:thin}
.mv-person{display:flex;flex-direction:column;align-items:center;text-align:center;font-size:13px}
.mv-ph{display:grid;place-items:center;width:84px;height:84px;margin:0 0 6px;border-radius:50%;overflow:hidden;background:var(--mvs2);color:var(--mu);font-weight:700}
.mv-ph img{width:100%;height:100%;object-fit:cover}
.mv-person b{font-weight:550;line-height:1.3}.mv-person small{color:var(--dim);line-height:1.3}
/* player */
.mv-player{position:absolute;inset:0;z-index:20;background:#000;animation:mvfade .25s ease}
.mv-pl{position:absolute;inset:0;display:flex;flex-direction:column;outline:0;background:#000}
.mv-pl-top{position:absolute;z-index:2;inset:0 0 auto;display:flex;align-items:center;gap:14px;padding:12px 16px 26px;background:linear-gradient(rgba(0,0,0,.85),transparent);transition:opacity .3s}
.mv-pl.idle .mv-pl-top{opacity:0;pointer-events:none}
.mv-pl-trailer .mv-pl-top{position:relative;padding-bottom:12px;background:#000}
.mv-pl.idle{cursor:none}
.mv-pl-x{display:inline-flex;align-items:center;gap:4px;height:36px;padding:0 14px 0 8px;border:0;border-radius:18px;background:rgba(255,255,255,.14);color:#fff;cursor:pointer;font-weight:600}
.mv-pl-x:hover{background:rgba(255,255,255,.24)}
.mv-pl-t{display:flex;flex-direction:column;min-width:0;line-height:1.3}
.mv-pl-t b{font-size:16px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.mv-pl-t small{color:#aab1c6;font-size:12.5px}.mv-pl-t small a{color:#cfd6ea}
.mv-pl-ctl{display:flex;align-items:center;gap:8px;margin-left:auto}
.mv-pl-q select{height:34px;padding:0 8px;border:0;border-radius:8px;background:rgba(255,255,255,.14);color:#fff;font:inherit;cursor:pointer}
.mv-pl-q option{background:#1c1f2b}
.mv-pl-cc{display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:8px;background:rgba(255,255,255,.14);color:#fff;cursor:pointer}
.mv-pl-cc.on{background:#fff;color:#000}
.mv-pl-stage{position:relative;flex:1;display:grid;place-items:center;min-height:0;overflow:hidden}
.mv-video,.mv-yt{position:absolute;inset:0;display:block;width:100%;height:100%;border:0;background:#000;object-fit:contain}
.mv-video::cue{background:rgba(0,0,0,.7);font-size:1.05em}
.mv-pl-msg{position:absolute;z-index:2;left:50%;bottom:76px;transform:translateX(-50%);display:flex;align-items:center;gap:12px;padding:8px 8px 8px 16px;border-radius:12px;background:rgba(20,22,31,.92);color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.5);animation:mvin .25s ease}
.mv-pl-msg[hidden]{display:none}
.mv-pl-err{width:min(520px,90%)}
.mv-spin{width:44px;height:44px;border:3px solid rgba(255,255,255,.2);border-top-color:#fff;border-radius:50%;animation:mvspin .8s linear infinite}
@keyframes mvspin{to{transform:rotate(360deg)}}
/* narrow windows */
@container (max-width:760px){
 .mv-app{--pad:16px}
 .mv-top{gap:10px;height:54px}
 .mv-logo span:last-child,.mv-logo b{display:none}
 .mv-tabs-top button{padding:0 8px;font-size:13px}
 .mv-q{width:auto;flex:1;min-width:0;max-width:220px}
 .mv-ico{display:none}
 .mv-strip{grid-auto-columns:128px;gap:10px}
 .mv-grid{grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:16px 10px}
 .mv-bill{min-height:420px;height:auto;aspect-ratio:auto}
 .mv-bill-in{bottom:72px}
 .mv-bill-shade{background:linear-gradient(0deg,var(--mvbg) 0,rgba(11,12,18,.85) 45%,rgba(11,12,18,.2) 100%)}
 .mv-dots{right:auto;left:var(--pad);bottom:52px}
 .mv-rows{margin-top:-36px}
 .mv-rsub{display:none}
 .mv-bill-desc{-webkit-line-clamp:2;font-size:14px}
 .mv-dhero-in{grid-template-columns:110px minmax(0,1fr);gap:16px;align-items:start;padding-top:70px}
 .mv-hi .mv-acts .mv-btn.xl{height:42px;padding:0 16px;font-size:14px}
 .mv-head h1{font-size:24px}
 .mv-s{flex-wrap:wrap}.mv-s .mv-btn{flex:1}
 .mv-arr{display:none}
 .mv-sortl{margin-left:0}
 .mv-pl-x span{display:none}
}
@container (max-width:480px){
 .mv-top{flex-wrap:wrap;height:auto;row-gap:2px;padding-top:8px;padding-bottom:4px}
 .mv-tabs-top{order:3;width:100%;justify-content:space-between}
 .mv-q{max-width:none}
 .mv-pad{padding-top:104px}
 .mv-dhero-in{padding-top:100px}
 .mv-dhero-in{grid-template-columns:1fr}.mv-hp{width:120px}
}
@media (prefers-reduced-motion:reduce){.mv-app *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;
  document.head.appendChild(s);
}
