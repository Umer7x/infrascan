
import logging
import json
import sys
import time
import uuid

from datetime import datetime, timezone
from fastapi import Request, APIRouter
from fastapi.responses import JSONResponse

from app.database import check_connection


# Centralized application logger
logger = logging.getLogger("infrascan.monitoring")
logger.setLevel(logging.INFO)
logger.propagate = False

if not logger.handlers:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)


def write_log(level, event, **details):
    record = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "service": "infrascan-api",
        "level": logging.getLevelName(level),
        "event": event,
        **details
    }

    logger.log(level, json.dumps(record))


# AI endpoint monitoring
AI_ENDPOINTS = {
    "/api/detect-cracks": "YOLO Crack Detection",
    "/api/segment-cracks": "U-Net Segmentation",
    "/api/classify-crack-type": "MobileNetV2",
    "/api/detect/multiclass": "YOLO Multiclass",
    "/api/classify/efficientnetv2": "EfficientNetV2",
    "/api/explain/efficientnetv2": "Explainable AI"
}


# API request monitoring
async def monitor_requests(request: Request, call_next):
    request_id = str(uuid.uuid4())
    start = time.perf_counter()

    path = request.url.path
    method = request.method

    try:
        response = await call_next(request)

        duration = round(
            (time.perf_counter() - start) * 1000, 2
        )

        status = response.status_code

        route = request.scope.get("route")
        route_path = getattr(route, "path", "unmatched")

        if status >= 500:
            level = logging.ERROR
        elif status >= 400:
            level = logging.WARNING
        else:
            level = logging.INFO

        # Avoid excessive successful health-check logs
        if path != "/health" or status >= 400:
            write_log(
                level,
                "api_request",
                request_id=request_id,
                method=method,
                path=route_path,
                status_code=status,
                duration_ms=duration
            )

        # Record AI endpoint execution time
        if path in AI_ENDPOINTS and method == "POST":
            write_log(
                level,
                "ai_inference_request",
                request_id=request_id,
                model=AI_ENDPOINTS[path],
                status_code=status,
                duration_ms=duration
            )

        response.headers["X-Request-ID"] = request_id

        return response

    except Exception as error:
        duration = round(
            (time.perf_counter() - start) * 1000, 2
        )

        write_log(
            logging.ERROR,
            "application_error",
            request_id=request_id,
            method=method,
            status_code=500,
            duration_ms=duration,
            error_type=type(error).__name__
        )

        raise


# Database health monitoring
router = APIRouter(tags=["monitoring"])


@router.get("/health/database")
def database_health():
    start = time.perf_counter()

    try:
        check_connection()

        duration = round(
            (time.perf_counter() - start) * 1000, 2
        )

        write_log(
            logging.INFO,
            "database_health",
            status="connected",
            duration_ms=duration
        )

        return {
            "status": "ok",
            "database": "connected",
            "response_time_ms": duration
        }

    except Exception as error:
        duration = round(
            (time.perf_counter() - start) * 1000, 2
        )

        write_log(
            logging.ERROR,
            "database_health",
            status="disconnected",
            duration_ms=duration,
            error_type=type(error).__name__
        )

        return JSONResponse(
            status_code=503,
            content={
                "status": "error",
                "database": "disconnected"
            }
        )
