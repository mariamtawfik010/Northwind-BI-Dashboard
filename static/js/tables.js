/* Northwind BI — interactive data tables.
 *
 * A DataTable owns its card: header, search, page-size, sortable columns,
 * pagination and empty/loading states. All cell content is created with DOM
 * APIs (textContent), never innerHTML, so database values can't inject markup.
 * Search, sort and page persist across the 5-second refreshes.
 */
(function (NW) {
  'use strict';
  const { el, icon, fmt, num } = NW;

  const NUMERIC = new Set(['int', 'money', 'dec', 'pct']);
  const DEFAULT_TEXT = {
    int: (v) => fmt.int(v), money: (v) => fmt.money(v), dec: (v) => fmt.dec(v), pct: (v) => fmt.pct(v),
    text: (v) => fmt.text(v), rank: (v) => fmt.text(v), badge: (v) => fmt.text(v),
  };

  class DataTable {
    constructor(host, cfg) {
      this.host = host;
      this.cfg = cfg;
      this.rows = [];
      this.ctx = {};
      this.query = '';
      this.sort = cfg.defaultSort ? { ...cfg.defaultSort } : null;
      this.page = 1;
      this.pageSize = cfg.pageSize || 10;
      this.sig = null;
      this.loaded = false;
      this.build();
      this.renderBody();
    }

    /* ---------- structure ---------- */
    build() {
      const c = this.cfg;
      host_reset(this.host);
      this.host.classList.add('table-card', 'is-loading');

      this.search = el('input', { type: 'search', class: 'input input--search', placeholder: 'Search this table', 'aria-label': 'Search ' + c.title, autocomplete: 'off' });
      this.search.addEventListener('input', NW.debounce(() => { this.query = this.search.value.trim().toLowerCase(); this.page = 1; this.renderBody(); }, 120));

      this.sizeSel = el('select', { class: 'select', 'aria-label': 'Rows per page' },
        [5, 10, 25, 50].map((n) => el('option', { value: String(n), text: n + ' rows' })));
      this.sizeSel.value = String(this.pageSize);
      this.sizeSel.addEventListener('change', () => { this.pageSize = Number(this.sizeSel.value); this.page = 1; this.renderBody(); });

      this.csvBtn = el('button', { type: 'button', class: 'btn btn--icon btn--sm', 'aria-label': 'Export ' + c.title + ' to CSV', title: 'Export table to CSV' }, icon('download'));
      this.csvBtn.addEventListener('click', () => NW.exports && NW.exports.tableCsv(c.key));

      this.head = el('div', { class: 'card__head' },
        el('div', null, el('h3', { text: c.title }), c.subtitle ? el('p', { text: c.subtitle }) : null),
        el('div', { class: 'table-tools' },
          c.search === false ? null : el('div', { class: 'input-wrap' }, icon('search'), this.search),
          this.sizeSel, this.csvBtn));

      this.thead = el('thead');
      this.tbody = el('tbody');
      this.table = el('table', { class: 'dt' }, el('caption', { class: 'sr-only', text: c.title }), this.thead, this.tbody);
      this.skeleton = el('div', { class: 'skel-rows', 'aria-hidden': 'true' }, [0, 1, 2, 3, 4].map(() => el('span', { class: 'skel' })));
      this.emptyState = el('div', { class: 'state table-empty' },
        el('div', { class: 'state__icon' }, icon('inbox')),
        (this.emptyTitle = el('h4', { text: 'No records found' })),
        (this.emptyText = el('p', { text: c.emptyText || 'There is nothing to show here yet.' })),
        (this.emptyAction = el('button', { type: 'button', class: 'btn btn--sm', hidden: true }, icon('filter-x'), 'Clear filters')));
      this.emptyAction.addEventListener('click', () => NW.filters && NW.filters.clear());

      this.scroller = el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': c.title + ' table, scrollable' }, this.table);
      this.count = el('span', { 'aria-live': 'polite' });
      this.pager = el('nav', { class: 'pager', 'aria-label': c.title + ' pagination' });
      this.foot = el('div', { class: 'table-foot' }, this.count, this.pager);

      this.host.append(this.head, this.skeleton, this.scroller, this.emptyState, this.foot);
      this.buildHead();
    }

    buildHead() {
      NW.clear(this.thead);
      const tr = el('tr');
      this.cfg.columns.forEach((col) => {
        const numeric = NUMERIC.has(col.type);
        const th = el('th', { scope: 'col', class: numeric ? 'is-num' : col.type === 'rank' ? 'is-rank' : '' });
        if (col.sortable === false) th.appendChild(document.createTextNode(col.label));
        else {
          const btn = el('button', { type: 'button', class: 'th-btn' }, col.label, icon('chevrons-up-down'));
          btn.addEventListener('click', () => this.sortBy(col));
          th.appendChild(btn);
          th.setAttribute('aria-sort', 'none');
        }
        th.dataset.col = col.key;
        tr.appendChild(th);
      });
      this.thead.appendChild(tr);
    }

    /* ---------- data ---------- */
    setData(rows, ctx) {
      const sig = JSON.stringify([rows, ctx && ctx.sig]);
      this.ctx = ctx || {};
      this.loaded = true;
      if (sig === this.sig) return;            // nothing changed: skip DOM work
      this.sig = sig;
      const ranks = this.cfg.rank ? NW.rankBy(rows, this.cfg.rank.key, this.cfg.rank.dir) : null;
      this.rows = rows.map((r, i) => ({ ...r, __rank: ranks ? ranks[i] : i + 1 }));
      this.renderBody();
    }

    colValue(col, row) { return col.value ? col.value(row, this.ctx) : row[col.key]; }
    colText(col, row) {
      if (col.text) return col.text(row, this.ctx);
      return (DEFAULT_TEXT[col.type] || DEFAULT_TEXT.text)(this.colValue(col, row));
    }
    sortValue(col, row) {
      const v = col.sortValue ? col.sortValue(row, this.ctx) : this.colValue(col, row);
      if (col.type === 'text' && typeof v === 'string') return v.toLowerCase();
      return NUMERIC.has(col.type) || col.type === 'rank' || typeof v === 'number' ? num(v) : v;
    }

    /** Rows after search and sort (all pages) — also used for CSV export. */
    visibleRows(ignoreSearch, useDefaultOrder) {
      let rows = this.rows;
      const sortSpec = useDefaultOrder ? this.cfg.defaultSort : this.sort;
      if (this.query && !ignoreSearch) {
        rows = rows.filter((r) => this.cfg.columns.some((c) => c.searchable !== false && this.colText(c, r).toLowerCase().includes(this.query)));
      }
      if (sortSpec) {
        const col = this.cfg.columns.find((c) => c.key === sortSpec.key);
        if (col) {
          const dir = sortSpec.dir === 'asc' ? 1 : -1;
          rows = rows.slice().sort((a, b) => {
            const x = this.sortValue(col, a), y = this.sortValue(col, b);
            if (x === y) return 0;
            if (x === null || x === undefined) return 1;      // nulls always last
            if (y === null || y === undefined) return -1;
            return (x > y ? 1 : -1) * dir;
          });
        }
      }
      return rows;
    }

    sortBy(col) {
      const numericFirst = NUMERIC.has(col.type) ? 'desc' : 'asc';
      if (this.sort && this.sort.key === col.key) this.sort.dir = this.sort.dir === 'asc' ? 'desc' : 'asc';
      else this.sort = { key: col.key, dir: col.type === 'rank' ? 'asc' : numericFirst };
      this.page = 1;
      this.renderBody();
    }

    setSearch(text) {
      this.search.value = text || '';
      this.query = (text || '').trim().toLowerCase();
      this.page = 1;
      this.renderBody();
    }

    /* ---------- rendering ---------- */
    renderBody() {
      const c = this.cfg;
      this.host.classList.toggle('is-loading', !this.loaded);
      this.skeleton.hidden = this.loaded;
      this.scroller.hidden = !this.loaded;
      this.foot.hidden = !this.loaded;

      // Header sort indicators
      this.thead.querySelectorAll('th').forEach((th) => {
        const active = this.sort && this.sort.key === th.dataset.col;
        if (th.hasAttribute('aria-sort')) th.setAttribute('aria-sort', active ? (this.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      });

      const all = this.visibleRows();
      const total = this.rows.length;
      const pages = Math.max(1, Math.ceil(all.length / this.pageSize));
      this.page = Math.min(this.page, pages);
      const start = (this.page - 1) * this.pageSize;
      const slice = all.slice(start, start + this.pageSize);

      // Empty states: nothing loaded vs. nothing matching
      const empty = this.loaded && all.length === 0;
      this.host.classList.toggle('is-empty', empty);
      if (empty) {
        const filtered = NW.filters && NW.filters.activeCount() > 0;
        if (this.query) { this.emptyTitle.textContent = 'No matching rows'; this.emptyText.textContent = 'Nothing in this table matches “' + this.search.value.trim() + '”. Try a different search.'; this.emptyAction.hidden = true; }
        else if (filtered && total === 0) { this.emptyTitle.textContent = 'No results for these filters'; this.emptyText.textContent = 'Try widening the date range or clearing a filter.'; this.emptyAction.hidden = false; }
        else { this.emptyTitle.textContent = c.emptyTitle || 'No records found'; this.emptyText.textContent = c.emptyText || 'There is nothing to show here yet.'; this.emptyAction.hidden = true; }
      }

      const frag = document.createDocumentFragment();
      slice.forEach((row) => frag.appendChild(this.renderRow(row)));
      this.tbody.replaceChildren(frag);

      this.sizeSel.parentElement && (this.sizeSel.hidden = total <= 5);
      this.csvBtn.disabled = all.length === 0;
      this.count.textContent = all.length === 0 ? (total ? '0 of ' + fmt.int(total) + ' rows' : '0 rows')
        : `Showing ${fmt.int(start + 1)}–${fmt.int(start + slice.length)} of ${fmt.int(all.length)}${all.length !== total ? ' (filtered from ' + fmt.int(total) + ')' : ''}`;
      this.renderPager(pages);
    }

    renderRow(row) {
      const c = this.cfg;
      const tr = el('tr', { class: c.rowClass ? c.rowClass(row, this.ctx) : '' });
      c.columns.forEach((col) => {
        const numeric = NUMERIC.has(col.type);
        const cls = [numeric ? 'is-num' : '', col.type === 'rank' ? 'rank' : '', col.primary ? 'primary' : '', col.muted ? 'muted' : '', col.cellClass ? col.cellClass(row, this.ctx) : ''].filter(Boolean).join(' ');
        const td = el('td', { class: cls });
        let content;
        if (col.render) content = col.render(row, this.ctx, this);
        else {
          const text = this.colText(col, row);
          content = col.type === 'text' || col.primary ? this.highlight(text) : text;
        }
        if (Array.isArray(content)) content.forEach((n) => td.append(n)); else if (content !== null && content !== undefined) td.append(content);
        if (col.primary) td.title = this.colText(col, row);
        tr.appendChild(td);
      });
      return tr;
    }

    /** Wraps the search match in <mark> using text nodes only. */
    highlight(text) {
      if (!this.query || !text) return text;
      const i = text.toLowerCase().indexOf(this.query);
      if (i < 0) return text;
      return [document.createTextNode(text.slice(0, i)), el('mark', { text: text.slice(i, i + this.query.length) }), document.createTextNode(text.slice(i + this.query.length))];
    }

    renderPager(pages) {
      NW.clear(this.pager);
      this.pager.hidden = pages <= 1;
      if (pages <= 1) return;
      const go = (p) => { this.page = p; this.renderBody(); this.scroller.scrollIntoView({ block: 'nearest' }); };
      const btn = (label, p, opts = {}) => {
        const b = el('button', { type: 'button', 'aria-label': opts.aria, 'aria-current': opts.current ? 'page' : null, disabled: opts.disabled }, label);
        b.addEventListener('click', () => go(p));
        return b;
      };
      this.pager.appendChild(btn(icon('chevron-left'), this.page - 1, { aria: 'Previous page', disabled: this.page === 1 }));
      const show = new Set([1, pages, this.page - 1, this.page, this.page + 1]);
      let last = 0;
      [...show].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b).forEach((p) => {
        if (p - last > 1) this.pager.appendChild(el('span', { 'aria-hidden': 'true', text: '…' }));
        this.pager.appendChild(btn(String(p), p, { aria: 'Page ' + p, current: p === this.page }));
        last = p;
      });
      this.pager.appendChild(btn(icon('chevron-right'), this.page + 1, { aria: 'Next page', disabled: this.page === pages }));
    }

    /** Headers + rows for CSV/PDF using the exact visible (searched + sorted) data. */
    /** forReport: all rows in the table's default order, ignoring on-screen search and sort. */
    exportData(forReport) {
      const cols = this.cfg.columns.filter((c) => c.noExport !== true);
      const vis = this.visibleRows(!!forReport, !!forReport);
      return {
        title: this.cfg.title,
        headers: cols.map((c) => c.exportLabel || c.label),
        rows: vis.map((r) => cols.map((c) => {
          if (c.exportValue) return c.exportValue(r, this.ctx);
          const v = this.colValue(c, r);
          if (c.type === 'pct') return NW.isNil(v) ? '' : Math.round(Number(v) * 1000) / 10 + '%';
          if (NUMERIC.has(c.type) || c.type === 'rank') return NW.isNil(v) ? '' : Number(v);
          return v === null || v === undefined ? '' : String(v);
        })),
        textRows: vis.map((r) => cols.map((c) => this.colText(c, r))),
      };
    }
  }

  function host_reset(host) { NW.clear(host); }

  /* ---------- Table definitions ---------- */
  const share = (key, totalKey) => (row, ctx) => NW.safeDiv(row[key], ctx[totalKey]);
  const rankCol = { key: '__rank', label: 'Rank', type: 'rank', searchable: false };
  const leaderClass = (key) => (row) => (row.__rank === 1 ? 'is-leader' : '');

  const DEFS = {
    customers: {
      title: 'Customer ranking', subtitle: 'All figures are net revenue after discounts.', rank: { key: 'total_revenue', dir: 'desc' },
      columns: [rankCol,
        { key: 'customer', label: 'Customer', type: 'text', primary: true },
        { key: 'country', label: 'Country', type: 'text', muted: true },
        { key: 'total_orders', label: 'Orders', type: 'int' },
        { key: 'total_revenue', label: 'Net revenue', type: 'money', cellClass: leaderClass() },
        { key: 'share', label: 'Share of net revenue', type: 'pct', value: share('total_revenue', 'totalRevenue') }],
      emptyText: 'No customers have orders in the current view.',
    },
    products: {
      title: 'Least selling products', subtitle: 'Ranked from fewest units sold. Rank 1 is the lowest.', rank: { key: 'total_units_sold', dir: 'asc' },
      columns: [rankCol,
        { key: 'product_name', label: 'Product', type: 'text', primary: true },
        { key: 'total_units_sold', label: 'Units sold', type: 'int', cellClass: (r) => (num(r.total_units_sold) === 0 ? 'is-danger' : '') },
        { key: 'total_revenue', label: 'Total revenue', type: 'money' },
        { key: 'status', label: 'Sales status', type: 'badge', value: (r) => (num(r.total_units_sold) === 0 ? 'No sales' : 'Has sales'),
          render: (r) => (num(r.total_units_sold) === 0 ? el('span', { class: 'badge badge--danger' }, icon('circle-alert'), 'No sales') : el('span', { class: 'badge' }, 'Has sales')) }],
      rowClass: (r) => (num(r.total_units_sold) === 0 ? 'is-flagged' : ''),
      emptyText: 'No products to show in the current view.',
    },
    employees: {
      title: 'Employee order volume', subtitle: 'Orders handled per employee. Volume alone does not measure productivity.', rank: { key: 'total_orders', dir: 'desc' },
      columns: [rankCol,
        { key: 'employee_name', label: 'Employee', type: 'text', primary: true },
        { key: 'total_orders', label: 'Total orders', type: 'int', cellClass: leaderClass() },
        { key: 'share', label: 'Share of orders', type: 'pct', value: share('total_orders', 'totalEmployeeOrders') }],
      emptyText: 'No employee orders in the current view.',
    },
    shipping: {
      title: 'Shipping company detail', subtitle: 'Average days between order date and shipped date. Delivery time is not included.', rank: { key: 'average_shipping_days', dir: 'asc' }, search: false,
      columns: [{ ...rankCol, label: 'Speed rank', exportLabel: 'Speed rank (1 = fewest days)' },
        { key: 'shipping_company', label: 'Shipping company', type: 'text', primary: true },
        { key: 'total_shipped_orders', label: 'Shipped orders', type: 'int' },
        { key: 'average_shipping_days', label: 'Avg. days to ship', type: 'dec', cellClass: (r) => (r.__rank === 1 ? 'is-leader' : '') }],
      emptyText: 'No shipped orders in the current view.',
    },
    inventory: {
      title: 'Out-of-stock products', subtitle: 'Active products with zero units in stock.', pageSize: 10, defaultSort: { key: 'product_name', dir: 'asc' },
      columns: [
        { key: 'product_name', label: 'Product', type: 'text', primary: true },
        { key: 'category_name', label: 'Category', type: 'text', muted: true },
        { key: 'supplier', label: 'Supplier', type: 'text', muted: true },
        { key: 'units_in_stock', label: 'In stock', type: 'int', cellClass: () => 'is-danger' },
        { key: 'units_on_order', label: 'On order', type: 'int' },
        { key: 'reorder_level', label: 'Reorder level', type: 'int' },
        { key: 'status', label: 'Status', type: 'badge', value: (r) => (num(r.units_on_order) > 0 ? 'Out of stock · On order' : 'Out of stock · Not on order'),
          render: (r) => el('span', { class: 'cell-flex' },
            el('span', { class: 'badge badge--danger' }, icon('triangle-alert'), 'Out of stock'),
            num(r.units_on_order) > 0 ? el('span', { class: 'badge badge--success' }, 'On order') : el('span', { class: 'badge badge--warning' }, 'Not on order')) }],
      rowClass: (r) => (num(r.units_on_order) > 0 ? '' : 'is-flagged'),
      emptyTitle: 'No out-of-stock products', emptyText: 'Every active product currently has stock available.',
    },
    categories: {
      title: 'Category detail', subtitle: 'Ranked by net revenue.', rank: { key: 'total_revenue', dir: 'desc' }, defaultSort: { key: '__rank', dir: 'asc' },
      columns: [rankCol,
        { key: 'category_name', label: 'Category', type: 'text', primary: true,
          render: (r, ctx, t) => [el('span', { class: 'dot', style: `background:var(--series-${(ctx.colorIndex ? ctx.colorIndex(r.category_name) : 0) % 8 + 1})`, 'aria-hidden': 'true' }), ...[].concat(t.highlight(String(r.category_name ?? '—')))] },
        { key: 'total_units_sold', label: 'Units sold', type: 'int' },
        { key: 'total_revenue', label: 'Net revenue', type: 'money', cellClass: leaderClass() },
        { key: 'share', label: 'Share of revenue', type: 'pct', value: share('total_revenue', 'totalCategoryRevenue') }],
      emptyText: 'No category data in the current view.',
    },
    suppliers: {
      title: 'Supplier ranking', subtitle: 'Net revenue from products supplied by each company.', rank: { key: 'total_revenue', dir: 'desc' },
      columns: [rankCol,
        { key: 'supplier', label: 'Supplier', type: 'text', primary: true },
        { key: 'country', label: 'Country', type: 'text', muted: true },
        { key: 'total_products', label: 'Products', type: 'int' },
        { key: 'total_units_sold', label: 'Units sold', type: 'int' },
        { key: 'total_revenue', label: 'Net revenue', type: 'money', cellClass: leaderClass() },
        { key: 'share', label: 'Share of net revenue', type: 'pct', value: share('total_revenue', 'totalRevenue') }],
      emptyText: 'No suppliers have sales in the current view.',
    },
  };

  const instances = {};
  NW.tables = {
    init() {
      document.querySelectorAll('[data-table]').forEach((host) => {
        const key = host.dataset.table;
        if (DEFS[key]) instances[key] = new DataTable(host, { key, ...DEFS[key] });
      });
    },
    get: (key) => instances[key],
    all: () => instances,
    keys: () => Object.keys(DEFS),
  };
  document.addEventListener('DOMContentLoaded', () => NW.tables.init());
})(window.NW);
