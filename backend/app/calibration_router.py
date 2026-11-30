
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.calibration_service import calibrate_crack_geometry


router = APIRouter(
    prefix="/api/calibration",
    tags=["Crack Geometry Calibration"]
)


class CalibrationRequest(BaseModel):
    segmentation: dict[str, Any] = Field(
        description="U-Net segmentation response"
    )

    reference_length_mm: float | None = Field(
        default=None,
        description="Actual reference length in millimeters"
    )

    reference_length_pixels: float | None = Field(
        default=None,
        description="Reference length measured in image pixels"
    )


@router.post("/calculate")
def calculate_calibration(request: CalibrationRequest):
    try:
        result = calibrate_crack_geometry(
            segmentation_data=request.segmentation,
            reference_length_mm=request.reference_length_mm,
            reference_length_pixels=request.reference_length_pixels
        )

        return {
            "status": "success",
            "calibration": result
        }

    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc)
        )
