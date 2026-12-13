/* Northwind BI — business insights.
 *
 * Every sentence is generated from the rows returned by the database. Each
 * insight keeps three layers apart:
 *   observed        – facts read directly from the data
 *   interpretation  – careful reading of those facts, including what the data can't tell us
 *   recommendation  – a suggested next step
 * Wording is conditional on the data; nothing is invented. "**x**" marks bold.
 */
(function (NW) {
  'use strict';
  const { fmt, num, sum, safeDiv } = NW;

  const b = (s) => '**' + s + '**';
  const list = (names) => (names.length <= 1 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);
  const plural = (n, one, many) => (n === 1 ? one : many);
  const maxBy = (rows, k) => rows.reduce((a, r) => (num(r[k]) > num(a[k]) ? r : a), rows[0]);
  const minBy = (rows, k) => rows.reduce((a, r) => (num(r[k]) < num(a[k]) ? r : a), rows[0]);

  const EMPTY = { observed: ['There is no data to analyse in the current view.'], interpretation: [], recommendation: [] };

  const GENERATORS = {
    customers(rows, c) {
      if (!rows.length) return EMPTY;
      const top = maxBy(rows, 'total_revenue');
      const total = c.totalRevenue;
      const topSum = sum(rows, 'total_revenue');
      const share = safeDiv(topSum, total);
      const second = rows.filter((r) => r !== top).sort((x, y) => num(y.total_revenue) - num(x.total_revenue))[0];
      const customerShare = safeDiv(rows.length, c.totalCustomers);
      const ordered = rows.slice().sort((x, y) => num(y.total_revenue) - num(x.total_revenue));
      return {
        observed: [
          `${b(top.customer)} (${fmt.text(top.country)}) is the highest-revenue customer with ${fmt.money(top.total_revenue)} from ${fmt.int(top.total_orders)} orders, ${fmt.pct(safeDiv(top.total_revenue, total))} of net revenue.`,
          `The top ${rows.length} customers together generated ${fmt.money(topSum)}, ${fmt.pct(share)} of net revenue.`,
        ],
        interpretation: [
          second ? `The leading customer's revenue is ${fmt.ratio(safeDiv(top.total_revenue, second.total_revenue))} that of the second-ranked customer, ${second.customer}.` : null,
          customerShare !== null && share !== null && c.totalCustomers > rows.length
            ? `These ${rows.length} customers are ${fmt.pct(customerShare)} of the ${fmt.int(c.totalCustomers)} customers with orders${share > customerShare ? ', yet they account for a larger share of revenue.' : '.'}` : null,
        ].filter(Boolean),
        recommendation: [
          `Consider retention steps for the highest-value accounts, starting with ${list(ordered.slice(0, 3).map((r) => r.customer))}, such as regular account reviews or loyalty terms. This view shows revenue and order counts but not recent activity, so check recent orders before prioritising outreach.`,
        ],
      };
    },

    products(rows) {
      if (!rows.length) return EMPTY;
      const zero = rows.filter((r) => num(r.total_units_sold) === 0);
      const lowest = minBy(rows, 'total_units_sold');
      return {
        observed: [
          `The ${rows.length} lowest-selling products sold ${fmt.int(sum(rows, 'total_units_sold'))} units in total and generated ${fmt.money(sum(rows, 'total_revenue'))}.`,
          zero.length
            ? `${b(String(zero.length))} of them recorded no sales${zero.length <= 3 ? ': ' + list(zero.map((r) => r.product_name)) : ''}.`
            : `The lowest is ${b(lowest.product_name)} with ${fmt.int(lowest.total_units_sold)} ${plural(num(lowest.total_units_sold), 'unit', 'units')} sold.`,
        ],
        interpretation: ['Low unit sales alone do not show why a product sells poorly. Price, visibility, seasonality and availability are not part of this data.'],
        recommendation: [
          zero.length
            ? 'Start with the products that have no sales: confirm they are available to order, correctly priced and visible to customers, then review the rest.'
            : 'Review pricing, availability and promotion for these products before deciding whether any change is needed.',
        ],
      };
    },

    employees(rows) {
      if (!rows.length) return EMPTY;
      const total = sum(rows, 'total_orders');
      const top = maxBy(rows, 'total_orders'), low = minBy(rows, 'total_orders');
      const ratio = safeDiv(top.total_orders, low.total_orders);
      return {
        observed: [
          `${b(top.employee_name)} handled the most orders (${fmt.int(top.total_orders)}, ${fmt.pct(safeDiv(top.total_orders, total))}); ${b(low.employee_name)} handled the fewest (${fmt.int(low.total_orders)}, ${fmt.pct(safeDiv(low.total_orders, total))}).`,
          `${fmt.int(rows.length)} employees handled ${fmt.int(total)} orders in total, an average of ${fmt.dec(safeDiv(total, rows.length))} each.`,
        ],
        interpretation: [
          ratio !== null ? `The busiest employee handled ${fmt.ratio(ratio)} as many orders as the least busy one.` : 'At least one employee handled no orders in this view.',
          'Order count reflects volume only. It does not capture order value, complexity, quality or time in role, so it is not a complete measure of productivity.',
        ],
        recommendation: ['Use this distribution as a starting point for a workload review, alongside order value and territory coverage, before drawing conclusions about individual performance.'],
      };
    },

    shipping(rows) {
      if (!rows.length) return EMPTY;
      const fast = minBy(rows, 'average_shipping_days'), slow = maxBy(rows, 'average_shipping_days');
      if (rows.length === 1) {
        return {
          observed: [`${b(fast.shipping_company)} shipped ${fmt.int(fast.total_shipped_orders)} orders, on average ${fmt.dec(fast.average_shipping_days)} days after the order date.`],
          interpretation: ['This measures order date to shipped date only, not delivery time.'], recommendation: ['Compare against other shipping companies once more data is in view.'],
        };
      }
      const gap = num(slow.average_shipping_days) - num(fast.average_shipping_days);
      return {
        observed: [
          `${b(fast.shipping_company)} has the lowest average time from order to shipment (${fmt.dec(fast.average_shipping_days)} days across ${fmt.int(fast.total_shipped_orders)} orders).`,
          `${b(slow.shipping_company)} has the highest (${fmt.dec(slow.average_shipping_days)} days across ${fmt.int(slow.total_shipped_orders)} orders), a gap of ${fmt.dec(gap)} days.`,
        ],
        interpretation: ['These are order-to-shipment times, not delivery times. Differences may reflect order mix, destinations or when orders were processed, which this data does not show.'],
        recommendation: [`Look into what drives the ${fmt.dec(gap)}-day gap before changing how orders are allocated, and confirm with delivery data if you have it.`],
      };
    },

    inventory(rows) {
      if (!rows.length) {
        return { observed: ['No active products are out of stock in the current view.'], interpretation: [], recommendation: ['Keep monitoring stock levels. This page updates automatically as inventory changes.'] };
      }
      const ordered = rows.filter((r) => num(r.units_on_order) > 0);
      const none = rows.filter((r) => !(num(r.units_on_order) > 0));
      const names = (rs) => (rs.length <= 3 ? list(rs.map((r) => r.product_name)) : `${rs.length} products`);
      return {
        observed: [
          `${b(String(rows.length))} active ${plural(rows.length, 'product has', 'products have')} zero units in stock: ${names(rows)}.`,
          `${ordered.length} ${plural(ordered.length, 'has', 'have')} units on order (${fmt.int(sum(ordered, 'units_on_order'))} units in total) and ${none.length} ${plural(none.length, 'has', 'have')} none on order.`,
        ],
        interpretation: ['Products with nothing on order are the ones where no replenishment is recorded. Whether a stock-out costs sales depends on demand, which is not part of this view.'],
        recommendation: [
          none.length
            ? `Confirm replenishment first for ${names(none)}${none.length <= 3 ? ' (supplier: ' + list([...new Set(none.map((r) => r.supplier))]) + ')' : ''}, then follow up with suppliers on products already on order.`
            : 'Follow up with suppliers on the products already on order to confirm delivery dates.',
        ],
      };
    },

    categories(rows) {
      if (!rows.length) return EMPTY;
      const total = sum(rows, 'total_revenue');
      const top = maxBy(rows, 'total_revenue'), low = minBy(rows, 'total_revenue');
      const unitsTop = maxBy(rows, 'total_units_sold');
      if (rows.length === 1) {
        return { observed: [`${b(top.category_name)} sold ${fmt.int(top.total_units_sold)} units for ${fmt.money(top.total_revenue)} net revenue.`], interpretation: [], recommendation: ['Clear the category filter to compare categories.'] };
      }
      const same = unitsTop.category_name === top.category_name;
      return {
        observed: [
          `${b(top.category_name)} leads on net revenue (${fmt.money(top.total_revenue)}, ${fmt.pct(safeDiv(top.total_revenue, total))}); ${b(low.category_name)} is lowest (${fmt.money(low.total_revenue)}, ${fmt.pct(safeDiv(low.total_revenue, total))}).`,
          same ? `${top.category_name} also sold the most units (${fmt.int(top.total_units_sold)}).` : `${b(unitsTop.category_name)} sold the most units (${fmt.int(unitsTop.total_units_sold)}).`,
        ],
        interpretation: [
          same ? `The top category earned ${fmt.ratio(safeDiv(top.total_revenue, low.total_revenue))} the revenue of the lowest.`
            : 'The revenue and unit rankings differ, so average revenue per unit varies between categories.',
        ],
        recommendation: [`Investigate demand, pricing and product range in ${low.category_name}, and compare with what is working in ${top.category_name}. This view has no history, so it cannot show whether either is rising or falling.`],
      };
    },

    suppliers(rows, c) {
      if (!rows.length) return EMPTY;
      const ordered = rows.slice().sort((x, y) => num(y.total_revenue) - num(x.total_revenue));
      const top = ordered[0];
      const top3 = ordered.slice(0, 3);
      const total = c.totalRevenue;
      return {
        observed: [
          `${b(top.supplier)} (${fmt.text(top.country)}) leads with ${fmt.money(top.total_revenue)}, ${fmt.pct(safeDiv(top.total_revenue, total))} of net revenue, from ${fmt.int(top.total_products)} products.`,
          `The top ${top3.length} suppliers account for ${fmt.pct(safeDiv(sum(top3, 'total_revenue'), total))} of net revenue; all ${rows.length} shown account for ${fmt.pct(safeDiv(sum(rows, 'total_revenue'), total))}.`,
        ],
        interpretation: ['A larger share concentrated in a few suppliers means more reliance on them if their products cannot easily be substituted. This data does not show substitutability or lead times.'],
        recommendation: [`Review continuity plans for ${list(top3.map((r) => r.supplier))}, for example agreed lead times and alternative sources for their best-selling products.`],
      };
    },
  };

  /* ---------- Rendering ---------- */
  /** Turns "a **b** c" into nodes without touching innerHTML. */
  function rich(text) {
    const parts = String(text).split('**');
    return parts.map((p, i) => (i % 2 ? NW.el('strong', { text: p }) : document.createTextNode(p)));
  }
  const BLOCKS = [
    ['observed', 'Observed data', 'database'],
    ['interpretation', 'Interpretation', 'eye'],
    ['recommendation', 'Recommendation', 'lightbulb'],
  ];

  function render(card, result, scoped) {
    const body = card.querySelector('[data-insight-body]');
    const badge = card.querySelector('[data-insight-scope]');
    if (badge) badge.hidden = !scoped;
    const frag = document.createDocumentFragment();
    BLOCKS.forEach(([k, title, ic]) => {
      const items = result[k] || [];
      if (!items.length) return;
      frag.appendChild(NW.el('div', { class: 'insight__block' },
        NW.el('h4', null, NW.icon(ic), title),
        NW.el('ul', null, items.map((t) => NW.el('li', null, rich(t))))));
    });
    body.replaceChildren(frag);
  }

  /* ---------- Overview snapshot cards ---------- */
  const SNAP = {
    customers: { title: 'Customers', icon: 'users', tone: 'blue', items: (r) => top(r, 'total_revenue', 'customer', fmt.money) },
    products: { title: 'Products', icon: 'package', tone: 'blue', items: (r) => lowest(r) },
    employees: { title: 'Employees', icon: 'user-round', tone: 'teal', items: (r) => top(r, 'total_orders', 'employee_name', (v) => fmt.int(v) + ' orders') },
    shipping: { title: 'Shipping', icon: 'truck', tone: 'teal', items: (r) => r.slice().sort((a, c) => num(a.average_shipping_days) - num(c.average_shipping_days)).slice(0, 3).map((x, _i, arr) => item(x.shipping_company, fmt.dec(x.average_shipping_days) + ' days', safeDiv(x.average_shipping_days, Math.max(...arr.map((y) => num(y.average_shipping_days) || 0))))) },
    inventory: { title: 'Inventory', icon: 'warehouse', tone: 'danger', items: (r) => r.slice(0, 3).map((x) => item(x.product_name, num(x.units_on_order) > 0 ? 'On order' : 'Not on order', null)) },
    categories: { title: 'Categories', icon: 'shapes', tone: 'blue', items: (r) => top(r, 'total_revenue', 'category_name', fmt.money) },
    suppliers: { title: 'Suppliers', icon: 'factory', tone: 'teal', items: (r) => top(r, 'total_revenue', 'supplier', fmt.money) },
  };
  function item(label, value, ratio, tone) { return { label, value, ratio, tone }; }
  function top(rows, vk, lk, f) {
    const s = rows.slice().sort((a, c) => num(c[vk]) - num(a[vk])).slice(0, 3);
    const mx = Math.max(...s.map((x) => num(x[vk]) || 0), 0);
    return s.map((x) => item(x[lk], f(x[vk]), safeDiv(x[vk], mx)));
  }
  function lowest(rows) {
    const s = rows.slice().sort((a, c) => num(a.total_units_sold) - num(c.total_units_sold)).slice(0, 3);
    const mx = Math.max(...rows.map((x) => num(x.total_units_sold) || 0), 0);
    return s.map((x) => item(x.product_name, fmt.int(x.total_units_sold) + ' units', num(x.total_units_sold) === 0 ? 0.02 : safeDiv(x.total_units_sold, mx), num(x.total_units_sold) === 0 ? 'danger' : null));
  }

  function findingCard(key, rows, c) {
    const s = SNAP[key];
    const res = GENERATORS[key](rows, c);
    const items = rows.length ? s.items(rows) : [];
    return NW.el('article', { class: 'card finding' },
      NW.el('div', { class: 'finding__head' }, NW.el('span', { class: 'kpi__icon' }, NW.icon(s.icon)), NW.el('h3', { text: s.title })),
      NW.el('p', { class: 'finding__text' }, rich(res.observed[0])),
      items.length ? NW.el('ul', { class: 'mini-bars', 'aria-label': s.title + ' highlights' }, items.map((x) => NW.el('li', { 'data-tone': x.tone || null },
        NW.el('span', { class: 'mini-bars__label', text: fmt.text(x.label), title: fmt.text(x.label) }),
        NW.el('span', { class: 'mini-bars__value', text: x.value }),
        x.ratio === null ? null : NW.el('span', { class: 'mini-bars__track', 'aria-hidden': 'true' }, NW.el('span', { class: 'mini-bars__fill', style: `width:${Math.max(2, Math.round((x.ratio || 0) * 100))}%` }))))) : null,
      NW.el('a', { class: 'finding__link', href: '#/' + key }, 'Open ' + s.title.toLowerCase() + ' analysis', NW.icon('arrow-right')));
  }

  NW.insights = {
    keys: Object.keys(GENERATORS),
    generate: (key, rows, ctx) => GENERATORS[key](rows || [], ctx || {}),
    render,
    rich,
    renderFindings(host, data, ctx) {
      host.replaceChildren(...Object.keys(SNAP).map((k) => findingCard(k, data[k] || [], ctx)));
    },
  };
})(window.NW);
