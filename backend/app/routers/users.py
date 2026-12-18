from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.exceptions import NotFoundError
from app.db.session import get_db
from app.models.entities import User
from app.repositories.user_repo import UserRepository
from app.schemas.auth_users import UserProfileUpdate, UserPublic
from app.services.resource_service import ResourceService

router = APIRouter(prefix="/users", tags=["User Profiles"])


@router.get("/me", response_model=UserPublic)
async def get_my_profile(current_user: User = Depends(get_current_user)):
    return current_user


@router.patch("/me", response_model=UserPublic)
async def update_my_profile(
    payload: UserProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ResourceService(db).update_profile(current_user, payload)


@router.get("/{username}", response_model=UserPublic)
async def get_public_profile(username: str, db: AsyncSession = Depends(get_db)):
    user = await UserRepository(db).get_by_username(username)
    if not user:
        raise NotFoundError(f"User '{username}' not found")
    return user
