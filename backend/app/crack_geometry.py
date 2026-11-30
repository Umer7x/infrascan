
import cv2
import numpy as np


def calculate_crack_geometry(binary_mask):
    """
    Calculate approximate crack geometry from
    a binary segmentation mask.

    Input: uint8 mask with 0 for background
           and 255 for predicted crack.
    """

    mask = (binary_mask > 0).astype(np.uint8)

    height, width = mask.shape

    crack_area = int(np.count_nonzero(mask))
    total_area = height * width

    coverage = (
        round(crack_area / total_area * 100, 2)
        if total_area else 0.0
    )

    if crack_area == 0:
        return {
            "crack_area_pixels": 0,
            "crack_length_pixels": 0.0,
            "average_width_pixels": 0.0,
            "maximum_width_pixels": 0.0,
            "crack_coverage_percentage": 0.0
        }

    # Distance from each crack pixel to
    # the nearest background pixel.
    distance = cv2.distanceTransform(
        mask,
        cv2.DIST_L2,
        cv2.DIST_MASK_PRECISE
    )

    # Morphological skeletonization using OpenCV.
    # No SciPy or scikit-image required.
    skeleton = np.zeros_like(mask)
    remaining = mask.copy()

    element = cv2.getStructuringElement(
        cv2.MORPH_CROSS,
        (3, 3)
    )

    while cv2.countNonZero(remaining) > 0:
        eroded = cv2.erode(remaining, element)

        opened = cv2.dilate(eroded, element)

        edges = cv2.subtract(remaining, opened)

        skeleton = cv2.bitwise_or(skeleton, edges)

        remaining = eroded

    skeleton_bool = skeleton > 0

    # Estimate centerline length using
    # horizontal, vertical, and diagonal links.
    horizontal = np.count_nonzero(
        skeleton_bool[:, :-1] &
        skeleton_bool[:, 1:]
    )

    vertical = np.count_nonzero(
        skeleton_bool[:-1, :] &
        skeleton_bool[1:, :]
    )

    diagonal_1 = np.count_nonzero(
        skeleton_bool[:-1, :-1] &
        skeleton_bool[1:, 1:]
    )

    diagonal_2 = np.count_nonzero(
        skeleton_bool[:-1, 1:] &
        skeleton_bool[1:, :-1]
    )

    estimated_length = (
        horizontal +
        vertical +
        np.sqrt(2) * (diagonal_1 + diagonal_2)
    )

    # Width approximated by twice the
    # distance to the nearest background.
    local_widths = 2.0 * distance[skeleton_bool]

    average_width = (
        float(np.mean(local_widths))
        if local_widths.size else 0.0
    )

    maximum_width = (
        float(np.max(local_widths))
        if local_widths.size else 0.0
    )

    return {
        "crack_area_pixels": crack_area,
        "crack_length_pixels": round(
            float(estimated_length), 2
        ),
        "average_width_pixels": round(
            average_width, 2
        ),
        "maximum_width_pixels": round(
            maximum_width, 2
        ),
        "crack_coverage_percentage": coverage
    }
