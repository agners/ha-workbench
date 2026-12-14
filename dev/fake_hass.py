"""A minimal imitation of the Home Assistant API for frontend development.

Run it with ``python dev/fake_hass.py`` and point the workbench at it:

    ha-workbench --basepath <dir> --hass-api http://127.0.0.1:8124/api/ \
        --hass-token dev
"""

from __future__ import annotations

import asyncio
import contextlib
import datetime
import json
import os
import random
from pathlib import Path

from aiohttp import web

ENTITIES = [
    ("sun.sun", "Sun", "above_horizon", None),
    ("light.kitchen", "Kitchen light", "on", None),
    ("light.living_room", "Living room light", "off", None),
    ("light.bedroom", "Bedroom light", "off", None),
    ("switch.coffee_machine", "Coffee machine", "off", None),
    ("sensor.outdoor_temperature", "Outdoor temperature", "7.4", "°C"),
    ("sensor.living_room_humidity", "Living room humidity", "46", "%"),
    ("sensor.energy_today", "Energy today", "12.8", "kWh"),
    ("binary_sensor.front_door", "Front door", "off", None),
    ("binary_sensor.motion_hallway", "Hallway motion", "on", None),
    ("climate.thermostat", "Thermostat", "heat", None),
    ("cover.garage_door", "Garage door", "closed", None),
    ("person.anna", "Anna", "home", None),
    ("zone.home", "Home", "1", None),
    ("media_player.living_room", "Living room speaker", "idle", None),
    ("automation.morning_lights", "Morning lights", "on", None),
    ("script.good_night", "Good night", "off", None),
    ("input_boolean.vacation_mode", "Vacation mode", "off", None),
]

SERVICES = {
    "light": {
        "turn_on": (
            "Turn on",
            "Turns on one or more lights.",
            ["brightness_pct", "color_temp_kelvin"],
        ),
        "turn_off": ("Turn off", "Turns off one or more lights.", ["transition"]),
        "toggle": ("Toggle", "Toggles one or more lights.", []),
    },
    "switch": {
        "turn_on": ("Turn on", "Turns a switch on.", []),
        "turn_off": ("Turn off", "Turns a switch off.", []),
    },
    "notify": {
        "persistent_notification": (
            "Persistent notification",
            "Sends a notification.",
            ["message", "title"],
        ),
    },
    "persistent_notification": {
        "create": ("Create", "Shows a notification.", ["message", "title"])
    },
    "homeassistant": {
        "restart": ("Restart", "Restarts Home Assistant.", []),
        "reload_all": ("Reload all", "Reloads all YAML configuration.", []),
        "reload_core_config": (
            "Reload core configuration",
            "Reloads the core configuration.",
            [],
        ),
    },
    **{
        domain: {
            "reload": ("Reload", f"Reloads {domain} from the YAML configuration.", [])
        }
        for domain in (
            "automation",
            "script",
            "scene",
            "group",
            "template",
            "input_boolean",
            "zone",
        )
    },
    "frontend": {"reload_themes": ("Reload themes", "Reloads themes.", [])},
}

EVENTS = [
    "state_changed",
    "call_service",
    "automation_triggered",
    "homeassistant_start",
    "service_registered",
]


async def config(_: web.Request) -> web.Response:
    return web.json_response(
        {
            "version": "2026.12.0",
            "location_name": "Demo Home",
            "config_dir": "/config",
            "state": "RUNNING",
        }
    )


async def states(_: web.Request) -> web.Response:
    return web.json_response(
        [
            {
                "entity_id": entity_id,
                "state": state,
                "attributes": {
                    "friendly_name": name,
                    **({"unit_of_measurement": unit} if unit else {}),
                },
            }
            for entity_id, name, state, unit in ENTITIES
        ]
    )


async def services(_: web.Request) -> web.Response:
    return web.json_response(
        [
            {
                "domain": domain,
                "services": {
                    name: {
                        "name": title,
                        "description": description,
                        "fields": {
                            field: {"description": field, "example": ""}
                            for field in fields
                        },
                        **({"target": {}} if domain in ("light", "switch") else {}),
                    }
                    for name, (title, description, fields) in items.items()
                },
            }
            for domain, items in SERVICES.items()
        ]
    )


async def events(_: web.Request) -> web.Response:
    return web.json_response(
        [{"event": event, "listener_count": 1} for event in EVENTS]
    )


async def service(request: web.Request) -> web.Response:
    print(
        "Service call:",
        request.match_info["domain"],
        request.match_info["service"],
        await request.text(),
    )
    await asyncio.sleep(0.3)
    return web.json_response([])


async def check_config(_: web.Request) -> web.Response:
    await asyncio.sleep(0.8)
    # Point FAKE_HASS_CHECK at a JSON file to imitate an invalid configuration
    canned = os.environ.get("FAKE_HASS_CHECK")
    if canned and Path(canned).is_file():
        return web.json_response(json.loads(Path(canned).read_text()))
    return web.json_response({"result": "valid", "errors": None, "warnings": None})


async def template(request: web.Request) -> web.Response:
    text = (await request.json())["template"]
    if "{%" in text and "%}" not in text:
        return web.json_response(
            {"message": "TemplateSyntaxError: unexpected end of template"}, status=400
        )
    rendered = text.replace("{{ states | count }}", str(len(ENTITIES)))
    for entity_id, _, state, _ in ENTITIES:
        rendered = rendered.replace(f"{{{{ states('{entity_id}') }}}}", state)
    return web.Response(text=rendered)


async def websocket(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse()
    await ws.prepare(request)
    await ws.send_json({"type": "auth_required", "ha_version": "2026.12.0"})
    await ws.receive_json()
    await ws.send_json({"type": "auth_ok", "ha_version": "2026.12.0"})
    subscription = await ws.receive_json()
    await ws.send_json({"id": subscription["id"], "type": "result", "success": True})

    async def produce() -> None:
        while True:
            await asyncio.sleep(random.uniform(0.5, 2.5))
            entity_id, name, state, _ = random.choice(ENTITIES)
            await ws.send_json(
                {
                    "id": subscription["id"],
                    "type": "event",
                    "event": {
                        "event_type": subscription.get("event_type", "state_changed"),
                        "data": {
                            "entity_id": entity_id,
                            "new_state": {
                                "state": state,
                                "attributes": {"friendly_name": name},
                            },
                        },
                        "origin": "LOCAL",
                        "time_fired": datetime.datetime.now(datetime.UTC).isoformat(),
                    },
                }
            )

    task = asyncio.create_task(produce())
    try:
        async for _ in ws:
            pass
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, ConnectionError):
            await task
    return ws


def main() -> None:
    app = web.Application()
    app.router.add_get("/api/config", config)
    app.router.add_get("/api/states", states)
    app.router.add_get("/api/services", services)
    app.router.add_get("/api/events", events)
    app.router.add_post("/api/services/{domain}/{service}", service)
    app.router.add_post("/api/config/core/check_config", check_config)
    app.router.add_post("/api/template", template)
    app.router.add_get("/api/websocket", websocket)
    web.run_app(app, host="127.0.0.1", port=8124)


if __name__ == "__main__":
    main()
