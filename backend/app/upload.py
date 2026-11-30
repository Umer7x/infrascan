
from fastapi import APIRouter, File, HTTPException, UploadFile

from app.image_processing import preprocess_image

router = APIRouter(prefix="/api", tags=["images"])

MAX_FILE_SIZE = 10 * 1024 * 1024


@router.post("/upload")
async def upload_image(file: UploadFile = File(...)):
    if file.content_type not in ("image/jpeg", "image/png"):
        raise HTTPException(
            status_code=400,
            detail="Only JPG and PNG images are allowed"
        )

    data = await file.read(MAX_FILE_SIZE + 1)

    if len(data) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Maximum file size is 10 MB"
        )

    try:
        result = preprocess_image(data)
    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    return {
        "message": "Image uploaded and preprocessed successfully",
        "filename": file.filename,
        "preprocessing": result,
        "ai_analysis": "Not implemented yet"
    }
