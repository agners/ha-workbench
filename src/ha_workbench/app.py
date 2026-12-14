"""The aiohttp application and its API handlers."""

from __future__ import annotations

import asyncio
import codecs
import contextlib
import ipaddress
import json
import logging
import mimetypes
import os
import signal
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import quote

from aiohttp import web

from . import __version__
from .errors import ApiError
from .files import FileManager
from .git import Git
from .hass import HomeAssistant
from .security import (
    SESSION_COOKIE,
    SESSION_LIFETIME,
    Security,
    create_middleware,
    password_problems,
)
from .settings import Settings
from .terminal import Terminal, default_shell

_LOGGER = logging.getLogger(__name__)

STATIC_DIR = Path(__file__).parent / "static"
MAX_BODY_SIZE = 64 * 1024 * 1024
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; form-action 'self'"
)
# Files are served to the browser for previews; never let them run scripts
RAW_CONTENT_SECURITY_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'"
NO_FRONTEND = (
    "The frontend has not been built. Run `npm ci && npm run build` in the "
    "frontend directory."
)

KEY_SETTINGS = web.AppKey("settings", Settings)
KEY_SECURITY = web.AppKey("security", Security)
KEY_FILES = web.AppKey("files", FileManager)
KEY_GIT = web.AppKey("git", Git)
KEY_HASS = web.AppKey("hass", HomeAssistant)

routes = web.RouteTableDef()


async def _body(request: web.Request) -> dict[str, Any]:
    """Return the JSON or form encoded request body."""
    if request.content_type == "application/json":
        try:
            data = await request.json()
        except json.JSONDecodeError as err:
            raise ApiError(400, "Invalid JSON body") from err
        if not isinstance(data, dict):
            raise ApiError(400, "Request body must be an object")
        return data
    return dict(await request.post())


def _require(data: Any, key: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value:
        raise ApiError(400, f"Missing parameter: {key}")
    return value


def _client_ip(request: web.Request) -> str:
    return request.app[KEY_SECURITY].client_ip(request)


def _flag(value: Any) -> bool:
    if isinstance(value, str):
        return value.lower() in ("1", "true", "yes", "on")
    return bool(value)


# --- General -----------------------------------------------------------------


@routes.get("/api/auth/status")
async def auth_status(request: web.Request) -> web.Response:
    """Tell the frontend whether it needs to show the login form."""
    security = request.app[KEY_SECURITY]
    return web.json_response(
        {
            "auth_required": security.settings.auth_enabled,
            "authenticated": security.is_authenticated(request),
        }
    )


@routes.post("/api/auth/login")
async def auth_login(request: web.Request) -> web.Response:
    """Create a session from a username and password."""
    security = request.app[KEY_SECURITY]
    data = await _body(request)
    address = _client_ip(request)
    if not security.settings.auth_enabled:
        return web.json_response({"authenticated": True})
    if not security.check_credentials(
        str(data.get("username", "")), str(data.get("password", ""))
    ):
        security.login_failed(address)
        # Slow down guessing
        await asyncio.sleep(1)
        raise ApiError(401, "Invalid username or password")
    security.login_succeeded(address)
    response = web.json_response({"authenticated": True})
    secure = request.secure or request.headers.get("X-Forwarded-Proto") == "https"
    response.set_cookie(
        SESSION_COOKIE,
        security.create_session(),
        max_age=SESSION_LIFETIME,
        httponly=True,
        samesite="Lax",
        secure=secure,
    )
    return response


@routes.post("/api/auth/logout")
async def auth_logout(request: web.Request) -> web.Response:
    """Invalidate the current session."""
    request.app[KEY_SECURITY].drop_session(request.cookies.get(SESSION_COOKIE))
    response = web.json_response({"authenticated": False})
    response.del_cookie(SESSION_COOKIE)
    return response


@routes.get("/api/config")
async def config(request: web.Request) -> web.Response:
    """Return what the frontend needs to know about this instance."""
    settings = request.app[KEY_SETTINGS]
    return web.json_response(
        {
            "version": __version__,
            "basepath": str(settings.basepath),
            "enforce_basepath": settings.enforce_basepath,
            "separator": os.sep,
            "git": settings.git,
            "hass": settings.hass_enabled,
            "exec": settings.exec_enabled,
            "auth": settings.auth_enabled,
            "client_ip": _client_ip(request),
            "max_file_size": settings.max_file_size,
        }
    )


# --- Files -------------------------------------------------------------------


@routes.get("/api/files/list")
async def files_list(request: web.Request) -> web.Response:
    """List a directory."""
    files = request.app[KEY_FILES]
    return web.json_response(
        await asyncio.to_thread(files.list_dir, request.query.get("path"))
    )


@routes.get("/api/files/read")
async def files_read(request: web.Request) -> web.Response:
    """Read a text file."""
    files = request.app[KEY_FILES]
    return web.json_response(
        await asyncio.to_thread(files.read, _require(request.query, "path"))
    )


@routes.post("/api/files/write")
async def files_write(request: web.Request) -> web.Response:
    """Save a text file."""
    files = request.app[KEY_FILES]
    data = await _body(request)
    content = data.get("content")
    if not isinstance(content, str):
        raise ApiError(400, "Missing parameter: content")
    return web.json_response(
        await asyncio.to_thread(
            files.write, _require(data, "path"), content, data.get("version")
        )
    )


@routes.post("/api/files/create")
async def files_create(request: web.Request) -> web.Response:
    """Create a file or directory."""
    files = request.app[KEY_FILES]
    data = await _body(request)
    kind = "dir" if data.get("type") == "dir" else "file"
    return web.json_response(
        await asyncio.to_thread(files.create, _require(data, "path"), kind)
    )


@routes.post("/api/files/move")
async def files_move(request: web.Request) -> web.Response:
    """Rename or move a file or directory."""
    files = request.app[KEY_FILES]
    data = await _body(request)
    return web.json_response(
        await asyncio.to_thread(
            files.move,
            _require(data, "path"),
            _require(data, "destination"),
            _flag(data.get("overwrite")),
        )
    )


@routes.post("/api/files/copy")
async def files_copy(request: web.Request) -> web.Response:
    """Copy a file or directory."""
    files = request.app[KEY_FILES]
    data = await _body(request)
    return web.json_response(
        await asyncio.to_thread(
            files.copy,
            _require(data, "path"),
            _require(data, "destination"),
            _flag(data.get("overwrite")),
        )
    )


@routes.post("/api/files/delete")
async def files_delete(request: web.Request) -> web.Response:
    """Delete a file or directory."""
    files = request.app[KEY_FILES]
    data = await _body(request)
    await asyncio.to_thread(files.delete, _require(data, "path"))
    return web.json_response({"ok": True})


@routes.get("/api/files/find")
async def files_find(request: web.Request) -> web.Response:
    """List all files below a directory for quick open."""
    files = request.app[KEY_FILES]
    return web.json_response(
        await asyncio.to_thread(files.find, request.query.get("path"))
    )


@routes.get("/api/files/search")
async def files_search(request: web.Request) -> web.Response:
    """Search in the content of files."""
    files = request.app[KEY_FILES]
    query = request.query
    return web.json_response(
        await asyncio.to_thread(
            lambda: files.search(
                query.get("path"),
                query.get("q", ""),
                regex=_flag(query.get("regex")),
                case_sensitive=_flag(query.get("case")),
                glob=query.get("glob"),
            )
        )
    )


@routes.post("/api/files/upload")
async def files_upload(request: web.Request) -> web.Response:
    """Store uploaded files in a directory."""
    files = request.app[KEY_FILES]
    directory = request.query.get("path", "")
    overwrite = _flag(request.query.get("overwrite"))
    if not request.content_type.startswith("multipart/"):
        raise ApiError(400, "Expected a multipart upload")
    reader = await request.multipart()
    uploaded = []
    async for part in reader:
        if not part.filename:
            continue
        target = await asyncio.to_thread(
            files.upload_target, directory, part.filename, overwrite
        )
        fd, temp_name = await asyncio.to_thread(
            tempfile.mkstemp,
            dir=target.parent,
            prefix=f".{target.name}.",
            suffix=".part",
        )
        try:
            with os.fdopen(fd, "wb") as handle:
                while chunk := await part.read_chunk(256 * 1024):
                    await asyncio.to_thread(handle.write, chunk)
            await asyncio.to_thread(os.chmod, temp_name, 0o644)
            await asyncio.to_thread(os.replace, temp_name, target)
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(temp_name)  # noqa: PTH108
            raise
        uploaded.append(str(target))
    if not uploaded:
        raise ApiError(400, "No file received")
    return web.json_response({"uploaded": uploaded})


def _disposition(kind: str, name: str) -> str:
    fallback = name.encode("ascii", "replace").decode().replace('"', "_")
    return f"{kind}; filename=\"{fallback}\"; filename*=UTF-8''{quote(name)}"


@routes.get("/api/files/download")
async def files_download(request: web.Request) -> web.StreamResponse:
    """Download a file, or a directory as a zip archive."""
    files = request.app[KEY_FILES]
    source = await asyncio.to_thread(
        files.download_source, _require(request.query, "path")
    )
    if source.is_file():
        return web.FileResponse(
            source,
            headers={
                "Content-Disposition": _disposition("attachment", source.name),
                "Content-Type": "application/octet-stream",
            },
        )
    with tempfile.TemporaryFile() as archive:
        await asyncio.to_thread(files.zip_directory, source, archive)
        size = archive.tell()
        archive.seek(0)
        response = web.StreamResponse(
            headers={
                "Content-Disposition": _disposition("attachment", f"{source.name}.zip"),
                "Content-Type": "application/zip",
                "Content-Length": str(size),
            }
        )
        await response.prepare(request)
        while chunk := await asyncio.to_thread(archive.read, 256 * 1024):
            await response.write(chunk)
        await response.write_eof()
        return response


@routes.get("/api/files/raw")
async def files_raw(request: web.Request) -> web.StreamResponse:
    """Serve a file inline, used for image previews."""
    files = request.app[KEY_FILES]
    source = await asyncio.to_thread(
        files.download_source, _require(request.query, "path")
    )
    if not source.is_file():
        raise ApiError(400, "Not a file")
    content_type = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
    return web.FileResponse(
        source,
        headers={
            "Content-Type": content_type,
            "Content-Disposition": _disposition("inline", source.name),
            "Content-Security-Policy": RAW_CONTENT_SECURITY_POLICY,
            "Cache-Control": "no-cache",
        },
    )


# --- Git ---------------------------------------------------------------------


def _git(request: web.Request) -> Git:
    if not request.app[KEY_SETTINGS].git:
        raise ApiError(404, "Git integration is disabled")
    return request.app[KEY_GIT]


def _safe_name(value: str, what: str) -> str:
    if value.startswith("-") or any(char.isspace() for char in value):
        raise ApiError(400, f"Invalid {what}")
    return value


@routes.get("/api/git/status")
async def git_status(request: web.Request) -> web.Response:
    """Return the repository status."""
    path = request.app[KEY_FILES].resolve(request.query.get("path"))
    return web.json_response(await _git(request).status(path))


@routes.get("/api/git/diff")
async def git_diff(request: web.Request) -> web.Response:
    """Return a unified diff of a file or the whole repository."""
    raw_path = request.query.get("path")
    path = request.app[KEY_FILES].resolve(raw_path)
    diff = await _git(request).diff(
        path, staged=_flag(request.query.get("staged")), whole=not raw_path
    )
    return web.json_response({"diff": diff})


@routes.get("/api/git/show")
async def git_show(request: web.Request) -> web.Response:
    """Return the committed version of a file."""
    path = request.app[KEY_FILES].resolve(_require(request.query, "path"))
    content = await _git(request).show(path, request.query.get("ref", "HEAD"))
    return web.json_response({"content": content, "tracked": content is not None})


@routes.get("/api/git/log")
async def git_log(request: web.Request) -> web.Response:
    """Return recent commits."""
    path = request.app[KEY_FILES].resolve(request.query.get("path"))
    try:
        limit = min(int(request.query.get("limit", 50)), 500)
    except ValueError as err:
        raise ApiError(400, "Invalid limit") from err
    return web.json_response({"commits": await _git(request).log(path, limit)})


@routes.post("/api/git/{action}")
async def git_action(request: web.Request) -> web.Response:
    """Run a state changing git command."""
    git = _git(request)
    files = request.app[KEY_FILES]
    data = await _body(request)
    action = request.match_info["action"]
    path = files.resolve(data.get("path"))

    if action == "init":
        if not path.is_dir():
            raise ApiError(400, "Not a directory")
        _, out, err = await git.run(path, "init")
        return web.json_response({"ok": True, "output": out + err})

    root = await git.require_root(path)
    selected = [str(files.resolve(item)) for item in data.get("files") or []]
    config: dict[str, str] = {}
    args: list[str]

    if action == "stage":
        args = ["add", "--", *selected] if selected else ["add", "--all"]
    elif action == "unstage":
        args = ["reset", "-q", "--", *selected] if selected else ["reset", "-q"]
    elif action == "discard":
        if not selected:
            raise ApiError(400, "Missing parameter: files")
        args = ["checkout", "--", *selected]
    elif action == "commit":
        message = _require(data, "message")
        if data.get("name"):
            config["user.name"] = str(data["name"])
        if data.get("email"):
            config["user.email"] = str(data["email"])
        if _flag(data.get("all")):
            await git.run(root, "add", "--all")
        args = ["commit", "-m", message]
    elif action == "checkout":
        args = ["switch", _safe_name(_require(data, "branch"), "branch name")]
    elif action == "branch":
        args = ["switch", "-c", _safe_name(_require(data, "branch"), "branch name")]
    elif action == "push":
        status = await git.status(root)
        args = ["push"]
        if not status["upstream"]:
            remote = data.get("remote") or (status["remotes"] or [None])[0]
            if not remote or not status["branch"]:
                raise ApiError(400, "No remote configured to push to")
            args += ["--set-upstream", _safe_name(remote, "remote"), status["branch"]]
    elif action == "pull":
        args = ["pull", "--ff-only"]
    elif action == "stash":
        args = ["stash", "push", "--include-untracked"]
        if data.get("message"):
            args += ["-m", str(data["message"])]
    elif action == "stash_pop":
        args = ["stash", "pop"]
    else:
        raise ApiError(404, "Unknown git action")

    _, out, err = await git.run(root, *args, config=config)
    return web.json_response({"ok": True, "output": (out + err).strip()})


# --- Home Assistant ----------------------------------------------------------


@routes.get("/api/hass/bootstrap")
async def hass_bootstrap(request: web.Request) -> web.Response:
    """Return entities, services and events of Home Assistant."""
    return web.json_response(await request.app[KEY_HASS].bootstrap())


@routes.post("/api/hass/service")
async def hass_service(request: web.Request) -> web.Response:
    """Call a Home Assistant service."""
    data = await _body(request)
    service_data = data.get("data")
    if service_data is not None and not isinstance(service_data, dict):
        raise ApiError(400, "Service data must be an object")
    result = await request.app[KEY_HASS].call_service(
        _require(data, "domain"), _require(data, "service"), service_data
    )
    return web.json_response({"ok": True, "result": result})


@routes.post("/api/hass/check_config")
async def hass_check_config(request: web.Request) -> web.Response:
    """Let Home Assistant validate its configuration."""
    hass = request.app[KEY_HASS]
    result = await hass.request("POST", "config/core/check_config")
    return web.json_response(
        {
            "valid": result.get("result") == "valid",
            "errors": result.get("errors"),
            "warnings": result.get("warnings"),
        }
    )


@routes.post("/api/hass/template")
async def hass_template(request: web.Request) -> web.Response:
    """Render a template."""
    data = await _body(request)
    template = data.get("template")
    if not isinstance(template, str):
        raise ApiError(400, "Missing parameter: template")
    try:
        result = await request.app[KEY_HASS].request(
            "POST", "template", json={"template": template}
        )
    except ApiError as err:
        # Template errors are an expected outcome, not a failure of the API
        message = json.loads(err.text or "{}").get("error", "")
        return web.json_response({"ok": False, "error": message})
    return web.json_response({"ok": True, "result": result})


@routes.get("/api/hass/events")
async def hass_events(request: web.Request) -> web.WebSocketResponse:
    """Stream events of the Home Assistant event bus."""
    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(request)
    await request.app[KEY_HASS].relay_events(
        ws, request.query.get("event_type") or None
    )
    await ws.close()
    return ws


# --- Command execution -------------------------------------------------------


@routes.get("/api/exec")
async def exec_command(request: web.Request) -> web.WebSocketResponse:
    """Run shell commands and stream their output over a WebSocket."""
    settings = request.app[KEY_SETTINGS]
    if not settings.exec_enabled:
        raise ApiError(403, "Command execution is disabled")
    files = request.app[KEY_FILES]
    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(request)
    process: asyncio.subprocess.Process | None = None
    runner: asyncio.Task | None = None

    def kill() -> None:
        if process is not None and process.returncode is None:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGKILL)

    async def pump(stream: asyncio.StreamReader, kind: str) -> None:
        decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        while chunk := await stream.read(8192):
            text = decoder.decode(chunk)
            if text:
                await ws.send_json({"type": kind, "data": text})

    async def run(command: str, cwd: Path, timeout: float | None) -> None:
        nonlocal process
        _LOGGER.info("Executing command for %s: %s", _client_ip(request), command)
        try:
            process = await asyncio.create_subprocess_shell(
                command,
                cwd=cwd,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                start_new_session=True,
            )
        except OSError as err:
            await ws.send_json({"type": "exit", "code": None, "error": str(err)})
            return
        await ws.send_json({"type": "start", "pid": process.pid})
        timed_out = False
        work = asyncio.gather(
            pump(process.stdout, "stdout"),
            pump(process.stderr, "stderr"),
            process.wait(),
        )
        try:
            await asyncio.wait_for(work, timeout or None)
        except TimeoutError:
            timed_out = True
            kill()
            await process.wait()
        except ConnectionError:
            kill()
            return
        await ws.send_json(
            {"type": "exit", "code": process.returncode, "timed_out": timed_out}
        )

    try:
        async for message in ws:
            if message.type != web.WSMsgType.TEXT:
                continue
            try:
                data = json.loads(message.data)
            except json.JSONDecodeError:
                continue
            if data.get("type") == "run" and (runner is None or runner.done()):
                command = str(data.get("command") or "").strip()
                if not command:
                    continue
                try:
                    cwd = files.resolve(data.get("cwd"))
                except ApiError:
                    cwd = settings.basepath
                if not cwd.is_dir():
                    cwd = settings.basepath
                try:
                    timeout = float(data.get("timeout") or 0)
                except (TypeError, ValueError):
                    timeout = 0
                runner = asyncio.create_task(run(command, cwd, timeout))
            elif data.get("type") == "kill":
                kill()
    finally:
        kill()
        if runner is not None:
            runner.cancel()
            await asyncio.gather(runner, return_exceptions=True)
    return ws


# --- Network access ----------------------------------------------------------


@routes.get("/api/terminal")
async def terminal(request: web.Request) -> web.WebSocketResponse:
    """Attach the browser to an interactive shell.

    Binary messages carry the terminal input and output, text messages carry
    JSON control messages.
    """
    settings = request.app[KEY_SETTINGS]
    if not settings.exec_enabled:
        raise ApiError(403, "Command execution is disabled")
    try:
        cwd = request.app[KEY_FILES].resolve(request.query.get("path"))
    except ApiError:
        cwd = settings.basepath
    if not cwd.is_dir():
        cwd = settings.basepath

    def _size(name: str, fallback: int) -> int:
        try:
            return int(request.query.get(name, fallback))
        except ValueError:
            return fallback

    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(request)
    session = Terminal(settings.shell or default_shell(), cwd)
    _LOGGER.info("Opening terminal for %s", _client_ip(request))
    try:
        await session.start(_size("cols", 80), _size("rows", 24))
    except OSError as err:
        await ws.send_json({"type": "exit", "code": None, "error": str(err)})
        await ws.close()
        return ws

    async def forward() -> None:
        while (chunk := await session.output.get()) is not None:
            await ws.send_bytes(chunk)
            session.drained()
        assert session.process is not None  # noqa: S101
        await ws.send_json({"type": "exit", "code": await session.process.wait()})
        await ws.close()

    forwarder = asyncio.create_task(forward())
    try:
        async for message in ws:
            if message.type == web.WSMsgType.BINARY:
                session.write(message.data)
            elif message.type == web.WSMsgType.TEXT:
                try:
                    data = json.loads(message.data)
                    if data.get("type") == "resize":
                        session.resize(int(data["cols"]), int(data["rows"]))
                except (ValueError, KeyError, TypeError, AttributeError):
                    continue
    finally:
        forwarder.cancel()
        with contextlib.suppress(asyncio.CancelledError, ConnectionError):
            await forwarder
        await session.close()
    return ws


@routes.get("/api/health")
async def health(_: web.Request) -> web.Response:
    """Answer health checks without touching files or Home Assistant."""
    return web.Response(text="ok")


@routes.get("/api/netstat")
async def netstat(request: web.Request) -> web.Response:
    """Return the current access lists."""
    security = request.app[KEY_SECURITY]
    return web.json_response(
        {
            "allowed_networks": security.allowed_networks,
            "banned_ips": sorted(security.banned_ips),
            "client_ip": _client_ip(request),
        }
    )


@routes.post("/api/allowed_networks")
async def allowed_networks(request: web.Request) -> web.Response:
    """Add or remove an allowed network at runtime."""
    security = request.app[KEY_SECURITY]
    data = await _body(request)
    network = _require(data, "network")
    try:
        ipaddress.ip_network(network, strict=False)
    except ValueError as err:
        raise ApiError(400, "Invalid network") from err
    if data.get("method") == "remove":
        if network in security.allowed_networks:
            security.allowed_networks.remove(network)
    elif network not in security.allowed_networks:
        security.allowed_networks.append(network)
    return web.json_response(
        {"error": False, "allowed_networks": security.allowed_networks}
    )


@routes.post("/api/banned_ips")
async def banned_ips(request: web.Request) -> web.Response:
    """Ban or unban an IP address at runtime."""
    security = request.app[KEY_SECURITY]
    data = await _body(request)
    address = _require(data, "ip")
    try:
        ipaddress.ip_address(address)
    except ValueError as err:
        raise ApiError(400, "Invalid IP address") from err
    if data.get("method") == "unban":
        security.banned_ips.discard(address)
    else:
        if address == _client_ip(request):
            raise ApiError(400, "Refusing to ban your own address")
        security.banned_ips.add(address)
    return web.json_response(
        {"error": False, "banned_ips": sorted(security.banned_ips)}
    )


# --- Frontend ----------------------------------------------------------------


@routes.get("/")
async def index(request: web.Request) -> web.StreamResponse:
    """Serve the single page application."""
    page = STATIC_DIR / "index.html"
    if not page.is_file():
        return web.Response(text=NO_FRONTEND, status=503)
    return web.FileResponse(
        page,
        headers={
            "Cache-Control": "no-cache",
            "Content-Security-Policy": CONTENT_SECURITY_POLICY,
        },
    )


@routes.get("/{filename:[^/]+\\.[A-Za-z0-9]+}")
async def root_file(request: web.Request) -> web.StreamResponse:
    """Serve top level static files such as the favicon."""
    name = request.match_info["filename"]
    target = STATIC_DIR / name
    if name.startswith(".") or not target.is_file():
        raise web.HTTPNotFound
    return web.FileResponse(target, headers={"Cache-Control": "no-cache"})


@web.middleware
async def error_middleware(request: web.Request, handler: Any) -> web.StreamResponse:
    """Turn unexpected errors of API handlers into JSON responses."""
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except OSError as err:
        if not request.path.startswith("/api/"):
            raise
        _LOGGER.warning("%s %s failed: %s", request.method, request.path, err)
        raise ApiError(500, err.strerror or str(err)) from err


def create_app(settings: Settings) -> web.Application:
    """Create the application."""
    security = Security(settings)
    hass = HomeAssistant(settings)
    security.notify = hass.notify

    app = web.Application(
        middlewares=[create_middleware(security), error_middleware],
        client_max_size=MAX_BODY_SIZE,
    )
    app[KEY_SETTINGS] = settings
    app[KEY_SECURITY] = security
    app[KEY_FILES] = FileManager(settings)
    app[KEY_GIT] = Git()
    app[KEY_HASS] = hass
    app.add_routes(routes)
    assets = STATIC_DIR / "assets"
    if assets.is_dir():
        app.router.add_static("/assets", assets, append_version=False)

    async def on_response_prepare(
        request: web.Request, response: web.StreamResponse
    ) -> None:
        if request.path.startswith("/assets/"):
            # File names contain a content hash
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        elif request.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")

    async def on_startup(_: web.Application) -> None:
        problems = password_problems(settings.password, settings.username)
        if problems:
            message = "The configured password is weak: " + "; ".join(problems)
            _LOGGER.warning(message)
            hass.notify("Workbench", message)
        if not settings.auth_enabled and not settings.allowed_networks:
            _LOGGER.warning(
                "No authentication and no ALLOWED_NETWORKS configured: anyone who "
                "can reach this port can modify files%s",
                " and run commands" if settings.exec_enabled else "",
            )

    async def on_cleanup(_: web.Application) -> None:
        await hass.close()

    app.on_response_prepare.append(on_response_prepare)
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app
