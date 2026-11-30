
import os
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

# Locate infra.env inside the backend folder
BASE_DIR = Path(__file__).resolve().parent.parent

load_dotenv(BASE_DIR / "infra.env")

DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is missing from infra.env")

engine = create_engine(DATABASE_URL, pool_pre_ping=True)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine
)

def check_connection():
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return True
