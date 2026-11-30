"""Occlusion-sensitivity explanations for InfraScan EfficientNetV2 ONNX."""
import base64
from io import BytesIO

import numpy as np
from PIL import Image

from app.efficientnetv2_service import get_efficientnetv2_service


def _softmax(logits):
    logits = np.asarray(logits, dtype=np.float64)
    exp = np.exp(logits - np.max(logits))
    return exp / np.sum(exp)


def explain_efficientnetv2(image_bytes, grid_size=14):
    """Return class-specific positive occlusion sensitivity on the 224px model input.

    Positive values indicate a reduction in the original predicted class's
    probability when a patch is covered. This is NOT Grad-CAM.
    """
    if not isinstance(grid_size, int) or not 2 <= grid_size <= 14:
        raise ValueError("grid_size must be an integer between 2 and 14")

    service = get_efficientnetv2_service()
    with Image.open(BytesIO(image_bytes)) as original:
        rgb = original.convert("RGB").resize((224, 224), Image.Resampling.BILINEAR)

    pixels = np.asarray(rgb, dtype=np.float32) / 255.0
    base_tensor = ((pixels.transpose(2, 0, 1)[None, ...] - service.mean) / service.std).astype(np.float32)

    def predict_proba(tensor):
        logits = service.session.run(None, {service.input_name: tensor})[0][0]
        return _softmax(logits)

    baseline = predict_proba(base_tensor)
    target = int(np.argmax(baseline))
    confidence = float(baseline[target])

    # Occlude with the model's normalized channel means (neutral RGB patch).
    occlusion_value = np.zeros((3, 1, 1), dtype=np.float32)
    raw = np.zeros((grid_size, grid_size), dtype=np.float32)
    edges = np.linspace(0, 224, grid_size + 1, dtype=int)

    for row in range(grid_size):
        for col in range(grid_size):
            y0, y1 = int(edges[row]), int(edges[row + 1])
            x0, x1 = int(edges[col]), int(edges[col + 1])
            modified = base_tensor.copy()
            modified[0, :, y0:y1, x0:x1] = occlusion_value
            occluded_confidence = float(predict_proba(modified)[target])
            raw[row, col] = max(0.0, confidence - occluded_confidence)

    peak = float(raw.max())
    normalized = raw / peak if peak > 0 else np.zeros_like(raw)
    heat = Image.fromarray(np.uint8(np.round(normalized * 255)), mode="L")
    heat = heat.resize((224, 224), Image.Resampling.BILINEAR)

    # Red highlights the strongest positive evidence; zero stays unchanged.
    heat_array = np.asarray(heat, dtype=np.float32) / 255.0
    original_array = np.asarray(rgb, dtype=np.float32)
    alpha = (0.60 * heat_array)[..., None]
    red = np.zeros_like(original_array)
    red[..., 0] = 255
    overlay = np.uint8(np.clip(original_array * (1 - alpha) + red * alpha, 0, 255))
    output = BytesIO()
    Image.fromarray(overlay).save(output, format="PNG")
    encoded = base64.b64encode(output.getvalue()).decode("ascii")

    return {
        "method": "Occlusion Sensitivity (not Grad-CAM)",
        "model": "EfficientNetV2-B0 ONNX",
        "predicted_class": service.idx_to_class[target],
        "confidence": round(confidence, 4),
        "grid_size": grid_size,
        "maximum_confidence_drop": round(peak, 4),
        "heatmap_overlay": "data:image/png;base64," + encoded,
        "note": "Red regions reduced the predicted class probability when occluded. This is an approximate model-behavior explanation, not a verified crack location or structural assessment.",
    }
