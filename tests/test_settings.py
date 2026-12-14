"""Tests for settings loading."""

from __future__ import annotations

import json
import socket
from pathlib import Path

import pytest

from ha_workbench.cli import build_parser
from ha_workbench.settings import SUPERVISOR_API, SettingsError, load_settings


def _load(argv: list[str], environ: dict[str, str] | None = None):
    return load_settings(build_parser().parse_args(argv), environ or {})


def test_defaults(tmp_path: Path) -> None:
    settings = _load(["--basepath", str(tmp_path)])
    assert settings.port == 3218
    assert settings.basepath == tmp_path
    assert settings.enforce_basepath is True
    assert settings.hass_api == "http://127.0.0.1:8123/api/"
    assert settings.ws_api == "ws://127.0.0.1:8123/api/websocket"
    assert settings.auth_enabled is False


def test_legacy_settings_file(tmp_path: Path) -> None:
    file = tmp_path / "settings.conf"
    file.write_text(
        json.dumps(
            {
                "LISTENIP": "127.0.0.1",
                "LISTENPORT": 8000,
                "BASEPATH": str(tmp_path),
                "ENFORCE_BASEPATH": False,
                "HASS_API": "https://ha.example/api",
                "HASS_API_PASSWORD": "token",
                "CREDENTIALS": "user:pa:ss",
                "PASSWORD": None,
                "ALLOWED_NETWORKS": ["192.168.0.0/24", "not-a-network"],
                "BANNED_IPS": ["1.1.1.1", "bogus"],
                "IGNORE_PATTERN": [".*", "*.log"],
                "DIRSFIRST": False,
                "HIDEHIDDEN": True,
                "BANLIMIT": 3,
            }
        )
    )
    settings = _load([str(file)])
    assert settings.listen_ip == "127.0.0.1"
    assert settings.port == 8000
    assert settings.enforce_basepath is False
    assert settings.hass_api == "https://ha.example/api/"
    assert settings.ws_api == "wss://ha.example/api/websocket"
    assert settings.hass_token == "token"
    assert (settings.username, settings.password) == ("user", "pa:ss")
    assert settings.allowed_networks == ["192.168.0.0/24"]
    assert settings.banned_ips == ["1.1.1.1"]
    assert settings.ignore_pattern == [".*", "*.log"]
    assert settings.dirs_first is False
    assert settings.hide_hidden is True
    assert settings.banlimit == 3


def test_environment_overrides_file_and_cli_overrides_environment(
    tmp_path: Path,
) -> None:
    file = tmp_path / "settings.conf"
    file.write_text(json.dumps({"PORT": 1000, "GIT": True, "USERNAME": "file"}))
    environ = {
        "HC_PORT": "2000",
        "HC_USERNAME": "env",
        "HC_PASSWORD": "12345678",
        "HC_ALLOWED_NETWORKS": "10.0.0.0/8, 192.168.1.5",
        "HC_ENFORCE_BASEPATH": "false",
        "HC_HASS_API": "none",
        "UNRELATED": "x",
    }
    settings = _load([str(file), "--username", "cli"], environ)
    assert settings.port == 2000
    assert settings.username == "cli"
    assert settings.password == "12345678"
    assert settings.allowed_networks == ["10.0.0.0/8", "192.168.1.5"]
    assert settings.enforce_basepath is False
    assert settings.hass_enabled is False


def test_custom_env_prefix(tmp_path: Path) -> None:
    file = tmp_path / "settings.conf"
    file.write_text(json.dumps({"ENV_PREFIX": "CFG_"}))
    settings = _load([str(file)], {"CFG_PORT": "4000", "HC_PORT": "5000"})
    assert settings.port == 4000


def test_standalone_flag() -> None:
    assert _load(["--standalone"]).hass_enabled is False


def test_supervisor_token_autoconfigures_api() -> None:
    settings = _load([], {"SUPERVISOR_TOKEN": "abc"})
    assert settings.hass_api == SUPERVISOR_API
    assert settings.hass_token == "abc"
    assert settings.ws_api == "ws://supervisor/core/websocket"


def test_supervisor_token_does_not_override_explicit_api() -> None:
    environ = {"SUPERVISOR_TOKEN": "abc", "HC_HASS_API": "http://ha:8123/api/"}
    settings = _load([], environ)
    assert settings.hass_api == "http://ha:8123/api/"
    assert settings.hass_token is None


def test_sha256_password_is_lowercased() -> None:
    settings = _load([], {"HC_USERNAME": "a", "HC_PASSWORD": "{SHA256}ABCDEF"})
    assert settings.password == "{sha256}abcdef"


@pytest.mark.parametrize(
    "content",
    [
        pytest.param('{"PORT": 1 "USERNAME": "a"}', id="invalid-json"),
        pytest.param("[]", id="not-an-object"),
        pytest.param(None, id="missing"),
    ],
)
def test_broken_settings_file_is_fatal(tmp_path: Path, content: str | None) -> None:
    file = tmp_path / "settings.conf"
    if content is not None:
        file.write_text(content)
    with pytest.raises(SettingsError):
        _load([str(file)])


def test_supervisor_socket_is_preferred_over_token(tmp_path: Path) -> None:
    path = tmp_path / "supervisor.sock"
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(str(path))
        settings = _load(
            [], {"SUPERVISOR_TOKEN": "abc", "SUPERVISOR_SOCKET": str(path)}
        )
    assert settings.hass_api == SUPERVISOR_API
    assert settings.hass_api_socket == str(path)
    assert settings.hass_token is None


def test_missing_supervisor_socket_falls_back_to_token(tmp_path: Path) -> None:
    environ = {"SUPERVISOR_TOKEN": "abc", "SUPERVISOR_SOCKET": str(tmp_path / "none")}
    settings = _load([], environ)
    assert settings.hass_api_socket is None
    assert settings.hass_token == "abc"
