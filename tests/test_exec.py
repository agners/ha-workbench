"""Tests for command execution."""

from __future__ import annotations

from pathlib import Path

import aiohttp
import pytest
from aiohttp.test_utils import TestClient

from .conftest import ClientFactory


async def _run(client: TestClient, payload: dict) -> list[dict]:
    messages = []
    async with client.ws_connect("/api/exec") as ws:
        await ws.send_json({"type": "run", **payload})
        async for message in ws:
            data = message.json()
            messages.append(data)
            if data["type"] == "exit":
                break
    return messages


def _output(messages: list[dict], kind: str) -> str:
    return "".join(item["data"] for item in messages if item["type"] == kind)


async def test_run_command(client: TestClient, config_dir: Path) -> None:
    messages = await _run(
        client, {"command": "pwd; echo oops >&2; ls | head -1; exit 3"}
    )
    assert messages[0]["type"] == "start"
    assert _output(messages, "stdout") == f"{config_dir}\nconfiguration.yaml\n"
    assert _output(messages, "stderr") == "oops\n"
    assert messages[-1] == {"type": "exit", "code": 3, "timed_out": False}


async def test_working_directory(client: TestClient, config_dir: Path) -> None:
    messages = await _run(client, {"command": "pwd", "cwd": "packages"})
    assert _output(messages, "stdout") == f"{config_dir / 'packages'}\n"


async def test_timeout_kills_process_group(client: TestClient) -> None:
    messages = await _run(client, {"command": "sleep 30 & sleep 30", "timeout": 0.3})
    assert messages[-1]["timed_out"] is True
    assert messages[-1]["code"] != 0


async def test_kill(client: TestClient) -> None:
    async with client.ws_connect("/api/exec") as ws:
        await ws.send_json({"type": "run", "command": "echo ready; sleep 30"})
        assert (await ws.receive_json())["type"] == "start"
        assert (await ws.receive_json()) == {"type": "stdout", "data": "ready\n"}
        await ws.send_json({"type": "kill"})
        assert (await ws.receive_json())["code"] == -9


async def test_exec_disabled(make_client: ClientFactory) -> None:
    client = await make_client(exec_enabled=False)
    assert (await (await client.get("/api/config")).json())["exec"] is False
    with pytest.raises(aiohttp.WSServerHandshakeError):
        await client.ws_connect("/api/exec")
