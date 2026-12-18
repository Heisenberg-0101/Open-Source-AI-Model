import uuid

from fastapi import APIRouter, Depends, File, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.entities import FineTuneJob, User
from app.schemas.training import (
    DatasetVersionCreate,
    DatasetVersionOut,
    FineTuneJobOut,
    TrainingCheckpointOut,
    TrainingJobCreate,
)
from app.services.training_service import TrainingStudioService, check_worker_capabilities

router = APIRouter(prefix="/training", tags=["Datasets & Fine-Tuning Studio"])


@router.get("/worker/status")
async def get_compute_worker_status():
    return check_worker_capabilities()


@router.post(
    "/datasets/{dataset_id}/versions",
    response_model=DatasetVersionOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_dataset_version(
    dataset_id: uuid.UUID,
    payload: DatasetVersionCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await TrainingStudioService(db).create_dataset_version(dataset_id, payload, current_user)


@router.post(
    "/datasets/{dataset_id}/versions/{version_tag}/upload",
    response_model=DatasetVersionOut,
)
async def upload_dataset_artifact(
    dataset_id: uuid.UUID,
    version_tag: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await TrainingStudioService(db).upload_dataset_file(dataset_id, version_tag, file, current_user)


@router.get("/jobs", response_model=list[FineTuneJobOut])
async def list_fine_tune_jobs(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(FineTuneJob)
    if current_user.role != "admin":
        stmt = stmt.where(FineTuneJob.owner_id == current_user.id)
    res = await db.execute(stmt.order_by(FineTuneJob.created_at.desc()))
    return list(res.scalars().all())


@router.post("/jobs", response_model=FineTuneJobOut, status_code=status.HTTP_201_CREATED)
async def create_fine_tune_job(
    payload: TrainingJobCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await TrainingStudioService(db).create_job(payload, current_user)


@router.post("/jobs/{job_id}/start", response_model=FineTuneJobOut)
async def start_fine_tune_job(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await TrainingStudioService(db).start_job(job_id, current_user)


@router.get("/jobs/{job_id}/checkpoints", response_model=list[TrainingCheckpointOut])
async def list_job_checkpoints(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await TrainingStudioService(db).list_checkpoints(job_id, current_user)
