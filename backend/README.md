# OpenForge FastAPI + PostgreSQL Backend

Modular FastAPI backend featuring async SQLAlchemy 2.0, Alembic PostgreSQL migrations, Argon2id password hashing, JWT + SHA-256 API key authentication, model versioning, path-confined artifact uploads/downloads, dataset/prompt registries, usage tracking, and admin RBAC.

## Local Setup & Database Migrations

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
# Edit .env with your PostgreSQL DATABASE_URL and strong JWT_SECRET_KEY

alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

## API Documentation

- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`

## Running Automated Tests

```bash
pytest -v
```
