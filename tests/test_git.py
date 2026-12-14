"""Tests for the Git API."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest
from aiohttp.test_utils import TestClient

from .conftest import ClientFactory

AUTHOR = {"name": "Test", "email": "test@example.org"}


def _git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "user.name=T", "-c", "user.email=t@example.org", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
    ).stdout


@pytest.fixture
def repo(config_dir: Path) -> Path:
    """Turn the configuration directory into a repository with one commit."""
    _git(config_dir, "init", "-b", "main")
    _git(config_dir, "add", "--all")
    _git(config_dir, "-c", "commit.gpgsign=false", "commit", "-m", "Initial")
    return config_dir


async def _status(client: TestClient) -> dict:
    return await (await client.get("/api/git/status")).json()


async def test_status_outside_repository(client: TestClient) -> None:
    assert await _status(client) == {"repository": False}


async def test_init(client: TestClient, config_dir: Path) -> None:
    response = await client.post("/api/git/init", json={})
    assert response.status == 200
    assert (config_dir / ".git").is_dir()
    status = await _status(client)
    assert status["repository"] is True
    assert {item["relative"] for item in status["files"]} >= {"configuration.yaml"}


@pytest.mark.usefixtures("repo")
async def test_stage_commit_cycle(client: TestClient, config_dir: Path) -> None:
    (config_dir / "configuration.yaml").write_text("changed: true\n")
    (config_dir / "new file.yaml").write_text("new: 1\n")

    status = await _status(client)
    assert status["branch"] == "main"
    files = {item["relative"]: item for item in status["files"]}
    assert files["configuration.yaml"]["worktree"] == "M"
    assert files["new file.yaml"]["index"] == "?"

    diff = await (
        await client.get("/api/git/diff", params={"path": "configuration.yaml"})
    ).json()
    assert "+changed: true" in diff["diff"]

    response = await client.post("/api/git/stage", json={"files": ["new file.yaml"]})
    assert response.status == 200
    files = {item["relative"]: item for item in (await _status(client))["files"]}
    assert files["new file.yaml"]["index"] == "A"

    response = await client.post("/api/git/unstage", json={"files": ["new file.yaml"]})
    assert response.status == 200
    files = {item["relative"]: item for item in (await _status(client))["files"]}
    assert files["new file.yaml"]["index"] == "?"

    response = await client.post(
        "/api/git/commit", json={"message": "Update", "all": True, **AUTHOR}
    )
    assert response.status == 200, await response.text()
    assert (await _status(client))["files"] == []

    log = await (await client.get("/api/git/log")).json()
    assert [commit["subject"] for commit in log["commits"]] == ["Update", "Initial"]
    assert log["commits"][0]["author"] == "Test"


@pytest.mark.usefixtures("repo")
async def test_show_and_discard(client: TestClient, config_dir: Path) -> None:
    target = config_dir / "configuration.yaml"
    original = target.read_text()
    target.write_text("broken\n")
    shown = await (
        await client.get("/api/git/show", params={"path": "configuration.yaml"})
    ).json()
    assert shown == {"content": original, "tracked": True}

    (config_dir / "untracked.yaml").write_text("x\n")
    shown = await (
        await client.get("/api/git/show", params={"path": "untracked.yaml"})
    ).json()
    assert shown["tracked"] is False

    response = await client.post("/api/git/discard", json={"files": [str(target)]})
    assert response.status == 200
    assert target.read_text() == original


@pytest.mark.usefixtures("repo")
async def test_branches_and_stash(client: TestClient, config_dir: Path) -> None:
    response = await client.post("/api/git/branch", json={"branch": "feature"})
    assert response.status == 200
    status = await _status(client)
    assert status["branch"] == "feature"
    assert status["branches"] == ["feature", "main"]

    assert (
        await client.post("/api/git/checkout", json={"branch": "main"})
    ).status == 200
    assert (await _status(client))["branch"] == "main"
    response = await client.post("/api/git/checkout", json={"branch": "--orphan"})
    assert response.status == 400

    (config_dir / "secrets.yaml").write_text("stashed: 1\n")
    assert (await client.post("/api/git/stash", json={})).status == 200
    status = await _status(client)
    assert (status["files"], status["stashes"]) == ([], 1)
    assert (await client.post("/api/git/stash_pop", json={})).status == 200
    assert (config_dir / "secrets.yaml").read_text() == "stashed: 1\n"


@pytest.mark.usefixtures("repo")
async def test_push_to_remote(
    client: TestClient, config_dir: Path, tmp_path: Path
) -> None:
    remote = tmp_path / "remote.git"
    _git(tmp_path, "init", "--bare", "-b", "main", str(remote))
    _git(config_dir, "remote", "add", "origin", str(remote))

    response = await client.post("/api/git/push", json={})
    assert response.status == 200, await response.text()
    status = await _status(client)
    assert status["upstream"] == "origin/main"
    assert (status["ahead"], status["behind"]) == (0, 0)
    assert "Initial" in _git(remote, "log", "--format=%s", "main")


@pytest.mark.usefixtures("repo")
async def test_commit_failure_is_reported(client: TestClient) -> None:
    response = await client.post(
        "/api/git/commit", json={"message": "Nothing", **AUTHOR}
    )
    assert response.status == 400
    assert "nothing to commit" in (await response.json())["error"]


async def test_git_disabled(make_client: ClientFactory) -> None:
    client = await make_client(git=False)
    assert (await client.get("/api/git/status")).status == 404
