
import os
import ctypes
from pathlib import Path

POSTGRES_BIN = r"C:\Program Files\PostgreSQL\17\bin"

os.environ["PATH"] = POSTGRES_BIN + os.pathsep + os.environ.get("PATH", "")
os.environ["PSYCOPG_IMPL"] = "python"

os.add_dll_directory(POSTGRES_BIN)
ctypes.CDLL(str(Path(POSTGRES_BIN) / "libpq.dll"))

from app.database import engine
from app.models import Base, Inspection

Base.metadata.create_all(
    bind=engine,
    tables=[Inspection.__table__],
    checkfirst=True
)

print("Inspection History table created successfully!")
