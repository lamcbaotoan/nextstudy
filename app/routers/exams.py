import datetime
import json
import secrets
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.db import db_session
from app.parser import parse_exam_content
from app.security import get_optional_user, require_teacher, require_user

router = APIRouter(prefix="/api/exams", tags=["exams"])


class GroupPayload(BaseModel):
    title: str
    passage: str = ""
    is_reading_group: bool = False
    fixed_questions: bool = False
    fixed_options: bool = False
    draw_count: int = 0


class QuestionPayload(BaseModel):
    group_index: Optional[int] = None
    q_type: str = Field(..., pattern="^(single_choice|multi_choice|true_false|short_answer|essay)$")
    prompt: str
    options: List[str] = []
    answer: Any = None
    explanation: str = ""
    points: float = 1.0
    yccd: str = ""
    cognitive_level: str = "NB"
    fixed_options: bool = False


class ExamCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    subject: str = ""
    grade: str = ""
    purpose: str = ""
    exam_kind: str = Field(default="exam", pattern="^(exam|practice)$")
    duration_minutes: int = Field(default=45, ge=0, le=600)
    open_at: str = ""
    close_at: str = ""
    access_type: str = Field(default="public", pattern="^(public|class|students)$")
    assigned_class_ids: List[int] = []
    assigned_student_ids: List[int] = []
    max_attempts: int = Field(default=0, ge=0)
    password: str = ""
    computer_lab_mode: bool = False
    anti_cheat_tab: bool = False
    block_copy_paste: bool = False
    shuffle_questions: bool = False
    shuffle_options: bool = False
    shuffle_groups: bool = False
    sub_exam_count: int = 0
    hide_group_titles: bool = False
    header_info: str = ""
    custom_fields: List[Dict[str, Any]] = []
    show_score_mode: str = Field(default="after_submit", pattern="^(never|after_submit|after_close)$")
    show_answer_mode: str = Field(default="after_submit", pattern="^(never|after_submit|after_close|min_score)$")
    show_answer_min_score: float = 5.0
    hide_wrong_answers: bool = False
    tf_scoring: List[float] = [10, 25, 50, 100]
    is_published: bool = True
    groups: List[GroupPayload] = []
    questions: List[QuestionPayload] = []


class ShareTeacherRequest(BaseModel):
    identifier: str
    permission: str = Field(default="grade", pattern="^(edit|grade|proctor|proctor_grade)$")


def _gen_share_code(conn) -> str:
    for _ in range(10):
        code = secrets.token_urlsafe(5).replace("-", "").replace("_", "")[:8]
        if not conn.execute("SELECT id FROM exams WHERE share_code = ?", (code,)).fetchone():
            return code
    return secrets.token_hex(4)


def _deserialize_exam(row, include_questions: bool = False, conn=None) -> dict:
    d = dict(row)
    d["assigned_class_ids"] = json.loads(d.pop("assigned_class_ids_json", "[]"))
    d["assigned_student_ids"] = json.loads(d.pop("assigned_student_ids_json", "[]"))
    d["custom_fields"] = json.loads(d.pop("custom_fields_json", "[]"))
    d["tf_scoring"] = json.loads(d.pop("tf_scoring_json", "[10, 25, 50, 100]"))
    d["edit_history"] = json.loads(d.pop("edit_history_json", "[]"))
    d["has_password"] = bool(d.get("password"))

    if include_questions and conn is not None:
        groups = [
            dict(g)
            for g in conn.execute(
                "SELECT * FROM exam_groups WHERE exam_id = ? ORDER BY order_index ASC",
                (d["id"],),
            ).fetchall()
        ]
        qs = []
        for q in conn.execute(
            "SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC",
            (d["id"],),
        ).fetchall():
            qd = dict(q)
            qd["options"] = json.loads(qd.pop("options_json", "[]"))
            qd["answer"] = json.loads(qd.pop("answer_json", "null"))
            qs.append(qd)
        d["groups"] = groups
        d["questions"] = qs
    return d


@router.post("/parse-guest")
async def parse_exam_guest(
    raw_text: Optional[str] = Form(default=None),
    file: Optional[UploadFile] = File(default=None),
):
    """Parse exam in-memory for guest/temporary practice without saving to database."""
    if file is not None:
        fname = (file.filename or "").lower()
        content = await file.read()
        if fname.endswith(".docx"):
            parsed = parse_exam_content(docx_bytes=content)
        elif fname.endswith(".txt") or fname.endswith(".tex") or fname.endswith(".md"):
            parsed = parse_exam_content(raw_text=content.decode("utf-8", errors="replace"))
        else:
            raise HTTPException(
                status_code=400,
                detail="Hiện hỗ trợ file .docx, .txt, .tex, .md hoặc dán trực tiếp văn bản.",
            )
    elif raw_text:
        parsed = parse_exam_content(raw_text=raw_text)
    else:
        raise HTTPException(status_code=400, detail="Vui lòng nhập nội dung đề hoặc tải lên file .docx.")
    return parsed


@router.post("/parse")
async def parse_exam(
    raw_text: Optional[str] = Form(default=None),
    file: Optional[UploadFile] = File(default=None),
    teacher: dict = Depends(require_teacher),
):
    if file is not None:
        fname = (file.filename or "").lower()
        content = await file.read()
        if fname.endswith(".docx"):
            parsed = parse_exam_content(docx_bytes=content)
        elif fname.endswith(".txt") or fname.endswith(".tex") or fname.endswith(".md"):
            parsed = parse_exam_content(raw_text=content.decode("utf-8", errors="replace"))
        else:
            raise HTTPException(
                status_code=400,
                detail="Hiện hỗ trợ file .docx, .txt, .tex, .md hoặc dán trực tiếp văn bản.",
            )
    elif raw_text:
        parsed = parse_exam_content(raw_text=raw_text)
    else:
        raise HTTPException(status_code=400, detail="Vui lòng nhập nội dung đề hoặc tải lên file .docx.")

    return parsed


@router.get("")
def list_exams(user: dict = Depends(require_user)):
    with db_session() as conn:
        if user["role"] == "teacher":
            rows = conn.execute(
                """
                SELECT e.*,
                    (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
                    (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id AND a.status != 'in_progress') AS attempt_count,
                    'owner' AS my_permission
                FROM exams e
                WHERE e.teacher_id = ?
                UNION ALL
                SELECT e.*,
                    (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
                    (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id AND a.status != 'in_progress') AS attempt_count,
                    es.permission AS my_permission
                FROM exam_shares es
                JOIN exams e ON e.id = es.exam_id
                WHERE es.teacher_id = ?
                ORDER BY id DESC
                """,
                (user["id"], user["id"]),
            ).fetchall()
            return {"exams": [_deserialize_exam(r) for r in rows]}
        else:
            # Student sees exams assigned to their approved classes, directly to them, or public exams
            my_class_ids = {
                r["class_id"]
                for r in conn.execute(
                    "SELECT class_id FROM class_members WHERE student_id = ? AND status = 'approved'",
                    (user["id"],),
                ).fetchall()
            }
            rows = conn.execute(
                """
                SELECT e.*, u.fullname AS teacher_name,
                    (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
                    (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id AND a.student_id = ? AND a.status != 'in_progress') AS my_attempts,
                    (SELECT MAX(a.total_score) FROM attempts a WHERE a.exam_id = e.id AND a.student_id = ? AND a.status != 'in_progress') AS best_score
                FROM exams e
                JOIN users u ON u.id = e.teacher_id
                WHERE e.is_published = 1
                ORDER BY e.id DESC
                """,
                (user["id"], user["id"]),
            ).fetchall()
            visible = []
            for r in rows:
                ed = _deserialize_exam(r)
                if ed["access_type"] == "public":
                    visible.append(ed)
                elif ed["access_type"] == "class" and set(ed["assigned_class_ids"]) & my_class_ids:
                    visible.append(ed)
                elif ed["access_type"] == "students" and user["id"] in ed["assigned_student_ids"]:
                    visible.append(ed)
            return {"exams": visible}


@router.post("")
def create_exam(payload: ExamCreate, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        share_code = _gen_share_code(conn)
        cur = conn.execute(
            """
            INSERT INTO exams (
                teacher_id, share_code, title, subject, grade, purpose, exam_kind,
                duration_minutes, open_at, close_at, access_type,
                assigned_class_ids_json, assigned_student_ids_json,
                max_attempts, password, computer_lab_mode, anti_cheat_tab, block_copy_paste,
                shuffle_questions, shuffle_options, shuffle_groups, sub_exam_count,
                hide_group_titles, header_info, custom_fields_json,
                show_score_mode, show_answer_mode, show_answer_min_score,
                hide_wrong_answers, tf_scoring_json, is_published
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                teacher["id"],
                share_code,
                payload.title.strip(),
                payload.subject.strip(),
                payload.grade.strip(),
                payload.purpose.strip(),
                payload.exam_kind,
                payload.duration_minutes,
                payload.open_at,
                payload.close_at,
                payload.access_type,
                json.dumps(payload.assigned_class_ids),
                json.dumps(payload.assigned_student_ids),
                payload.max_attempts,
                payload.password,
                1 if payload.computer_lab_mode else 0,
                1 if payload.anti_cheat_tab else 0,
                1 if payload.block_copy_paste else 0,
                1 if payload.shuffle_questions else 0,
                1 if payload.shuffle_options else 0,
                1 if payload.shuffle_groups else 0,
                payload.sub_exam_count,
                1 if payload.hide_group_titles else 0,
                payload.header_info,
                json.dumps(payload.custom_fields, ensure_ascii=False),
                payload.show_score_mode,
                payload.show_answer_mode,
                payload.show_answer_min_score,
                1 if payload.hide_wrong_answers else 0,
                json.dumps(payload.tf_scoring),
                1 if payload.is_published else 0,
            ),
        )
        exam_id = cur.lastrowid

        group_ids: List[int] = []
        for idx, grp in enumerate(payload.groups):
            g_cur = conn.execute(
                """
                INSERT INTO exam_groups (
                    exam_id, order_index, title, passage, is_reading_group,
                    fixed_questions, fixed_options, draw_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    exam_id,
                    idx,
                    grp.title,
                    grp.passage,
                    1 if grp.is_reading_group else 0,
                    1 if grp.fixed_questions else 0,
                    1 if grp.fixed_options else 0,
                    grp.draw_count,
                ),
            )
            group_ids.append(g_cur.lastrowid)

        for idx, q in enumerate(payload.questions):
            gid = group_ids[q.group_index] if (q.group_index is not None and 0 <= q.group_index < len(group_ids)) else None
            conn.execute(
                """
                INSERT INTO exam_questions (
                    exam_id, group_id, order_index, q_type, prompt, options_json,
                    answer_json, explanation, points, yccd, cognitive_level, fixed_options
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    exam_id,
                    gid,
                    idx,
                    q.q_type,
                    q.prompt,
                    json.dumps(q.options, ensure_ascii=False),
                    json.dumps(q.answer, ensure_ascii=False),
                    q.explanation,
                    q.points,
                    q.yccd,
                    q.cognitive_level,
                    1 if q.fixed_options else 0,
                ),
            )

        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (exam_id,)).fetchone()
        return {"exam": _deserialize_exam(exam, include_questions=True, conn=conn)}


@router.get("/share/{share_code}")
def get_exam_by_share_code(share_code: str, user: Optional[dict] = Depends(get_optional_user)):
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT e.*, u.fullname AS teacher_name,
                   (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count
            FROM exams e
            JOIN users u ON u.id = e.teacher_id
            WHERE e.share_code = ?
            """,
            (share_code.strip(),),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi với mã chia sẻ này.")

        ed = _deserialize_exam(row)
        ed.pop("password", None)
        return {"exam": ed}


@router.get("/{exam_id}")
def get_exam_detail(exam_id: int, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM exams WHERE id = ?", (exam_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")
        if row["teacher_id"] != teacher["id"]:
            share = conn.execute(
                "SELECT permission FROM exam_shares WHERE exam_id = ? AND teacher_id = ?",
                (exam_id, teacher["id"]),
            ).fetchone()
            if not share:
                raise HTTPException(status_code=403, detail="Bạn không có quyền xem đề thi này.")
        return {"exam": _deserialize_exam(row, include_questions=True, conn=conn)}


@router.put("/{exam_id}")
def update_exam(exam_id: int, payload: ExamCreate, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM exams WHERE id = ?", (exam_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")
        if row["teacher_id"] != teacher["id"]:
            share = conn.execute(
                "SELECT permission FROM exam_shares WHERE exam_id = ? AND teacher_id = ? AND permission = 'edit'",
                (exam_id, teacher["id"]),
            ).fetchone()
            if not share:
                raise HTTPException(status_code=403, detail="Bạn không có quyền sửa đề thi này.")

        history = json.loads(row["edit_history_json"] or "[]")
        history.append(
            {
                "edited_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "edited_by": teacher["fullname"],
                "note": "Cập nhật nội dung / cấu hình đề thi",
            }
        )

        conn.execute(
            """
            UPDATE exams SET
                title=?, subject=?, grade=?, purpose=?, exam_kind=?, duration_minutes=?,
                open_at=?, close_at=?, access_type=?, assigned_class_ids_json=?, assigned_student_ids_json=?,
                max_attempts=?, password=?, computer_lab_mode=?, anti_cheat_tab=?, block_copy_paste=?,
                shuffle_questions=?, shuffle_options=?, shuffle_groups=?, sub_exam_count=?,
                hide_group_titles=?, header_info=?, custom_fields_json=?,
                show_score_mode=?, show_answer_mode=?, show_answer_min_score=?,
                hide_wrong_answers=?, tf_scoring_json=?, is_published=?,
                edit_history_json=?, updated_at=datetime('now', 'localtime')
            WHERE id=?
            """,
            (
                payload.title.strip(),
                payload.subject.strip(),
                payload.grade.strip(),
                payload.purpose.strip(),
                payload.exam_kind,
                payload.duration_minutes,
                payload.open_at,
                payload.close_at,
                payload.access_type,
                json.dumps(payload.assigned_class_ids),
                json.dumps(payload.assigned_student_ids),
                payload.max_attempts,
                payload.password,
                1 if payload.computer_lab_mode else 0,
                1 if payload.anti_cheat_tab else 0,
                1 if payload.block_copy_paste else 0,
                1 if payload.shuffle_questions else 0,
                1 if payload.shuffle_options else 0,
                1 if payload.shuffle_groups else 0,
                payload.sub_exam_count,
                1 if payload.hide_group_titles else 0,
                payload.header_info,
                json.dumps(payload.custom_fields, ensure_ascii=False),
                payload.show_score_mode,
                payload.show_answer_mode,
                payload.show_answer_min_score,
                1 if payload.hide_wrong_answers else 0,
                json.dumps(payload.tf_scoring),
                1 if payload.is_published else 0,
                json.dumps(history, ensure_ascii=False),
                exam_id,
            ),
        )

        # Replace groups & questions cleanly
        conn.execute("DELETE FROM exam_questions WHERE exam_id = ?", (exam_id,))
        conn.execute("DELETE FROM exam_groups WHERE exam_id = ?", (exam_id,))

        group_ids: List[int] = []
        for idx, grp in enumerate(payload.groups):
            g_cur = conn.execute(
                """
                INSERT INTO exam_groups (
                    exam_id, order_index, title, passage, is_reading_group,
                    fixed_questions, fixed_options, draw_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    exam_id,
                    idx,
                    grp.title,
                    grp.passage,
                    1 if grp.is_reading_group else 0,
                    1 if grp.fixed_questions else 0,
                    1 if grp.fixed_options else 0,
                    grp.draw_count,
                ),
            )
            group_ids.append(g_cur.lastrowid)

        for idx, q in enumerate(payload.questions):
            gid = group_ids[q.group_index] if (q.group_index is not None and 0 <= q.group_index < len(group_ids)) else None
            conn.execute(
                """
                INSERT INTO exam_questions (
                    exam_id, group_id, order_index, q_type, prompt, options_json,
                    answer_json, explanation, points, yccd, cognitive_level, fixed_options
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    exam_id,
                    gid,
                    idx,
                    q.q_type,
                    q.prompt,
                    json.dumps(q.options, ensure_ascii=False),
                    json.dumps(q.answer, ensure_ascii=False),
                    q.explanation,
                    q.points,
                    q.yccd,
                    q.cognitive_level,
                    1 if q.fixed_options else 0,
                ),
            )

        updated = conn.execute("SELECT * FROM exams WHERE id = ?", (exam_id,)).fetchone()
        return {"exam": _deserialize_exam(updated, include_questions=True, conn=conn)}


@router.delete("/{exam_id}")
def delete_exam(exam_id: int, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        res = conn.execute("DELETE FROM exams WHERE id = ? AND teacher_id = ?", (exam_id, teacher["id"]))
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi hoặc bạn không phải chủ đề.")
    return {"ok": True}


@router.post("/{exam_id}/share-teacher")
def share_exam_with_teacher(exam_id: int, payload: ShareTeacherRequest, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        exam = conn.execute("SELECT id FROM exams WHERE id = ? AND teacher_id = ?", (exam_id, teacher["id"])).fetchone()
        if not exam:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")
        colleague = conn.execute(
            "SELECT id, fullname FROM users WHERE role = 'teacher' AND (lower(identifier) = ? OR lower(email) = ? OR phone = ?)",
            (payload.identifier.strip().lower(), payload.identifier.strip().lower(), payload.identifier.strip()),
        ).fetchone()
        if not colleague:
            raise HTTPException(status_code=404, detail="Không tìm thấy giáo viên với thông tin đã nhập.")
        conn.execute(
            """
            INSERT INTO exam_shares (exam_id, teacher_id, permission) VALUES (?, ?, ?)
            ON CONFLICT(exam_id, teacher_id) DO UPDATE SET permission = excluded.permission
            """,
            (exam_id, colleague["id"], payload.permission),
        )
    return {"ok": True, "shared_with": colleague["fullname"], "permission": payload.permission}
