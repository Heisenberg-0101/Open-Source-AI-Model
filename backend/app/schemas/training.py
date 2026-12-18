import uuid
from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


class DatasetVersionCreate(BaseModel):
    tag: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    format: Literal["jsonl", "parquet", "csv"] = "jsonl"


class DatasetVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    dataset_id: uuid.UUID
    tag: str
    format: str
    row_count: int
    size_bytes: int
    avg_tokens: int
    sha256: str
    validation_status: str
    validation_checks: list[dict[str, Any]]
    columns_schema: list[dict[str, Any]]
    created_at: datetime


class TrainingJobCreate(BaseModel):
    job_name: str = Field(min_length=2, max_length=120, pattern=r"^[a-zA-Z0-9._-]+$")
    base_model: str = Field(min_length=2, max_length=160, pattern=r"^[a-zA-Z0-9._:/-]+$")
    dataset_id: uuid.UUID
    dataset_version_tag: str = Field(default="v1.0.0", min_length=1, max_length=64)
    method: Literal["LoRA", "QLoRA"] = "LoRA"
    lora_rank: int = Field(default=16, ge=2, le=64)
    lora_alpha: int = Field(default=32, ge=4, le=128)
    lora_dropout: float = Field(default=0.05, ge=0.0, le=0.5)
    target_modules: str = Field(default="q_proj,v_proj", min_length=1, max_length=120)
    epochs: int = Field(default=1, ge=1, le=10)
    max_steps: int = Field(default=50, ge=1, le=2000)
    batch_size: int = Field(default=2, ge=1, le=32)
    grad_accum: int = Field(default=4, ge=1, le=32)
    learning_rate: float = Field(default=2e-4, ge=1e-6, le=1e-2)
    max_seq_length: int = Field(default=512, ge=64, le=4096)
    eval_split: float = Field(default=0.1, ge=0.05, le=0.4)
    seed: int = Field(default=42, ge=0, le=999999)


class TrainingCheckpointOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    job_id: uuid.UUID
    name: str
    step: int
    size_bytes: int
    created_at: datetime


class FineTuneJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID
    dataset_id: uuid.UUID
    dataset_version_tag: str
    job_name: str
    base_model: str
    method: str
    training_config: dict[str, Any]
    status: str
    progress_pct: float
    current_step: int
    total_steps: int
    logs: list[dict[str, Any]]
    metrics_history: list[dict[str, Any]]
    eval_metrics: dict[str, Any] | None
    failure_reason: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
