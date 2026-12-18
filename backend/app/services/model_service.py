import hashlib
import json
import re
import struct
import uuid
from pathlib import Path

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.models.entities import (
    AIModel,
    ModelArtifact,
    ModelBookmark,
    ModelPermission,
    ModelSafetyReport,
    ModelStar,
    ModelVersion,
    User,
)
from app.repositories.model_repo import (
    ModelArtifactRepository,
    ModelPermissionRepository,
    ModelRepository,
    ModelVersionRepository,
)
from app.repositories.resource_repo import AuditRepository
from app.repositories.user_repo import UserRepository
from app.schemas.models import (
    LicenseVerifyRequest,
    ModelCreate,
    ModelPermissionPut,
    ModelSafetyReportCreate,
    ModelUpdate,
    ModelVersionCreate,
)

SAFE_FILENAME_RE = re.compile(r"^[a-zA-Z0-9._-]+$")
PERMISSION_RANK = {"read": 1, "write": 2, "admin": 3}
ALLOWED_EXTENSIONS = {
    ".gguf",
    ".safetensors",
    ".onnx",
    ".bin",
    ".pt",
    ".pth",
    ".ckpt",
    ".pkl",
    ".json",
    ".md",
    ".txt",
}
SPDX_LICENSES = {
    "apache-2.0": "Apache-2.0",
    "mit": "MIT",
    "bsd-3-clause": "BSD-3-Clause",
    "bsd-2-clause": "BSD-2-Clause",
    "mpl-2.0": "MPL-2.0",
    "gpl-3.0": "GPL-3.0",
    "cc-by-4.0": "CC-BY-4.0",
    "cc-by-nc-4.0": "CC-BY-NC-4.0",
    "llama-3.3": "Llama-3.3",
    "gemma": "Gemma",
    "qwen": "Qwen",
}
DANGEROUS_PICKLE_RE = re.compile(
    rb"(posix|nt).{0,40}system|subprocess.{0,40}(Popen|run|call)|builtins.{0,6}(eval|exec)|__reduce__|pty\.spawn|marshal\.loads",
    re.IGNORECASE | re.DOTALL,
)


def scan_artifact_file(path: Path, filename: str) -> tuple[str, bool, list[str]]:
    ext = path.suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        return "quarantined", False, [f"Unsupported extension '{ext}' blocked."]

    size = path.stat().st_size
    if size == 0:
        return "quarantined", False, ["Empty artifact rejected."]

    with path.open("rb") as f:
        head = f.read(min(size, 4 * 1024 * 1024))

    if head.startswith(b"MZ") or head.startswith(b"\x7fELF"):
        return "quarantined", False, ["Executable binary magic bytes (PE/ELF) detected and quarantined."]
    if head.startswith(b"#!") and ext not in {".md", ".txt"}:
        return "quarantined", False, ["Shell script shebang detected in artifact upload."]

    if ext == ".gguf":
        if len(head) < 24 or head[:4] != b"GGUF":
            return "quarantined", False, ["Invalid GGUF binary magic header."]
        return "clean", True, ["GGUF magic signature verified; no pickle code execution risk."]

    if ext == ".safetensors":
        if len(head) < 16:
            return "quarantined", False, ["Truncated Safetensors header."]
        header_len = struct.unpack("<Q", head[:8])[0]
        if header_len == 0 or header_len > 64 * 1024 * 1024 or header_len + 8 > size:
            return "quarantined", False, ["Safetensors header length out of bounds."]
        try:
            json.loads(head[8 : 8 + header_len].decode("utf-8"))
        except Exception:
            return "quarantined", False, ["Malformed Safetensors JSON tensor header."]
        return "clean", True, ["Safetensors JSON header verified; zero executable bytecode."]

    if ext == ".json":
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return "quarantined", False, ["Invalid JSON configuration payload."]
        return "clean", True, ["JSON config validated."]

    if ext in {".md", ".txt"}:
        text = path.read_text(encoding="utf-8", errors="replace")
        if re.search(r"<script[\s>]|javascript:", text, re.IGNORECASE):
            return "quarantined", False, ["Active script injection detected in documentation file."]
        return "clean", True, ["Documentation validated."]

    if DANGEROUS_PICKLE_RE.search(head):
        return (
            "quarantined",
            False,
            ["Quarantined: unsafe Python pickle opcode/module pattern detected; downloads blocked."],
        )

    return (
        "flagged",
        False,
        [f"Pickle-serialized weights ({filename}): never load with weights_only=False."],
    )


def evaluate_license(license_name: str, attest: bool = False) -> tuple[str, str]:
    clean = license_name.strip()
    if not clean:
        return "Unspecified", "missing"
    matched = SPDX_LICENSES.get(clean.lower())
    if matched:
        return matched, "verified"
    return clean, ("verified" if attest else "custom_pending_review")


class ModelService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.models = ModelRepository(db)
        self.versions = ModelVersionRepository(db)
        self.artifacts = ModelArtifactRepository(db)
        self.permissions = ModelPermissionRepository(db)
        self.users = UserRepository(db)
        self.audit = AuditRepository(db)
        self.settings = get_settings()

    async def register_model(self, payload: ModelCreate, owner: User) -> AIModel:
        if await self.models.get_by_repo(payload.namespace, payload.slug):
            raise ConflictError(f"Model {payload.namespace}/{payload.slug} already exists")

        norm_license, lic_status = evaluate_license(payload.license)
        supported = list(dict.fromkeys([payload.task_type, *payload.supported_tasks]))
        model = AIModel(
            namespace=payload.namespace,
            slug=payload.slug,
            task_type=payload.task_type,
            supported_tasks=supported,
            architecture=payload.architecture,
            framework=payload.framework,
            creator_name=payload.creator_name or owner.display_name or owner.username,
            parameters_b=payload.parameters_b,
            context_length=payload.context_length,
            license=norm_license,
            license_status=lic_status,
            visibility=payload.visibility,
            readme_markdown=payload.readme_markdown,
            owner_id=owner.id,
        )
        created = await self.models.create(model)
        await self.audit.record(
            actor_user_id=owner.id,
            action="model.registered",
            target_type="model",
            target_id=str(created.id),
            details={"repo": f"{created.namespace}/{created.slug}"},
        )
        return created

    async def get_accessible_model(
        self, model_id: uuid.UUID, viewer: User | None, required_level: str = "read"
    ) -> AIModel:
        model = await self.models.get_by_id(model_id)
        if not model:
            raise NotFoundError("Model not found")
        await self._assert_access(model, viewer, required_level)
        return model

    async def get_accessible_by_repo(
        self, namespace: str, slug: str, viewer: User | None
    ) -> AIModel:
        model = await self.models.get_by_repo(namespace, slug)
        if not model:
            raise NotFoundError(f"Model {namespace}/{slug} not found")
        await self._assert_access(model, viewer, "read")
        return model

    async def update_model(
        self, model_id: uuid.UUID, payload: ModelUpdate, actor: User
    ) -> AIModel:
        model = await self.get_accessible_model(model_id, actor, required_level="write")
        if payload.task_type is not None:
            model.task_type = payload.task_type
        if payload.supported_tasks is not None:
            model.supported_tasks = payload.supported_tasks
        if payload.framework is not None:
            model.framework = payload.framework
        if payload.license is not None:
            norm, lic_status = evaluate_license(payload.license)
            model.license = norm
            model.license_status = lic_status
        if payload.visibility is not None:
            model.visibility = payload.visibility
        if payload.readme_markdown is not None:
            model.readme_markdown = payload.readme_markdown
        await self.db.flush()
        await self.db.refresh(model)
        return model

    async def verify_license(
        self, model_id: uuid.UUID, payload: LicenseVerifyRequest, actor: User
    ) -> AIModel:
        model = await self.get_accessible_model(model_id, actor, required_level="write")
        norm, status_val = evaluate_license(payload.license, payload.attest_compliance)
        model.license = norm
        model.license_status = status_val
        await self.db.flush()
        await self.db.refresh(model)
        return model

    async def toggle_star(self, model_id: uuid.UUID, actor: User) -> dict[str, int | bool]:
        model = await self.get_accessible_model(model_id, actor, required_level="read")
        existing = (
            await self.db.execute(
                select(ModelStar).where(ModelStar.model_id == model.id, ModelStar.user_id == actor.id)
            )
        ).scalar_one_or_none()
        if existing:
            await self.db.delete(existing)
            model.stars_count = max(0, model.stars_count - 1)
            starred = False
        else:
            self.db.add(ModelStar(model_id=model.id, user_id=actor.id))
            model.stars_count += 1
            starred = True
        await self.db.flush()
        return {"starred": starred, "stars_count": model.stars_count}

    async def toggle_bookmark(self, model_id: uuid.UUID, actor: User) -> dict[str, bool]:
        model = await self.get_accessible_model(model_id, actor, required_level="read")
        existing = (
            await self.db.execute(
                select(ModelBookmark).where(
                    ModelBookmark.model_id == model.id, ModelBookmark.user_id == actor.id
                )
            )
        ).scalar_one_or_none()
        if existing:
            await self.db.delete(existing)
            bookmarked = False
        else:
            self.db.add(ModelBookmark(model_id=model.id, user_id=actor.id))
            bookmarked = True
        await self.db.flush()
        return {"bookmarked": bookmarked}

    async def report_unsafe_upload(
        self, model_id: uuid.UUID, payload: ModelSafetyReportCreate, actor: User
    ) -> ModelSafetyReport:
        model = await self.get_accessible_model(model_id, actor, required_level="read")
        report = ModelSafetyReport(
            model_id=model.id,
            reporter_user_id=actor.id,
            category=payload.category,
            severity=payload.severity,
            reason=payload.reason,
            artifact_filename=payload.artifact_filename,
            status="investigating" if payload.severity == "critical" else "open",
        )
        self.db.add(report)
        if payload.severity == "critical" and model.scan_status != "quarantined":
            model.scan_status = "flagged"
        await self.db.flush()
        await self.db.refresh(report)
        return report

    async def get_storage_quota(self, actor: User) -> dict[str, int]:
        used = await self.models.get_user_storage_bytes(actor.id)
        quota = self.settings.USER_STORAGE_QUOTA_BYTES
        return {
            "used_bytes": used,
            "quota_bytes": quota,
            "remaining_bytes": max(0, quota - used),
        }

    async def delete_model(self, model_id: uuid.UUID, actor: User) -> None:
        model = await self.get_accessible_model(model_id, actor, required_level="admin")
        await self.models.delete(model)
        await self.audit.record(
            actor_user_id=actor.id,
            action="model.deleted",
            target_type="model",
            target_id=str(model_id),
        )

    async def create_version(
        self, model_id: uuid.UUID, payload: ModelVersionCreate, actor: User
    ) -> ModelVersion:
        model = await self.get_accessible_model(model_id, actor, required_level="write")
        if await self.versions.get_by_model_and_tag(model.id, payload.tag):
            raise ConflictError(f"Version tag '{payload.tag}' already exists on this model")

        version = ModelVersion(
            model_id=model.id,
            tag=payload.tag,
            format=payload.format,
            quantization=payload.quantization,
            modelfile_template=payload.modelfile_template,
            release_notes=payload.release_notes,
            created_by=actor.id,
        )
        return await self.versions.create(version)

    async def list_versions(self, model_id: uuid.UUID, viewer: User | None) -> list[ModelVersion]:
        model = await self.get_accessible_model(model_id, viewer, required_level="read")
        return await self.versions.list_by_model(model.id)

    async def upload_artifact(
        self,
        model_id: uuid.UUID,
        version_id: uuid.UUID,
        upload: UploadFile,
        actor: User,
    ) -> ModelArtifact:
        model = await self.get_accessible_model(model_id, actor, required_level="write")
        version = await self.versions.get_by_id(version_id)
        if not version or version.model_id != model.id:
            raise NotFoundError("Model version not found")

        raw_name = Path(upload.filename or "weights.bin").name
        if not SAFE_FILENAME_RE.match(raw_name):
            raise AppError("Invalid artifact filename; only [a-zA-Z0-9._-] allowed", status_code=400)

        used_bytes = await self.models.get_user_storage_bytes(actor.id)

        base_dir = self.settings.ARTIFACT_STORAGE_DIR.resolve()
        target_dir = (base_dir / str(model.id) / str(version.id)).resolve()
        if not target_dir.is_relative_to(base_dir):
            raise ForbiddenError("Invalid storage target")
        target_dir.mkdir(parents=True, exist_ok=True)

        target_path = (target_dir / raw_name).resolve()
        if not target_path.is_relative_to(target_dir):
            raise ForbiddenError("Path traversal detected")

        hasher = hashlib.sha256()
        total_bytes = 0
        chunk_size = 1024 * 1024

        with target_path.open("wb") as out_file:
            while True:
                chunk = await upload.read(chunk_size)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > self.settings.MAX_UPLOAD_BYTES:
                    out_file.close()
                    target_path.unlink(missing_ok=True)
                    raise AppError("Artifact exceeds maximum upload limit", status_code=413)
                if used_bytes + total_bytes > self.settings.USER_STORAGE_QUOTA_BYTES:
                    out_file.close()
                    target_path.unlink(missing_ok=True)
                    raise AppError("User storage quota exceeded", status_code=413)
                hasher.update(chunk)
                out_file.write(chunk)

        scan_status, executable_safe, scan_findings = scan_artifact_file(target_path, raw_name)
        if scan_status == "quarantined":
            model.scan_status = "quarantined"

        artifact = ModelArtifact(
            version_id=version.id,
            filename=raw_name,
            sha256=hasher.hexdigest(),
            storage_path=str(target_path.relative_to(base_dir)),
            size_bytes=total_bytes,
            content_type=upload.content_type or "application/octet-stream",
            scan_status=scan_status,
            executable_safe=executable_safe,
            scan_findings=scan_findings,
        )
        created = await self.artifacts.create(artifact)
        version.total_size_bytes += total_bytes
        await self.db.flush()
        return created

    async def resolve_download(
        self,
        model_id: uuid.UUID,
        version_id: uuid.UUID,
        artifact_id: uuid.UUID,
        viewer: User | None,
    ) -> tuple[ModelArtifact, Path]:
        model = await self.get_accessible_model(model_id, viewer, required_level="read")
        version = await self.versions.get_by_id(version_id)
        if not version or version.model_id != model.id:
            raise NotFoundError("Model version not found")

        artifact = await self.artifacts.get_by_id(artifact_id)
        if not artifact or artifact.version_id != version.id:
            raise NotFoundError("Artifact not found")

        if artifact.scan_status == "quarantined":
            raise ForbiddenError("Download blocked: artifact quarantined by malware scanner")

        base_dir = self.settings.ARTIFACT_STORAGE_DIR.resolve()
        resolved_file = (base_dir / artifact.storage_path).resolve()
        if not resolved_file.is_relative_to(base_dir) or not resolved_file.is_file():
            raise NotFoundError("Artifact binary missing from storage")

        artifact.downloads_count += 1
        model.downloads_count += 1
        await self.db.flush()
        return artifact, resolved_file

    async def set_permission(
        self, model_id: uuid.UUID, payload: ModelPermissionPut, actor: User
    ) -> ModelPermission:
        model = await self.get_accessible_model(model_id, actor, required_level="admin")
        target_user = await self.users.get_by_id(payload.user_id)
        if not target_user:
            raise NotFoundError("Target user not found")
        perm = await self.permissions.upsert(
            model_id=model.id,
            user_id=target_user.id,
            permission=payload.permission,
            granted_by=actor.id,
        )
        await self.audit.record(
            actor_user_id=actor.id,
            action="model.permission_updated",
            target_type="model",
            target_id=str(model.id),
            details={"target_user_id": str(target_user.id), "permission": payload.permission},
        )
        return perm

    async def list_permissions(
        self, model_id: uuid.UUID, actor: User
    ) -> list[ModelPermission]:
        model = await self.get_accessible_model(model_id, actor, required_level="admin")
        return await self.permissions.list_for_model(model.id)

    async def revoke_permission(
        self, model_id: uuid.UUID, target_user_id: uuid.UUID, actor: User
    ) -> None:
        model = await self.get_accessible_model(model_id, actor, required_level="admin")
        perm = await self.permissions.get_user_permission(model.id, target_user_id)
        if not perm:
            raise NotFoundError("Permission entry not found")
        await self.permissions.delete(perm)

    async def _assert_access(
        self, model: AIModel, viewer: User | None, required_level: str
    ) -> None:
        if viewer and (viewer.role == "admin" or viewer.id == model.owner_id):
            return
        if required_level == "read" and model.visibility == "public":
            return
        if not viewer:
            raise ForbiddenError("Authentication required to access this model")

        perm = await self.permissions.get_user_permission(model.id, viewer.id)
        if not perm:
            raise ForbiddenError("You do not have permission for this model")

        if PERMISSION_RANK.get(perm.permission, 0) < PERMISSION_RANK.get(required_level, 99):
            raise ForbiddenError(f"Requires '{required_level}' permission on this model")
