/* NavKit: navigation upgrades for Catering Ledger. Plain JavaScript, no libraries.
   Load after the app's own script, then call NavKit.init({...}) once (see INTEGRATION.md).
   Parts, each usable on its own:
     Haptics        light tap feedback (iPhone app: Taptic Engine; Android browsers: vibrate; elsewhere silent)
     TabBar         sliding lozenge, icon pop, badges, tap-again = scroll to top, then back to the section's start
     ScrollChrome   bar slides away when scrolling down, back when scrolling up; slim header once you scroll
     ActionMenu     one "New" button that grows into a menu of the daily jobs
     SheetHistory   Back (Android button, predictive back, iPhone edge swipe) closes the open sheet first
     FocusMode      hides the bar and button while typing, in sheets and on sign-in
     TabMemory      each section keeps its scroll position */
(() => {
  'use strict';
  const W = window, D = document, $ = s => D.querySelector(s);
  const RM = W.matchMedia('(prefers-reduced-motion: reduce)');
  const PHONE = W.matchMedia('(max-width: 1023.98px)');
  const reduced = () => RM.matches;
  const frame = fn => { let q = 0; return () => { if (!q) q = requestAnimationFrame(() => { q = 0; fn(); }); }; };
  const bodyHas = c => D.body.classList.contains(c);

  /* ---------------- Haptics ---------------- */
  const Haptics = {
    tap(kind = 'selection') {
      try {
        const N = W.LedgerNative; // set by native.js inside the iPhone app
        if (N && typeof N.haptic === 'function') { N.haptic({ kind }); return; }
        if (navigator.vibrate && PHONE.matches) navigator.vibrate(kind === 'success' ? [6, 40, 8] : 6);
      } catch (_) { /* no haptics here: fine */ }
    },
  };

  const scrollTop = () => ScrollChrome.jump(() => W.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }));

  /* ---------------- TabBar ---------------- */
  const TabBar = {
    bar: null, last: -1, badges: {}, onReselect: null,
    init({ bar = '#bnav', onReselect } = {}) {
      this.bar = $(bar); if (!this.bar) return;
      this.onReselect = onReselect || null;
      // The app redraws the bar on every render; decorate it again each time.
      new MutationObserver(() => this.decorate()).observe(this.bar, { childList: true });
      // Capture phase: runs before the app's own click handler, so a second tap can be handled here.
      this.bar.addEventListener('click', e => this.click(e), true);
      this.decorate();
    },
    items() { return [...this.bar.querySelectorAll('.bn')]; },
    decorate() {
      const items = this.items(); if (!items.length) return;
      let ind = this.bar.querySelector('.bn-ind');
      if (!ind) { ind = D.createElement('span'); ind.className = 'bn-ind'; ind.setAttribute('aria-hidden', 'true'); this.bar.prepend(ind); }
      this.bar.style.setProperty('--n', items.length);
      const i = items.findIndex(b => b.getAttribute('aria-current') === 'page');
      if (i < 0) ind.style.opacity = '0';
      else {
        ind.style.opacity = '1';
        if (this.last >= 0 && this.last !== i && !reduced()) {
          // start from the old tab (the bar was just redrawn), then glide to the new one
          ind.style.transition = 'none'; ind.style.setProperty('--i', this.last);
          void ind.offsetWidth; ind.style.transition = '';
        }
        ind.style.setProperty('--i', i);
        if (this.last >= 0 && this.last !== i) items[i].classList.add('bn-pop');
        this.last = i;
      }
      for (const b of items) this.paintBadge(b);
    },
    click(e) {
      const b = e.target.closest('.bn'); if (!b) return;
      Haptics.tap();
      if (b.dataset.act !== 'tab' || b.getAttribute('aria-current') !== 'page') return;
      // Tapping the tab you're on: first to the top, then (if already there) back to the section's start.
      e.stopPropagation(); e.preventDefault();
      if (W.scrollY > 4) scrollTop();
      else if (this.onReselect) this.onReselect(b.dataset.v);
    },
    /** value: a number (shows the count, 9+ above nine), true (a dot) or 0/false (none). label: what VoiceOver/TalkBack reads. */
    setBadge(key, value, label = '') {
      if (value) this.badges[key] = { value, label }; else delete this.badges[key];
      if (this.bar) this.items().forEach(b => this.paintBadge(b));
    },
    paintBadge(b) {
      const key = b.dataset.v || (b.dataset.act === 'navMore' ? 'more' : ''), bd = this.badges[key];
      let el = b.querySelector('.bn-badge'), sr = b.querySelector('.vh');
      if (!bd) { if (el) el.remove(); if (sr) sr.remove(); return; }
      if (!el) { el = D.createElement('span'); el.className = 'bn-badge'; el.setAttribute('aria-hidden', 'true'); b.appendChild(el); }
      if (!sr) { sr = D.createElement('span'); sr.className = 'vh'; b.appendChild(sr); }
      el.classList.toggle('dot', bd.value === true);
      el.textContent = bd.value === true ? '' : bd.value > 9 ? '9+' : String(bd.value);
      sr.textContent = bd.label ? ', ' + bd.label : '';
    },
  };

  /* ---------------- ScrollChrome ---------------- */
  const ScrollChrome = {
    init({ hideAfter = 160, compactAt = 64, expandAt = 24, top = '.top', syncEl = '#sync', okText = /saved to your account/i } = {}) {
      const B = D.body, T = $(top); this.compactAt = compactAt;
      if (T) { // the slim header shows the section's name
        const t = D.createElement('div'); t.className = 'nk-title'; t.setAttribute('aria-hidden', 'true');
        const host = T.querySelector('.brand > div') || T; host.appendChild(t); this.title = t;
      }
      this.lastY = W.scrollY; this.run = 0;
      const tick = frame(() => {
        const y = Math.max(0, W.scrollY), dy = y - this.lastY; this.lastY = y;
        // collapsing title, with a gap between the two points so it never flickers
        if (y > compactAt && !bodyHas('top-compact')) { this.setTitle(); B.classList.add('top-compact'); }
        else if (y < expandAt) B.classList.remove('top-compact');
        // hide on the way down, show on the way up
        const nearEnd = W.innerHeight + y >= D.documentElement.scrollHeight - 80;
        if (!PHONE.matches || reduced() || y < hideAfter || nearEnd || bodyHas('nav-open') || bodyHas('nk-menu-open') || this.jumping) { this.run = 0; B.classList.remove('chrome-hidden'); return; }
        this.run = (dy > 0) === (this.run > 0) ? this.run + dy : dy;
        if (this.run > 24) B.classList.add('chrome-hidden');
        else if (this.run < -12) B.classList.remove('chrome-hidden');
      });
      W.addEventListener('scroll', tick, { passive: true });
      D.addEventListener('focusin', e => { if (e.target.closest && e.target.closest('#bnav, .nk-fab, .nk-menu')) B.classList.remove('chrome-hidden'); });
      // a problem in the sync line stays visible in the slim header
      const s = $(syncEl);
      if (s) { const upd = () => B.classList.toggle('sync-warn', !okText.test(s.textContent || '')); new MutationObserver(upd).observe(s, { childList: true, characterData: true, subtree: true }); upd(); }
    },
    compactAt: 64,
    setTitle() { const h = $('#main .vhead h2'); if (this.title) this.title.textContent = h ? h.textContent : ''; },
    show() { D.body.classList.remove('chrome-hidden'); this.run = 0; },
    /** a jump the app makes (restoring a tab, scroll to top) is not the person scrolling: keep the bar */
    jump(fn) { this.jumping = true; fn(); setTimeout(() => { this.jumping = false; this.lastY = W.scrollY; this.run = 0; }, 450); },
  };

  /* ---------------- ActionMenu ---------------- */
  const PLUS = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const ActionMenu = {
    /** items: [{ act, label, sub, icon (svg string), when: () => boolean }]. Each item is a button with data-act,
        so the app's existing click handler runs it: no new wiring. show(): when the button should exist at all. */
    init({ items, label = 'New', show = () => true }) {
      this.items = items; this.showWhen = show;
      const fab = this.fab = D.createElement('button');
      fab.type = 'button'; fab.className = 'nk-fab';
      fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'nkMenu');
      fab.innerHTML = `<span class="nk-fab-ic">${PLUS}</span><span class="nk-fab-label">${label}</span>`;
      const scrim = D.createElement('div'); scrim.className = 'nk-scrim';
      const menu = this.menu = D.createElement('div');
      menu.className = 'nk-menu'; menu.id = 'nkMenu'; menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', label + ' entry');
      D.body.append(scrim, menu, fab);
      D.body.classList.add('nk-menu-ready');
      fab.addEventListener('click', () => { Haptics.tap('light'); this.toggle(); });
      scrim.addEventListener('click', () => this.close());
      // close first; the click then carries on to the app's handler, which runs the data-act
      menu.addEventListener('click', e => { if (e.target.closest('button')) { Haptics.tap(); this.close(true); } });
      D.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isOpen()) { this.close(); fab.focus(); } });
      this.refresh();
    },
    isOpen() { return bodyHas('nk-menu-open'); },
    refresh() { if (this.fab) D.body.classList.toggle('nk-no-fab', !this.showWhen()); },
    build() {
      const list = this.items.filter(it => !it.when || it.when());
      // nearest the thumb = most used: the list grows upward from the button
      this.menu.innerHTML = list.map((it, k) => `<button type="button" data-act="${it.act}"${it.v ? ` data-v="${it.v}"` : ''} style="--k:${list.length - 1 - k}"><span class="nk-mi" aria-hidden="true">${it.icon || ''}</span><span>${it.label}${it.sub ? `<small>${it.sub}</small>` : ''}</span></button>`).join('');
    },
    open() {
      if (this.isOpen()) return;
      this.build(); ScrollChrome.show();
      D.body.classList.add('nk-menu-open'); this.fab.setAttribute('aria-expanded', 'true');
      const first = this.menu.querySelector('button:last-child'); // the one next to the button
      if (first) first.focus({ preventScroll: true });
    },
    close(keepFocus) {
      if (!this.isOpen()) return;
      D.body.classList.remove('nk-menu-open'); this.fab.setAttribute('aria-expanded', 'false');
      if (!keepFocus) this.fab.focus({ preventScroll: true });
    },
    toggle() { this.isOpen() ? this.close() : this.open(); },
  };

  /* ---------------- SheetHistory ---------------- */
  const SheetHistory = {
    sheets: [], stack: [], skip: 0, queued: false, waiting: [], timer: 0,
    /** sheets: [{ name, isOpen: () => boolean, close: () => void, watch: [element, attributeFilter[]] }] */
    init(sheets) {
      this.sheets = sheets;
      const mo = new MutationObserver(() => this.later());
      for (const s of sheets) { const [el, attrs] = s.watch; if (el) mo.observe(el, { attributes: true, attributeFilter: attrs }); }
      // capture: before the app's own popstate listener
      W.addEventListener('popstate', e => this.onPop(e), true);
    },
    later() { if (!this.queued) { this.queued = true; setTimeout(() => { this.queued = false; this.sync(); }, 0); } },
    sync() {
      const open = this.sheets.filter(s => s.isOpen()).map(s => s.name);
      const closed = this.stack.filter(n => !open.includes(n));
      const opened = open.filter(n => !this.stack.includes(n));
      this.stack = this.stack.filter(n => open.includes(n));
      let swaps = Math.min(closed.length, opened.length);
      const ours = () => W.history.state && W.history.state.nk;
      for (const n of opened) {
        // one sheet replaced by another in the same tap: reuse its history entry, so Back still closes just one
        if (swaps > 0 && ours()) { swaps--; W.history.replaceState({ nk: n }, ''); }
        else W.history.pushState({ nk: n }, '');
        this.stack.push(n);
      }
      const extra = closed.length - Math.min(closed.length, opened.length);
      if (extra > 0 && ours()) { this.skip++; W.history.go(-extra); }
      else if (!this.skip) this.release();
      FocusMode.update();
    },
    /** Run fn once the Back step that closes a sheet has landed. Returns true if fn had to wait.
        Without this, "close the sheet, then open another section" in one tap would land on the old section. */
    settle(fn) {
      this.sync();
      if (!this.skip) return false;
      this.waiting.push(fn);
      clearTimeout(this.timer); this.timer = setTimeout(() => { this.skip = 0; this.release(); }, 400); // in case Back never lands
      return true;
    },
    release() { clearTimeout(this.timer); const q = this.waiting.splice(0); q.forEach(f => f()); },
    onPop(e) {
      if (this.skip) { this.skip--; e.stopImmediatePropagation(); if (!this.skip) this.release(); return; }
      const top = this.stack.pop(); if (!top) return;
      const s = this.sheets.find(x => x.name === top);
      if (s && s.isOpen()) { e.stopImmediatePropagation(); s.close(); }
      FocusMode.update();
    },
  };

  /* ---------------- FocusMode ---------------- */
  const NOT_TYPING = /^(checkbox|radio|button|submit|reset|range|file|color|month|date|time|week|datetime-local|image)$/i;
  const FocusMode = {
    when: () => false,
    init({ when } = {}) {
      if (when) this.when = when;
      D.addEventListener('focusin', () => this.update());
      D.addEventListener('focusout', () => setTimeout(() => this.update(), 0));
      this.update();
    },
    typing() {
      const a = D.activeElement; if (!a || a === D.body) return false;
      if (a.isContentEditable || a.tagName === 'TEXTAREA') return true;
      return a.tagName === 'INPUT' && !NOT_TYPING.test(a.type);
    },
    update() { D.body.classList.toggle('focus-mode', PHONE.matches && (this.typing() || this.when())); },
  };

  /* ---------------- TabMemory ---------------- */
  const TabMemory = {
    pos: Object.create(null),
    leave(view) { if (view) this.pos[view] = W.scrollY; },
    enter(view) {
      const y = this.pos[view] || 0;
      // set the header's size first, so the page lands exactly where it was left
      D.body.classList.add('nk-instant');
      if (y > ScrollChrome.compactAt) { ScrollChrome.setTitle(); D.body.classList.add('top-compact'); } else D.body.classList.remove('top-compact');
      requestAnimationFrame(() => { ScrollChrome.jump(() => W.scrollTo(0, y)); ScrollChrome.show(); requestAnimationFrame(() => D.body.classList.remove('nk-instant')); });
    },
  };

  /* ---------------- one call to set everything up ---------------- */
  function init(o = {}) {
    TabBar.init(o.tabBar || {});
    ScrollChrome.init(o.scroll || {});
    if (o.menu) ActionMenu.init(o.menu);
    FocusMode.init(o.focus || {});
    if (o.sheets) SheetHistory.init(o.sheets.concat(o.menu ? [{ name: 'new-menu', isOpen: () => ActionMenu.isOpen(), close: () => ActionMenu.close(), watch: [D.body, ['class']] }] : []));
  }

  W.NavKit = { init, Haptics, TabBar, ScrollChrome, ActionMenu, SheetHistory, FocusMode, TabMemory,
    settle: fn => SheetHistory.settle(fn), leave: v => TabMemory.leave(v), enter: v => { TabMemory.enter(v); ActionMenu.refresh(); } };
})();
