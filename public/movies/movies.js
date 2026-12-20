/*
 * Nimbus Movies: free movies you can watch right here. Loaded by desktop.html only when opened.
 *
 * Every film comes from the Nimbus Movies API on this site (/api/movies, cloudflare/movies-api.js), which has
 * two free sources and no others (no TMDB, no unofficial streams):
 *   Modern    films posted in full by their studios and distributors on their own official YouTube channels
 *             (ids "yt-<video id>"). They play in YouTube's embedded player, which may show ads.
 *   Classics  public-domain feature films (1977 or earlier) from the Internet Archive, streamed as the
 *             Archive's own MP4 files in the built-in video player.
 *
 * Stored in this browser: the watchlist ("nimbus.movies.watchlist.v2") and where you stopped ("nimbus.movies.progress.v2").
 */
const API = '/api/movies';
const WL_KEY = 'nimbus.movies.watchlist.v2';
const PROG_KEY = 'nimbus.movies.progress.v2';
const IDENT = /^[A-Za-z0-9][\w.-]{2,99}$/;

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
      return b;
    })();
    memo.set(path, p);
    p.catch(() => memo.delete(path));
    return p;
  }

  /* ---------------- local stores ---------------- */
  const subs = new Set();
  const store = (key, fallback) => ({
    read() { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback(); } catch { return fallback(); } },
    write(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} subs.forEach(f => f(key)); },
  });
  const wlS = store(WL_KEY, () => []), progS = store(PROG_KEY, () => ({}));
  const slim = m => ({ id: m.id, title: m.title, year: m.year || null, genres: (m.genres || []).slice(0, 3), runtime: m.runtime || null });
  const wl = {
    all() { const v = wlS.read(); return Array.isArray(v) ? v.filter(x => x && IDENT.test(x.id || '')) : []; },
    has(id) { return this.all().some(x => x.id === id); },
    toggle(m) {
      const list = this.all(), i = list.findIndex(x => x.id === m.id);
      if (i >= 0) { list.splice(i, 1); wlS.write(list); toast(`Removed “${m.title}” from My list`); return false; }
      list.unshift({ ...slim(m), added: Date.now() });
      wlS.write(list); toast(`Added “${m.title}” to My list`); return true;
    },
  };
  // Where you stopped in each film (and which part, for films in several parts). Finished films are forgotten.
  const prog = {
    all() { const v = progS.read(); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; },
    get(id) { const p = this.all()[id]; return p && IDENT.test(p.id || '') ? p : null; },
    list() { return Object.values(this.all()).filter(p => p && IDENT.test(p.id || '')).sort((a, b) => b.at - a.at).slice(0, 20); },
    set(m, t, d, part = 0, parts = 1) {
      const all = this.all();
      if (d && t / d > 0.95 && part >= parts - 1) delete all[m.id];
      else if (t >= 15 || part > 0) all[m.id] = { ...slim(m), t: Math.floor(t), d: Math.floor(d || 0), part, parts, at: Date.now() };
      else return;
      const keep = Object.values(all).sort((a, b) => b.at - a.at).slice(0, 40);
      progS.write(Object.fromEntries(keep.map(p => [p.id, p])));
    },
    remove(id) { const all = this.all(); if (all[id]) { delete all[id]; progS.write(all); } },
  };
  addEventListener('storage', e => { if (e.key === WL_KEY || e.key === PROG_KEY) subs.forEach(f => f(e.key)); });

  /* ---------------- small helpers ---------------- */
  // Images and video only ever come from archive.org.
  const YT = /^yt-([A-Za-z0-9_-]{11})$/;
  const isYT = id => YT.test(id || '');
  const thumb = id => (isYT(id) ? `https://i.ytimg.com/vi/${id.slice(3)}/mqdefault.jpg` : IDENT.test(id || '') ? `https://archive.org/services/img/${encodeURIComponent(id)}` : null);
  // Big image for the billboard and details page: YouTube's HD thumbnail for modern films.
  const big = m => { try { const u = new URL(m.backdrop || ''); if (u.protocol === 'https:' && u.hostname === 'i.ytimg.com') return u.href; } catch {} return thumb(m.id); };
  const archiveUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && /^([a-z0-9-]+\.)*archive\.org$/.test(x.hostname) ? x.href : null; } catch { return null; } };
  const stars = r => (r && r.count && r.average ? `<span class="mv-r" title="${r.count.toLocaleString()} Archive review${r.count === 1 ? '' : 's'}">★ ${r.average.toFixed(1)}<small>/5</small></span>` : '');
  const hm = n => (n ? `${Math.floor(n / 60) ? Math.floor(n / 60) + 'h ' : ''}${n % 60}m` : '');
  const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const ICON = {
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    play: '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    cc: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6"/></svg>',
    film: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
  };

  function card(m) {
    const img = thumb(m.id), p = prog.get(m.id);
    const pct = p && p.d ? Math.min(100, Math.round(((p.part || 0) + p.t / p.d) / (p.parts || 1) * 100)) : 0;
    return `<button class="mv-card" data-movie="${esc(m.id)}" title="${esc(m.title)}">
      <span class="mv-poster">${img ? `<img src="${img}" alt="" loading="lazy" decoding="async">` : `<span class="mv-noimg">${esc(m.title)}</span>`}
        <span class="mv-badge" title="${isYT(m.id) ? 'Free with ads, from the studio' : 'Free, public domain'}">${ICON.play}Free</span>
        ${m.runtime ? `<span class="mv-len">${esc(hm(m.runtime))}</span>` : ''}
        ${pct ? `<span class="mv-prog" title="Watched ${pct}%"><i style="width:${pct}%"></i></span>` : ''}
        <span class="mv-hov">${ICON.play}</span></span>
      <span class="mv-ct">${esc(m.title)}</span><span class="mv-cm">${[m.year, (m.genres || [])[0] && esc(m.genres[0]), m.certification && `<span class="mv-cert">${esc(m.certification)}</span>`, stars(m.rating)].filter(Boolean).join(' · ')}</span></button>`;
  }
  const skeleton = n => Array.from({ length: n }, () => '<span class="mv-card mv-sk"><span class="mv-poster"></span><span class="mv-ct"></span><span class="mv-cm"></span></span>').join('');
  const errorBox = (e, retry) => `<div class="mv-err" role="alert"><b>Couldn’t load this</b><p>${esc(e.message)}</p>${retry ? '<button class="mv-btn sm" data-retry>Try again</button>' : ''}</div>`;
  const credit = () => `<footer class="mv-foot">Every film here is free to watch. Modern films are posted in full by their studios on their official YouTube channels and play in YouTube’s player, which may show ads; details from YouTube and <a href="https://www.wikidata.org" target="_blank" rel="noopener">Wikidata</a>. Classics are public-domain films from the <a href="https://archive.org/details/feature_films" target="_blank" rel="noopener">Internet Archive</a>.</footer>`;

  /* ---------------- the app ---------------- */
  function open(body, win, arg) {
    body.innerHTML = `<div class="mv-app">
      <header class="mv-top">
        <button class="mv-logo" data-go="home" aria-label="Nimbus Movies home"><span class="mv-mark">${ICON.film}</span><b>Nimbus</b><span>Movies</span></button>
        <nav class="mv-tabs-top" aria-label="Nimbus Movies">
          <button data-view="home">Home</button><button data-view="browse">Browse</button>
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
      ({ home, browse, search, watchlist, about, movie, list })[v.name](v, ctl.signal);
    }
    function back() { const v = history.pop(); if (!v) return show({ name: 'home' }, true); const s = v.scroll; show(v, true); requestAnimationFrame(() => { main.scrollTop = s || 0; }); }
    const tab = name => { history = []; show(typeof name === 'string' ? { name } : name, true); };

    /* ----- carousels ----- */
    const arrows = inner => `<div class="mv-car"><button class="mv-arr l" aria-label="Scroll left" tabindex="-1">${ICON.left}</button><div class="mv-strip">${inner}</div><button class="mv-arr r" aria-label="Scroll right" tabindex="-1">${ICON.right}</button></div>`;
    function row(k, title, { sub, more } = {}) {
      return `<section class="mv-row" data-row="${esc(k)}"><div class="mv-rh"><h2>${esc(title)}</h2>${sub ? `<span class="mv-rsub">${esc(sub)}</span>` : ''}
        ${more ? `<button class="mv-seeall" data-more="${esc(k)}">See all${ICON.right}</button>` : ''}</div>${arrows(skeleton(8))}</section>`;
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
    function fillRow(sec, path, { empty = 'Nothing here right now.' } = {}) {
      const el = sec.querySelector('.mv-strip'), upd = wireCarousel(sec);
      api(path).then(b => {
        if (!el.isConnected) return;
        if (!b.data.length && sec.dataset.row.startsWith('m-')) { sec.remove(); return; }
        el.innerHTML = b.data.length ? b.data.map(card).join('') : `<p class="mv-dim">${esc(empty)}</p>`;
        upd();
      }).catch(e => {
        if (e.name === 'AbortError' || !el.isConnected) return;
        el.classList.add('mv-strip-err');
        el.innerHTML = errorBox(e, true);
        el.querySelector('[data-retry]')?.addEventListener('click', () => { el.classList.remove('mv-strip-err'); el.innerHTML = skeleton(8); fillRow(sec, path, { empty }); });
      });
    }
    // Rows below the fold load when they're about to scroll into view.
    function lazyRows(rows) {
      const io = new IntersectionObserver(es => es.forEach(e => {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        const r = rows.find(x => x.k === e.target.dataset.row);
        if (r) fillRow(e.target, r.path);
      }), { root: main, rootMargin: '0px 0px 500px 0px' });
      main.querySelectorAll('.mv-row[data-row]').forEach(s => { if (rows.some(r => r.k === s.dataset.row)) io.observe(s); });
      ctl.signal.addEventListener('abort', () => io.disconnect());
    }

    /* ----- Home ----- */
    const HOME_ROWS = [
      { k: 'm-popular', t: 'Modern movies', sub: 'Free from the studios', path: '/modern?sort=popular', go: { name: 'browse', src: 'modern' } },
      { k: 'm-added', t: 'New on Nimbus', path: '/modern?sort=added', go: { name: 'browse', src: 'modern', sort: 'added' } },
      { k: 'm-newest', t: 'Newest releases', path: '/modern?sort=newest', go: { name: 'browse', src: 'modern', sort: 'newest' } },
      ...[['action', 'Action'], ['comedy', 'Comedy'], ['thriller', 'Thrillers'], ['family', 'Family night'], ['horror', 'Horror'], ['romance', 'Romance'], ['drama', 'Drama'], ['documentary', 'Documentaries']]
        .map(([g, t]) => ({ k: 'm-g-' + g, t, path: `/modern?genre=${g}`, go: { name: 'browse', src: 'modern', genre: g } })),
      { k: 'trending', t: 'Classics trending this week', path: '/trending', go: { name: 'list', path: '/trending', title: 'Classics trending this week' } },
      { k: 'popular', t: 'Most popular classics', sub: 'Public domain, all-time most watched', path: '/popular', go: { name: 'list', path: '/popular', title: 'Most popular classics' } },
      { k: 'top', t: 'Top rated classics', sub: 'By Internet Archive reviewers', path: '/top', go: { name: 'list', path: '/top', title: 'Top rated classics' } },
      ...[['film-noir', 'Film noir'], ['comedy', 'Classic comedy'], ['horror', 'Classic horror'], ['western', 'Westerns'], ['silent', 'Silent classics']]
        .map(([g, t]) => ({ k: 'g-' + g, t, path: `/browse?genre=${g}`, go: { name: 'browse', src: 'classic', genre: g } })),
    ];
    function home(v, signal) {
      const cont = prog.list();
      main.innerHTML = `<section class="mv-bill mv-loading"><div class="mv-bill-in"><span class="mv-skl" style="width:40%;height:34px"></span><span class="mv-skl" style="width:25%"></span><span class="mv-skl" style="width:60%"></span><span class="mv-skl" style="width:55%"></span></div></section>
        <div class="mv-rows">
          ${cont.length ? `<section class="mv-row" data-row="continue"><div class="mv-rh"><h2>Continue watching</h2></div>${arrows(cont.map(card).join(''))}</section>` : ''}
          ${HOME_ROWS.map(r => row(r.k, r.t, { sub: r.sub, more: !!r.go })).join('')}
        </div>${credit()}`;
      const c = main.querySelector('[data-row="continue"]'); if (c) wireCarousel(c)();
      lazyRows(HOME_ROWS);
      billboard(main.querySelector('.mv-bill'), signal);
    }
    // The rotating feature at the top: this week's most watched films that have a description.
    // The rotating feature at the top: the most watched modern films (classics if there are none).
    function billboard(el, signal) {
      // Lead with films that suit everyone: no R ratings, true crime, horror or thrillers in the top spot.
      const easy = m => !/^(R|NC-17|TV-MA)$/.test(m.certification || '') && !(m.genres || []).some(g => /horror|crime|thriller|documentary/i.test(g));
      const pick = b => { const d = b.data.filter(m => m.description && m.description.length > 60); return [...d.filter(easy), ...d.filter(m => !easy(m))].slice(0, 5); };
      api('/modern?sort=popular').then(b => (pick(b).length ? b : api('/trending')), () => api('/trending')).then(b => {
        if (!el.isConnected) return;
        const slides = pick(b);
        if (!slides.length) { el.remove(); return; }
        let i = 0, timer = null;
        el.classList.remove('mv-loading');
        el.innerHTML = `${slides.map((m, k) => `<div class="mv-slide${k ? '' : ' on'}" aria-hidden="${k ? 'true' : 'false'}"><img class="mv-slide-bg" src="${big(m)}" alt="" ${k ? 'loading="lazy"' : ''} decoding="async"><img class="mv-slide-frame${isYT(m.id) ? ' hd' : ''}" src="${big(m)}" alt="" ${k ? 'loading="lazy"' : ''} decoding="async"></div>`).join('')}
          <div class="mv-bill-shade"></div><div class="mv-bill-in"></div>
          ${slides.length > 1 ? `<div class="mv-dots" role="tablist" aria-label="Featured">${slides.map((m, k) => `<button role="tab" aria-label="${esc(m.title)}" data-dot="${k}"></button>`).join('')}</div>` : ''}`;
        const inner = el.querySelector('.mv-bill-in');
        const paint = () => {
          const m = slides[i];
          el.querySelectorAll('.mv-slide').forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', k !== i); });
          el.querySelectorAll('[data-dot]').forEach((d, k) => d.setAttribute('aria-selected', k === i));
          inner.innerHTML = `<div class="mv-bill-txt">
            <p class="mv-eyebrow"><span class="mv-pill free">${ICON.play}${isYT(m.id) ? 'Free with ads' : 'Free'}</span><span class="mv-pill">${isYT(m.id) ? `#${i + 1} on Nimbus` : `#${i + 1} this week`}</span></p>
            <h2>${esc(m.title)}</h2>
            <p class="mv-bill-meta">${[m.year, hm(m.runtime), m.certification && `<span class="mv-cert">${esc(m.certification)}</span>`, stars(m.rating), (m.genres || []).slice(0, 3).map(esc).join(' · ')].filter(Boolean).join('<i>·</i>')}</p>
            <p class="mv-bill-desc">${esc(m.description || '')}</p>
            <div class="mv-acts"><button class="mv-btn xl" data-playnow>${ICON.play}Watch now</button>
              <button class="mv-btn xl ghost" data-movie="${esc(m.id)}">${ICON.info}More info</button></div></div>`;
          inner.querySelector('[data-playnow]').addEventListener('click', () => openPlayer({ m, ...resumeOf(m.id) }));
        };
        const go = k => { i = (k + slides.length) % slides.length; paint(); };
        const start = () => { clearInterval(timer); if (slides.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); if (!document.hidden && playerEl.hidden) go(i + 1); }, 9000); };
        el.querySelectorAll('[data-dot]').forEach(d => d.addEventListener('click', () => { go(+d.dataset.dot); start(); }));
        el.addEventListener('pointerenter', () => clearInterval(timer));
        el.addEventListener('pointerleave', start);
        signal.addEventListener('abort', () => clearInterval(timer));
        paint(); start();
      }).catch(e => { if (e.name !== 'AbortError' && el.isConnected) { el.classList.remove('mv-loading'); el.classList.add('mv-bill-err'); el.innerHTML = `<div class="mv-pad">${errorBox(e, true)}</div>`; el.querySelector('[data-retry]')?.addEventListener('click', () => show(view, true)); } });
    }
    const resumeOf = id => { const p = prog.get(id); return p ? { resume: p.t, part: p.part || 0 } : { resume: 0, part: 0 }; };

    /* ----- A full list ("See all") ----- */
    function list(v) {
      main.innerHTML = `<div class="mv-pad"><button class="mv-back" data-back>${ICON.back}Back</button><header class="mv-head"><h1>${esc(v.title)}</h1></header><div class="mv-grid"></div><div class="mv-more"></div>${credit()}</div>`;
      paged(main.querySelector('.mv-grid'), main.querySelector('.mv-more'), p => `${v.path}${v.path.includes('?') ? '&' : '?'}page=${p}`);
    }

    /* ----- Browse: Modern or Classics, then genre, decade, sort ----- */
    const SRC = {
      modern: { decades: [1980, 1990, 2000, 2010, 2020], genres: '/modern/genres', list: '/modern', def: 'popular',
        sorts: [['popular', 'Most popular'], ['added', 'Recently added'], ['newest', 'Newest films'], ['oldest', 'Oldest films'], ['title', 'Title A–Z'], ['shortest', 'Shortest'], ['longest', 'Longest']],
        blurb: 'Recent films posted in full by their studios and distributors. Free with ads, and every one plays right here.' },
      classic: { decades: [1910, 1920, 1930, 1940, 1950, 1960, 1970], genres: '/genres', list: '/browse', def: 'popular',
        sorts: [['popular', 'Most popular'], ['trending', 'Trending'], ['rating', 'Highest rated'], ['added', 'Recently added'], ['newest', 'Newest films'], ['oldest', 'Oldest films'], ['title', 'Title A–Z']],
        blurb: 'Thousands of public-domain feature films from the Internet Archive. No ads, and every one plays right here.' },
    };
    function browse(v) {
      const src = v.src === 'classic' ? 'classic' : 'modern', S = SRC[src];
      const genre = v.genre || '', sort = S.sorts.some(x => x[0] === v.sort) ? v.sort : S.def, decade = v.decade || '';
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>Browse</h1><p>${S.blurb}</p></header>
        <div class="mv-filters">
          <div class="mv-seg" role="tablist" aria-label="Library"><button role="tab" data-src="modern" class="${src === 'modern' ? 'on' : ''}" aria-selected="${src === 'modern'}">Modern</button><button role="tab" data-src="classic" class="${src === 'classic' ? 'on' : ''}" aria-selected="${src === 'classic'}">Classics</button></div>
          <label class="mv-sortl">Decade <select class="mv-sel" data-decade><option value="">Any</option>${S.decades.map(d => `<option value="${d}">${d}s</option>`).join('')}</select></label>
          <label class="mv-sortl mv-sortl2">Sort <select class="mv-sel" data-sort>${S.sorts.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
        </div>
        <div class="mv-chips" role="listbox" aria-label="Genres"><button role="option" data-genre="" class="${genre ? '' : 'on'}" aria-selected="${!genre}">All genres</button><span class="mv-dim">Loading genres…</span></div>
        <div class="mv-grid"></div><div class="mv-more"></div>${credit()}</div>`;
      const chips = main.querySelector('.mv-chips'), sel = main.querySelector('[data-sort]'), dec = main.querySelector('[data-decade]'), grid = main.querySelector('.mv-grid');
      sel.value = sort; dec.value = String(decade);
      api(S.genres).then(b => {
        chips.querySelector('.mv-dim')?.remove();
        chips.insertAdjacentHTML('beforeend', b.data.map(g => `<button role="option" data-genre="${esc(g.slug)}" aria-selected="${g.slug === genre}" class="${g.slug === genre ? 'on' : ''}">${esc(g.name)}</button>`).join(''));
      }).catch(e => { if (e.name !== 'AbortError') chips.querySelector('.mv-dim').textContent = 'Couldn’t load genres.'; });
      const go = o => show({ name: 'browse', src, genre, sort: sel.value, decade: dec.value, ...o }, true);
      main.querySelector('.mv-seg').addEventListener('click', e => { const b = e.target.closest('[data-src]'); if (b && b.dataset.src !== src) show({ name: 'browse', src: b.dataset.src }, true); });
      chips.addEventListener('click', e => { const b = e.target.closest('[data-genre]'); if (b) go({ genre: b.dataset.genre }); });
      sel.addEventListener('change', () => go({ sort: sel.value }));
      dec.addEventListener('change', () => go({ decade: dec.value }));
      const qs = [genre && `genre=${encodeURIComponent(genre)}`, decade && `decade=${decade}`, `sort=${sort}`].filter(Boolean).join('&');
      paged(grid, main.querySelector('.mv-more'), p => `${S.list}?${qs}&page=${p}`, 'No films match these filters.');
    }
    // A grid with "Load more" that keeps going until the last page. Films already shown aren't repeated.
    function paged(grid, more, pathFor, empty = 'No movies found.', { onFirst } = {}) {
      let page = 0;
      const seen = new Set();
      const next = () => {
        page++;
        if (page === 1) grid.innerHTML = skeleton(12);
        more.innerHTML = page > 1 ? '<span class="mv-dim">Loading…</span>' : '';
        api(pathFor(page)).then(b => {
          if (!grid.isConnected) return;
          if (page === 1) { grid.innerHTML = ''; onFirst?.(b); }
          const items = b.data.filter(m => !seen.has(m.id) && seen.add(m.id));
          grid.insertAdjacentHTML('beforeend', items.map(card).join(''));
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

    /* ----- Search (the box is in the top bar): modern films first, then classics ----- */
    function search(v) {
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>Search</h1><p class="mv-sq"></p></header>
        <section class="mv-sres" data-s="modern"><h2 class="mv-sh">Modern movies</h2><div class="mv-grid"></div><div class="mv-more"></div></section>
        <section class="mv-sres" data-s="classic"><h2 class="mv-sh">Classics</h2><div class="mv-grid"></div><div class="mv-more"></div></section>${credit()}</div>`;
      const q = (v.q || '').trim(), sq = main.querySelector('.mv-sq');
      const [mS, cS] = ['modern', 'classic'].map(k => main.querySelector(`[data-s="${k}"]`));
      if (document.activeElement !== qIn) qIn.value = q;
      sq.textContent = q ? `Results for “${q}”` : '';
      if (q.length < 2) { cS.remove(); mS.querySelector('.mv-sh').remove(); mS.querySelector('.mv-grid').innerHTML = `<p class="mv-dim mv-wide">${q ? 'Keep typing…' : 'Type at least two letters of a title.'}</p>`; return; }
      const enc = encodeURIComponent(q.toLowerCase());
      let empty = 0;
      const none = () => { if (++empty === 2) sq.textContent = `Nothing matches “${q}”. Only films that are free to watch are here, so many studio films aren’t.`; };
      paged(mS.querySelector('.mv-grid'), mS.querySelector('.mv-more'), p => `/modern/search?q=${enc}&page=${p}`, '',
        { onFirst: b => { if (!b.data.length) { mS.hidden = true; none(); } } });
      paged(cS.querySelector('.mv-grid'), cS.querySelector('.mv-more'), p => `/search?q=${enc}&page=${p}`, '',
        { onFirst: b => {
          if (!b.data.length) { cS.hidden = true; none(); return; }
          if (b.meta?.matched === 'text') cS.querySelector('.mv-sh').textContent = `Classics that mention “${q}”`;
        } });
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
      const items = wl.all(), cont = prog.list();
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>My list</h1><p>${items.length ? `${items.length} movie${items.length === 1 ? '' : 's'} saved in this browser.` : 'Movies you save show up here.'}</p></header>
        ${items.length ? `<div class="mv-grid">${items.map(card).join('')}</div>` : `<div class="mv-empty">${ICON.list}<p>Open a movie and choose <b>My list</b>.</p><button class="mv-btn" data-go="home">Find something to watch</button></div>`}
        ${cont.length ? `<section class="mv-sec"><h2>Continue watching</h2><div class="mv-grid">${cont.map(card).join('')}</div></section>` : ''}
      </div>`;
    }

    /* ----- About ----- */
    function about() {
      main.innerHTML = `<div class="mv-pad"><header class="mv-head"><h1>About Nimbus Movies</h1><p>Modern movies and classics, free to watch right here. No account and no payment.</p></header>
        <div class="mv-about">
          <div class="mv-credit-box"><h3>Modern movies</h3><p>Films that their studios and distributors (such as Hallmark, Lionsgate, FilmRise, Gravitas and Magnolia) have posted in full, for free, on their own official YouTube channels. They play in YouTube’s player inside Nimbus, and YouTube may show ads. Before a film plays, Nimbus checks with YouTube that it’s still up and still allowed to play here. Details such as cast and director come from <a href="https://www.wikidata.org" target="_blank" rel="noopener">Wikidata</a>.</p></div>
          <div class="mv-credit-box"><h3>Classics</h3><p>Feature films from the <a href="https://archive.org/details/feature_films" target="_blank" rel="noopener">Internet Archive’s Feature Films collection</a> that are marked <b>public domain</b> there and were released in 1977 or earlier. They stream from the Archive’s own copy, with no ads.</p></div>
          <div class="mv-credit-box"><h3>What you won’t find</h3><p>Films still in theaters, rentals, purchases, subscriptions and unofficial uploads. Brand-new blockbusters aren’t free anywhere legitimate, so they aren’t here. Nimbus Movies doesn’t host or copy any film.</p></div>
          <p class="mv-dim">Your list and where you stopped watching stay in this browser.</p>
          <p><a href="/movies-api/" target="_blank" rel="noopener">API documentation</a> · <a href="/movies-api/status" target="_blank" rel="noopener">API status</a></p>
        </div></div>`;
    }

    /* ----- Movie details ----- */
    function movie(v, signal) {
      main.innerHTML = `<div class="mv-detail"><div class="mv-dhero mv-loading"><div class="mv-dhero-in"><div class="mv-hp mv-sk"><span class="mv-poster"></span></div><div class="mv-hi"><span class="mv-skl" style="width:60%;height:30px"></span><span class="mv-skl" style="width:35%"></span><span class="mv-skl" style="width:90%"></span><span class="mv-skl" style="width:80%"></span></div></div></div></div>`;
      api('/movie/' + encodeURIComponent(v.id), { signal }).then(b => { if (view === v) renderMovie(b.data); }).catch(e => {
        if (e.name === 'AbortError' || view !== v) return;
        main.querySelector('.mv-dhero').outerHTML = `<div class="mv-pad"><button class="mv-back" data-back>${ICON.back}Back</button>${errorBox(e, e.status !== 404)}</div>`;
        main.querySelector('[data-retry]')?.addEventListener('click', () => show(v, true));
      });
    }
    function renderMovie(m) {
      const yt = isYT(m.id), art = yt ? null : archiveUrl(m.artwork), frame = yt ? big(m) : thumb(m.id), canPlay = m.availability?.playable;
      const p = prog.get(m.id), arch = archiveUrl(m.archive_url) || 'https://archive.org/';
      const credits = [['Directed by', m.directors], ['With', m.cast]].filter(([, v]) => v && v.length);
      const facts = [m.year, hm(m.runtime), m.color, m.sound, m.language].filter(Boolean).map(esc);
      if (m.certification) facts.splice(1, 0, `<span class="mv-cert">${esc(m.certification)}</span>`);
      const ytLink = u => { try { const x = new URL(u); return x.protocol === 'https:' && /^(www\.)?(youtube\.com|wikidata\.org)$/.test(x.hostname) ? x.href : null; } catch { return null; } };
      const source = yt
        ? `Free with ads · posted in full by <a href="${esc(ytLink(m.channel_url) || 'https://www.youtube.com/')}" target="_blank" rel="noopener">${esc(m.channel?.name || 'the studio')}</a>${m.channel?.owner && m.channel.owner !== m.channel.name ? ` (${esc(m.channel.owner)})` : ''} on YouTube${ytLink(m.wikidata_url) ? ` · details from <a href="${esc(ytLink(m.wikidata_url))}" target="_blank" rel="noopener">Wikidata</a>` : ''}`
        : `${esc(m.license_name || 'Public domain')}${m.playback?.multi_part ? ` · in ${m.playback.sources.length} parts` : ''} · streams from the <a href="${esc(arch)}" target="_blank" rel="noopener">Internet Archive</a>`;
      let primary;
      if (canPlay) primary = `<button class="mv-btn xl" data-play>${ICON.play}${p ? `Resume <small>${p.parts > 1 ? `part ${p.part + 1} · ` : ''}${clock(p.t)}</small>` : 'Watch now'}</button>${p ? '<button class="mv-btn xl ghost" data-restart>Start over</button>' : ''}`;
      else primary = `<span class="mv-pill none">${esc(m.availability?.label || 'Not playable right now')}</span>`;
      main.innerHTML = `<div class="mv-detail">
        <div class="mv-dhero">
          <img class="mv-dbg" src="${frame}" alt="" decoding="async"><div class="mv-dshade"></div>
          <div class="mv-dhero-in">
            <div class="mv-hp${art ? ' art' : ''}${yt ? ' hd' : ''}"><span class="mv-poster">${art ? `<img src="${esc(art)}" alt="Artwork for ${esc(m.title)}" decoding="async">` : `<img src="${frame}" alt="" decoding="async">`}</span></div>
            <div class="mv-hi">
              <button class="mv-back" data-back>${ICON.back}Back</button>
              <h1>${esc(m.title)}</h1>
              <p class="mv-facts">${facts.join('<i>·</i>')}</p>
              <p class="mv-avail">${canPlay ? `<span class="mv-pill free">${ICON.play}${yt ? 'Free with ads · Plays in Nimbus' : 'Free · Plays in Nimbus'}</span>` : ''}${(m.genres || []).map(g => `<span class="mv-tag">${esc(g)}</span>`).join('')}</p>
              <div class="mv-desc mv-clamp">${esc(m.description || 'No description yet.').split(/\n+/).map(t => `<p>${t}</p>`).join('')}</div>
              ${(m.description || '').length > 420 ? '<button class="mv-link" data-moredesc>Read more</button>' : ''}
              ${credits.map(([k, v]) => `<p class="mv-dir"><span>${k}</span> ${esc(v.slice(0, 8).join(', '))}</p>`).join('')}
              <div class="mv-acts">${primary}<button class="mv-btn xl ghost mv-wlb" data-wl="${esc(m.id)}"></button></div>
              <p class="mv-lic">${source}</p>
            </div>
          </div>
        </div>
        <div class="mv-dbody">
          ${m.related?.length ? row('recs', 'More like this') : ''}
          ${m.subjects?.length ? `<section class="mv-sec"><h2>Keywords</h2><p class="mv-kw">${m.subjects.map(s => `<span class="mv-tag">${esc(s)}</span>`).join('')}</p></section>` : ''}
          ${credit()}
        </div>
      </div>`;
      const wlBtn = main.querySelector('[data-wl]');
      paintWl(wlBtn);
      wlBtn.addEventListener('click', () => wl.toggle(m));
      main.querySelector('[data-moredesc]')?.addEventListener('click', e => { main.querySelector('.mv-desc').classList.remove('mv-clamp'); e.target.remove(); });
      main.querySelector('[data-play]')?.addEventListener('click', () => openPlayer({ m, ...resumeOf(m.id) }));
      main.querySelector('[data-restart]')?.addEventListener('click', () => openPlayer({ m, resume: 0, part: 0 }));
      const recs = main.querySelector('[data-row="recs"]');
      if (recs) { recs.querySelector('.mv-strip').innerHTML = m.related.map(card).join(''); wireCarousel(recs)(); }
      win?.title?.(`${m.title} · Nimbus Movies`);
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
    // YouTube's IFrame Player API, loaded once from youtube.com the first time a modern film plays.
    let ytP = null;
    function ytApi() {
      if (window.YT?.Player) return Promise.resolve(window.YT);
      return ytP ||= new Promise((res, rej) => {
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { try { prev?.(); } catch {} res(window.YT); };
        const sc = document.createElement('script');
        sc.src = 'https://www.youtube.com/iframe_api'; sc.async = true;
        sc.onerror = () => { ytP = null; sc.remove(); rej(new Error('YouTube player API unavailable')); };
        document.head.append(sc);
        setTimeout(() => { if (!window.YT?.Player) { ytP = null; rej(new Error('YouTube player API timed out')); } }, 12000);
      });
    }
    // Plays the Internet Archive's own MP4 files, after the API has re-checked that the film is public domain.
    // Single films offer a choice of quality; films uploaded in parts play their parts one after another.
    function openPlayer(o) {
      player?.close(true);
      const m = o.m;
      playerEl.hidden = false;
      root.classList.add('mv-playing');
      playerEl.innerHTML = `<div class="mv-pl" tabindex="-1">
        <div class="mv-pl-top">
          <button class="mv-pl-x" data-plclose aria-label="Close player">${ICON.back}<span>Back</span></button>
          <div class="mv-pl-t"><b>${esc(m.title)}</b><small>Loading…</small></div>
          <div class="mv-pl-ctl"></div>
        </div>
        <div class="mv-pl-stage"><div class="mv-spin" role="status" aria-label="Loading"></div></div>
        <div class="mv-pl-msg" hidden></div>
      </div>`;
      const pl = playerEl.firstElementChild, stage = pl.querySelector('.mv-pl-stage'), ctlEl = pl.querySelector('.mv-pl-ctl'), sub = pl.querySelector('.mv-pl-t small');
      const ac = new AbortController();
      let video = null, saveT = 0, idle = null, closed = false, si = 0, multi = false, sources = [];
      const save = () => { if (video && video.duration && isFinite(video.duration)) prog.set(m, video.currentTime, video.duration, multi ? si : 0, multi ? sources.length : 1); };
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
      pl.querySelector('[data-plclose]').addEventListener('click', () => player?.close());
      pl.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.fullscreenElement) { e.stopPropagation(); player?.close(); } });
      const wake = () => { pl.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => { if (video && !video.paused) pl.classList.add('idle'); }, 2800); };
      pl.addEventListener('pointermove', wake, { signal: ac.signal });
      requestAnimationFrame(() => pl.focus());
      if (isYT(m.id)) { playYouTube(); return; }

      api(`/play/${encodeURIComponent(m.id)}`, { signal: ac.signal }).then(b => {
        if (closed) return;
        const d = b.data;
        sources = (d.sources || []).filter(s => archiveUrl(s.url));
        multi = !!d.multi_part;
        if (!sources.length) throw new ApiError('No playable copy of this film is available right now.', 'not_playable', 404);
        sub.innerHTML = `${esc(d.license_name || 'Public domain')} · <a href="${esc(archiveUrl(d.details_url) || 'https://archive.org/')}" target="_blank" rel="noopener">Internet Archive</a>${d.duration ? ` · ${esc(hm(Math.round(d.duration / 60)))}` : ''}`;
        stage.innerHTML = `<video class="mv-video" controls autoplay playsinline preload="metadata" poster="${thumb(m.id)}"></video>`;
        video = stage.querySelector('video');
        ctlEl.innerHTML = `${sources.length > 1 ? `<label class="mv-pl-q" title="${multi ? 'Part' : 'Quality'}"><select aria-label="${multi ? 'Part' : 'Quality'}">${sources.map((s, k) => `<option value="${k}">${esc(s.label)}</option>`).join('')}</select></label>` : ''}
          ${(d.subtitles || []).length ? `<button class="mv-pl-cc" aria-pressed="false" title="Subtitles">${ICON.cc}</button>` : ''}`;
        const sel = ctlEl.querySelector('select');
        const load = (k, at) => {
          si = k; if (sel) sel.value = k;
          video.src = sources[k].url;
          if (at) video.addEventListener('loadedmetadata', () => { video.currentTime = Math.min(at, (video.duration || at + 1) - 5); }, { once: true });
          video.play().catch(() => {});
        };
        sel?.addEventListener('change', e => { const t = multi ? 0 : video.currentTime, paused = video.paused; load(+e.target.value, t); if (paused && !multi) video.pause(); });
        // A quality that fails tries the next one; if nothing plays, the Archive's own embedded player takes over.
        video.addEventListener('error', () => {
          if (closed || !video.getAttribute('src')) return;
          if (!multi && si + 1 < sources.length) { load(si + 1, video.currentTime); return; }
          const embed = archiveUrl(d.embed_url);
          // The embedded player swallows pointer events, so the top bar must stay visible from now on.
          clearTimeout(idle); pl.classList.remove('idle');
          if (embed) { stage.innerHTML =`<iframe class="mv-yt" src="${esc(embed)}" title="${esc(m.title)}" allow="autoplay; fullscreen" allowfullscreen></iframe>`; ctlEl.innerHTML = ''; video = null; sub.innerHTML += ' · Archive player'; }
          else msg('This film couldn’t be played. Try again later.');
        });
        video.addEventListener('timeupdate', () => { const n = Date.now(); if (n - saveT > 5000) { saveT = n; save(); } }, { signal: ac.signal });
        video.addEventListener('pause', () => { save(); pl.classList.remove('idle'); }, { signal: ac.signal });
        video.addEventListener('play', wake, { signal: ac.signal });
        video.addEventListener('ended', () => {
          pl.classList.remove('idle');
          if (multi && si + 1 < sources.length) { load(si + 1, 0); msg(`Playing part ${si + 1} of ${sources.length}`, null, 4000); return; }
          prog.remove(m.id);
        }, { signal: ac.signal });
        ctlEl.querySelector('.mv-pl-cc')?.addEventListener('click', e => toggleSubs(video, m.id, d.subtitles[0], e.currentTarget, ac.signal));
        const part = multi ? Math.min(o.part || 0, sources.length - 1) : 0, at = o.resume && o.resume > 15 ? o.resume : 0;
        load(part, at);
        if (at || part) msg(`Resuming ${multi ? `part ${part + 1} ` : ''}at ${clock(at)}`, { act: 'Start over', fn: () => load(0, 0) }, 6000);
      }).catch(e => {
        if (e.name === 'AbortError' || closed) return;
        stage.innerHTML = `<div class="mv-pl-err">${errorBox(e)}</div>`;
        sub.textContent = 'Couldn’t start this film';
      });
      // Modern films: YouTube's own embedded player (privacy-enhanced youtube-nocookie.com), after the API has
      // checked with YouTube that the studio's video is still up and may be embedded. Progress is read from the
      // IFrame Player API so Resume and Continue watching work.
      function playYouTube() {
        let yp = null, tick = null;
        player.close = (orig => quiet => { clearInterval(tick); if (yp) { try { const t = yp.getCurrentTime(), d = yp.getDuration(); if (d) prog.set(m, t, d); } catch {} try { yp.destroy(); } catch {} } orig(quiet); })(close);
        api(`/play/${encodeURIComponent(m.id)}`, { signal: ac.signal }).then(async b => {
          if (closed) return;
          const d = b.data;
          if (!/^[A-Za-z0-9_-]{11}$/.test(d.video || '')) throw new ApiError('This film can’t be played right now.', 'not_playable', 404);
          const watch = `https://www.youtube.com/watch?v=${d.video}`;
          sub.innerHTML = `Free with ads · ${esc(d.channel?.name || 'YouTube')}${d.duration ? ` · ${esc(hm(Math.round(d.duration / 60)))}` : ''}`;
          const at = o.resume && o.resume > 15 ? Math.floor(o.resume) : 0;
          stage.innerHTML = '<div class="mv-yt" id="mv-yt-' + d.video + '"></div>';
          const fallback = () => { stage.innerHTML = `<iframe class="mv-yt" src="https://www.youtube-nocookie.com/embed/${d.video}?autoplay=1&rel=0&playsinline=1${at ? `&start=${at}` : ''}" title="${esc(m.title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`; };
          let YTApi;
          try { YTApi = await ytApi(); } catch { if (!closed) fallback(); return; }
          if (closed) return;
          yp = new YTApi.Player(stage.firstElementChild, {
            host: 'https://www.youtube-nocookie.com', videoId: d.video, width: '100%', height: '100%',
            playerVars: { autoplay: 1, rel: 0, playsinline: 1, iv_load_policy: 3, start: at, origin: location.origin },
            events: {
              onReady: e => { e.target.getIframe().setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen'); e.target.playVideo(); },
              onStateChange: e => { if (e.data === 0) { clearInterval(tick); prog.remove(m.id); } },
              // 2 bad id, 5 HTML5 error, 100 removed or private, 101/150 embedding not allowed, 153 missing referrer.
              onError: e => {
                clearInterval(tick);
                const why = e.data === 100 ? 'This film has been taken down from YouTube.' : e.data === 101 || e.data === 150 ? 'The studio doesn’t allow this film to play outside YouTube right now.' : 'YouTube couldn’t play this film here.';
                stage.innerHTML = `<div class="mv-pl-err"><div class="mv-err" role="alert"><b>Can’t play this film here</b><p>${esc(why)}</p><a class="mv-btn sm" href="${watch}" target="_blank" rel="noopener">${ICON.ext}Open on YouTube</a></div></div>`;
              },
            },
          });
          stage.firstElementChild?.setAttribute?.('title', m.title);
          if (at) msg(`Resuming at ${clock(at)}`, { act: 'Start over', fn: () => { try { yp.seekTo(0, true); yp.playVideo(); } catch {} } }, 6000);
          tick = setInterval(() => { try { const t = yp.getCurrentTime(), dd = yp.getDuration(); if (dd && yp.getPlayerState() === 1) prog.set(m, t, dd); } catch {} }, 5000);
        }).catch(e => {
          if (e.name === 'AbortError' || closed) return;
          stage.innerHTML = `<div class="mv-pl-err">${errorBox(e)}</div>`;
          sub.textContent = 'Couldn’t start this film';
        });
      }
      function msg(text, action, ms) {
        const el = pl.querySelector('.mv-pl-msg');
        el.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="mv-btn sm ghost">${esc(action.act)}</button>` : ''}`;
        el.hidden = false;
        el.querySelector('button')?.addEventListener('click', () => { action.fn(); el.hidden = true; });
        if (ms) setTimeout(() => { el.hidden = true; }, ms);
      }
    }
    // Subtitles: the Archive's subtitle file, converted to WebVTT by the API (archive.org doesn't let the browser
    // read it directly), then attached to the video as a track.
    async function toggleSubs(video, id, s, btn, signal) {
      if (!video) return;
      const t = video.querySelector('track');
      if (t) { const on = t.track.mode !== 'showing'; t.track.mode = on ? 'showing' : 'hidden'; btn.setAttribute('aria-pressed', on); btn.classList.toggle('on', on); return; }
      if (!s) return;
      btn.disabled = true;
      try {
        const b = await api(`/play/${encodeURIComponent(id)}/subtitles/0`, { signal });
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
    // An image that fails to load shows the title instead of a broken image.
    root.addEventListener('error', e => {
      const img = e.target;
      if (img.tagName !== 'IMG') return;
      const c = img.closest('[data-movie]'), poster = img.closest('.mv-poster');
      if (poster) poster.querySelector('img')?.replaceWith(Object.assign(document.createElement('span'), { className: 'mv-noimg', textContent: c?.title || '' }));
      else img.remove();
    }, true);
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !player && view?.name === 'movie') { e.stopPropagation(); back(); }
      if (e.key === '/' && !player && document.activeElement !== qIn && !/input|select|textarea/i.test(document.activeElement?.tagName || '')) { e.preventDefault(); qIn.focus(); }
    });

    const startOf = a => (typeof a === 'string' && IDENT.test(a) && !['browse', 'watchlist', 'about', 'home', 'free', 'search'].includes(a) ? { name: 'movie', id: a, from: 'home' }
      : { name: ['browse', 'watchlist', 'about'].includes(a) ? a : a === 'free' || a === 'search' ? 'browse' : 'home' });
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
.mv-poster{aspect-ratio:180/124;background:#11131b}
.mv-strip{grid-auto-columns:232px}
.mv-grid{grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}
.mv-len{position:absolute;right:7px;bottom:7px;padding:2px 6px;border-radius:5px;background:rgba(0,0,0,.72);color:#e5e7eb;font:600 11px/1.3 var(--f)}
.mv-prog{z-index:1}
.mv-r small{color:var(--dim);font-size:.8em}
.mv-slide-bg{filter:blur(34px) saturate(1.2) brightness(.7);transform:scale(1.25)!important}
.mv-slide-frame{position:absolute;right:var(--pad);top:50%;width:min(46%,620px);aspect-ratio:180/124;object-fit:cover;transform:translateY(-55%);border-radius:14px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 30px 70px rgba(0,0,0,.6);image-rendering:auto}
.mv-bill-shade{background:linear-gradient(90deg,rgba(11,12,18,.96) 0,rgba(11,12,18,.8) 32%,rgba(11,12,18,.15) 60%,transparent 100%),linear-gradient(0deg,var(--mvbg) 0,rgba(11,12,18,.3) 25%,transparent 45%)}
.mv-bill-in{max-width:min(600px,48%)}
.mv-bill-err{display:grid;align-content:center;min-height:200px}
.mv-dbg{filter:blur(30px) saturate(1.2);transform:scale(1.2);opacity:.5}
.mv-dhero-in{grid-template-columns:340px minmax(0,1fr)}
.mv-hp.art .mv-poster{aspect-ratio:auto;max-height:520px;background:none}
.mv-hp.art .mv-poster img{object-fit:contain;height:auto;max-height:520px}
.mv-desc p{margin:0 0 .6em}
.mv-clamp{display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden}
.mv-kw{display:flex;flex-wrap:wrap;gap:6px;margin:0}
@container (max-width:760px){
 .mv-strip{grid-auto-columns:168px}
 .mv-grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
 .mv-slide-frame{display:none}
 .mv-bill-in{max-width:none}
 .mv-dhero-in{grid-template-columns:160px minmax(0,1fr)}
}
@container (max-width:480px){
 .mv-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
 .mv-dhero-in{grid-template-columns:1fr}.mv-hp{width:min(260px,100%)}
}
/* modern films */
.mv-hp.hd .mv-poster{aspect-ratio:16/9}
.mv-slide-frame.hd{aspect-ratio:16/9}
.mv-cm .mv-cert{font-size:10.5px;line-height:15px;padding:0 4px;color:var(--mu)}
.mv-sres{margin:0 0 30px}.mv-sres[hidden]{display:none}
.mv-sh{margin:0 0 12px;font-size:19px;font-weight:700;letter-spacing:-.015em}
.mv-sortl2{margin-left:0}
.mv-pl-err .mv-btn{display:inline-flex}
div.mv-yt{background:#000}
.mv-pl-stage iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
@media (prefers-reduced-motion:reduce){.mv-app *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;
  document.head.appendChild(s);
}
