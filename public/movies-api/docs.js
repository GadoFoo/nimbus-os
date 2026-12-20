// Nimbus Movies API docs and status pages: live status, and the "Try it" box (same-origin /api/movies paths only).
(() => {
  const $ = s => document.querySelector(s);
  const LABEL = { operational: 'Operational', degraded: 'Degraded: serving cached data', not_configured: 'Not set up yet', down: 'Down', error: 'Unreachable' };
  const base = $('#base');
  if (base) base.textContent = location.origin + '/api/movies';

  async function health() {
    try {
      const r = await fetch('/api/movies/health', { cache: 'no-store' });
      const b = await r.json();
      if (b && b.success) return b.data;
      return { status: 'error', message: b?.error?.message || `HTTP ${r.status}` };
    } catch { return { status: 'error', message: 'The API didn’t answer.' }; }
  }

  // Docs page: status pill.
  const pill = $('#pill');
  if (pill) health().then(h => { pill.dataset.s = h.status; pill.lastElementChild.textContent = LABEL[h.status] || h.status; pill.title = h.message || ''; });

  // Docs page: Try it.
  const f = $('#tryf');
  if (f) f.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('#out'), raw = $('#tryq').value.trim();
    let u;
    try { u = new URL(raw, location.origin); } catch { u = null; }
    if (!u || u.origin !== location.origin || !/^\/api\/movies(\/|$)/.test(u.pathname)) { out.textContent = 'Enter a path that starts with /api/movies'; return; }
    out.textContent = 'Loading…';
    const t = performance.now();
    try {
      const r = await fetch(u.pathname + u.search);
      const text = await r.text();
      let body = text;
      try { body = JSON.stringify(JSON.parse(text), null, 2); } catch {}
      out.textContent = `HTTP ${r.status} · ${Math.round(performance.now() - t)} ms · cache: ${r.headers.get('x-cache') || '—'}\n\n${body}`;
    } catch { out.textContent = 'The request failed. Check your connection.'; }
  });

  // Status page.
  const hero = $('#hero');
  if (!hero) return;
  const SUB = {
    operational: 'All systems are working.',
    error: 'The Nimbus Movies API or the Internet Archive didn’t answer. Films already cached may still load.',
  };
  const row = (name, s, right) => `<div class="st" data-s="${s}"><i></i><b>${name}</b><span>${right}</span></div>`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let timer;
  async function refresh() {
    const btn = $('#refresh'); btn.disabled = true;
    const h = await health();
    hero.dataset.s = h.status;
    $('#h-title').textContent = LABEL[h.status] || h.status;
    $('#h-sub').textContent = SUB[h.status] || h.message || '';
    $('#checks').innerHTML = h.status !== 'operational' ? row('Nimbus Movies API', 'down', esc(h.message || 'No answer')) : [
      row('API', 'ok', `v${esc(h.version)}`),
      row(`Film source: ${esc(h.provider)}`, 'ok', `answered in ${h.latency_ms} ms`),
      row('Classics library', 'ok', `${Number(h.library_size).toLocaleString()} public-domain films`),
      h.modern && (h.modern.films
        ? row('Modern library', 'ok', `${Number(h.modern.films).toLocaleString()} films from ${h.modern.channels} studio channels${h.modern.updated ? `, updated ${esc(new Date(h.modern.updated).toLocaleDateString())}` : ''}`)
        : row('Modern library', 'down', 'Catalog unavailable')),
    ].filter(Boolean).join('');
    $('#h-time').textContent = 'Checked ' + new Date().toLocaleTimeString();
    btn.disabled = false;
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(refresh, 60000);
  }
  $('#refresh').addEventListener('click', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); else clearTimeout(timer); });
  refresh();
})();
