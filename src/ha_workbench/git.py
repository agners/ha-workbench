"""Git integration built on the git command line client."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Any

from .errors import ApiError

GIT_TIMEOUT = 60
MAX_DIFF_SIZE = 2 * 1024 * 1024


class Git:
    """Run git commands for a working tree."""

    async def run(
        self,
        cwd: Path,
        *args: str,
        check: bool = True,
        config: dict[str, str] | None = None,
    ) -> tuple[int, str, str]:
        """Run git and return (returncode, stdout, stderr)."""
        # The configuration directory often belongs to another user than the
        # one running this service, which git refuses to touch by default.
        command = ["git", "-c", "safe.directory=*", "-c", "core.quotepath=off"]
        for key, value in (config or {}).items():
            command += ["-c", f"{key}={value}"]
        env = {
            **os.environ,
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_OPTIONAL_LOCKS": "0",
            "LC_ALL": "C",
            "GIT_PAGER": "cat",
        }
        env.setdefault("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        try:
            process = await asyncio.create_subprocess_exec(
                *command,
                *args,
                cwd=cwd,
                env=env,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError as err:
            raise ApiError(500, f"Unable to run git: {err}") from err
        try:
            stdout, stderr = await asyncio.wait_for(process.communicate(), GIT_TIMEOUT)
        except TimeoutError as err:
            process.kill()
            await process.wait()
            raise ApiError(504, "Git command timed out") from err
        out = stdout.decode("utf-8", errors="replace")
        error = stderr.decode("utf-8", errors="replace")
        if check and process.returncode:
            raise ApiError(400, (error or out).strip() or "Git command failed")
        return process.returncode or 0, out, error

    async def root(self, path: Path) -> Path | None:
        """Return the top level directory of the repository containing path."""
        directory = path if path.is_dir() else path.parent
        code, out, _ = await self.run(
            directory, "rev-parse", "--show-toplevel", check=False
        )
        if code != 0 or not out.strip():
            return None
        return Path(out.strip())

    async def require_root(self, path: Path) -> Path:
        """Return the repository root or fail."""
        root = await self.root(path)
        if root is None:
            raise ApiError(400, "Not a git repository")
        return root

    async def status(self, path: Path) -> dict[str, Any]:
        """Return branch information and changed files."""
        root = await self.root(path)
        if root is None:
            return {"repository": False}
        _, out, _ = await self.run(
            root, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"
        )
        result: dict[str, Any] = {
            "repository": True,
            "root": str(root),
            "branch": None,
            "detached": False,
            "upstream": None,
            "ahead": 0,
            "behind": 0,
            "files": [],
        }
        records = out.split("\0")
        index = 0
        while index < len(records):
            record = records[index]
            index += 1
            if not record:
                continue
            if record.startswith("# branch.head "):
                head = record[len("# branch.head ") :]
                result["detached"] = head == "(detached)"
                result["branch"] = None if result["detached"] else head
            elif record.startswith("# branch.upstream "):
                result["upstream"] = record[len("# branch.upstream ") :]
            elif record.startswith("# branch.ab "):
                ahead, behind = record[len("# branch.ab ") :].split()
                result["ahead"], result["behind"] = int(ahead), abs(int(behind))
            elif record[0] == "1":
                parts = record.split(" ", 8)
                result["files"].append(_file(root, parts[8], parts[1]))
            elif record[0] == "2":
                parts = record.split(" ", 9)
                original = records[index] if index < len(records) else None
                index += 1
                result["files"].append(_file(root, parts[9], parts[1], original))
            elif record[0] == "u":
                parts = record.split(" ", 10)
                result["files"].append(_file(root, parts[10], "UU"))
            elif record[0] == "?":
                result["files"].append(_file(root, record[2:], "??"))
        _, branches, _ = await self.run(
            root, "branch", "--format=%(refname:short)", check=False
        )
        result["branches"] = [
            line for line in branches.splitlines() if line and not line.startswith("(")
        ]
        _, remotes, _ = await self.run(root, "remote", check=False)
        result["remotes"] = remotes.split()
        _, stashes, _ = await self.run(root, "stash", "list", check=False)
        result["stashes"] = len(stashes.splitlines())
        return result

    async def diff(self, path: Path, *, staged: bool, whole: bool) -> str:
        """Return a unified diff for a file or the whole repository."""
        root = await self.require_root(path)
        args = ["diff", "--no-color", "--no-ext-diff"]
        if staged:
            args.append("--cached")
        if not whole:
            args += ["--", str(path)]
        _, out, _ = await self.run(root, *args)
        if len(out) > MAX_DIFF_SIZE:
            out = out[:MAX_DIFF_SIZE] + "\n... diff truncated ...\n"
        return out

    async def show(self, path: Path, ref: str = "HEAD") -> str | None:
        """Return the content of a file at a revision, None if not tracked."""
        root = await self.require_root(path)
        try:
            relative = Path(os.path.realpath(path)).relative_to(os.path.realpath(root))
        except ValueError:
            return None
        if ref.startswith("-") or ":" in ref:
            raise ApiError(400, "Invalid revision")
        code, out, _ = await self.run(
            root, "show", f"{ref}:{relative.as_posix()}", check=False
        )
        return out if code == 0 else None

    async def log(self, path: Path, limit: int = 50) -> list[dict[str, str]]:
        """Return the most recent commits touching path."""
        root = await self.require_root(path)
        fmt = "%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e"
        args = ["log", f"--max-count={limit}", f"--format={fmt}"]
        if path != root:
            args += ["--", str(path)]
        code, out, _ = await self.run(root, *args, check=False)
        if code != 0:
            return []
        commits = []
        for record in out.split("\x1e"):
            parts = record.strip().split("\x1f")
            if len(parts) == 5:
                commits.append(
                    dict(
                        zip(
                            ("hash", "short", "author", "date", "subject"),
                            parts,
                            strict=True,
                        )
                    )
                )
        return commits


def _file(
    root: Path, name: str, xy: str, original: str | None = None
) -> dict[str, Any]:
    return {
        "path": str(root / name),
        "relative": name,
        "index": xy[0],
        "worktree": xy[1],
        "original": original,
    }
