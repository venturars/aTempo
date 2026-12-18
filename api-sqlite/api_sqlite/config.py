"""Environment-backed settings for the local persistence service."""

import os


def load_settings() -> dict[str, object]:
    """Return the Flask settings for the service and its Swagger documentation."""
    return {
        "PORT": int(os.getenv("PORT", "3002")),
        "ATEMPO_SQLITE_SERVICE_TOKEN": os.getenv("ATEMPO_SQLITE_SERVICE_TOKEN"),
        "SWAGGER": {
            "title": "aTempo SQLite API",
            "uiversion": 3,
            "specs_route": "/docs",
            "specs": [
                {
                    "endpoint": "openapi",
                    "route": "/docs-json",
                    "rule_filter": lambda rule: rule.rule == "/health"
                    or rule.endpoint.startswith("operational_sessions."),
                    "model_filter": lambda tag: True,
                }
            ],
        },
    }
