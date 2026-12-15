"""Flask application factory for the SQLite persistence API."""

from logging import getLogger

from flask import Flask
from flasgger import Swagger

from api_sqlite.config import load_settings
from api_sqlite.health import health_blueprint
from api_sqlite.operational_sessions import (
    OPERATIONAL_OPENAPI,
    operational_sessions_blueprint,
    redact_operational_access_log,
)
from api_sqlite.student_notices import student_notices_blueprint
from api_sqlite.teacher_sessions import teacher_sessions_blueprint


def create_app(settings: dict[str, object] | None = None) -> Flask:
    """Build a configured service app, with overrides useful to callers."""
    app = Flask(__name__)
    app.config.from_mapping(load_settings())
    if settings:
        app.config.update(settings)

    app.register_blueprint(health_blueprint)
    app.register_blueprint(teacher_sessions_blueprint)
    app.register_blueprint(operational_sessions_blueprint)
    app.register_blueprint(student_notices_blueprint)
    getLogger("werkzeug").addFilter(redact_operational_access_log)
    Swagger(app, template=OPERATIONAL_OPENAPI)
    return app
