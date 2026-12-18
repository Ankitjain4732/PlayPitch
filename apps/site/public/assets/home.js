// Fills the static homepage: site name, who is signed in, live and upcoming matches, games. Runs the one login form.
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-IN');

  async function get(url) { const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) throw new Error(r.status); return r.json(); }

  get('/api/public/whoami').then((d) => {
    document.querySelectorAll('[data-site-name]').forEach((el) => { el.textContent = d.site_name; });
    document.title = document.title.replace('PlayPitch', d.site_name);
    if (d.logo_url) { const m = $('.brand .mark'); if (m) { const i = new Image(); i.src = d.logo_url; i.alt = ''; m.replaceWith(i); } }
    if (d.user) {
      $('#login-btn').hidden = true;
      const u = $('#user'); u.hidden = false;
      u.querySelector('.name').textContent = d.user.name;
      const bal = u.querySelector('.bal');
      if (d.user.kind === 'player') bal.textContent = `${fmt(d.user.balance)} ${d.credit_label}`; else bal.hidden = true;
      u.querySelector('a').href = d.user.href;
      u.querySelector('a').textContent = d.user.kind === 'player' ? 'My account' : 'Admin';
      $('#hero-login').textContent = d.user.kind === 'player' ? 'My account' : 'Go to admin';
      $('#hero-login').onclick = () => { location.href = d.user.href; };
    }
  }).catch(() => {});

  get('/api/public/events').then(({ events }) => {
    const box = $('#matches');
    if (!events.length) { box.innerHTML = '<p class="small">No live or upcoming matches right now. Check back soon.</p>'; return; }
    box.innerHTML = events.map((e) => {
      const when = e.status === 'live' ? '<span class="live">Live</span>'
        : new Date(e.start_at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const sc = e.score ? `<div class="score">${esc(e.score.team)} ${e.score.runs}/${e.score.wickets} (${e.score.overs} ov)</div>` : '';
      return `<article class="match"><div class="meta"><span>${esc(e.game_type)} · ${esc(e.game)}</span><span>${when}</span></div>
        <div class="teams">${esc(e.team_a && e.team_b ? `${e.team_a} v ${e.team_b}` : e.title)}</div>${sc}</article>`;
    }).join('');
  }).catch(() => { $('#matches').innerHTML = '<p class="small">Matches could not be loaded.</p>'; });

  get('/api/public/games').then(({ games }) => {
    $('#games').innerHTML = games.map((g) => `<span class="chip">${esc(g.type_name)} · ${esc(g.name)}</span>`).join('');
  }).catch(() => {});

  // ---- one Login button, one form, for staff and players ----
  const dlg = $('#login'); const form = $('#login-form'); const err = $('#login-err');
  const open = () => { err.hidden = true; dlg.showModal(); form.email.focus(); };
  $('#login-btn').addEventListener('click', open);
  $('#hero-login').addEventListener('click', open);
  $('#login-close').addEventListener('click', () => dlg.close());
  if (location.hash === '#login') open();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true; err.hidden = true;
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ email: form.email.value, password: form.password.value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not sign in.');
      location.href = d.redirect;
    } catch (e) { err.textContent = e.message; err.hidden = false; } finally { btn.disabled = false; }
  });
})();
