/* Northwind BI — dashboard controller.
 *
 * Responsibilities: fetch /api/dashboard (every 5 s and on demand), track
 * connection status, keep the last good data when a refresh fails, and push
 * data into charts, tables, insights and KPI cards — skipping any part whose
 * data did not change.
 */
(function (NW) {
  'use strict';
  const { $, $$, fmt, num, sum } = NW;

  const POLL_MS = 5000;                       // existing 5-second refresh
  const TIMEOUT_MS = 12000;                   // treat slower responses as a failure
  const BACKOFF_MS = [5000, 10000, 20000, 30000];
  const CHART_KEYS = ['customers', 'products', 'employees', 'shipping', 'categories', 'suppliers'];

  const state = NW.state = {
    data: null,            // last successfully loaded response
    lastSuccess: null,     // Date of last successful refresh
    filters: {},           // filters the displayed data was loaded with
    status: 'connecting',
    failures: 0,
    lastError: null,
    nextAt: null,          // when the next automatic attempt is due
  };

  let inflight = null;
  let timer = null;
  let ctx = {};
  const sigs = {};         // key -> last rendered signature (change detection)
  const prevKpi = {};

  /* ---------- Status & banner ---------- */
  const STATUS_TEXT = { connecting: 'Connecting', connected: 'Connected', refreshing: 'Refreshing', disconnected: 'Disconnected', error: 'Error' };

  function setStatus(s) {
    state.status = s;
    const node = $('#status');
    node.dataset.state = s;
    $('#statusText').textContent = STATUS_TEXT[s];
    $('#refreshBtn').classList.toggle('spin', s === 'refreshing' || s === 'connecting');
    $('#refreshBtn').setAttribute('aria-busy', String(s === 'refreshing' || s === 'connecting'));
    paintTime();
  }

  function paintTime() {
    const t = $('#statusTime');
    const ok = state.lastSuccess;
    const time = ok ? fmt.time(ok.toISOString()) : null;
    let text;
    if (state.failures > 0 && state.status !== 'refreshing') {
      const secs = state.nextAt ? Math.max(0, Math.ceil((state.nextAt - Date.now()) / 1000)) : null;
      text = (time ? `Last successful update ${time}` : 'No data loaded yet') + (secs !== null ? ` · retry in ${secs}s` : '');
    } else if (state.status === 'refreshing') {
      text = time ? `Refreshing… last update ${time}` : 'Loading data…';
    } else if (time) {
      const ago = Math.max(0, Math.round((Date.now() - ok.getTime()) / 1000));
      t.replaceChildren(document.createTextNode('Updated '), NW.el('b', { class: 'num', text: time }), NW.el('span', { class: 'status__relative', text: ` · ${ago}s ago` }));
      paintBanner();
      return;
    } else text = 'Waiting for first update';
    t.textContent = text;
    paintBanner();
  }

  const ERROR_COPY = {
    connection: ['Cannot reach the database', 'The server could not connect to PostgreSQL. Check that the database is running and the connection settings are correct.'],
    network: ['Cannot reach the server', 'The dashboard server is not responding. Check that the Flask app is still running.'],
    timeout: ['The server is responding slowly', 'The request took longer than 12 seconds and was cancelled.'],
    server: ['The server reported an error', 'The server could not load the data. Details are in the Flask console.'],
  };

  function paintBanner() {
    const banner = $('#banner');
    const failing = state.failures > 0 && state.data;
    banner.hidden = !failing;
    if (!failing) return;
    const [title] = ERROR_COPY[state.lastError] || ERROR_COPY.server;
    const secs = state.nextAt ? Math.max(0, Math.ceil((state.nextAt - Date.now()) / 1000)) : 0;
    $('#bannerText').textContent = `${title}. Showing data from ${fmt.time(state.lastSuccess.toISOString())}. Retrying in ${secs}s.`;
    banner.className = 'banner ' + (state.status === 'error' ? 'banner--danger' : 'banner--warning');
  }

  function showFatal(kind) {
    const [title, text] = ERROR_COPY[kind] || ERROR_COPY.server;
    $('#appErrorTitle').textContent = title;
    $('#appErrorText').textContent = text;
    document.body.dataset.state = 'failed';
  }

  /* ---------- Fetching ---------- */
  function buildUrl(filters) {
    const p = new URLSearchParams();
    Object.entries(filters || {}).forEach(([k, v]) => v && p.set(k, v));
    const qs = p.toString();
    return '/api/dashboard' + (qs ? '?' + qs : '');
  }

  function schedule(ms) {
    clearTimeout(timer);
    state.nextAt = Date.now() + ms;
    timer = setTimeout(tick, ms);
  }
  function tick() {
    if (document.hidden) { schedule(POLL_MS); return; }   // pause while the tab is in the background
    load();
  }

  /**
   * Loads data. Returns true on success. `filters` (optional) are committed
   * only if the request succeeds. A request is never started while another is
   * running, except when new filters supersede it.
   */
  async function load({ manual = false, filters = null } = {}) {
    if (inflight) {
      if (!filters) { if (manual) NW.toast({ tone: 'info', title: 'Refresh already in progress' }); return false; }
      inflight.superseded = true; inflight.ctrl.abort();
    }
    clearTimeout(timer);
    state.nextAt = null;
    const mine = inflight = { ctrl: new AbortController(), superseded: false, timedOut: false };
    const timeout = setTimeout(() => { mine.timedOut = true; mine.ctrl.abort(); }, TIMEOUT_MS);
    setStatus(state.data ? 'refreshing' : 'connecting');

    let ok = false;
    try {
      const res = await fetch(buildUrl(filters || state.filters), { signal: mine.ctrl.signal, cache: 'no-store', headers: { Accept: 'application/json' } });
      let body = null;
      try { body = await res.json(); } catch (e) { /* non-JSON error page */ }
      if (!res.ok) {
        const err = new Error((body && body.error) || 'Request failed');
        err.kind = (body && body.kind) || (res.status >= 500 ? 'server' : 'invalid_filter');
        throw err;
      }
      if (!body || !body.kpis) { const err = new Error('Unexpected response'); err.kind = 'server'; throw err; }

      if (filters) state.filters = filters;
      const hadFailures = state.failures > 0;
      state.data = body;
      state.lastSuccess = new Date();
      state.failures = 0; state.lastError = null;
      render(body);
      setStatus('connected');
      if (hadFailures) NW.toast({ tone: 'success', title: 'Connection restored', text: 'Live updates have resumed.' });
      else if (manual) NW.toast({ tone: 'success', title: 'Data refreshed', text: 'Updated at ' + fmt.time(state.lastSuccess.toISOString()) + '.' });
      NW.filters.loadOptions();
      ok = true;
    } catch (err) {
      if (mine.superseded) return false;                       // a newer request owns the status now
      let kind = err.kind || 'network';
      if (mine.timedOut) kind = 'timeout';
      else if (err.name === 'TypeError') kind = 'network';

      if (kind === 'invalid_filter') {                          // user input problem, not a connection problem
        NW.toast({ tone: 'error', title: 'Filters could not be applied', text: err.message });
        setStatus(state.data ? 'connected' : 'error');
      } else {
        state.failures += 1; state.lastError = kind;
        setStatus(kind === 'server' ? 'error' : 'disconnected');
        if (!state.data) showFatal(kind);
        if (filters) NW.toast({ tone: 'error', title: 'Filters could not be applied', text: (ERROR_COPY[kind] || ERROR_COPY.server)[0] + '. Your previous view is unchanged.' });
        else if (state.failures === 1) NW.toast({ tone: 'warning', title: (ERROR_COPY[kind] || ERROR_COPY.server)[0], text: state.data ? 'Showing the last loaded data. Retrying automatically.' : 'Retrying automatically.' });
      }
    } finally {
      clearTimeout(timeout);
      if (inflight === mine) {
        inflight = null;
        schedule(state.failures ? BACKOFF_MS[Math.min(state.failures - 1, BACKOFF_MS.length - 1)] : POLL_MS);
        paintTime();
      }
    }
    return ok;
  }

  /* ---------- Rendering ---------- */
  function buildContext(d) {
    const k = d.kpis || {};
    const names = [...new Set([...(NW.filters.categoryNames() || []), ...(d.categories || []).map((c) => c.category_name)])].sort();
    return {
      totalRevenue: num(k.total_revenue), totalCustomers: num(k.total_customers),
      totalEmployeeOrders: sum(d.employees || [], 'total_orders'), totalCategoryRevenue: sum(d.categories || [], 'total_revenue'),
      colorIndex: (n) => Math.max(0, names.indexOf(n)),
      sig: [num(k.total_revenue), sum(d.employees || [], 'total_orders'), sum(d.categories || [], 'total_revenue'), names.join('|')],
    };
  }

  function setKpi(key, text) {
    const card = $(`[data-kpi="${key}"]`);
    if (!card) return;
    const v = card.querySelector('[data-kpi-value]');
    if (v.textContent !== text) {
      v.textContent = text;
      if (prevKpi[key] !== undefined) { card.classList.remove('is-updated'); void card.offsetWidth; card.classList.add('is-updated'); }
    }
    prevKpi[key] = text;
  }

  function renderKpis(d) {
    const k = d.kpis || {};
    const none = !num(k.total_orders);
    setKpi('revenue', fmt.money(none ? 0 : k.total_revenue));
    setKpi('orders', fmt.int(k.total_orders ?? 0));
    setKpi('customers', fmt.int(k.total_customers ?? 0));
    setKpi('aov', none ? '—' : fmt.money(k.average_order_value));
    setKpi('units', fmt.int(k.total_units_sold ?? 0));
    const n = num(d.out_of_stock_count) || 0;
    setKpi('stock', fmt.int(n));
    const card = $('[data-kpi="stock"]');
    card.dataset.tone = n > 0 ? 'danger' : 'teal';
    let flag = card.querySelector('.kpi__flag');
    if (!flag) { flag = NW.el('span', { class: 'kpi__flag' }); card.appendChild(flag); }
    flag.className = 'kpi__flag badge ' + (n > 0 ? 'badge--danger' : 'badge--success');
    flag.replaceChildren(NW.icon(n > 0 ? 'triangle-alert' : 'circle-check'), n > 0 ? 'Replenishment needed' : 'All active products in stock');
    const count = $('#navInventoryCount');
    count.textContent = n; count.classList.toggle('is-visible', n > 0);
  }

  function renderInventoryStats(rows) {
    const ordered = rows.filter((r) => num(r.units_on_order) > 0).length;
    const set = (k, v) => { const c = $(`[data-stat="${k}"] [data-kpi-value]`); if (c) c.textContent = fmt.int(v); };
    set('oos', rows.length); set('ordered', ordered); set('notordered', rows.length - ordered);
  }

  function changed(key, value) {
    const s = JSON.stringify(value);
    if (sigs[key] === s) return false;
    sigs[key] = s; return true;
  }

  function render(d) {
    document.body.dataset.state = 'ready';
    ctx = buildContext(d);
    renderKpis(d);

    CHART_KEYS.forEach((key) => {
      if (changed('chart:' + key, [d[key], ctx.sig])) NW.charts.update(key, d[key], ctx);
    });
    NW.tables.keys().forEach((key) => { const t = NW.tables.get(key); if (t) t.setData(d[key] || [], ctx); });
    renderInventoryStats(d.inventory || []);

    NW.insights.keys.forEach((key) => {
      if (!changed('insight:' + key, [d[key], ctx.sig, !!Object.keys(d.filters || {}).length])) return;
      const card = $(`[data-insight="${key}"]`);
      if (card) NW.insights.render(card, NW.insights.generate(key, d[key], ctx), Object.keys(d.filters || {}).length > 0);
    });
    if (changed('findings', [d, ctx.sig])) NW.insights.renderFindings($('#findings'), d, ctx);

    const note = $('#inventoryNote');
    const text = (d.notes || []).join(' ');
    note.hidden = !text;
    note.querySelector('.banner__text').textContent = text;
  }

  /* ---------- Public API ---------- */
  NW.dashboard = {
    refresh: (manual) => load({ manual: !!manual }),
    applyFilters: (filters) => load({ filters }),
    chartContext: () => ctx,
  };

  document.addEventListener('DOMContentLoaded', () => {
    state.filters = NW.filters.current();                      // filters restored from the URL
    $('#refreshBtn').addEventListener('click', () => load({ manual: true }));
    $('#bannerRetry').addEventListener('click', () => load({ manual: true }));
    $('#appErrorRetry').addEventListener('click', () => { document.body.dataset.state = 'loading'; load({ manual: true }); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.lastSuccess && Date.now() - state.lastSuccess.getTime() > POLL_MS && !inflight) load();
    });
    setInterval(paintTime, 1000);
    setStatus('connecting');
    load();
  });
})(window.NW);
