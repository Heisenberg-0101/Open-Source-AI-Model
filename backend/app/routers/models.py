import math
import uuid

from fastapi import APIRouter, Depends, File, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_optional_user
from app.db.session import get_db
from app.models.entities import User
from app.repositories.model_repo import ModelRepository
from app.schemas.common import MessageResponse, PaginatedResponse
from app.schemas.models import (
    LicenseVerifyRequest,
    ModelArtifactOut,
    ModelCreate,
    ModelOut,
    ModelPermissionOut,
    ModelPermissionPut,
    ModelSafetyReportCreate,
    ModelSafetyReportOut,
    ModelUpdate,
    ModelVersionCreate,
    ModelVersionOut,
    StorageQuotaOut,
)
from app.services.model_service import ModelService

router = APIRouter(prefix="/models", tags=["Models, Versioning & Artifacts"])


@router.get("/quota", response_model=StorageQuotaOut)
async def get_my_storage_quota(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).get_storage_quota(current_user)


@router.post("", response_model=ModelOut, status_code=status.HTTP_201_CREATED)
async def register_model(
    payload: ModelCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).register_model(payload, current_user)


@router.get("", response_model=PaginatedResponse[ModelOut])
async def list_models(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    search: str | None = Query(default=None, max_length=120),
    task_type: str | None = Query(default=None),
    architecture: str | None = Query(default=None),
    framework: str | None = Query(default=None),
    viewer: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    repo = ModelRepository(db)
    items, total = await repo.list_accessible(
        viewer_id=viewer.id if viewer else None,
        is_admin=bool(viewer and viewer.role == "admin"),
        page=page,
        page_size=page_size,
        search=search,
        task_type=task_type,
        architecture=architecture,
        framework=framework,
    )
    pages = max(1, math.ceil(total / page_size))
    return PaginatedResponse[ModelOut](
        items=[ModelOut.model_validate(m) for m in items],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/{namespace}/{slug}", response_model=ModelOut)
async def get_model_by_repo(
    namespace: str,
    slug: str,
    viewer: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).get_accessible_by_repo(namespace, slug, viewer)


@router.patch("/{model_id}", response_model=ModelOut)
async def update_model(
    model_id: uuid.UUID,
    payload: ModelUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).update_model(model_id, payload, current_user)


@router.delete("/{model_id}", response_model=MessageResponse)
async def delete_model(
    model_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await ModelService(db).delete_model(model_id, current_user)
    return MessageResponse(message="Model repository deleted")


@router.post("/{model_id}/license/verify", response_model=ModelOut)
async def verify_model_license(
    model_id: uuid.UUID,
    payload: LicenseVerifyRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).verify_license(model_id, payload, current_user)


@router.post("/{model_id}/star")
async def toggle_model_star(
    model_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).toggle_star(model_id, current_user)


@router.post("/{model_id}/bookmark")
async def toggle_model_bookmark(
    model_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).toggle_bookmark(model_id, current_user)


@router.post(
    "/{model_id}/reports",
    response_model=ModelSafetyReportOut,
    status_code=status.HTTP_201_CREATED,
)
async def report_unsafe_model(
    model_id: uuid.UUID,
    payload: ModelSafetyReportCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).report_unsafe_upload(model_id, payload, current_user)


# --- Versioning ---
@router.post(
    "/{model_id}/versions",
    response_model=ModelVersionOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_model_version(
    model_id: uuid.UUID,
    payload: ModelVersionCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).create_version(model_id, payload, current_user)


@router.get("/{model_id}/versions", response_model=list[ModelVersionOut])
async def list_model_versions(
    model_id: uuid.UUID,
    viewer: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).list_versions(model_id, viewer)


# --- Artifact Upload & Download ---
@router.post(
    "/{model_id}/versions/{version_id}/artifacts/upload",
    response_model=ModelArtifactOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_model_artifact(
    model_id: uuid.UUID,
    version_id: uuid.UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).upload_artifact(model_id, version_id, file, current_user)


@router.get("/{model_id}/versions/{version_id}/artifacts/{artifact_id}/download")
async def download_model_artifact(
    model_id: uuid.UUID,
    version_id: uuid.UUID,
    artifact_id: uuid.UUID,
    viewer: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    artifact, file_path = await ModelService(db).resolve_download(
        model_id, version_id, artifact_id, viewer
    )
    return FileResponse(
        path=file_path,
        filename=artifact.filename,
        media_type=artifact.content_type,
        headers={
            "X-Artifact-SHA256": artifact.sha256,
            "X-OpenForge-Scan-Status": artifact.scan_status,
        },
    )


# --- Model Access Permissions ---
@router.put("/{model_id}/permissions", response_model=ModelPermissionOut)
async def grant_or_update_permission(
    model_id: uuid.UUID,
    payload: ModelPermissionPut,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).set_permission(model_id, payload, current_user)


@router.get("/{model_id}/permissions", response_model=list[ModelPermissionOut])
async def list_model_permissions(
    model_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ModelService(db).list_permissions(model_id, current_user)


@router.delete("/{model_id}/permissions/{user_id}", response_model=MessageResponse)
async def revoke_model_permission(
    model_id: uuid.UUID,
    user_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await ModelService(db).revoke_permission(model_id, user_id, current_user)
    return MessageResponse(message="Model permission revoked")
