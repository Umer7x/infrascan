
from io import BytesIO

from PIL import Image, UnidentifiedImageError


def preprocess_image(image_bytes: bytes):
    try:
        image = Image.open(BytesIO(image_bytes))
        image.load()
    except (UnidentifiedImageError, OSError, ValueError):
        raise ValueError("Invalid image file")

    if image.format not in ("JPEG", "PNG"):
        raise ValueError("Only JPG and PNG images are supported")

    image = image.convert("RGB")
    original_size = image.size

    # Resize image for future AI model input
    resized = image.resize((224, 224))

    # Normalize pixel values to 0-1
    pixels = [
        value / 255.0
        for pixel in resized.getdata()
        for value in pixel
    ]

    return {
        "original_width": original_size[0],
        "original_height": original_size[1],
        "processed_width": 224,
        "processed_height": 224,
        "normalized": True,
        "pixel_count": len(pixels) // 3,
    }
