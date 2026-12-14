"""Interactive shell sessions on a pseudo-terminal."""

from __future__ import annotations

import asyncio
import contextlib
import fcntl
import os
import pty
import signal
import struct
import termios
from pathlib import Path

READ_SIZE = 65536
# Stop reading from the shell while this many chunks wait to be sent
MAX_PENDING = 32


def default_shell() -> str:
    """Return the shell to start when none is configured."""
    for candidate in (os.environ.get("SHELL"), "/bin/bash", "/bin/sh"):
        if candidate and os.access(candidate, os.X_OK):
            return candidate
    return "/bin/sh"


def _claim_terminal() -> None:
    """Make the pseudo-terminal the controlling terminal of the new session."""
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)


class Terminal:
    """A shell attached to a pseudo-terminal."""

    def __init__(self, shell: str, cwd: Path) -> None:
        """Initialize the session."""
        self.shell = shell
        self.cwd = cwd
        self.output: asyncio.Queue[bytes | None] = asyncio.Queue()
        self.process: asyncio.subprocess.Process | None = None
        self._master: int | None = None
        self._reading = False
        self._pending = bytearray()

    async def start(self, cols: int, rows: int) -> None:
        """Start the shell."""
        master, slave = pty.openpty()
        self._master = master
        self.resize(cols, rows)
        os.set_blocking(master, False)
        environ = {**os.environ, "TERM": "xterm-256color", "COLORTERM": "truecolor"}
        try:
            self.process = await asyncio.create_subprocess_exec(
                self.shell,
                cwd=self.cwd,
                env=environ,
                stdin=slave,
                stdout=slave,
                stderr=slave,
                start_new_session=True,
                preexec_fn=_claim_terminal,
            )
        except OSError:
            os.close(master)
            self._master = None
            raise
        finally:
            os.close(slave)
        self._resume()

    def resize(self, cols: int, rows: int) -> None:
        """Tell the terminal its size."""
        if self._master is None:
            return
        cols = max(2, min(cols, 1000))
        rows = max(2, min(rows, 1000))
        size = struct.pack("HHHH", rows, cols, 0, 0)
        with contextlib.suppress(OSError):
            fcntl.ioctl(self._master, termios.TIOCSWINSZ, size)

    def write(self, data: bytes) -> None:
        """Send input to the shell."""
        if self._master is None:
            return
        if not self._pending:
            asyncio.get_running_loop().add_writer(self._master, self._flush)
        self._pending += data

    def drained(self) -> None:
        """Note that output was delivered, resuming a paused reader."""
        if not self._reading and self.output.qsize() < MAX_PENDING // 2:
            self._resume()

    async def close(self) -> None:
        """End the session and everything started in it."""
        self._release()
        process = self.process
        if process is None or process.returncode is not None:
            return
        for signum in (signal.SIGHUP, signal.SIGKILL):
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signum)
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(process.wait(), 1)
                return

    def _resume(self) -> None:
        if self._master is not None and not self._reading:
            asyncio.get_running_loop().add_reader(self._master, self._read)
            self._reading = True

    def _pause(self) -> None:
        if self._master is not None and self._reading:
            asyncio.get_running_loop().remove_reader(self._master)
            self._reading = False

    def _read(self) -> None:
        assert self._master is not None  # noqa: S101
        try:
            data = os.read(self._master, READ_SIZE)
        except BlockingIOError:
            return
        except OSError:
            # EIO: the last process holding the terminal went away
            data = b""
        if not data:
            self._release()
            self.output.put_nowait(None)
            return
        self.output.put_nowait(data)
        if self.output.qsize() >= MAX_PENDING:
            self._pause()

    def _flush(self) -> None:
        if self._master is None:
            return
        try:
            written = os.write(self._master, self._pending)
        except BlockingIOError:
            return
        except OSError:
            self._pending.clear()
        else:
            del self._pending[:written]
        if not self._pending:
            asyncio.get_running_loop().remove_writer(self._master)

    def _release(self) -> None:
        if self._master is None:
            return
        loop = asyncio.get_running_loop()
        loop.remove_reader(self._master)
        loop.remove_writer(self._master)
        os.close(self._master)
        self._master = None
        self._reading = False
        self._pending.clear()
