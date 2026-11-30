
import cv2
import numpy as np
from fastapi import APIRouter, UploadFile, File, HTTPException

router = APIRouter(prefix="/api", tags=["Image Quality"])

MAX_FILE_SIZE = 10 * 1024 * 1024


def assess_image_quality(image_bytes):
    data = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR)

    if image is None:
        raise ValueError("Invalid or unsupported image")

    height, width = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)

    # Blur detection
    blur_score = float(
        cv2.Laplacian(gray, cv2.CV_64F).var()
    )

    # Brightness and contrast
    brightness = float(np.mean(gray))
    contrast = float(np.std(gray))

    # Initial quality thresholds
    blur_ok = blur_score >= 100
    brightness_ok = 50 <= brightness <= 205
    contrast_ok = contrast >= 30
    resolution_ok = width >= 224 and height >= 224

    checks = {
        "sharpness": blur_ok,
        "brightness": brightness_ok,
        "contrast": contrast_ok,
        "resolution": resolution_ok
    }

    failed = [
        name for name, passed in checks.items()
        if not passed
    ]

    return {
        "width": width,
        "height": height,
        "blur_score": round(blur_score, 2),
        "brightness": round(brightness, 2),
        "contrast": round(contrast, 2),
        "checks": checks,
        "qc_status": "PASS" if not failed else "REVIEW",
        "issues": failed
    }


@router.post("/image-quality")
async def check_image_quality(
    file: UploadFile = File(...)
):
    if file.content_type not in ("image/jpeg", "image/png"):
        raise HTTPException(
            status_code=400,
            detail="Only JPEG and PNG images are supported"
        )

    content = await file.read()

    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Image exceeds 10 MB"
        )

    try:
        result = assess_image_quality(content)
    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    return {
        "filename": file.filename,
        "quality_assessment": result
    }
