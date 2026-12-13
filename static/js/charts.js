/* Northwind BI — Chart.js wrappers.
 *
 * - One Chart instance per chart; refreshes update the instance (no destroy/recreate).
 * - Colors are read from CSS variables, so charts follow the active theme.
 * - Charts in hidden views are rendered lazily when their view is shown.
 * - toImage() renders a light-theme copy off-screen for the PDF report.
 */
(function (NW) {
  'use strict';
  const { fmt, num } = NW;

  const registry = {};   // key -> Chart instance
  const store = {};      // key -> { rows, ctx }
  const dirty = new Set();
  const metric = { shipping: 'days', categories: 'revenue' };
  let probe = null;

  /* ---------- Theme tokens ---------- */
  function readTokens(el) {
    const cs = getComputedStyle(el);
    const g = (n) => cs.getPropertyValue(n).trim();
    return {
      text: g('--chart-text'), textStrong: g('--text'), grid: g('--chart-grid'), surface: g('--chart-surface'),
      bar: g('--chart-bar'), barMuted: g('--chart-bar-muted'), danger: g('--danger'), accent2: g('--accent-2'),
      tipBg: g('--chart-tooltip-bg'), tipText: g('--chart-tooltip-text'), tipMuted: g('--chart-tooltip-muted'),
      series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => g('--series-' + i)),
      font: getComputedStyle(document.body).fontFamily,
    };
  }
  function lightTokens() {
    if (!probe) {
      probe = document.createElement('div');
      probe.setAttribute('data-theme', 'light');
      probe.hidden = true;
      document.body.appendChild(probe);
    }
    return readTokens(probe);
  }

  /* ---------- Shared pieces ---------- */
  const truncate = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1).trimEnd() + '…' : String(s));

  /** Draws the value at the end of each bar (also makes zero-length bars readable). */
  const valueLabels = {
    id: 'valueLabels',
    afterDatasetsDraw(chart, _args, opts) {
      if (!opts || !opts.format) return;
      const ds = chart.data.datasets[0];
      const meta = chart.getDatasetMeta(0);
      const { ctx } = chart;
      ctx.save();
      ctx.font = `600 12px ${opts.font}`;
      ctx.fillStyle = opts.color;
      meta.data.forEach((bar, i) => {
        const v = ds.data[i];
        if (v === null || v === undefined) return;
        const text = opts.format(v, i);
        if (opts.horizontal) {
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(text, Math.max(bar.x, bar.base) + 8, bar.y);
        } else {
          ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          ctx.fillText(text, bar.x, Math.min(bar.y, bar.base) - 6);
        }
      });
      ctx.restore();
    },
  };

  /** Shows the metric total in the doughnut hole. */
  const doughnutCenter = {
    id: 'doughnutCenter',
    afterDraw(chart, _args, opts) {
      if (!opts || !opts.value) return;
      const { ctx, chartArea: a } = chart;
      const cx = (a.left + a.right) / 2, cy = (a.top + a.bottom) / 2;
      const r = Math.min(a.right - a.left, a.bottom - a.top) / 2;
      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = opts.muted; ctx.font = `500 ${Math.max(11, r * 0.11)}px ${opts.font}`;
      ctx.fillText(opts.label, cx, cy - r * 0.16);
      ctx.fillStyle = opts.color; ctx.font = `700 ${Math.max(14, r * 0.2)}px ${opts.font}`;
      ctx.fillText(opts.value, cx, cy + r * 0.1);
      ctx.restore();
    },
  };

  function tooltip(t, callbacks) {
    return {
      backgroundColor: t.tipBg, titleColor: t.tipText, bodyColor: t.tipText, footerColor: t.tipMuted,
      borderColor: 'rgba(255,255,255,.08)', borderWidth: 1, padding: 12, cornerRadius: 8, boxPadding: 4,
      titleFont: { family: t.font, size: 13, weight: '600' }, bodyFont: { family: t.font, size: 12.5 },
      titleMarginBottom: 6, bodySpacing: 4, displayColors: false, caretSize: 6, callbacks,
    };
  }

  function barOptions(t, { horizontal, valueFormat, tickFormat, labelFormat, callbacks, split }) {
    const valueAxis = {
      beginAtZero: true, grace: '14%', border: { display: false },
      grid: { color: t.grid, drawTicks: false }, ticks: { color: t.text, font: { family: t.font, size: 11.5 }, padding: 8, maxTicksLimit: 6, callback: tickFormat },
    };
    const catAxis = {
      border: { display: false }, grid: { display: false },
      ticks: {
        color: t.text, font: { family: t.font, size: 12.5 }, padding: 6, autoSkip: false,
        callback(value) {
          const label = this.getLabelForValue(value);
          if (split) return String(label).split(' ');
          return truncate(label, this.chart.width < 480 ? 14 : 24);
        },
      },
    };
    return {
      responsive: true, maintainAspectRatio: false, indexAxis: horizontal ? 'y' : 'x',
      animation: { duration: 450, easing: 'easeOutQuart' },
      layout: { padding: { top: horizontal ? 2 : 22, right: horizontal ? 8 : 4 } },
      interaction: { mode: 'nearest', axis: horizontal ? 'y' : 'x', intersect: false },
      scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
      plugins: {
        legend: { display: false },
        tooltip: tooltip(t, callbacks),
        valueLabels: { format: valueFormat, color: t.textStrong, font: t.font, horizontal },
      },
    };
  }

  function barDataset(label, values, colors, horizontal) {
    return {
      label, data: values, backgroundColor: colors, hoverBackgroundColor: colors,
      borderRadius: horizontal ? { topRight: 4, bottomRight: 4 } : { topLeft: 4, topRight: 4 },
      borderSkipped: false, maxBarThickness: horizontal ? 24 : 44, categoryPercentage: 0.8, barPercentage: 0.85,
    };
  }

  const extreme = (values, kind) => {
    let idx = -1;
    values.forEach((v, i) => { if (v === null) return; if (idx < 0 || (kind === 'max' ? v > values[idx] : v < values[idx])) idx = i; });
    return idx;
  };
  const highlightColors = (values, idx, t) => values.map((_, i) => (i === idx ? t.bar : t.barMuted));
  const share = (v, total) => { const s = NW.safeDiv(v, total); return s === null ? '—' : fmt.pct(s); };

  /* ---------- Definitions ---------- */
  const DEFS = {
    customers: {
      type: 'bar',
      empty: (rows) => !rows.length,
      build(rows, ctx, t) {
        const values = rows.map((r) => num(r.total_revenue));
        const lead = extreme(values, 'max');
        return {
          type: 'bar',
          data: { labels: rows.map((r) => r.customer), datasets: [barDataset('Net revenue', values, highlightColors(values, lead, t), true)] },
          options: barOptions(t, {
            horizontal: true, valueFormat: (v) => fmt.moneyShort(v), tickFormat: (v) => fmt.moneyShort(v),
            callbacks: {
              title: (items) => items[0].label,
              label: (c) => { const r = rows[c.dataIndex]; return [`Net revenue: ${fmt.money(r.total_revenue)}`, `Share of total: ${share(r.total_revenue, ctx.totalRevenue)}`, `Orders: ${fmt.int(r.total_orders)}`, `Country: ${fmt.text(r.country)}`]; },
            },
          }),
        };
      },
      describe: (rows) => `Horizontal bar chart of the top ${rows.length} customers by net revenue. Highest: ${rows[0] ? rows[0].customer + ' at ' + fmt.money(rows[0].total_revenue) : 'n/a'}. The table below lists every value.`,
    },

    products: {
      type: 'bar',
      empty: (rows) => !rows.length,
      build(rows, ctx, t) {
        const values = rows.map((r) => num(r.total_units_sold));
        const colors = values.map((v) => (v === 0 ? t.danger : t.bar));
        return {
          type: 'bar',
          data: { labels: rows.map((r) => r.product_name), datasets: [barDataset('Units sold', values, colors, true)] },
          options: barOptions(t, {
            horizontal: true, valueFormat: (v) => (v === 0 ? '0 · no sales' : fmt.int(v)), tickFormat: (v) => fmt.int(v),
            callbacks: {
              title: (items) => items[0].label,
              label: (c) => { const r = rows[c.dataIndex]; return [`Units sold: ${fmt.int(r.total_units_sold)}`, `Revenue: ${fmt.money(r.total_revenue)}`]; },
            },
          }),
        };
      },
      describe: (rows) => `Horizontal bar chart of the ${rows.length} products with the fewest units sold. ${rows.filter((r) => num(r.total_units_sold) === 0).length} have no sales. The table below lists every value.`,
    },

    employees: {
      type: 'bar',
      empty: (rows) => !rows.length,
      build(rows, ctx, t) {
        const values = rows.map((r) => num(r.total_orders));
        const lead = extreme(values, 'max');
        return {
          type: 'bar',
          data: { labels: rows.map((r) => r.employee_name), datasets: [barDataset('Orders handled', values, highlightColors(values, lead, t), false)] },
          options: barOptions(t, {
            horizontal: false, split: true, valueFormat: (v) => fmt.int(v), tickFormat: (v) => fmt.int(v),
            callbacks: {
              title: (items) => items[0].label,
              label: (c) => { const r = rows[c.dataIndex]; return [`Orders handled: ${fmt.int(r.total_orders)}`, `Share of orders: ${share(r.total_orders, ctx.totalEmployeeOrders)}`, `Rank: ${ctx.ranks ? ctx.ranks[c.dataIndex] : c.dataIndex + 1}`]; },
            },
          }),
        };
      },
      describe: (rows) => `Bar chart of orders handled by each of ${rows.length} employees. Most orders: ${rows[0] ? rows[0].employee_name + ' with ' + fmt.int(rows[0].total_orders) : 'n/a'}. The table below lists every value.`,
    },

    shipping: {
      type: 'bar',
      empty: (rows) => !rows.length,
      build(rows, ctx, t) {
        const days = metric.shipping === 'days';
        const values = rows.map((r) => num(days ? r.average_shipping_days : r.total_shipped_orders));
        const lead = extreme(values, days ? 'min' : 'max');
        return {
          type: 'bar',
          data: { labels: rows.map((r) => r.shipping_company), datasets: [barDataset(days ? 'Average shipping days' : 'Shipped orders', values, highlightColors(values, lead, t), false)] },
          options: barOptions(t, {
            horizontal: false, valueFormat: (v) => (days ? fmt.dec(v) + ' d' : fmt.int(v)), tickFormat: (v) => (days ? fmt.dec(v) : fmt.int(v)),
            callbacks: {
              title: (items) => items[0].label,
              label: (c) => { const r = rows[c.dataIndex]; return [`Average days from order to shipment: ${fmt.dec(r.average_shipping_days)}`, `Shipped orders: ${fmt.int(r.total_shipped_orders)}`]; },
            },
          }),
        };
      },
      describe: (rows) => `Bar chart comparing ${rows.length} shipping companies by ${metric.shipping === 'days' ? 'average days between order and shipment' : 'number of shipped orders'}. The table below lists every value.`,
    },

    categories: {
      type: 'doughnut',
      empty: (rows) => !rows.length || rows.every((r) => !(num(metric.categories === 'revenue' ? r.total_revenue : r.total_units_sold) > 0)),
      build(rows, ctx, t) {
        const rev = metric.categories === 'revenue';
        const key = rev ? 'total_revenue' : 'total_units_sold';
        const sorted = rows.slice().sort((a, b) => (num(b[key]) || 0) - (num(a[key]) || 0));
        const values = sorted.map((r) => num(r[key]) || 0);
        const total = values.reduce((a, b) => a + b, 0);
        const colors = sorted.map((r) => t.series[ctx.colorIndex(r.category_name) % 8]);
        return {
          type: 'doughnut',
          data: { labels: sorted.map((r) => r.category_name), datasets: [{ data: values, backgroundColor: colors, borderColor: t.surface, borderWidth: 2, hoverOffset: 6 }] },
          options: {
            responsive: true, maintainAspectRatio: false, cutout: '64%',
            animation: { duration: 450, easing: 'easeOutQuart' },
            layout: { padding: 6 },
            onResize(chart, size) { chart.options.plugins.legend.position = size.width > 560 ? 'right' : 'bottom'; },
            plugins: {
              legend: {
                position: 'right',
                labels: { color: t.textStrong, usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 10, boxHeight: 10, padding: 14, font: { family: t.font, size: 12.5 } },
              },
              tooltip: tooltip(t, {
                title: (items) => items[0].label,
                label: (c) => {
                  const r = sorted[c.dataIndex];
                  return [`${rev ? 'Net revenue' : 'Units sold'}: ${rev ? fmt.money(r.total_revenue) : fmt.int(r.total_units_sold)}`, `Share: ${share(c.parsed, total)}`,
                    `${rev ? 'Units sold' : 'Net revenue'}: ${rev ? fmt.int(r.total_units_sold) : fmt.money(r.total_revenue)}`];
                },
              }),
              doughnutCenter: { label: rev ? 'Net revenue' : 'Units sold', value: rev ? fmt.moneyShort(total) : fmt.int(total), color: t.textStrong, muted: t.text, font: t.font },
            },
          },
        };
      },
      describe: (rows) => `Doughnut chart of ${rows.length} product categories by ${metric.categories === 'revenue' ? 'net revenue' : 'units sold'}. Exact values and shares are in the table below.`,
    },

    suppliers: {
      type: 'bar',
      empty: (rows) => !rows.length,
      build(rows, ctx, t) {
        const values = rows.map((r) => num(r.total_revenue));
        const lead = extreme(values, 'max');
        return {
          type: 'bar',
          data: { labels: rows.map((r) => r.supplier), datasets: [barDataset('Net revenue', values, highlightColors(values, lead, t), true)] },
          options: barOptions(t, {
            horizontal: true, valueFormat: (v) => fmt.moneyShort(v), tickFormat: (v) => fmt.moneyShort(v),
            callbacks: {
              title: (items) => items[0].label,
              label: (c) => { const r = rows[c.dataIndex]; return [`Net revenue: ${fmt.money(r.total_revenue)}`, `Share of total: ${share(r.total_revenue, ctx.totalRevenue)}`, `Units sold: ${fmt.int(r.total_units_sold)}`, `Products: ${fmt.int(r.total_products)}`, `Country: ${fmt.text(r.country)}`]; },
            },
          }),
        };
      },
      describe: (rows) => `Horizontal bar chart of the top ${rows.length} suppliers by net revenue. Highest: ${rows[0] ? rows[0].supplier + ' at ' + fmt.money(rows[0].total_revenue) : 'n/a'}. The table below lists every value.`,
    },
  };

  const PLUGINS = { customers: [valueLabels], products: [valueLabels], employees: [valueLabels], shipping: [valueLabels], suppliers: [valueLabels], categories: [doughnutCenter] };

  /* ---------- Rendering ---------- */
  const canvasOf = (key) => document.getElementById('chart-' + key);
  const cardOf = (key) => document.querySelector(`[data-chart-card="${key}"]`);
  const isVisible = (el) => !!el && el.getClientRects().length > 0;

  function render(key, mode) {
    const st = store[key], def = DEFS[key], canvas = canvasOf(key), card = cardOf(key);
    if (!st || !def || !canvas || !window.Chart) return;
    const empty = def.empty(st.rows);
    card.classList.toggle('is-empty', empty);
    const descEl = card.querySelector('[data-chart-desc]');
    if (descEl && !empty) { const d = def.describe(st.rows, st.ctx); descEl.textContent = d; }
    if (empty) {
      if (registry[key]) { registry[key].destroy(); delete registry[key]; }
      return;
    }
    if (!isVisible(canvas)) { dirty.add(key); return; }   // render when its view is shown
    dirty.delete(key);
    const cfg = def.build(st.rows, st.ctx, readTokens(document.documentElement));
    const existing = registry[key];
    if (existing && existing.config.type === cfg.type) {
      existing.data = cfg.data;
      existing.options = cfg.options;
      existing.update(mode);
    } else {
      if (existing) existing.destroy();
      cfg.plugins = PLUGINS[key];
      registry[key] = new Chart(canvas, cfg);
    }
  }

  function setDefaults() {
    if (!window.Chart) return;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.color = getComputedStyle(document.documentElement).getPropertyValue('--chart-text').trim();
    Chart.defaults.animation.duration = 450;
  }

  NW.charts = {
    /** Store new rows and update the chart in place. */
    update(key, rows, ctx) {
      store[key] = { rows: rows || [], ctx: ctx || {} };
      render(key);
    },
    setMetric(key, value) {
      if (!(key in metric) || metric[key] === value) return;
      metric[key] = value;
      render(key);
    },
    getMetric: (key) => metric[key],
    /** Re-read theme colors for every chart (no recreation). */
    retheme() {
      setDefaults();
      Object.keys(store).forEach((k) => render(k, 'none'));
    },
    /** Called when a view becomes visible: draw pending charts and fix sizes. */
    flush() {
      Array.from(dirty).forEach((k) => render(k));
      Object.values(registry).forEach((c) => c.resize());
    },
    resizeAll() { Object.values(registry).forEach((c) => c.resize()); },
    /** Light-theme PNG of a chart for the PDF report. */
    toImage(key, rows, ctx, width, height) {
      const def = DEFS[key];
      if (!def || !window.Chart || !rows || !rows.length || def.empty(rows)) return null;
      const t = lightTokens();
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const cfg = def.build(rows, ctx, t);
      cfg.plugins = PLUGINS[key];
      cfg.options.responsive = false;
      cfg.options.animation = false;
      cfg.options.devicePixelRatio = 2;
      cfg.options.onResize = undefined;
      if (cfg.type === 'doughnut') cfg.options.plugins.legend.position = 'right';
      const chart = new Chart(canvas, cfg);
      const url = canvas.toDataURL('image/png');
      chart.destroy();
      return url;
    },
  };

  NW.on('nw:themechange', () => NW.charts.retheme());
  document.addEventListener('DOMContentLoaded', setDefaults);
})(window.NW);
