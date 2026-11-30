
from pathlib import Path
import base64
import io

import cv2
import numpy as np
import onnxruntime as ort
from app.crack_geometry import calculate_crack_geometry
from app.onnx_config import create_optimized_session

from fastapi import APIRouter, File, HTTPException, UploadFile
from PIL import Image

router = APIRouter(prefix="/api", tags=["U-Net Segmentation"])

MODEL_PATH = (
    Path(__file__).resolve().parents[2]
    / "models"
    / "best_unet.onnx"
)

session = create_optimized_session(
    MODEL_PATH,
    "unet"
)

input_info = session.get_inputs()[0]
output_info = session.get_outputs()[0]

print("U-Net input:", input_info.shape)
print("U-Net output:", output_info.shape)


@router.post("/segment-cracks")
async def segment_cracks(file: UploadFile = File(...)):

    image_bytes = await file.read()

    if not image_bytes:
        raise HTTPException(400, "Empty image")

    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(413, "Image exceeds 10 MB")

    try:
        image = Image.open(
            io.BytesIO(image_bytes)
        ).convert("RGB")
    except Exception:
        raise HTTPException(400, "Invalid image")

    original_width, original_height = image.size

    # Resize image to U-Net training dimensions
    resized = image.resize((256, 256))

    image_array = np.asarray(
        resized,
        dtype=np.float32
    ) / 255.0

    # ONNX model expects NHWC input
    input_tensor = np.expand_dims(
        image_array,
        axis=0
    )

    prediction = session.run(
        [output_info.name],
        {input_info.name: input_tensor}
    )[0]

    # Output: (1, 256, 256, 1)
    probability_mask = prediction[0, :, :, 0]

    # Binary crack mask
    binary_mask = (
        probability_mask >= 0.5
    ).astype(np.uint8) * 255

    # Resize mask to original image dimensions
    mask_original = cv2.resize(
        binary_mask,
        (original_width, original_height),
        interpolation=cv2.INTER_NEAREST
    )
    geometry = calculate_crack_geometry(mask_original)

    # Calculate crack coverage
    crack_pixels = int(
        np.count_nonzero(mask_original)
    )

    total_pixels = original_width * original_height

    crack_percentage = round(
        (crack_pixels / total_pixels) * 100,
        2
    )

    # Create transparent red crack overlay
    original_array = np.asarray(image).copy()

    overlay = original_array.copy()
    overlay[mask_original > 0] = [255, 0, 0]

    blended = cv2.addWeighted(
        original_array,
        0.65,
        overlay,
        0.35,
        0
    )

    # Encode binary mask as PNG
    success, encoded_mask = cv2.imencode(
        ".png",
        mask_original
    )

    if not success:
        raise HTTPException(500, "Mask encoding failed")

    mask_base64 = base64.b64encode(
        encoded_mask.tobytes()
    ).decode("utf-8")

    # Encode overlay as PNG
    overlay_bgr = cv2.cvtColor(
        blended,
        cv2.COLOR_RGB2BGR
    )

    success, encoded_overlay = cv2.imencode(
        ".png",
        overlay_bgr
    )

    if not success:
        raise HTTPException(500, "Overlay encoding failed")

    overlay_base64 = base64.b64encode(
        encoded_overlay.tobytes()
    ).decode("utf-8")

    return {
        "model": "U-Net ONNX",
        "original_width": original_width,
        "original_height": original_height,
        "threshold": 0.5,
        "crack_pixels": crack_pixels,
        "total_pixels": total_pixels,
        "crack_percentage": crack_percentage,
        "geometry": geometry,
        "mask_image": (
            "data:image/png;base64," + mask_base64
        ),
        "overlay_image": (
            "data:image/png;base64," + overlay_base64
        )
    }
