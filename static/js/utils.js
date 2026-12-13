/* Northwind BI — shared utilities. Everything lives under window.NW. */
window.NW = window.NW || {};

(function (NW) {
  'use strict';

  /* ---------- Number & date formatting (null-safe) ---------- */
  const nfInt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const nfDec = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nfMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const nfMoneyShort = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
  const nfPct = (d) => new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: d, maximumFractionDigits: d });
  const pct1 = nfPct(1);
  const pct0 = nfPct(0);

  const isNil = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v));
  const num = (v) => (isNil(v) ? null : Number(v));

  NW.fmt = {
    int: (v) => (isNil(v) ? '—' : nfInt.format(Number(v))),
    dec: (v) => (isNil(v) ? '—' : nfDec.format(Number(v))),
    money: (v) => (isNil(v) ? '—' : nfMoney.format(Number(v))),
    moneyShort: (v) => (isNil(v) ? '—' : nfMoneyShort.format(Number(v))),
    pct: (v) => (isNil(v) ? '—' : pct1.format(Number(v))),
    pct0: (v) => (isNil(v) ? '—' : pct0.format(Number(v))),
    text: (v) => (isNil(v) ? '—' : String(v)),
    date: (iso) => {
      const d = iso ? new Date(iso) : null;
      return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
    },
    time: (iso) => {
      const d = iso ? new Date(iso) : null;
      return d && !isNaN(d) ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
    },
    dateTime: (d) => d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    ratio: (v) => (isNil(v) ? '—' : (Math.round(v * 10) / 10).toFixed(1) + '×'),
    /** ISO yyyy-mm-dd -> "13 Dec 1997" without timezone drift. */
    isoDate: (s) => {
      if (!s) return '—';
      const [y, m, d] = s.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    },
  };
  NW.num = num;
  NW.isNil = isNil;

  /** Division that returns null instead of Infinity/NaN. */
  NW.safeDiv = (a, b) => (isNil(a) || isNil(b) || Number(b) === 0 ? null : Number(a) / Number(b));
  NW.sum = (rows, key) => rows.reduce((t, r) => t + (num(r[key]) || 0), 0);
  NW.same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /** Standard competition ranking ("1,2,2,4") by a numeric key. */
  NW.rankBy = (rows, key, dir) => {
    const sorted = rows.map((r, i) => ({ i, v: num(r[key]) }))
      .sort((a, b) => (dir === 'asc' ? 1 : -1) * ((a.v ?? -Infinity) - (b.v ?? -Infinity)) || a.i - b.i);
    const ranks = new Array(rows.length);
    sorted.forEach((s, idx) => { ranks[s.i] = idx > 0 && s.v === sorted[idx - 1].v ? ranks[sorted[idx - 1].i] : idx + 1; });
    return ranks;
  };

  /* ---------- Safe DOM helpers (never innerHTML with data) ---------- */
  const SVG_NS = 'http://www.w3.org/2000/svg';

  NW.icon = (name, cls) => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  };

  /** el('div', {class:'x', 'aria-label':'y', onclick: fn}, 'text', childNode) */
  NW.el = (tag, attrs, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  };

  NW.clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); return node; };
  NW.$ = (sel, root) => (root || document).querySelector(sel);
  NW.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  NW.escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Safe localStorage wrappers (private mode / blocked storage). */
  NW.store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
  };

  /* ---------- Toasts ---------- */
  const TOAST_ICONS = { success: 'circle-check', error: 'circle-alert', warning: 'triangle-alert', info: 'info' };
  let lastToast = { key: '', at: 0 };

  NW.toast = ({ tone = 'info', title, text, timeout = 4200 }) => {
    const host = document.getElementById('toasts');
    if (!host) return;
    const key = tone + title + (text || '');
    if (key === lastToast.key && Date.now() - lastToast.at < 1500) return; // de-duplicate bursts
    lastToast = { key, at: Date.now() };
    const node = NW.el('div', { class: 'toast', 'data-tone': tone, role: tone === 'error' ? 'alert' : 'status' },
      NW.icon(TOAST_ICONS[tone] || 'info'),
      NW.el('div', { class: 'toast__text' }, NW.el('strong', { text: title }), text ? NW.el('span', { text }) : null),
      NW.el('button', { type: 'button', class: 'btn btn--icon btn--sm', 'aria-label': 'Dismiss notification', onclick: () => close() }, NW.icon('x'))
    );
    let timer;
    const close = () => {
      clearTimeout(timer);
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 220);
    };
    host.appendChild(node);
    while (host.children.length > 4) host.firstChild.remove();
    timer = setTimeout(close, timeout);
  };

  /** Fires after the first successful paint of an element-less custom event. */
  NW.emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  NW.on = (name, fn) => document.addEventListener(name, (e) => fn(e.detail, e));

  NW.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
})(window.NW);
