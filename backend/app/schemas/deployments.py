import uuid
from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field


class ResourceLimitsSpec(BaseModel):
    cpu_cores: float = Field(default=4.0, ge=0.5, le=64.0)
    memory_gb: int = Field(default=16, ge=2, le=512)
    gpu_profile: str = Field(default="1x L40S (48GB)", max_length=64)
    max_concurrency: int = Field(default=8, ge=1, le=128)
    max_input_tokens: int = Field(default=8192, ge=128, le=131072)
    max_output_tokens: int = Field(default=2048, ge=64, le=16384)
    timeout_seconds: int = Field(default=60, ge=5, le=300)
    read_only_rootfs: bool = True
    drop_all_caps: bool = True
    network_isolation: Literal["internal_bridge", "egress_disabled"] = "internal_bridge"


class DeploymentCreate(BaseModel):
    slug: str = Field(min_length=2, max_length=80, pattern=r"^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$")
    model_id: str = Field(min_length=3, max_length=160)
    model_version: str = Field(default="v1.0.0", min_length=1, max_length=64)
    engine: Literal["ollama", "vllm"] = "ollama"
    visibility: Literal["public", "private"] = "private"
    rate_limit_rpm: int = Field(default=120, ge=1, le=10000)
    daily_token_quota: int = Field(default=500000, ge=1000, le=100000000)
    resource_limits: ResourceLimitsSpec = Field(default_factory=ResourceLimitsSpec)
    release_notes: str = Field(default="Initial isolated serving deployment", max_length=500)


class DeploymentVersionCreate(BaseModel):
    model_version: str = Field(min_length=1, max_length=64)
    engine: Literal["ollama", "vllm"] = "ollama"
    rate_limit_rpm: int | None = Field(default=None, ge=1, le=10000)
    resource_limits: ResourceLimitsSpec | None = None
    release_notes: str = Field(default="", max_length=500)


class DeploymentVersionOut(BaseModel):
    revision: int
    model_version: str
    engine: str
    container_image: str
    resource_limits: dict[str, Any]
    release_notes: str
    is_active: bool
    created_by: str
    created_at: datetime


class DeploymentPublicOut(BaseModel):
    id: uuid.UUID
    slug: str
    model_id: str
    active_revision: int
    model_version: str
    engine: str
    visibility: str
    status: str
    rate_limit_rpm: int
    daily_token_quota: int
    endpoint_path: str
    openai_model_alias: str
    container_isolation: dict[str, Any]
    versions: list[DeploymentVersionOut]
    created_at: datetime
    updated_at: datetime


class QuotaConfigUpdate(BaseModel):
    daily_request_limit: int = Field(ge=10, le=1000000)
    daily_token_limit: int = Field(ge=1000, le=500000000)
    monthly_token_limit: int = Field(ge=10000, le=5000000000)
    max_concurrent_requests: int = Field(ge=1, le=128)


class ChatMessageInput(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1, max_length=32000)


class OpenAIChatCompletionRequest(BaseModel):
    model: str | None = Field(default=None, max_length=160)
    messages: list[ChatMessageInput] = Field(min_length=1, max_length=64)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int = Field(default=512, ge=1, le=8192)
    stream: bool = False
