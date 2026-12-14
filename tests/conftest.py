"""Shared test fixtures."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from pathlib import Path

import pytest
from aiohttp.test_utils import TestClient

from ha_workbench.app import create_app
from ha_workbench.settings import Settings

ClientFactory = Callable[..., Awaitable[TestClient]]


@pytest.fixture
def config_dir(tmp_path: Path) -> Path:
    """Return a directory resembling a Home Assistant configuration."""
    root = tmp_path / "config"
    root.mkdir()
    (root / "configuration.yaml").write_text("homeassistant:\n  name: Home\n")
    (root / "secrets.yaml").write_text("api_key: abc123\n")
    (root / "packages").mkdir()
    (root / "packages" / "lights.yaml").write_text("light:\n  - platform: demo\n")
    (root / ".hidden").write_text("hidden\n")
    (root / "image.png").write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00")
    return root


@pytest.fixture
def settings(config_dir: Path) -> Settings:
    """Return settings without Home Assistant integration."""
    return Settings(basepath=config_dir, hass_api=None)


@pytest.fixture
def make_client(aiohttp_client: Callable, settings: Settings) -> ClientFactory:
    """Return a factory creating a test client for adjusted settings."""

    async def factory(**overrides: object) -> TestClient:
        for key, value in overrides.items():
            setattr(settings, key, value)
        return await aiohttp_client(create_app(settings))

    return factory


@pytest.fixture
async def client(make_client: ClientFactory) -> TestClient:
    """Return a test client with default settings."""
    return await make_client()


@pytest.fixture(autouse=True)
def isolated_git_config(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep the developer's own git configuration out of the tests."""
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", "/dev/null")
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
