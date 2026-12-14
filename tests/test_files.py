"""Tests for the file API."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import aiohttp
import pytest
from aiohttp.test_utils import TestClient

from ha_workbench.errors import ApiError
from ha_workbench.files import FileManager
from ha_workbench.settings import Settings

from .conftest import ClientFactory


async def test_list_directory(client: TestClient, config_dir: Path) -> None:
    response = await client.get("/api/files/list")
    assert response.status == 200
    data = await response.json()
    assert data["path"] == str(config_dir)
    assert data["parent"] is None
    names = [entry["name"] for entry in data["entries"]]
    assert names == [
        "packages",
        ".hidden",
        "configuration.yaml",
        "image.png",
        "secrets.yaml",
    ]
    assert data["entries"][0]["type"] == "dir"


async def test_list_subdirectory_has_parent(
    client: TestClient, config_dir: Path
) -> None:
    response = await client.get("/api/files/list", params={"path": "packages"})
    data = await response.json()
    assert data["parent"] == str(config_dir)
    assert [entry["name"] for entry in data["entries"]] == ["lights.yaml"]


async def test_list_honors_ignore_settings(make_client: ClientFactory) -> None:
    client = await make_client(hide_hidden=True, ignore_pattern=["*.png", "secrets*"])
    data = await (await client.get("/api/files/list")).json()
    assert [entry["name"] for entry in data["entries"]] == [
        "packages",
        "configuration.yaml",
    ]


@pytest.mark.parametrize(
    "path",
    [
        pytest.param("../outside.txt", id="relative-traversal"),
        pytest.param("/etc/passwd", id="absolute"),
        pytest.param("packages/../../outside.txt", id="nested-traversal"),
        pytest.param("link/outside.txt", id="through-symlink"),
    ],
)
async def test_basepath_is_enforced(
    client: TestClient, config_dir: Path, path: str
) -> None:
    (config_dir.parent / "outside.txt").write_text("secret")
    (config_dir / "link").symlink_to(config_dir.parent)
    response = await client.get("/api/files/read", params={"path": path})
    assert response.status == 403
    response = await client.post(
        "/api/files/write", json={"path": path, "content": "x"}
    )
    assert response.status == 403
    assert (config_dir.parent / "outside.txt").read_text() == "secret"


async def test_basepath_not_enforced(
    make_client: ClientFactory, config_dir: Path
) -> None:
    (config_dir.parent / "outside.txt").write_text("visible")
    client = await make_client(enforce_basepath=False)
    response = await client.get("/api/files/read", params={"path": "../outside.txt"})
    assert (await response.json())["content"] == "visible"
    data = await (await client.get("/api/files/list")).json()
    assert data["parent"] == str(config_dir.parent)


async def test_read_and_write(client: TestClient, config_dir: Path) -> None:
    target = config_dir / "configuration.yaml"
    target.chmod(0o600)
    data = await (
        await client.get("/api/files/read", params={"path": "configuration.yaml"})
    ).json()
    assert data["content"] == "homeassistant:\n  name: Home\n"

    response = await client.post(
        "/api/files/write",
        json={
            "path": str(target),
            "content": "änderung: true\n",
            "version": data["version"],
        },
    )
    assert response.status == 200
    assert target.read_text(encoding="utf-8") == "änderung: true\n"
    assert target.stat().st_mode & 0o777 == 0o600
    assert [p.name for p in config_dir.iterdir() if p.name.endswith(".tmp")] == []


async def test_write_detects_conflict(client: TestClient, config_dir: Path) -> None:
    target = config_dir / "configuration.yaml"
    data = await (
        await client.get("/api/files/read", params={"path": str(target)})
    ).json()
    target.write_text("changed elsewhere, with a different size\n")

    response = await client.post(
        "/api/files/write",
        json={"path": str(target), "content": "mine\n", "version": data["version"]},
    )
    assert response.status == 409
    assert target.read_text() == "changed elsewhere, with a different size\n"

    response = await client.post(
        "/api/files/write", json={"path": str(target), "content": "mine\n"}
    )
    assert response.status == 200
    assert target.read_text() == "mine\n"


async def test_write_keeps_symlink(client: TestClient, config_dir: Path) -> None:
    link = config_dir / "alias.yaml"
    link.symlink_to(config_dir / "secrets.yaml")
    response = await client.post(
        "/api/files/write", json={"path": str(link), "content": "new: value\n"}
    )
    assert response.status == 200
    assert link.is_symlink()
    assert (config_dir / "secrets.yaml").read_text() == "new: value\n"


@pytest.mark.parametrize(
    ("name", "status", "reason"),
    [
        pytest.param("image.png", 415, "binary", id="binary"),
        pytest.param("big.txt", 413, "too_large", id="too-large"),
        pytest.param("missing.txt", 404, None, id="missing"),
    ],
)
async def test_read_rejects(
    make_client: ClientFactory,
    config_dir: Path,
    name: str,
    status: int,
    reason: str | None,
) -> None:
    (config_dir / "big.txt").write_text("x" * 2000)
    client = await make_client(max_file_size=1000)
    response = await client.get("/api/files/read", params={"path": name})
    assert response.status == status
    assert (await response.json()).get("reason") == reason


async def test_create_move_copy_delete(client: TestClient, config_dir: Path) -> None:
    response = await client.post(
        "/api/files/create", json={"path": "new", "type": "dir"}
    )
    assert response.status == 200
    response = await client.post("/api/files/create", json={"path": "new/a.yaml"})
    assert (await response.json())["type"] == "file"
    response = await client.post("/api/files/create", json={"path": "new/a.yaml"})
    assert response.status == 409

    response = await client.post(
        "/api/files/move", json={"path": "new/a.yaml", "destination": "new/b.yaml"}
    )
    assert response.status == 200
    assert not (config_dir / "new" / "a.yaml").exists()

    response = await client.post(
        "/api/files/copy", json={"path": "new", "destination": "copy"}
    )
    assert response.status == 200
    assert (config_dir / "copy" / "b.yaml").is_file()

    response = await client.post(
        "/api/files/move", json={"path": "new", "destination": "new/inside"}
    )
    assert response.status == 400
    response = await client.post(
        "/api/files/move", json={"path": "copy", "destination": "new"}
    )
    assert response.status == 409

    response = await client.post("/api/files/delete", json={"path": "new"})
    assert response.status == 200
    assert not (config_dir / "new").exists()
    response = await client.post("/api/files/delete", json={"path": str(config_dir)})
    assert response.status == 400


async def test_upload(client: TestClient, config_dir: Path) -> None:
    form = aiohttp.FormData()
    form.add_field("file", b"uploaded: 1\n", filename="up.yaml")
    response = await client.post(
        "/api/files/upload", params={"path": "packages"}, data=form
    )
    assert response.status == 200
    assert (config_dir / "packages" / "up.yaml").read_bytes() == b"uploaded: 1\n"

    form = aiohttp.FormData()
    form.add_field("file", b"again\n", filename="up.yaml")
    response = await client.post(
        "/api/files/upload", params={"path": "packages"}, data=form
    )
    assert response.status == 409

    form = aiohttp.FormData()
    form.add_field("file", b"again\n", filename="up.yaml")
    response = await client.post(
        "/api/files/upload", params={"path": "packages", "overwrite": "true"}, data=form
    )
    assert response.status == 200
    assert (config_dir / "packages" / "up.yaml").read_bytes() == b"again\n"
    names = sorted(item.name for item in (config_dir / "packages").iterdir())
    assert names == ["lights.yaml", "up.yaml"]


@pytest.mark.parametrize("filename", ["../up.yaml", "..\\up.yaml", "/etc/up.yaml"])
def test_upload_file_name_cannot_escape_directory(
    settings: Settings, config_dir: Path, filename: str
) -> None:
    with pytest.raises(ApiError) as error:
        FileManager(settings).upload_target("packages", filename, False)
    assert error.value.status == 400
    assert not (config_dir / "up.yaml").exists()


def test_upload_keeps_folder_structure(settings: Settings, config_dir: Path) -> None:
    target = FileManager(settings).upload_target(
        "", "custom_components/demo/manifest.json", False
    )
    assert target == config_dir / "custom_components" / "demo" / "manifest.json"
    assert target.parent.is_dir()


async def test_file_name_with_quote(client: TestClient, config_dir: Path) -> None:
    name = 'Son\'s "song".txt'
    (config_dir / name).write_text("la")
    response = await client.post(
        "/api/files/move", json={"path": name, "destination": "Son's.txt"}
    )
    assert response.status == 200
    response = await client.post("/api/files/delete", json={"path": "Son's.txt"})
    assert response.status == 200
    assert not (config_dir / "Son's.txt").exists()


async def test_download_file_and_directory(client: TestClient) -> None:
    response = await client.get("/api/files/download", params={"path": "secrets.yaml"})
    assert response.status == 200
    assert "attachment" in response.headers["Content-Disposition"]
    assert await response.read() == b"api_key: abc123\n"

    response = await client.get("/api/files/download", params={"path": "packages"})
    assert response.headers["Content-Type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(await response.read())) as archive:
        assert archive.namelist() == ["packages/lights.yaml"]


async def test_raw_is_sandboxed(client: TestClient) -> None:
    response = await client.get("/api/files/raw", params={"path": "image.png"})
    assert response.status == 200
    assert response.headers["Content-Type"] == "image/png"
    assert response.headers["Content-Security-Policy"].startswith("sandbox")


async def test_find(client: TestClient) -> None:
    data = await (await client.get("/api/files/find")).json()
    assert data["files"] == [
        ".hidden",
        "configuration.yaml",
        "image.png",
        "secrets.yaml",
        "packages/lights.yaml",
    ]


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        pytest.param(
            {"q": "PLATFORM"}, [("packages/lights.yaml", 2)], id="case-insensitive"
        ),
        pytest.param({"q": "PLATFORM", "case": "true"}, [], id="case-sensitive"),
        pytest.param(
            {"q": r"^\w+:$", "regex": "true"},
            [("configuration.yaml", 1), ("packages/lights.yaml", 1)],
            id="regex",
        ),
        pytest.param({"q": "a", "glob": "secrets.*"}, [("secrets.yaml", 1)], id="glob"),
    ],
)
async def test_search(
    client: TestClient, params: dict[str, str], expected: list[tuple[str, int]]
) -> None:
    data = await (await client.get("/api/files/search", params=params)).json()
    found = [
        (result["relative"], match["line"])
        for result in data["results"]
        for match in result["matches"]
    ]
    assert found == expected


async def test_search_invalid_regex(client: TestClient) -> None:
    response = await client.get("/api/files/search", params={"q": "(", "regex": "true"})
    assert response.status == 400
