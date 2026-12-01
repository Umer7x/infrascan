
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr, Field
from pwdlib import PasswordHash
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.database import SessionLocal
from app.models import User
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / "infra.env")

SECRET_KEY = os.getenv("JWT_SECRET_KEY")

if not SECRET_KEY or len(SECRET_KEY) < 32:
    raise RuntimeError("Set a strong JWT_SECRET_KEY in infra.env")

ALGORITHM = "HS256"

# Supported user roles

VALID_ROLES = (
    "admin",
    "inspector",
    "civil_engineer",
    "maintenance_engineer",
    "infrastructure_manager",
)

ROLE_LABELS = {
    "admin": "Administrator",
    "inspector": "Infrastructure Inspector",
    "civil_engineer": "Civil Engineer",
    "maintenance_engineer": "Maintenance Engineer",
    "infrastructure_manager": "Infrastructure Manager",
}

password_hash = PasswordHash.recommended()
security = HTTPBearer()

router = APIRouter(
    prefix="/api",
    tags=["authentication"]
)


# Database session

def get_db():
    db = SessionLocal()

    try:
        yield db
    finally:
        db.close()


# Request and response schemas

class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserResponse(BaseModel):
    id: int
    name: str
    email: EmailStr
    role: str

    model_config = {"from_attributes": True}


class RoleUpdateRequest(BaseModel):
    role: str


# User registration

@router.post(
    "/auth/register",
    response_model=UserResponse,
    status_code=201,
)
def register(
    data: RegisterRequest,
    db: Session = Depends(get_db),
):
    email = data.email.lower()

    existing = db.query(User).filter(
        func.lower(User.email) == email
    ).first()

    if existing:
        raise HTTPException(
            409,
            "Email already registered",
        )

    user = User(
        name=data.name.strip(),
        email=email,
        password_hash=password_hash.hash(data.password),
        role="inspector",
        is_active=True,
    )

    try:
        db.add(user)
        db.commit()
        db.refresh(user)

    except Exception:
        db.rollback()
        raise

    return user


# User login

@router.post("/auth/login")
def login(
    data: LoginRequest,
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(
        func.lower(User.email) == data.email.lower()
    ).first()

    if not user or not password_hash.verify(
        data.password,
        user.password_hash,
    ):
        raise HTTPException(
            401,
            "Invalid email or password",
        )

    if not user.is_active:
        raise HTTPException(
            403,
            "Account disabled",
        )

    expiry = datetime.now(timezone.utc) + timedelta(
        minutes=60
    )

    token = jwt.encode(
        {
            "sub": str(user.id),
            "exp": expiry,
        },
        SECRET_KEY,
        algorithm=ALGORITHM,
    )

    return {
        "access_token": token,
        "token_type": "bearer",
    }


# Authenticate current user

def current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db),
):
    try:
        payload = jwt.decode(
            credentials.credentials,
            SECRET_KEY,
            algorithms=[ALGORITHM],
            options={"require": ["exp", "sub"]},
        )

        user_id = int(payload["sub"])

    except (
        jwt.InvalidTokenError,
        KeyError,
        ValueError,
        TypeError,
    ):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Invalid or expired token",
        )

    user = db.get(User, user_id)

    if not user or not user.is_active:
        raise HTTPException(
            401,
            "User unavailable",
        )

    if user.role not in VALID_ROLES:
        raise HTTPException(
            403,
            "Invalid user role",
        )

    return user


# Reusable role-based authorization

def require_roles(*allowed_roles):

    def check_role(
        user: User = Depends(current_user),
    ):
        if user.role not in allowed_roles:
            raise HTTPException(
                status_code=403,
                detail="Access denied for your role",
            )

        return user

    return check_role


# Administrator authorization

def require_admin(
    user: User = Depends(current_user),
):
    if user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Admin access required",
        )

    return user


# Current user profile

@router.get(
    "/auth/me",
    response_model=UserResponse,
)
def get_me(
    user: User = Depends(current_user),
):
    return user


# Administrator: list all users

@router.get(
    "/admin/users",
    response_model=list[UserResponse],
)
def list_users(
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return db.query(User).all()


# Administrator: list available roles

@router.get("/admin/roles")
def list_roles(
    user: User = Depends(require_admin),
):
    return [
        {
            "value": role,
            "label": ROLE_LABELS[role],
        }
        for role in VALID_ROLES
    ]


# Administrator: assign or update user role

@router.patch(
    "/admin/users/{user_id}/role",
    response_model=UserResponse,
)
def update_user_role(
    user_id: int,
    data: RoleUpdateRequest,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if data.role not in VALID_ROLES:
        raise HTTPException(
            400,
            "Invalid role",
        )

    target = db.get(User, user_id)

    if not target:
        raise HTTPException(
            404,
            "User not found",
        )

    if target.id == admin.id:
        raise HTTPException(
            400,
            "You cannot change your own administrator role",
        )

    target.role = data.role

    try:
        db.commit()
        db.refresh(target)

    except Exception:
        db.rollback()
        raise

    return target
