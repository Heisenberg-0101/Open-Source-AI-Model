import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.entities import User
from app.repositories.resource_repo import APIKeyRepository
from app.schemas.resources import APIKeyCreate, APIKeyCreatedResponse, APIKeyOut
from app.services.resource_service import ResourceService

router = APIRouter(prefix="/api-keys", tags=["API Keys"])


@router.post("", response_model=APIKeyCreatedResponse, status_code=status.HTTP_201_CREATED)
async def create_api_key(
    payload: APIKeyCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    key, plaintext = await ResourceService(db).create_api_key(payload, current_user)
    return APIKeyCreatedResponse(
        api_key=APIKeyOut.model_validate(key),
        plaintext_key=plaintext,
    )


@router.get("", response_model=list[APIKeyOut])
async def list_api_keys(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await APIKeyRepository(db).list_by_owner(current_user.id)


@router.delete("/{key_id}", response_model=APIKeyOut)
async def revoke_api_key(
    key_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).revoke_api_key(key_id, current_user)
