"""Tests for access control."""

from __future__ import annotations

import base64
import hashlib

import aiohttp
import pytest
from aiohttp.test_utils import TestClient

from ha_workbench.security import (
    hash_password,
    password_problems,
    totp_now,
    verify_password,
)

from .conftest import ClientFactory


def _basic(username: str, password: str) -> dict[str, str]:
    token = base64.b64encode(f"{username}:{password}".encode()).decode()
    return {"Authorization": f"Basic {token}"}


@pytest.mark.parametrize(
    "stored",
    [
        pytest.param("s3cret-pass", id="plain"),
        pytest.param(
            "{sha256}" + hashlib.sha256(b"s3cret-pass").hexdigest(), id="sha256"
        ),
        pytest.param(hash_password("s3cret-pass"), id="scrypt"),
    ],
)
def test_verify_password(stored: str) -> None:
    assert verify_password("s3cret-pass", stored)
    assert not verify_password("wrong", stored)


def test_verify_password_malformed_hash() -> None:
    assert not verify_password("x", "{scrypt}nonsense")


def test_totp_matches_rfc6238_vector() -> None:
    # RFC 6238 appendix B, SHA-1, secret "12345678901234567890"
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    assert totp_now(secret, at=59) == "287082"
    assert totp_now(secret, at=1111111109) == "081804"


def test_password_problems() -> None:
    assert password_problems("admin", "admin")
    assert not password_problems("correct horse 42", "admin")
    assert not password_problems("{sha256}abc", "admin")


async def test_login_required(make_client: ClientFactory) -> None:
    client = await make_client(username="admin", password="s3cret-pass")
    status = await (await client.get("/api/auth/status")).json()
    assert status == {"auth_required": True, "authenticated": False}
    assert (await client.get("/api/config")).status == 401
    assert (await client.get("/api/files/list")).status == 401

    response = await client.post(
        "/api/auth/login", json={"username": "admin", "password": "s3cret-pass"}
    )
    assert response.status == 200
    assert (await client.get("/api/config")).status == 200

    assert (await client.post("/api/auth/logout")).status == 200
    assert (await client.get("/api/config")).status == 401


async def test_basic_auth(make_client: ClientFactory) -> None:
    client = await make_client(username="admin", password="s3cret-pass")
    good = _basic("admin", "s3cret-pass")
    bad = _basic("admin", "nope")
    assert (await client.get("/api/config", headers=good)).status == 200
    assert (await client.get("/api/config", headers=bad)).status == 401


async def test_banlimit(make_client: ClientFactory) -> None:
    client = await make_client(username="admin", password="s3cret-pass", banlimit=2)
    bad = _basic("admin", "nope")
    assert (await client.get("/api/config", headers=bad)).status == 401
    assert (await client.get("/api/config", headers=bad)).status == 401
    good = _basic("admin", "s3cret-pass")
    assert (await client.get("/api/config", headers=good)).status == 403


async def test_allowed_networks_and_sesame(make_client: ClientFactory) -> None:
    client = await make_client(allowed_networks=["10.0.0.0/8"], sesame="open-up")
    assert (await client.get("/api/config")).status == 403
    assert (await client.get("/")).status == 403

    response = await client.get("/open-up", allow_redirects=False)
    assert response.status == 302
    assert (await client.get("/api/config")).status == 200


async def test_totp_sesame_unbans(make_client: ClientFactory) -> None:
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    client = await make_client(banned_ips=["127.0.0.1"], sesame_totp_secret=secret)
    assert (await client.get("/api/config")).status == 403
    assert (await client.get("/000000x", allow_redirects=False)).status == 403
    response = await client.get(f"/{totp_now(secret)}", allow_redirects=False)
    assert response.status == 302
    assert (await client.get("/api/config")).status == 200


async def test_trusted_proxy_forwarded_for(make_client: ClientFactory) -> None:
    client = await make_client(
        trusted_proxies=["127.0.0.1"], allowed_networks=["192.168.1.0/24"]
    )
    headers = {"X-Forwarded-For": "203.0.113.9, 192.168.1.20"}
    data = await (await client.get("/api/config", headers=headers)).json()
    assert data["client_ip"] == "192.168.1.20"
    headers = {"X-Forwarded-For": "192.168.1.20, 203.0.113.9"}
    assert (await client.get("/api/config", headers=headers)).status == 403


async def test_forwarded_for_ignored_without_trusted_proxy(client: TestClient) -> None:
    headers = {"X-Forwarded-For": "192.168.1.20"}
    data = await (await client.get("/api/config", headers=headers)).json()
    assert data["client_ip"] == "127.0.0.1"


async def test_verify_hostname(make_client: ClientFactory) -> None:
    client = await make_client(verify_hostname="config.example.org")
    assert (await client.get("/api/config")).status == 403
    headers = {"Host": "config.example.org:3218"}
    assert (await client.get("/api/config", headers=headers)).status == 200


@pytest.mark.parametrize(
    ("headers", "status"),
    [
        pytest.param({}, 200, id="no-origin"),
        pytest.param({"Origin": "http://evil.example"}, 403, id="foreign-origin"),
        pytest.param({"Origin": "null"}, 403, id="null-origin"),
        pytest.param({"Sec-Fetch-Site": "cross-site"}, 403, id="fetch-metadata"),
        pytest.param(
            {
                "Origin": "https://ha.example:8123",
                "X-Forwarded-Host": "ha.example:8123",
            },
            200,
            id="ingress",
        ),
    ],
)
async def test_cross_origin_writes_rejected(
    client: TestClient, headers: dict[str, str], status: int
) -> None:
    response = await client.post(
        "/api/files/create", json={"path": "csrf.txt"}, headers=headers
    )
    assert response.status == status


async def test_same_origin_write_allowed(client: TestClient) -> None:
    origin = f"http://{client.host}:{client.port}"
    response = await client.post(
        "/api/files/create", json={"path": "ok.txt"}, headers={"Origin": origin}
    )
    assert response.status == 200


async def test_cross_origin_websocket_rejected(client: TestClient) -> None:
    with pytest.raises(aiohttp.WSServerHandshakeError):
        await client.ws_connect("/api/exec", headers={"Origin": "http://evil.example"})


async def test_runtime_access_lists(client: TestClient) -> None:
    response = await client.post("/api/banned_ips", data={"ip": "203.0.113.5"})
    assert (await response.json())["banned_ips"] == ["203.0.113.5"]
    response = await client.post(
        "/api/banned_ips", json={"ip": "203.0.113.5", "method": "unban"}
    )
    assert (await response.json())["banned_ips"] == []
    assert (
        await client.post("/api/banned_ips", json={"ip": "127.0.0.1"})
    ).status == 400

    response = await client.post(
        "/api/allowed_networks", json={"network": "127.0.0.0/8"}
    )
    assert response.status == 200
    data = await (await client.get("/api/netstat")).json()
    assert data["allowed_networks"] == ["127.0.0.0/8"]
    assert data["client_ip"] == "127.0.0.1"
    response = await client.post("/api/allowed_networks", json={"network": "bogus"})
    assert response.status == 400


async def test_health_needs_no_login(make_client: ClientFactory) -> None:
    client = await make_client(username="admin", password="secret")
    response = await client.get("/api/health")
    assert response.status == 200
    assert await response.text() == "ok"
