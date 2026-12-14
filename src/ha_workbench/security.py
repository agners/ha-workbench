"""Access control: IP filtering, sesame, authentication and CSRF protection."""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import hmac
import ipaddress
import logging
import secrets
import socket
import struct
import time
from collections.abc import Awaitable, Callable
from urllib.parse import urlsplit

from aiohttp import web

from .errors import ApiError
from .settings import Settings

_LOGGER = logging.getLogger(__name__)

SESSION_COOKIE = "hc_session"
SESSION_LIFETIME = 7 * 24 * 3600
SCRYPT_PARAMS = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}
# Reachable without a login: the app shell and the endpoints used to log in
_PUBLIC_API = {"/api/auth/status", "/api/auth/login", "/api/health"}
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

Handler = Callable[[web.Request], Awaitable[web.StreamResponse]]


def hash_password(password: str) -> str:
    """Return a salted scrypt hash usable as the PASSWORD setting."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **SCRYPT_PARAMS)
    return f"{{scrypt}}{salt.hex()}${digest.hex()}"


def verify_password(candidate: str, stored: str) -> bool:
    """Check a password against a plain, ``{sha256}`` or ``{scrypt}`` value."""
    if stored.startswith("{scrypt}"):
        try:
            salt_hex, digest_hex = stored[len("{scrypt}") :].split("$", 1)
            salt, expected = bytes.fromhex(salt_hex), bytes.fromhex(digest_hex)
        except ValueError:
            return False
        actual = hashlib.scrypt(candidate.encode(), salt=salt, **SCRYPT_PARAMS)
        return hmac.compare_digest(actual, expected)
    if stored.startswith("{sha256}"):
        actual_hex = hashlib.sha256(candidate.encode()).hexdigest()
        return hmac.compare_digest(actual_hex, stored[len("{sha256}") :])
    return hmac.compare_digest(candidate.encode(), stored.encode())


def password_problems(password: str | None, username: str | None) -> list[str]:
    """Return reasons why the configured password is weak."""
    if not password or password.startswith(("{sha256}", "{scrypt}")):
        return []
    problems = []
    if len(password) < 8:
        problems.append("it is shorter than 8 characters")
    if username and password.lower() == username.lower():
        problems.append("it is identical to the username")
    if password.isdigit() or password.isalpha():
        problems.append("it only consists of digits or only of letters")
    return problems


def totp_now(secret: str, at: float | None = None, step: int = 30) -> str:
    """Return the RFC 6238 TOTP code for a base32 secret."""
    padded = secret.strip().replace(" ", "").upper()
    padded += "=" * (-len(padded) % 8)
    key = base64.b32decode(padded)
    counter = int((time.time() if at is None else at) // step)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{code % 1_000_000:06d}"


class Security:
    """Runtime access control state."""

    def __init__(self, settings: Settings) -> None:
        """Initialize from the settings."""
        self.settings = settings
        self.allowed_networks: list[str] = list(settings.allowed_networks)
        self.banned_ips: set[str] = set(settings.banned_ips)
        self._failed_logins: dict[str, int] = {}
        self._sessions: dict[str, float] = {}
        self._trusted = [
            ipaddress.ip_network(net, strict=False) for net in settings.trusted_proxies
        ]
        # Called with (title, message) when something noteworthy happens
        self.notify: Callable[[str, str], None] = lambda title, message: None

    def client_ip(self, request: web.Request) -> str:
        """Return the client address, honoring trusted reverse proxies."""
        peer = (
            request.transport.get_extra_info("peername") if request.transport else None
        )
        address = peer[0] if peer else (request.remote or "")
        address = address.split("%", 1)[0]
        if not self._trusted or not _in_networks(address, self._trusted):
            return address
        forwarded = request.headers.get("X-Forwarded-For", "")
        # The right-most entry not added by a trusted proxy is the client
        for candidate in reversed([part.strip() for part in forwarded.split(",")]):
            if candidate and not _in_networks(candidate, self._trusted):
                return candidate
        return address

    async def is_allowed(self, address: str) -> bool:
        """Check the address against the ban list and allowed networks."""
        if address in self.banned_ips:
            return False
        if not self.allowed_networks:
            return True
        networks = [
            ipaddress.ip_network(net, strict=False) for net in self.allowed_networks
        ]
        if _in_networks(address, networks):
            return True
        for domain in self.settings.allowed_domains:
            try:
                infos = await asyncio.get_running_loop().getaddrinfo(domain, None)
            except OSError as err:
                _LOGGER.warning("Unable to look up %s: %s", domain, err)
                continue
            if any(
                info[0] in (socket.AF_INET, socket.AF_INET6) and info[4][0] == address
                for info in infos
            ):
                return True
        return False

    def is_sesame(self, token: str) -> bool:
        """Check if a path segment is a valid sesame token."""
        if not token:
            return False
        static = self.settings.sesame
        if static and hmac.compare_digest(token.encode(), str(static).encode()):
            return True
        if self.settings.sesame_totp_secret:
            try:
                current = totp_now(self.settings.sesame_totp_secret)
            except (binascii.Error, ValueError) as err:
                _LOGGER.warning("Invalid SESAME_TOTP_SECRET: %s", err)
                return False
            return hmac.compare_digest(token.encode(), current.encode())
        return False

    def open_sesame(self, address: str) -> None:
        """Unban an address and add it to the allowed networks."""
        self.banned_ips.discard(address)
        self._failed_logins.pop(address, None)
        if self.allowed_networks and address not in self.allowed_networks:
            self.allowed_networks.append(address)
        _LOGGER.info("Sesame used by %s", address)
        self.notify("Workbench", f"Sesame token has been used by {address}")

    def check_credentials(self, username: str, password: str) -> bool:
        """Verify a username and password."""
        expected_user = self.settings.username or ""
        user_ok = hmac.compare_digest(username.encode(), expected_user.encode())
        password_ok = verify_password(password, self.settings.password or "")
        return user_ok and password_ok

    def login_failed(self, address: str) -> None:
        """Count a failed login and ban the address at the limit."""
        _LOGGER.warning("Failed login attempt from %s", address)
        limit = self.settings.banlimit
        if not limit:
            return
        count = self._failed_logins.get(address, 0) + 1
        self._failed_logins[address] = count
        if count >= limit:
            _LOGGER.warning("Banning %s after %d failed logins", address, count)
            self.banned_ips.add(address)
            self.notify(
                "Workbench", f"{address} was banned after {count} failed logins"
            )

    def login_succeeded(self, address: str) -> None:
        """Reset the failed login counter."""
        self._failed_logins.pop(address, None)

    def create_session(self) -> str:
        """Create a session and return its token."""
        now = time.monotonic()
        for token in [t for t, expires in self._sessions.items() if expires < now]:
            del self._sessions[token]
        token = secrets.token_urlsafe(32)
        self._sessions[token] = now + SESSION_LIFETIME
        return token

    def drop_session(self, token: str | None) -> None:
        """Invalidate a session."""
        if token:
            self._sessions.pop(token, None)

    def is_authenticated(self, request: web.Request) -> bool:
        """Check the session cookie or HTTP basic credentials of a request."""
        if not self.settings.auth_enabled:
            return True
        token = request.cookies.get(SESSION_COOKIE)
        expires = self._sessions.get(token) if token else None
        if expires and expires > time.monotonic():
            return True
        header = request.headers.get("Authorization", "")
        scheme, _, value = header.partition(" ")
        if scheme.lower() != "basic":
            return False
        try:
            decoded = base64.b64decode(value).decode()
        except (binascii.Error, UnicodeDecodeError):
            return False
        username, _, password = decoded.partition(":")
        address = self.client_ip(request)
        if self.check_credentials(username, password):
            self.login_succeeded(address)
            return True
        self.login_failed(address)
        return False


def _in_networks(address: str, networks: list) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return any(ip.version == net.version and ip in net for net in networks)


def _same_origin(request: web.Request) -> bool:
    """Reject browser requests which originate from another site."""
    origin = request.headers.get("Origin")
    if origin is None:
        # Not a cross-origin browser request; browsers always send Origin for
        # unsafe methods and WebSocket handshakes.
        return request.headers.get("Sec-Fetch-Site") not in ("cross-site",)
    host = urlsplit(origin).netloc.lower()
    if not host:
        return False
    candidates = {request.headers.get("Host", "").lower()}
    for value in request.headers.get("X-Forwarded-Host", "").split(","):
        candidates.add(value.strip().lower())
    candidates.discard("")
    return host in candidates


SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


def create_middleware(security: Security) -> Callable:
    """Create the middleware enforcing all access policies."""
    settings = security.settings

    @web.middleware
    async def middleware(request: web.Request, handler: Handler) -> web.StreamResponse:
        address = security.client_ip(request)

        if (
            settings.verify_hostname
            and settings.verify_hostname not in request.headers.get("Host", "")
        ):
            raise web.HTTPForbidden(text="Forbidden")

        path = request.path
        last_segment = path.rsplit("/", 1)[-1]
        if request.method == "GET" and security.is_sesame(last_segment):
            security.open_sesame(address)
            raise web.HTTPFound("./")

        if not await security.is_allowed(address):
            _LOGGER.warning("Blocked request from %s", address)
            raise web.HTTPForbidden(text="Policy not fulfilled")

        if path.startswith("/api/"):
            is_websocket = request.headers.get("Upgrade", "").lower() == "websocket"
            if (
                request.method not in _SAFE_METHODS or is_websocket
            ) and not _same_origin(request):
                raise ApiError(403, "Cross-origin request rejected")
            if path not in _PUBLIC_API and not security.is_authenticated(request):
                raise ApiError(401, "Authentication required")

        response = await handler(request)
        if not response.prepared:
            for name, value in SECURITY_HEADERS.items():
                response.headers.setdefault(name, value)
        return response

    return middleware
