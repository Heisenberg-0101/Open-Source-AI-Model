import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, ForbiddenError, NotFoundError
from app.core.security import generate_api_key
from app.models.entities import (
    AIModel,
    APIKey,
    Dataset,
    Prompt,
    PromptVersion,
    UsageEvent,
    User,
)
from app.repositories.model_repo import ModelRepository
from app.repositories.resource_repo import (
    APIKeyRepository,
    AuditRepository,
    DatasetRepository,
    PromptRepository,
    UsageRepository,
)
from app.repositories.user_repo import UserRepository
from app.schemas.auth_users import AdminUserUpdate, UserProfileUpdate
from app.schemas.models import AdminScanStatusUpdate
from app.schemas.resources import (
    APIKeyCreate,
    AdminStatsOut,
    DatasetCreate,
    PromptCreate,
    PromptVersionCreate,
    UsageEventCreate,
)


class ResourceService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.users = UserRepository(db)
        self.models = ModelRepository(db)
        self.datasets = DatasetRepository(db)
        self.prompts = PromptRepository(db)
        self.api_keys = APIKeyRepository(db)
        self.usage = UsageRepository(db)
        self.audit = AuditRepository(db)

    # --- User Profiles ---
    async def update_profile(self, user: User, payload: UserProfileUpdate) -> User:
        if payload.display_name is not None:
            user.display_name = payload.display_name
        if payload.bio is not None:
            user.bio = payload.bio
        if payload.default_runtime is not None:
            user.default_runtime = payload.default_runtime
        await self.db.flush()
        await self.db.refresh(user)
        return user

    # --- Datasets ---
    async def create_dataset(self, payload: DatasetCreate, owner: User) -> Dataset:
        if await self.datasets.get_by_repo(payload.namespace, payload.slug):
            raise ConflictError(f"Dataset {payload.namespace}/{payload.slug} already exists")
        ds = Dataset(
            namespace=payload.namespace,
            slug=payload.slug,
            format=payload.format,
            row_count=payload.row_count,
            size_bytes=payload.size_bytes,
            license=payload.license,
            visibility=payload.visibility,
            description=payload.description,
            storage_uri=payload.storage_uri,
            schema_definition=payload.schema_definition,
            owner_id=owner.id,
        )
        return await self.datasets.create(ds)

    async def get_dataset(self, dataset_id: uuid.UUID, viewer: User | None) -> Dataset:
        ds = await self.datasets.get_by_id(dataset_id)
        if not ds:
            raise NotFoundError("Dataset not found")
        if ds.visibility != "public":
            if not viewer or (viewer.role != "admin" and ds.owner_id != viewer.id):
                raise ForbiddenError("Access denied to private dataset")
        return ds

    async def delete_dataset(self, dataset_id: uuid.UUID, actor: User) -> None:
        ds = await self.datasets.get_by_id(dataset_id)
        if not ds:
            raise NotFoundError("Dataset not found")
        if actor.role != "admin" and ds.owner_id != actor.id:
            raise ForbiddenError("Only the owner or admin can delete this dataset")
        await self.datasets.delete(ds)

    # --- Prompts ---
    async def create_prompt(self, payload: PromptCreate, owner: User) -> Prompt:
        if await self.prompts.get_by_owner_and_slug(owner.id, payload.slug):
            raise ConflictError(f"Prompt '{payload.slug}' already exists in your workspace")
        prompt = Prompt(
            owner_id=owner.id,
            slug=payload.slug,
            description=payload.description,
            is_public=payload.is_public,
        )
        version = PromptVersion(
            version_number=1,
            system_template=payload.initial_version.system_template,
            user_template=payload.initial_version.user_template,
            variables_schema=payload.initial_version.variables_schema,
            model_params=payload.initial_version.model_params,
        )
        return await self.prompts.create_with_version(prompt, version)

    async def add_prompt_version(
        self, prompt_id: uuid.UUID, payload: PromptVersionCreate, actor: User
    ) -> PromptVersion:
        prompt = await self.prompts.get_by_id(prompt_id)
        if not prompt:
            raise NotFoundError("Prompt not found")
        if actor.role != "admin" and prompt.owner_id != actor.id:
            raise ForbiddenError("Only the prompt owner can commit a new version")
        next_num = await self.prompts.next_version_number(prompt.id)
        version = PromptVersion(
            prompt_id=prompt.id,
            version_number=next_num,
            system_template=payload.system_template,
            user_template=payload.user_template,
            variables_schema=payload.variables_schema,
            model_params=payload.model_params,
        )
        return await self.prompts.add_version(version)

    # --- API Keys ---
    async def create_api_key(
        self, payload: APIKeyCreate, owner: User
    ) -> tuple[APIKey, str]:
        plaintext, prefix, digest = generate_api_key()
        expires_at = (
            datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days)
            if payload.expires_in_days
            else None
        )
        key = APIKey(
            owner_id=owner.id,
            name=payload.name,
            key_prefix=prefix,
            key_hash=digest,
            scopes=payload.scopes,
            rate_limit_rpm=payload.rate_limit_rpm,
            expires_at=expires_at,
        )
        created = await self.api_keys.create(key)
        await self.audit.record(
            actor_user_id=owner.id,
            action="api_key.created",
            target_type="api_key",
            target_id=str(created.id),
            details={"prefix": prefix},
        )
        return created, plaintext

    async def revoke_api_key(self, key_id: uuid.UUID, actor: User) -> APIKey:
        key = await self.api_keys.get_by_id(key_id)
        if not key:
            raise NotFoundError("API key not found")
        if actor.role != "admin" and key.owner_id != actor.id:
            raise ForbiddenError("Cannot revoke another user's API key")
        key.revoked_at = datetime.now(timezone.utc)
        await self.db.flush()
        await self.db.refresh(key)
        return key

    # --- Usage Tracking ---
    async def record_usage(
        self, payload: UsageEventCreate, user: User, api_key_id: uuid.UUID | None
    ) -> UsageEvent:
        event = UsageEvent(
            user_id=user.id,
            api_key_id=api_key_id,
            model_id=payload.model_id,
            endpoint=payload.endpoint,
            prompt_tokens=payload.prompt_tokens,
            completion_tokens=payload.completion_tokens,
            latency_ms=payload.latency_ms,
            status_code=payload.status_code,
        )
        return await self.usage.create(event)

    # --- Admin Management ---
    async def admin_update_user(
        self, target_user_id: uuid.UUID, payload: AdminUserUpdate, admin_user: User
    ) -> User:
        target = await self.users.get_by_id(target_user_id)
        if not target:
            raise NotFoundError("User not found")
        if payload.is_active is not None:
            target.is_active = payload.is_active
        if payload.role is not None:
            target.role = payload.role
        await self.db.flush()
        await self.db.refresh(target)
        await self.audit.record(
            actor_user_id=admin_user.id,
            action="admin.user_updated",
            target_type="user",
            target_id=str(target.id),
            details={"is_active": target.is_active, "role": target.role},
        )
        return target

    async def admin_update_scan_status(
        self, model_id: uuid.UUID, payload: AdminScanStatusUpdate, admin_user: User
    ) -> AIModel:
        model = await self.models.get_by_id(model_id)
        if not model:
            raise NotFoundError("Model not found")
        model.scan_status = payload.scan_status
        await self.db.flush()
        await self.db.refresh(model)
        await self.audit.record(
            actor_user_id=admin_user.id,
            action="admin.model_scan_updated",
            target_type="model",
            target_id=str(model.id),
            details={"scan_status": payload.scan_status},
        )
        return model

    async def get_admin_stats(self) -> AdminStatsOut:
        u_cnt = int((await self.db.execute(select(func.count()).select_from(User))).scalar_one())
        m_cnt = int((await self.db.execute(select(func.count()).select_from(AIModel))).scalar_one())
        d_cnt = int((await self.db.execute(select(func.count()).select_from(Dataset))).scalar_one())
        p_cnt = int((await self.db.execute(select(func.count()).select_from(Prompt))).scalar_one())
        e_cnt = int((await self.db.execute(select(func.count()).select_from(UsageEvent))).scalar_one())
        return AdminStatsOut(
            total_users=u_cnt,
            total_models=m_cnt,
            total_datasets=d_cnt,
            total_prompts=p_cnt,
            total_usage_events=e_cnt,
        )
