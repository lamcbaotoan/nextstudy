import datetime
import re
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field

from app.db import db_session
from app.security import (
    SESSION_COOKIE_NAME,
    SESSION_MAX_AGE,
    create_session_token,
    hash_password,
    require_teacher,
    require_user,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    birth_year: int = Field(..., ge=1926, le=2022)
    role: str = Field(..., pattern="^(teacher|student)$")
    fullname: str = Field(..., min_length=1, max_length=120)
    identifier: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=4, max_length=128)
    parent_email: Optional[str] = None


class LoginRequest(BaseModel):
    identifier: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class PreferencesRequest(BaseModel):
    dark_mode: Optional[bool] = None
    language: Optional[str] = Field(default=None, pattern="^(vi|en)$")


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=4, max_length=128)
    recovery_code: Optional[str] = None


class TeacherCreateStudentRequest(BaseModel):
    fullname: str = Field(..., min_length=1, max_length=120)
    username: Optional[str] = None
    password: str = Field(default="123456", min_length=4, max_length=64)
    class_id: Optional[int] = None


class ResetStudentPasswordRequest(BaseModel):
    student_id: int
    new_password: str = Field(..., min_length=4, max_length=64)


class ProfileUpdateRequest(BaseModel):
    fullname: str = Field(..., min_length=1, max_length=120)
    email: Optional[str] = None
    phone: Optional[str] = None
    parent_email: Optional[str] = None


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=4, max_length=128)


def _set_auth_cookie(response: Response, user_id: int) -> str:
    token = create_session_token(user_id)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        max_age=SESSION_MAX_AGE,
        samesite="lax",
    )
    return token


def _serialize_user(row) -> dict:
    d = dict(row)
    d.pop("password_hash", None)
    return d


@router.post("/register")
def register(payload: RegisterRequest, response: Response):
    current_year = datetime.datetime.now().year
    age = current_year - payload.birth_year

    if age < 16 and payload.role != "student":
        raise HTTPException(
            status_code=400,
            detail="Người dùng dưới 16 tuổi chỉ được đăng ký tài khoản Học sinh.",
        )

    parent_email = (payload.parent_email or "").strip()
    if age < 16 and not parent_email:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập email của cha mẹ / người giám hộ.",
        )

    ident = payload.identifier.strip().lower()
    is_email = "@" in ident
    is_phone = bool(re.match(r"^\+?\d{8,15}$", ident))
    if not (is_email or is_phone):
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập đúng số điện thoại hoặc email.",
        )

    recovery_code = f"AZT-QR-{secrets.token_hex(4).upper()}"
    pw_hash = hash_password(payload.password)

    with db_session() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE identifier = ? OR email = ? OR phone = ?",
            (ident, ident if is_email else None, ident if is_phone else None),
        ).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="Số điện thoại hoặc email đã được đăng ký.")

        cur = conn.execute(
            """
            INSERT INTO users (
                role, fullname, identifier, email, phone, password_hash,
                birth_year, parent_email, recovery_code
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.role,
                payload.fullname.strip(),
                ident,
                ident if is_email else None,
                ident if is_phone else None,
                pw_hash,
                payload.birth_year,
                parent_email if age < 16 else None,
                recovery_code,
            ),
        )
        uid = cur.lastrowid
        user = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()

    token = _set_auth_cookie(response, uid)
    return {
        "user": _serialize_user(user),
        "token": token,
        "parent_notice": (
            f"Đã ghi nhận email phụ huynh ({parent_email}). Bạn có thể làm bài ngay."
            if age < 16
            else None
        ),
    }


@router.post("/login")
def login(payload: LoginRequest, response: Response):
    ident = payload.identifier.strip().lower()
    with db_session() as conn:
        user = conn.execute(
            """
            SELECT * FROM users
            WHERE lower(identifier) = ? OR lower(username) = ? OR lower(email) = ? OR phone = ?
            """,
            (ident, ident, ident, ident),
        ).fetchone()

    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sai tài khoản hoặc mật khẩu.",
        )

    token = _set_auth_cookie(response, user["id"])
    return {"user": _serialize_user(user), "token": token}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(SESSION_COOKIE_NAME)
    return {"ok": True}


@router.post("/switch-role")
def switch_role(user: dict = Depends(require_user)):
    new_role = "student" if user["role"] == "teacher" else "teacher"
    if new_role == "teacher" and user.get("birth_year"):
        age = datetime.datetime.now().year - int(user["birth_year"])
        if age < 16:
            raise HTTPException(
                status_code=403,
                detail="Tài khoản dưới 16 tuổi không thể chuyển sang vai trò Giáo viên.",
            )
    with db_session() as conn:
        conn.execute("UPDATE users SET role = ? WHERE id = ?", (new_role, user["id"]))
        updated = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return {"user": _serialize_user(updated)}


@router.get("/me")
def me(user: dict = Depends(require_user)):
    return {"user": user}


@router.patch("/preferences")
def update_preferences(payload: PreferencesRequest, user: dict = Depends(require_user)):
    with db_session() as conn:
        if payload.dark_mode is not None:
            conn.execute("UPDATE users SET dark_mode = ? WHERE id = ?", (1 if payload.dark_mode else 0, user["id"]))
        if payload.language is not None:
            conn.execute("UPDATE users SET language = ? WHERE id = ?", (payload.language, user["id"]))
        updated = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return {"user": _serialize_user(updated)}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest):
    ident = payload.identifier.strip().lower()
    with db_session() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE lower(identifier) = ? OR lower(username) = ? OR lower(email) = ?",
            (ident, ident, ident),
        ).fetchone()
        if not user:
            raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản phù hợp.")

        if payload.recovery_code:
            if (user["recovery_code"] or "").upper() != payload.recovery_code.strip().upper():
                raise HTTPException(status_code=400, detail="Mã QR khôi phục không chính xác.")
            conn.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (hash_password(payload.new_password), user["id"]),
            )
            return {"ok": True, "message": "Đã đặt lại mật khẩu thành công bằng mã khôi phục."}

        # Self-hosted instant reset if recovery code not supplied (with simulated SMS/email note)
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(payload.new_password), user["id"]),
        )
    return {
        "ok": True,
        "message": "Đã cập nhật mật khẩu mới thành công. Bạn có thể đăng nhập ngay.",
    }


@router.post("/teacher/create-student")
def teacher_create_student(payload: TeacherCreateStudentRequest, teacher: dict = Depends(require_teacher)):
    base = re.sub(r"[^a-z0-9]", "", payload.fullname.lower())[:10] or "hs"
    uname = (payload.username or f"{base}{secrets.randbelow(9000)+1000}").strip().lower()
    pw_hash = hash_password(payload.password)
    recovery_code = f"AZT-QR-{secrets.token_hex(4).upper()}"

    with db_session() as conn:
        if conn.execute("SELECT id FROM users WHERE lower(username) = ? OR lower(identifier) = ?", (uname, uname)).fetchone():
            uname = f"{uname}{secrets.randbelow(99)}"

        cur = conn.execute(
            """
            INSERT INTO users (
                role, fullname, identifier, username, password_hash,
                created_by_teacher_id, recovery_code
            ) VALUES ('student', ?, ?, ?, ?, ?, ?)
            """,
            (payload.fullname.strip(), uname, uname, pw_hash, teacher["id"], recovery_code),
        )
        sid = cur.lastrowid

        if payload.class_id:
            cls = conn.execute(
                "SELECT id FROM classes WHERE id = ? AND teacher_id = ?",
                (payload.class_id, teacher["id"]),
            ).fetchone()
            if cls:
                conn.execute(
                    "INSERT OR IGNORE INTO class_members (class_id, student_id, status) VALUES (?, ?, 'approved')",
                    (payload.class_id, sid),
                )

    return {
        "student": {
            "id": sid,
            "fullname": payload.fullname.strip(),
            "username": uname,
            "password": payload.password,
        }
    }


@router.post("/teacher/reset-student-password")
def teacher_reset_student_password(payload: ResetStudentPasswordRequest, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        allowed = conn.execute(
            """
            SELECT u.id FROM users u
            LEFT JOIN class_members cm ON cm.student_id = u.id
            LEFT JOIN classes c ON c.id = cm.class_id
            WHERE u.id = ? AND u.role = 'student'
              AND (u.created_by_teacher_id = ? OR c.teacher_id = ?)
            """,
            (payload.student_id, teacher["id"], teacher["id"]),
        ).fetchone()
        if not allowed:
            raise HTTPException(status_code=403, detail="Bạn không có quyền đặt lại mật khẩu cho học sinh này.")

        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(payload.new_password), payload.student_id),
        )
    return {"ok": True}


@router.patch("/profile")
def update_profile(payload: ProfileUpdateRequest, user: dict = Depends(require_user)):
    with db_session() as conn:
        conn.execute(
            """
            UPDATE users SET fullname = ?, email = ?, phone = ?, parent_email = ?
            WHERE id = ?
            """,
            (
                payload.fullname.strip(),
                (payload.email or "").strip() or None,
                (payload.phone or "").strip() or None,
                (payload.parent_email or "").strip() or None,
                user["id"],
            ),
        )
        updated = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return {"user": _serialize_user(updated)}


@router.post("/change-password")
def change_password(payload: ChangePasswordRequest, user: dict = Depends(require_user)):
    with db_session() as conn:
        row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not row or not verify_password(payload.old_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Mật khẩu hiện tại không chính xác.")
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(payload.new_password), user["id"]),
        )
    return {"ok": True}


@router.get("/teacher/students")
def list_teacher_students(teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT DISTINCT u.id, u.fullname, u.identifier, u.username, u.email, u.phone, u.created_at
            FROM users u
            LEFT JOIN class_members cm ON cm.student_id = u.id
            LEFT JOIN classes c ON c.id = cm.class_id
            WHERE u.role = 'student' AND (u.created_by_teacher_id = ? OR c.teacher_id = ?)
            ORDER BY u.id DESC
            """,
            (teacher["id"], teacher["id"]),
        ).fetchall()
    return {"students": [dict(r) for r in rows]}
