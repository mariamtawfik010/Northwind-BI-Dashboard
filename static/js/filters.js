/* Northwind BI — filter toolbar.
 *
 * Options come from /api/filters. "Apply" sends the selection to /api/dashboard
 * as query parameters; the server validates it and runs parameterized SQL.
 * Applied filters are mirrored in the URL (?country=Germany&…) so a view can be
 * bookmarked or shared, and they persist across the 5-second refreshes.
 */
(function (NW) {
  'use strict';
  const { el, icon, $ } = NW;
  const KEYS = ['date_from', 'date_to', 'country', 'customer', 'category', 'supplier'];
  const FIELD = { date_from: 'f-from', date_to: 'f-to', country: 'f-country', customer: 'f-customer', category: 'f-category', supplier: 'f-supplier' };

  let applied = {};
  let options = null;
  let loading = false;

  const form = () => $('#filterForm');
  const fromForm = () => {
    const out = {};
    KEYS.forEach((k) => { const v = $('#' + FIELD[k]).value.trim(); if (v) out[k] = v; });
    return out;
  };
  const toForm = (f) => KEYS.forEach((k) => { $('#' + FIELD[k]).value = f[k] || ''; });
  const labelOf = (list, value) => { const o = (list || []).find((x) => String(x.value) === String(value)); return o ? o.label : value; };

  function fromUrl() {
    const p = new URLSearchParams(location.search), out = {};
    KEYS.forEach((k) => { const v = (p.get(k) || '').trim(); if (v && v.length <= 60) out[k] = v; });
    if (out.date_from && out.date_to && out.date_from > out.date_to) { delete out.date_from; delete out.date_to; }
    return out;
  }
  function toUrl(f) {
    const p = new URLSearchParams();
    KEYS.forEach((k) => f[k] && p.set(k, f[k]));
    const qs = p.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* ignore */ }
  }

  function groups(f) {
    const g = [];
    if (f.date_from || f.date_to) {
      const a = f.date_from ? NW.fmt.isoDate(f.date_from) : 'start', z = f.date_to ? NW.fmt.isoDate(f.date_to) : 'latest';
      g.push({ keys: ['date_from', 'date_to'], text: 'Orders ' + a + ' – ' + z });
    }
    if (f.country) g.push({ keys: ['country'], text: 'Country: ' + f.country });
    if (f.customer) g.push({ keys: ['customer'], text: 'Customer: ' + (options ? labelOf(options.customers, f.customer) : f.customer) });
    if (f.category) g.push({ keys: ['category'], text: 'Category: ' + (options ? labelOf(options.categories, f.category) : f.category) });
    if (f.supplier) g.push({ keys: ['supplier'], text: 'Supplier: ' + (options ? labelOf(options.suppliers, f.supplier) : f.supplier) });
    return g;
  }

  function paintIndicators() {
    const g = groups(applied);
    const count = $('#filtersCount');
    count.textContent = g.length;
    count.classList.toggle('is-visible', g.length > 0);
    $('#filtersBtn').setAttribute('aria-label', g.length ? `Filters (${g.length} active)` : 'Filters');
    const bar = $('#activeFilters');
    bar.hidden = g.length === 0;
    $('#filterChips').replaceChildren(...g.map((grp) => {
      const rm = el('button', { type: 'button', 'aria-label': 'Remove filter ' + grp.text }, icon('x'));
      rm.addEventListener('click', () => { const next = { ...applied }; grp.keys.forEach((k) => delete next[k]); toForm(next); commit(next); });
      return el('span', { class: 'chip' }, el('span', { text: grp.text }), rm);
    }));
  }

  function fillSelect(id, items, placeholder) {
    const sel = $('#' + id);
    const keep = sel.value;
    sel.replaceChildren(el('option', { value: '', text: placeholder }), ...items.map((o) => el('option', { value: String(o.value), text: o.label })));
    sel.value = keep;
  }

  async function loadOptions() {
    if (options || loading) return;
    loading = true;
    try {
      const res = await fetch('/api/filters', { cache: 'no-store' });
      if (!res.ok) throw new Error('options');
      options = await res.json();
      fillSelect('f-country', options.countries.map((c) => ({ value: c, label: c })), 'All countries');
      fillSelect('f-customer', options.customers, 'All customers');
      fillSelect('f-category', options.categories, 'All categories');
      fillSelect('f-supplier', options.suppliers, 'All suppliers');
      const dr = options.date_range || {};
      ['f-from', 'f-to'].forEach((id) => { if (dr.min_date) $('#' + id).min = dr.min_date; if (dr.max_date) $('#' + id).max = dr.max_date; });
      toForm(applied);                         // restore selections from the URL
      paintIndicators();
      NW.emit('nw:filteroptions', options);
    } catch (e) { /* retried on the next successful refresh */ }
    loading = false;
  }

  function validate(f) {
    ['f-from', 'f-to'].forEach((id) => $('#' + id).removeAttribute('aria-invalid'));
    if (f.date_from && f.date_to && f.date_from > f.date_to) {
      ['f-from', 'f-to'].forEach((id) => $('#' + id).setAttribute('aria-invalid', 'true'));
      NW.toast({ tone: 'error', title: 'Check the date range', text: 'The start date must be on or before the end date.' });
      return false;
    }
    return true;
  }

  async function commit(candidate) {
    if (!validate(candidate)) return false;
    const btn = $('#filtersApply');
    btn.disabled = true;
    const ok = await NW.dashboard.applyFilters(candidate);
    btn.disabled = false;
    if (ok) {
      applied = candidate;
      toUrl(applied);
      paintIndicators();
      const n = groups(applied).length;
      NW.toast({ tone: 'success', title: n ? 'Filters applied' : 'Filters cleared', text: n ? 'Charts, tables and insights now reflect your selection.' : 'Showing all data.' });
    }
    return ok;
  }

  NW.filters = {
    init() {
      applied = fromUrl();
      toForm(applied);
      paintIndicators();
      form().addEventListener('submit', (e) => { e.preventDefault(); commit(fromForm()); });
      $('#filtersClear').addEventListener('click', () => NW.filters.clear());
      $('#chipsClear').addEventListener('click', () => NW.filters.clear());
      $('#filtersBtn').addEventListener('click', () => {
        const bar = $('#filterbar');
        bar.hidden = !bar.hidden;
        $('#filtersBtn').setAttribute('aria-expanded', String(!bar.hidden));
        if (!bar.hidden) $('#f-from').focus();
      });
    },
    current: () => ({ ...applied }),
    activeCount: () => groups(applied).length,
    loadOptions,
    /** Display names for the applied customer/category/supplier ids (used in the PDF). */
    options() {
      const o = {};
      if (options) {
        if (applied.customer) o.customer = labelOf(options.customers, applied.customer);
        if (applied.category) o.category = labelOf(options.categories, applied.category);
        if (applied.supplier) o.supplier = labelOf(options.suppliers, applied.supplier);
      }
      return o;
    },
    categoryNames: () => (options ? options.categories.map((c) => c.label) : []),
    clear() { toForm({}); return commit({}); },
  };
  document.addEventListener('DOMContentLoaded', () => NW.filters.init());
})(window.NW);
