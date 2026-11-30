
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from typing import Any

from app.severity_service import assess_severity


router = APIRouter(
    prefix="/api/severity",
    tags=["Damage Severity Assessment"]
)


class SeverityRequest(BaseModel):
    multiclass: dict[str, Any] = Field(
        description="YOLO multi-class detection response"
    )
    segmentation: dict[str, Any] = Field(
        description="U-Net segmentation response"
    )


@router.post("/assess")
def assess_damage_severity(request: SeverityRequest):
    try:
        result = assess_severity(
            request.multiclass,
            request.segmentation
        )

        return {
            "status": "success",
            "severity": result
        }

    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc)
        )
