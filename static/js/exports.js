/* Northwind BI — exports (CSV and PDF).
 * Every value is taken from the dashboard's current database response or from
 * the table the user is looking at (with its search and sort applied).
 */
(function (NW) {
  'use strict';
  const { fmt } = NW;

  const stamp = () => new Date().toISOString().slice(0, 10);

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /** RFC 4180 quoting, plus a guard against spreadsheet formula injection. */
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    let s = typeof v === 'number' ? String(v) : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(headers, rows) {
    return '﻿' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  /* ---------- KPI summary (shared by CSV and PDF) ---------- */
  function kpiRows(data) {
    const k = data.kpis || {};
    return [
      ['Total Net Revenue', fmt.money(k.total_orders ? k.total_revenue : 0), 'Revenue after discounts', k.total_revenue],
      ['Total Orders', fmt.int(k.total_orders), 'Distinct orders placed', k.total_orders],
      ['Total Customers', fmt.int(k.total_customers), 'Customers with at least one order', k.total_customers],
      ['Average Order Value', fmt.money(k.average_order_value), 'Average net revenue per order', k.average_order_value],
      ['Total Units Sold', fmt.int(k.total_units_sold), 'Total quantity across all order lines', k.total_units_sold],
      ['Out-of-Stock Products', fmt.int(data.out_of_stock_count), 'Active products with zero units in stock', data.out_of_stock_count],
    ];
  }

  function filterSummary(filters) {
    const f = filters || {};
    const parts = [];
    if (f.date_from || f.date_to) parts.push('Orders ' + (f.date_from ? fmt.isoDate(f.date_from) : 'start') + ' to ' + (f.date_to ? fmt.isoDate(f.date_to) : 'latest'));
    if (f.country) parts.push('Country: ' + f.country);
    const opts = NW.filters && NW.filters.options ? NW.filters.options() : null;
    ['customer', 'category', 'supplier'].forEach((k) => { if (f[k]) parts.push(k[0].toUpperCase() + k.slice(1) + ': ' + (opts && opts[k] ? opts[k] : f[k])); });
    return parts.length ? parts.join('; ') : 'None (all data)';
  }

  /* ---------- CSV ---------- */
  function tableCsv(key) {
    const t = NW.tables.get(key);
    if (!t || !t.loaded) { NW.toast({ tone: 'warning', title: 'Nothing to export yet', text: 'Wait for the data to finish loading.' }); return; }
    const d = t.exportData();
    if (!d.rows.length) { NW.toast({ tone: 'warning', title: 'No rows to export', text: 'The table is empty for the current search or filters.' }); return; }
    download(new Blob([toCsv(d.headers, d.rows)], { type: 'text/csv;charset=utf-8' }), `northwind-${key}-${stamp()}.csv`);
    NW.toast({ tone: 'success', title: 'CSV exported', text: `${d.rows.length} ${d.rows.length === 1 ? 'row' : 'rows'} from “${d.title}”.` });
  }

  function kpiCsv() {
    const data = NW.state.data;
    if (!data) { NW.toast({ tone: 'warning', title: 'Nothing to export yet', text: 'Wait for the data to finish loading.' }); return; }
    const rows = kpiRows(data).map((r) => [r[0], r[3] === null || r[3] === undefined ? '' : Number(r[3]), r[2]]);
    download(new Blob([toCsv(['Metric', 'Value', 'Description'], rows)], { type: 'text/csv;charset=utf-8' }), `northwind-kpi-summary-${stamp()}.csv`);
    NW.toast({ tone: 'success', title: 'CSV exported', text: 'KPI summary.' });
  }

  /* ---------- PDF ---------- */
  // Standard PDF fonts cover Latin-1 only; map common typography and drop the rest.
  const pdfText = (s) => String(s ?? '')
    .replace(/\*\*/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\u0009\u000A -ÿ]/g, '?');

  const NAVY = [23, 43, 77], ACCENT = [57, 119, 213], MUTED = [102, 112, 133], INK = [29, 41, 57];

  const SECTIONS = [
    { key: 'customers', title: 'Customers: Top 10 by net revenue', chart: 'customers' },
    { key: 'products', title: 'Products: Least selling', chart: 'products' },
    { key: 'employees', title: 'Employees: Order performance', chart: 'employees' },
    { key: 'shipping', title: 'Shipping: Company performance', chart: 'shipping', note: 'Shipping days measure the time between order placement and shipment, not delivery time.' },
    { key: 'inventory', title: 'Inventory: Out-of-stock products' },
    { key: 'categories', title: 'Categories: Performance', chart: 'categories' },
    { key: 'suppliers', title: 'Suppliers: Top 10 by net revenue', chart: 'suppliers' },
  ];

  function pdf() {
    const data = NW.state.data;
    if (!data) { NW.toast({ tone: 'warning', title: 'Nothing to export yet', text: 'Wait for the data to finish loading.' }); return; }
    if (!window.jspdf || !window.jspdf.jsPDF) { NW.toast({ tone: 'error', title: 'PDF library unavailable', text: 'The PDF component did not load. Reload the page and try again.' }); return; }
    NW.toast({ tone: 'info', title: 'Building PDF report', text: 'This takes a moment.', timeout: 2500 });

    setTimeout(() => {
      try {
        const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
        const W = 210, H = 297, M = 14, CW = W - M * 2;
        const now = new Date();
        let y;

        // Title band
        doc.setFillColor(...NAVY); doc.rect(0, 0, W, 30, 'F');
        doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(19);
        doc.text('Northwind Business Intelligence', M, 14);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5);
        doc.text('Performance report', M, 22);
        doc.setFontSize(9);
        doc.text('Generated ' + pdfText(fmt.dateTime(now)), W - M, 14, { align: 'right' });
        doc.text('Data refreshed ' + pdfText(fmt.time(data.updated_at)), W - M, 22, { align: 'right' });

        doc.setTextColor(...MUTED); doc.setFontSize(9);
        doc.text(doc.splitTextToSize('Filters applied: ' + pdfText(filterSummary(data.filters)), CW), M, 37);
        y = 44;

        // KPI summary
        doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
        doc.text('Key performance indicators', M, y);
        doc.autoTable({
          startY: y + 3, head: [['Metric', 'Value', 'Description']],
          body: kpiRows(data).map((r) => [pdfText(r[0]), pdfText(r[1]), pdfText(r[2])]),
          theme: 'grid', margin: { left: M, right: M },
          styles: { fontSize: 9.5, cellPadding: 2.6, textColor: INK, lineColor: [229, 234, 240] },
          headStyles: { fillColor: NAVY, textColor: 255 },
          columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 42 } },
        });
        y = doc.lastAutoTable.finalY + 10;

        const room = (need) => { if (y + need > H - 18) { doc.addPage(); y = 20; } };

        SECTIONS.forEach((s) => {
          const table = NW.tables.get(s.key);
          const rows = data[s.key] || [];
          room(s.chart ? 125 : 45);          // keep heading, chart and table start together
          doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
          doc.text(pdfText(s.title), M, y);
          doc.setDrawColor(...ACCENT); doc.setLineWidth(0.6); doc.line(M, y + 1.8, M + 16, y + 1.8);
          y += 7;

          if (s.note) {
            doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
            const lines = doc.splitTextToSize(pdfText(s.note), CW);
            doc.text(lines, M, y); y += lines.length * 4 + 1;
          }

          if (!rows.length) {
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...MUTED);
            doc.text('No records in the current view.', M, y + 2); y += 12; return;
          }

          if (s.chart) {
            const img = NW.charts.toImage(s.chart, rows, NW.dashboard.chartContext(s.chart), 1000, 420);
            if (img) { const h = CW * 0.42; room(h + 4); doc.addImage(img, 'PNG', M, y, CW, h); y += h + 4; }
          }

          const d = table.exportData(true);
          const numeric = d.rows[0] ? d.rows[0].map((v) => typeof v === 'number' || /%$/.test(String(v))) : [];
          const MAX = 40;
          room(24);
          doc.autoTable({
            startY: y, head: [d.headers.map(pdfText)], body: d.textRows.slice(0, MAX).map((r) => r.map(pdfText)),
            theme: 'striped', margin: { left: M, right: M, bottom: 18 },
            styles: { fontSize: 8.5, cellPadding: 2, textColor: INK, overflow: 'linebreak' },
            headStyles: { fillColor: NAVY, textColor: 255, fontSize: 8.5 },
            alternateRowStyles: { fillColor: [245, 247, 250] },
            columnStyles: Object.fromEntries(numeric.map((n, i) => [i, n ? { halign: 'right' } : {}])),
          });
          y = doc.lastAutoTable.finalY + 3;
          if (d.rows.length > MAX) {
            doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(...MUTED);
            doc.text(`Showing the first ${MAX} of ${d.rows.length} rows.`, M, y + 2); y += 5;
          }

          // Insight text (observed + recommendation)
          const ins = NW.insights.generate(s.key, rows, NW.dashboard.chartContext(s.key));
          const block = [['Observed', ins.observed], ['Recommendation', ins.recommendation]];
          block.forEach(([label, items]) => {
            (items || []).forEach((t, n) => {
              const lines = doc.splitTextToSize(pdfText(t), CW - 28);
              room(lines.length * 4 + 3);
              doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...ACCENT);
              if (n === 0) doc.text(label, M, y + 4);
              doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK);
              doc.text(lines, M + 28, y + 4); y += lines.length * 4 + 2;
            });
          });
          y += 8;
        });

        // Footer on every page
        const pages = doc.getNumberOfPages();
        for (let i = 1; i <= pages; i++) {
          doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
          doc.text('Northwind Business Intelligence', M, H - 8);
          doc.text(`Page ${i} of ${pages}`, W - M, H - 8, { align: 'right' });
        }

        doc.save(`Northwind-Report-${stamp()}.pdf`);
        NW.toast({ tone: 'success', title: 'PDF report downloaded', text: `${pages} ${pages === 1 ? 'page' : 'pages'}, generated from the latest data.` });
      } catch (err) {
        console.error(err);
        NW.toast({ tone: 'error', title: 'PDF export failed', text: 'The report could not be created. Please try again.' });
      }
    }, 60);
  }

  NW.exports = {
    tableCsv, kpiCsv, pdf,
    /** CSV for whichever view is open: its table, or the KPI summary on the overview. */
    currentCsv() { const v = NW.router && NW.router.current(); return v && v !== 'overview' ? tableCsv(v) : kpiCsv(); },
  };
})(window.NW);
