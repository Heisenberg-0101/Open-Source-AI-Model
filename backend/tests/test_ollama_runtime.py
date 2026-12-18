import json
import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.main import create_app
from app.routers.ollama_runtime import get_ollama_service
from app.services.ollama_service import OllamaRuntimeService


async def register_user(client: AsyncClient, email: str, username: str) -> str:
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
    return res.json()["tokens"]["access_token"]


def build_mock_ollama_transport(*, fail_connect: bool = False) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if fail_connect:
            raise httpx.ConnectError("Connection refused", request=request)

        path = request.url.path
        if path == "/api/version":
            return httpx.Response(200, json={"version": "0.5.7"})
        if path == "/api/tags":
            return httpx.Response(
                200,
                json={
                    "models": [
                        {
                            "name": "qwen2.5-coder:7b",
                            "digest": "sha256:8b92f41c",
                            "size": 4700000000,
                            "modified_at": "2026-12-17T00:00:00Z",
                            "details": {
                                "family": "qwen2",
                                "parameter_size": "7.6B",
                                "quantization_level": "Q4_K_M",
                            },
                        }
                    ]
                },
            )
        if path == "/api/ps":
            return httpx.Response(
                200,
                json={
                    "models": [
                        {
                            "name": "qwen2.5-coder:7b",
                            "size_vram": 5800000000,
                            "expires_at": "2026-12-17T01:00:00Z",
                        }
                    ]
                },
            )
        if path == "/api/show":
            return httpx.Response(
                200,
                json={
                    "modelfile": "FROM qwen2.5-coder:7b",
                    "parameters": "temperature 0.2",
                    "template": "{{ .Prompt }}",
                    "license": "Apache-2.0",
                    "details": {"family": "qwen2", "parameter_size": "7.6B"},
                },
            )
        if path == "/api/pull":
            ndjson = (
                json.dumps({"status": "pulling manifest"}) + "\n"
                + json.dumps({"status": "downloading", "digest": "sha256:abc", "total": 1000, "completed": 500}) + "\n"
                + json.dumps({"status": "success", "digest": "sha256:abc", "total": 1000, "completed": 1000}) + "\n"
            )
            return httpx.Response(200, content=ndjson.encode("utf-8"))
        if path == "/api/chat":
            ndjson = (
                json.dumps({"message": {"role": "assistant", "content": "Hello "}, "done": False}) + "\n"
                + json.dumps(
                    {
                        "message": {"role": "assistant", "content": "world"},
                        "done": True,
                        "prompt_eval_count": 12,
                        "eval_count": 2,
                        "eval_duration": 100_000_000,
                    }
                )
                + "\n"
            )
            return httpx.Response(200, content=ndjson.encode("utf-8"))
        if path == "/api/delete" and request.method == "DELETE":
            return httpx.Response(200, json={})
        return httpx.Response(404, json={"error": "not found"})

    return httpx.MockTransport(handler)


@pytest.mark.asyncio
async def test_ollama_permissions_allowlist_and_lifecycle(db_session: AsyncSession):
    app = create_app()

    async def override_db():
        try:
            yield db_session
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

    mock_http = httpx.AsyncClient(
        transport=build_mock_ollama_transport(fail_connect=False),
        base_url="http://mock-ollama:11434",
    )

    def override_ollama():
        return OllamaRuntimeService(db=db_session, http_client=mock_http)

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_ollama_service] = override_ollama

    async with AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        # 1. Unauthenticated blocked
        unauth = await client.get("/api/v1/runtime/ollama/health")
        assert unauth.status_code == 401

        admin_token = await register_user(client, "admin@openforge.test", "ollama_admin")
        user_token = await register_user(client, "dev@openforge.test", "ollama_user")

        # 2. Health & installed models with running VRAM status
        health = await client.get(
            "/api/v1/runtime/ollama/health",
            headers={"Authorization": f"Bearer {user_token}"},
        )
        assert health.status_code == 200
        assert health.json()["available"] is True
        assert health.json()["version"] == "0.5.7"

        listed = await client.get(
            "/api/v1/runtime/ollama/models",
            headers={"Authorization": f"Bearer {user_token}"},
        )
        assert listed.status_code == 200
        assert listed.json()["models"][0]["status"] == "loaded"

        # 3. Non-admin cannot pull, configure, or delete
        forbidden_pull = await client.post(
            "/api/v1/runtime/ollama/pull",
            headers={"Authorization": f"Bearer {user_token}"},
            json={"model": "llama3.2:1b"},
        )
        assert forbidden_pull.status_code == 403

        # 4. Admin cannot pull unapproved model outside allowlist
        disallowed_pull = await client.post(
            "/api/v1/runtime/ollama/pull",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={"model": "untrusted-user/arbitrary-model:latest"},
        )
        assert disallowed_pull.status_code == 403

        # 5. Admin pulls allowlisted model and receives SSE progress
        pull_res = await client.post(
            "/api/v1/runtime/ollama/pull",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={"model": "llama3.2:1b"},
        )
        assert pull_res.status_code == 200
        assert '"percent": 50.0' in pull_res.text
        assert '"done": true' in pull_res.text

        # 6. Admin saves model config, user runs streaming chat & usage is logged
        cfg_res = await client.put(
            "/api/v1/runtime/ollama/models/config",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={
                "model_name": "qwen2.5-coder:7b",
                "system_prompt": "Be concise.",
                "temperature": 0.1,
                "num_ctx": 16384,
            },
        )
        assert cfg_res.status_code == 200
        assert cfg_res.json()["num_ctx"] == 16384

        chat_res = await client.post(
            "/api/v1/runtime/ollama/chat",
            headers={"Authorization": f"Bearer {user_token}"},
            json={
                "model": "qwen2.5-coder:7b",
                "messages": [{"role": "user", "content": "Say hi"}],
            },
        )
        assert chat_res.status_code == 200
        assert '"delta": "Hello "' in chat_res.text
        assert '"completion_tokens": 2' in chat_res.text

        usage_summary = await client.get(
            "/api/v1/usage/summary",
            headers={"Authorization": f"Bearer {user_token}"},
        )
        assert usage_summary.status_code == 200
        assert usage_summary.json()["total_requests"] == 1

        # 7. Delete requires confirmation
        unconfirmed_del = await client.delete(
            "/api/v1/runtime/ollama/models?model=qwen2.5-coder:7b",
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert unconfirmed_del.status_code == 400

        confirmed_del = await client.delete(
            "/api/v1/runtime/ollama/models?model=qwen2.5-coder:7b&confirm=true",
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert confirmed_del.status_code == 200

    await mock_http.aclose()


@pytest.mark.asyncio
async def test_ollama_reports_unavailable_when_offline(db_session: AsyncSession):
    app = create_app()

    async def override_db():
        yield db_session

    offline_http = httpx.AsyncClient(
        transport=build_mock_ollama_transport(fail_connect=True),
        base_url="http://offline-ollama:11434",
    )

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_ollama_service] = lambda: OllamaRuntimeService(
        db=db_session, http_client=offline_http
    )

    async with AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        token = await register_user(client, "user@openforge.test", "offline_checker")
        health = await client.get(
            "/api/v1/runtime/ollama/health",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert health.status_code == 200
        assert health.json()["available"] is False
        assert "ConnectError" in (health.json()["error"] or "")

        models_res = await client.get(
            "/api/v1/runtime/ollama/models",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert models_res.status_code == 503

    await offline_http.aclose()
