import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.entities import AIModel, ModelArtifact, ModelPermission, ModelVersion


class ModelRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_id(self, model_id: uuid.UUID) -> AIModel | None:
        res = await self.db.execute(select(AIModel).where(AIModel.id == model_id))
        return res.scalar_one_or_none()

    async def get_by_repo(self, namespace: str, slug: str) -> AIModel | None:
        res = await self.db.execute(
            select(AIModel).where(AIModel.namespace == namespace, AIModel.slug == slug)
        )
        return res.scalar_one_or_none()

    async def create(self, model: AIModel) -> AIModel:
        self.db.add(model)
        await self.db.flush()
        await self.db.refresh(model)
        return model

    async def delete(self, model: AIModel) -> None:
        await self.db.delete(model)
        await self.db.flush()

    async def list_accessible(
        self,
        *,
        viewer_id: uuid.UUID | None,
        is_admin: bool,
        page: int,
        page_size: int,
        search: str | None = None,
        task_type: str | None = None,
        architecture: str | None = None,
        framework: str | None = None,
    ) -> tuple[list[AIModel], int]:
        stmt = select(AIModel)
        count_stmt = select(func.count()).select_from(AIModel)

        if not is_admin:
            if viewer_id is not None:
                perm_subq = select(ModelPermission.model_id).where(
                    ModelPermission.user_id == viewer_id
                )
                access_filter = or_(
                    AIModel.visibility == "public",
                    AIModel.owner_id == viewer_id,
                    AIModel.id.in_(perm_subq),
                )
            else:
                access_filter = AIModel.visibility == "public"
            stmt = stmt.where(access_filter)
            count_stmt = count_stmt.where(access_filter)

        if search:
            pat = f"%{search.strip()}%"
            s_cond = or_(
                AIModel.namespace.ilike(pat),
                AIModel.slug.ilike(pat),
                AIModel.architecture.ilike(pat),
                AIModel.framework.ilike(pat),
            )
            stmt = stmt.where(s_cond)
            count_stmt = count_stmt.where(s_cond)

        if task_type:
            stmt = stmt.where(AIModel.task_type == task_type)
            count_stmt = count_stmt.where(AIModel.task_type == task_type)

        if architecture:
            stmt = stmt.where(AIModel.architecture.ilike(f"%{architecture.strip()}%"))
            count_stmt = count_stmt.where(AIModel.architecture.ilike(f"%{architecture.strip()}%"))

        if framework:
            stmt = stmt.where(AIModel.framework.ilike(f"%{framework.strip()}%"))
            count_stmt = count_stmt.where(AIModel.framework.ilike(f"%{framework.strip()}%"))

        total = int((await self.db.execute(count_stmt)).scalar_one())
        rows = (
            await self.db.execute(
                stmt.order_by(AIModel.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ).scalars().all()
        return list(rows), total

    async def get_user_storage_bytes(self, user_id: uuid.UUID) -> int:
        res = await self.db.execute(
            select(func.coalesce(func.sum(ModelArtifact.size_bytes), 0))
            .join(ModelVersion, ModelArtifact.version_id == ModelVersion.id)
            .join(AIModel, ModelVersion.model_id == AIModel.id)
            .where(AIModel.owner_id == user_id)
        )
        return int(res.scalar_one() or 0)


class ModelVersionRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create(self, version: ModelVersion) -> ModelVersion:
        self.db.add(version)
        await self.db.flush()
        return await self.get_by_id(version.id)  # type: ignore[return-value]

    async def get_by_id(self, version_id: uuid.UUID) -> ModelVersion | None:
        res = await self.db.execute(
            select(ModelVersion)
            .options(selectinload(ModelVersion.artifacts))
            .where(ModelVersion.id == version_id)
        )
        return res.scalar_one_or_none()

    async def get_by_model_and_tag(self, model_id: uuid.UUID, tag: str) -> ModelVersion | None:
        res = await self.db.execute(
            select(ModelVersion).where(
                ModelVersion.model_id == model_id,
                ModelVersion.tag == tag,
            )
        )
        return res.scalar_one_or_none()

    async def list_by_model(self, model_id: uuid.UUID) -> list[ModelVersion]:
        res = await self.db.execute(
            select(ModelVersion)
            .options(selectinload(ModelVersion.artifacts))
            .where(ModelVersion.model_id == model_id)
            .order_by(ModelVersion.created_at.desc())
        )
        return list(res.scalars().all())


class ModelArtifactRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create(self, artifact: ModelArtifact) -> ModelArtifact:
        self.db.add(artifact)
        await self.db.flush()
        await self.db.refresh(artifact)
        return artifact

    async def get_by_id(self, artifact_id: uuid.UUID) -> ModelArtifact | None:
        res = await self.db.execute(
            select(ModelArtifact).where(ModelArtifact.id == artifact_id)
        )
        return res.scalar_one_or_none()


class ModelPermissionRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_user_permission(
        self, model_id: uuid.UUID, user_id: uuid.UUID
    ) -> ModelPermission | None:
        res = await self.db.execute(
            select(ModelPermission).where(
                ModelPermission.model_id == model_id,
                ModelPermission.user_id == user_id,
            )
        )
        return res.scalar_one_or_none()

    async def upsert(
        self, model_id: uuid.UUID, user_id: uuid.UUID, permission: str, granted_by: uuid.UUID
    ) -> ModelPermission:
        existing = await self.get_user_permission(model_id, user_id)
        if existing:
            existing.permission = permission
            existing.granted_by = granted_by
            await self.db.flush()
            await self.db.refresh(existing)
            return existing
        record = ModelPermission(
            model_id=model_id,
            user_id=user_id,
            permission=permission,
            granted_by=granted_by,
        )
        self.db.add(record)
        await self.db.flush()
        await self.db.refresh(record)
        return record

    async def list_for_model(self, model_id: uuid.UUID) -> list[ModelPermission]:
        res = await self.db.execute(
            select(ModelPermission)
            .where(ModelPermission.model_id == model_id)
            .order_by(ModelPermission.created_at.desc())
        )
        return list(res.scalars().all())

    async def delete(self, perm: ModelPermission) -> None:
        await self.db.delete(perm)
        await self.db.flush()
