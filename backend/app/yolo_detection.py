
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from app.onnx_config import create_optimized_session

from fastapi import APIRouter, File, HTTPException, UploadFile

router = APIRouter(prefix="/api", tags=["YOLO Crack Detection"])

BASE_DIR = Path(__file__).resolve().parents[2]
MODEL_PATH = BASE_DIR / "models" / "best.onnx"

session = create_optimized_session(
    MODEL_PATH,
    "yolo_crack"
)

INPUT_NAME = session.get_inputs()[0].name
CONF_THRESHOLD = 0.25
IOU_THRESHOLD = 0.45
IMAGE_SIZE = 640


def preprocess_image(image):
    height, width = image.shape[:2]

    scale = min(IMAGE_SIZE / width, IMAGE_SIZE / height)

    new_width = round(width * scale)
    new_height = round(height * scale)

    resized = cv2.resize(image, (new_width, new_height))

    canvas = np.full(
        (IMAGE_SIZE, IMAGE_SIZE, 3),
        114,
        dtype=np.uint8
    )

    pad_x = (IMAGE_SIZE - new_width) // 2
    pad_y = (IMAGE_SIZE - new_height) // 2

    canvas[
        pad_y:pad_y + new_height,
        pad_x:pad_x + new_width
    ] = resized

    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)

    tensor = rgb.astype(np.float32) / 255.0
    tensor = np.transpose(tensor, (2, 0, 1))
    tensor = np.expand_dims(tensor, axis=0)

    return tensor, scale, pad_x, pad_y


@router.post("/detect-cracks")
async def detect_cracks(file: UploadFile = File(...)):
    if file.content_type not in ["image/jpeg", "image/png"]:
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

    image_array = np.frombuffer(contents, dtype=np.uint8)
    image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)

    if image is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid image file"
        )

    height, width = image.shape[:2]

    tensor, scale, pad_x, pad_y = preprocess_image(image)

    predictions = session.run(
        None,
        {INPUT_NAME: tensor}
    )[0]

    predictions = predictions[0].T

    boxes = []
    scores = []

    for prediction in predictions:
        cx, cy, w, h, confidence = prediction[:5]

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

        boxes.append([
            int(x1),
            int(y1),
            int(x2 - x1),
            int(y2 - y1)
        ])

        scores.append(float(confidence))

    detections = []

    if boxes:
        indices = cv2.dnn.NMSBoxes(
            boxes,
            scores,
            CONF_THRESHOLD,
            IOU_THRESHOLD
        )

        for index in np.array(indices).flatten():
            x, y, w, h = boxes[int(index)]

            detections.append({
                "class": "crack",
                "confidence": round(scores[int(index)], 4),
                "bbox": {
                    "x": x,
                    "y": y,
                    "width": w,
                    "height": h
                }
            })

    return {
        "filename": file.filename,
        "model": "InfraScan YOLO11n ONNX",
        "image_width": width,
        "image_height": height,
        "total_cracks": len(detections),
        "detections": detections
    }
