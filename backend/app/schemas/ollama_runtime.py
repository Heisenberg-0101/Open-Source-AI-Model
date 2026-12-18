from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field

MODEL_NAME_REGEX = r"^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,158}$"
KEEP_ALIVE_REGEX = r"^([0-9]+(s|m|h)|0|-1)$"


class OllamaModelConfigUpsert(BaseModel):
    model_name: str = Field(pattern=MODEL_NAME_REGEX)
    system_prompt: str = Field(default="", max_length=16000)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    top_p: float = Field(default=0.9, ge=0.0, le=1.0)
    num_ctx: int = Field(default=8192, ge=512, le=131072)
    num_predict: int = Field(default=2048, ge=-1, le=32768)
    keep_alive: str = Field(default="5m", pattern=KEEP_ALIVE_REGEX)


class OllamaModelConfigOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    model_name: str
    system_prompt: str
    temperature: float
    top_p: float
    num_ctx: int
    num_predict: int
    keep_alive: str
    updated_at: datetime


class OllamaHealthResponse(BaseModel):
    available: bool
    version: str | None = None
    allowlist_enforced: bool
    allowed_models: list[str]
    running_count: int = 0
    error: str | None = None


class OllamaInstalledModel(BaseModel):
    name: str
    digest: str
    size_bytes: int
    modified_at: str | None = None
    family: str | None = None
    parameter_size: str | None = None
    quantization_level: str | None = None
    status: Literal["loaded", "idle"] = "idle"
    size_vram_bytes: int = 0
    expires_at: str | None = None
    config: OllamaModelConfigOut | None = None


class OllamaModelListResponse(BaseModel):
    models: list[OllamaInstalledModel]
    running_count: int


class OllamaModelShowResponse(BaseModel):
    model: str
    modelfile: str = ""
    parameters: str = ""
    template: str = ""
    license: str = ""
    details: dict[str, Any] = Field(default_factory=dict)


class OllamaPullRequest(BaseModel):
    model: str = Field(pattern=MODEL_NAME_REGEX)


class OllamaChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1, max_length=64000)


class OllamaChatRequest(BaseModel):
    model: str = Field(pattern=MODEL_NAME_REGEX)
    messages: list[OllamaChatMessage] = Field(min_length=1, max_length=100)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    num_ctx: int | None = Field(default=None, ge=512, le=131072)
    num_predict: int | None = Field(default=None, ge=-1, le=32768)
    keep_alive: str | None = Field(default=None, pattern=KEEP_ALIVE_REGEX)
