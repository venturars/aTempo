"""Health endpoint and its input/output validation models."""

from data_access_sqlite import ConfigurationError, PersistenceError, check
from flask import Blueprint, current_app, jsonify, request
from pydantic import BaseModel, ConfigDict, ValidationError

health_blueprint = Blueprint("health", __name__)


class HealthRequest(BaseModel):
    """Accept only an empty optional JSON object on the GET endpoint."""

    model_config = ConfigDict(extra="forbid")


class HealthResponse(BaseModel):
    """Validated response returned when SQLite is reachable."""

    status: str


def log_unavailable(error: ConfigurationError | PersistenceError) -> None:
    """Log that SQLite is unavailable with only the aTempo error id."""
    current_app.logger.error("SQLite health unavailable: código %s", error.id)


@health_blueprint.get("/health")
def health_check():
    """Check SQLite availability.

    ---
    tags:
      - health
    responses:
      200:
        description: SQLite is available.
        schema:
          type: object
          required: [status]
          properties:
            status:
              type: string
              example: ok
      400:
        description: The optional JSON object is invalid.
      503:
        description: SQLite is unavailable.
    """
    if request.is_json:
        try:
            HealthRequest.model_validate(request.get_json())
        except (ValidationError, ValueError):
            return jsonify({"error": "invalid health request"}), 400

    try:
        check()
    except (ConfigurationError, PersistenceError) as error:
        log_unavailable(error)
        return jsonify({"error": "database unavailable"}), 503

    response = HealthResponse(status="ok")
    return jsonify(response.model_dump()), 200
