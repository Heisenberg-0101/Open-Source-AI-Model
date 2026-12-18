import hashlib
import pytest
from httpx import AsyncClient


async def register_user(client: AsyncClient, email: str, username: str) -> tuple[str, str]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "username": username,
            "display_name": username,
            "password": "StrongPassword!123",
        },
    )
    assert res.status_code == 201
    data = res.json()
    return data["user"]["id"], data["tokens"]["access_token"]


@pytest.mark.asyncio
async def test_models_versioning_upload_download_and_permissions(client: AsyncClient):
    _owner_id, owner_token = await register_user(client, "owner@openforge.test", "owner_dev")
    other_id, other_token = await register_user(client, "other@openforge.test", "other_dev")

    # 1. Register private model
    model_res = await client.post(
        "/api/v1/models",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "namespace": "owner_dev",
            "slug": "qwen-private-7b",
            "task_type": "code",
            "architecture": "Qwen2",
            "parameters_b": 7.6,
            "context_length": 32768,
            "license": "Apache-2.0",
            "visibility": "private",
            "readme_markdown": "# Private Model",
        },
    )
    assert model_res.status_code == 201
    model_id = model_res.json()["id"]

    # Other user cannot read private model yet
    denied = await client.get(
        "/api/v1/models/owner_dev/qwen-private-7b",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert denied.status_code == 403

    # 2. Grant read permission to other_dev
    perm_res = await client.put(
        f"/api/v1/models/{model_id}/permissions",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"user_id": other_id, "permission": "read"},
    )
    assert perm_res.status_code == 200

    allowed = await client.get(
        "/api/v1/models/owner_dev/qwen-private-7b",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert allowed.status_code == 200

    # 3. Create model version
    ver_res = await client.post(
        f"/api/v1/models/{model_id}/versions",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "tag": "q4_K_M",
            "format": "gguf",
            "quantization": "Q4_K_M",
            "modelfile_template": "FROM ./model.gguf",
        },
    )
    assert ver_res.status_code == 201
    version_id = ver_res.json()["id"]

    # 4. Upload artifact binary & verify SHA-256
    payload_bytes = b"GGUF-mock-weights-header-and-tensors"
    expected_sha = hashlib.sha256(payload_bytes).hexdigest()

    up_res = await client.post(
        f"/api/v1/models/{model_id}/versions/{version_id}/artifacts/upload",
        headers={"Authorization": f"Bearer {owner_token}"},
        files={"file": ("model-q4_k_m.gguf", payload_bytes, "application/octet-stream")},
    )
    assert up_res.status_code == 201
    artifact_id = up_res.json()["id"]
    assert up_res.json()["sha256"] == expected_sha

    # 5. Permitted user downloads artifact and download counter increments
    dl_res = await client.get(
        f"/api/v1/models/{model_id}/versions/{version_id}/artifacts/{artifact_id}/download",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert dl_res.status_code == 200
    assert dl_res.content == payload_bytes
    assert dl_res.headers["x-artifact-sha256"] == expected_sha

    updated_model = await client.get(
        "/api/v1/models/owner_dev/qwen-private-7b",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert updated_model.json()["downloads_count"] == 1
