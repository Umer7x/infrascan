
from sqlalchemy import Text, cast
from sqlalchemy.dialects.postgresql import ARRAY
import base64
import binascii
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy.orm import Session, joinedload, load_only
from sqlalchemy import func, case, cast
from sqlalchemy.dialects.postgresql import JSONB

from app.auth import current_user, require_roles
from app.database import SessionLocal
from app.models import Inspection, InfrastructureAsset, User
from app.calibration_service import calibrate_crack_geometry

router = APIRouter(
    prefix="/api/inspections",
    tags=["Inspection History"]
)

IMAGE_DIR = Path(__file__).resolve().parents[1] / "inspection_images"
IMAGE_DIR.mkdir(parents=True, exist_ok=True)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


class InspectionCreate(BaseModel):
    asset_id: int
    image_filename: str = Field(min_length=1, max_length=255)
    image_data: str
    notes: str = ""
    quality_results: dict | None = None
    preprocessing_results: dict | None = None
    yolo_results: dict | None = None


def inspection_read_scope(user):
    return Inspection.user_id == user.id if user.role == "inspector" else Inspection.id.is_not(None)


def inspection_write_scope(user):
    return Inspection.id.is_not(None) if user.role in ("admin", "civil_engineer") else Inspection.user_id == user.id


def serialize_inspection(inspection):
    return {
        "id": inspection.id,
        "asset_id": inspection.asset_id,
        "asset": inspection.asset.name,
        "image_filename": inspection.image_filename,
        "notes": inspection.notes,
        "quality_results": inspection.quality_results,
        "preprocessing_results": inspection.preprocessing_results,
        "yolo_results": inspection.yolo_results,
        "created_at": inspection.created_at.isoformat(),
        "image_url": (
            f"/api/inspections/{inspection.id}/image"
            if inspection.image_path else None
        )
    }


@router.post("", status_code=201)
def create_inspection(
    data: InspectionCreate,
    user: User = Depends(require_roles("admin", "inspector")),
    db: Session = Depends(get_db)
):
    import base64
    import binascii

    asset = db.get(InfrastructureAsset, data.asset_id)

    if not asset:
        raise HTTPException(404, "Asset not found")

    # Accept JPEG/PNG data URLs from the frontend.
    try:
        header, encoded = data.image_data.split(",", 1)
        image_type = {
            "data:image/jpeg;base64": ".jpg",
            "data:image/png;base64": ".png"
        }.get(header)

        if not image_type:
            raise ValueError("Unsupported image format")

        image_bytes = base64.b64decode(
            encoded,
            validate=True
        )

        if len(image_bytes) > 10 * 1024 * 1024:
            raise HTTPException(413, "Image exceeds 10 MB")

        if not image_bytes:
            raise ValueError("Empty image")

    except (ValueError, binascii.Error):
        raise HTTPException(400, "Invalid image data")

    filename = f"{uuid4().hex}{image_type}"
    image_path = IMAGE_DIR / filename
    image_path.write_bytes(image_bytes)

    inspection = Inspection(
        asset_id=data.asset_id,
        user_id=user.id,
        image_filename=data.image_filename,
        image_path=filename,
        notes=data.notes,
        quality_results=data.quality_results,
        preprocessing_results=data.preprocessing_results,
        yolo_results=data.yolo_results
    )

    try:
        db.add(inspection)
        db.commit()
        db.refresh(inspection)
        return serialize_inspection(inspection)
    except Exception:
        db.rollback()
        image_path.unlink(missing_ok=True)
        raise


@router.get("")
def list_inspections(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    summary: bool = False
):
    if summary and db.get_bind().dialect.name == "postgresql":
        data = cast(Inspection.yolo_results, JSONB)
        compact = case(
            (func.jsonb_typeof(data["unet"]) == "object",
           func.jsonb_set(
    data,
    cast(["unet"], ARRAY(Text)),
    data["unet"].op("-")("overlay_image").op("-")("mask_image")
)),
else_=data,
)
        rows = (db.query(Inspection.id, Inspection.asset_id,
                         InfrastructureAsset.name.label("asset"),
                         Inspection.image_filename, Inspection.notes,
                         Inspection.quality_results, Inspection.preprocessing_results,
                         compact.label("yolo_results"), Inspection.created_at,
                         Inspection.image_path)
                .join(InfrastructureAsset, Inspection.asset_id == InfrastructureAsset.id)
                .filter(inspection_read_scope(user))
                .order_by(Inspection.created_at.desc(), Inspection.id.desc()).all())
        return [{"id": r.id, "asset_id": r.asset_id, "asset": r.asset,
                 "image_filename": r.image_filename, "notes": r.notes,
                 "quality_results": r.quality_results,
                 "preprocessing_results": r.preprocessing_results,
                 "yolo_results": r.yolo_results, "created_at": r.created_at.isoformat(),
                 "image_url": f"/api/inspections/{r.id}/image" if r.image_path else None}
                for r in rows]
    inspections = (
        db.query(Inspection).options(joinedload(Inspection.asset))
        .filter(inspection_read_scope(user))
        .order_by(Inspection.created_at.desc(), Inspection.id.desc())
        .all()
    )

    return [serialize_inspection(item) for item in inspections]


@router.get("/{inspection_id}")
def get_inspection(
    inspection_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db)
):
    inspection = (
        db.query(Inspection)
        .filter(
            Inspection.id == inspection_id,
            inspection_read_scope(user)
        )
        .first()
    )

    if not inspection:
        raise HTTPException(404, "Inspection not found")

    return serialize_inspection(inspection)


@router.get("/{inspection_id}/image")
def get_inspection_image(
    inspection_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db)
):
    inspection = (
        db.query(Inspection).options(load_only(Inspection.id, Inspection.image_path))
        .filter(
            Inspection.id == inspection_id,
            inspection_read_scope(user)
        )
        .first()
    )

    if not inspection or not inspection.image_path:
        raise HTTPException(404, "Inspection image not found")

    image_path = IMAGE_DIR / Path(inspection.image_path).name

    if not image_path.is_file():
        raise HTTPException(404, "Image file missing")

    media_type = (
        "image/png"
        if image_path.suffix.lower() == ".png"
        else "image/jpeg"
    )

    return Response(
        content=image_path.read_bytes(),
        media_type=media_type
    )


class InspectionCalibrationUpdate(BaseModel):
    reference_length_mm: float = Field(gt=0, allow_inf_nan=False)
    reference_length_pixels: float = Field(gt=0, allow_inf_nan=False)


@router.patch("/{inspection_id}/calibration")
def update_inspection_calibration(
    inspection_id: int,
    data: InspectionCalibrationUpdate,
    user: User = Depends(require_roles("admin", "inspector", "civil_engineer")),
    db: Session = Depends(get_db),
):
    inspection = (
        db.query(Inspection)
        .filter(
            Inspection.id == inspection_id,
            inspection_write_scope(user),
        )
        .first()
    )
    if inspection is None:
        raise HTTPException(status_code=404, detail="Inspection not found")

    yolo_results = dict(inspection.yolo_results or {})
    segmentation = yolo_results.get("unet")
    if not isinstance(segmentation, dict) or not isinstance(segmentation.get("geometry"), dict):
        raise HTTPException(
            status_code=422,
            detail="This inspection has no saved U-Net geometry to calibrate",
        )

    try:
        calibration = calibrate_crack_geometry(
            segmentation_data=segmentation,
            reference_length_mm=data.reference_length_mm,
            reference_length_pixels=data.reference_length_pixels,
        )
    except (ValueError, TypeError, KeyError, OverflowError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    calibration["reference_length_mm"] = data.reference_length_mm
    calibration["reference_length_pixels"] = data.reference_length_pixels
    yolo_results["calibration"] = calibration
    # Assign a new dict so SQLAlchemy detects the JSON field update.
    inspection.yolo_results = yolo_results

    try:
        db.commit()
        db.refresh(inspection)
    except Exception:
        db.rollback()
        raise

    return {"status": "success", "calibration": calibration, "inspection": serialize_inspection(inspection)}


# Milestone 3, Task 5: persist cropped-image classification and XAI output.
# Images are stored as files, not large base64 strings in PostgreSQL.
XAI_IMAGE_DIR = IMAGE_DIR / "xai"
XAI_IMAGE_DIR.mkdir(parents=True, exist_ok=True)


class XAIClassification(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str = Field(min_length=1, max_length=100)
    predicted_class: str = Field(min_length=1, max_length=100)
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False)
    class_probabilities: dict[str, float]


class XAIExplanation(BaseModel):
    model_config = ConfigDict(extra="ignore")
    method: str = Field(min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=100)
    predicted_class: str = Field(min_length=1, max_length=100)
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False)
    grid_size: int = Field(ge=2, le=14)
    maximum_confidence_drop: float = Field(ge=0, le=1, allow_inf_nan=False)
    heatmap_overlay: str
    note: str = Field(default="", max_length=1000)


class InspectionXAIUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prediction: XAIClassification
    explanation: XAIExplanation
    cropped_image: str


def _decode_xai_image(data_url: str, allowed_types: dict[str, str]) -> tuple[bytes, str]:
    if len(data_url) > 15_000_000:
        raise HTTPException(status_code=413, detail="XAI image data too large")
    try:
        header, encoded = data_url.split(",", 1)
        extension = allowed_types.get(header)
        if extension is None:
            raise ValueError("Unsupported image type")
        decoded = base64.b64decode(encoded, validate=True)
        if not decoded or len(decoded) > 10 * 1024 * 1024:
            raise ValueError("Image is empty or exceeds 10 MB")
        from io import BytesIO
        from PIL import Image
        with Image.open(BytesIO(decoded)) as img:
            img.verify()
        return decoded, extension
    except (ValueError, binascii.Error, OSError) as exc:
        raise HTTPException(status_code=422, detail="Invalid XAI image data") from exc


@router.patch("/{inspection_id}/xai")
def update_inspection_xai(
    inspection_id: int,
    data: InspectionXAIUpdate,
    user: User = Depends(require_roles("admin", "inspector", "civil_engineer")),
    db: Session = Depends(get_db),
):
    inspection = (
        db.query(Inspection)
        .filter(Inspection.id == inspection_id, inspection_write_scope(user))
        .first()
    )
    if inspection is None:
        raise HTTPException(status_code=404, detail="Inspection not found")

    if data.prediction.predicted_class != data.explanation.predicted_class:
        raise HTTPException(status_code=422, detail="Prediction and explanation classes do not match")
    if abs(data.prediction.confidence - data.explanation.confidence) > 0.001:
        raise HTTPException(status_code=422, detail="Prediction and explanation confidence do not match")
    if data.prediction.predicted_class not in data.prediction.class_probabilities:
        raise HTTPException(status_code=422, detail="Missing predicted class probability")
    if any(not 0 <= v <= 1 for v in data.prediction.class_probabilities.values()):
        raise HTTPException(status_code=422, detail="Invalid class probabilities")

    crop_bytes, crop_ext = _decode_xai_image(data.cropped_image, {
        "data:image/jpeg;base64": ".jpg",
        "data:image/png;base64": ".png",
        "data:image/webp;base64": ".webp",
    })
    heatmap_bytes, _ = _decode_xai_image(data.explanation.heatmap_overlay, {
        "data:image/png;base64": ".png",
    })

    crop_name = f"{uuid4().hex}{crop_ext}"
    heatmap_name = f"{uuid4().hex}.png"
    crop_path = XAI_IMAGE_DIR / crop_name
    heatmap_path = XAI_IMAGE_DIR / heatmap_name
    written = []
    try:
        crop_path.write_bytes(crop_bytes)
        written.append(crop_path)
        heatmap_path.write_bytes(heatmap_bytes)
        written.append(heatmap_path)
        previous = dict(inspection.yolo_results or {})
        previous["efficientnetv2_xai"] = {
            "prediction": data.prediction.model_dump(),
            "explanation": data.explanation.model_dump(exclude={"heatmap_overlay"}),
            "cropped_image_url": f"/api/inspections/{inspection_id}/xai-image/crop",
            "heatmap_overlay_url": f"/api/inspections/{inspection_id}/xai-image/heatmap",
            "crop_filename": crop_name,
            "heatmap_filename": heatmap_name,
        }
        inspection.yolo_results = previous
        db.commit()
        db.refresh(inspection)
    except Exception:
        db.rollback()
        for path in written:
            path.unlink(missing_ok=True)
        raise

    return {
        "status": "success",
        "xai": inspection.yolo_results["efficientnetv2_xai"],
        "inspection": serialize_inspection(inspection),
    }


@router.get("/{inspection_id}/xai-image/{kind}")
def get_inspection_xai_image(
    inspection_id: int,
    kind: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    inspection = (
        db.query(Inspection)
        .filter(Inspection.id == inspection_id, inspection_read_scope(user))
        .first()
    )
    if inspection is None:
        raise HTTPException(status_code=404, detail="Inspection not found")
    xai = (inspection.yolo_results or {}).get("efficientnetv2_xai") or {}
    filename_key = {"crop": "crop_filename", "heatmap": "heatmap_filename"}.get(kind)
    if filename_key is None or not xai.get(filename_key):
        raise HTTPException(status_code=404, detail="XAI image not found")
    filename = xai[filename_key]
    if not isinstance(filename, str) or Path(filename).name != filename:
        raise HTTPException(status_code=404, detail="XAI image not found")
    path = XAI_IMAGE_DIR / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="XAI image file missing")
    media_type = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(path.suffix.lower())
    if media_type is None:
        raise HTTPException(status_code=404, detail="Unsupported XAI image")
    return Response(content=path.read_bytes(), media_type=media_type)
