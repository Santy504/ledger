// Catering Ledger – iPhone app runtime.
// The Ledger page was written for claude.ai, where `window.claude.use(name)` hands it saved data,
// Claude, voice and Zoho Books. This file gives it the same pieces from your own Supabase project:
//   db          → table ledger_docs (shared by everyone listed in ledger_members), with an offline copy
//   sample      → Edge Function "ledger-ai" (Claude, with your Anthropic key)
//   mcp         → Edge Function "ledger-zoho" (Zoho Books API, with your Zoho connection)
//   dictation   → the browser's speech recognition
//   tts         → the browser's speech synthesis
//   downloads   → the iPhone share sheet (Save to Files, WhatsApp, Print…)
(() => {
  'use strict';
  const W = window, D = document, CFG = W.LEDGER_CONFIG || {};
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const err = (code, message, extra) => Object.assign(new Error(message || code), { code }, extra || {});
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  function merge(a, b) { if (!isObj(a) || !isObj(b)) return clone(b); const r = { ...a }; for (const k of Object.keys(b)) r[k] = merge(a[k], b[k]); return r; }
  const netErr = e => !e || /fetch|network|load failed|offline|timed? ?out|aborted/i.test(String(e.message || e.name || e)) || e.name === 'FunctionsFetchError' || e.name === 'FunctionsRelayError';

  let sb = null, user = null, role = null, readyResolve;
  const ready = new Promise(r => (readyResolve = r));

  /* ======================= tiny IndexedDB key-value store ======================= */
  const idb = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      if (!W.indexedDB) return rej(new Error('no indexedDB'));
      const r = indexedDB.open('ledger-app', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const run = (mode, fn) => open().then(db => new Promise((res, rej) => { const t = db.transaction('kv', mode), s = t.objectStore('kv'); const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }));
    return { get: k => run('readonly', s => s.get(k)).catch(() => undefined), set: (k, v) => run('readwrite', s => s.put(v, k)).catch(() => {}), del: k => run('readwrite', s => s.delete(k)).catch(() => {}) };
  })();

  /* ======================= styles for the sign-in screen and small notices ======================= */
  const css = D.createElement('style');
  css.textContent = `
#rtAuth{position:fixed;inset:0;z-index:100;background:var(--bg,#F3F5F8);color:var(--ink,#17202C);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:calc(48px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom));font-family:var(--f-body,system-ui,sans-serif)}
#rtAuth[hidden]{display:none!important}
#rtAuth .box{width:100%;max-width:400px;display:grid;gap:14px}
#rtAuth .brand{display:flex;gap:12px;align-items:center;margin-bottom:6px}
#rtAuth .brand img{width:52px;height:52px;border-radius:14px}
#rtAuth h1{font:700 24px/1.15 var(--f-display,system-ui,sans-serif);margin:0}
#rtAuth .sub{color:var(--muted,#5A6576);font-size:15px;margin:2px 0 0}
#rtAuth .card{background:var(--surface,#fff);border:1px solid var(--line,#D8DEE6);border-radius:16px;padding:18px;display:grid;gap:12px}
#rtAuth label{display:grid;gap:6px;font-size:14px;font-weight:500;color:var(--muted,#5A6576)}
#rtAuth input{font:16px var(--f-body,system-ui,sans-serif);padding:12px 14px;border:1px solid var(--line,#D8DEE6);border-radius:10px;background:var(--surface,#fff);color:var(--ink,#17202C);min-height:48px;width:100%}
#rtAuth input:focus{outline:2px solid var(--accent,#1D4C8A);outline-offset:1px}
#rtAuth .go{min-height:50px;border:0;border-radius:12px;background:var(--accent,#1D4C8A);color:var(--accent-ink,#fff);font:600 16px var(--f-body,system-ui,sans-serif);cursor:pointer}
#rtAuth .go:disabled{opacity:.6}
#rtAuth .alt{background:none;border:0;color:var(--accent,#1D4C8A);font:500 15px var(--f-body,system-ui,sans-serif);padding:8px 0;cursor:pointer;text-align:left}
#rtAuth .rt-tabs{display:grid;grid-template-columns:1fr 1fr;background:var(--sunk,#E9EDF2);border-radius:12px;padding:4px}
#rtAuth .rt-tabs button{border:0;background:none;min-height:42px;border-radius:9px;font:600 15px var(--f-body,system-ui,sans-serif);color:var(--muted,#5A6576);cursor:pointer}
#rtAuth .rt-tabs button[aria-pressed=true]{background:var(--surface,#fff);color:var(--ink,#17202C);box-shadow:0 1px 3px rgba(0,0,0,.08)}
#rtAuth .msg{font-size:14.5px;line-height:1.45;color:var(--bad,#B03329);min-height:1px}
#rtAuth .msg.ok{color:var(--good,#1C774A)}
#rtAuth .note{font-size:13.5px;line-height:1.5;color:var(--muted,#5A6576)}
#rtAuth code{font:13px var(--f-mono,ui-monospace,monospace);background:var(--sunk,#E9EDF2);padding:2px 5px;border-radius:5px;word-break:break-all}
#rtAuth .spin{width:28px;height:28px;border:3px solid var(--line,#D8DEE6);border-top-color:var(--accent,#1D4C8A);border-radius:50%;animation:rtSpin .8s linear infinite;margin:30px auto}
@keyframes rtSpin{to{transform:rotate(360deg)}}
#rtNote{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(150px + env(safe-area-inset-bottom));z-index:60;max-width:min(92vw,460px);background:var(--ink,#17202C);color:var(--bg,#fff);padding:10px 14px;border-radius:12px;font:14px/1.4 var(--f-body,system-ui,sans-serif);box-shadow:0 6px 20px rgba(0,0,0,.25)}
#rtNote[hidden]{display:none!important}
.rt-acct .row2{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between}
.rt-acct ul{margin:8px 0 0;padding:0;list-style:none;display:grid;gap:6px}
.rt-acct li{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:14px}
.rt-acct input{font:16px var(--f-body,system-ui,sans-serif);padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);min-height:44px;flex:1;min-width:0}
@media (prefers-reduced-motion:reduce){#rtAuth .spin{animation-duration:3s}}`;
  D.head.appendChild(css);

  let noteT = null;
  function note(msg, ms = 4200) { let n = D.getElementById('rtNote'); if (!n) { n = D.createElement('div'); n.id = 'rtNote'; n.setAttribute('role', 'status'); D.body.appendChild(n); } n.textContent = msg; n.hidden = false; clearTimeout(noteT); noteT = setTimeout(() => { n.hidden = true; }, ms); }

  /* ======================= sign-in screen ======================= */
  let authMode = '';
  const ICON = 'icon-192.png';
  function authBox(inner) { return `<div class="box"><div class="brand"><img src="${ICON}" alt=""><div><h1>Catering Ledger</h1><p class="sub">${esc((W.LEDGER_CONFIG && W.LEDGER_CONFIG.business) || 'Your books, on your phone')}</p></div></div>${inner}</div>`; }
  function showAuth(mode, msg, ok) {
    authMode = mode;
    let A = D.getElementById('rtAuth');
    if (!A) { A = D.createElement('div'); A.id = 'rtAuth'; A.setAttribute('role', 'dialog'); A.setAttribute('aria-modal', 'true'); A.setAttribute('aria-label', 'Sign in'); D.body.appendChild(A); }
    A.hidden = false;
    const m = `<div class="msg${ok ? ' ok' : ''}" id="rtMsg" role="alert">${esc(msg || '')}</div>`;
    if (mode === 'loading') A.innerHTML = authBox(`<div class="spin" aria-label="Loading"></div>${m}`);
    else if (mode === 'setup') A.innerHTML = authBox(`<div class="card"><b>One step left</b><p class="note">Open <code>config.js</code> and paste your Supabase Project URL and publishable key (README step 2), then upload the files again.</p></div>`);
    else if (mode === 'denied') A.innerHTML = authBox(`<div class="card"><b>Not on the team yet</b><p class="note">You are signed in as <b>${esc(user0 && user0.email)}</b>, but this email is not allowed into these books. Ask the owner to add it in Setup › Business › Team (or README step 3).</p>${m}<button class="go" data-rt="recheck">Check again</button><button class="alt" data-rt="out">Sign out</button></div>`);
    else if (mode === 'nodb') A.innerHTML = authBox(`<div class="card"><b>The database isn't set up yet</b><p class="note">In Supabase › SQL Editor, run <code>setup.sql</code> from this app's folder (README step 3), then tap Check again.</p>${m}<button class="go" data-rt="recheck">Check again</button><button class="alt" data-rt="out">Sign out</button></div>`);
    else if (mode === 'forgot') A.innerHTML = authBox(`<div class="card"><b>Reset your password</b><label>Email<input id="rtE" type="email" autocomplete="email" inputmode="email" autocapitalize="off"></label>${m}<button class="go" data-rt="forgot">Send reset link</button><button class="alt" data-rt="tab" data-k="in">Back to sign in</button></div>`);
    else if (mode === 'recover') A.innerHTML = authBox(`<div class="card"><b>Choose a new password</b><label>New password<input id="rtP" type="password" autocomplete="new-password" minlength="8"></label>${m}<button class="go" data-rt="recover">Save password</button></div>`);
    else {
      const up = mode === 'up';
      A.innerHTML = authBox(`<div class="rt-tabs" role="group" aria-label="Sign in or create account"><button data-rt="tab" data-k="in" aria-pressed="${!up}">Sign in</button><button data-rt="tab" data-k="up" aria-pressed="${up}">Create account</button></div>
<div class="card"><label>Email<input id="rtE" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false"></label>
<label>Password<input id="rtP" type="password" autocomplete="${up ? 'new-password' : 'current-password'}"></label>${m}
<button class="go" data-rt="${up ? 'up' : 'in'}">${up ? 'Create account' : 'Sign in'}</button>${up ? '<p class="note">Use at least 8 characters. We email you a link to confirm the address.</p>' : '<button class="alt" data-rt="tab" data-k="forgot">Forgot password?</button>'}</div>
<p class="note">Same login as Money Master if both use the same Supabase project. Your books are shared only with the people the owner adds.</p>`);
    }
    const e = D.getElementById('rtE'); if (e && !e.value) e.value = lastEmail;
  }
  function hideAuth() { const A = D.getElementById('rtAuth'); if (A) { A.hidden = true; A.innerHTML = ''; } authMode = ''; }
  const amsg = (t, ok) => { const e = D.getElementById('rtMsg'); if (e) { e.textContent = t; e.className = 'msg' + (ok ? ' ok' : ''); } };
  function nice(e) {
    const m = String((e && e.message) || e || '');
    if (/invalid login/i.test(m)) return 'Wrong email or password.';
    if (/not confirmed/i.test(m)) return 'Please confirm your email first: tap the link we sent you.';
    if (/already registered|already been registered/i.test(m)) return 'That email already has an account. Sign in instead.';
    if (/password/i.test(m) && /(6|8|short|weak)/i.test(m)) return 'Choose a longer, stronger password.';
    if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
    if (netErr(e)) return "Can't reach the server. Check your internet.";
    return m || 'Something went wrong. Try again.';
  }
  let lastEmail = '', user0 = null;
  async function authAct(a, k) {
    if (a === 'tab') { const em = (D.getElementById('rtE') || {}).value; if (em) lastEmail = em; showAuth(k); return; }
    if (a === 'out') { await sb.auth.signOut().catch(() => {}); user0 = null; showAuth('in'); return; }
    if (a === 'recheck') { if (user0) { const u = user0; user0 = null; enter(u); } return; }
    const em = ((D.getElementById('rtE') || {}).value || '').trim(), pw = (D.getElementById('rtP') || {}).value || '';
    if (em) lastEmail = em;
    if (a === 'recover') { if (pw.length < 8) return amsg('Use at least 8 characters.'); amsg('Saving…', true); const { data, error } = await sb.auth.updateUser({ password: pw }); if (error) return amsg(nice(error)); authMode = ''; if (data && data.user) enter(data.user); return; }
    if (!/\S+@\S+\.\S+/.test(em)) return amsg('Enter a valid email.');
    if (a === 'forgot') { amsg('Sending…', true); const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname }); amsg(error ? nice(error) : 'If that email has an account, a reset link is on its way. Open it on this phone.', !error); return; }
    if (a === 'in') { if (!pw) return amsg('Enter your password.'); amsg('Signing in…', true); const { error } = await sb.auth.signInWithPassword({ email: em, password: pw }); if (error) amsg(nice(error)); return; }
    if (a === 'up') { if (pw.length < 8) return amsg('Use at least 8 characters for your password.'); amsg('Creating your account…', true);
      const { data, error } = await sb.auth.signUp({ email: em, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) return amsg(nice(error)); if (data && data.session) return; showAuth('in', 'Account created. Tap the link in the email we sent, then sign in here.', true); }
  }
  D.addEventListener('click', e => { const b = e.target.closest('#rtAuth [data-rt]'); if (!b) return; e.preventDefault(); const was = b.disabled; b.disabled = true; Promise.resolve(authAct(b.dataset.rt, b.dataset.k)).finally(() => { if (b.isConnected) b.disabled = was; }); });
  D.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest && e.target.closest('#rtAuth')) { const g = D.querySelector('#rtAuth .go'); if (g) { e.preventDefault(); g.click(); } } });

  /* ======================= start-up ======================= */
  async function boot() {
    const url = String(CFG.url || '').trim(), key = String(CFG.key || '').trim();
    if (!W.supabase) { showAuth('in', "Couldn't load sign-in. Check your internet and reopen the app."); return; }
    if (!/^https:\/\//.test(url) || key.length < 20) { showAuth('setup'); return; }
    sb = W.supabase.createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } });
    sb.auth.onAuthStateChange((ev, s) => setTimeout(() => {
      if (ev === 'PASSWORD_RECOVERY') { showAuth('recover'); return; }
      if (ev === 'SIGNED_OUT') { if (user) location.reload(); return; }
      if (s && s.user && !user && !user0 && authMode !== 'recover') enter(s.user);
    }, 0));
    // Fast start: when this phone was signed in before, open the books from its saved copy at once
    // and check the sign-in and team access with the server in the background.
    const fast = quickUser(url);
    if (fast) startFast(fast); else showAuth('loading');
    let got = null, gerr = null;
    try { const r = await sb.auth.getSession(); got = r.data && r.data.session; gerr = r.error; } catch (e) { gerr = e; }
    if (fast) {
      if (got && got.user.id !== fast.id) { location.reload(); return; }
      if (got) { recheckRole(got.user); return; }
      if (gerr && netErr(gerr)) return; // offline: keep working from the saved copy
      try { localStorage.removeItem(skey); localStorage.removeItem('ledger.role.' + fast.id); } catch (_) {}
      location.reload(); return; // signed out elsewhere: show the sign-in screen
    }
    if (got) { if (authMode !== 'recover') enter(got.user); }
    else if (gerr) showAuth('in', nice(gerr));
    else if (authMode === 'loading') showAuth('in');
  }
  let skey = '';
  function quickUser(url) {
    try {
      if (/[#&](access_token|type=recovery|error)/.test(location.hash)) return null;
      skey = 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token';
      const s = JSON.parse(localStorage.getItem(skey) || 'null'), u = s && (s.user || (s.currentSession && s.currentSession.user));
      if (!u || !u.id || !s.refresh_token && !(s.currentSession && s.currentSession.refresh_token)) return null;
      return localStorage.getItem('ledger.role.' + u.id) ? u : null;
    } catch (_) { return null; }
  }
  function startFast(u) {
    user = u; role = localStorage.getItem('ledger.role.' + u.id); hideAuth();
    Store.start().then(() => readyResolve());
  }
  async function recheckRole(u) {
    try {
      const res = await sb.rpc('ledger_role'); if (res.error) throw res.error;
      const r = res.data || '';
      if (!r) { try { localStorage.removeItem('ledger.role.' + u.id); } catch (_) {} location.reload(); return; }
      role = r; try { localStorage.setItem('ledger.role.' + u.id, r); } catch (_) {}
    } catch (_) { /* offline or busy: keep the role we knew */ }
  }
  async function enter(u) {
    if (user || user0) return; user0 = u; showAuth('loading');
    let r = null;
    try { const res = await sb.rpc('ledger_role'); if (res.error) throw res.error; r = res.data || ''; }
    catch (e) {
      const m = String((e && (e.message || e.code)) || '');
      if (/ledger_role|PGRST202|42883|schema cache/i.test(m)) { showAuth('nodb'); return; }
      let cached = null; try { cached = localStorage.getItem('ledger.role.' + u.id); } catch (_) {}
      if (cached) r = cached; // offline: use what we knew last time
      else { user0 = null; showAuth('in', "Can't reach the server. Check your internet and try again."); return; }
    }
    if (!r) { try { localStorage.removeItem('ledger.role.' + u.id); } catch (_) {} showAuth('denied'); return; }
    try { localStorage.setItem('ledger.role.' + u.id, r); } catch (_) {}
    user = u; role = r; user0 = null; hideAuth();
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {}
    await Store.start();
    readyResolve();
  }

  /* ======================= db: shared books in Supabase, with an offline copy ======================= */
  const Store = (() => {
    const data = new Map();          // col -> Map(id -> doc)
    const subs = new Map();          // col -> Set({next, error})
    const pending = new Map();       // "col/id" -> {t:'set'|'patch'|'del', col, id, data, waiters:[]}
    const dirty = new Set();
    let flushing = false, flushT = null, since = '', loadedOnce = false, rtState = '', pollT = null, saveT = null, cacheKey = '', pendKey = '', failN = 0;
    const colMap = c => { if (!data.has(c)) data.set(c, new Map()); return data.get(c); };
    const K = (c, id) => c + '/' + id;
    function markDirty(c) { dirty.add(c); if (dirty.size === 1) queueMicrotask(emitDirty); }
    function emitDirty() { const cols = [...dirty]; dirty.clear(); for (const c of cols) emit(c); }
    function emit(c) {
      const m = colMap(c), docs = [...m.entries()].map(([id, d]) => ({ id, exists: true, data: () => clone(d) }));
      const snap = { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: !loadedOnce, hasPendingWrites: [...pending.values()].some(p => p.col === c) } };
      for (const s of subs.get(c) || []) { try { s.next(snap); } catch (e) { console.error(e); } }
    }
    function saveSoon() { clearTimeout(saveT); saveT = setTimeout(() => { const rows = []; for (const [c, m] of data) for (const [id, d] of m) rows.push([c, id, d]); idb.set(cacheKey, { rows, since }); }, 400); }
    let spT = null;
    function savePending() { status(); clearTimeout(spT); spT = setTimeout(() => idb.set(pendKey, [...pending.values()].map(p => ({ t: p.t, col: p.col, id: p.id, data: p.data }))), 150); }
    function status() {
      const n = pending.size, el = D.getElementById('sync');
      if (!el || !loadedOnce) return;
      el.textContent = n ? (navigator.onLine === false ? `Offline · ${n} change${n === 1 ? '' : 's'} saved on this phone` : `Saving ${n} change${n === 1 ? '' : 's'}…`) : 'Saved to your account';
    }
    function applyLocal(p) { const m = colMap(p.col); if (p.t === 'del') m.delete(p.id); else if (p.t === 'set') m.set(p.id, clone(p.data)); else if (m.has(p.id)) m.set(p.id, merge(m.get(p.id), p.data)); markDirty(p.col); saveSoon(); }
    function queue(op) {
      const k = K(op.col, op.id), cur = pending.get(k);
      let next = op;
      if (cur && op.t === 'patch') next = cur.t === 'del' ? null : { ...cur, data: cur.t === 'set' ? merge(cur.data, op.data) : merge(cur.data, op.data) };
      if (!next) return Promise.reject(err('not_found', 'That record was deleted.'));
      next.waiters = (cur ? cur.waiters : []).concat(op.waiters || []);
      pending.set(k, next); applyLocal(op); savePending();
      const done = new Promise((res, rej) => next.waiters.push({ res, rej }));
      done.catch(() => {}); // a late refusal is shown by reloading the books, not as an uncaught error
      clearTimeout(flushT); flushT = setTimeout(flush, 60);
      // Offline or slow: the change is kept on this phone and sent later, so don't keep the screen waiting.
      return Promise.race([done, sleep(navigator.onLine === false ? 0 : 6000)]);
    }
    async function flush() {
      if (flushing || !pending.size || !user) return; if (navigator.onLine === false) { status(); return; }
      flushing = true; status();
      const ops = [...pending.values()]; for (const o of ops) pending.delete(K(o.col, o.id));
      const done = (o, e) => { for (const w of o.waiters) e ? w.rej(e) : w.res(); };
      const keep = o => { const k = K(o.col, o.id); if (!pending.has(k)) pending.set(k, o); else { const n = pending.get(k); n.waiters = o.waiters.concat(n.waiters); if (n.t === 'patch' && o.t !== 'del') pending.set(k, { ...o, t: o.t === 'set' ? 'set' : 'patch', data: merge(o.data, n.data), waiters: n.waiters }); } };
      let netFail = false;
      const handle = (list, e) => { if (!e) { list.forEach(o => done(o)); return; } if (netErr(e)) { netFail = true; list.forEach(keep); return; } console.error('save refused', e); list.forEach(o => done(o, err('permission_denied', 'The server refused the change: ' + (e.message || e.code)))); reloadAll(); };
      try {
        const sets = ops.filter(o => o.t === 'set');
        // Send in parts of at most 100 records or about 250 KB, so big records (bank statements) don't make one slow request on mobile data.
        const parts = []; let part = [], size = 0;
        for (const o of sets) { const n = JSON.stringify(o.data).length; if (part.length && (part.length >= 100 || size + n > 250000)) { parts.push(part); part = []; size = 0; } part.push(o); size += n; }
        if (part.length) parts.push(part);
        for (const part of parts) { if (netFail) { part.forEach(keep); continue; } const { error } = await sb.from('ledger_docs').upsert(part.map(o => ({ col: o.col, id: o.id, data: o.data })), { onConflict: 'col,id' }); handle(part, error); status(); }
        const dels = ops.filter(o => o.t === 'del'), byCol = {};
        for (const o of dels) (byCol[o.col] = byCol[o.col] || []).push(o);
        for (const c of Object.keys(byCol)) for (let i = 0; i < byCol[c].length; i += 200) { const part = byCol[c].slice(i, i + 200); const { error } = await sb.from('ledger_docs').delete().eq('col', c).in('id', part.map(o => o.id)); handle(part, error); }
        for (const o of ops.filter(o => o.t === 'patch')) { const { data: row, error } = await sb.rpc('ledger_patch', { p_col: o.col, p_id: o.id, p_patch: o.data }); if (!error && row && !pending.has(K(o.col, o.id))) { colMap(o.col).set(o.id, row); markDirty(o.col); } handle([o], error && /not_found|P0002/.test(String(error.message || error.code)) ? null : error); }
      } catch (e) { netFail = true; ops.forEach(keep); }
      flushing = false; savePending();
      if (netFail) { failN++; setTimeout(flush, Math.min(60000, 2000 * 2 ** Math.min(failN, 5))); } else failN = 0;
      if (pending.size && !netFail) flush();
    }
    async function fetchRows(from) {
      const out = []; const step = 1000;
      for (let i = 0; ; i += step) {
        let q = sb.from('ledger_docs').select('col,id,data,updated_at').order('updated_at', { ascending: true }).order('col').order('id').range(i, i + step - 1);
        if (from) q = q.gt('updated_at', from);
        const { data: rows, error } = await q; if (error) throw error; out.push(...rows); if (rows.length < step) break;
      }
      return out;
    }
    function take(rows, full) {
      const touched = new Set(full ? [...data.keys()] : []);
      if (full) { const keepCols = new Map(); for (const r of rows) { if (!keepCols.has(r.col)) keepCols.set(r.col, new Map()); keepCols.get(r.col).set(r.id, r.data); } for (const c of data.keys()) if (!keepCols.has(c)) keepCols.set(c, new Map()); for (const [c, m] of keepCols) { data.set(c, m); touched.add(c); } }
      else for (const r of rows) { colMap(r.col).set(r.id, r.data); touched.add(r.col); }
      for (const r of rows) if (r.updated_at > since) since = r.updated_at;
      for (const p of pending.values()) { const m = colMap(p.col); if (p.t === 'del') m.delete(p.id); else if (p.t === 'set') m.set(p.id, clone(p.data)); else if (m.has(p.id)) m.set(p.id, merge(m.get(p.id), p.data)); touched.add(p.col); }
      touched.forEach(markDirty); saveSoon();
    }
    let loading = null;
    let loadErr = null, retryT = null;
    function showLoadErr() {
      const el = D.getElementById('sync'); if (!el || !loadErr) return;
      const m = String(loadErr.message || loadErr.code || loadErr), c = String(loadErr.code || '');
      el.textContent = /42501|permission denied/i.test(m + c) ? "Can't open the books: the database needs one more setting (README step 3b)."
        : /PGRST205|42P01|does not exist|schema cache/i.test(m + c) ? "Can't open the books: run setup.sql in Supabase (README step 3)."
        : /JWT|401|expired/i.test(m + c) ? "Can't open the books: please sign out and sign in again."
        : "Can't open the books: " + m.slice(0, 120);
    }
    function reloadAll() { if (!loading) loading = fetchRows('').then(rows => { loadErr = null; take(rows, true); const first = !loadedOnce; loadedOnce = true; if (first) for (const c of new Set([...data.keys(), ...subs.keys()])) markDirty(c); status(); }).catch(e => { clearTimeout(retryT); retryT = setTimeout(reloadAll, netErr(e) ? 8000 : 20000); if (!netErr(e)) { console.warn('books could not load', e); loadErr = e; showLoadErr(); setTimeout(showLoadErr, 10500); } }).finally(() => { loading = null; }); return loading; }
    function catchUp() { if (!loadedOnce) return reloadAll(); return fetchRows(since ? new Date(new Date(since).getTime() - 5000).toISOString() : '').then(rows => take(rows, false)).catch(() => {}); }
    function live() {
      try {
        sb.channel('ledger-docs').on('postgres_changes', { event: '*', schema: 'public', table: 'ledger_docs' }, p => {
          const r = p.eventType === 'DELETE' ? p.old : p.new; if (!r || !r.col || !r.id) return;
          if (pending.has(K(r.col, r.id))) return;
          if (p.eventType === 'DELETE') colMap(r.col).delete(r.id); else { colMap(r.col).set(r.id, r.data); if (r.updated_at > since) since = r.updated_at; }
          markDirty(r.col); saveSoon();
        }).subscribe(s => { const was = rtState; rtState = s; if (s === 'SUBSCRIBED' && was && was !== 'SUBSCRIBED') catchUp(); });
      } catch (e) { console.warn('live updates off', e); }
      clearInterval(pollT); pollT = setInterval(() => { if (D.visibilityState === 'visible' && rtState !== 'SUBSCRIBED') catchUp(); }, 30000);
    }
    let hiddenAt = 0;
    D.addEventListener('visibilitychange', () => { if (!user) return; if (D.visibilityState === 'hidden') { hiddenAt = Date.now(); return; } flush(); if (Date.now() - hiddenAt > 5 * 60000) reloadAll(); else catchUp(); });
    W.addEventListener('online', () => { if (user) { status(); flush(); catchUp(); } });
    W.addEventListener('offline', status);
    async function start() {
      cacheKey = 'cache.' + user.id; pendKey = 'pending.' + user.id;
      const [cache, pend] = await Promise.all([idb.get(cacheKey), idb.get(pendKey)]);
      if (cache && Array.isArray(cache.rows)) { for (const [c, id, d] of cache.rows) colMap(c).set(id, d); since = cache.since || ''; }
      if (Array.isArray(pend)) for (const p of pend) { pending.set(K(p.col, p.id), { ...p, waiters: [] }); applyLocal(p); }
      reloadAll().then(() => flush()); live();
    }
    function docRef(c, id) {
      return {
        id, path: c + '/' + id,
        get: async () => { const d = colMap(c).get(id); return { id, exists: d !== undefined, data: () => clone(d) }; },
        set: async (d, o) => { if (!isObj(d)) throw err('bad_request', 'Expected an object'); const body = o && o.merge && colMap(c).has(id) ? merge(colMap(c).get(id), d) : clone(d); return queue({ t: 'set', col: c, id, data: body }); },
        update: async p => { if (!isObj(p)) throw err('bad_request', 'Expected an object'); if (!colMap(c).has(id)) throw err('not_found', 'No such record'); return queue({ t: 'patch', col: c, id, data: clone(p) }); },
        delete: async () => queue({ t: 'del', col: c, id }),
        onSnapshot(next, error) { const m = colMap(c); const s = { next: snap => { const d = snap.docs.find(x => x.id === id); next({ id, exists: !!d, data: () => (d ? d.data() : undefined), metadata: snap.metadata }); }, error }; if (!subs.has(c)) subs.set(c, new Set()); subs.get(c).add(s); setTimeout(() => emit(c), 0); return () => subs.get(c).delete(s); },
      };
    }
    const newId = () => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', r = crypto.getRandomValues(new Uint8Array(20)); let s = ''; for (const x of r) s += a[x % 62]; return s; };
    const api = {
      collection(c) {
        c = String(c);
        return {
          id: c,
          doc: id => docRef(c, id ? String(id) : newId()),
          add: async d => { const r = docRef(c, newId()); await r.set(d); return r; },
          get: async () => ({ docs: [...colMap(c).entries()].map(([id, d]) => ({ id, exists: true, data: () => clone(d) })) }),
          onSnapshot(next, error) {
            const s = typeof next === 'function' ? { next, error } : next;
            if (!subs.has(c)) subs.set(c, new Set()); subs.get(c).add(s);
            setTimeout(() => emit(c), 0);
            return () => subs.get(c).delete(s);
          },
        };
      },
    };
    return { start, api, flush, pendingCount: () => pending.size, reloadAll };
  })();

  /* ======================= sample: Claude through the ledger-ai function ======================= */
  async function fnError(e) {
    let st = 0, code = '';
    try { const r = e && e.context; if (r && typeof r.status === 'number') { st = r.status; const j = await r.clone().json().catch(() => null); code = (j && j.error) || ''; } } catch (_) {}
    return { st, code };
  }
  async function toImage(f) {
    // Shrink phone photos (often 4000px+) so they upload quickly; Claude reads 1600px fine.
    const blob = f instanceof Blob ? f : null; if (!blob) throw err('image_rejected', 'Not a picture');
    let bmp;
    try { bmp = await createImageBitmap(blob); }
    catch (_) { bmp = await new Promise((res, rej) => { const i = new Image(), u = URL.createObjectURL(blob); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(err('image_rejected', 'That photo could not be opened')); }; i.src = u; }); }
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    const cv = D.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bmp, 0, 0, w, h); if (bmp.close) bmp.close();
    const url = cv.toDataURL('image/jpeg', 0.85); return { media_type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
  }
  const sample = {
    limits: async () => ({ images: true, maxImages: 4 }),
    json: async (turns, opts = {}) => {
      if (!navigator.onLine) throw err('offline', 'No internet');
      const images = [];
      for (const f of (opts.images || []).slice(0, 4)) images.push(await toImage(f));
      const body = { turns: (turns || []).map(t => ({ role: t.role === 'assistant' ? 'assistant' : 'user', content: String(t.content || '') })), images, tier: opts.modelTier || 'default' };
      let r;
      try { r = await sb.functions.invoke('ledger-ai', { body, signal: opts.signal, timeout: 120000 }); }
      catch (e) { if (opts.signal && opts.signal.aborted) throw err('cancelled', 'Stopped'); throw err('offline', 'No internet'); }
      if (opts.signal && opts.signal.aborted) throw err('cancelled', 'Stopped');
      if (r.error) {
        if (r.error.name === 'FunctionsFetchError' || r.error.name === 'FunctionsRelayError') throw err('offline', 'No internet');
        const { st, code } = await fnError(r.error);
        const map = { signed_out: 'session_expired', rate_limited: 'rate_limited', claude_busy: 'rate_limited', too_large: 'prompt_too_large', image_rejected: 'image_rejected', refused: 'refused', invalid_json: 'invalid_json', empty: 'empty_completion', no_api_key: 'not_set_up', not_member: 'not_set_up', bad_key: 'not_set_up' };
        throw err(map[code] || (st === 404 ? 'not_set_up' : st === 401 ? 'session_expired' : st === 429 ? 'rate_limited' : 'claude_error'), code || 'error ' + st);
      }
      const out = r.data && r.data.json;
      if (!out || typeof out !== 'object') throw err('invalid_json', 'No answer', { text: (r.data && r.data.text) || '' });
      if (opts.onText) { try { opts.onText({ text: JSON.stringify(out) }); } catch (_) {} }
      return out;
    },
  };

  /* ======================= mcp: Zoho Books through the ledger-zoho function ======================= */
  const mcp = {
    callTool: async (server, tool, args) => {
      const b = (args && args.body) || {};
      if (navigator.onLine === false) throw err('offline', 'You are offline'); // nothing was sent, so nothing is in doubt
      let r;
      try { r = await sb.functions.invoke('ledger-zoho', { body: { tool: String(b.tool_name || '').replace(/^ZohoBooks_/, ''), arguments: b.arguments || {} }, timeout: 60000 }); }
      catch (e) { throw err('server_unavailable', 'Zoho Books did not answer'); }
      if (r.error) {
        if (r.error.name === 'FunctionsFetchError' || r.error.name === 'FunctionsRelayError') throw err('server_unavailable', 'No internet');
        const { st, code } = await fnError(r.error);
        if (st === 404 || code === 'zoho_not_connected' || code === 'zoho_not_configured') throw err('server_not_found', 'Zoho Books is not connected yet');
        if (code === 'zoho_reauth') throw err('needs_reauth', 'Zoho Books needs to be connected again');
        if (code === 'unknown_tool') throw err('bad_request', 'This app version does not know ' + b.tool_name);
        if (code === 'zoho_not_configured') throw err('server_not_found', 'Zoho Books is not set up on the server yet');
        if (code === 'zoho_busy') throw err('busy', 'Zoho Books is busy');
        if (st === 401) throw err('user_changed', 'Please sign in again');
        if (st === 403) throw err('not_granted', 'Your account is not allowed to sync');
        throw err('upstream_error', 'Zoho Books did not answer (' + (code || st) + ')');
      }
      return { payload: r.data };
    },
  };
  async function zoho(body) { const r = await sb.functions.invoke('ledger-zoho', { body, timeout: 60000 }); if (r.error) { const { st, code } = await fnError(r.error); throw err(code || String(st), code || 'error ' + st, { status: st }); } return r.data; }

  /* ======================= dictation: speech recognition ======================= */
  const SR = W.SpeechRecognition || W.webkitSpeechRecognition;
  const dictation = (() => {
    const hs = { s: new Set(), p: new Set(), f: new Set() };
    let st = 'idle', rec = null, stopping = false, startP = null, heard = false, lastInterim = '', lang = '';
    const on = (set, f) => { set.add(f); return () => set.delete(f); };
    const setS = (s, reason) => { st = s; hs.s.forEach(f => { try { f(reason ? { state: s, reason } : { state: s }); } catch (e) { console.error(e); } }); };
    const fin = t => hs.f.forEach(f => f({ text: t })), part = t => hs.p.forEach(f => f({ text: t }));
    const langOf = l => { l = String(l || '').trim(); if (!l) return navigator.language || 'en-IN'; if (l === 'ta') return 'ta-IN'; if (l === 'hi') return 'hi-IN'; if (l === 'en') return 'en-IN'; return l; };
    function make() {
      const r = new SR(); r.lang = lang; r.interimResults = true; r.maxAlternatives = 1; r.continuous = !IOS; // iPhone's continuous mode is unreliable
      let finals = 0, fatal = '';
      r.onstart = () => { if (rec !== r) return; if (st === 'starting') { setS('listening'); startP && startP.res(); startP = null; } };
      r.onresult = e => {
        if (rec !== r) return; let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) { if (i >= finals) { const t = x[0].transcript; if (t.trim()) { fin((heard ? ' ' : '') + t); heard = true; } finals = i + 1; } } else interim += x[0].transcript; }
        lastInterim = interim; part(interim);
      };
      r.onerror = e => { if (rec !== r) return; const c = e && e.error; if (c === 'not-allowed' || c === 'service-not-allowed') fatal = 'not_granted'; else if (c === 'audio-capture' || c === 'language-not-supported') fatal = 'unavailable'; else if (c === 'network') fatal = 'network'; };
      r.onend = () => {
        if (rec !== r) return; rec = null;
        if (lastInterim.trim()) { fin((heard ? ' ' : '') + lastInterim); heard = true; lastInterim = ''; part(''); }
        if (stopping) { stopping = false; setS('idle', 'stopped'); return; }
        if (fatal) { if (startP) { startP.rej(err(fatal, fatal)); startP = null; } setS('idle', fatal); return; }
        if (st === 'starting') { if (startP) { startP.rej(err('unavailable', 'The microphone did not start')); startP = null; } setS('idle', 'unavailable'); return; }
        // The recogniser stopped by itself (a pause). Keep "listening" so the Ledger sends after its pause timer;
        // before anything was heard, try to listen again.
        if (!heard) { try { rec = make(); rec.start(); return; } catch (_) { rec = null; } }
      };
      return r;
    }
    return {
      start(o) {
        if (!SR) return Promise.reject(err('unavailable', 'No speech recognition here'));
        if (st !== 'idle') return Promise.resolve();
        lang = langOf(o && o.language); heard = false; lastInterim = ''; stopping = false;
        setS('starting');
        const p = new Promise((res, rej) => { startP = { res, rej }; });
        try { rec = make(); rec.start(); } catch (e) { rec = null; startP = null; setS('idle', 'unavailable'); return Promise.reject(err('unavailable', String(e.message || e))); }
        setTimeout(() => { if (startP && st === 'starting') { const r = rec; rec = null; try { r && r.abort(); } catch (_) {} startP.rej(err('unavailable', 'The microphone did not start')); startP = null; setS('idle', 'unavailable'); } }, 6000);
        return p;
      },
      async stop() {
        if (st === 'idle') return;
        if (!rec) { if (lastInterim.trim()) { fin((heard ? ' ' : '') + lastInterim); lastInterim = ''; part(''); } setS('idle', 'stopped'); return; }
        setS('finishing'); stopping = true; const r = rec;
        try { r.stop(); } catch (_) { rec = null; stopping = false; setS('idle', 'stopped'); return; }
        for (let i = 0; i < 30 && st !== 'idle'; i++) await sleep(50);
        if (st !== 'idle') { rec = null; stopping = false; try { r.abort(); } catch (_) {} setS('idle', 'stopped'); }
      },
      active: () => st !== 'idle',
      onState: f => on(hs.s, f), onPartial: f => on(hs.p, f), onFinal: f => on(hs.f, f),
    };
  })();

  /* ======================= tts: speech synthesis ======================= */
  const SS = 'speechSynthesis' in W && typeof W.SpeechSynthesisUtterance === 'function' ? W.speechSynthesis : null;
  const tts = (() => {
    const hs = new Set(); let st = 'idle', rate = 1, gen = 0, curRej = null, warned = {};
    const setS = (s, reason) => { st = s; hs.forEach(f => { try { f(reason ? { state: s, reason } : { state: s }); } catch (e) { console.error(e); } }); };
    const voices = () => (SS ? SS.getVoices() : []);
    if (SS) { try { SS.addEventListener('voiceschanged', () => {}); } catch (_) {} }
    // iPhone only lets a page speak after a tap: say nothing once, on the first tap.
    let unlocked = false; const unlock = () => { if (unlocked || !SS) return; unlocked = true; try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; SS.speak(u); } catch (_) {} };
    D.addEventListener('click', unlock, true); D.addEventListener('touchend', unlock, true);
    const script = t => (/[஀-௿]/.test(t) ? 'ta' : /[ऀ-ॿ]/.test(t) ? 'hi' : 'en');
    function pick(lang) {
      const vs = voices(); if (!vs.length) return null; const L = lang.toLowerCase();
      const pref = vs.filter(v => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith(L));
      if (!pref.length) return null;
      return pref.find(v => /-in$/i.test(v.lang.replace('_', '-')) && v.localService) || pref.find(v => /-in$/i.test(v.lang.replace('_', '-'))) || pref.find(v => v.localService) || pref[0];
    }
    function chunks(t) { const out = []; let cur = ''; for (const s of t.replace(/([.!?।])\s+/g, '$1\u0001').split('\u0001')) { if ((cur + ' ' + s).length > 220 && cur) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s; } if (cur) out.push(cur); return out.flatMap(c => c.length > 260 ? c.match(/.{1,240}(\s|$)/g) : [c]); }
    async function speak(text, o = {}) {
      if (!SS) throw err('unavailable', 'This browser cannot speak');
      text = String(text || '').trim(); if (!text) return { playedMs: 0 };
      const sc = script(text), want = sc === 'en' ? (String(o.language || 'en-IN').startsWith('en') ? String(o.language || 'en-IN') : 'en-IN') : sc;
      let v = pick(want.split('-')[0] === 'en' ? 'en-IN' : want) || (sc === 'en' ? pick('en') : null);
      if (!v && sc !== 'en') {
        if (!warned[sc]) { warned[sc] = 1; note(`This phone has no ${sc === 'ta' ? 'Tamil' : 'Hindi'} voice, so ${sc === 'ta' ? 'Tamil' : 'Hindi'} replies stay on screen. Add one in iPhone Settings › Accessibility › Spoken Content › Voices, if it is offered.`, 7000); }
        return { playedMs: 0 };
      }
      if (st !== 'idle') { gen++; SS.cancel(); if (curRej) curRej(err('stopped', 'replaced', { reason: 'replaced' })); setS('idle', 'replaced'); await sleep(120); }
      const my = ++gen, t0 = Date.now(); setS('speaking');
      try {
        for (const part of chunks(text)) {
          if (my !== gen) break;
          await new Promise((res, rej) => {
            const u = new SpeechSynthesisUtterance(part); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = want; u.rate = (+o.rate || rate);
            curRej = rej; let done = false; const fin = ok => { if (done) return; done = true; curRej = null; ok ? res() : rej(err('stopped', 'stopped', { reason: 'stopped' })); };
            u.onend = () => fin(true); u.onerror = e => fin(e && (e.error === 'interrupted' || e.error === 'canceled') ? false : true);
            SS.speak(u);
            setTimeout(() => fin(true), 2000 + part.length * 120); // safety net: some phones never fire onend
          });
        }
      } catch (e) { if (my === gen) setS('idle', 'stopped'); throw e; }
      if (my === gen) setS('idle', 'completed');
      return { playedMs: Date.now() - t0 };
    }
    return {
      speak, add: (t, o) => speak(t, o),
      async stop() { if (st === 'idle') return; gen++; try { SS && SS.cancel(); } catch (_) {} const r = curRej; curRej = null; setS('idle', 'stopped'); if (r) r(err('stopped', 'stopped', { reason: 'stopped' })); },
      pause: async () => { try { SS && SS.pause(); } catch (_) {} }, resume: async () => { try { SS && SS.resume(); } catch (_) {} },
      setRate: async r => { rate = +r || 1; },
      active: () => st !== 'idle',
      voices: async () => ['buttery', 'airy', 'glassy', 'rounded'],
      languages: async () => { const s = new Set(voices().map(v => String(v.lang || '').slice(0, 2).toLowerCase()).filter(Boolean)); return s.size ? [...s] : ['en']; },
      onState: f => { hs.add(f); return () => hs.delete(f); }, onLine: () => () => {}, onPosition: () => () => {},
    };
  })();

  /* ======================= downloads: share sheet on the phone, normal download elsewhere ======================= */
  const downloads = {
    async save({ filename, data, mimeType } = {}) {
      filename = String(filename || 'file').replace(/[\\/:*?"<>|]+/g, '_');
      const ext = (filename.split('.').pop() || '').toLowerCase();
      const type = mimeType || ({ csv: 'text/csv', json: 'application/json', html: 'text/html', pdf: 'application/pdf', txt: 'text/plain' }[ext] || 'application/octet-stream');
      const blob = data instanceof Blob ? data : new Blob([data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data : String(data ?? '')], { type });
      const file = new File([blob], filename, { type });
      if (/iP(hone|ad|od)|Android/i.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: filename }); return; }
        catch (e) { if (e && e.name === 'AbortError') throw err('declined', 'Cancelled'); }
      }
      const a = D.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.rel = 'noopener'; D.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
    },
  };

  const permissions = { state: async () => 'granted', request: async () => 'granted', onChange: () => () => {} };

  /* ======================= account, team and Zoho connection (shown in Setup › Business) ======================= */
  W.__acctHTML = () => {
    if (!user) return '';
    const owner = role === 'owner';
    return `<div class="panel rt-acct" style="padding:14px" id="rtAcct"><h3 style="margin:0 0 4px;padding:0;border:0">Account</h3>
<div class="row2"><span class="hint">Signed in as <b>${esc(user.email)}</b>${owner ? ' · owner' : ''}</span><button class="btn" data-rta="signout">Sign out</button></div>
${owner ? `<h3 style="margin:16px 0 4px;padding:0;border:0">Team</h3><p class="hint">People who can open these books. They sign up in this app with the same email.</p><ul id="rtTeam"><li class="hint">Loading…</li></ul>
<div class="row2" style="margin-top:8px"><input id="rtNewMember" type="email" inputmode="email" autocapitalize="off" placeholder="name@example.com" aria-label="Email to add"><button class="btn" data-rta="addmember">Add</button></div>
<h3 style="margin:16px 0 4px;padding:0;border:0">Zoho Books connection</h3><p class="hint" id="rtZohoState">Checking…</p>
<div class="row2" style="margin-top:8px"><input id="rtZohoCode" placeholder="Paste the code from Zoho (1000.…)" aria-label="Zoho code" autocapitalize="off" spellcheck="false"><button class="btn" data-rta="zohoconnect">Connect</button></div>
<p class="hint" style="margin-top:6px">How to get the code: README step 6.</p>` : ''}</div>`;
  };
  async function acctFill() {
    if (role !== 'owner' || !D.getElementById('rtTeam')) return;
    const { data: list, error } = await sb.rpc('ledger_members_list');
    const ul = D.getElementById('rtTeam');
    if (ul) ul.innerHTML = error ? `<li class="hint">${esc(error.message)}</li>` : (list || []).map(m => `<li><span>${esc(m.email)} <span class="hint">${esc(m.role)}</span></span>${m.email === String(user.email).toLowerCase() ? '' : `<button class="btn sm" data-rta="delmember" data-e="${esc(m.email)}">Remove</button>`}</li>`).join('');
    try { const s = await zoho({ status: true }); const el = D.getElementById('rtZohoState'); if (el) el.textContent = s.connected ? `Connected${s.api_domain ? ' (' + s.api_domain.replace(/^https:\/\//, '') + ')' : ''}. Entries are sent to Zoho Books by themselves.` : s.can_store === false ? 'Not connected. This Supabase project gives functions no service key, so add ZOHO_REFRESH_TOKEN by hand (README step 6, last part).' : 'Not connected yet. Paste a code below to connect.'; }
    catch (e) { const el = D.getElementById('rtZohoState'); if (el) el.textContent = e.status === 404 ? 'The ledger-zoho function is not deployed yet (README step 6).' : e.code === 'zoho_not_configured' ? 'Add ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET in Supabase first (README step 6).' : "Couldn't check: " + e.message; }
  }
  new MutationObserver(() => { const a = D.getElementById('rtAcct'); if (a && !a.dataset.filled) { a.dataset.filled = '1'; acctFill(); } }).observe(D.documentElement, { childList: true, subtree: true });
  let outArmed = 0;
  D.addEventListener('click', async e => {
    const b = e.target.closest('[data-rta]'); if (!b) return; const a = b.dataset.rta;
    if (a === 'signout') {
      const n = Store.pendingCount();
      if (n && Date.now() - outArmed > 4000) { outArmed = Date.now(); note(`${n} change${n === 1 ? ' has' : 's have'} not reached the server yet and would be lost. Tap Sign out again to sign out anyway.`); return; }
      if (W.speechSynthesis) try { speechSynthesis.cancel(); } catch (_) {}
      await idb.del('pending.' + user.id); await idb.del('cache.' + user.id); await sb.auth.signOut().catch(() => {}); location.reload(); return;
    }
    if (a === 'addmember') { const i = D.getElementById('rtNewMember'), em = (i.value || '').trim().toLowerCase(); if (!/\S+@\S+\.\S+/.test(em)) { note('Type the email to add.'); return; } b.disabled = true; const { error } = await sb.rpc('ledger_member_add', { p_email: em }); b.disabled = false; if (error) { note(error.message); return; } i.value = ''; note(em + ' can now open these books after signing up.'); acctFill(); return; }
    if (a === 'delmember') { if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove'; }, 3500); return; } const { error } = await sb.rpc('ledger_member_remove', { p_email: b.dataset.e }); if (error) note(error.message); acctFill(); return; }
    if (a === 'zohoconnect') { const i = D.getElementById('rtZohoCode'), code = (i.value || '').trim(); if (!/^\d{4}\.[\w.]+$/.test(code)) { note('Paste the whole code from Zoho; it starts with 1000.'); return; } b.disabled = true; b.textContent = 'Connecting…';
      try { const r = await zoho({ connect: code }); i.value = ''; note(r && r.connected ? 'Zoho Books is connected. Tap Sync now in Setup › Zoho Books.' : 'Zoho did not accept that code.'); }
      catch (e2) { note({ zoho_bad_code: 'Zoho did not accept that code. Codes expire after a few minutes: make a new one and paste it straight away.', zoho_not_configured: 'Add ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET in Supabase first (README step 6).', not_owner: 'Only the owner can connect Zoho Books.', no_service_key: 'This Supabase project gives functions no service key. Use the ZOHO_REFRESH_TOKEN way in README step 6.' }[e2.code] || "Couldn't connect: " + e2.message, 7000); }
      b.disabled = false; b.textContent = 'Connect'; acctFill(); }
  });

  /* ======================= what the Ledger page sees ======================= */
  const NS = { db: Store.api, sample, mcp, dictation: SR ? dictation : null, tts: SS ? tts : null, downloads, permissions };
  W.claude = { use: async name => { await ready; return NS[name] || null; }, runtime: 'ledger-app' };
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', boot); else boot();
})();
