import json
import re
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError, ForbiddenError, NotFoundError
from app.models.entities import OllamaModelConfig, UsageEvent, User
from app.repositories.resource_repo import AuditRepository
from app.schemas.ollama_runtime import (
    MODEL_NAME_REGEX,
    OllamaChatRequest,
    OllamaHealthResponse,
    OllamaInstalledModel,
    OllamaModelConfigOut,
    OllamaModelConfigUpsert,
    OllamaModelListResponse,
    OllamaModelShowResponse,
)

_MODEL_RE = re.compile(MODEL_NAME_REGEX)


class OllamaRuntimeService:
    def __init__(
        self,
        db: AsyncSession,
        http_client: httpx.AsyncClient | None = None,
    ):
        self.db = db
        self.settings = get_settings()
        self.audit = AuditRepository(db)
        self._external_client = http_client

    def _build_client(self, read_timeout: float | None = None) -> httpx.AsyncClient:
        if self._external_client is not None:
            return self._external_client
        timeout = httpx.Timeout(
            connect=5.0,
            read=read_timeout or self.settings.OLLAMA_REQUEST_TIMEOUT_SECONDS,
            write=15.0,
            pool=5.0,
        )
        return httpx.AsyncClient(
            base_url=self.settings.OLLAMA_BASE_URL.rstrip("/"),
            timeout=timeout,
        )

    def validate_model_name(self, model_name: str) -> str:
        clean = model_name.strip()
        if not _MODEL_RE.match(clean) or ".." in clean:
            raise AppError("Invalid Ollama model identifier", status_code=400)
        return clean

    def assert_pull_allowed(self, model_name: str) -> str:
        clean = self.validate_model_name(model_name)
        if self.settings.OLLAMA_ENFORCE_ALLOWLIST:
            allowed = set(self.settings.allowed_ollama_models)
            if clean not in allowed:
                raise ForbiddenError(
                    f"Model '{clean}' is not in the server's controlled allowlist"
                )
        return clean

    async def check_health(self) -> OllamaHealthResponse:
        client = self._build_client(read_timeout=5.0)
        should_close = self._external_client is None
        try:
            ver_res = await client.get("/api/version")
            ver_res.raise_for_status()
            version = str(ver_res.json().get("version", "unknown"))

            ps_res = await client.get("/api/ps")
            running_count = 0
            if ps_res.status_code == 200:
                running_count = len(ps_res.json().get("models", []))

            return OllamaHealthResponse(
                available=True,
                version=version,
                allowlist_enforced=self.settings.OLLAMA_ENFORCE_ALLOWLIST,
                allowed_models=self.settings.allowed_ollama_models,
                running_count=running_count,
            )
        except httpx.TimeoutException:
            return OllamaHealthResponse(
                available=False,
                allowlist_enforced=self.settings.OLLAMA_ENFORCE_ALLOWLIST,
                allowed_models=self.settings.allowed_ollama_models,
                error="Timed out connecting to Ollama runtime server",
            )
        except httpx.HTTPError as exc:
            return OllamaHealthResponse(
                available=False,
                allowlist_enforced=self.settings.OLLAMA_ENFORCE_ALLOWLIST,
                allowed_models=self.settings.allowed_ollama_models,
                error=f"Ollama server unreachable: {exc.__class__.__name__}",
            )
        finally:
            if should_close:
                await client.aclose()

    async def list_installed_models(self) -> OllamaModelListResponse:
        client = self._build_client(read_timeout=10.0)
        should_close = self._external_client is None
        try:
            tags_res = await client.get("/api/tags")
            self._raise_on_ollama_error(tags_res)
            raw_models: list[dict[str, Any]] = tags_res.json().get("models", [])

            running_map: dict[str, dict[str, Any]] = {}
            ps_res = await client.get("/api/ps")
            if ps_res.status_code == 200:
                for rm in ps_res.json().get("models", []):
                    if rm.get("name"):
                        running_map[str(rm["name"])] = rm

            configs_res = await self.db.execute(select(OllamaModelConfig))
            config_map = {
                cfg.model_name: OllamaModelConfigOut.model_validate(cfg)
                for cfg in configs_res.scalars().all()
            }

            installed: list[OllamaInstalledModel] = []
            for item in raw_models:
                name = str(item.get("name", ""))
                details = item.get("details") or {}
                running = running_map.get(name)
                installed.append(
                    OllamaInstalledModel(
                        name=name,
                        digest=str(item.get("digest", "")),
                        size_bytes=int(item.get("size", 0)),
                        modified_at=item.get("modified_at"),
                        family=details.get("family"),
                        parameter_size=details.get("parameter_size"),
                        quantization_level=details.get("quantization_level"),
                        status="loaded" if running else "idle",
                        size_vram_bytes=int(running.get("size_vram", 0)) if running else 0,
                        expires_at=running.get("expires_at") if running else None,
                        config=config_map.get(name),
                    )
                )

            return OllamaModelListResponse(
                models=installed,
                running_count=len(running_map),
            )
        except AppError:
            raise
        except httpx.TimeoutException as exc:
            raise AppError("Ollama server timed out", status_code=504, code="ollama_timeout") from exc
        except httpx.HTTPError as exc:
            raise AppError(
                "Ollama server is unavailable",
                status_code=503,
                code="ollama_unavailable",
            ) from exc
        finally:
            if should_close:
                await client.aclose()

    async def show_model_info(self, model_name: str) -> OllamaModelShowResponse:
        clean = self.validate_model_name(model_name)
        client = self._build_client(read_timeout=10.0)
        should_close = self._external_client is None
        try:
            res = await client.post("/api/show", json={"model": clean})
            self._raise_on_ollama_error(res)
            data = res.json()
            return OllamaModelShowResponse(
                model=clean,
                modelfile=str(data.get("modelfile", "")),
                parameters=str(data.get("parameters", "")),
                template=str(data.get("template", "")),
                license=str(data.get("license", "")),
                details=data.get("details") or {},
            )
        except AppError:
            raise
        except httpx.TimeoutException as exc:
            raise AppError("Ollama server timed out", status_code=504, code="ollama_timeout") from exc
        except httpx.HTTPError as exc:
            raise AppError(
                "Ollama server is unavailable",
                status_code=503,
                code="ollama_unavailable",
            ) from exc
        finally:
            if should_close:
                await client.aclose()

    async def upsert_model_config(
        self, payload: OllamaModelConfigUpsert, actor: User
    ) -> OllamaModelConfigOut:
        clean = self.validate_model_name(payload.model_name)
        existing_res = await self.db.execute(
            select(OllamaModelConfig).where(OllamaModelConfig.model_name == clean)
        )
        cfg = existing_res.scalar_one_or_none()
        if cfg is None:
            cfg = OllamaModelConfig(
                model_name=clean,
                system_prompt=payload.system_prompt,
                temperature=payload.temperature,
                top_p=payload.top_p,
                num_ctx=payload.num_ctx,
                num_predict=payload.num_predict,
                keep_alive=payload.keep_alive,
                updated_by=actor.id,
            )
            self.db.add(cfg)
        else:
            cfg.system_prompt = payload.system_prompt
            cfg.temperature = payload.temperature
            cfg.top_p = payload.top_p
            cfg.num_ctx = payload.num_ctx
            cfg.num_predict = payload.num_predict
            cfg.keep_alive = payload.keep_alive
            cfg.updated_by = actor.id

        await self.db.flush()
        await self.db.refresh(cfg)
        await self.audit.record(
            actor_user_id=actor.id,
            action="ollama.config_updated",
            target_type="ollama_model",
            target_id=clean,
            details={"temperature": cfg.temperature, "num_ctx": cfg.num_ctx},
        )
        return OllamaModelConfigOut.model_validate(cfg)

    async def get_model_config(self, model_name: str) -> OllamaModelConfigOut | None:
        clean = self.validate_model_name(model_name)
        res = await self.db.execute(
            select(OllamaModelConfig).where(OllamaModelConfig.model_name == clean)
        )
        cfg = res.scalar_one_or_none()
        return OllamaModelConfigOut.model_validate(cfg) if cfg else None

    async def delete_model(self, model_name: str, actor: User) -> None:
        clean = self.validate_model_name(model_name)
        client = self._build_client(read_timeout=30.0)
        should_close = self._external_client is None
        try:
            res = await client.request("DELETE", "/api/delete", json={"model": clean})
            self._raise_on_ollama_error(res)

            cfg_res = await self.db.execute(
                select(OllamaModelConfig).where(OllamaModelConfig.model_name == clean)
            )
            cfg = cfg_res.scalar_one_or_none()
            if cfg:
                await self.db.delete(cfg)

            await self.audit.record(
                actor_user_id=actor.id,
                action="ollama.model_deleted",
                target_type="ollama_model",
                target_id=clean,
            )
            await self.db.flush()
        except AppError:
            raise
        except httpx.TimeoutException as exc:
            raise AppError("Ollama delete timed out", status_code=504, code="ollama_timeout") from exc
        except httpx.HTTPError as exc:
            raise AppError(
                "Ollama server is unavailable",
                status_code=503,
                code="ollama_unavailable",
            ) from exc
        finally:
            if should_close:
                await client.aclose()

    async def pull_model_sse(
        self, model_name: str, actor: User
    ) -> AsyncIterator[str]:
        clean = self.assert_pull_allowed(model_name)
        await self.audit.record(
            actor_user_id=actor.id,
            action="ollama.model_pull_started",
            target_type="ollama_model",
            target_id=clean,
        )
        await self.db.commit()

        client = self._build_client(read_timeout=600.0)
        should_close = self._external_client is None
        try:
            async with client.stream(
                "POST",
                "/api/pull",
                json={"model": clean, "stream": True},
            ) as res:
                if res.status_code >= 400:
                    err_bytes = await res.aread()
                    err_msg = self._extract_error_message(err_bytes, res.status_code)
                    yield f"data: {json.dumps({'error': err_msg})}\n\n"
                    return

                async for line in res.aiter_lines():
                    if not line.strip():
                        continue
                    try:
                        chunk = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if chunk.get("error"):
                        yield f"data: {json.dumps({'error': str(chunk['error'])})}\n\n"
                        return
                    total = int(chunk.get("total") or 0)
                    completed = int(chunk.get("completed") or 0)
                    percent = round((completed / total) * 100, 1) if total > 0 else None
                    event = {
                        "status": str(chunk.get("status", "")),
                        "digest": chunk.get("digest"),
                        "total": total,
                        "completed": completed,
                        "percent": percent,
                    }
                    yield f"data: {json.dumps(event)}\n\n"

            yield f"data: {json.dumps({'done': True, 'model': clean})}\n\n"
        except httpx.TimeoutException:
            yield f"data: {json.dumps({'error': 'Ollama pull stream timed out'})}\n\n"
        except httpx.HTTPError as exc:
            yield f"data: {json.dumps({'error': f'Ollama server unreachable: {exc.__class__.__name__}'})}\n\n"
        finally:
            if should_close:
                await client.aclose()

    async def prepare_chat_context(
        self, payload: OllamaChatRequest
    ) -> tuple[str, list[dict[str, str]], dict[str, Any], str]:
        clean = self.validate_model_name(payload.model)

        # Verify model is actually installed on the Ollama server before starting SSE stream
        installed = await self.list_installed_models()
        installed_names = {m.name for m in installed.models}
        if clean not in installed_names:
            raise NotFoundError(f"Model '{clean}' is not installed on the Ollama server")

        saved_cfg = await self.get_model_config(clean)
        messages = [m.model_dump() for m in payload.messages]
        if saved_cfg and saved_cfg.system_prompt and not any(
            m["role"] == "system" for m in messages
        ):
            messages.insert(0, {"role": "system", "content": saved_cfg.system_prompt})

        options = {
            "temperature": payload.temperature
            if payload.temperature is not None
            else (saved_cfg.temperature if saved_cfg else 0.2),
            "top_p": payload.top_p
            if payload.top_p is not None
            else (saved_cfg.top_p if saved_cfg else 0.9),
            "num_ctx": payload.num_ctx
            if payload.num_ctx is not None
            else (saved_cfg.num_ctx if saved_cfg else 8192),
            "num_predict": payload.num_predict
            if payload.num_predict is not None
            else (saved_cfg.num_predict if saved_cfg else 2048),
        }
        keep_alive = payload.keep_alive or (saved_cfg.keep_alive if saved_cfg else "5m")
        return clean, messages, options, keep_alive

    async def stream_chat_sse(
        self,
        payload: OllamaChatRequest,
        user: User,
        api_key_id: uuid.UUID | None,
        prepared: tuple[str, list[dict[str, str]], dict[str, Any], str] | None = None,
    ) -> AsyncIterator[str]:
        if prepared is None:
            clean, messages, options, keep_alive = await self.prepare_chat_context(payload)
        else:
            clean, messages, options, keep_alive = prepared

        client = self._build_client(read_timeout=180.0)
        should_close = self._external_client is None
        started = time.perf_counter()
        prompt_tokens = 0
        completion_tokens = 0

        try:
            async with client.stream(
                "POST",
                "/api/chat",
                json={
                    "model": clean,
                    "messages": messages,
                    "options": options,
                    "keep_alive": keep_alive,
                    "stream": True,
                },
            ) as res:
                if res.status_code >= 400:
                    err_bytes = await res.aread()
                    err_msg = self._extract_error_message(err_bytes, res.status_code)
                    yield f"data: {json.dumps({'error': err_msg})}\n\n"
                    return

                async for line in res.aiter_lines():
                    if not line.strip():
                        continue
                    try:
                        chunk = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if chunk.get("error"):
                        yield f"data: {json.dumps({'error': str(chunk['error'])})}\n\n"
                        return

                    delta = (chunk.get("message") or {}).get("content", "")
                    if delta:
                        yield f"data: {json.dumps({'delta': delta})}\n\n"

                    if chunk.get("done"):
                        prompt_tokens = int(chunk.get("prompt_eval_count") or 0)
                        completion_tokens = int(chunk.get("eval_count") or 0)
                        eval_ns = int(chunk.get("eval_duration") or 0)
                        tok_per_sec = (
                            round(completion_tokens / (eval_ns / 1_000_000_000), 1)
                            if eval_ns > 0 and completion_tokens > 0
                            else None
                        )
                        latency_ms = int((time.perf_counter() - started) * 1000)

                        self.db.add(
                            UsageEvent(
                                user_id=user.id,
                                api_key_id=api_key_id,
                                endpoint="/api/v1/runtime/ollama/chat",
                                prompt_tokens=prompt_tokens,
                                completion_tokens=completion_tokens,
                                latency_ms=latency_ms,
                                status_code=200,
                            )
                        )
                        await self.db.commit()

                        yield f"data: {json.dumps({'done': True, 'prompt_tokens': prompt_tokens, 'completion_tokens': completion_tokens, 'tokens_per_sec': tok_per_sec, 'latency_ms': latency_ms})}\n\n"
        except httpx.TimeoutException:
            yield f"data: {json.dumps({'error': 'Ollama inference stream timed out'})}\n\n"
        except httpx.HTTPError as exc:
            yield f"data: {json.dumps({'error': f'Ollama server unreachable: {exc.__class__.__name__}'})}\n\n"
        finally:
            if should_close:
                await client.aclose()

    def _raise_on_ollama_error(self, res: httpx.Response) -> None:
        if res.status_code == 404:
            msg = self._extract_error_message(res.content, 404)
            raise NotFoundError(msg)
        if res.status_code >= 400:
            msg = self._extract_error_message(res.content, res.status_code)
            raise AppError(msg, status_code=502, code="ollama_upstream_error")

    @staticmethod
    def _extract_error_message(raw_body: bytes, status_code: int) -> str:
        try:
            data = json.loads(raw_body.decode("utf-8"))
            if isinstance(data, dict) and data.get("error"):
                return str(data["error"])
        except Exception:
            pass
        return f"Ollama upstream error (HTTP {status_code})"
