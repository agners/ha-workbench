"""Tests for the Home Assistant relay, against a fake instance."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from ha_workbench.hass import HomeAssistant
from ha_workbench.settings import Settings

from .conftest import ClientFactory

TOKEN = "long-lived-token"


@pytest.fixture
def calls() -> list[tuple[str, dict]]:
    """Collect the service calls received by the fake instance."""
    return []


@pytest.fixture
async def fake_hass(
    aiohttp_server: Callable, calls: list[tuple[str, dict]]
) -> TestServer:
    """Run a minimal imitation of the Home Assistant API."""

    @web.middleware
    async def auth(request: web.Request, handler: Callable) -> web.StreamResponse:
        if request.path != "/api/websocket" and (
            request.headers.get("Authorization") != f"Bearer {TOKEN}"
        ):
            return web.json_response({"message": "Unauthorized"}, status=401)
        return await handler(request)

    async def config(_: web.Request) -> web.Response:
        return web.json_response({"version": "2026.12.0", "location_name": "Home"})

    async def states(_: web.Request) -> web.Response:
        return web.json_response(
            [
                {"entity_id": "sun.sun", "state": "above_horizon", "attributes": {}},
                {
                    "entity_id": "light.kitchen",
                    "state": "on",
                    "attributes": {"friendly_name": "Kitchen (main)"},
                },
            ]
        )

    async def services(_: web.Request) -> web.Response:
        return web.json_response(
            [
                {
                    "domain": "light",
                    "services": {
                        "turn_on": {
                            "name": "Turn on",
                            "description": "Turns on a light.",
                            "fields": {"brightness": {"description": "Brightness"}},
                            "target": {},
                        }
                    },
                }
            ]
        )

    async def events(_: web.Request) -> web.Response:
        return web.json_response([{"event": "state_changed", "listener_count": 3}])

    async def service(request: web.Request) -> web.Response:
        name = f"{request.match_info['domain']}.{request.match_info['service']}"
        calls.append((name, await request.json()))
        return web.json_response([])

    async def check_config(_: web.Request) -> web.Response:
        return web.json_response(
            {"result": "invalid", "errors": "Bad key", "warnings": None}
        )

    async def template(request: web.Request) -> web.Response:
        text = (await request.json())["template"]
        if "boom" in text:
            return web.json_response({"message": "UndefinedError: boom"}, status=400)
        return web.Response(text=text.upper())

    async def websocket(request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        await ws.send_json({"type": "auth_required", "ha_version": "2026.12.0"})
        message = await ws.receive_json()
        if message.get("access_token") != TOKEN:
            await ws.send_json({"type": "auth_invalid"})
            await ws.close()
            return ws
        await ws.send_json({"type": "auth_ok", "ha_version": "2026.12.0"})
        subscription = await ws.receive_json()
        await ws.send_json(
            {"id": subscription["id"], "type": "result", "success": True}
        )
        await ws.send_json(
            {
                "id": subscription["id"],
                "type": "event",
                "event": {
                    "event_type": subscription.get("event_type", "state_changed"),
                    "data": {"entity_id": "light.kitchen"},
                },
            }
        )
        async for _ in ws:
            pass
        return ws

    app = web.Application(middlewares=[auth])
    app.router.add_get("/api/config", config)
    app.router.add_get("/api/states", states)
    app.router.add_get("/api/services", services)
    app.router.add_get("/api/events", events)
    app.router.add_post("/api/services/{domain}/{service}", service)
    app.router.add_post("/api/config/core/check_config", check_config)
    app.router.add_post("/api/template", template)
    app.router.add_get("/api/websocket", websocket)
    return await aiohttp_server(app)


@pytest.fixture
async def client(make_client: ClientFactory, fake_hass: TestServer) -> TestClient:
    """Return a client connected to the fake instance."""
    return await make_client(
        hass_api=str(fake_hass.make_url("/api/")), hass_token=TOKEN
    )


async def test_bootstrap(client: TestClient) -> None:
    data = await (await client.get("/api/hass/bootstrap")).json()
    assert data["version"] == "2026.12.0"
    assert [entity["entity_id"] for entity in data["entities"]] == [
        "light.kitchen",
        "sun.sun",
    ]
    assert data["entities"][0]["name"] == "Kitchen (main)"
    assert data["entities"][1]["name"] == "sun.sun"
    assert data["services"][0]["service"] == "light.turn_on"
    assert data["services"][0]["target"] is True
    assert data["events"] == ["state_changed"]


async def test_call_service(client: TestClient, calls: list[tuple[str, dict]]) -> None:
    response = await client.post(
        "/api/hass/service", json={"domain": "automation", "service": "reload"}
    )
    assert response.status == 200
    assert calls == [("automation.reload", {})]


async def test_check_config(client: TestClient) -> None:
    data = await (await client.post("/api/hass/check_config")).json()
    assert data == {"valid": False, "errors": "Bad key", "warnings": None}


@pytest.mark.parametrize(
    ("template", "expected"),
    [
        pytest.param("{{ ok }}", {"ok": True, "result": "{{ OK }}"}, id="renders"),
        pytest.param(
            "{{ boom }}",
            {"ok": False, "error": "Home Assistant: UndefinedError: boom"},
            id="template-error",
        ),
    ],
)
async def test_template(client: TestClient, template: str, expected: dict) -> None:
    response = await client.post("/api/hass/template", json={"template": template})
    assert await response.json() == expected


async def test_event_relay(client: TestClient) -> None:
    async with client.ws_connect("/api/hass/events?event_type=call_service") as ws:
        assert await ws.receive_json() == {"type": "connected", "version": "2026.12.0"}
        message = await ws.receive_json()
        assert message["type"] == "event"
        assert message["event"]["event_type"] == "call_service"


async def test_wrong_token(make_client: ClientFactory, fake_hass: TestServer) -> None:
    client = await make_client(
        hass_api=str(fake_hass.make_url("/api/")), hass_token="bad"
    )
    response = await client.get("/api/hass/bootstrap")
    assert response.status == 502
    assert "access token" in (await response.json())["error"]
    async with client.ws_connect("/api/hass/events") as ws:
        assert (await ws.receive_json())["type"] == "error"


async def test_unreachable(make_client: ClientFactory, unused_tcp_port: int) -> None:
    client = await make_client(hass_api=f"http://127.0.0.1:{unused_tcp_port}/api/")
    response = await client.get("/api/hass/bootstrap")
    assert response.status == 502
    assert "Unable to reach" in (await response.json())["error"]


async def test_standalone(make_client: ClientFactory) -> None:
    client = await make_client(hass_api=None)
    assert (await client.get("/api/hass/bootstrap")).status == 503
    assert (await (await client.get("/api/config")).json())["hass"] is False


async def test_api_over_unix_socket(tmp_path: Path) -> None:
    async def config(_: web.Request) -> web.Response:
        return web.json_response({"version": "socket"})

    app = web.Application()
    app.router.add_get("/core/api/config", config)
    runner = web.AppRunner(app)
    await runner.setup()
    path = str(tmp_path / "api.sock")
    await web.UnixSite(runner, path).start()
    try:
        hass = HomeAssistant(
            Settings(hass_api="http://supervisor/core/api/", hass_api_socket=path)
        )
        assert await hass.request("GET", "config") == {"version": "socket"}
        await hass.close()
    finally:
        await runner.cleanup()
