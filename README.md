<<<<<<< HEAD
# Northwind Business Intelligence

A Flask + PostgreSQL analytics workspace for the Northwind database. It refreshes from the database every 5 seconds and has light/dark themes, filters, searchable tables, CSV and PDF export, and data-driven business insights.

## Run it

```bash
pip install -r requirements.txt
python app.py
```

Then open <http://127.0.0.1:5000>.

The database connection is unchanged. Defaults match your notebook, and each can be overridden with an environment variable:

| Variable  | Default     |
|-----------|-------------|
| `DB_USER` | `postgres`  |
| `DB_PASS` | `12345`     |
| `DB_HOST` | `localhost` |
| `DB_PORT` | `5433`      |
| `DB_NAME` | `Draft`     |
| `APP_PORT`| `5000`      |

No internet connection is needed to view the dashboard: Chart.js, jsPDF, the Inter font and the Lucide icons are bundled in `static/vendor/` (and the icon sprite in `templates/_icons.html`).

## API

| Endpoint | Purpose |
|----------|---------|
| `GET /api/dashboard` | All dashboard data. With no parameters it runs the original eight queries exactly as before. |
| `GET /api/dashboard?date_from=&date_to=&country=&customer=&category=&supplier=` | The same data, filtered. Every parameter is optional and validated; invalid input returns HTTP 400. |
| `GET /api/filters` | Values for the filter drop-downs and the available order-date range. |

Errors return a generic message and a `kind` (`connection`, `server` or `invalid_filter`). Full details are logged to the Flask console only.

## Filters

| Filter | Applies to |
|--------|-----------|
| Order date range | Revenue, orders, customers, units, employees, shipping, products, categories, suppliers |
| Customer country | Same as above (the **customer's** country) |
| Customer | Same as above |
| Product category | Sales figures **and** inventory |
| Supplier | Sales figures **and** inventory |

Inventory is a snapshot of current stock, so the date, country and customer filters cannot apply to it. The Inventory page says so when one of them is active. Supplier *country* is not a filter.

Filtered queries are built in `filters.py`: values are validated into typed Python values and passed to PostgreSQL as bind parameters, never concatenated into SQL.

## Real-time refresh

* The page requests `/api/dashboard` every 5 seconds, plus on demand with the refresh button.
* A new request never starts while one is running (a request slower than 12 seconds is cancelled).
* Charts and tables update in place, and only when their data changed.
* If a refresh fails, the last good data stays on screen, a banner shows the time of the last successful update, and the app retries with back-off (5 → 10 → 20 → 30 s). The status pill shows **Connecting**, **Connected**, **Refreshing**, **Disconnected** (database/server unreachable or slow) or **Error** (server error).
* Polling pauses while the browser tab is hidden and resumes when you return.
* This is near-real-time polling, not event-driven streaming.

## Themes

Light is the default. The choice is stored in `localStorage` (`nw-theme`). A tiny inline script in `<head>` applies it before the first paint, so the wrong theme never flashes. All colors live in CSS variables in `static/css/themes.css`. Chart.js reads those variables, so charts re-color without being rebuilt. The sidebar state is stored as `nw-sidebar`.

## Project layout

```
app.py                  Flask app, original eight queries, routes
filters.py              Filter validation and parameterized SQL (new)
templates/
  dashboard.html        Page structure
  _icons.html           Lucide icon sprite
static/css/
  themes.css            Color tokens (light + dark)
  style.css             Base styles, sidebar, top bar, layout
  components.css        Cards, KPIs, tables, filters, toasts, states
  responsive.css        Desktop / tablet / mobile layouts
static/js/
  utils.js              Formatting, safe DOM helpers, toasts
  theme.js              Theme toggle
  charts.js             Chart.js configuration and updates
  tables.js             Searchable, sortable, paginated tables
  insights.js           Data-driven business insights
  filters.js            Filter toolbar
  exports.js            CSV and PDF export
  shell.js              Sidebar, routing, search, fullscreen, menus
  dashboard.js          Polling, status, rendering
static/vendor/          Chart.js, jsPDF, jsPDF-AutoTable, Inter (licences included)
```

## Notes

* Net revenue = `unit_price × quantity × (1 − discount)`, as in the original queries.
* "Shipping days" is the time from order date to shipped date. It is not delivery time.
* Employee order counts measure workload volume, not productivity.
* The overview shows no growth rates or period comparisons, because the database holds no historical snapshots to compare against.
* Global search covers the records currently loaded in the dashboard (for example the top 10 customers), not the whole database.
