import math
import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_optional_user
from app.db.session import get_db
from app.models.entities import User
from app.repositories.resource_repo import DatasetRepository
from app.schemas.common import MessageResponse, PaginatedResponse
from app.schemas.resources import DatasetCreate, DatasetOut
from app.services.resource_service import ResourceService

router = APIRouter(prefix="/datasets", tags=["Datasets"])


@router.post("", response_model=DatasetOut, status_code=status.HTTP_201_CREATED)
async def create_dataset(
    payload: DatasetCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).create_dataset(payload, current_user)


@router.get("", response_model=PaginatedResponse[DatasetOut])
async def list_datasets(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    search: str | None = Query(default=None, max_length=120),
    format: str | None = Query(default=None),
    viewer: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    items, total = await DatasetRepository(db).list_accessible(
        viewer_id=viewer.id if viewer else None,
        is_admin=bool(viewer and viewer.role == "admin"),
        page=page,
        page_size=page_size,
        search=search,
        fmt=format,
    )
    pages = max(1, math.ceil(total / page_size))
    return PaginatedResponse[DatasetOut](
        items=[DatasetOut.model_validate(d) for d in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/{dataset_id}", response_model=DatasetOut)
async def get_dataset(
    dataset_id: uuid.UUID,
    viewer: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).get_dataset(dataset_id, viewer)


@router.delete("/{dataset_id}", response_model=MessageResponse)
async def delete_dataset(
    dataset_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await ResourceService(db).delete_dataset(dataset_id, current_user)
    return MessageResponse(message="Dataset deleted")
