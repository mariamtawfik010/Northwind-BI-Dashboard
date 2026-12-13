# Northwind BI Dashboard

A professional Business Intelligence dashboard built with **Python, Flask, and PostgreSQL** to explore and analyze the Northwind database.

The project transforms relational business data into interactive analytics, helping users understand sales performance, customer behavior, product categories, inventory, and business operations.

## Live Demo

**Live Application:** [Add your Render URL here]

**GitHub Repository:** https://github.com/mariamtawfik010/Northwind-BI-Dashboard

## Technologies Used

- Python – Backend programming and data processing.
- Flask – Web application framework.
- PostgreSQL – Relational database.
- Neon – Cloud-hosted PostgreSQL database.
- HTML, CSS, JavaScript – Dashboard interface.
- Chart.js – Data visualization.
- Git & GitHub – Version control and source code management.
- Render – Web application deployment.

## Key Features

- Interactive business intelligence dashboard.
- Sales and revenue analytics.
- Customer and order analysis.
- Product and category performance.
- Inventory monitoring.
- Supplier and employee analytics.
- Dynamic filters.
- Searchable and sortable tables.
- CSV and PDF export.
- Light and dark themes.
- Automatic dashboard refresh every 5 seconds.
- Responsive user interface.
- Data-driven business insights.

## Database

The application uses the **Northwind PostgreSQL database**, consisting of 14 relational tables.

The database is hosted on **Neon**, and Flask connects to it using a secure connection string stored in an environment variable.

Database configuration:

| Setting | Value |
|---|---|
| Database Provider | Neon |
| Database Engine | PostgreSQL |
| Database Name | neondb |
| Connection Method | DATABASE_URL |

Database credentials are managed through environment variables and are not included in the source code.

## Local Setup

### 1. Clone the Repository

```bash
git clone https://github.com/mariamtawfik010/Northwind-BI-Dashboard.git

cd Northwind-BI-Dashboard
```

### 2. Create a Virtual Environment

```bash
python -m venv venv
```

Activate it on Windows:

```powershell
venv\Scripts\activate
```

### 3. Install Dependencies

```bash
pip install -r requirements.txt
```

### 4. Configure Environment Variables

Create a `.env` file in the project root directory:

```env
DATABASE_URL=your_neon_postgresql_connection_string
```

Replace the placeholder with your actual Neon connection string.

**Important:** Never commit or share your `.env` file or database credentials.

### 5. Run the Application

```bash
python app.py
```

Open your browser:

http://127.0.0.1:5000

## Deployment

The application is designed to run on **Render**, connected to the GitHub repository.

Deployment configuration:

| Setting | Value |
|---|---|
| Runtime | Python |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `gunicorn app:app` |
| Database | Neon PostgreSQL |
| Environment Variable | `DATABASE_URL` |

Add `DATABASE_URL` to the Render Environment Variables settings.

## API Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/dashboard` | Retrieves dashboard analytics data. |
| `GET /api/dashboard?date_from=&date_to=&country=&customer=&category=&supplier=` | Retrieves filtered dashboard data. |
| `GET /api/filters` | Retrieves available filter values. |

Invalid filter inputs return HTTP 400.

## Filtering and Analytics

The dashboard supports:

- Order date range.
- Customer country.
- Customer.
- Product category.
- Supplier.

Filters are validated and passed to PostgreSQL using parameterized queries to help prevent SQL injection.

Inventory represents current stock, so historical date and customer filters do not apply to inventory snapshots.

## Real-Time Updates

The dashboard uses periodic polling to refresh data every 5 seconds.

Additional behavior includes:

- Automatic refresh.
- Manual refresh.
- Connection status indicators.
- Retry with increasing delays after failures.
- Pausing updates when the browser tab is hidden.

This is near-real-time polling rather than event-driven streaming.

## Project Structure

```text
Northwind-BI-Dashboard/
│
├── app.py
├── filters.py
├── requirements.txt
├── .gitignore
├── README.md
│
├── templates/
│   ├── dashboard.html
│   └── _icons.html
│
├── static/
│   ├── css/
│   │   ├── themes.css
│   │   ├── style.css
│   │   ├── components.css
│   │   └── responsive.css
│   │
│   ├── js/
│   │   ├── utils.js
│   │   ├── theme.js
│   │   ├── charts.js
│   │   ├── tables.js
│   │   ├── insights.js
│   │   ├── filters.js
│   │   ├── exports.js
│   │   ├── shell.js
│   │   └── dashboard.js
│   │
│   └── vendor/
│
└── northwind_backup.dump (local backup, not committed)
```

## Security

- Database credentials are stored in environment variables.
- `.env` is excluded from Git.
- Database queries use parameterized SQL.
- Sensitive configuration is not committed to GitHub.

## Key Learnings

Through this project, I strengthened my practical experience in:

- Python backend development.
- Flask application development.
- PostgreSQL database integration.
- SQL querying and relational data management.
- Cloud database connectivity using Neon.
- Git and GitHub version control.
- Web application deployment using Render.
- Building interactive data analytics dashboards.

---

**Developed by:** Mariam Tawfik

**Project:** Northwind BI Dashboard