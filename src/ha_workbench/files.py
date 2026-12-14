"""File system access.

All functions here are blocking and are meant to be run in an executor.
"""

from __future__ import annotations

import contextlib
import fnmatch
import os
import re
import shutil
import stat
import tempfile
import time
import zipfile
from pathlib import Path
from typing import Any, BinaryIO

from .errors import ApiError
from .settings import Settings

# Directories never descended into when searching
SKIP_DIRS = {".git", "__pycache__", "node_modules", "deps", ".venv", "tts", "backups"}
SEARCH_MAX_FILE_SIZE = 2 * 1024 * 1024
SEARCH_MAX_MATCHES = 1000
SEARCH_TIME_BUDGET = 15.0
FIND_MAX_FILES = 20000


def _version(info: os.stat_result) -> str:
    """Return a token that changes whenever the file content changes."""
    return f"{info.st_mtime_ns}-{info.st_size}"


def _is_binary(sample: bytes) -> bool:
    return b"\x00" in sample


class FileManager:
    """File operations confined to the base path when enforced."""

    def __init__(self, settings: Settings) -> None:
        """Initialize the manager."""
        self.settings = settings
        self.base = settings.basepath
        self._real_base = Path(os.path.realpath(self.base))

    def resolve(self, path: str | None) -> Path:
        """Turn a client supplied path into a normalized absolute path."""
        if not path:
            return self.base
        candidate = Path(path)
        if not candidate.is_absolute():
            candidate = self.base / candidate
        candidate = Path(os.path.abspath(candidate))  # noqa: PTH100
        if self.settings.enforce_basepath:
            real = Path(os.path.realpath(candidate))
            if real != self._real_base and self._real_base not in real.parents:
                raise ApiError(403, "Path is outside of the base path")
        return candidate

    def _ignored(self, name: str) -> bool:
        if self.settings.hide_hidden and name.startswith("."):
            return True
        return any(
            fnmatch.fnmatch(name, pattern) for pattern in self.settings.ignore_pattern
        )

    def _entry(self, path: Path) -> dict[str, Any]:
        info = path.lstat()
        is_link = stat.S_ISLNK(info.st_mode)
        if is_link:
            with contextlib.suppress(OSError):
                info = path.stat()
        return {
            "name": path.name,
            "path": str(path),
            "type": "dir" if stat.S_ISDIR(info.st_mode) else "file",
            "size": info.st_size,
            "modified": info.st_mtime,
            "link": is_link,
            "writable": os.access(path, os.W_OK),
        }

    def list_dir(self, path: str | None) -> dict[str, Any]:
        """List the content of a directory."""
        directory = self.resolve(path)
        if not directory.is_dir():
            raise ApiError(404, "Directory not found")
        entries = []
        try:
            names = os.listdir(directory)  # noqa: PTH208
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err
        for name in names:
            if self._ignored(name):
                continue
            with contextlib.suppress(OSError):
                entries.append(self._entry(directory / name))
        entries.sort(
            key=lambda item: (
                self.settings.dirs_first and item["type"] != "dir",
                item["name"].lower(),
            )
        )
        parent: str | None = str(directory.parent)
        if directory.parent == directory or (
            self.settings.enforce_basepath and directory == self.base
        ):
            parent = None
        return {"path": str(directory), "parent": parent, "entries": entries}

    def read(self, path: str) -> dict[str, Any]:
        """Read a text file."""
        target = self.resolve(path)
        if not target.is_file():
            raise ApiError(404, "File not found")
        info = target.stat()
        base = {"path": str(target), "name": target.name, "size": info.st_size}
        if info.st_size > self.settings.max_file_size:
            raise ApiError(413, "File is too large to edit", reason="too_large", **base)
        try:
            data = target.read_bytes()
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err
        if _is_binary(data[:8192]):
            raise ApiError(415, "File is not a text file", reason="binary", **base)
        try:
            content = data.decode("utf-8")
        except UnicodeDecodeError as err:
            raise ApiError(
                415, "File is not UTF-8 encoded", reason="binary", **base
            ) from err
        return {
            **base,
            "content": content,
            "version": _version(info),
            "modified": info.st_mtime,
            "writable": os.access(target, os.W_OK),
        }

    def write(
        self, path: str, content: str, expected_version: str | None = None
    ) -> dict[str, Any]:
        """Atomically write a text file, detecting concurrent modifications."""
        target = self.resolve(path)
        if target.is_dir():
            raise ApiError(400, "Path is a directory")
        # Write through symlinks instead of replacing them
        real = Path(os.path.realpath(target))
        previous: os.stat_result | None = None
        with contextlib.suppress(FileNotFoundError):
            previous = real.stat()
        if expected_version is not None and (
            previous is None or _version(previous) != expected_version
        ):
            raise ApiError(
                409,
                "File has been changed on disk",
                version=_version(previous) if previous else None,
            )
        if not real.parent.is_dir():
            raise ApiError(404, "Directory not found")
        data = content.encode("utf-8")
        try:
            self._atomic_write(real, data, previous)
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err
        info = real.stat()
        return {
            "path": str(target),
            "version": _version(info),
            "modified": info.st_mtime,
            "size": info.st_size,
        }

    @staticmethod
    def _atomic_write(
        target: Path, data: bytes, previous: os.stat_result | None
    ) -> None:
        try:
            fd, temp_name = tempfile.mkstemp(
                dir=target.parent, prefix=f".{target.name}.", suffix=".tmp"
            )
        except PermissionError:
            # Directory not writable; the file itself may still be
            target.write_bytes(data)
            return
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            if previous is not None:
                os.chmod(temp_name, stat.S_IMODE(previous.st_mode))  # noqa: PTH101
                with contextlib.suppress(OSError):
                    os.chown(temp_name, previous.st_uid, previous.st_gid)
            else:
                umask = os.umask(0)
                os.umask(umask)
                os.chmod(temp_name, 0o666 & ~umask)  # noqa: PTH101
            os.replace(temp_name, target)  # noqa: PTH105
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(temp_name)  # noqa: PTH108
            raise

    def create(self, path: str, kind: str) -> dict[str, Any]:
        """Create an empty file or a directory."""
        target = self.resolve(path)
        if target.exists() or target.is_symlink():
            raise ApiError(409, f"{target.name} already exists")
        if not target.parent.is_dir():
            raise ApiError(404, "Parent directory not found")
        try:
            if kind == "dir":
                target.mkdir()
            else:
                target.touch(exist_ok=False)
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err
        return self._entry(target)

    def _destination(self, source: Path, destination: str, overwrite: bool) -> Path:
        target = self.resolve(destination)
        if target == source:
            raise ApiError(400, "Source and destination are identical")
        if source.is_dir() and source in target.parents:
            raise ApiError(400, "Cannot move a folder into itself")
        if (target.exists() or target.is_symlink()) and not overwrite:
            raise ApiError(409, f"{target.name} already exists")
        if not target.parent.is_dir():
            raise ApiError(404, "Destination directory not found")
        return target

    def _source(self, path: str) -> Path:
        source = self.resolve(path)
        if not source.exists() and not source.is_symlink():
            raise ApiError(404, "File not found")
        if source == self.base:
            raise ApiError(400, "The base path cannot be modified")
        return source

    def move(
        self, path: str, destination: str, overwrite: bool = False
    ) -> dict[str, Any]:
        """Rename or move a file or directory."""
        source = self._source(path)
        target = self._destination(source, destination, overwrite)
        try:
            shutil.move(source, target)
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err
        return self._entry(target)

    def copy(
        self, path: str, destination: str, overwrite: bool = False
    ) -> dict[str, Any]:
        """Copy a file or directory."""
        source = self._source(path)
        target = self._destination(source, destination, overwrite)
        try:
            if source.is_dir():
                shutil.copytree(source, target, symlinks=True, dirs_exist_ok=overwrite)
            else:
                shutil.copy2(source, target)
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err
        return self._entry(target)

    def delete(self, path: str) -> None:
        """Delete a file or a directory tree."""
        target = self._source(path)
        try:
            if target.is_dir() and not target.is_symlink():
                shutil.rmtree(target)
            else:
                target.unlink()
        except PermissionError as err:
            raise ApiError(403, "Permission denied") from err

    def upload_target(self, directory: str, filename: str, overwrite: bool) -> Path:
        """Validate and return the destination of an uploaded file."""
        # A folder upload sends the path relative to the uploaded folder
        parts = filename.replace("\\", "/").split("/")
        if not filename or any(part in ("", ".", "..") for part in parts):
            raise ApiError(400, "Invalid file name")
        name = parts[-1]
        folder = self.resolve(directory)
        if not folder.is_dir():
            raise ApiError(404, "Directory not found")
        target = self.resolve(str(folder.joinpath(*parts)))
        if len(parts) > 1:
            if target.parent.exists() and not target.parent.is_dir():
                raise ApiError(409, f"{parts[-2]} is not a directory")
            target.parent.mkdir(parents=True, exist_ok=True)
        if target.is_dir():
            raise ApiError(409, f"{name} is a directory")
        if target.exists() and not overwrite:
            raise ApiError(409, f"{name} already exists")
        return target

    def download_source(self, path: str) -> Path:
        """Validate and return a path to be sent to the client."""
        target = self.resolve(path)
        if not target.exists():
            raise ApiError(404, "File not found")
        return target

    def zip_directory(self, directory: Path, output: BinaryIO) -> None:
        """Write a zip archive of a directory tree."""
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            for root, dirs, names in os.walk(directory):
                dirs[:] = [name for name in dirs if not self._ignored(name)]
                for name in names:
                    if self._ignored(name):
                        continue
                    full = Path(root) / name
                    if not full.is_file():
                        continue
                    with contextlib.suppress(OSError):
                        archive.write(
                            full, Path(directory.name) / full.relative_to(directory)
                        )

    def _walk(self, directory: Path):
        for root, dirs, names in os.walk(directory):
            dirs[:] = sorted(
                name
                for name in dirs
                if name not in SKIP_DIRS and not self._ignored(name)
            )
            for name in sorted(names):
                if not self._ignored(name):
                    yield Path(root) / name

    def find(self, path: str | None) -> dict[str, Any]:
        """Return all file paths below a directory, relative to it."""
        directory = self.resolve(path)
        files: list[str] = []
        truncated = False
        for full in self._walk(directory):
            if len(files) >= FIND_MAX_FILES:
                truncated = True
                break
            files.append(str(full.relative_to(directory)))
        return {"path": str(directory), "files": files, "truncated": truncated}

    def search(
        self,
        path: str | None,
        query: str,
        *,
        regex: bool = False,
        case_sensitive: bool = False,
        glob: str | None = None,
    ) -> dict[str, Any]:
        """Search the content of all text files below a directory."""
        directory = self.resolve(path)
        if not query:
            raise ApiError(400, "Missing search query")
        try:
            pattern = re.compile(
                query if regex else re.escape(query),
                0 if case_sensitive else re.IGNORECASE,
            )
        except re.error as err:
            raise ApiError(400, f"Invalid regular expression: {err}") from err
        globs = [item.strip() for item in (glob or "").split(",") if item.strip()]
        deadline = time.monotonic() + SEARCH_TIME_BUDGET
        results: list[dict[str, Any]] = []
        total = 0
        truncated = False
        for full in self._walk(directory):
            if time.monotonic() > deadline or total >= SEARCH_MAX_MATCHES:
                truncated = True
                break
            relative = str(full.relative_to(directory))
            if globs and not any(
                fnmatch.fnmatch(relative, item) or fnmatch.fnmatch(full.name, item)
                for item in globs
            ):
                continue
            try:
                if not full.is_file() or full.stat().st_size > SEARCH_MAX_FILE_SIZE:
                    continue
                data = full.read_bytes()
            except OSError:
                continue
            if _is_binary(data[:8192]):
                continue
            matches = []
            for number, line in enumerate(
                data.decode("utf-8", errors="replace").splitlines(), start=1
            ):
                found = pattern.search(line)
                if not found:
                    continue
                start = max(0, found.start() - 60)
                matches.append(
                    {
                        "line": number,
                        "column": found.start() + 1,
                        "length": found.end() - found.start(),
                        "text": line[start : start + 240],
                        "offset": found.start() - start,
                    }
                )
                total += 1
                if total >= SEARCH_MAX_MATCHES:
                    break
            if matches:
                results.append(
                    {"path": str(full), "relative": relative, "matches": matches}
                )
        return {"path": str(directory), "results": results, "truncated": truncated}
