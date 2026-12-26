import hashlib
import hmac
import os
import secrets
from typing import Optional

from fastapi import Cookie, HTTPException, Request, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from app.db import db_session

SECRET_KEY = os.environ.get("TOOLONTAPTHI_SECRET", "azota-clone-local-secret-key-2026")
SESSION_COOKIE_NAME = "azt_session"
SESSION_MAX_AGE = 60 * 60 * 24 * 14  # 14 days

_serializer = URLSafeTimedSerializer(SECRET_KEY)


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if "$" not in stored_hash:
        return False
    salt, hex_digest = stored_hash.split("$", 1)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return hmac.compare_digest(dk.hex(), hex_digest)


def create_session_token(user_id: int) -> str:
    return _serializer.dumps({"uid": user_id})


def decode_session_token(token: str) -> Optional[int]:
    try:
        data = _serializer.loads(token, max_age=SESSION_MAX_AGE)
        return int(data["uid"])
    except (BadSignature, SignatureExpired, KeyError, ValueError, TypeError):
        return None


def get_optional_user(
    request: Request,
    azt_session: Optional[str] = Cookie(default=None),
) -> Optional[dict]:
    token = azt_session or request.headers.get("X-Session-Token")
    if not token:
        return None
    uid = decode_session_token(token)
    if not uid:
        return None
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT id, role, fullname, identifier, email, phone, username,
                   birth_year, parent_email, parent_verified, dark_mode, language,
                   recovery_code, created_at
            FROM users WHERE id = ?
            """,
            (uid,),
        ).fetchone()
    return dict(row) if row else None


def require_user(
    request: Request,
    azt_session: Optional[str] = Cookie(default=None),
) -> dict:
    user = get_optional_user(request, azt_session)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Vui lòng đăng nhập để tiếp tục.",
        )
    return user


def require_teacher(
    request: Request,
    azt_session: Optional[str] = Cookie(default=None),
) -> dict:
    user = require_user(request, azt_session)
    if user["role"] != "teacher":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ tài khoản Giáo viên mới có quyền thực hiện thao tác này.",
        )
    return user
