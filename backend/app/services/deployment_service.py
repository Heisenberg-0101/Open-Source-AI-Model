import hashlib
import json
import math
import time
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import AsyncGenerator

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.exceptions import ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.models.entities import (
    AIModel,
    APIKey,
    DeploymentVersion,
    InferenceRequestLog,
    ModelDeployment,
    TenantUsageQuota,
    User,
)
from app.schemas.deployments import (
    DeploymentCreate,
    DeploymentVersionCreate,
    OpenAIChatCompletionRequest,
    QuotaConfigUpdate,
)

# Sliding window request timestamps keyed by API key ID (or user ID)
_RATE_WINDOW: dict[str, list[float]] = defaultdict(list)


def hash_api_key(plaintext: str) -> str:
    return hashlib.sha256(plaintext.encode("utf-8")).hexdigest()


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, math.ceil(len(text) / 4))


class DeploymentService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.settings = get_settings()

    async def check_model_eligibility(self, model_ref: str, actor: User) -> tuple[AIModel | None, str]:
        if "/" in model_ref:
            ns, slug = model_ref.split("/", 1)
            stmt = select(AIModel).where(AIModel.namespace == ns, AIModel.slug == slug)
            model = (await self.db.execute(stmt)).scalar_one_or_none()
            if not model:
                raise NotFoundError(f"Model repository '{model_ref}' not found.")
            if model.visibility != "public" and actor.role != "admin" and model.owner_id != actor.id:
                raise ForbiddenError("You do not have permission to deploy this private model.")
            if model.scan_status in ("quarantined", "flagged"):
                raise ValidationError(
                    f"Model '{model_ref}' is blocked from deployment (scan_status={model.scan_status})."
                )
            return model, f"{model.namespace}/{model.slug}"

        if self.settings.OLLAMA_ENFORCE_ALLOWLIST and model_ref not in self.settings.allowed_ollama_models:
            raise ValidationError("Model is not eligible in the server's controlled allowlist.")
        return None, model_ref

    def _container_image_for(self, engine: str) -> str:
        return "vllm/vllm-openai:v0.7.2" if engine == "vllm" else "ollama/ollama:0.5.7"

    async def create_deployment(self, payload: DeploymentCreate, actor: User) -> ModelDeployment:
        existing = (
            await self.db.execute(select(ModelDeployment).where(ModelDeployment.slug == payload.slug))
        ).scalar_one_or_none()
        if existing:
            raise ConflictError(f"Deployment endpoint '{payload.slug}' already exists.")

        model, model_ref = await self.check_model_eligibility(payload.model_id, actor)

        deployment = ModelDeployment(
            slug=payload.slug,
            owner_id=actor.id,
            model_id=model.id if model else None,
            model_repo_ref=model_ref,
            active_revision=1,
            engine=payload.engine,
            visibility=payload.visibility,
            status="healthy",
            rate_limit_rpm=payload.rate_limit_rpm,
            daily_token_quota=payload.daily_token_quota,
        )
        self.db.add(deployment)
        await self.db.flush()

        ver = DeploymentVersion(
            deployment_id=deployment.id,
            revision=1,
            model_version_tag=payload.model_version,
            engine=payload.engine,
            container_image=self._container_image_for(payload.engine),
            resource_limits=payload.resource_limits.model_dump(),
            release_notes=payload.release_notes,
            is_active=True,
            created_by=actor.id,
        )
        self.db.add(ver)
        await self.db.flush()
        return await self.get_by_slug(deployment.slug)

    async def get_by_slug(self, slug: str) -> ModelDeployment:
        stmt = (
            select(ModelDeployment)
            .where(ModelDeployment.slug == slug)
            .options(selectinload(ModelDeployment.versions))
        )
        dep = (await self.db.execute(stmt)).scalar_one_or_none()
        if not dep:
            raise NotFoundError(f"Deployment '{slug}' not found.")
        return dep

    async def list_deployments(self, actor: User) -> list[ModelDeployment]:
        stmt = select(ModelDeployment).options(selectinload(ModelDeployment.versions))
        if actor.role != "admin":
            stmt = stmt.where((ModelDeployment.owner_id == actor.id) | (ModelDeployment.visibility == "public"))
        stmt = stmt.order_by(ModelDeployment.updated_at.desc())
        return list((await self.db.execute(stmt)).scalars().all())

    async def add_version(
        self, slug: str, payload: DeploymentVersionCreate, actor: User
    ) -> ModelDeployment:
        dep = await self.get_by_slug(slug)
        if actor.role != "admin" and dep.owner_id != actor.id:
            raise ForbiddenError("Only the deployment owner can publish a new revision.")

        await self.check_model_eligibility(dep.model_repo_ref, actor)
        next_rev = max((v.revision for v in dep.versions), default=0) + 1
        for v in dep.versions:
            v.is_active = False

        base_limits = dep.versions[-1].resource_limits if dep.versions else {}
        limits = payload.resource_limits.model_dump() if payload.resource_limits else base_limits

        ver = DeploymentVersion(
            deployment_id=dep.id,
            revision=next_rev,
            model_version_tag=payload.model_version,
            engine=payload.engine,
            container_image=self._container_image_for(payload.engine),
            resource_limits=limits,
            release_notes=payload.release_notes or f"Revision {next_rev} ({payload.model_version})",
            is_active=True,
            created_by=actor.id,
        )
        dep.active_revision = next_rev
        dep.engine = payload.engine
        if payload.rate_limit_rpm is not None:
            dep.rate_limit_rpm = payload.rate_limit_rpm
        self.db.add(ver)
        await self.db.flush()
        return await self.get_by_slug(slug)

    async def activate_revision(self, slug: str, revision: int, actor: User) -> ModelDeployment:
        dep = await self.get_by_slug(slug)
        if actor.role != "admin" and dep.owner_id != actor.id:
            raise ForbiddenError("Only the deployment owner can switch revisions.")
        target = next((v for v in dep.versions if v.revision == revision), None)
        if not target:
            raise NotFoundError(f"Revision {revision} not found.")
        for v in dep.versions:
            v.is_active = v.revision == revision
        dep.active_revision = target.revision
        dep.engine = target.engine
        await self.db.flush()
        return await self.get_by_slug(slug)

    async def get_or_create_quota(self, user_id: uuid.UUID) -> TenantUsageQuota:
        stmt = select(TenantUsageQuota).where(TenantUsageQuota.user_id == user_id)
        quota = (await self.db.execute(stmt)).scalar_one_or_none()
        if not quota:
            quota = TenantUsageQuota(user_id=user_id)
            self.db.add(quota)
            await self.db.flush()
        return quota

    async def update_quota(self, user_id: uuid.UUID, payload: QuotaConfigUpdate) -> TenantUsageQuota:
        quota = await self.get_or_create_quota(user_id)
        quota.daily_request_limit = payload.daily_request_limit
        quota.daily_token_limit = payload.daily_token_limit
        quota.monthly_token_limit = payload.monthly_token_limit
        quota.max_concurrent_requests = payload.max_concurrent_requests
        await self.db.flush()
        return quota

    def enforce_rate_limit(self, key_bucket: str, limit_rpm: int) -> tuple[bool, int]:
        now = time.time()
        window = [ts for ts in _RATE_WINDOW[key_bucket] if ts > now - 60.0]
        if len(window) >= limit_rpm:
            _RATE_WINDOW[key_bucket] = window
            return False, 0
        window.append(now)
        _RATE_WINDOW[key_bucket] = window
        return True, max(0, limit_rpm - len(window))

    async def authenticate_api_key(self, raw_key: str) -> tuple[APIKey, User]:
        if not raw_key:
            raise ForbiddenError("API key required.")
        digest = hash_api_key(raw_key)
        key = (
            await self.db.execute(select(APIKey).where(APIKey.key_hash == digest))
        ).scalar_one_or_none()
        if not key or key.revoked_at is not None:
            raise ForbiddenError("Invalid or revoked API key.")
        if key.expires_at and key.expires_at < datetime.now(timezone.utc):
            raise ForbiddenError("API key has expired.")
        user = (await self.db.execute(select(User).where(User.id == key.owner_id))).scalar_one_or_none()
        if not user or not user.is_active:
            raise ForbiddenError("API key owner account is inactive.")
        key.last_used_at = datetime.now(timezone.utc)
        await self.db.flush()
        return key, user

    async def enforce_quotas(self, user_id: uuid.UUID, deployment: ModelDeployment) -> None:
        quota = await self.get_or_create_quota(user_id)
        day_start = datetime.now(timezone.utc) - timedelta(hours=24)
        month_start = datetime.now(timezone.utc) - timedelta(days=30)

        day_reqs, day_tokens = (
            await self.db.execute(
                select(
                    func.count(InferenceRequestLog.id),
                    func.coalesce(func.sum(InferenceRequestLog.total_tokens), 0),
                ).where(
                    InferenceRequestLog.user_id == user_id,
                    InferenceRequestLog.created_at >= day_start,
                )
            )
        ).one()

        if int(day_reqs) >= quota.daily_request_limit:
            raise ValidationError("Daily request quota exceeded.")
        if int(day_tokens) >= quota.daily_token_limit:
            raise ValidationError("Daily token quota exceeded.")

        dep_day_tokens = (
            await self.db.execute(
                select(func.coalesce(func.sum(InferenceRequestLog.total_tokens), 0)).where(
                    InferenceRequestLog.deployment_id == deployment.id,
                    InferenceRequestLog.created_at >= day_start,
                )
            )
        ).scalar_one()
        if int(dep_day_tokens) >= deployment.daily_token_quota:
            raise ValidationError("Deployment daily token quota exceeded.")

        month_tokens = (
            await self.db.execute(
                select(func.coalesce(func.sum(InferenceRequestLog.total_tokens), 0)).where(
                    InferenceRequestLog.user_id == user_id,
                    InferenceRequestLog.created_at >= month_start,
                )
            )
        ).scalar_one()
        if int(month_tokens) >= quota.monthly_token_limit:
            raise ValidationError("Monthly token quota exceeded.")

    async def record_log(
        self,
        *,
        deployment: ModelDeployment | None,
        deployment_slug: str,
        user_id: uuid.UUID,
        api_key: APIKey | None,
        endpoint: str,
        stream: bool,
        status_code: int,
        prompt_tokens: int,
        completion_tokens: int,
        latency_ms: int,
        ttft_ms: int | None = None,
        tokens_per_sec: float | None = None,
        error_code: str | None = None,
    ) -> InferenceRequestLog:
        row = InferenceRequestLog(
            deployment_id=deployment.id if deployment else None,
            deployment_slug=deployment_slug,
            user_id=user_id,
            api_key_id=api_key.id if api_key else None,
            api_key_prefix=api_key.key_prefix if api_key else "session",
            endpoint=endpoint,
            stream=stream,
            status_code=status_code,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=prompt_tokens + completion_tokens,
            latency_ms=latency_ms,
            ttft_ms=ttft_ms,
            tokens_per_sec=tokens_per_sec,
            error_code=error_code,
        )
        self.db.add(row)
        await self.db.flush()
        return row

    async def execute_inference(
        self,
        deployment: ModelDeployment,
        payload: OpenAIChatCompletionRequest,
    ) -> dict:
        prompt_text = "\n".join(m.content for m in payload.messages)
        est_prompt = estimate_tokens(prompt_text)

        if deployment.engine == "vllm":
            if not self.settings.VLLM_BASE_URL:
                raise RuntimeError("isolated_serving_unavailable")
            target_url = f"{self.settings.VLLM_BASE_URL.rstrip('/')}/v1/chat/completions"
            body = {
                "model": deployment.model_repo_ref,
                "messages": [m.model_dump() for m in payload.messages],
                "temperature": payload.temperature,
                "max_tokens": payload.max_tokens,
                "stream": False,
            }
        else:
            target_url = f"{self.settings.OLLAMA_BASE_URL.rstrip('/')}/api/chat"
            body = {
                "model": deployment.model_repo_ref,
                "messages": [m.model_dump() for m in payload.messages],
                "options": {"temperature": payload.temperature, "num_predict": payload.max_tokens},
                "stream": False,
            }

        started = time.perf_counter()
        async with httpx.AsyncClient(timeout=self.settings.OLLAMA_REQUEST_TIMEOUT_SECONDS) as client:
            try:
                resp = await client.post(target_url, json=body)
            except httpx.HTTPError as exc:
                raise RuntimeError("serving_runtime_unreachable") from exc

        if resp.status_code >= 400:
            raise RuntimeError("serving_runtime_rejected")

        raw = resp.json()
        latency_ms = max(1, int((time.perf_counter() - started) * 1000))
        if deployment.engine == "vllm":
            content = raw.get("choices", [{}])[0].get("message", {}).get("content", "")
            usage = raw.get("usage", {})
            p_tok = int(usage.get("prompt_tokens") or est_prompt)
            c_tok = int(usage.get("completion_tokens") or estimate_tokens(content))
        else:
            content = (raw.get("message") or {}).get("content", "")
            p_tok = int(raw.get("prompt_eval_count") or est_prompt)
            c_tok = int(raw.get("eval_count") or estimate_tokens(content))

        return {
            "id": f"chatcmpl-{uuid.uuid4().hex[:16]}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": deployment.slug,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": content},
                    "finish_reason": "stop",
                }
            ],
            "usage": {
                "prompt_tokens": p_tok,
                "completion_tokens": c_tok,
                "total_tokens": p_tok + c_tok,
            },
            "latency_ms": latency_ms,
        }

    async def stream_inference(
        self,
        deployment: ModelDeployment,
        payload: OpenAIChatCompletionRequest,
    ) -> AsyncGenerator[str, None]:
        if deployment.engine == "vllm" and not self.settings.VLLM_BASE_URL:
            yield f"data: {json.dumps({'error': {'code': 'serving_runtime_unavailable', 'message': 'Isolated serving container unavailable.'}})}\n\n"
            return

        target_url = (
            f"{self.settings.VLLM_BASE_URL.rstrip('/')}/v1/chat/completions"
            if deployment.engine == "vllm"
            else f"{self.settings.OLLAMA_BASE_URL.rstrip('/')}/api/chat"
        )
        body = (
            {
                "model": deployment.model_repo_ref,
                "messages": [m.model_dump() for m in payload.messages],
                "temperature": payload.temperature,
                "max_tokens": payload.max_tokens,
                "stream": True,
            }
            if deployment.engine == "vllm"
            else {
                "model": deployment.model_repo_ref,
                "messages": [m.model_dump() for m in payload.messages],
                "options": {"temperature": payload.temperature, "num_predict": payload.max_tokens},
                "stream": True,
            }
        )

        async with httpx.AsyncClient(timeout=self.settings.OLLAMA_REQUEST_TIMEOUT_SECONDS) as client:
            try:
                async with client.stream("POST", target_url, json=body) as upstream:
                    if upstream.status_code >= 400:
                        yield f"data: {json.dumps({'error': {'code': 'serving_runtime_rejected', 'message': 'Serving runtime failed to execute request.'}})}\n\n"
                        return
                    async for line in upstream.aiter_lines():
                        if line.strip():
                            yield f"data: {line}\n\n"
            except httpx.HTTPError:
                yield f"data: {json.dumps({'error': {'code': 'serving_runtime_unreachable', 'message': 'Isolated serving container unreachable.'}})}\n\n"
