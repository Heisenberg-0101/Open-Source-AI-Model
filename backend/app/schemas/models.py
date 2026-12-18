import uuid
from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class ModelCreate(BaseModel):
    namespace: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    slug: str = Field(min_length=2, max_length=120, pattern=r"^[a-zA-Z0-9._-]+$")
    task_type: Literal["chat", "code", "reasoning", "vision", "embedding", "tool-calling", "summarization"]
    supported_tasks: list[str] = Field(default_factory=list)
    architecture: str = Field(min_length=1, max_length=64)
    framework: str = Field(default="llama.cpp", min_length=1, max_length=64)
    creator_name: str = Field(default="", max_length=120)
    parameters_b: float = Field(gt=0, le=2000)
    context_length: int = Field(ge=128, le=2_000_000)
    license: str = Field(default="Apache-2.0", min_length=1, max_length=64)
    visibility: Literal["public", "private"] = "public"
    readme_markdown: str = Field(default="", max_length=100_000)


class ModelUpdate(BaseModel):
    task_type: Literal["chat", "code", "reasoning", "vision", "embedding", "tool-calling", "summarization"] | None = None
    supported_tasks: list[str] | None = None
    framework: str | None = Field(default=None, min_length=1, max_length=64)
    license: str | None = Field(default=None, min_length=1, max_length=64)
    visibility: Literal["public", "private"] | None = None
    readme_markdown: str | None = Field(default=None, max_length=100_000)


class ModelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    namespace: str
    slug: str
    task_type: str
    supported_tasks: list[str]
    architecture: str
    framework: str
    creator_name: str
    parameters_b: float
    context_length: int
    license: str
    license_status: str
    visibility: str
    readme_markdown: str
    downloads_count: int
    stars_count: int
    scan_status: str
    owner_id: uuid.UUID
    created_at: datetime
    updated_at: datetime


class ModelVersionCreate(BaseModel):
    tag: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    format: Literal["gguf", "safetensors", "onnx", "pytorch", "lora_adapter"]
    quantization: str | None = Field(default=None, max_length=32)
    modelfile_template: str = Field(default="", max_length=32_000)
    release_notes: str = Field(default="", max_length=10_000)


class ModelArtifactOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    version_id: uuid.UUID
    filename: str
    sha256: str
    size_bytes: int
    content_type: str
    scan_status: str
    executable_safe: bool
    scan_findings: list[str]
    downloads_count: int
    created_at: datetime


class ModelVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    model_id: uuid.UUID
    tag: str
    format: str
    quantization: str | None
    modelfile_template: str
    release_notes: str
    total_size_bytes: int
    created_at: datetime
    artifacts: list[ModelArtifactOut] = []


class ModelPermissionPut(BaseModel):
    user_id: uuid.UUID
    permission: Literal["read", "write", "admin"]


class ModelPermissionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    model_id: uuid.UUID
    user_id: uuid.UUID
    permission: str
    granted_by: uuid.UUID
    created_at: datetime


class LicenseVerifyRequest(BaseModel):
    license: str = Field(min_length=1, max_length=64)
    attest_compliance: bool = False


class ModelSafetyReportCreate(BaseModel):
    category: Literal["malware", "unsafe_weights", "license_violation", "misleading_card", "inappropriate_content"]
    severity: Literal["low", "medium", "high", "critical"] = "medium"
    reason: str = Field(min_length=10, max_length=2000)
    artifact_filename: str | None = Field(default=None, max_length=255)


class ModelSafetyReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    model_id: uuid.UUID
    reporter_user_id: uuid.UUID
    category: str
    severity: str
    reason: str
    artifact_filename: str | None
    status: str
    created_at: datetime


class StorageQuotaOut(BaseModel):
    used_bytes: int
    quota_bytes: int
    remaining_bytes: int


class AdminScanStatusUpdate(BaseModel):
    scan_status: Literal["pending", "verified", "quarantined"]
