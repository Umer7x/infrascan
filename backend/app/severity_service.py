
from collections import Counter
from math import isfinite


SEVERITY_LEVELS = [
    (25, "Low"),
    (50, "Moderate"),
    (75, "High"),
    (101, "Critical"),
]

DAMAGE_WEIGHTS = {
    "Longitudinal": 6,
    "Transverse": 8,
    "Alligator": 12,
    "Pothole": 12,
}

RECOMMENDATIONS = {
    "Low": "Continue routine monitoring.",
    "Moderate": "Schedule a detailed field inspection.",
    "High": "Prioritize professional inspection.",
    "Critical": "Arrange urgent professional assessment.",
}


def severity_level_for_score(raw):
    if isinstance(raw, bool):
        return None
    try:
        score = float(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    if not isfinite(score) or not 0 <= score <= 100:
        return None
    return next(label for upper, label in SEVERITY_LEVELS if score < upper)


def assess_severity(multiclass_data, segmentation_data):
    detections = multiclass_data.get("detections", [])
    geometry = segmentation_data.get("geometry") or {}

    coverage = float(
        geometry.get(
            "crack_coverage_percentage",
            segmentation_data.get("crack_percentage", 0)
        )
    )

    if not 0 <= coverage <= 100:
        raise ValueError("Crack coverage must be between 0 and 100.")

    # Provisional visual-coverage contribution: 0–40
    coverage_score = min(40.0, coverage * 4)

    # Damage-type contribution: 0–35
    type_score = 0.0
    counts = Counter()

    for detection in detections:
        damage_type = detection.get("class", "")
        confidence = float(detection.get("confidence", 0))

        if damage_type not in DAMAGE_WEIGHTS:
            continue

        if not 0 <= confidence <= 1:
            raise ValueError("Detection confidence must be 0–1.")

        counts[damage_type] += 1
        type_score += DAMAGE_WEIGHTS[damage_type] * confidence

    type_score = min(35.0, type_score)

    # Multiple damage regions: 0–15
    detection_score = min(15.0, len(detections) * 5.0)

    # Several different damage types: 0–10
    diversity_score = min(
        10.0,
        max(0, len(counts) - 1) * 5.0
    )

    score = round(
        coverage_score
        + type_score
        + detection_score
        + diversity_score,
        2
    )

    severity = severity_level_for_score(score)

    return {
        "model": "InfraScan Rule-Based Visual Priority v1",
        "severity_level": severity,
        "severity_score": score,
        "score_breakdown": {
            "coverage_score": round(coverage_score, 2),
            "damage_type_score": round(type_score, 2),
            "detection_count_score": round(detection_score, 2),
            "damage_diversity_score": round(diversity_score, 2),
        },
        "damage_counts": dict(counts),
        "crack_coverage_percentage": coverage,
        "total_detections": len(detections),
        "recommendation": RECOMMENDATIONS[severity],
        "assessment_type": "Preliminary visual inspection priority",
        "validated_structural_severity": False,
    }


if __name__ == "__main__":
    multiclass = {
        "detections": [
            {"class": "Alligator", "confidence": 0.5828},
            {"class": "Longitudinal", "confidence": 0.4501},
            {"class": "Transverse", "confidence": 0.3158},
        ]
    }

    segmentation = {
        "crack_percentage": 5.59,
        "geometry": {
            "crack_coverage_percentage": 5.59
        }
    }

    result = assess_severity(multiclass, segmentation)

    import json
    print(json.dumps(result, indent=2))
