
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from app.onnx_config import create_optimized_session

from fastapi import APIRouter, File, HTTPException, UploadFile


router = APIRouter(
    prefix="/api",
    tags=["Multi-Class Damage Detection"]
)

BASE_DIR = Path(__file__).resolve().parents[2]
MODEL_PATH = BASE_DIR / "models" / "rdd2022_multiclass.onnx"

CLASS_NAMES = [
    "Longitudinal",
    "Transverse",
    "Alligator",
    "Pothole"
]

CONF_THRESHOLD = 0.25
IOU_THRESHOLD = 0.45

# Load the new model separately from Milestone 2
if not MODEL_PATH.exists():
    raise FileNotFoundError(
        f"Multi-class ONNX model not found: {MODEL_PATH}"
    )

session = create_optimized_session(
    MODEL_PATH,
    "yolo_multiclass"
)

input_info = session.get_inputs()[0]
INPUT_NAME = input_info.name

# Read image size from the exported ONNX model
input_shape = input_info.shape

if (
    isinstance(input_shape[2], int)
    and isinstance(input_shape[3], int)
):
    INPUT_HEIGHT = input_shape[2]
    INPUT_WIDTH = input_shape[3]
else:
    raise RuntimeError(
        "Expected a static-size ONNX model. "
        "Re-export with dynamic=False."
    )

print("Multi-class model loaded:", MODEL_PATH)
print("Model input:", INPUT_WIDTH, "x", INPUT_HEIGHT)


def preprocess_image(image):
    height, width = image.shape[:2]

    scale = min(
        INPUT_WIDTH / width,
        INPUT_HEIGHT / height
    )

    new_width = round(width * scale)
    new_height = round(height * scale)

    resized = cv2.resize(
        image,
        (new_width, new_height)
    )

    canvas = np.full(
        (INPUT_HEIGHT, INPUT_WIDTH, 3),
        114,
        dtype=np.uint8
    )

    pad_x = (INPUT_WIDTH - new_width) // 2
    pad_y = (INPUT_HEIGHT - new_height) // 2

    canvas[
        pad_y:pad_y + new_height,
        pad_x:pad_x + new_width
    ] = resized

    rgb = cv2.cvtColor(
        canvas,
        cv2.COLOR_BGR2RGB
    )

    tensor = rgb.astype(np.float32) / 255.0
    tensor = np.transpose(tensor, (2, 0, 1))
    tensor = np.expand_dims(tensor, axis=0)

    return tensor, scale, pad_x, pad_y


@router.post("/detect/multiclass")
async def detect_multiclass(
    file: UploadFile = File(...)
):
    if file.content_type not in [
        "image/jpeg",
        "image/png"
    ]:
        raise HTTPException(
            status_code=400,
            detail="Only JPG and PNG images are supported"
        )

    contents = await file.read()

    if len(contents) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Maximum image size is 10 MB"
        )

    image_array = np.frombuffer(
        contents,
        dtype=np.uint8
    )

    image = cv2.imdecode(
        image_array,
        cv2.IMREAD_COLOR
    )

    if image is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid image file"
        )

    height, width = image.shape[:2]

    tensor, scale, pad_x, pad_y = preprocess_image(
        image
    )

    predictions = session.run(
        None,
        {INPUT_NAME: tensor}
    )[0]

    # Standard YOLO11 detection output:
    # (1, 8, N) = 4 box values + 4 class scores
    if predictions.ndim != 3:
        raise HTTPException(
            status_code=500,
            detail=f"Unexpected model output: {predictions.shape}"
        )

    predictions = predictions[0]

    if predictions.shape[0] == 8:
        predictions = predictions.T
    elif predictions.shape[1] != 8:
        raise HTTPException(
            status_code=500,
            detail=f"Unexpected model output: {predictions.shape}"
        )

    # Store candidates separately for each class
    candidates = {
        class_id: {"boxes": [], "scores": []}
        for class_id in range(4)
    }

    for prediction in predictions:
        cx, cy, w, h = prediction[:4]

        class_scores = prediction[4:8]
        class_id = int(np.argmax(class_scores))
        confidence = float(class_scores[class_id])

        if confidence < CONF_THRESHOLD:
            continue

        x1 = (cx - w / 2 - pad_x) / scale
        y1 = (cy - h / 2 - pad_y) / scale
        x2 = (cx + w / 2 - pad_x) / scale
        y2 = (cy + h / 2 - pad_y) / scale

        x1 = float(np.clip(x1, 0, width))
        y1 = float(np.clip(y1, 0, height))
        x2 = float(np.clip(x2, 0, width))
        y2 = float(np.clip(y2, 0, height))

        if x2 <= x1 or y2 <= y1:
            continue

        box = [
            int(x1),
            int(y1),
            max(1, int(x2 - x1)),
            max(1, int(y2 - y1))
        ]

        candidates[class_id]["boxes"].append(box)
        candidates[class_id]["scores"].append(
            confidence
        )

    detections = []

    # Apply NMS independently to each damage class
    for class_id, group in candidates.items():
        boxes = group["boxes"]
        scores = group["scores"]

        if not boxes:
            continue

        indices = cv2.dnn.NMSBoxes(
            boxes,
            scores,
            CONF_THRESHOLD,
            IOU_THRESHOLD
        )

        if len(indices) == 0:
            continue

        for index in np.array(indices).flatten():
            index = int(index)

            x, y, w, h = boxes[index]

            detections.append({
                "class_id": class_id,
                "class": CLASS_NAMES[class_id],
                "confidence": round(
                    scores[index], 4
                ),
                "bbox": {
                    "x": x,
                    "y": y,
                    "width": w,
                    "height": h
                }
            })

    detections.sort(
        key=lambda item: item["confidence"],
        reverse=True
    )

    class_counts = {
        name: 0 for name in CLASS_NAMES
    }

    for detection in detections:
        class_counts[detection["class"]] += 1

    return {
        "filename": file.filename,
        "model": "InfraScan RDD2022 YOLO11n ONNX",
        "image_width": width,
        "image_height": height,
        "total_detections": len(detections),
        "class_counts": class_counts,
        "detections": detections
    }
