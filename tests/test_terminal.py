"""Tests for the interactive terminal."""

from __future__ import annotations

import asyncio
from pathlib import Path

import aiohttp
import pytest
from aiohttp.test_utils import TestClient

from .conftest import ClientFactory


async def _read_until(ws: aiohttp.ClientWebSocketResponse, marker: bytes) -> bytes:
    """Collect terminal output until it contains a marker."""
    output = b""
    async with asyncio.timeout(10):
        while marker not in output:
            message = await ws.receive()
            assert message.type == aiohttp.WSMsgType.BINARY, message
            output += message.data
    return output


async def test_shell_session(make_client: ClientFactory, config_dir: Path) -> None:
    client = await make_client(shell="/bin/sh")
    async with client.ws_connect("/api/terminal?cols=100&rows=30") as ws:
        # A real terminal: the shell sees a tty of the requested size
        await ws.send_bytes(b"test -t 0 && stty size && pwd && echo ma''rker\n")
        output = await _read_until(ws, b"marker")
        assert b"30 100" in output
        assert str(config_dir).encode() in output

        await ws.send_json({"type": "resize", "cols": 50, "rows": 10})
        await ws.send_bytes(b"stty size && echo res''ized\n")
        assert b"10 50" in await _read_until(ws, b"resized")

        await ws.send_bytes(b"exit 7\n")
        async with asyncio.timeout(10):
            while (message := await ws.receive()).type == aiohttp.WSMsgType.BINARY:
                pass
        assert message.json() == {"type": "exit", "code": 7}


async def test_working_directory(make_client: ClientFactory, config_dir: Path) -> None:
    client = await make_client(shell="/bin/sh")
    async with client.ws_connect("/api/terminal", params={"path": "packages"}) as ws:
        await ws.send_bytes(b"pwd && echo ma''rker\n")
        output = await _read_until(ws, b"marker")
        assert str(config_dir / "packages").encode() in output


async def test_interrupt_and_hangup(make_client: ClientFactory, tmp_path: Path) -> None:
    client = await make_client(shell="/bin/sh")
    pid_file = tmp_path / "pid"
    async with client.ws_connect("/api/terminal") as ws:
        # Ctrl+C reaches the foreground process through the terminal
        await ws.send_bytes(b"sleep 30\n")
        await asyncio.sleep(0.3)
        await ws.send_bytes(b"\x03")
        await ws.send_bytes(b"echo interr''upted\n")
        await _read_until(ws, b"interrupted")

        await ws.send_bytes(
            f"echo $$ > {pid_file}; echo sta''rted; sleep 300\n".encode()
        )
        await _read_until(ws, b"started")
    # Closing the browser tab hangs up the shell
    shell = Path(f"/proc/{pid_file.read_text().strip()}")
    async with asyncio.timeout(5):
        while shell.exists():
            await asyncio.sleep(0.05)


async def test_terminal_disabled(make_client: ClientFactory) -> None:
    client = await make_client(exec_enabled=False)
    with pytest.raises(aiohttp.WSServerHandshakeError) as error:
        await client.ws_connect("/api/terminal")
    assert error.value.status == 403


async def test_cross_origin_terminal_rejected(client: TestClient) -> None:
    with pytest.raises(aiohttp.WSServerHandshakeError) as error:
        await client.ws_connect("/api/terminal", headers={"Origin": "http://evil.test"})
    assert error.value.status == 403
