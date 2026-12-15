"""Service Bearer check shared by the internal routes."""

import re
from hmac import compare_digest

from flask import Response, current_app, jsonify, request

BEARER_TOKEN = re.compile(r"[A-Za-z0-9._~+/-]+=*")


def _error(code: str, status: int) -> Response:
    response = jsonify({"error": code})
    response.status_code = status
    return response


def require_service_token() -> Response | None:
    """Stop the request unless it carries the configured service token."""
    configured = current_app.config.get("ATEMPO_SQLITE_SERVICE_TOKEN")
    if not isinstance(configured, str) or not BEARER_TOKEN.fullmatch(configured):
        return _error("service_unavailable", 503)

    scheme, _, credential = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not compare_digest(
        credential.lstrip(" ").encode(), configured.encode()
    ):
        response = _error("unauthorized", 401)
        response.headers["WWW-Authenticate"] = "Bearer"
        return response
    return None
