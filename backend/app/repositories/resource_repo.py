import uuid
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.entities import APIKey, AuditLog, Dataset, Prompt, PromptVersion, UsageEvent


class DatasetRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_id(self, dataset_id: uuid.UUID) -> Dataset | None:
        res = await self.db.execute(select(Dataset).where(Dataset.id == dataset_id))
        return res.scalar_one_or_none()

    async def get_by_repo(self, namespace: str, slug: str) -> Dataset | None:
        res = await self.db.execute(
            select(Dataset).where(Dataset.namespace == namespace, Dataset.slug == slug)
        )
        return res.scalar_one_or_none()

    async def create(self, dataset: Dataset) -> Dataset:
        self.db.add(dataset)
        await self.db.flush()
        await self.db.refresh(dataset)
        return dataset

    async def delete(self, dataset: Dataset) -> None:
        await self.db.delete(dataset)
        await self.db.flush()

    async def list_accessible(
        self,
        *,
        viewer_id: uuid.UUID | None,
        is_admin: bool,
        page: int,
        page_size: int,
        search: str | None = None,
        fmt: str | None = None,
    ) -> tuple[list[Dataset], int]:
        stmt = select(Dataset)
        count_stmt = select(func.count()).select_from(Dataset)

        if not is_admin:
            if viewer_id is not None:
                cond = or_(Dataset.visibility == "public", Dataset.owner_id == viewer_id)
            else:
                cond = Dataset.visibility == "public"
            stmt = stmt.where(cond)
            count_stmt = count_stmt.where(cond)

        if search:
            pat = f"%{search.strip()}%"
            s_cond = or_(Dataset.namespace.ilike(pat), Dataset.slug.ilike(pat))
            stmt = stmt.where(s_cond)
            count_stmt = count_stmt.where(s_cond)

        if fmt:
            stmt = stmt.where(Dataset.format == fmt)
            count_stmt = count_stmt.where(Dataset.format == fmt)

        total = int((await self.db.execute(count_stmt)).scalar_one())
        rows = (
            await self.db.execute(
                stmt.order_by(Dataset.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ).scalars().all()
        return list(rows), total


class PromptRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_id(self, prompt_id: uuid.UUID) -> Prompt | None:
        res = await self.db.execute(
            select(Prompt)
            .options(selectinload(Prompt.versions))
            .where(Prompt.id == prompt_id)
        )
        return res.scalar_one_or_none()

    async def get_by_owner_and_slug(self, owner_id: uuid.UUID, slug: str) -> Prompt | None:
        res = await self.db.execute(
            select(Prompt).where(Prompt.owner_id == owner_id, Prompt.slug == slug)
        )
        return res.scalar_one_or_none()

    async def create_with_version(self, prompt: Prompt, version: PromptVersion) -> Prompt:
        self.db.add(prompt)
        await self.db.flush()
        version.prompt_id = prompt.id
        self.db.add(version)
        await self.db.flush()
        return await self.get_by_id(prompt.id)  # type: ignore[return-value]

    async def add_version(self, version: PromptVersion) -> PromptVersion:
        self.db.add(version)
        await self.db.flush()
        await self.db.refresh(version)
        return version

    async def next_version_number(self, prompt_id: uuid.UUID) -> int:
        res = await self.db.execute(
            select(func.coalesce(func.max(PromptVersion.version_number), 0)).where(
                PromptVersion.prompt_id == prompt_id
            )
        )
        return int(res.scalar_one()) + 1

    async def list_for_user(
        self, owner_id: uuid.UUID, page: int, page_size: int, search: str | None = None
    ) -> tuple[list[Prompt], int]:
        stmt = select(Prompt).options(selectinload(Prompt.versions)).where(
            or_(Prompt.owner_id == owner_id, Prompt.is_public.is_(True))
        )
        count_stmt = select(func.count()).select_from(Prompt).where(
            or_(Prompt.owner_id == owner_id, Prompt.is_public.is_(True))
        )
        if search:
            pat = f"%{search.strip()}%"
            stmt = stmt.where(Prompt.slug.ilike(pat))
            count_stmt = count_stmt.where(Prompt.slug.ilike(pat))

        total = int((await self.db.execute(count_stmt)).scalar_one())
        rows = (
            await self.db.execute(
                stmt.order_by(Prompt.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ).scalars().all()
        return list(rows), total


class APIKeyRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create(self, api_key: APIKey) -> APIKey:
        self.db.add(api_key)
        await self.db.flush()
        await self.db.refresh(api_key)
        return api_key

    async def get_by_id(self, key_id: uuid.UUID) -> APIKey | None:
        res = await self.db.execute(select(APIKey).where(APIKey.id == key_id))
        return res.scalar_one_or_none()

    async def get_active_by_hash(self, key_hash: str) -> APIKey | None:
        now = datetime.now(timezone.utc)
        res = await self.db.execute(
            select(APIKey).where(
                APIKey.key_hash == key_hash,
                APIKey.revoked_at.is_(None),
                or_(APIKey.expires_at.is_(None), APIKey.expires_at > now),
            )
        )
        return res.scalar_one_or_none()

    async def list_by_owner(self, owner_id: uuid.UUID) -> list[APIKey]:
        res = await self.db.execute(
            select(APIKey)
            .where(APIKey.owner_id == owner_id)
            .order_by(APIKey.created_at.desc())
        )
        return list(res.scalars().all())


class UsageRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create(self, event: UsageEvent) -> UsageEvent:
        self.db.add(event)
        await self.db.flush()
        await self.db.refresh(event)
        return event

    async def list_for_user(
        self, user_id: uuid.UUID, page: int, page_size: int
    ) -> tuple[list[UsageEvent], int]:
        count_stmt = select(func.count()).select_from(UsageEvent).where(UsageEvent.user_id == user_id)
        total = int((await self.db.execute(count_stmt)).scalar_one())
        rows = (
            await self.db.execute(
                select(UsageEvent)
                .where(UsageEvent.user_id == user_id)
                .order_by(UsageEvent.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ).scalars().all()
        return list(rows), total

    async def summarize_for_user(self, user_id: uuid.UUID) -> dict[str, float | int]:
        res = await self.db.execute(
            select(
                func.count(UsageEvent.id),
                func.coalesce(func.sum(UsageEvent.prompt_tokens), 0),
                func.coalesce(func.sum(UsageEvent.completion_tokens), 0),
                func.coalesce(func.avg(UsageEvent.latency_ms), 0.0),
            ).where(UsageEvent.user_id == user_id)
        )
        cnt, pt, ct, avg_lat = res.one()
        return {
            "total_requests": int(cnt),
            "total_prompt_tokens": int(pt),
            "total_completion_tokens": int(ct),
            "avg_latency_ms": float(avg_lat),
        }


class AuditRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def record(
        self,
        actor_user_id: uuid.UUID | None,
        action: str,
        target_type: str,
        target_id: str,
        details: dict | None = None,
    ) -> AuditLog:
        entry = AuditLog(
            actor_user_id=actor_user_id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            details=details or {},
        )
        self.db.add(entry)
        await self.db.flush()
        return entry

    async def list_paginated(self, page: int, page_size: int) -> tuple[list[AuditLog], int]:
        total = int((await self.db.execute(select(func.count()).select_from(AuditLog))).scalar_one())
        rows = (
            await self.db.execute(
                select(AuditLog)
                .order_by(AuditLog.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ).scalars().all()
        return list(rows), total
