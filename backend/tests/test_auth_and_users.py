import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_register_login_refresh_and_profile(client: AsyncClient):
    # Register user
    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "aria@openforge.test",
            "username": "aria_dev",
            "display_name": "Aria Chen",
            "password": "StrongPassword!123",
        },
    )
    assert reg_res.status_code == 201
    reg_data = reg_res.json()
    assert reg_data["user"]["username"] == "aria_dev"
    assert reg_data["user"]["role"] == "user"
    access_token = reg_data["tokens"]["access_token"]
    refresh_token = reg_data["tokens"]["refresh_token"]

    # Fetch profile
    me_res = await client.get(
        "/api/v1/users/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "aria@openforge.test"

    # Update profile
    patch_res = await client.patch(
        "/api/v1/users/me",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"bio": "AI Infrastructure Engineer", "default_runtime": "vllm"},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["bio"] == "AI Infrastructure Engineer"
    assert patch_res.json()["default_runtime"] == "vllm"

    # Login with wrong password fails
    bad_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "aria@openforge.test", "password": "wrong"},
    )
    assert bad_login.status_code == 401

    # Refresh token rotation works and old token cannot be replayed
    ref_res = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_token},
    )
    assert ref_res.status_code == 200
    new_refresh = ref_res.json()["refresh_token"]
    assert new_refresh != refresh_token

    replay_res = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_token},
    )
    assert replay_res.status_code == 401
