import os
from datetime import datetime
from decimal import Decimal

from dotenv import load_dotenv
load_dotenv()
import psycopg
from psycopg.rows import dict_row
from flask import Flask, jsonify, render_template, request

import filters as nwfilters

app = Flask(__name__)

# Defaults match the connection settings in the original notebook.
# Override these with environment variables when needed.
DB_CONFIG = {
    "user": os.getenv("DB_USER", "postgres"),
    "password": os.getenv("DB_PASS", "12345"),
    "host": os.getenv("DB_HOST", "localhost"),
    "port": int(os.getenv("DB_PORT", "5433")),
    "dbname": os.getenv("DB_NAME", "Draft"),
}

def connect_db():
    database_url = os.getenv("DATABASE_URL")

    if database_url:
        return psycopg.connect(
            database_url,
            row_factory=dict_row
        )

    return psycopg.connect(
        **DB_CONFIG,
        row_factory=dict_row
    )

QUERIES = {'kpis': 'SELECT\n    ROUND(SUM(od.unit_price * od.quantity)::numeric, 2)\n        AS gross_sales,\n\n    ROUND(SUM(od.unit_price * od.quantity * od.discount)::numeric, 2)\n        AS total_discount_amount,\n\n    ROUND(SUM(od.unit_price * od.quantity * (1 - od.discount))::numeric, 2)\n        AS total_revenue,\n\n    COUNT(DISTINCT o.order_id)\n        AS total_orders,\n\n    COUNT(DISTINCT o.customer_id)\n        AS total_customers,\n\n    COUNT(DISTINCT od.product_id)\n        AS total_products_sold,\n\n    SUM(od.quantity)\n        AS total_units_sold,\n\n    ROUND(\n        SUM(od.unit_price * od.quantity * (1 - od.discount))::numeric\n        / NULLIF(COUNT(DISTINCT o.order_id), 0), 2\n    ) AS average_order_value,\n\n    ROUND(\n        SUM(od.unit_price * od.quantity * (1 - od.discount))::numeric\n        / NULLIF(COUNT(DISTINCT o.customer_id), 0), 2\n    ) AS average_revenue_per_customer,\n\n    ROUND(AVG(od.discount)::numeric * 100, 2)\n        AS average_discount_percentage\n\nFROM public.orders o\nJOIN public.order_details od\n    ON o.order_id = od.order_id;', 'customers': 'SELECT\n    c.company_name AS customer,\n    c.country,\n    COUNT(DISTINCT o.order_id) AS total_orders,\n    ROUND(\n        SUM(od.unit_price * od.quantity * (1 - od.discount))::numeric, 2\n    ) AS total_revenue\nFROM customers c\nJOIN orders o\n    ON c.customer_id = o.customer_id\nJOIN order_details od\n    ON o.order_id = od.order_id\nGROUP BY c.customer_id, c.company_name, c.country\nORDER BY total_revenue DESC\nLIMIT 10;', 'products': 'SELECT\n    p.product_name,\n    COALESCE(SUM(od.quantity), 0) AS total_units_sold,\n    ROUND(\n        COALESCE(\n            SUM(od.unit_price * od.quantity * (1 - od.discount)), 0\n        )::numeric, 2\n    ) AS total_revenue\nFROM products p\nLEFT JOIN order_details od\n    ON p.product_id = od.product_id\nGROUP BY p.product_id, p.product_name\nORDER BY total_units_sold ASC\nLIMIT 10;', 'employees': "SELECT\n    e.first_name || ' ' || e.last_name AS employee_name,\n    COUNT(o.order_id) AS total_orders\nFROM employees e\nLEFT JOIN orders o\n    ON e.employee_id = o.employee_id\nGROUP BY e.employee_id, e.first_name, e.last_name\nORDER BY total_orders DESC;", 'shipping': 'SELECT\n    s.company_name AS shipping_company,\n    COUNT(o.order_id) AS total_shipped_orders,\n    ROUND(\n        AVG(o.shipped_date - o.order_date)::numeric, 2\n    ) AS average_shipping_days\nFROM shippers s\nJOIN orders o\n    ON s.shipper_id = o.ship_via\nWHERE o.shipped_date IS NOT NULL\n    AND o.order_date IS NOT NULL\nGROUP BY s.shipper_id, s.company_name\nORDER BY average_shipping_days ASC;', 'inventory': 'SELECT\n    p.product_name,\n    c.category_name,\n    s.company_name AS supplier,\n    p.units_in_stock,\n    p.units_on_order,\n    p.reorder_level\nFROM products p\nJOIN categories c\n    ON p.category_id = c.category_id\nJOIN suppliers s\n    ON p.supplier_id = s.supplier_id\nWHERE p.units_in_stock = 0\n    AND p.discontinued = 0\nORDER BY p.product_name;', 'categories': 'SELECT\n    c.category_name,\n    COALESCE(SUM(od.quantity), 0) AS total_units_sold,\n    ROUND(\n        COALESCE(\n            SUM(od.unit_price * od.quantity * (1 - od.discount)), 0\n        )::numeric, 2\n    ) AS total_revenue\nFROM categories c\nLEFT JOIN products p\n    ON c.category_id = p.category_id\nLEFT JOIN order_details od\n    ON p.product_id = od.product_id\nGROUP BY c.category_id, c.category_name\nORDER BY total_units_sold ASC;', 'suppliers': 'SELECT\n    s.company_name AS supplier,\n    s.country,\n    COUNT(DISTINCT p.product_id) AS total_products,\n    COALESCE(SUM(od.quantity), 0) AS total_units_sold,\n    ROUND(\n        COALESCE(\n            SUM(od.unit_price * od.quantity * (1 - od.discount)), 0\n        )::numeric, 2\n    ) AS total_revenue\nFROM suppliers s\nLEFT JOIN products p\n    ON s.supplier_id = p.supplier_id\nLEFT JOIN order_details od\n    ON p.product_id = od.product_id\nGROUP BY s.supplier_id, s.company_name, s.country\nORDER BY total_revenue DESC\nLIMIT 10;'}

def make_json_safe(value):
    if isinstance(value, Decimal):
        return float(value)
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value

def get_rows(cursor, query, params=None):
    cursor.execute(query, params)
    return [
        {key: make_json_safe(value) for key, value in row.items()}
        for row in cursor.fetchall()
    ]

def get_dashboard_data(active_filters=None):
    """Return dashboard data.

    With no filters this runs the original QUERIES exactly as before.
    With filters it runs the parameterized variants from filters.py.
    """
    # A new connection and fresh SQL execution on every refresh.
    with connect_db() as connection:
        with connection.cursor() as cursor:
            if active_filters:
                queries = nwfilters.build_queries(active_filters)
                data = {name: get_rows(cursor, query, active_filters) for name, query in queries.items()}
            else:
                data = {name: get_rows(cursor, query) for name, query in QUERIES.items()}

    data["kpis"] = data["kpis"][0] if data["kpis"] else {}
    data["out_of_stock_count"] = len(data["inventory"])
    data["updated_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
    data["filters"] = nwfilters.describe(active_filters or {})
    data["notes"] = []
    if active_filters:
        note = nwfilters.inventory_note(active_filters)
        if note:
            data["notes"].append(note)
    return data

def error_response(error):
    """Log full details server-side; return only a generic message to the browser."""
    app.logger.exception("Dashboard request failed")
    if isinstance(error, psycopg.OperationalError):
        return jsonify({"error": "The database is not reachable.", "kind": "connection"}), 503
    return jsonify({"error": "The dashboard could not load data. Please try again.", "kind": "server"}), 500

@app.after_request
def no_cache_api(response):
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response

@app.route("/")
def index():
    return render_template("dashboard.html")

@app.route("/api/dashboard")
def dashboard_api():
    try:
        active = nwfilters.parse_filters(request.args)
    except nwfilters.FilterError as invalid:
        return jsonify({"error": str(invalid), "kind": "invalid_filter"}), 400
    try:
        return jsonify(get_dashboard_data(active))
    except Exception as error:
        return error_response(error)

@app.route("/api/filters")
def filter_options_api():
    """Values for the filter toolbar dropdowns (read-only, no user input)."""
    try:
        with connect_db() as connection:
            with connection.cursor() as cursor:
                options = {name: get_rows(cursor, query) for name, query in nwfilters.OPTION_QUERIES.items()}
        options["countries"] = [row["value"] for row in options["countries"]]
        options["date_range"] = options["date_range"][0] if options["date_range"] else {}
        return jsonify(options)
    except Exception as error:
        return error_response(error)

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.getenv("APP_PORT", "5000")), debug=False)
