"""Filter validation and parameterized SQL for the Northwind dashboard.

The original unfiltered queries live in app.py (QUERIES) and are untouched.
This module is used ONLY when at least one filter is supplied.

Safety model
------------
* User input is validated and converted to typed Python values (date, int, str).
* SQL text is assembled only from fixed fragments chosen by code.
* Every user value is passed to PostgreSQL as a named bind parameter
  (%(name)s). No user value is ever concatenated into SQL.

Supported filters (all optional, combinable):
    date_from / date_to  -> orders.order_date (inclusive)
    country              -> customers.country (the customer's country)
    customer             -> customers.customer_id
    category             -> products.category_id
    supplier             -> products.supplier_id

Inventory is a current-stock snapshot, so only category and supplier apply to
it; date, country and customer cannot be applied to stock levels.
"""
import re
from datetime import date

CUSTOMER_ID_RE = re.compile(r"^[A-Za-z0-9]{1,10}$")


class FilterError(ValueError):
    """Raised when a filter value is invalid. Message is safe to show users."""


def _parse_date(raw, label):
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise FilterError(f"{label} must be a valid date (YYYY-MM-DD).")


def _parse_id(raw, label):
    try:
        value = int(raw)
    except ValueError:
        raise FilterError(f"{label} is not valid.")
    if not 1 <= value <= 32767:
        raise FilterError(f"{label} is not valid.")
    return value


def parse_filters(args):
    """Validate request.args and return a dict containing only supplied filters."""
    out = {}
    raw_from = (args.get("date_from") or "").strip()
    raw_to = (args.get("date_to") or "").strip()
    if raw_from:
        out["date_from"] = _parse_date(raw_from, "Start date")
    if raw_to:
        out["date_to"] = _parse_date(raw_to, "End date")
    if "date_from" in out and "date_to" in out and out["date_from"] > out["date_to"]:
        raise FilterError("Start date must be on or before the end date.")

    country = (args.get("country") or "").strip()
    if country:
        if len(country) > 60 or any(ord(ch) < 32 for ch in country):
            raise FilterError("Country is not valid.")
        out["country"] = country

    customer = (args.get("customer") or "").strip()
    if customer:
        if not CUSTOMER_ID_RE.match(customer):
            raise FilterError("Customer is not valid.")
        out["customer"] = customer

    category = (args.get("category") or "").strip()
    if category:
        out["category"] = _parse_id(category, "Category")

    supplier = (args.get("supplier") or "").strip()
    if supplier:
        out["supplier"] = _parse_id(supplier, "Supplier")
    return out


def describe(filters):
    """JSON-safe description of the applied filters."""
    return {k: (v.isoformat() if isinstance(v, date) else v) for k, v in filters.items()}


def build_queries(f):
    """Return the eight filtered queries. Parameters are the validated dict `f`."""
    # Conditions on the order line source (CTE `fl`).
    cond = []
    if "date_from" in f:
        cond.append("o.order_date >= %(date_from)s")
    if "date_to" in f:
        cond.append("o.order_date <= %(date_to)s")
    if "country" in f:
        cond.append("c.country = %(country)s")
    if "customer" in f:
        cond.append("o.customer_id = %(customer)s")
    if "category" in f:
        cond.append("p.category_id = %(category)s")
    if "supplier" in f:
        cond.append("p.supplier_id = %(supplier)s")
    where_fl = ("WHERE " + " AND ".join(cond)) if cond else ""

    # Conditions on the product dimension itself.
    prod = []
    if "category" in f:
        prod.append("p.category_id = %(category)s")
    if "supplier" in f:
        prod.append("p.supplier_id = %(supplier)s")
    prod_and = "".join(f" AND {x}" for x in prod)       # appended after an existing WHERE
    prod_where = ("WHERE " + " AND ".join(prod)) if prod else ""

    cte = f"""
WITH fl AS (
    SELECT o.order_id, o.customer_id, o.employee_id, o.order_date,
           o.shipped_date, o.ship_via,
           od.product_id, od.unit_price, od.quantity, od.discount
    FROM orders o
    JOIN order_details od ON o.order_id = od.order_id
    JOIN customers c ON c.customer_id = o.customer_id
    JOIN products p ON p.product_id = od.product_id
    {where_fl}
), fo AS (
    SELECT DISTINCT order_id, customer_id, employee_id, order_date,
                    shipped_date, ship_via
    FROM fl
)
"""
    q = {}
    q["kpis"] = cte + """
SELECT
    ROUND(SUM(unit_price * quantity)::numeric, 2) AS gross_sales,
    ROUND(SUM(unit_price * quantity * discount)::numeric, 2) AS total_discount_amount,
    ROUND(SUM(unit_price * quantity * (1 - discount))::numeric, 2) AS total_revenue,
    COUNT(DISTINCT order_id) AS total_orders,
    COUNT(DISTINCT customer_id) AS total_customers,
    COUNT(DISTINCT product_id) AS total_products_sold,
    SUM(quantity) AS total_units_sold,
    ROUND(SUM(unit_price * quantity * (1 - discount))::numeric
          / NULLIF(COUNT(DISTINCT order_id), 0), 2) AS average_order_value,
    ROUND(SUM(unit_price * quantity * (1 - discount))::numeric
          / NULLIF(COUNT(DISTINCT customer_id), 0), 2) AS average_revenue_per_customer,
    ROUND(AVG(discount)::numeric * 100, 2) AS average_discount_percentage
FROM fl;"""

    q["customers"] = cte + """
SELECT c.company_name AS customer, c.country,
       COUNT(DISTINCT fl.order_id) AS total_orders,
       ROUND(SUM(fl.unit_price * fl.quantity * (1 - fl.discount))::numeric, 2) AS total_revenue
FROM customers c
JOIN fl ON c.customer_id = fl.customer_id
GROUP BY c.customer_id, c.company_name, c.country
ORDER BY total_revenue DESC, c.company_name
LIMIT 10;"""

    q["products"] = cte + f"""
SELECT p.product_name,
       COALESCE(SUM(fl.quantity), 0) AS total_units_sold,
       ROUND(COALESCE(SUM(fl.unit_price * fl.quantity * (1 - fl.discount)), 0)::numeric, 2) AS total_revenue
FROM products p
LEFT JOIN fl ON p.product_id = fl.product_id
{prod_where}
GROUP BY p.product_id, p.product_name
ORDER BY total_units_sold ASC, p.product_name
LIMIT 10;"""

    q["employees"] = cte + """
SELECT e.first_name || ' ' || e.last_name AS employee_name,
       COUNT(fo.order_id) AS total_orders
FROM employees e
LEFT JOIN fo ON e.employee_id = fo.employee_id
GROUP BY e.employee_id, e.first_name, e.last_name
ORDER BY total_orders DESC, employee_name;"""

    q["shipping"] = cte + """
SELECT s.company_name AS shipping_company,
       COUNT(fo.order_id) AS total_shipped_orders,
       ROUND(AVG(fo.shipped_date - fo.order_date)::numeric, 2) AS average_shipping_days
FROM shippers s
JOIN fo ON s.shipper_id = fo.ship_via
WHERE fo.shipped_date IS NOT NULL AND fo.order_date IS NOT NULL
GROUP BY s.shipper_id, s.company_name
ORDER BY average_shipping_days ASC;"""

    # Inventory is a stock snapshot: no CTE, product-level filters only.
    q["inventory"] = f"""
SELECT p.product_name, c.category_name, s.company_name AS supplier,
       p.units_in_stock, p.units_on_order, p.reorder_level
FROM products p
JOIN categories c ON p.category_id = c.category_id
JOIN suppliers s ON p.supplier_id = s.supplier_id
WHERE p.units_in_stock = 0 AND p.discontinued = 0{prod_and}
ORDER BY p.product_name;"""

    cat_where = "WHERE c.category_id = %(category)s" if "category" in f else ""
    q["categories"] = cte + f"""
SELECT c.category_name,
       COALESCE(SUM(fl.quantity), 0) AS total_units_sold,
       ROUND(COALESCE(SUM(fl.unit_price * fl.quantity * (1 - fl.discount)), 0)::numeric, 2) AS total_revenue
FROM categories c
LEFT JOIN products p ON c.category_id = p.category_id
LEFT JOIN fl ON p.product_id = fl.product_id
{cat_where}
GROUP BY c.category_id, c.category_name
ORDER BY total_units_sold ASC;"""

    sup_where = "WHERE s.supplier_id = %(supplier)s" if "supplier" in f else ""
    cat_join = " AND p.category_id = %(category)s" if "category" in f else ""
    q["suppliers"] = cte + f"""
SELECT s.company_name AS supplier, s.country,
       COUNT(DISTINCT p.product_id) AS total_products,
       COALESCE(SUM(fl.quantity), 0) AS total_units_sold,
       ROUND(COALESCE(SUM(fl.unit_price * fl.quantity * (1 - fl.discount)), 0)::numeric, 2) AS total_revenue
FROM suppliers s
LEFT JOIN products p ON s.supplier_id = p.supplier_id{cat_join}
LEFT JOIN fl ON p.product_id = fl.product_id
{sup_where}
GROUP BY s.supplier_id, s.company_name, s.country
ORDER BY total_revenue DESC, s.company_name
LIMIT 10;"""
    return q


def inventory_note(f):
    ignored = [label for key, label in
               (("date_from", "date range"), ("date_to", "date range"),
                ("country", "country"), ("customer", "customer")) if key in f]
    ignored = list(dict.fromkeys(ignored))
    if not ignored:
        return None
    return ("Inventory shows current stock levels, so the " + " and ".join(ignored)
            + " filter does not apply to it.")


# Option lists for the filter toolbar (static SQL, no user input).
OPTION_QUERIES = {
    "countries": "SELECT DISTINCT country AS value FROM customers WHERE country IS NOT NULL ORDER BY country;",
    "customers": "SELECT customer_id AS value, company_name AS label FROM customers ORDER BY company_name;",
    "categories": "SELECT category_id AS value, category_name AS label FROM categories ORDER BY category_name;",
    "suppliers": "SELECT supplier_id AS value, company_name AS label FROM suppliers ORDER BY company_name;",
    "date_range": "SELECT MIN(order_date) AS min_date, MAX(order_date) AS max_date FROM orders;",
}
