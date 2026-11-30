
import json
import math


def calibrate_crack_geometry(
    segmentation_data,
    reference_length_mm=None,
    reference_length_pixels=None
):
    geometry = segmentation_data.get("geometry") or {}

    required_fields = [
        "crack_area_pixels",
        "crack_length_pixels",
        "average_width_pixels",
        "maximum_width_pixels",
    ]

    measurements = {}

    for field in required_fields:
        if field not in geometry:
            raise ValueError(f"Missing geometry field: {field}")

        value = float(geometry[field])

        if not math.isfinite(value) or value < 0:
            raise ValueError(f"Invalid geometry value: {field}")

        measurements[field] = value

    coverage = float(
        geometry.get(
            "crack_coverage_percentage",
            segmentation_data.get("crack_percentage", 0)
        )
    )

    if not math.isfinite(coverage) or not 0 <= coverage <= 100:
        raise ValueError("Invalid crack coverage percentage")

    result = {
        "model": "InfraScan Geometry Calibration v1",
        "calibrated": False,
        "pixel_measurements": {
            **measurements,
            "crack_coverage_percentage": coverage,
        },
        "physical_measurements": None,
        "scale_mm_per_pixel": None,
    }

    # Without calibration, preserve pixel measurements only.
    if reference_length_mm is None and reference_length_pixels is None:
        result["message"] = (
            "No calibration reference supplied. "
            "Physical measurements are unavailable."
        )
        return result

    if reference_length_mm is None or reference_length_pixels is None:
        raise ValueError(
            "Both reference length in mm and pixels are required"
        )

    actual_mm = float(reference_length_mm)
    image_pixels = float(reference_length_pixels)

    if (
        not math.isfinite(actual_mm)
        or not math.isfinite(image_pixels)
        or actual_mm <= 0
        or image_pixels <= 0
    ):
        raise ValueError("Reference lengths must be positive finite numbers")

    scale = actual_mm / image_pixels

    result["calibrated"] = True
    result["scale_mm_per_pixel"] = round(scale, 6)

    result["physical_measurements"] = {
        "crack_length_mm": round(
            measurements["crack_length_pixels"] * scale, 2
        ),
        "average_width_mm": round(
            measurements["average_width_pixels"] * scale, 2
        ),
        "maximum_width_mm": round(
            measurements["maximum_width_pixels"] * scale, 2
        ),
        "crack_area_mm2": round(
            measurements["crack_area_pixels"] * scale * scale, 2
        ),
    }

    result["message"] = (
        "Physical measurements estimated using supplied calibration. "
        "Accuracy depends on reference placement, perspective, "
        "and segmentation quality."
    )

    return result


if __name__ == "__main__":
    segmentation = {
        "crack_percentage": 5.59,
        "geometry": {
            "crack_area_pixels": 17133,
            "crack_length_pixels": 4545.53,
            "average_width_pixels": 6.93,
            "maximum_width_pixels": 26.08,
            "crack_coverage_percentage": 5.59,
        },
    }

    print("===== WITHOUT CALIBRATION =====")
    print(json.dumps(
        calibrate_crack_geometry(segmentation),
        indent=2
    ))

    print("\n===== EXAMPLE CALIBRATION =====")
    print(json.dumps(
        calibrate_crack_geometry(
            segmentation,
            reference_length_mm=100,
            reference_length_pixels=200
        ),
        indent=2
    ))
