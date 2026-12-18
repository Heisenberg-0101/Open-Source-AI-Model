import math
import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_admin
from app.db.session import get_db
from app.models.entities import User
from app.repositories.resource_repo import AuditRepository
from app.repositories.user_repo import UserRepository
from app.schemas.auth_users import AdminUserUpdate, UserPublic
from app.schemas.common import PaginatedResponse
from app.schemas.models import AdminScanStatusUpdate, ModelOut
from app.schemas.resources import AdminStatsOut, AuditLogOut
from app.services.resource_service import ResourceService

router = APIRouter(prefix="/admin", tags=["Admin Management"])


@router.get("/stats", response_model=AdminStatsOut)
async def get_platform_stats(
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).get_admin_stats()


@router.get("/users", response_model=PaginatedResponse[UserPublic])
async def list_users(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    search: str | None = Query(default=None, max_length=120),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    items, total = await UserRepository(db).list_paginated(
        page=page, page_size=page_size, search=search
    )
    pages = max(1, math.ceil(total / page_size))
    return PaginatedResponse[UserPublic](
        items=[UserPublic.model_validate(u) for u in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.patch("/users/{user_id}", response_model=UserPublic)
async def update_user_account(
    user_id: uuid.UUID,
    payload: AdminUserUpdate,
    admin_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).admin_update_user(user_id, payload, admin_user)


@router.patch("/models/{model_id}/scan-status", response_model=ModelOut)
async def moderate_model_scan(
    model_id: uuid.UUID,
    payload: AdminScanStatusUpdate,
    admin_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).admin_update_scan_status(model_id, payload, admin_user)


@router.get("/audit-logs", response_model=PaginatedResponse[AuditLogOut])
async def list_audit_logs(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    items, total = await AuditRepository(db).list_paginated(page=page, page_size=page_size)
    pages = max(1, math.ceil(total / page_size))
    return PaginatedResponse[AuditLogOut](
        items=[AuditLogOut.model_validate(a) for a in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )
