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
async def test_datasets_prompts_api_keys_usage_and_admin(client: AsyncClient):
    admin_id, admin_token = await register_user(client, "admin@openforge.test", "platform_admin")
    user_id, user_token = await register_user(client, "dev@openforge.test", "regular_dev")

    # 1. Dataset management + pagination/filtering
    ds_res = await client.post(
        "/api/v1/datasets",
        headers={"Authorization": f"Bearer {user_token}"},
        json={
            "namespace": "regular_dev",
            "slug": "fastapi-qa-5k",
            "format": "parquet",
            "row_count": 5000,
            "size_bytes": 1024000,
            "visibility": "public",
        },
    )
    assert ds_res.status_code == 201

    ds_list = await client.get("/api/v1/datasets?format=parquet&page=1&page_size=10")
    assert ds_list.status_code == 200
    assert ds_list.json()["total"] == 1

    # 2. Prompt storage + versioning
    prm_res = await client.post(
        "/api/v1/prompts",
        headers={"Authorization": f"Bearer {user_token}"},
        json={
            "slug": "sql-helper",
            "description": "Generates Postgres queries",
            "initial_version": {
                "system_template": "Return SQL only.",
                "user_template": "Query: {{question}}",
            },
        },
    )
    assert prm_res.status_code == 201
    prompt_id = prm_res.json()["id"]

    ver_res = await client.post(
        f"/api/v1/prompts/{prompt_id}/versions",
        headers={"Authorization": f"Bearer {user_token}"},
        json={
            "system_template": "Return PostgreSQL 16 SQL only.",
            "user_template": "Schema: {{schema}}\nQuery: {{question}}",
        },
    )
    assert ver_res.status_code == 201
    assert ver_res.json()["version_number"] == 2

    # 3. API key generation & usage tracking authenticated via X-API-Key
    key_res = await client.post(
        "/api/v1/api-keys",
        headers={"Authorization": f"Bearer {user_token}"},
        json={"name": "prod-inference-key", "scopes": ["inference:read"], "rate_limit_rpm": 240},
    )
    assert key_res.status_code == 201
    plaintext_key = key_res.json()["plaintext_key"]
    assert plaintext_key.startswith("of_live_")

    usage_res = await client.post(
        "/api/v1/usage/events",
        headers={"X-API-Key": plaintext_key},
        json={
            "endpoint": "/v1/chat/completions",
            "prompt_tokens": 120,
            "completion_tokens": 45,
            "latency_ms": 95,
            "status_code": 200,
        },
    )
    assert usage_res.status_code == 201

    summary_res = await client.get(
        "/api/v1/usage/summary",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert summary_res.status_code == 200
    assert summary_res.json()["total_requests"] == 1
    assert summary_res.json()["total_prompt_tokens"] == 120

    # 4. Admin management RBAC check
    non_admin_check = await client.get(
        "/api/v1/admin/stats",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert non_admin_check.status_code == 403

    admin_stats = await client.get(
        "/api/v1/admin/stats",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert admin_stats.status_code == 200
    assert admin_stats.json()["total_users"] == 2

    suspend_res = await client.patch(
        f"/api/v1/admin/users/{user_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False},
    )
    assert suspend_res.status_code == 200
    assert suspend_res.json()["is_active"] is False
    assert admin_id != user_id
