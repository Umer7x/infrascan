
import base64
import cv2
import numpy as np
from fastapi import APIRouter, File, HTTPException, UploadFile

router = APIRouter(prefix="/api", tags=["Image Preprocessing"])

MAX_FILE_SIZE = 10 * 1024 * 1024


def get_contrast(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    return round(float(np.std(gray)), 2)


def preprocess_image(image_bytes):
    data = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR)

    if image is None:
        raise ValueError("Invalid image file")

    height, width = image.shape[:2]
    original_contrast = get_contrast(image)

    # Step 1: Reduce noise using Gaussian blur
    denoised = cv2.GaussianBlur(image, (3, 3), 0)

    # Step 2: Improve contrast using CLAHE
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)

    clahe = cv2.createCLAHE(
        clipLimit=2.0,
        tileGridSize=(8, 8)
    )

    enhanced_l = clahe.apply(l)
    enhanced_lab = cv2.merge((enhanced_l, a, b))
    enhanced = cv2.cvtColor(
        enhanced_lab, cv2.COLOR_LAB2BGR
    )

    enhanced_contrast = get_contrast(enhanced)

    # Step 3: Resize for model input
    resized = cv2.resize(
        enhanced,
        (224, 224),
        interpolation=cv2.INTER_AREA
    )

    # Step 4: Normalize to range [0, 1]
    normalized = resized.astype(np.float32) / 255.0

    # Step 5: Generate preview image
    success, encoded = cv2.imencode(".jpg", resized)

    if not success:
        raise ValueError("Could not encode processed image")

    preview = base64.b64encode(
        encoded.tobytes()
    ).decode("utf-8")

    return {
        "original_width": width,
        "original_height": height,
        "processed_width": 224,
        "processed_height": 224,
        "original_contrast": original_contrast,
        "enhanced_contrast": enhanced_contrast,
        "normalization": "0 to 1",
        "normalized_min": round(float(normalized.min()), 4),
        "normalized_max": round(float(normalized.max()), 4),
        "processed_image_base64": preview
    }


@router.post("/preprocess")
async def preprocess_uploaded_image(
    file: UploadFile = File(...)
):
    if file.content_type not in ("image/jpeg", "image/png"):
        raise HTTPException(
            status_code=400,
            detail="Only JPEG and PNG images are supported"
        )

    content = await file.read(MAX_FILE_SIZE + 1)

    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Image exceeds 10 MB"
        )

    try:
        result = preprocess_image(content)
    except (ValueError, cv2.error) as error:
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    return {
        "filename": file.filename,
        "preprocessing": result
    }
