"""Client for the Home Assistant REST and WebSocket APIs.

The access token stays on the server: the browser only ever talks to the
workbench, which relays the requests.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import aiohttp
from aiohttp import web

from .errors import ApiError
from .settings import DEFAULT_NOTIFY_SERVICE, Settings

_LOGGER = logging.getLogger(__name__)

REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=30)
LONG_TIMEOUT = aiohttp.ClientTimeout(total=300)


class HomeAssistant:
    """Access to a Home Assistant instance."""

    def __init__(self, settings: Settings) -> None:
        """Initialize the client."""
        self.settings = settings
        self._session: aiohttp.ClientSession | None = None

    @property
    def enabled(self) -> bool:
        """Return if a Home Assistant API is configured."""
        return self.settings.hass_enabled

    @property
    def session(self) -> aiohttp.ClientSession:
        """Return the lazily created HTTP session."""
        if self._session is None or self._session.closed:
            headers = {}
            if self.settings.hass_token:
                headers["Authorization"] = f"Bearer {self.settings.hass_token}"
            connector: aiohttp.BaseConnector
            if self.settings.hass_api_socket:
                # HASS_API then only provides the path, its host is not used
                connector = aiohttp.UnixConnector(path=self.settings.hass_api_socket)
            else:
                connector = aiohttp.TCPConnector(ssl=not self.settings.ignore_ssl)
            self._session = aiohttp.ClientSession(headers=headers, connector=connector)
        return self._session

    async def close(self) -> None:
        """Close the HTTP session."""
        if self._session and not self._session.closed:
            await self._session.close()

    async def request(
        self,
        method: str,
        path: str,
        *,
        json: Any = None,
        params: dict[str, str] | None = None,
        timeout: aiohttp.ClientTimeout = REQUEST_TIMEOUT,
    ) -> Any:
        """Call the REST API and return the decoded response."""
        if not self.enabled:
            raise ApiError(503, "Home Assistant integration is disabled")
        url = f"{self.settings.hass_api}{path}"
        try:
            async with self.session.request(
                method, url, json=json, params=params, timeout=timeout
            ) as response:
                if response.status == 401:
                    raise ApiError(
                        502, "Home Assistant rejected the access token (HASS_TOKEN)"
                    )
                if response.content_type == "application/json":
                    body = await response.json()
                else:
                    body = await response.text()
                if response.status >= 400:
                    message = body.get("message") if isinstance(body, dict) else body
                    raise ApiError(502, f"Home Assistant: {message or response.reason}")
                return body
        except (aiohttp.ClientError, TimeoutError) as err:
            raise ApiError(
                502, f"Unable to reach Home Assistant: {err or type(err).__name__}"
            ) from err

    async def bootstrap(self) -> dict[str, Any]:
        """Collect the data used for insertion helpers and completion."""
        config, states, services, events = await asyncio.gather(
            self.request("GET", "config"),
            self.request("GET", "states"),
            self.request("GET", "services"),
            self.request("GET", "events"),
        )
        entities = sorted(
            (
                {
                    "entity_id": state["entity_id"],
                    "name": state.get("attributes", {}).get("friendly_name")
                    or state["entity_id"],
                    "state": state.get("state"),
                    "icon": state.get("attributes", {}).get("icon"),
                    "device_class": state.get("attributes", {}).get("device_class"),
                    "unit": state.get("attributes", {}).get("unit_of_measurement"),
                }
                for state in states
            ),
            key=lambda item: item["entity_id"],
        )
        service_list = []
        for domain in services:
            for name, info in domain.get("services", {}).items():
                service_list.append(
                    {
                        "service": f"{domain['domain']}.{name}",
                        "name": info.get("name") or name,
                        "description": info.get("description") or "",
                        "fields": {
                            field: {
                                "description": spec.get("description") or "",
                                "required": bool(spec.get("required")),
                                "example": spec.get("example"),
                            }
                            for field, spec in (info.get("fields") or {}).items()
                            if isinstance(spec, dict)
                        },
                        "target": "target" in info,
                    }
                )
        service_list.sort(key=lambda item: item["service"])
        return {
            "version": config.get("version"),
            "location_name": config.get("location_name"),
            "config_dir": config.get("config_dir"),
            "state": config.get("state"),
            "entities": entities,
            "services": service_list,
            "events": sorted(event["event"] for event in events),
        }

    async def call_service(
        self, domain: str, service: str, data: dict[str, Any] | None = None
    ) -> Any:
        """Call a service (action)."""
        return await self.request(
            "POST",
            f"services/{domain}/{service}",
            json=data or {},
            timeout=LONG_TIMEOUT,
        )

    def notify(self, title: str, message: str) -> None:
        """Send a notification through the configured notify service."""
        service = self.settings.notify_service
        if not self.enabled or not service or "." not in service:
            return
        domain, _, name = service.partition(".")
        data = {"title": title, "message": message}
        if service == DEFAULT_NOTIFY_SERVICE:
            data["notification_id"] = "ha_workbench"

        async def _send() -> None:
            try:
                await self.call_service(domain, name, data)
            except ApiError as err:
                _LOGGER.debug("Unable to send notification: %s", err.text)

        task = asyncio.get_running_loop().create_task(_send())
        _TASKS.add(task)
        task.add_done_callback(_TASKS.discard)

    async def relay_events(
        self, client: web.WebSocketResponse, event_type: str | None
    ) -> None:
        """Subscribe to the event bus and forward events to a browser."""
        url = self.settings.ws_api
        if not self.enabled or not url:
            await client.send_json({"type": "error", "message": "Integration disabled"})
            return
        try:
            async with self.session.ws_connect(url, heartbeat=30) as upstream:
                message = await upstream.receive_json(timeout=10)
                if message.get("type") == "auth_required":
                    await upstream.send_json(
                        {"type": "auth", "access_token": self.settings.hass_token or ""}
                    )
                    message = await upstream.receive_json(timeout=10)
                if message.get("type") != "auth_ok":
                    await client.send_json(
                        {
                            "type": "error",
                            "message": "Home Assistant rejected the access token",
                        }
                    )
                    return
                subscribe: dict[str, Any] = {"id": 1, "type": "subscribe_events"}
                if event_type:
                    subscribe["event_type"] = event_type
                await upstream.send_json(subscribe)
                await client.send_json(
                    {"type": "connected", "version": message.get("ha_version")}
                )

                async def _watch_client() -> None:
                    async for _ in client:
                        pass

                async def _forward() -> None:
                    async for upstream_message in upstream:
                        if upstream_message.type != aiohttp.WSMsgType.TEXT:
                            break
                        payload = upstream_message.json()
                        if payload.get("type") == "event":
                            await client.send_json(
                                {"type": "event", "event": payload["event"]}
                            )
                        elif payload.get("type") == "result" and not payload.get(
                            "success"
                        ):
                            error = payload.get("error", {}).get("message", "Failed")
                            await client.send_json({"type": "error", "message": error})
                            break

                # Stop as soon as either side goes away
                tasks = [
                    asyncio.create_task(_watch_client()),
                    asyncio.create_task(_forward()),
                ]
                try:
                    done, _ = await asyncio.wait(
                        tasks, return_when=asyncio.FIRST_COMPLETED
                    )
                    for task in done:
                        task.result()
                finally:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
        except (
            aiohttp.ClientError,
            TimeoutError,
            ConnectionResetError,
            ValueError,
        ) as err:
            if not client.closed:
                reason = str(err) or type(err).__name__
                await client.send_json(
                    {
                        "type": "error",
                        "message": f"Unable to reach Home Assistant: {reason}",
                    }
                )


_TASKS: set[asyncio.Task] = set()
