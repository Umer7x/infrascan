
import os
import ctypes
from pathlib import Path

import uvicorn

POSTGRES_BIN = r"C:\Program Files\PostgreSQL\17\bin"

os.environ["PATH"] = POSTGRES_BIN + os.pathsep + os.environ.get("PATH", "")
os.environ["PSYCOPG_IMPL"] = "python"

os.add_dll_directory(POSTGRES_BIN)
ctypes.CDLL(str(Path(POSTGRES_BIN) / "libpq.dll"))

if __name__ == "__main__":
    print("Starting InfraScan Backend...")
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=8000,
        reload=False
    )
