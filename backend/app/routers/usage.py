import math
import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_auth_with_key, get_current_user
from app.db.session import get_db
from app.models.entities import User
from app.repositories.resource_repo import UsageRepository
from app.schemas.common import PaginatedResponse
from app.schemas.resources import UsageEventCreate, UsageEventOut, UsageSummaryOut
from app.services.resource_service import ResourceService

router = APIRouter(prefix="/usage", tags=["Usage Tracking"])


@router.post("/events", response_model=UsageEventOut, status_code=status.HTTP_201_CREATED)
async def record_usage_event(
    payload: UsageEventCreate,
    auth: tuple[User, uuid.UUID | None] = Depends(get_auth_with_key),
    db: AsyncSession = Depends(get_db),
):
    user, api_key_id = auth
    return await ResourceService(db).record_usage(payload, user, api_key_id)


@router.get("/events", response_model=PaginatedResponse[UsageEventOut])
async def list_usage_events(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    items, total = await UsageRepository(db).list_for_user(
        current_user.id, page=page, page_size=page_size
    )
    pages = max(1, math.ceil(total / page_size))
    return PaginatedResponse[UsageEventOut](
        items=[UsageEventOut.model_validate(e) for e in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/summary", response_model=UsageSummaryOut)
async def get_usage_summary(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    summary = await UsageRepository(db).summarize_for_user(current_user.id)
    return UsageSummaryOut(**summary)
