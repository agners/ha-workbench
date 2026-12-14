"""Command line entry point."""

from __future__ import annotations

import argparse
import getpass
import logging
import ssl
import sys

from aiohttp import web

from . import __version__
from .app import create_app
from .security import hash_password
from .settings import SettingsError, load_settings

_LOGGER = logging.getLogger(__name__)


def build_parser() -> argparse.ArgumentParser:
    """Create the argument parser."""
    parser = argparse.ArgumentParser(
        prog="ha-workbench",
        description="Web based file editor for Home Assistant configuration",
    )
    parser.add_argument(
        "settings", nargs="?", help="Path to a JSON settings file (settings.conf)"
    )
    parser.add_argument("--version", action="version", version=__version__)
    parser.add_argument("-l", "--listen", dest="listen_ip", help="Address to listen on")
    parser.add_argument("-p", "--port", type=int, help="Port to listen on")
    parser.add_argument("-b", "--basepath", help="Directory to serve")
    enforce = parser.add_mutually_exclusive_group()
    enforce.add_argument(
        "-e",
        "--enforce",
        dest="enforce_basepath",
        action="store_const",
        const=True,
        help="Lock the workbench into the base path (default)",
    )
    enforce.add_argument(
        "--no-enforce",
        dest="enforce_basepath",
        action="store_const",
        const=False,
        help="Allow access to the whole file system",
    )
    parser.add_argument(
        "-s",
        "--standalone",
        action="store_const",
        const=True,
        help="Disable the Home Assistant integration",
    )
    parser.add_argument("-a", "--hass-api", help="URL of the Home Assistant REST API")
    parser.add_argument("-t", "--hass-token", help="Long-lived access token")
    parser.add_argument("-U", "--username", help="Username required to log in")
    parser.add_argument("-P", "--password", help="Password required to log in")
    parser.add_argument(
        "-g",
        "--git",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Enable the Git integration",
    )
    parser.add_argument(
        "--exec",
        dest="exec_enabled",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Allow running shell commands from the UI",
    )
    parser.add_argument(
        "-d",
        "--dirsfirst",
        dest="dirs_first",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="List directories before files",
    )
    parser.add_argument(
        "-H",
        "--hidehidden",
        dest="hide_hidden",
        action="store_const",
        const=True,
        help="Do not show hidden files",
    )
    parser.add_argument(
        "--hash-password",
        action="store_true",
        help="Prompt for a password and print its hash for the PASSWORD setting",
    )
    return parser


def main(argv: list[str] | None = None) -> None:
    """Run the workbench."""
    args = build_parser().parse_args(argv)
    if args.hash_password:
        print(hash_password(getpass.getpass("Password: ")))
        return
    del args.hash_password

    logging.basicConfig(
        stream=sys.stdout,
        level=logging.INFO,
        format="%(asctime)s %(levelname)s (%(name)s) %(message)s",
    )
    try:
        settings = load_settings(args)
    except SettingsError as err:
        _LOGGER.error("%s", err)
        sys.exit(2)
    logging.getLogger().setLevel(settings.loglevel.upper())

    if not settings.basepath.is_dir():
        _LOGGER.error("Base path %s is not a directory", settings.basepath)
        sys.exit(1)

    ssl_context = None
    if settings.ssl_certificate:
        ssl_context = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ssl_context.load_cert_chain(settings.ssl_certificate, settings.ssl_key)

    _LOGGER.info(
        "Workbench %s serving %s on %s://%s:%d",
        __version__,
        settings.basepath,
        "https" if ssl_context else "http",
        settings.listen_ip,
        settings.port,
    )
    web.run_app(
        create_app(settings),
        host=settings.listen_ip,
        port=settings.port,
        ssl_context=ssl_context,
        print=None,
        access_log=None,
    )


if __name__ == "__main__":
    main()
