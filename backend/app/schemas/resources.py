import uuid
from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


class DatasetCreate(BaseModel):
    namespace: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-zA-Z0-9._-]+$")
    format: Literal["jsonl", "parquet", "csv"]
    row_count: int = Field(default=0, ge=0)
    size_bytes: int = Field(default=0, ge=0)
    license: str = Field(default="Apache-2.0", max_length=64)
    visibility: Literal["public", "private"] = "private"
    description: str = Field(default="", max_length=20_000)
    storage_uri: str = Field(default="", max_length=512)
    schema_definition: dict[str, Any] = Field(default_factory=dict)


class DatasetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    namespace: str
    slug: str
    format: str
    row_count: int
    size_bytes: int
    license: str
    visibility: str
    description: str
    storage_uri: str
    schema_definition: dict[str, Any]
    owner_id: uuid.UUID
    created_at: datetime


class PromptVersionCreate(BaseModel):
    system_template: str = Field(min_length=1, max_length=32_000)
    user_template: str = Field(min_length=1, max_length=32_000)
    variables_schema: dict[str, Any] = Field(default_factory=dict)
    model_params: dict[str, Any] = Field(default_factory=lambda: {"temperature": 0.2})


class PromptCreate(BaseModel):
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-zA-Z0-9._-]+$")
    description: str = Field(default="", max_length=4000)
    is_public: bool = False
    initial_version: PromptVersionCreate


class PromptVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    prompt_id: uuid.UUID
    version_number: int
    system_template: str
    user_template: str
    variables_schema: dict[str, Any]
    model_params: dict[str, Any]
    created_at: datetime


class PromptOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID
    slug: str
    description: str
    is_public: bool
    created_at: datetime
    versions: list[PromptVersionOut] = []


class APIKeyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    scopes: list[str] = Field(default_factory=lambda: ["inference:read"], min_length=1)
    rate_limit_rpm: int = Field(default=120, ge=1, le=10000)
    expires_in_days: int | None = Field(default=None, ge=1, le=3650)


class APIKeyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    key_prefix: str
    scopes: list[str]
    rate_limit_rpm: int
    last_used_at: datetime | None
    expires_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime


class APIKeyCreatedResponse(BaseModel):
    api_key: APIKeyOut
    plaintext_key: str


class UsageEventCreate(BaseModel):
    model_id: uuid.UUID | None = None
    endpoint: str = Field(min_length=1, max_length=128)
    prompt_tokens: int = Field(default=0, ge=0)
    completion_tokens: int = Field(default=0, ge=0)
    latency_ms: int = Field(default=0, ge=0)
    status_code: int = Field(default=200, ge=100, le=599)


class UsageEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    api_key_id: uuid.UUID | None
    model_id: uuid.UUID | None
    endpoint: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int
    status_code: int
    created_at: datetime


class UsageSummaryOut(BaseModel):
    total_requests: int
    total_prompt_tokens: int
    total_completion_tokens: int
    avg_latency_ms: float


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    action: str
    target_type: str
    target_id: str
    details: dict[str, Any]
    created_at: datetime


class AdminStatsOut(BaseModel):
    total_users: int
    total_models: int
    total_datasets: int
    total_prompts: int
    total_usage_events: int
