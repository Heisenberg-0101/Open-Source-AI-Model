import csv
import hashlib
import importlib.util
import io
import json
import re
import struct
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.models.entities import Dataset, DatasetVersion, FineTuneJob, TrainingCheckpoint, User
from app.repositories.resource_repo import AuditRepository, DatasetRepository
from app.schemas.training import DatasetVersionCreate, TrainingJobCreate

SAFE_NAME_RE = re.compile(r"^[a-zA-Z0-9._-]+$")
ALLOWED_DATASET_EXTS = {".csv", ".jsonl", ".ndjson", ".parquet"}


def check_worker_capabilities() -> dict[str, Any]:
    required = ["torch", "transformers", "peft", "datasets", "pyarrow"]
    packages = {pkg: importlib.util.find_spec(pkg) is not None for pkg in required}
    core_ready = packages["torch"] and packages["transformers"] and packages["peft"]
    return {
        "ready": core_ready,
        "packages": packages,
        "accelerator": "pending_worker_probe",
        "detail": (
            "PyTorch, Transformers, and PEFT compute worker dependencies available."
            if core_ready
            else "Missing PyTorch/Transformers/PEFT worker packages; training execution blocked until configured."
        ),
    }


def validate_dataset_bytes(filename: str, raw: bytes) -> dict[str, Any]:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_DATASET_EXTS:
        raise AppError(f"Unsupported dataset file extension '{ext}'", status_code=400)
    if not raw:
        raise AppError("Uploaded dataset is empty", status_code=400)

    checks: list[dict[str, str]] = []
    rows: list[dict[str, Any]] = []
    fmt = "jsonl"

    if ext in {".jsonl", ".ndjson"}:
        fmt = "jsonl"
        for idx, line in enumerate(raw.decode("utf-8").splitlines(), start=1):
            s = line.strip()
            if not s:
                continue
            try:
                obj = json.loads(s)
            except Exception as exc:
                raise AppError(f"Invalid JSON on line {idx}: {exc}", status_code=400) from exc
            if not isinstance(obj, dict):
                raise AppError(f"Line {idx} must be a JSON object", status_code=400)
            rows.append(obj)
    elif ext == ".csv":
        fmt = "csv"
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8")))
        rows = [dict(r) for r in reader]
    elif ext == ".parquet":
        fmt = "parquet"
        if len(raw) < 12 or raw[:4] != b"PAR1" or raw[-4:] != b"PAR1":
            raise AppError("Invalid Apache Parquet binary (missing PAR1 header/footer)", status_code=400)
        footer_len = struct.unpack("<I", raw[-8:-4])[0]
        if footer_len <= 0 or 4 + footer_len + 8 > len(raw):
            raise AppError("Invalid Apache Parquet metadata footer", status_code=400)
        checks.append({"name": "Parquet PAR1 Footer", "status": "passed", "detail": f"Metadata bytes={footer_len}"})

    col_names = sorted({k for r in rows for k in r.keys()}) if rows else []
    avg_tok = (
        round(sum(max(1, len(json.dumps(r)) // 4) for r in rows) / max(1, len(rows)))
        if rows
        else 0
    )
    checks.append(
        {
            "name": "Format Integrity",
            "status": "passed" if (rows or fmt == "parquet") else "failed",
            "detail": f"Validated {fmt.upper()} upload ({len(rows)} parsed preview rows).",
        }
    )

    return {
        "format": fmt,
        "row_count": len(rows),
        "avg_tokens": avg_tok,
        "sha256": hashlib.sha256(raw).hexdigest(),
        "validation_status": "passed" if all(c["status"] == "passed" for c in checks) else "warning",
        "validation_checks": checks,
        "columns_schema": [{"name": c, "type": "string"} for c in col_names],
    }


class TrainingStudioService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.datasets = DatasetRepository(db)
        self.audit = AuditRepository(db)
        self.settings = get_settings()

    async def create_dataset_version(
        self, dataset_id: uuid.UUID, payload: DatasetVersionCreate, actor: User
    ) -> DatasetVersion:
        ds = await self.datasets.get_by_id(dataset_id)
        if not ds:
            raise NotFoundError("Dataset not found")
        if actor.role != "admin" and ds.owner_id != actor.id:
            raise ForbiddenError("Only the owner or admin can version this dataset")

        existing = (
            await self.db.execute(
                select(DatasetVersion).where(
                    DatasetVersion.dataset_id == ds.id, DatasetVersion.tag == payload.tag
                )
            )
        ).scalar_one_or_none()
        if existing:
            raise ConflictError(f"Dataset version '{payload.tag}' already exists")

        ver = DatasetVersion(
            dataset_id=ds.id,
            tag=payload.tag,
            format=payload.format,
            created_by=actor.id,
        )
        self.db.add(ver)
        await self.db.flush()
        await self.db.refresh(ver)
        return ver

    async def upload_dataset_file(
        self, dataset_id: uuid.UUID, version_tag: str, upload: UploadFile, actor: User
    ) -> DatasetVersion:
        ds = await self.datasets.get_by_id(dataset_id)
        if not ds:
            raise NotFoundError("Dataset not found")
        if actor.role != "admin" and ds.owner_id != actor.id:
            raise ForbiddenError("Write access required")

        ver = (
            await self.db.execute(
                select(DatasetVersion).where(
                    DatasetVersion.dataset_id == ds.id, DatasetVersion.tag == version_tag
                )
            )
        ).scalar_one_or_none()
        if not ver:
            raise NotFoundError(f"Dataset version '{version_tag}' not found")

        filename = Path(upload.filename or "dataset.jsonl").name
        if not SAFE_NAME_RE.match(filename):
            raise AppError("Invalid dataset filename", status_code=400)

        raw = await upload.read(64 * 1024 * 1024 + 1)
        if len(raw) > 64 * 1024 * 1024:
            raise AppError("Dataset upload exceeds 64 MiB limit", status_code=413)

        meta = validate_dataset_bytes(filename, raw)

        base_dir = self.settings.ARTIFACT_STORAGE_DIR.resolve() / "datasets"
        target_dir = (base_dir / str(ds.id) / version_tag).resolve()
        if not target_dir.is_relative_to(base_dir):
            raise ForbiddenError("Path confinement error")
        target_dir.mkdir(parents=True, exist_ok=True)
        target_path = (target_dir / filename).resolve()
        if not target_path.is_relative_to(target_dir):
            raise ForbiddenError("Path traversal rejected")
        target_path.write_bytes(raw)

        ver.format = meta["format"]
        ver.row_count = meta["row_count"]
        ver.size_bytes = len(raw)
        ver.avg_tokens = meta["avg_tokens"]
        ver.sha256 = meta["sha256"]
        ver.storage_path = str(target_path.relative_to(base_dir))
        ver.validation_status = meta["validation_status"]
        ver.validation_checks = meta["validation_checks"]
        ver.columns_schema = meta["columns_schema"]
        ds.row_count = meta["row_count"]
        ds.size_bytes = len(raw)
        ds.format = meta["format"]
        await self.db.flush()
        await self.db.refresh(ver)
        return ver

    async def create_job(self, payload: TrainingJobCreate, actor: User) -> FineTuneJob:
        ds = await self.datasets.get_by_id(payload.dataset_id)
        if not ds:
            raise NotFoundError("Dataset not found")
        if ds.visibility != "public" and actor.role != "admin" and ds.owner_id != actor.id:
            raise ForbiddenError("Access denied to private dataset")

        job = FineTuneJob(
            owner_id=actor.id,
            dataset_id=ds.id,
            dataset_version_tag=payload.dataset_version_tag,
            job_name=payload.job_name,
            base_model=payload.base_model,
            method=payload.method,
            training_config=payload.model_dump(mode="json"),
            status="configured",
            total_steps=payload.max_steps,
            logs=[
                {
                    "ts": datetime.now(timezone.utc).isoformat(),
                    "level": "info",
                    "message": "Training configuration validated and saved. Awaiting compute worker execution.",
                }
            ],
        )
        self.db.add(job)
        await self.db.flush()
        await self.db.refresh(job)
        return job

    async def start_job(self, job_id: uuid.UUID, actor: User) -> FineTuneJob:
        job = (
            await self.db.execute(select(FineTuneJob).where(FineTuneJob.id == job_id))
        ).scalar_one_or_none()
        if not job:
            raise NotFoundError("Fine-tuning job not found")
        if actor.role != "admin" and job.owner_id != actor.id:
            raise ForbiddenError("Access denied")

        caps = check_worker_capabilities()
        if not caps["ready"]:
            job.failure_reason = caps["detail"]
            job.logs = [
                *job.logs,
                {
                    "ts": datetime.now(timezone.utc).isoformat(),
                    "level": "error",
                    "message": caps["detail"],
                },
            ]
            await self.db.flush()
            raise AppError(caps["detail"], status_code=503)

        job.status = "queued"
        job.started_at = datetime.now(timezone.utc)
        await self.db.flush()
        await self.db.refresh(job)
        return job

    async def list_checkpoints(self, job_id: uuid.UUID, actor: User) -> list[TrainingCheckpoint]:
        job = (
            await self.db.execute(select(FineTuneJob).where(FineTuneJob.id == job_id))
        ).scalar_one_or_none()
        if not job:
            raise NotFoundError("Fine-tuning job not found")
        if actor.role != "admin" and job.owner_id != actor.id:
            raise ForbiddenError("Access denied")
        res = await self.db.execute(
            select(TrainingCheckpoint).where(TrainingCheckpoint.job_id == job.id).order_by(TrainingCheckpoint.step.asc())
        )
        return list(res.scalars().all())
