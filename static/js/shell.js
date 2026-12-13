/* Northwind BI — application shell: layout, sidebar, routing, search, menus, fullscreen. */
(function (NW) {
  'use strict';
  const { $, $$, el, icon, fmt } = NW;
  const root = document.documentElement;

  const VIEWS = {
    overview: 'Overview', customers: 'Customers', products: 'Products', employees: 'Employees',
    shipping: 'Shipping', inventory: 'Inventory', categories: 'Categories', suppliers: 'Suppliers',
  };
  let drawerOpen = false;
  let currentView = 'overview';

  /* ---------- Layout & sidebar ---------- */
  const layoutFor = (w) => (w >= 1200 ? 'desktop' : w >= 768 ? 'tablet' : 'mobile');

  function applyLayout() {
    const layout = layoutFor(window.innerWidth);
    if (root.getAttribute('data-layout') !== layout) { root.setAttribute('data-layout', layout); drawerOpen = false; }
    const pref = root.getAttribute('data-sidebar') === 'collapsed';
    const rail = (layout === 'desktop' && pref) || layout === 'tablet';
    root.setAttribute('data-rail', String(rail && !drawerOpen));
    root.setAttribute('data-drawer', drawerOpen ? 'open' : 'closed');
    const toggle = $('#navToggle');
    const expanded = layout === 'desktop' ? !pref : drawerOpen;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', layout === 'desktop' ? (pref ? 'Expand sidebar' : 'Collapse sidebar') : (drawerOpen ? 'Close navigation' : 'Open navigation'));
    const collapseBtn = $('#sidebarCollapse');
    collapseBtn.setAttribute('aria-label', pref ? 'Expand sidebar' : 'Collapse sidebar');
    collapseBtn.querySelector('use').setAttribute('href', pref ? '#i-panel-left' : '#i-panel-left-close');
    collapseBtn.querySelector('.collapse-label').textContent = pref ? 'Expand' : 'Collapse';
    // Keep chart sizes correct after the content width changes.
    clearTimeout(applyLayout.t);
    applyLayout.t = setTimeout(() => NW.charts && NW.charts.resizeAll(), 260);
  }

  function togglePref() {
    const next = root.getAttribute('data-sidebar') === 'collapsed' ? 'expanded' : 'collapsed';
    root.setAttribute('data-sidebar', next);
    NW.store.set('nw-sidebar', next);
    applyLayout();
  }
  function toggleNav() {
    if (root.getAttribute('data-layout') === 'desktop') togglePref();
    else { drawerOpen = !drawerOpen; applyLayout(); }
  }
  function closeDrawer() { if (drawerOpen) { drawerOpen = false; applyLayout(); } }

  /* ---------- Routing (hash: #/customers) ---------- */
  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '').split('?')[0];
    return VIEWS[h] ? h : 'overview';
  }
  function show(view, userInitiated) {
    currentView = view;
    $$('[data-view-id]').forEach((s) => s.classList.toggle('is-active', s.dataset.viewId === view));
    $$('.nav-item').forEach((a) => { if (a.dataset.view === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('#pageTitle').textContent = VIEWS[view];
    $('#crumbSection').textContent = VIEWS[view];
    document.title = VIEWS[view] + ' · Northwind Business Intelligence';
    if (userInitiated) { window.scrollTo({ top: 0 }); $('#main').focus({ preventScroll: true }); }
    closeDrawer();
    requestAnimationFrame(() => NW.charts && NW.charts.flush());
    NW.emit('nw:viewchange', { view });
  }
  NW.router = { current: () => currentView, go: (v) => { location.hash = '#/' + v; } };

  /* ---------- Menus ---------- */
  function setupExportMenu() {
    const btn = $('#exportBtn'), menu = $('#exportMenu');
    const close = (focus) => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focus) btn.focus(); };
    const open = () => { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); menu.querySelector('button').focus(); };
    btn.addEventListener('click', () => (menu.hidden ? open() : close()));
    document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) close(); });
    menu.addEventListener('keydown', (e) => {
      const items = $$('button', menu), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      if (e.key === 'Escape') { e.stopPropagation(); close(true); }
    });
    $('#exportCsv').addEventListener('click', () => { close(); NW.exports.currentCsv(); });
    $('#exportPdf').addEventListener('click', () => { close(); NW.exports.pdf(); });
    NW.on('nw:viewchange', ({ view }) => {
      const t = NW.tables.get(view);
      $('#exportCsvTitle').textContent = view === 'overview' ? 'Export KPI summary (CSV)' : 'Export table to CSV';
      $('#exportCsvHint').textContent = view === 'overview' ? 'The six headline indicators' : '“' + (t ? t.cfg.title : VIEWS[view]) + '”, with search and sort applied';
    });
  }

  /* ---------- Fullscreen ---------- */
  function setupFullscreen() {
    const btn = $('#fullscreenBtn');
    if (!document.fullscreenEnabled) { btn.hidden = true; return; }
    const sync = () => {
      const on = !!document.fullscreenElement;
      root.classList.toggle('is-fullscreen', on);
      btn.setAttribute('aria-label', on ? 'Exit full screen' : 'Enter full screen');
      btn.title = on ? 'Exit full screen' : 'Full screen';
      btn.replaceChildren(icon(on ? 'minimize' : 'maximize'));
      setTimeout(() => NW.charts && NW.charts.resizeAll(), 200);
    };
    btn.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else root.requestFullscreen().catch(() => NW.toast({ tone: 'warning', title: 'Full screen is unavailable', text: 'Your browser blocked the request.' }));
    });
    document.addEventListener('fullscreenchange', sync);
  }

  /* ---------- Global search over the data currently loaded ---------- */
  const SOURCES = [
    { key: 'customers', type: 'Customers', icon: 'users', label: (r) => r.customer, sub: (r) => r.country },
    { key: 'products', type: 'Products', icon: 'package', label: (r) => r.product_name, sub: () => 'Least selling' },
    { key: 'employees', type: 'Employees', icon: 'user-round', label: (r) => r.employee_name, sub: (r) => fmt.int(r.total_orders) + ' orders' },
    { key: 'shipping', type: 'Shipping', icon: 'truck', label: (r) => r.shipping_company, sub: (r) => fmt.dec(r.average_shipping_days) + ' days' },
    { key: 'inventory', type: 'Inventory', icon: 'warehouse', label: (r) => r.product_name, sub: (r) => 'Out of stock · ' + fmt.text(r.category_name) },
    { key: 'categories', type: 'Categories', icon: 'shapes', label: (r) => r.category_name, sub: (r) => fmt.money(r.total_revenue) },
    { key: 'suppliers', type: 'Suppliers', icon: 'factory', label: (r) => r.supplier, sub: (r) => r.country },
  ];

  function setupSearch() {
    const input = $('#globalSearch'), box = $('#searchResults'), wrap = $('#searchBox'), toggle = $('#searchToggle');
    let results = [], active = -1;

    const close = () => { box.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
    const choose = (r) => {
      close(); input.value = ''; wrap.classList.remove('is-open'); toggle.setAttribute('aria-expanded', 'false');
      NW.router.go(r.view);
      if (r.term) setTimeout(() => { const t = NW.tables.get(r.view); if (t) t.setSearch(r.term); }, 30);
    };
    const mark = () => $$('[role="option"]', box).forEach((o, i) => { o.setAttribute('aria-selected', String(i === active)); if (i === active) { input.setAttribute('aria-activedescendant', o.id); o.scrollIntoView({ block: 'nearest' }); } });

    function search() {
      const q = input.value.trim().toLowerCase();
      if (!q) { close(); return; }
      results = [];
      Object.entries(VIEWS).forEach(([v, name]) => { if (name.toLowerCase().includes(q)) results.push({ group: 'Go to', icon: 'arrow-right', main: name, sub: 'Section', view: v }); });
      const data = NW.state.data;
      if (data) {
        SOURCES.forEach((s) => {
          (data[s.key] || []).filter((r) => (String(s.label(r) ?? '') + ' ' + String(s.sub(r) ?? '')).toLowerCase().includes(q)).slice(0, 4)
            .forEach((r) => results.push({ group: s.type, icon: s.icon, main: fmt.text(s.label(r)), sub: fmt.text(s.sub(r)), view: s.key, term: String(s.label(r) ?? '') }));
        });
      }
      results = results.slice(0, 14);
      const frag = document.createDocumentFragment();
      if (!results.length) frag.appendChild(el('div', { class: 'none', text: data ? 'No matches in the loaded data.' : 'Data is still loading.' }));
      let group = '';
      results.forEach((r, i) => {
        if (r.group !== group) { group = r.group; frag.appendChild(el('div', { class: 'group', role: 'presentation', text: group })); }
        const opt = el('div', { role: 'option', id: 'sr-' + i, 'aria-selected': 'false' }, icon(r.icon), el('span', { class: 'opt-main', text: r.main }), el('span', { class: 'opt-sub', text: r.sub }));
        opt.addEventListener('mousedown', (e) => { e.preventDefault(); choose(r); });
        frag.appendChild(opt);
      });
      frag.appendChild(el('div', { class: 'foot', text: 'Searches the records currently loaded in the dashboard.' }));
      box.replaceChildren(frag);
      box.hidden = false; input.setAttribute('aria-expanded', 'true');
      active = results.length ? 0 : -1; mark();
    }

    input.addEventListener('input', NW.debounce(search, 100));
    input.addEventListener('focus', () => input.value && search());
    input.addEventListener('blur', () => setTimeout(close, 120));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); active = (active + 1) % results.length; mark(); }
      else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); active = (active - 1 + results.length) % results.length; mark(); }
      else if (e.key === 'Enter' && results[active]) { e.preventDefault(); choose(results[active]); }
      else if (e.key === 'Escape') { if (!box.hidden) { e.stopPropagation(); close(); } else { input.blur(); wrap.classList.remove('is-open'); } }
    });
    toggle.addEventListener('click', () => {
      const open = !wrap.classList.contains('is-open');
      wrap.classList.toggle('is-open', open); toggle.setAttribute('aria-expanded', String(open));
      if (open) input.focus();
    });
    document.addEventListener('keydown', (e) => {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (e.key === '/' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(tag) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (getComputedStyle(wrap).display === 'none') toggle.click(); else input.focus();
      }
    });
  }

  /* ---------- Date ---------- */
  function paintDate() {
    $('#todayDate').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }

  /* ---------- Metric toggles (segmented radio groups) ---------- */
  function setupToggles() {
    $$('[data-metric-toggle]').forEach((group) => {
      const key = group.dataset.metricToggle;
      const buttons = $$('button', group);
      const select = (btn) => {
        buttons.forEach((b) => { b.setAttribute('aria-checked', String(b === btn)); b.tabIndex = b === btn ? 0 : -1; });
        NW.charts.setMetric(key, btn.dataset.metric);
      };
      buttons.forEach((b) => {
        b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1;
        b.addEventListener('click', () => select(b));
        b.addEventListener('keydown', (e) => {
          const i = buttons.indexOf(b);
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length].focus(); select(buttons[(i + 1) % buttons.length]); }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); const n = buttons[(i - 1 + buttons.length) % buttons.length]; n.focus(); select(n); }
        });
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyLayout();
    window.addEventListener('resize', NW.debounce(applyLayout, 120));
    $('#navToggle').addEventListener('click', toggleNav);
    $('#sidebarCollapse').addEventListener('click', togglePref);
    $('#scrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
    $$('.nav-item').forEach((a) => a.addEventListener('click', () => { if (root.getAttribute('data-layout') !== 'desktop') closeDrawer(); }));
    window.addEventListener('hashchange', () => show(parseHash(), true));
    show(parseHash(), false);
    setupExportMenu(); setupFullscreen(); setupSearch(); setupToggles();
    paintDate(); setInterval(paintDate, 60000);
  });
})(window.NW);
