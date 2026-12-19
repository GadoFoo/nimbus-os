/*
 * Nimbus Movies: the desktop app for browsing movies. Loaded by desktop.html only when the app is opened.
 *
 * Every request goes to the Nimbus Movies API on this site (/api/movies, the "nimbus-movies" Worker), never
 * to a movie provider directly, so no provider key exists in the browser. Responses are kept in memory for
 * the session, so going back and forth doesn't repeat requests. The watchlist lives in this browser
 * (localStorage "nimbus.movies.watchlist").
 */
const API = '/api/movies';
const WL_KEY = 'nimbus.movies.watchlist';
const TMDB_LOGO = 'https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg';

export function init(host) {
  const { esc, toast } = host;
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
  const notSetUp = e => e && ['provider_not_configured', 'service_unavailable'].includes(e.code);

  /* ---------------- watchlist ---------------- */
  const wl = {
    all() { try { const v = JSON.parse(localStorage.getItem(WL_KEY) || '[]'); return Array.isArray(v) ? v.filter(x => x && /^\d+$/.test(x.id)) : []; } catch { return []; } },
    has(id) { return this.all().some(x => x.id === id); },
    save(list) { try { localStorage.setItem(WL_KEY, JSON.stringify(list)); } catch {} subs.forEach(f => f()); },
    toggle(m) {
      const list = this.all(), i = list.findIndex(x => x.id === m.id);
      if (i >= 0) { list.splice(i, 1); this.save(list); toast(`Removed “${m.title}” from your watchlist`); return false; }
      list.unshift({ id: m.id, title: m.title, release_year: m.release_year, poster_thumb: m.poster_thumb, rating: m.rating, genres: m.genres || [], added: Date.now() });
      this.save(list); toast(`Added “${m.title}” to your watchlist`); return true;
    },
  };
  const subs = new Set();
  addEventListener('storage', e => { if (e.key === WL_KEY) subs.forEach(f => f()); });

  /* ---------------- small helpers ---------------- */
  const safeImg = u => (typeof u === 'string' && /^https:\/\/image\.tmdb\.org\/t\/p\/\w+\/[\w.-]+$/.test(u) ? u : null);
  const safeUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
  const year = m => m.release_year || '';
  const stars = r => (r && r.count && r.average != null ? `<span class="mv-r" title="${r.count.toLocaleString()} votes">★ ${r.average.toFixed(1)}</span>` : '');
  const hm = n => (n ? `${Math.floor(n / 60) ? Math.floor(n / 60) + 'h ' : ''}${n % 60}m` : '');
  const ICON = {
    home: '<svg viewBox="0 0 24 24"><path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/></svg>',
    browse: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    tv: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  };
  const TYPE = { free: 'Free', free_with_ads: 'Free with ads', subscription: 'Subscription', rent: 'Rent', buy: 'Buy' };
  const regionName = r => { try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(r) || r; } catch { return r; } };
  const fmtDate = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return d; } };

  function card(m) {
    const img = safeImg(m.poster_thumb);
    return `<button class="mv-card" data-movie="${esc(m.id)}" title="${esc(m.title)}">
      <span class="mv-poster">${img ? `<img src="${img}" alt="" loading="lazy" decoding="async" width="185" height="278">` : `<span class="mv-noimg">${esc(m.title)}</span>`}</span>
      <span class="mv-ct">${esc(m.title)}</span><span class="mv-cm">${year(m)}${year(m) && stars(m.rating) ? ' · ' : ''}${stars(m.rating)}</span></button>`;
  }
  const skeleton = n => Array.from({ length: n }, () => '<span class="mv-card mv-sk"><span class="mv-poster"></span><span class="mv-ct"></span><span class="mv-cm"></span></span>').join('');
  function errorBox(e, retry) {
    const msg = notSetUp(e) ? 'Nimbus Movies isn’t set up on this server yet. The site owner needs to finish its setup.' : e.message;
    return `<div class="mv-err" role="alert"><b>${notSetUp(e) ? 'Not available yet' : 'Couldn’t load this'}</b><p>${esc(msg)}</p>${retry && !notSetUp(e) ? '<button class="mv-btn" data-retry>Try again</button>' : ''}</div>`;
  }

  /* ---------------- the app ---------------- */
  function open(body, win, arg) {
    body.innerHTML = `<div class="mv-app"><div class="mv-in">
      <nav class="mv-nav" aria-label="Nimbus Movies">
        <button data-view="home">${ICON.home}<span>Home</span></button>
        <button data-view="browse">${ICON.browse}<span>Browse</span></button>
        <button data-view="search">${ICON.search}<span>Search</span></button>
        <button data-view="watchlist">${ICON.list}<span>Watchlist</span><em class="mv-count" hidden></em></button>
        <button data-view="about" class="mv-about-btn">${ICON.info}<span>About</span></button>
      </nav>
      <main class="mv-main" tabindex="-1"></main>
    </div></div>`;
    const root = body.firstElementChild, main = root.querySelector('main');
    let view = null, history = [], ctl = null;

    const count = () => { const n = wl.all().length, c = root.querySelector('.mv-count'); c.hidden = !n; c.textContent = n; };
    const onWl = () => { count(); if (view?.name === 'watchlist') show({ name: 'watchlist' }, true); main.querySelectorAll('[data-wl]').forEach(paintWl); };
    subs.add(onWl); count();
    // Stop listening when the window closes.
    win?.cl?.push(() => { subs.delete(onWl); ctl?.abort(); });

    function show(v, replace) {
      ctl?.abort(); ctl = new AbortController();
      if (v.name !== 'movie') win?.title?.('Nimbus Movies');
      if (view && !replace) history.push({ ...view, scroll: main.scrollTop });
      view = v;
      root.querySelectorAll('.mv-nav [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === (v.name === 'movie' ? v.from : v.name)));
      main.scrollTop = 0;
      ({ home, browse, search, watchlist, about, movie })[v.name](v, ctl.signal);
    }
    function back() { const v = history.pop(); if (!v) return show({ name: 'home' }, true); const s = v.scroll; show(v, true); requestAnimationFrame(() => { main.scrollTop = s || 0; }); }
    const tab = name => { history = []; show({ name }, true); };

    /* ----- Home: trending, popular, latest ----- */
    function home() {
      main.innerHTML = `<header class="mv-head"><h1>Movies</h1><p>What people are watching this week.</p></header>
        ${['trending|Trending this week', 'popular|Popular', 'latest|New releases'].map(s => { const [k, t] = s.split('|');
          return `<section class="mv-row" data-row="${k}"><div class="mv-rh"><h2>${t}</h2></div><div class="mv-strip">${skeleton(8)}</div></section>`; }).join('')}
        ${credit()}`;
      for (const k of ['trending', 'popular', 'latest']) fillRow(main.querySelector(`[data-row="${k}"] .mv-strip`), '/' + k);
    }
    function fillRow(el, path) {
      api(path).then(b => { if (!el.isConnected) return; el.innerHTML = b.data.length ? b.data.map(card).join('') : '<p class="mv-dim">Nothing here right now.</p>'; })
        .catch(e => {
          if (e.name === 'AbortError' || !el.isConnected) return;
          // Not set up: one notice for the whole page instead of one per row.
          if (notSetUp(e)) { main.innerHTML = `<header class="mv-head"><h1>Movies</h1></header>${errorBox(e)}`; return; }
          el.classList.add('mv-strip-err');
          el.innerHTML = errorBox(e, true);
          el.querySelector('[data-retry]')?.addEventListener('click', () => { el.classList.remove('mv-strip-err'); el.innerHTML = skeleton(8); fillRow(el, path); });
        });
    }

    /* ----- Browse by genre ----- */
    function browse(v) {
      const genre = v.genre || null, sort = v.sort || 'popular';
      main.innerHTML = `<header class="mv-head"><h1>Browse</h1><p>Pick a genre.</p></header>
        <div class="mv-chips" role="listbox" aria-label="Genres"><span class="mv-dim">Loading genres…</span></div>
        <div class="mv-bar" ${genre ? '' : 'hidden'}><label>Sort <select class="mv-sel"><option value="popular">Most popular</option><option value="rating">Highest rated</option><option value="newest">Newest</option></select></label></div>
        <div class="mv-grid"></div><div class="mv-more"></div>${credit()}`;
      const chips = main.querySelector('.mv-chips'), sel = main.querySelector('.mv-sel'), grid = main.querySelector('.mv-grid');
      sel.value = sort;
      api('/genres').then(b => {
        chips.innerHTML = b.data.map(g => `<button role="option" data-genre="${esc(g.slug)}" aria-selected="${g.slug === genre}" class="${g.slug === genre ? 'on' : ''}">${esc(g.name)}</button>`).join('');
      }).catch(e => { if (e.name !== 'AbortError') { chips.innerHTML = errorBox(e, true); chips.querySelector('[data-retry]')?.addEventListener('click', () => browse(v)); } });
      chips.addEventListener('click', e => { const b = e.target.closest('[data-genre]'); if (b) show({ name: 'browse', genre: b.dataset.genre, sort: sel.value }, true); });
      sel.addEventListener('change', () => show({ name: 'browse', genre, sort: sel.value }, true));
      if (genre) paged(grid, main.querySelector('.mv-more'), p => `/discover?genre=${encodeURIComponent(genre)}&sort=${sort}&page=${p}`);
      else grid.innerHTML = '';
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
          grid.insertAdjacentHTML('beforeend', b.data.map(card).join(''));
          if (page === 1 && !b.data.length) grid.innerHTML = `<p class="mv-dim mv-wide">${esc(empty)}</p>`;
          more.innerHTML = b.meta && b.meta.page < b.meta.total_pages ? '<button class="mv-btn ghost">Load more</button>' : '';
          more.querySelector('button')?.addEventListener('click', next);
          return b;
        }).catch(e => {
          if (e.name === 'AbortError' || !grid.isConnected) return;
          page--;
          (page === 0 ? grid : more).innerHTML = errorBox(e, true);
          (page === 0 ? grid : more).querySelector('[data-retry]')?.addEventListener('click', () => { if (page === 0) grid.innerHTML = ''; more.innerHTML = ''; next(); });
        });
      };
      next();
    }

    /* ----- Search ----- */
    function search(v) {
      main.innerHTML = `<header class="mv-head"><h1>Search</h1></header>
        <form class="mv-search" role="search"><span>${ICON.search}</span><input type="search" maxlength="100" placeholder="Search for a movie" aria-label="Movie title" autocomplete="off" spellcheck="false"></form>
        <div class="mv-grid"></div><div class="mv-more"></div>${credit()}`;
      const input = main.querySelector('input'), grid = main.querySelector('.mv-grid'), more = main.querySelector('.mv-more');
      let t = null;
      const run = () => {
        const q = input.value.replace(/\s+/g, ' ').trim();
        view.q = q;
        if (q.length < 2) { grid.innerHTML = `<p class="mv-dim mv-wide">${q ? 'Keep typing…' : 'Type at least two letters of a title.'}</p>`; more.innerHTML = ''; return; }
        paged(grid, more, p => `/search?q=${encodeURIComponent(q.toLowerCase())}&page=${p}`, `No movies match “${q}”.`);
      };
      input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 400); });
      main.querySelector('form').addEventListener('submit', e => { e.preventDefault(); clearTimeout(t); run(); });
      input.value = v.q || '';
      run();
      requestAnimationFrame(() => input.focus());
    }

    /* ----- Watchlist ----- */
    function watchlist() {
      const list = wl.all();
      main.innerHTML = `<header class="mv-head"><h1>Watchlist</h1><p>${list.length ? `${list.length} movie${list.length === 1 ? '' : 's'} saved in this browser.` : 'Movies you save show up here.'}</p></header>
        ${list.length ? `<div class="mv-grid">${list.map(card).join('')}</div>` : `<div class="mv-empty">${ICON.list}<p>Open a movie and choose <b>Add to watchlist</b>.</p><button class="mv-btn" data-go="home">Find something to watch</button></div>`}`;
    }

    /* ----- About and credits ----- */
    function about() {
      main.innerHTML = `<header class="mv-head"><h1>About Nimbus Movies</h1><p>Discover movies and find out where to watch them, from the Nimbus Movies API.</p></header>
        <div class="mv-about">
          <div class="mv-credit-box"><a href="https://www.themoviedb.org/" target="_blank" rel="noopener"><img src="${TMDB_LOGO}" alt="TMDB" height="14"></a><p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p></div>
          <div class="mv-credit-box"><p>Where-to-watch data provided by <a href="https://www.justwatch.com/" target="_blank" rel="noopener">JustWatch</a>.</p></div>
          <div class="mv-credit-box"><p>Free public-domain and Creative Commons films listed from the <a href="https://archive.org/details/feature_films" target="_blank" rel="noopener">Internet Archive</a>.</p></div>
          <p class="mv-dim">Nimbus Movies tells you where a film is offered; it doesn’t host or play films. <b>Watch</b> opens the service’s official site: the film’s own page when we know it, otherwise the service’s search for the title or its home page. Your watchlist stays in this browser.</p>
          <p><a href="/movies-api/" target="_blank" rel="noopener">API documentation</a> · <a href="/movies-api/status" target="_blank" rel="noopener">API status</a></p>
        </div>`;
    }
    const credit = () => `<footer class="mv-foot"><img src="${TMDB_LOGO}" alt="TMDB" height="10" loading="lazy"> This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch data by JustWatch.</footer>`;

    /* ----- Movie details ----- */
    function movie(v, signal) {
      main.innerHTML = `<div class="mv-detail"><button class="mv-back" data-back>${ICON.back}Back</button><div class="mv-hero mv-loading"><div class="mv-hp mv-sk"><span class="mv-poster"></span></div><div class="mv-hi"><span class="mv-skl" style="width:60%"></span><span class="mv-skl" style="width:35%"></span><span class="mv-skl" style="width:90%"></span><span class="mv-skl" style="width:80%"></span></div></div></div>`;
      api('/' + v.id, { signal }).then(b => { if (view === v) renderMovie(b.data); }).catch(e => {
        if (e.name === 'AbortError' || view !== v) return;
        main.querySelector('.mv-hero').outerHTML = errorBox(e, true);
        main.querySelector('[data-retry]')?.addEventListener('click', () => show(v, true));
      });
    }
    function renderMovie(m) {
      const bd = safeImg(m.backdrop), poster = safeImg(m.poster);
      const facts = [year(m), m.content_rating ? `<span class="mv-cert" title="Rating in ${esc(m.content_rating_region || '')}">${esc(m.content_rating)}</span>` : '', hm(m.runtime), m.language ? esc(m.language.toUpperCase()) : ''].filter(Boolean);
      const regions = m.streaming?.regions_with_providers || [];
      main.innerHTML = `<div class="mv-detail">
        <div class="mv-bd" ${bd ? `style="background-image:url('${bd}')"` : ''}></div>
        <button class="mv-back" data-back>${ICON.back}Back</button>
        <div class="mv-hero">
          <div class="mv-hp"><span class="mv-poster">${poster ? `<img src="${poster}" alt="Poster for ${esc(m.title)}" decoding="async">` : `<span class="mv-noimg">${esc(m.title)}</span>`}</span></div>
          <div class="mv-hi">
            <h1>${esc(m.title)}</h1>
            ${m.original_title && m.original_title !== m.title ? `<p class="mv-dim">${esc(m.original_title)}</p>` : ''}
            <p class="mv-facts">${m.release_date ? `<span title="Release date">${esc(fmtDate(m.release_date))}</span>` : facts.shift() || ''}${facts.slice(m.release_date ? 1 : 0).map(f => `<i>·</i>${f}`).join('')}${stars(m.rating) ? `<i>·</i>${stars(m.rating)}` : ''}</p>
            ${m.genres?.length ? `<p class="mv-tags">${m.genres.map(g => `<span>${esc(g)}</span>`).join('')}</p>` : ''}
            ${m.tagline ? `<p class="mv-tagline">${esc(m.tagline)}</p>` : ''}
            <p class="mv-desc">${esc(m.description || 'No description yet.')}</p>
            ${m.director ? `<p class="mv-dir"><span>Directed by</span> ${esc((m.directors || []).map(d => d.name).join(', ') || m.director)}</p>` : ''}
            <div class="mv-acts">
              <button class="mv-btn" data-jump>${ICON.tv}Where to watch</button>
              <button class="mv-btn ghost" data-wl="${esc(m.id)}"></button>
            </div>
          </div>
        </div>
        <section class="mv-sec mv-where" id="mv-where-${esc(m.id)}">
          <div class="mv-wh">
            <h2>Where to watch</h2>
            ${regions.length > 1 || (regions.length && !regions.includes(m.streaming.region)) ? `<label class="mv-reg">Country <select class="mv-sel" data-region>${[...new Set([m.streaming.region, ...regions])].map(r => `<option value="${esc(r)}"${r === m.streaming.region ? ' selected' : ''}>${esc(regionName(r))}</option>`).join('')}</select></label>` : ''}
          </div>
          <div class="mv-wbody"></div>
          <p class="mv-note">Availability from JustWatch. Watch opens the service’s official site in a new tab. Nimbus Movies doesn’t host or play films.</p>
        </section>
        ${m.cast?.length ? `<section class="mv-sec"><h2>Cast</h2><div class="mv-cast">${m.cast.slice(0, 16).map(c => { const p = safeImg(c.photo);
          return `<div class="mv-person"><span class="mv-ph">${p ? `<img src="${p}" alt="" loading="lazy" decoding="async">` : `<span>${esc(c.name.split(' ').map(w => w[0]).slice(0, 2).join(''))}</span>`}</span><b>${esc(c.name)}</b><small>${esc(c.character || '')}</small></div>`; }).join('')}</div></section>` : ''}
        ${credit()}
      </div>`;
      const wlBtn = main.querySelector('[data-wl]');
      paintWl(wlBtn);
      wlBtn.addEventListener('click', () => { wl.toggle(m); });
      const where = main.querySelector('.mv-where');
      main.querySelector('[data-jump]').addEventListener('click', () => where.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      renderWhere(where.querySelector('.mv-wbody'), m.sources || [], m.streaming?.region, regions);
      main.querySelector('[data-region]')?.addEventListener('change', e => {
        const body = where.querySelector('.mv-wbody'), reg = e.target.value;
        body.innerHTML = '<p class="mv-dim">Loading…</p>';
        api(`/${m.id}/sources?region=${encodeURIComponent(reg)}`).then(b => { if (body.isConnected) renderWhere(body, b.data.sources, reg, regions); })
          .catch(err => { if (body.isConnected) body.innerHTML = errorBox(err); });
      });
      win?.title?.(`${m.title} · Nimbus Movies`);
    }

    // Where to watch: filter by how it's offered, one row per service, Watch button to its official site.
    const GROUPS = { all: () => true, stream: s => s.offers.some(o => ['free', 'free_with_ads', 'subscription'].includes(o)), rent: s => s.offers.includes('rent'), buy: s => s.offers.includes('buy') };
    function renderWhere(body, sources, region, regions) {
      if (!sources.length) {
        const others = (regions || []).filter(r => r !== region).length;
        body.innerHTML = `<div class="mv-none"><b>Not available to stream, rent or buy in ${esc(regionName(region))} right now.</b>${others ? `<p>It’s offered in ${others} other countr${others === 1 ? 'y' : 'ies'}; choose one above to see where.</p>` : '<p>No service we know of offers it yet.</p>'}</div>`;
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
      };
      draw();
    }
    function sourceRow(s) {
      const logo = safeImg(s.logo), url = safeUrl(s.url);
      const hint = s.url_type === 'title' ? 'Opens the film’s page' : s.url_type === 'search' ? `Opens ${s.provider} search` : `Opens ${s.provider}`;
      return `<div class="mv-s">
        <span class="mv-sl">${logo ? `<img src="${logo}" alt="" loading="lazy">` : esc((s.provider || '?')[0])}</span>
        <span class="mv-sn"><b>${esc(s.provider)}</b><span class="mv-offers">${(s.offers || []).map(o => `<em data-o="${esc(o)}">${esc(TYPE[o] || o)}</em>`).join('')}${s.license ? '<em>Public domain / CC</em>' : ''}</span></span>
        ${url ? `<a class="mv-btn sm mv-watch" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(hint)}">Watch${ICON.ext}</a>` : `<span class="mv-noact" title="We don’t have an official web address for this service">In the ${esc(s.provider)} app</span>`}
      </div>`;
    }
    function paintWl(b) {
      if (!b) return;
      const on = wl.has(b.dataset.wl);
      b.classList.toggle('on', on);
      b.innerHTML = on ? '✓ In your watchlist' : '+ Add to watchlist';
      b.setAttribute('aria-pressed', on);
    }

    /* ----- events ----- */
    root.addEventListener('click', e => {
      const t = e.target;
      const nav = t.closest('.mv-nav [data-view]'); if (nav) return tab(nav.dataset.view);
      const go = t.closest('[data-go]'); if (go) return tab(go.dataset.go);
      if (t.closest('[data-back]')) return back();
      const c = t.closest('[data-movie]'); if (c) return show({ name: 'movie', id: c.dataset.movie, from: view.name === 'movie' ? view.from : view.name });
    });
    // A poster or photo that fails to load shows the title (or nothing) instead of a broken image.
    root.addEventListener('error', e => {
      const img = e.target;
      if (img.tagName !== 'IMG') return;
      const card = img.closest('[data-movie]'), poster = img.closest('.mv-poster');
      if (poster) poster.innerHTML = `<span class="mv-noimg">${esc(card?.title || img.alt.replace(/^Poster for /, '') || '')}</span>`;
      else img.remove();
    }, true);
    root.addEventListener('keydown', e => { if (e.key === 'Escape' && view?.name === 'movie') { e.stopPropagation(); back(); } });

    const startOf = a => (typeof a === 'string' && /^\d{1,9}$/.test(a) ? { name: 'movie', id: a, from: 'home' } : { name: ['browse', 'search', 'watchlist', 'about'].includes(a) ? a : 'home' });
    // Opening the app again while it's open (it's single-window) jumps to what was asked for.
    if (win) win.arg = a => { if (a) { const v = startOf(a); v.name === 'movie' ? show(v) : tab(v.name); } };
    show(startOf(arg), true);
  }
  return { movies: open };
}

function injectCSS() {
  if (document.getElementById('mv-css')) return;
  const s = document.createElement('style');
  s.id = 'mv-css';
  s.textContent = `
.mv-app{--mvbg:#11131d;--mvs:#181b27;--mvs2:#1f2331;--mvl:rgba(255,255,255,.08);--mvr:#e11d48;height:100%;min-height:0;background:var(--mvbg);color:var(--tx);font:14px/1.5 var(--f);white-space:normal;text-align:left;container-type:inline-size}
.mv-app *{box-sizing:border-box}
.mv-in{display:flex;height:100%;min-height:0}
.mv-app svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.mv-nav{display:flex;flex-direction:column;gap:2px;width:178px;flex:none;padding:14px 10px;border-right:1px solid var(--mvl);background:linear-gradient(var(--mvs),var(--mvs)),#181b27}
.mv-nav button{position:relative;display:flex;align-items:center;gap:11px;height:38px;padding:0 12px;border:0;border-radius:9px;background:none;color:var(--mu);font:inherit;cursor:pointer;text-align:left;transition:background .15s,color .15s}
.mv-nav button:hover{background:var(--hov);color:var(--tx)}
.mv-nav button.on{background:rgba(225,29,72,.14);color:#fff}
.mv-nav button.on svg{color:#fb7185}
.mv-nav .mv-about-btn{margin-top:auto}
.mv-count{margin-left:auto;min-width:20px;padding:0 6px;border-radius:10px;background:var(--hov2);color:var(--tx);font:600 11px/20px var(--f);text-align:center;font-style:normal}
.mv-main{flex:1;min-width:0;overflow:auto;padding:22px 26px 28px;scroll-behavior:smooth;outline:0}
.mv-head{margin:0 0 18px}.mv-head h1{margin:0;font-size:24px;font-weight:650;letter-spacing:-.02em}.mv-head p{margin:2px 0 0;color:var(--mu)}
.mv-row{margin:0 0 22px}.mv-rh h2{margin:0 0 10px;font-size:16px;font-weight:600}
.mv-strip{display:grid;grid-auto-flow:column;grid-auto-columns:138px;gap:14px;overflow-x:auto;padding:2px 2px 10px;scroll-snap-type:x proximity;scrollbar-width:thin}
.mv-strip>*{scroll-snap-align:start}
.mv-strip.mv-strip-err{display:block}
.mv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(138px,1fr));gap:18px 14px}
.mv-wide{grid-column:1/-1}
.mv-card{display:flex;flex-direction:column;gap:2px;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.mv-poster{position:relative;display:block;aspect-ratio:2/3;border-radius:10px;overflow:hidden;background:var(--mvs2);box-shadow:0 0 0 1px var(--mvl);transition:transform .18s ease,box-shadow .18s ease}
.mv-poster img{display:block;width:100%;height:100%;object-fit:cover}
.mv-card:hover .mv-poster,.mv-card:focus-visible .mv-poster{transform:translateY(-3px);box-shadow:0 0 0 1px rgba(255,255,255,.2),0 10px 24px rgba(0,0,0,.45)}
.mv-card:focus-visible{outline:0}.mv-card:focus-visible .mv-poster{box-shadow:0 0 0 2px #fb7185}
.mv-noimg{display:grid;place-items:center;height:100%;padding:10px;color:var(--mu);font-size:13px;font-weight:600;text-align:center}
.mv-ct{margin-top:6px;overflow:hidden;font-weight:550;white-space:nowrap;text-overflow:ellipsis}
.mv-cm{color:var(--dim);font-size:12.5px}
.mv-r{color:#fbbf24}
.mv-sk .mv-poster,.mv-sk .mv-ct,.mv-sk .mv-cm,.mv-skl{background:linear-gradient(90deg,var(--mvs2) 0,#272b3a 40%,var(--mvs2) 80%);background-size:300% 100%;animation:mvsh 1.3s linear infinite;border-radius:6px}
.mv-sk .mv-ct{height:13px;width:80%}.mv-sk .mv-cm{height:11px;width:45%;margin-top:4px}
.mv-skl{display:block;height:14px;margin:0 0 12px}
@keyframes mvsh{to{background-position:-150% 0}}
.mv-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
.mv-chips button{height:32px;padding:0 14px;border:1px solid var(--line2);border-radius:16px;background:none;color:var(--tx);font:inherit;font-size:13px;cursor:pointer;transition:background .15s,border-color .15s}
.mv-chips button:hover{background:var(--hov)}
.mv-chips button.on{background:var(--mvr);border-color:var(--mvr);color:#fff}
.mv-bar{display:flex;justify-content:flex-end;margin:-4px 0 14px;color:var(--mu);font-size:13px}
.mv-sel{margin-left:6px;height:30px;padding:0 8px;border:1px solid var(--line2);border-radius:8px;background:var(--mvs2);color:var(--tx);font:inherit}
.mv-more{display:flex;justify-content:center;margin:20px 0 0}
.mv-search{display:flex;align-items:center;gap:10px;height:46px;margin:0 0 20px;padding:0 16px;border:1px solid var(--line2);border-radius:23px;background:var(--mvs)}
.mv-search:focus-within{border-color:#fb7185}
.mv-search span{color:var(--mu);display:flex}
.mv-search input{flex:1;min-width:0;height:100%;border:0;background:none;color:var(--tx);font:inherit;font-size:15px;outline:0}
.mv-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:38px;padding:0 18px;border:0;border-radius:9px;background:var(--mvr);color:#fff;font:600 14px var(--f);cursor:pointer;text-decoration:none;white-space:nowrap;transition:filter .15s,background .15s}
.mv-btn:hover{filter:brightness(1.1);text-decoration:none}
.mv-btn.ghost{background:var(--hov);color:var(--tx);box-shadow:inset 0 0 0 1px var(--line2)}
.mv-btn.ghost:hover{background:var(--hov2)}
.mv-btn.ghost.on{color:#86efac}
.mv-btn.sm{height:32px;padding:0 12px;font-size:13px}
.mv-btn svg{width:16px;height:16px}
.mv-dim{color:var(--mu)}
.mv-err{grid-column:1/-1;padding:18px 20px;border:1px solid rgba(244,63,94,.3);border-radius:12px;background:rgba(244,63,94,.07)}
.mv-err b{display:block}.mv-err p{margin:2px 0 10px;color:var(--mu)}
.mv-empty{display:grid;justify-items:center;gap:6px;padding:50px 20px;color:var(--mu);text-align:center}
.mv-empty svg{width:40px;height:40px;stroke-width:1.4}
.mv-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:26px;padding-top:14px;border-top:1px solid var(--mvl);color:var(--dim);font-size:11.5px}
.mv-foot img{height:10px;width:auto}
.mv-about{display:grid;gap:12px;max-width:620px}
.mv-credit-box{padding:14px 16px;border:1px solid var(--mvl);border-radius:12px;background:var(--mvs)}
.mv-credit-box p{margin:6px 0 0}.mv-credit-box p:first-child{margin:0}
.mv-app a{color:#93c5fd}
/* details */
.mv-detail{position:relative;margin:-22px -26px 0;padding:22px 26px 0;animation:mvin .25s ease}
@keyframes mvin{from{opacity:0;transform:translateY(6px)}}
.mv-bd{position:absolute;inset:0 0 auto;height:360px;background:center 25%/cover no-repeat;opacity:.32;-webkit-mask-image:linear-gradient(#000 30%,transparent);mask-image:linear-gradient(#000 30%,transparent);pointer-events:none}
.mv-back{position:relative;display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 12px 0 6px;margin:0 0 16px;border:0;border-radius:8px;background:rgba(0,0,0,.35);color:var(--tx);font:inherit;cursor:pointer;backdrop-filter:blur(6px)}
.mv-back:hover{background:rgba(0,0,0,.55)}
.mv-hero{position:relative;display:grid;grid-template-columns:200px minmax(0,1fr);gap:26px;align-items:start}
.mv-hp .mv-poster{box-shadow:0 0 0 1px var(--mvl),0 16px 40px rgba(0,0,0,.5)}
.mv-hi h1{margin:4px 0 2px;font-size:28px;line-height:1.15;font-weight:700;letter-spacing:-.02em}
.mv-facts{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0;color:var(--mu)}
.mv-facts i{font-style:normal;color:var(--dim)}
.mv-cert{padding:0 6px;border:1px solid var(--line2);border-radius:4px;font-size:12px;line-height:18px}
.mv-tags{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.mv-tags span{padding:2px 10px;border-radius:12px;background:var(--hov);font-size:12.5px}
.mv-tagline{margin:12px 0 4px;color:var(--mu);font-style:italic}
.mv-desc{margin:8px 0;max-width:68ch;color:#d5d9e6}
.mv-dir{margin:10px 0}.mv-dir span{color:var(--mu)}
.mv-acts{display:flex;flex-wrap:wrap;gap:10px;margin:18px 0 0}
.mv-sec{margin:28px 0 0}.mv-sec h2{margin:0 0 12px;font-size:17px;font-weight:600}.mv-sec h2 .mv-dim{font-weight:400;font-size:14px}
.mv-src{display:grid;gap:8px}
.mv-s{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--mvl);border-radius:12px;background:var(--mvs)}
.mv-sl{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:9px;overflow:hidden;background:var(--mvs2);font-weight:700}
.mv-sl img{width:100%;height:100%;object-fit:cover}
.mv-sn{flex:1;min-width:0;display:flex;flex-direction:column}.mv-sn small{color:var(--mu)}
.mv-note{margin:10px 0 0;color:var(--dim);font-size:12.5px}
.mv-wh{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px}.mv-wh h2{margin:0}
.mv-reg{margin-left:auto;color:var(--mu);font-size:13px}
.mv-where{scroll-margin-top:12px}
.mv-tabs{display:flex;gap:6px;margin:0 0 12px;flex-wrap:wrap}
.mv-tabs button{height:30px;padding:0 12px;border:1px solid var(--line2);border-radius:15px;background:none;color:var(--tx);font:inherit;font-size:13px;cursor:pointer}
.mv-tabs button span{color:var(--dim);margin-left:2px}
.mv-tabs button:hover{background:var(--hov)}
.mv-tabs button.on{background:var(--tx);border-color:var(--tx);color:#11131d}.mv-tabs button.on span{color:#55596b}
.mv-offers{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
.mv-offers em{padding:0 7px;border-radius:5px;background:var(--hov);color:var(--mu);font:500 11.5px/19px var(--f);font-style:normal}
.mv-offers em[data-o=free],.mv-offers em[data-o=free_with_ads]{background:rgba(52,211,153,.14);color:#6ee7b7}
.mv-offers em[data-o=subscription]{background:rgba(96,165,250,.14);color:#93c5fd}
.mv-watch{min-width:92px}
.mv-noact{color:var(--dim);font-size:12.5px;white-space:nowrap}
.mv-showall{margin-top:10px}
.mv-none{padding:16px 18px;border:1px dashed var(--line2);border-radius:12px}.mv-none p{margin:4px 0 0;color:var(--mu)}
.mv-cast{display:grid;grid-auto-flow:column;grid-auto-columns:104px;gap:14px;overflow-x:auto;padding:0 0 8px;scrollbar-width:thin}
.mv-person{display:flex;flex-direction:column;align-items:center;text-align:center;font-size:13px}
.mv-ph{display:grid;place-items:center;width:84px;height:84px;margin:0 0 6px;border-radius:50%;overflow:hidden;background:var(--mvs2);color:var(--mu);font-weight:700}
.mv-ph img{width:100%;height:100%;object-fit:cover}
.mv-person b{font-weight:550;line-height:1.3}.mv-person small{color:var(--dim);line-height:1.3}
@container (max-width:680px){
 .mv-in{flex-direction:column}
 .mv-nav{flex-direction:row;width:auto;padding:6px;border-right:0;border-bottom:1px solid var(--mvl);overflow-x:auto}
 .mv-nav button{flex:1;justify-content:center;gap:6px;padding:0 8px;font-size:13px}
 .mv-nav .mv-about-btn{margin-top:0}
 .mv-nav button span{display:none}.mv-nav button.on span{display:inline}
 .mv-count{position:absolute;top:2px;right:4px;margin:0}
 .mv-main{padding:16px 14px 22px}
 .mv-detail{margin:-16px -14px 0;padding:16px 14px 0}
 .mv-strip{grid-auto-columns:116px;gap:10px}
 .mv-grid{grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:14px 10px}
 .mv-hero{grid-template-columns:110px minmax(0,1fr);gap:14px}
 .mv-hi h1{font-size:21px}
 .mv-s{flex-wrap:wrap}.mv-s .mv-btn{flex:1}
}
@media (prefers-reduced-motion:reduce){.mv-app *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;
  document.head.appendChild(s);
}
