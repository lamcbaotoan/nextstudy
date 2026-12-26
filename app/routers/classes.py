import secrets
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db_session
from app.security import hash_password, require_teacher, require_user

router = APIRouter(prefix="/api/classes", tags=["classes"])


class ClassCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    grade: str = ""
    school_year: str = ""


class ClassUpdate(BaseModel):
    name: Optional[str] = None
    grade: Optional[str] = None
    archived: Optional[bool] = None


class BulkStudentsRequest(BaseModel):
    names: List[str]
    default_password: str = "123456"


class JoinClassRequest(BaseModel):
    join_code: Optional[str] = None
    class_id: Optional[int] = None


class MemberStatusRequest(BaseModel):
    status: str = Field(..., pattern="^(approved|rejected)$")


class PostCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=150)
    content: str = Field(..., min_length=1)


def _gen_join_code(conn) -> str:
    for _ in range(10):
        code = secrets.token_hex(3).upper()
        if not conn.execute("SELECT id FROM classes WHERE join_code = ?", (code,)).fetchone():
            return code
    return secrets.token_hex(4).upper()


@router.get("")
def list_classes(user: dict = Depends(require_user)):
    with db_session() as conn:
        if user["role"] == "teacher":
            rows = conn.execute(
                """
                SELECT c.*,
                    (SELECT COUNT(*) FROM class_members cm WHERE cm.class_id = c.id AND cm.status = 'approved') AS student_count,
                    (SELECT COUNT(*) FROM class_members cm WHERE cm.class_id = c.id AND cm.status = 'pending') AS pending_count
                FROM classes c
                WHERE c.teacher_id = ?
                ORDER BY c.archived ASC, c.id DESC
                """,
                (user["id"],),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT c.*, u.fullname AS teacher_name, cm.status AS member_status,
                    (SELECT COUNT(*) FROM class_members cm2 WHERE cm2.class_id = c.id AND cm2.status = 'approved') AS student_count
                FROM class_members cm
                JOIN classes c ON c.id = cm.class_id
                JOIN users u ON u.id = c.teacher_id
                WHERE cm.student_id = ?
                ORDER BY c.id DESC
                """,
                (user["id"],),
            ).fetchall()
    return {"classes": [dict(r) for r in rows]}


@router.get("/search")
def search_classes(q: str = "", user: dict = Depends(require_user)):
    kw = f"%{q.strip()}%"
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT c.id, c.name, c.grade, c.school_year, c.join_code, u.fullname AS teacher_name,
                   (SELECT COUNT(*) FROM class_members cm WHERE cm.class_id = c.id AND cm.status = 'approved') AS student_count
            FROM classes c
            JOIN users u ON u.id = c.teacher_id
            WHERE c.archived = 0 AND (c.name LIKE ? OR c.join_code LIKE ? OR u.fullname LIKE ?)
            ORDER BY c.id DESC LIMIT 30
            """,
            (kw, kw, kw),
        ).fetchall()
    return {"classes": [dict(r) for r in rows]}


@router.post("")
def create_class(payload: ClassCreate, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        code = _gen_join_code(conn)
        cur = conn.execute(
            "INSERT INTO classes (teacher_id, name, grade, school_year, join_code) VALUES (?, ?, ?, ?, ?)",
            (teacher["id"], payload.name.strip(), payload.grade.strip(), payload.school_year.strip(), code),
        )
        cls = conn.execute("SELECT * FROM classes WHERE id = ?", (cur.lastrowid,)).fetchone()
    return {"class": dict(cls)}


@router.patch("/{class_id}")
def update_class(class_id: int, payload: ClassUpdate, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        cls = conn.execute("SELECT * FROM classes WHERE id = ? AND teacher_id = ?", (class_id, teacher["id"])).fetchone()
        if not cls:
            raise HTTPException(status_code=404, detail="Không tìm thấy lớp học.")
        if payload.name is not None:
            conn.execute("UPDATE classes SET name = ? WHERE id = ?", (payload.name.strip(), class_id))
        if payload.grade is not None:
            conn.execute("UPDATE classes SET grade = ? WHERE id = ?", (payload.grade.strip(), class_id))
        if payload.archived is not None:
            conn.execute("UPDATE classes SET archived = ? WHERE id = ?", (1 if payload.archived else 0, class_id))
        updated = conn.execute("SELECT * FROM classes WHERE id = ?", (class_id,)).fetchone()
    return {"class": dict(updated)}


@router.get("/{class_id}")
def get_class_detail(class_id: int, user: dict = Depends(require_user)):
    with db_session() as conn:
        cls = conn.execute(
            "SELECT c.*, u.fullname AS teacher_name FROM classes c JOIN users u ON u.id = c.teacher_id WHERE c.id = ?",
            (class_id,),
        ).fetchone()
        if not cls:
            raise HTTPException(status_code=404, detail="Không tìm thấy lớp học.")

        if user["role"] == "teacher" and cls["teacher_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Bạn không quản lý lớp này.")
        if user["role"] == "student":
            mem = conn.execute(
                "SELECT status FROM class_members WHERE class_id = ? AND student_id = ?",
                (class_id, user["id"]),
            ).fetchone()
            if not mem or mem["status"] != "approved":
                raise HTTPException(status_code=403, detail="Bạn chưa phải thành viên của lớp này.")

        members = conn.execute(
            """
            SELECT u.id, u.fullname, u.identifier, u.username, cm.status, cm.student_code, cm.joined_at
            FROM class_members cm
            JOIN users u ON u.id = cm.student_id
            WHERE cm.class_id = ?
            ORDER BY cm.status ASC, u.fullname ASC
            """,
            (class_id,),
        ).fetchall()

        posts = conn.execute(
            """
            SELECT p.*, u.fullname AS author_name
            FROM class_posts p
            JOIN users u ON u.id = p.author_id
            WHERE p.class_id = ?
            ORDER BY p.id DESC
            """,
            (class_id,),
        ).fetchall()

    return {
        "class": dict(cls),
        "members": [dict(m) for m in members],
        "posts": [dict(p) for p in posts],
    }


@router.post("/{class_id}/students/bulk")
def bulk_add_students(class_id: int, payload: BulkStudentsRequest, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        cls = conn.execute("SELECT id FROM classes WHERE id = ? AND teacher_id = ?", (class_id, teacher["id"])).fetchone()
        if not cls:
            raise HTTPException(status_code=404, detail="Không tìm thấy lớp học.")

        created = []
        pw_hash = hash_password(payload.default_password)
        for raw_name in payload.names:
            name = raw_name.strip()
            if not name:
                continue
            uname = f"hs_{class_id}_{secrets.token_hex(3)}"
            rec = f"AZT-QR-{secrets.token_hex(4).upper()}"
            cur = conn.execute(
                """
                INSERT INTO users (role, fullname, identifier, username, password_hash, created_by_teacher_id, recovery_code)
                VALUES ('student', ?, ?, ?, ?, ?, ?)
                """,
                (name, uname, uname, pw_hash, teacher["id"], rec),
            )
            sid = cur.lastrowid
            conn.execute(
                "INSERT INTO class_members (class_id, student_id, status) VALUES (?, ?, 'approved')",
                (class_id, sid),
            )
            created.append({"id": sid, "fullname": name, "username": uname, "password": payload.default_password})

    return {"created": created, "count": len(created)}


@router.post("/join")
def join_class(payload: JoinClassRequest, user: dict = Depends(require_user)):
    if user["role"] != "student":
        raise HTTPException(status_code=400, detail="Chỉ tài khoản Học sinh mới xin vào lớp.")

    with db_session() as conn:
        if payload.join_code:
            cls = conn.execute("SELECT * FROM classes WHERE upper(join_code) = ?", (payload.join_code.strip().upper(),)).fetchone()
            status_val = "approved"  # Direct code join auto-approves
        elif payload.class_id:
            cls = conn.execute("SELECT * FROM classes WHERE id = ?", (payload.class_id,)).fetchone()
            status_val = "pending"
        else:
            raise HTTPException(status_code=400, detail="Cần nhập mã lớp hoặc chọn lớp.")

        if not cls:
            raise HTTPException(status_code=404, detail="Không tìm thấy lớp học.")

        existing = conn.execute(
            "SELECT * FROM class_members WHERE class_id = ? AND student_id = ?",
            (cls["id"], user["id"]),
        ).fetchone()
        if existing:
            return {"status": existing["status"], "class": dict(cls)}

        conn.execute(
            "INSERT INTO class_members (class_id, student_id, status) VALUES (?, ?, ?)",
            (cls["id"], user["id"], status_val),
        )
    return {"status": status_val, "class": dict(cls)}


@router.patch("/{class_id}/members/{student_id}")
def update_member_status(
    class_id: int,
    student_id: int,
    payload: MemberStatusRequest,
    teacher: dict = Depends(require_teacher),
):
    with db_session() as conn:
        cls = conn.execute("SELECT id FROM classes WHERE id = ? AND teacher_id = ?", (class_id, teacher["id"])).fetchone()
        if not cls:
            raise HTTPException(status_code=404, detail="Không tìm thấy lớp học.")
        conn.execute(
            "UPDATE class_members SET status = ? WHERE class_id = ? AND student_id = ?",
            (payload.status, class_id, student_id),
        )
    return {"ok": True}


@router.post("/{class_id}/posts")
def create_class_post(class_id: int, payload: PostCreate, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        cls = conn.execute("SELECT id FROM classes WHERE id = ? AND teacher_id = ?", (class_id, teacher["id"])).fetchone()
        if not cls:
            raise HTTPException(status_code=404, detail="Không tìm thấy lớp học.")
        cur = conn.execute(
            "INSERT INTO class_posts (class_id, author_id, title, content) VALUES (?, ?, ?, ?)",
            (class_id, teacher["id"], payload.title.strip(), payload.content.strip()),
        )
        post = conn.execute("SELECT * FROM class_posts WHERE id = ?", (cur.lastrowid,)).fetchone()
    return {"post": dict(post)}
