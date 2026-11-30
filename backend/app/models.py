
from sqlalchemy import Column, Integer, String, Float, UniqueConstraint
from sqlalchemy.orm import declarative_base

Base = declarative_base()


class InfrastructureAsset(Base):
    __tablename__ = "infrastructure_assets"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(150), nullable=False)
    type = Column(String(50), nullable=False)
    location = Column(String(255), nullable=False)
    condition = Column(String(50), nullable=False, default="Good")
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)



from sqlalchemy import Boolean, DateTime
from sqlalchemy.sql import func


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(150), nullable=False)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(30), nullable=False, default="inspector")
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(
        DateTime(timezone=True),
        server_default=func.now()
    )


from sqlalchemy import ForeignKey, JSON, Text
from sqlalchemy.orm import relationship


class Inspection(Base):
    __tablename__ = "inspections"

    id = Column(Integer, primary_key=True, index=True)

    asset_id = Column(
        Integer,
        ForeignKey("infrastructure_assets.id"),
        nullable=False
    )

    user_id = Column(
        Integer,
        ForeignKey("users.id"),
        nullable=False
    )

    image_filename = Column(String(255), nullable=False)
    image_path = Column(String(500), nullable=True)

    notes = Column(Text, nullable=True)

    quality_results = Column(JSON, nullable=True)
    preprocessing_results = Column(JSON, nullable=True)
    yolo_results = Column(JSON, nullable=True)

    created_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False
    )

    asset = relationship("InfrastructureAsset")
    user = relationship("User")


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    event_key = Column(String(120), nullable=False)
    category = Column(String(40), nullable=False)
    priority = Column(String(20), nullable=False, default="info")
    title = Column(String(180), nullable=False)
    message = Column(Text, nullable=False)
    inspection_id = Column(Integer, ForeignKey("inspections.id"), nullable=True)
    asset_id = Column(Integer, ForeignKey("infrastructure_assets.id"), nullable=True)
    is_read = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    __table_args__ = (UniqueConstraint("user_id", "event_key", name="uq_notification_user_event"),)
