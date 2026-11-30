
from io import BytesIO

from fastapi import APIRouter, File, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

from app.efficientnetv2_xai_service import (
    explain_efficientnetv2 as generate_xai_heatmap
)

router = APIRouter(
    prefix="/api/explain",
    tags=["Explainable AI"]
)


@router.post("/efficientnetv2")
async def explain_efficientnetv2_endpoint(
    file: UploadFile = File(...)
):
    if file.content_type not in [
        "image/jpeg",
        "image/png",
        "image/webp"
    ]:
        raise HTTPException(
            status_code=400,
            detail="Upload a JPG, PNG, or WebP image."
        )

    image_bytes = await file.read()

    if not image_bytes:
        raise HTTPException(
            status_code=400,
            detail="Uploaded image is empty."
        )

    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Maximum image size is 10 MB."
        )

    try:
        with Image.open(BytesIO(image_bytes)) as image:
            image.verify()

        # Call the synchronous ONNX explanation service
        explanation = generate_xai_heatmap(image_bytes)

        return {
            "status": "success",
            "filename": file.filename,
            "explanation": explanation
        }

    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(
            status_code=400,
            detail="Invalid or corrupted image."
        )
