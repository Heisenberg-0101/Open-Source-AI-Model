from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.entities import InferenceRequestLog, ModelDeployment, User
from app.schemas.deployments import (
    DeploymentCreate,
    DeploymentPublicOut,
    DeploymentVersionCreate,
    DeploymentVersionOut,
    OpenAIChatCompletionRequest,
    QuotaConfigUpdate,
)
from app.services.deployment_service import DeploymentService

router = APIRouter(tags=["Deployments & Inference API"])


def _to_public_deployment(dep: ModelDeployment) -> DeploymentPublicOut:
    versions = sorted(dep.versions, key=lambda v: v.revision, reverse=True)
    active_ver = next((v for v in versions if v.is_active), versions[0] if versions else None)
    return DeploymentPublicOut(
        id=dep.id,
        slug=dep.slug,
        model_id=dep.model_repo_ref,
        active_revision=dep.active_revision,
        model_version=active_ver.model_version_tag if active_ver else "v1.0.0",
        engine=dep.engine,
        visibility=dep.visibility,
        status=dep.status,
        rate_limit_rpm=dep.rate_limit_rpm,
        daily_token_quota=dep.daily_token_quota,
        endpoint_path=f"/v1/deployments/{dep.slug}/chat/completions",
        openai_model_alias=dep.slug,
        container_isolation={
            "isolated": True,
            "network_mode": "internal_bridge",
            "read_only_rootfs": True,
            "drop_capabilities": ["ALL"],
            "non_root_uid": 10001,
            "resource_limits": active_ver.resource_limits if active_ver else {},
        },
        versions=[
            DeploymentVersionOut(
                revision=v.revision,
                model_version=v.model_version_tag,
                engine=v.engine,
                container_image=v.container_image,
                resource_limits=v.resource_limits,
                release_notes=v.release_notes,
                is_active=v.is_active,
                created_by=str(v.created_by or ""),
                created_at=v.created_at,
            )
            for v in versions
        ],
        created_at=dep.created_at,
        updated_at=dep.updated_at,
    )


@router.get("/deployments", response_model=list[DeploymentPublicOut])
async def list_deployments(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    items = await DeploymentService(db).list_deployments(current_user)
    return [_to_public_deployment(dep) for dep in items]


@router.post("/deployments", response_model=DeploymentPublicOut, status_code=status.HTTP_201_CREATED)
async def create_deployment(
    payload: DeploymentCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    dep = await DeploymentService(db).create_deployment(payload, current_user)
    return _to_public_deployment(dep)


@router.post("/deployments/{slug}/versions", response_model=DeploymentPublicOut, status_code=status.HTTP_201_CREATED)
async def create_deployment_version(
    slug: str,
    payload: DeploymentVersionCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    dep = await DeploymentService(db).add_version(slug, payload, current_user)
    return _to_public_deployment(dep)


@router.post("/deployments/{slug}/versions/{revision}/activate", response_model=DeploymentPublicOut)
async def activate_deployment_version(
    slug: str,
    revision: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    dep = await DeploymentService(db).activate_revision(slug, revision, current_user)
    return _to_public_deployment(dep)


@router.get("/deployments/quotas")
async def get_usage_quota(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    svc = DeploymentService(db)
    quota = await svc.get_or_create_quota(current_user.id)
    day_start = datetime.now(timezone.utc) - timedelta(hours=24)
    reqs_24h, tokens_24h = (
        await db.execute(
            select(
                func.count(InferenceRequestLog.id),
                func.coalesce(func.sum(InferenceRequestLog.total_tokens), 0),
            ).where(
                InferenceRequestLog.user_id == current_user.id,
                InferenceRequestLog.created_at >= day_start,
            )
        )
    ).one()
    return {
        "daily_request_limit": quota.daily_request_limit,
        "daily_token_limit": quota.daily_token_limit,
        "monthly_token_limit": quota.monthly_token_limit,
        "max_concurrent_requests": quota.max_concurrent_requests,
        "used_requests_24h": int(reqs_24h),
        "used_tokens_24h": int(tokens_24h),
    }


@router.put("/deployments/quotas")
async def update_usage_quota(
    payload: QuotaConfigUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    quota = await DeploymentService(db).update_quota(current_user.id, payload)
    return {
        "daily_request_limit": quota.daily_request_limit,
        "daily_token_limit": quota.daily_token_limit,
        "monthly_token_limit": quota.monthly_token_limit,
        "max_concurrent_requests": quota.max_concurrent_requests,
    }


@router.get("/deployments/logs")
async def list_request_logs(
    slug: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(InferenceRequestLog)
    if current_user.role != "admin":
        stmt = stmt.where(InferenceRequestLog.user_id == current_user.id)
    if slug:
        stmt = stmt.where(InferenceRequestLog.deployment_slug == slug)
    stmt = stmt.order_by(InferenceRequestLog.created_at.desc()).limit(limit)
    rows = list((await db.execute(stmt)).scalars().all())
    return {
        "items": [
            {
                "id": str(r.id),
                "deployment_slug": r.deployment_slug,
                "api_key_prefix": r.api_key_prefix,
                "endpoint": r.endpoint,
                "stream": r.stream,
                "status_code": r.status_code,
                "prompt_tokens": r.prompt_tokens,
                "completion_tokens": r.completion_tokens,
                "total_tokens": r.total_tokens,
                "latency_ms": r.latency_ms,
                "ttft_ms": r.ttft_ms,
                "tokens_per_sec": r.tokens_per_sec,
                "error_code": r.error_code,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    }


@router.post("/v1/deployments/{slug}/chat/completions")
async def invoke_deployment_chat(
    slug: str,
    payload: OpenAIChatCompletionRequest,
    request: Request,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    raw_key = x_api_key or (
        authorization[7:].strip() if authorization and authorization.startswith("Bearer ") else ""
    )
    svc = DeploymentService(db)
    api_key, user = await svc.authenticate_api_key(raw_key)
    if "inference:invoke" not in api_key.scopes and "inference:read" not in api_key.scopes:
        raise HTTPException(status_code=403, detail="API key lacks inference:invoke scope.")

    dep = await svc.get_by_slug(slug)
    if dep.visibility == "private" and user.role != "admin" and dep.owner_id != user.id:
        raise HTTPException(status_code=403, detail="Private deployment access denied.")

    allowed, remaining = svc.enforce_rate_limit(str(api_key.id), min(api_key.rate_limit_rpm, dep.rate_limit_rpm))
    if not allowed:
        await svc.record_log(
            deployment=dep,
            deployment_slug=dep.slug,
            user_id=user.id,
            api_key=api_key,
            endpoint=request.url.path,
            stream=payload.stream,
            status_code=429,
            prompt_tokens=0,
            completion_tokens=0,
            latency_ms=1,
            error_code="rate_limit_exceeded",
        )
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": "60", "X-RateLimit-Remaining": "0"},
            content={"error": {"code": "rate_limit_exceeded", "message": "Rate limit exceeded."}},
        )

    await svc.enforce_quotas(user.id, dep)

    if payload.stream:
        return StreamingResponse(
            svc.stream_inference(dep, payload),
            media_type="text/event-stream",
            headers={"X-RateLimit-Remaining": str(remaining)},
        )

    try:
        result = await svc.execute_inference(dep, payload)
        await svc.record_log(
            deployment=dep,
            deployment_slug=dep.slug,
            user_id=user.id,
            api_key=api_key,
            endpoint=request.url.path,
            stream=False,
            status_code=200,
            prompt_tokens=result["usage"]["prompt_tokens"],
            completion_tokens=result["usage"]["completion_tokens"],
            latency_ms=result["latency_ms"],
        )
        return JSONResponse(
            content=result,
            headers={"X-RateLimit-Remaining": str(remaining)},
        )
    except RuntimeError as exc:
        code = str(exc)
        await svc.record_log(
            deployment=dep,
            deployment_slug=dep.slug,
            user_id=user.id,
            api_key=api_key,
            endpoint=request.url.path,
            stream=False,
            status_code=503,
            prompt_tokens=0,
            completion_tokens=0,
            latency_ms=5,
            error_code=code,
        )
        return JSONResponse(
            status_code=503,
            content={
                "error": {
                    "code": code,
                    "message": "Isolated serving runtime unavailable for this deployment.",
                }
            },
        )
