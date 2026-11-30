
from fastapi import APIRouter, UploadFile, File, HTTPException
from PIL import Image, UnidentifiedImageError
from io import BytesIO

from app.efficientnetv2_service import get_efficientnetv2_service

router = APIRouter(
    prefix="/api/classify",
    tags=["EfficientNetV2 Classification"]
)

MAX_FILE_SIZE = 10 * 1024 * 1024


@router.post("/efficientnetv2")
async def classify_efficientnetv2(
    file: UploadFile = File(...)
):

    # Validate uploaded file type
    if file.content_type not in [
        "image/jpeg",
        "image/png",
        "image/webp"
    ]:
        raise HTTPException(
            status_code=400,
            detail="Upload a JPG, PNG, or WebP image."
        )

    # Limit the amount of data read into memory
    image_bytes = await file.read(MAX_FILE_SIZE + 1)

    # Validate file size
    if len(image_bytes) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Maximum image size is 10 MB."
        )

    # Reject empty files
    if not image_bytes:
        raise HTTPException(
            status_code=400,
            detail="Uploaded image is empty."
        )

    try:
        # Verify image integrity
        with Image.open(BytesIO(image_bytes)) as image:
            image.verify()

        # Perform EfficientNetV2 inference
        service = get_efficientnetv2_service()
        prediction = service.predict(image_bytes)

        return {
            "status": "success",
            "filename": file.filename,
            "prediction": prediction
        }

    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(
            status_code=400,
            detail="Invalid or corrupted image."
        )
