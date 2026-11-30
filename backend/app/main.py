
"""InfraScan FastAPI Backend with PostgreSQL."""
from app.auth import router as auth_router, current_user
from app.upload import router as upload_router
from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.quality_assessment import router as quality_router
from app.advanced_preprocessing import router as preprocessing_router
from app.yolo_detection import router as yolo_router
from app.inspection_history import router as inspection_router
from app.unet_segmentation import router as unet_router
from app.crack_type_classification import router as crack_type_router
from app.multiclass_detection import router as multiclass_router
from app.efficientnetv2_router import router as efficientnetv2_router
from app.severity_router import router as severity_router
from app.calibration_router import router as calibration_router
from app.efficientnetv2_xai_router import router as efficientnetv2_xai_router
from app.inspection_reports import router as reports_router
from app.notifications import router as notifications_router, ensure_notifications_table

from app.database import SessionLocal
from app.models import InfrastructureAsset
from app.monitoring import monitor_requests
from app.monitoring import router as monitoring_router

app = FastAPI(
    title="InfraScan API",
    description="Infrastructure Damage Assessment Backend",
    version="0.3.0",
)

from fastapi.middleware.cors import CORSMiddleware

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://infrascan-frontend-06pt.onrender.com",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)
app.include_router(auth_router)

app.include_router(
    upload_router,
    dependencies=[Depends(current_user)]
)
app.middleware("http")(monitor_requests)
app.include_router(monitoring_router)

app.include_router(
    quality_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    preprocessing_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    yolo_router,
    dependencies=[Depends(current_user)]
)

app.include_router(inspection_router)

app.include_router(
    unet_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    crack_type_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    multiclass_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    efficientnetv2_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    severity_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    calibration_router,
    dependencies=[Depends(current_user)]
)

app.include_router(
    efficientnetv2_xai_router,
    dependencies=[Depends(current_user)]
)

app.include_router(reports_router)
app.include_router(notifications_router)

@app.on_event("startup")
def initialize_notification_storage():
    ensure_notifications_table()

# Database connection for each request
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Request and response models
class AssetCreate(BaseModel):
    name: str = Field(min_length=1)
    type: str = Field(min_length=1)
    location: str = Field(min_length=1)
    condition: str = "Good"

    latitude: float | None = Field(
        default=None, ge=-90, le=90, allow_inf_nan=False
    )
    longitude: float | None = Field(
        default=None, ge=-180, le=180, allow_inf_nan=False
    )


class AssetResponse(AssetCreate):
    id: int

    model_config = {"from_attributes": True}


# Health endpoint
@app.get("/health", tags=["health"])
def health_check():
    return {
        "status": "ok",
        "service": "infrascan-api"
    }


# Require a valid JWT and an authorized role for asset operations.
def require_asset_user(user=Depends(current_user)):
    if user.role not in ("admin", "inspector"):
        raise HTTPException(status_code=403, detail="Asset access denied")
    return user


# Get all assets
@app.get(
    "/api/assets",
    response_model=list[AssetResponse],
    tags=["assets"],
    dependencies=[Depends(require_asset_user)]
)
def get_assets(db: Session = Depends(get_db)):
    return db.query(InfrastructureAsset).order_by(
        InfrastructureAsset.id
    ).all()


# Create asset
@app.post(
    "/api/assets",
    response_model=AssetResponse,
    status_code=201,
    tags=["assets"],
    dependencies=[Depends(require_asset_user)]
)
def create_asset(
    asset: AssetCreate,
    db: Session = Depends(get_db)
):
    new_asset = InfrastructureAsset(**asset.model_dump())

    db.add(new_asset)
    db.commit()
    db.refresh(new_asset)

    return new_asset


# Get asset by ID
@app.get(
    "/api/assets/{asset_id}",
    response_model=AssetResponse,
    tags=["assets"],
    dependencies=[Depends(require_asset_user)]
)
def get_asset(
    asset_id: int,
    db: Session = Depends(get_db)
):
    asset = db.get(InfrastructureAsset, asset_id)

    if not asset:
        raise HTTPException(
            status_code=404,
            detail="Asset not found"
        )

    return asset


# Update asset
@app.put(
    "/api/assets/{asset_id}",
    response_model=AssetResponse,
    tags=["assets"],
    dependencies=[Depends(require_asset_user)]
)
def update_asset(
    asset_id: int,
    data: AssetCreate,
    db: Session = Depends(get_db)
):
    asset = db.get(InfrastructureAsset, asset_id)

    if not asset:
        raise HTTPException(
            status_code=404,
            detail="Asset not found"
        )

    for key, value in data.model_dump().items():
        setattr(asset, key, value)

    db.commit()
    db.refresh(asset)

    return asset


# Delete asset
@app.delete(
    "/api/assets/{asset_id}",
    tags=["assets"],
    dependencies=[Depends(require_asset_user)]
)
def delete_asset(
    asset_id: int,
    db: Session = Depends(get_db)
):
    asset = db.get(InfrastructureAsset, asset_id)

    if not asset:
        raise HTTPException(
            status_code=404,
            detail="Asset not found"
        )

    db.delete(asset)
    db.commit()

    return {"message": "Asset deleted successfully"}
