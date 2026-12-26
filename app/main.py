from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.db import BASE_DIR, UPLOAD_DIR, init_db
from app.routers import attempts, auth, bank, classes, exams

STATIC_DIR = BASE_DIR / "static"
STATIC_DIR.mkdir(parents=True, exist_ok=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="NextStudy — Nền tảng Kiểm tra, Đánh giá & Ôn tập",
    version="1.0.0",
    lifespan=lifespan,
)

app.include_router(auth.router)
app.include_router(classes.router)
app.include_router(bank.router)
app.include_router(exams.router)
app.include_router(attempts.router)

app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def serve_index():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/health")
def health_check():
    return {"status": "ok"}
