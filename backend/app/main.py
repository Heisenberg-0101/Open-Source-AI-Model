from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.db.session import get_db
from app.routers import (
    admin,
    api_keys,
    auth,
    datasets,
    deployments,
    models,
    ollama_runtime,
    playground,
    prompts,
    training,
    usage,
    users,
)

OPENAPI_TAGS = [
    {"name": "Authentication", "description": "User registration, login, JWT issuance, and refresh token rotation."},
    {"name": "User Profiles", "description": "Authenticated and public developer profile endpoints."},
    {"name": "Models, Versioning & Artifacts", "description": "Model registry, tag versioning, SHA-256 artifact uploads/downloads, and access permissions."},
    {"name": "Ollama AI Runtime", "description": "Managed Ollama server connectivity, allowlisted pulls, model lifecycle, configs, and streaming inference."},
    {"name": "AI Playground", "description": "Persistent multi-model playground conversation history and comparison sessions."},
    {"name": "Datasets", "description": "Dataset catalog management with pagination and visibility controls."},
    {"name": "Prompt Storage", "description": "Versioned prompt templates and parameter configs."},
    {"name": "API Keys", "description": "Scoped programmatic API key generation and revocation."},
    {"name": "Usage Tracking", "description": "Metered token and latency telemetry."},
    {"name": "Admin Management", "description": "RBAC-restricted user moderation, weight scan approval, and audit logs."},
]


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description=(
            "Production FastAPI & PostgreSQL backend for the OpenForge AI Platform. "
            "Supports JWT Bearer auth and X-API-Key authentication."
        ),
        openapi_tags=OPENAPI_TAGS,
        docs_url="/docs",
        redoc_url="/redoc",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-API-Key"],
    )

    register_exception_handlers(app)

    prefix = settings.API_V1_PREFIX
    app.include_router(auth.router, prefix=prefix)
    app.include_router(users.router, prefix=prefix)
    app.include_router(models.router, prefix=prefix)
    app.include_router(ollama_runtime.router, prefix=prefix)
    app.include_router(playground.router, prefix=prefix)
    app.include_router(datasets.router, prefix=prefix)
    app.include_router(deployments.router, prefix=prefix)
    app.include_router(prompts.router, prefix=prefix)
    app.include_router(training.router, prefix=prefix)
    app.include_router(api_keys.router, prefix=prefix)
    app.include_router(usage.router, prefix=prefix)
    app.include_router(admin.router, prefix=prefix)

    @app.get("/health", tags=["System"])
    async def health_check(db: AsyncSession = Depends(get_db)):
        await db.execute(text("SELECT 1"))
        return {"status": "ok", "database": "connected", "version": settings.APP_VERSION}

    return app


app = create_app()
