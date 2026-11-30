
from pathlib import Path
import io

import numpy as np
import onnxruntime as ort
from app.onnx_config import create_optimized_session

from fastapi import APIRouter, File, HTTPException, UploadFile
from PIL import Image, ImageOps

router = APIRouter(
    prefix="/api",
    tags=["Crack Type Classification"]
)

MODEL_PATH = (
    Path(__file__).resolve().parents[2]
    / "models"
    / "best_crack_type_model.onnx"
)

CLASS_NAMES = [
    "Alligator",
    "Longitudinal",
    "Transverse"
]

session = create_optimized_session(
    MODEL_PATH,
    "mobilenetv2"
)

input_info = session.get_inputs()[0]
output_info = session.get_outputs()[0]

print("Crack type model loaded!")
print("Input:", input_info.shape)
print("Output:", output_info.shape)


@router.post("/classify-crack-type")
async def classify_crack_type(
    file: UploadFile = File(...)
):
    image_bytes = await file.read()

    if not image_bytes:
        raise HTTPException(400, "Empty image")

    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(413, "Image exceeds 10 MB")

    try:
        image = Image.open(
            io.BytesIO(image_bytes)
        )
        image = ImageOps.exif_transpose(image).convert("RGB")
    except Exception:
        raise HTTPException(400, "Invalid image")

    image = image.resize((224, 224))

    # Preserve RGB pixel range 0-255.
    # The ONNX model already contains Rescaling.
    image_array = np.asarray(
        image,
        dtype=np.float32
    )

    input_tensor = np.expand_dims(
        image_array,
        axis=0
    )

    predictions = session.run(
        [output_info.name],
        {input_info.name: input_tensor}
    )[0]

    scores = np.asarray(
        predictions[0],
        dtype=np.float64
    ).reshape(-1)

    if scores.size != len(CLASS_NAMES):
        raise HTTPException(
            500,
            "Unexpected classifier output shape"
        )

    # Handle both softmax probabilities and logits.
    if (
        np.all(scores >= 0)
        and np.all(scores <= 1)
        and np.isclose(scores.sum(), 1, atol=0.01)
    ):
        probabilities = scores
    else:
        shifted = scores - np.max(scores)
        exp_scores = np.exp(shifted)
        probabilities = exp_scores / exp_scores.sum()

    predicted_index = int(np.argmax(probabilities))

    return {
        "model": "MobileNetV2 ONNX",
        "predicted_class": CLASS_NAMES[predicted_index],
        "confidence": round(
            float(probabilities[predicted_index]), 4
        ),
        "class_probabilities": {
            name: round(float(probability), 4)
            for name, probability in zip(
                CLASS_NAMES,
                probabilities
            )
        }
    }
