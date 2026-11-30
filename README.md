# InfraScan

**AI-powered crack and damage assessment for civil infrastructure**

This repository is the initial project scaffold: a React/Vite homepage and a FastAPI health endpoint, plus organized placeholders for datasets, ML work, models, and documentation. It deliberately does **not** include authentication, a database, or AI models.

## Project layout

```text
infrascan/
├── .vscode/                 # VS Code workspace recommendations/settings
├── backend/
│   ├── app/main.py          # FastAPI app and GET /health
│   ├── requirements.txt
│   └── tests/test_main.py
├── datasets/
│   ├── raw/                 # Source datasets (not committed)
│   └── processed/           # Prepared datasets (not committed)
├── docs/                    # Project documentation
├── frontend/
│   ├── src/App.jsx          # React homepage
│   └── package.json
├── ml/                      # Future ML experiments and code
├── models/                  # Future model artifacts (not committed)
├── .gitignore
└── README.md
```

## Requirements checked

The current development machine has Python 3.13.2, Node.js 24.19.0, npm 11.17.0, Git 2.55.0, and VS Code 1.134.0 available. The installed versions meet the requirements below. In Windows PowerShell, `npm` can be blocked by script execution policy; use `npm.cmd` as shown here (or use Command Prompt).

| Software | Required | Checked |
| --- | --- | --- |
| Windows | Windows 10/11 | Windows PowerShell environment |
| Python | 3.10+ | 3.13.2 |
| Node.js | 20.19+ or 22.12+ | 24.19.0 |
| npm | 10+ | 11.17.0 |
| Git | Recommended | 2.55.0 |
| VS Code | Recommended | 1.134.0 |

Python dependencies are FastAPI, Uvicorn, HTTPX (for API tests), and pytest; installed and checked versions are FastAPI 0.143.3, Uvicorn 0.54.0, HTTPX 0.28.1, and pytest 8.4.2. Frontend dependencies are React, React DOM, Vite, and the Vite React plugin; installed and checked versions are React/React DOM 19.3.1, Vite 7.3.7, and the React plugin 5.2.0. `frontend/package-lock.json` records exact frontend versions for repeatable installs.

## One-time setup (Windows PowerShell)

Open this project folder in VS Code (`code .`) and open **Terminal → New Terminal**. Run these commands from the repository root:

```powershell
# Create the project virtual environment if it doesn't already exist
py -3 -m venv .venv

# Install the API and test dependencies
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# Install the React/Vite dependencies and generate the npm lockfile
Set-Location frontend
npm.cmd install
Set-Location ..
```

If the `py` launcher is unavailable, create the environment with `python -m venv .venv` instead. VS Code's Python and Pylance extensions are recommended; the workspace settings select `.venv` automatically.

## Run locally

Start the API in one terminal, from the repository root:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --app-dir backend --host 127.0.0.1 --port 8000
```

- Health response: <http://127.0.0.1:8000/health>
- Interactive API docs: <http://127.0.0.1:8000/docs>

Start the frontend in a second terminal:

```powershell
Set-Location frontend
npm.cmd run dev
```

Open the local URL Vite prints (normally <http://localhost:5173>). The homepage is a static initialization page; no API proxy or data integration is required yet.

## Test and build

From the repository root, run the API smoke test:

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests -q
```

Build-check the frontend:

```powershell
Set-Location frontend
npm.cmd run build
Set-Location ..
```

For a manual API check, open `/health`; expect HTTP 200 and `{"status":"ok","service":"infrascan-api"}`. The React page should display **Infrastructure, in focus.** and the InfraScan brand.

## Data and future work

Put source data under `datasets/raw/` and derived data under `datasets/processed/`; both are ignored by Git. Keep dataset licenses and provenance with project notes. Model artifacts under `models/` are also ignored. These directories are placeholders only—this initialization creates no model code, weights, persistence, or user accounts.
