import math
import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.exceptions import ForbiddenError, NotFoundError
from app.db.session import get_db
from app.models.entities import User
from app.repositories.resource_repo import PromptRepository
from app.schemas.common import PaginatedResponse
from app.schemas.resources import (
    PromptCreate,
    PromptOut,
    PromptVersionCreate,
    PromptVersionOut,
)
from app.services.resource_service import ResourceService

router = APIRouter(prefix="/prompts", tags=["Prompt Storage"])


@router.post("", response_model=PromptOut, status_code=status.HTTP_201_CREATED)
async def create_prompt(
    payload: PromptCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).create_prompt(payload, current_user)


@router.get("", response_model=PaginatedResponse[PromptOut])
async def list_prompts(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    search: str | None = Query(default=None, max_length=120),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    items, total = await PromptRepository(db).list_for_user(
        owner_id=current_user.id,
        page=page,
        page_size=page_size,
        search=search,
    )
    pages = max(1, math.ceil(total / page_size))
    return PaginatedResponse[PromptOut](
        items=[PromptOut.model_validate(p) for p in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/{prompt_id}", response_model=PromptOut)
async def get_prompt(
    prompt_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    prompt = await PromptRepository(db).get_by_id(prompt_id)
    if not prompt:
        raise NotFoundError("Prompt not found")
    if not prompt.is_public and prompt.owner_id != current_user.id and current_user.role != "admin":
        raise ForbiddenError("Access denied to private prompt")
    return prompt


@router.post(
    "/{prompt_id}/versions",
    response_model=PromptVersionOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_prompt_version(
    prompt_id: uuid.UUID,
    payload: PromptVersionCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).add_prompt_version(prompt_id, payload, current_user)
