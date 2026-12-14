"""Settings handling.

Settings are merged from, in increasing priority: defaults, a JSON settings
file, environment variables and command line arguments. The key names of the
original hass-configurator are accepted so an existing ``settings.conf`` keeps
working.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import logging
import os
import shutil
from dataclasses import dataclass, field, fields
from pathlib import Path
from typing import Any

_LOGGER = logging.getLogger(__name__)

DEFAULT_ENV_PREFIX = "HC_"
DEFAULT_NOTIFY_SERVICE = "persistent_notification.create"
SUPERVISOR_API = "http://supervisor/core/api/"
SUPERVISOR_WS_API = "ws://supervisor/core/websocket"


class SettingsError(Exception):
    """The settings can not be loaded."""


_LIST_KEYS = {
    "allowed_networks",
    "allowed_domains",
    "banned_ips",
    "ignore_pattern",
    "trusted_proxies",
}
# Legacy or alternative key names mapped to the canonical setting
_ALIASES = {
    "listenip": "listen_ip",
    "listenport": "port",
    "hass_api_password": "hass_token",
    "dirsfirst": "dirs_first",
    "hidehidden": "hide_hidden",
}


@dataclass
class Settings:
    """Runtime settings of the workbench."""

    listen_ip: str = "0.0.0.0"  # noqa: S104
    port: int = 3218
    basepath: Path = field(default_factory=Path.cwd)
    enforce_basepath: bool = True
    ssl_certificate: str | None = None
    ssl_key: str | None = None
    hass_api: str | None = "http://127.0.0.1:8123/api/"
    hass_ws_api: str | None = None
    hass_token: str | None = None
    hass_api_socket: str | None = None
    ignore_ssl: bool = False
    username: str | None = None
    password: str | None = None
    allowed_networks: list[str] = field(default_factory=list)
    allowed_domains: list[str] = field(default_factory=list)
    banned_ips: list[str] = field(default_factory=list)
    banlimit: int = 0
    trusted_proxies: list[str] = field(default_factory=list)
    git: bool = True
    ignore_pattern: list[str] = field(default_factory=list)
    dirs_first: bool = True
    hide_hidden: bool = False
    sesame: str | None = None
    sesame_totp_secret: str | None = None
    verify_hostname: str | None = None
    notify_service: str | None = DEFAULT_NOTIFY_SERVICE
    exec_enabled: bool = True
    shell: str | None = None
    max_file_size: int = 10 * 1024 * 1024
    loglevel: str = "info"

    @property
    def auth_enabled(self) -> bool:
        """Return if a login is required."""
        return bool(self.username and self.password)

    @property
    def hass_enabled(self) -> bool:
        """Return if the Home Assistant integration is enabled."""
        return bool(self.hass_api)

    @property
    def ws_api(self) -> str | None:
        """Return the URL of the Home Assistant WebSocket API."""
        if self.hass_ws_api:
            return self.hass_ws_api
        if not self.hass_api:
            return None
        base = self.hass_api.rstrip("/")
        scheme, _, rest = base.partition("://")
        return f"{'wss' if scheme == 'https' else 'ws'}://{rest}/websocket"


def _convert_env(key: str, value: str) -> Any:
    """Convert the string value of an environment variable."""
    if key in _LIST_KEYS:
        return [item.strip() for item in value.split(",") if item.strip()]
    lowered = value.lower()
    if lowered in ("true", "false"):
        return lowered == "true"
    if lowered in ("none", "null", ""):
        return None
    return value


def _normalize(raw: dict[str, Any]) -> dict[str, Any]:
    """Lowercase keys and resolve aliases."""
    result: dict[str, Any] = {}
    for key, value in raw.items():
        name = key.lower()
        result[_ALIASES.get(name, name)] = value
    return result


def _valid_networks(values: list[Any], name: str, *, network: bool) -> list[str]:
    """Drop entries that are not a valid IP address or network."""
    valid: list[str] = []
    for value in values:
        try:
            if network:
                ipaddress.ip_network(str(value), strict=False)
            else:
                ipaddress.ip_address(str(value))
        except ValueError:
            _LOGGER.warning("Ignoring invalid entry in %s: %s", name, value)
            continue
        valid.append(str(value))
    return valid


def _coerce(name: str, kind: Any, value: Any) -> Any:
    """Coerce a raw value into the type of the setting."""
    if name in _LIST_KEYS:
        if value is None:
            return []
        if isinstance(value, str):
            value = [item.strip() for item in value.split(",")]
        return [str(item) for item in value if item]
    if kind == "bool":
        if isinstance(value, str):
            return value.lower() in ("1", "true", "yes", "on")
        return bool(value)
    if kind == "int":
        return int(value or 0)
    if kind == "Path":
        return Path(value).expanduser() if value else Path.cwd()
    if value is None:
        return None
    return str(value)


def load_settings(
    args: argparse.Namespace | None = None,
    environ: dict[str, str] | None = None,
) -> Settings:
    """Build the settings from file, environment and command line."""
    environ = dict(os.environ if environ is None else environ)
    raw: dict[str, Any] = {}

    settings_file = getattr(args, "settings", None)
    if settings_file:
        try:
            content = json.loads(Path(settings_file).read_text(encoding="utf-8"))
        except (OSError, ValueError) as err:
            # Falling back to the defaults would silently drop PASSWORD or SSL
            raise SettingsError(
                f"Unable to load settings from {settings_file}: {err}"
            ) from err
        if not isinstance(content, dict):
            raise SettingsError(f"Settings file {settings_file} is not a JSON object")
        raw.update(_normalize(content))

    prefix = str(raw.get("env_prefix") or DEFAULT_ENV_PREFIX)
    for key, value in environ.items():
        if not key.startswith(prefix):
            continue
        name = key[len(prefix) :].lower()
        name = _ALIASES.get(name, name)
        raw[name] = _convert_env(name, value)

    if args is not None:
        cli = {
            key: value
            for key, value in vars(args).items()
            if value is not None and key != "settings"
        }
        if cli.pop("standalone", False):
            cli["hass_api"] = None
        raw.update(cli)

    # CREDENTIALS is the deprecated "user:password" form
    credentials = raw.get("credentials")
    if credentials and not (raw.get("username") and raw.get("password")):
        raw["username"], _, raw["password"] = str(credentials).partition(":")

    settings = Settings()
    for item in fields(Settings):
        if item.name not in raw:
            continue
        try:
            setattr(settings, item.name, _coerce(item.name, item.type, raw[item.name]))
        except (TypeError, ValueError) as err:
            _LOGGER.warning("Invalid value for %s: %s", item.name.upper(), err)

    settings.basepath = Path(os.path.abspath(settings.basepath))  # noqa: PTH100
    settings.allowed_networks = _valid_networks(
        settings.allowed_networks, "ALLOWED_NETWORKS", network=True
    )
    settings.trusted_proxies = _valid_networks(
        settings.trusted_proxies, "TRUSTED_PROXIES", network=True
    )
    settings.banned_ips = _valid_networks(
        settings.banned_ips, "BANNED_IPS", network=False
    )
    if settings.password and settings.password.lower().startswith("{sha256}"):
        settings.password = settings.password.lower()

    # Running as a Home Assistant app: talk to Core through the Supervisor
    supervisor_token = environ.get("SUPERVISOR_TOKEN")
    supervisor_socket = environ.get("SUPERVISOR_SOCKET")
    explicit_api = any(
        key in raw for key in ("hass_api", "hass_token", "hass_api_socket")
    )
    if not explicit_api and (supervisor_socket or supervisor_token):
        settings.hass_api = SUPERVISOR_API
        settings.hass_ws_api = SUPERVISOR_WS_API
        # The app's own socket identifies it, no token is needed there
        if supervisor_socket and Path(supervisor_socket).is_socket():
            settings.hass_api_socket = supervisor_socket
        else:
            settings.hass_token = supervisor_token

    if settings.hass_api and not settings.hass_api.endswith("/"):
        settings.hass_api += "/"

    if settings.git and shutil.which("git") is None:
        _LOGGER.warning("Git executable not found, disabling the Git integration")
        settings.git = False

    return settings
