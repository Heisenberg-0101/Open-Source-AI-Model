import secrets
from functools import lru_cache
from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "OpenForge AI Platform API"
    APP_VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    DEBUG: bool = False

    DATABASE_URL: str = Field(
        default="postgresql+asyncpg://openforge:openforge@localhost:5432/openforge"
    )
    CORS_ORIGINS: str = "http://localhost:3000"

    # Read from env in production; ephemeral in-memory secret fallback for local dev
    JWT_SECRET_KEY: str = Field(default_factory=lambda: secrets.token_urlsafe(48))
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 14

    ARTIFACT_STORAGE_DIR: Path = Path("./storage/artifacts")
    MAX_UPLOAD_BYTES: int = 2 * 1024 * 1024 * 1024  # 2 GiB safety limit per HTTP upload
    USER_STORAGE_QUOTA_BYTES: int = 10 * 1024 * 1024 * 1024  # 10 GiB per-user storage quota
    BOOTSTRAP_ADMIN_EMAIL: str = ""

    # Server-controlled isolated serving runtimes (never user-supplied)
    OLLAMA_BASE_URL: str = "http://localhost:11434"
    VLLM_BASE_URL: str = ""
    OLLAMA_REQUEST_TIMEOUT_SECONDS: float = 120.0
    OLLAMA_ENFORCE_ALLOWLIST: bool = True
    OLLAMA_ALLOWED_MODELS: str = (
        "llama3.2:1b,llama3.2:3b,llama3.1:8b,qwen2.5-coder:7b,"
        "qwen2.5-coder:14b,deepseek-r1:8b,deepseek-r1:14b,"
        "mistral:7b,nomic-embed-text:latest"
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def allowed_ollama_models(self) -> list[str]:
        return [m.strip() for m in self.OLLAMA_ALLOWED_MODELS.split(",") if m.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
