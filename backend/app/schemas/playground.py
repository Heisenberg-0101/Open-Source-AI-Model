import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.schemas.common import ORMBase


class PlaygroundConversationUpsert(ORMBase):
    title: str = Field(default="New Conversation", min_length=1, max_length=160)
    mode: Literal["single", "compare"] = "single"
    model_a: str = Field(default="", max_length=160)
    model_b: str = Field(default="", max_length=160)
    system_prompt: str = Field(default="", max_length=16000)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int = Field(default=2048, ge=64, le=32768)
    top_p: float = Field(default=0.9, ge=0.0, le=1.0)
    num_ctx: int = Field(default=8192, ge=512, le=131072)
    messages: list[dict[str, Any]] = Field(default_factory=list, max_length=250)


class PlaygroundConversationOut(ORMBase):
    id: uuid.UUID
    user_id: uuid.UUID
    title: str
    mode: str
    model_a: str
    model_b: str
    system_prompt: str
    temperature: float
    max_tokens: int
    top_p: float
    num_ctx: int
    messages: list[dict[str, Any]]
    created_at: datetime
    updated_at: datetime
