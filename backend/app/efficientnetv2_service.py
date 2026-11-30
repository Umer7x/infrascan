
from pathlib import Path
from io import BytesIO
import json

import numpy as np
import onnxruntime as ort
from PIL import Image
from app.onnx_config import create_optimized_session


# Resolve paths relative to the backend folder
BACKEND_DIR = Path(__file__).resolve().parent.parent.parent

MODEL_DIR = BACKEND_DIR / "models" / "efficientnetv2"

MODEL_PATH = MODEL_DIR / "infrascan_efficientnetv2_best.onnx"
METADATA_PATH = MODEL_DIR / "infrascan_efficientnetv2_metadata.json"


class EfficientNetV2Service:

    def __init__(self):
        if not MODEL_PATH.is_file():
            raise FileNotFoundError(
                f"EfficientNetV2 model not found: {MODEL_PATH}"
            )

        if not METADATA_PATH.is_file():
            raise FileNotFoundError(
                f"Model metadata not found: {METADATA_PATH}"
            )

        with open(METADATA_PATH, "r", encoding="utf-8") as f:
            self.metadata = json.load(f)

        self.class_to_idx = self.metadata["class_to_idx"]

        self.idx_to_class = {
            int(index): name
            for name, index in self.class_to_idx.items()
        }

        normalization = self.metadata["normalization"]

        self.mean = np.array(
            normalization["mean"],
            dtype=np.float32
        ).reshape(1, 3, 1, 1)

        self.std = np.array(
            normalization["std"],
            dtype=np.float32
        ).reshape(1, 3, 1, 1)

        self.session = create_optimized_session(
            MODEL_PATH,
            "efficientnetv2"
        )

        self.input_name = self.session.get_inputs()[0].name

        print("EfficientNetV2-B0 ONNX model loaded successfully!")

    def preprocess(self, image_bytes):
        with Image.open(BytesIO(image_bytes)) as image:
            image = image.convert("RGB")
            image = image.resize(
                (224, 224),
                Image.Resampling.BILINEAR
            )

            image_array = np.asarray(
                image,
                dtype=np.float32
            ) / 255.0

        # HWC -> NCHW
        image_array = np.transpose(
            image_array,
            (2, 0, 1)
        )

        image_array = np.expand_dims(
            image_array,
            axis=0
        )

        image_array = (
            image_array - self.mean
        ) / self.std

        return image_array.astype(np.float32)

    def predict(self, image_bytes):
        input_tensor = self.preprocess(image_bytes)

        outputs = self.session.run(
            None,
            {self.input_name: input_tensor}
        )

        logits = outputs[0][0]

        # Numerically stable softmax
        shifted = logits - np.max(logits)
        exp_values = np.exp(shifted)
        probabilities = exp_values / exp_values.sum()

        predicted_index = int(np.argmax(probabilities))

        scores = {
            self.idx_to_class[i]: round(float(prob), 4)
            for i, prob in enumerate(probabilities)
        }

        return {
            "model": "EfficientNetV2-B0",
            "predicted_class": self.idx_to_class[predicted_index],
            "confidence": round(
                float(probabilities[predicted_index]),
                4
            ),
            "class_probabilities": scores
        }


# Lazy initialization: load only when first requested
_service = None


def get_efficientnetv2_service():
    global _service

    if _service is None:
        _service = EfficientNetV2Service()

    return _service
