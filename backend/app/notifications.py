"""Authenticated persistent inspection notifications and assessment reminders."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.auth import current_user
from app.inspection_history import inspection_read_scope
from app.severity_service import severity_level_for_score
from app.database import SessionLocal, engine
from app.models import Base, Notification, Inspection, InfrastructureAsset, User

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


def ensure_notifications_table():
    # Create only the new table. Existing tables/data remain untouched.
    Notification.__table__.create(bind=engine, checkfirst=True)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def serialize(item):
    return {"id": item.id, "category": item.category, "priority": item.priority,
            "title": item.title, "message": item.message, "inspection_id": item.inspection_id,
            "asset_id": item.asset_id, "is_read": item.is_read,
            "created_at": item.created_at.isoformat() if item.created_at else None}


def sync_notifications(db, user):
    user_id = user.id
    existing = {key for (key,) in db.query(Notification.event_key).filter(Notification.user_id == user_id).all()}
    inspections = (db.query(Inspection.id, Inspection.asset_id,
                            InfrastructureAsset.name.label("asset_name"),
                            Inspection.yolo_results["severity"].label("severity"))
                   .outerjoin(InfrastructureAsset, Inspection.asset_id == InfrastructureAsset.id)
                   .filter(inspection_read_scope(user)).order_by(Inspection.id).all())
    latest = {}
    pending = []

    def add(key, category, priority, title, message, inspection_id=None, asset_id=None):
        if key in existing:
            return
        pending.append(Notification(user_id=user_id, event_key=key, category=category,
                                    priority=priority, title=title, message=message,
                                    inspection_id=inspection_id, asset_id=asset_id))
        existing.add(key)

    for inspection in inspections:
        latest[inspection.asset_id] = inspection
        asset_name = inspection.asset_name if inspection.asset_name is not None else f"Asset #{inspection.asset_id}"
        add(f"inspection:{inspection.id}", "inspection", "info", "Inspection saved",
            f"Inspection #{inspection.id} for {asset_name} was saved.", inspection.id, inspection.asset_id)
        severity = inspection.severity or {}
        raw = severity.get("severity_score")
        level = severity_level_for_score(raw)
        if level in ("Moderate", "High", "Critical"):
            score = float(raw)
            priority = {"Moderate": "medium", "High": "high", "Critical": "critical"}[level]
            title = f"{level} review priority"
            advice = {"Moderate": "Schedule a detailed field inspection.",
                      "High": "Prioritize professional inspection.",
                      "Critical": "Arrange urgent professional assessment."}[level]
            legacy_key = f"{priority}:{inspection.id}"
            if legacy_key in existing:
                continue
            add(f"severity:v2:{inspection.id}", "severity", priority, title,
                f"Inspection #{inspection.id} for {asset_name} has an AI review score of {score:.2f}/100. {advice}", inspection.id, inspection.asset_id)

    # Asset reminders are generated only for assets belonging to the user's inspection
    # history, or for assets when the user has no inspections yet. This app's assets
    # are shared rather than assigned to specific users.
    assets = db.query(InfrastructureAsset).order_by(InfrastructureAsset.id).all()
    for asset in assets:
        if inspections and asset.id not in latest:
            continue
        record = latest.get(asset.id)
        severity = (record.severity or {}) if record else {}
        score = severity.get("severity_score")
        if severity_level_for_score(score) is None:
            add(f"assessment:{asset.id}", "assessment", "medium", "Assessment required",
                f"{asset.name} has no saved severity score for its latest inspection. Schedule an assessment.",
                record.id if record else None, asset.id)

    if pending:
        db.add_all(pending)
        db.commit()


@router.get("")
def list_notifications(user: User = Depends(current_user), db: Session = Depends(get_db)):
    sync_notifications(db, user)
    rows = (db.query(Notification).filter(Notification.user_id == user.id)
            .order_by(Notification.created_at.desc(), Notification.id.desc()).limit(200).all())
    return {"unread_count": sum(not row.is_read for row in rows),
            "notifications": [serialize(row) for row in rows]}


@router.patch("/read-all")
def mark_all_read(user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.query(Notification).filter(Notification.user_id == user.id, Notification.is_read.is_(False)).update(
        {Notification.is_read: True}, synchronize_session=False)
    db.commit()
    return {"message": "Notifications marked as read"}


@router.patch("/{notification_id}/read")
def mark_read(notification_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.query(Notification).filter(Notification.id == notification_id, Notification.user_id == user.id).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    item.is_read = True
    db.commit()
    db.refresh(item)
    return serialize(item)
