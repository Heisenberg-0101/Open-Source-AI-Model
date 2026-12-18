import uuid
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import ConflictError, ForbiddenError, UnauthorizedError
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.entities import RefreshToken, User
from app.repositories.resource_repo import AuditRepository
from app.repositories.user_repo import RefreshTokenRepository, UserRepository
from app.schemas.auth_users import LoginRequest, RegisterRequest, TokenPairResponse


class AuthService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.users = UserRepository(db)
        self.tokens = RefreshTokenRepository(db)
        self.audit = AuditRepository(db)
        self.settings = get_settings()

    async def register(self, payload: RegisterRequest) -> tuple[User, TokenPairResponse]:
        normalized_email = payload.email.lower()
        if await self.users.get_by_email(normalized_email):
            raise ConflictError("An account with this email already exists")
        if await self.users.get_by_username(payload.username):
            raise ConflictError("This username is already taken")

        bootstrap_email = self.settings.BOOTSTRAP_ADMIN_EMAIL.strip().lower()
        role = "admin" if bootstrap_email and normalized_email == bootstrap_email else "user"

        user = User(
            email=normalized_email,
            username=payload.username,
            display_name=payload.display_name,
            password_hash=hash_password(payload.password),
            role=role,
        )
        await self.users.create(user)
        await self.audit.record(
            actor_user_id=user.id,
            action="user.registered",
            target_type="user",
            target_id=str(user.id),
            details={"username": user.username, "role": role},
        )
        tokens = await self._issue_token_pair(user)
        return user, tokens

    async def login(self, payload: LoginRequest) -> TokenPairResponse:
        user = await self.users.get_by_email(payload.email.lower())
        if not user or not verify_password(payload.password, user.password_hash):
            raise UnauthorizedError("Invalid email or password")
        if not user.is_active:
            raise ForbiddenError("Account is suspended")
        await self.audit.record(
            actor_user_id=user.id,
            action="user.logged_in",
            target_type="user",
            target_id=str(user.id),
        )
        return await self._issue_token_pair(user)

    async def refresh(self, raw_refresh_token: str) -> TokenPairResponse:
        token_hash = hash_token(raw_refresh_token)
        stored = await self.tokens.get_active_by_hash(token_hash)
        if not stored:
            raise UnauthorizedError("Invalid or expired refresh token")

        user = await self.users.get_by_id(stored.user_id)
        if not user or not user.is_active:
            raise UnauthorizedError("User account unavailable")

        # Rotate refresh token on every use
        await self.tokens.revoke(stored)
        return await self._issue_token_pair(user)

    async def logout(self, raw_refresh_token: str, user_id: uuid.UUID) -> None:
        token_hash = hash_token(raw_refresh_token)
        stored = await self.tokens.get_active_by_hash(token_hash)
        if stored and stored.user_id == user_id:
            stored.revoked_at = datetime.now(timezone.utc)
            await self.db.flush()

    async def _issue_token_pair(self, user: User) -> TokenPairResponse:
        access_token = create_access_token(
            subject=str(user.id),
            role=user.role,
            extra_claims={"username": user.username},
        )
        raw_refresh, refresh_hash, expires_at = create_refresh_token(str(user.id))
        await self.tokens.create(
            RefreshToken(
                user_id=user.id,
                token_hash=refresh_hash,
                expires_at=expires_at,
            )
        )
        return TokenPairResponse(
            access_token=access_token,
            refresh_token=raw_refresh,
            expires_in_seconds=self.settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        )
