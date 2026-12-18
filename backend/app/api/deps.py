import uuid
from datetime import datetime, timezone

import jwt
from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ForbiddenError, UnauthorizedError
from app.core.security import decode_access_token, hash_token
from app.db.session import get_db
from app.models.entities import User
from app.repositories.resource_repo import APIKeyRepository
from app.repositories.user_repo import UserRepository

bearer_scheme = HTTPBearer(auto_error=False)


async def resolve_auth_context(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: AsyncSession = Depends(get_db),
) -> tuple[User | None, uuid.UUID | None]:
    raw_token = x_api_key or (credentials.credentials if credentials else None)
    if not raw_token:
        return None, None

    # Programmatic API key path
    if raw_token.startswith("of_live_"):
        key_repo = APIKeyRepository(db)
        key_record = await key_repo.get_active_by_hash(hash_token(raw_token))
        if not key_record:
            raise UnauthorizedError("Invalid or revoked API key")
        key_record.last_used_at = datetime.now(timezone.utc)
        user = await UserRepository(db).get_by_id(key_record.owner_id)
        if not user or not user.is_active:
            raise UnauthorizedError("API key owner is inactive")
        await db.flush()
        return user, key_record.id

    # JWT Bearer access token path
    try:
        claims = decode_access_token(raw_token)
    except jwt.PyJWTError as exc:
        raise UnauthorizedError("Invalid or expired access token") from exc

    if claims.get("type") != "access":
        raise UnauthorizedError("Invalid token type")

    try:
        user_id = uuid.UUID(str(claims["sub"]))
    except ValueError as exc:
        raise UnauthorizedError("Malformed token subject") from exc

    user = await UserRepository(db).get_by_id(user_id)
    if not user or not user.is_active:
        raise UnauthorizedError("User account inactive or missing")
    return user, None


async def get_optional_user(
    ctx: tuple[User | None, uuid.UUID | None] = Depends(resolve_auth_context),
) -> User | None:
    return ctx[0]


async def get_current_user(
    ctx: tuple[User | None, uuid.UUID | None] = Depends(resolve_auth_context),
) -> User:
    if not ctx[0]:
        raise UnauthorizedError("Authentication credentials required")
    return ctx[0]


async def get_auth_with_key(
    ctx: tuple[User | None, uuid.UUID | None] = Depends(resolve_auth_context),
) -> tuple[User, uuid.UUID | None]:
    if not ctx[0]:
        raise UnauthorizedError("Authentication credentials required")
    return ctx[0], ctx[1]


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "admin":
        raise ForbiddenError("Administrator privileges required")
    return current_user
