"""Error types shared by the API handlers."""

from __future__ import annotations

import json
from typing import Any

from aiohttp import web


class ApiError(web.HTTPException):
    """An error reported to the client as a JSON body."""

    def __init__(self, status: int, message: str, **extra: Any) -> None:
        """Create the error response."""
        self.status_code = status
        super().__init__(
            text=json.dumps({"error": message, **extra}),
            content_type="application/json",
        )
