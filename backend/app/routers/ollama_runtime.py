import uuid

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_auth_with_key, get_current_user, require_admin
from app.core.exceptions import AppError
from app.db.session import get_db
from app.models.entities import User
from app.schemas.common import MessageResponse
from app.schemas.ollama_runtime import (
    OllamaChatRequest,
    OllamaHealthResponse,
    OllamaModelConfigOut,
    OllamaModelConfigUpsert,
    OllamaModelListResponse,
    OllamaModelShowResponse,
    OllamaPullRequest,
)
from app.services.ollama_service import OllamaRuntimeService

router = APIRouter(prefix="/runtime/ollama", tags=["Ollama AI Runtime"])


def get_ollama_service(db: AsyncSession = Depends(get_db)) -> OllamaRuntimeService:
    return OllamaRuntimeService(db=db)


@router.get("/health", response_model=OllamaHealthResponse)
async def check_ollama_health(
    _user: User = Depends(get_current_user),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    return await svc.check_health()


@router.get("/models", response_model=OllamaModelListResponse)
async def list_ollama_models(
    _user: User = Depends(get_current_user),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    return await svc.list_installed_models()


@router.get("/models/info", response_model=OllamaModelShowResponse)
async def get_ollama_model_info(
    model: str = Query(min_length=1, max_length=160),
    _user: User = Depends(get_current_user),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    return await svc.show_model_info(model)


@router.get("/models/config", response_model=OllamaModelConfigOut | None)
async def get_ollama_model_config(
    model: str = Query(min_length=1, max_length=160),
    _user: User = Depends(get_current_user),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    return await svc.get_model_config(model)


@router.put("/models/config", response_model=OllamaModelConfigOut)
async def update_ollama_model_config(
    payload: OllamaModelConfigUpsert,
    admin_user: User = Depends(require_admin),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    return await svc.upsert_model_config(payload, admin_user)


@router.post("/pull")
async def pull_ollama_model(
    payload: OllamaPullRequest,
    admin_user: User = Depends(require_admin),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    # Validate allowlist synchronously before opening SSE stream
    svc.assert_pull_allowed(payload.model)
    return StreamingResponse(
        svc.pull_model_sse(payload.model, admin_user),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.delete("/models", response_model=MessageResponse)
async def delete_ollama_model(
    model: str = Query(min_length=1, max_length=160),
    confirm: bool = Query(default=False),
    admin_user: User = Depends(require_admin),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    if not confirm:
        raise AppError(
            "Model deletion requires explicit confirmation (confirm=true)",
            status_code=400,
            code="confirmation_required",
        )
    await svc.delete_model(model, admin_user)
    return MessageResponse(message=f"Deleted Ollama model '{model}'")


@router.post("/chat")
async def chat_with_ollama_model(
    payload: OllamaChatRequest,
    auth: tuple[User, uuid.UUID | None] = Depends(get_auth_with_key),
    svc: OllamaRuntimeService = Depends(get_ollama_service),
):
    user, api_key_id = auth
    prepared = await svc.prepare_chat_context(payload)
    stream = svc.stream_chat_sse(payload, user, api_key_id, prepared=prepared)
    return StreamingResponse(
        stream,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
