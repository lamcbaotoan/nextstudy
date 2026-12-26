import datetime
import io
import json
import random
import secrets
from pathlib import Path
from typing import Any, Dict, List, Optional

from docx import Document
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from pydantic import BaseModel

from app.db import UPLOAD_DIR, db_session
from app.security import get_optional_user, require_teacher, require_user

router = APIRouter(prefix="/api", tags=["attempts"])


class StartAttemptRequest(BaseModel):
    guest_name: str = ""
    password: str = ""
    custom_info: Dict[str, Any] = {}
    mode_override: Optional[str] = None  # 'exam' | 'practice'


class SaveAnswerRequest(BaseModel):
    question_id: int
    answer: Any


class AntiCheatLogRequest(BaseModel):
    event: str = "tab_switch"
    detail: str = ""


class GradeEssayRequest(BaseModel):
    essay_scores: Dict[str, float] = {}
    teacher_comment: str = ""


def _parse_dt(val: str) -> Optional[datetime.datetime]:
    if not val:
        return None
    for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.datetime.strptime(val, fmt)
        except ValueError:
            continue
    return None


def _grade_question(q: dict, user_ans: Any, tf_scoring: List[float], essay_scores: dict) -> float:
    pts = float(q["points"] or 1.0)
    if q.get("awarded_full"):
        return pts

    q_type = q["q_type"]
    correct_ans = json.loads(q["answer_json"]) if isinstance(q["answer_json"], str) else q["answer"]

    if q_type == "essay":
        return float(essay_scores.get(str(q["id"]), 0.0))

    if user_ans is None or user_ans == "" or user_ans == []:
        return 0.0

    if q_type == "single_choice":
        try:
            return pts if int(user_ans) == int(correct_ans) else 0.0
        except (TypeError, ValueError):
            return 0.0

    if q_type == "multi_choice":
        if not isinstance(user_ans, list) or not isinstance(correct_ans, list):
            return 0.0
        u_set = {int(x) for x in user_ans}
        c_set = {int(x) for x in correct_ans}
        return pts if u_set == c_set and len(c_set) > 0 else 0.0

    if q_type == "true_false":
        if not isinstance(user_ans, dict) or not isinstance(correct_ans, dict):
            return 0.0
        total_items = len(correct_ans)
        if total_items == 0:
            return 0.0
        correct_count = 0
        for k, expected in correct_ans.items():
            if k in user_ans and bool(user_ans[k]) == bool(expected):
                correct_count += 1
        if correct_count == 0:
            return 0.0
        # Use tf_scoring percentages (e.g. [10, 25, 50, 100])
        idx = min(correct_count, len(tf_scoring)) - 1
        pct = float(tf_scoring[idx]) / 100.0 if idx >= 0 else 0.0
        return round(pts * pct, 4)

    if q_type == "short_answer":
        u_str = str(user_ans).strip().lower()
        if isinstance(correct_ans, list):
            valid = [str(a).strip().lower() for a in correct_ans]
        else:
            valid = [str(correct_ans).strip().lower()]
        return pts if u_str in valid else 0.0

    return 0.0


def _recompute_attempt_scores(conn, attempt_row, exam_row, questions_by_id: dict) -> dict:
    answers = json.loads(attempt_row["answers_json"] or "{}")
    essay_scores = json.loads(attempt_row["essay_scores_json"] or "{}")
    tf_scoring = json.loads(exam_row["tf_scoring_json"] or "[10, 25, 50, 100]")
    q_order = json.loads(attempt_row["question_order_json"] or "[]")

    auto_raw = 0.0
    essay_raw = 0.0
    max_raw = 0.0
    for qid in q_order:
        q = questions_by_id.get(qid)
        if not q:
            continue
        pts = float(q["points"] or 1.0)
        max_raw += pts
        sc = _grade_question(q, answers.get(str(qid)), tf_scoring, essay_scores)
        if q["q_type"] == "essay":
            essay_raw += sc
        else:
            auto_raw += sc

    total_raw = auto_raw + essay_raw
    total_10 = round((total_raw / max_raw) * 10.0, 2) if max_raw > 0 else 0.0
    has_essay = any(questions_by_id[qid]["q_type"] == "essay" for qid in q_order if qid in questions_by_id)
    new_status = attempt_row["status"]
    if new_status == "submitted" and not has_essay:
        new_status = "graded"

    conn.execute(
        """
        UPDATE attempts
        SET auto_score = ?, essay_score = ?, total_score = ?, max_score = 10.0, status = ?
        WHERE id = ?
        """,
        (round(auto_raw, 2), round(essay_raw, 2), total_10, new_status, attempt_row["id"]),
    )
    return {"auto_score": round(auto_raw, 2), "essay_score": round(essay_raw, 2), "total_score": total_10}


@router.post("/exams/{share_code}/start")
def start_attempt(
    share_code: str,
    payload: StartAttemptRequest,
    user: Optional[dict] = Depends(get_optional_user),
):
    with db_session() as conn:
        exam = conn.execute("SELECT * FROM exams WHERE share_code = ?", (share_code.strip(),)).fetchone()
        if not exam:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")

        # Access control
        if exam["access_type"] != "public":
            if not user:
                raise HTTPException(status_code=401, detail="Đề thi này yêu cầu đăng nhập tài khoản học sinh.")
            if user["role"] == "student":
                if exam["access_type"] == "class":
                    class_ids = set(json.loads(exam["assigned_class_ids_json"] or "[]"))
                    mem = conn.execute(
                        "SELECT class_id FROM class_members WHERE student_id = ? AND status = 'approved'",
                        (user["id"],),
                    ).fetchall()
                    if not (class_ids & {m["class_id"] for m in mem}):
                        raise HTTPException(status_code=403, detail="Bạn không thuộc lớp được giao đề thi này.")
                elif exam["access_type"] == "students":
                    allowed_ids = set(json.loads(exam["assigned_student_ids_json"] or "[]"))
                    if user["id"] not in allowed_ids:
                        raise HTTPException(status_code=403, detail="Bạn không nằm trong danh sách được làm đề này.")

        # Password check
        if exam["password"] and payload.password != exam["password"]:
            raise HTTPException(status_code=403, detail="Mật khẩu đề thi không chính xác.")

        # Schedule check
        now = datetime.datetime.now()
        open_dt = _parse_dt(exam["open_at"])
        close_dt = _parse_dt(exam["close_at"])
        if open_dt and now < open_dt:
            raise HTTPException(status_code=403, detail=f"Đề thi chưa mở (mở lúc {exam['open_at']}).")
        if close_dt and now > close_dt:
            raise HTTPException(status_code=403, detail="Đề thi đã hết hạn nộp bài.")

        # Max attempts check
        if exam["max_attempts"] > 0 and user:
            cnt = conn.execute(
                "SELECT COUNT(*) AS c FROM attempts WHERE exam_id = ? AND student_id = ? AND status != 'in_progress'",
                (exam["id"], user["id"]),
            ).fetchone()["c"]
            if cnt >= exam["max_attempts"]:
                raise HTTPException(status_code=403, detail=f"Bạn đã hết số lượt làm bài ({exam['max_attempts']} lượt).")

        if not user and not payload.guest_name.strip():
            raise HTTPException(status_code=400, detail="Vui lòng nhập họ tên trước khi làm bài.")

        groups = [
            dict(g)
            for g in conn.execute("SELECT * FROM exam_groups WHERE exam_id = ? ORDER BY order_index ASC", (exam["id"],)).fetchall()
        ]
        questions = [
            dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC", (exam["id"],)).fetchall()
        ]

        # Build question order with Azota's group/sub-exam/shuffle rules
        grouped: Dict[Optional[int], List[dict]] = {}
        for q in questions:
            grouped.setdefault(q["group_id"], []).append(q)

        group_list = [g for g in groups]
        if exam["shuffle_groups"] and len(group_list) > 1:
            random.shuffle(group_list)

        ordered_questions: List[dict] = []
        if group_list:
            for g in group_list:
                gq = list(grouped.get(g["id"], []))
                if exam["shuffle_questions"] and not g["fixed_questions"]:
                    random.shuffle(gq)
                if g["draw_count"] and g["draw_count"] > 0 and not g["fixed_questions"]:
                    gq = gq[: g["draw_count"]]
                ordered_questions.extend(gq)
            # Also include ungrouped questions
            ungrouped = list(grouped.get(None, []))
            if exam["shuffle_questions"]:
                random.shuffle(ungrouped)
            ordered_questions.extend(ungrouped)
        else:
            ordered_questions = list(questions)
            if exam["shuffle_questions"]:
                random.shuffle(ordered_questions)
            if exam["sub_exam_count"] and exam["sub_exam_count"] > 0:
                ordered_questions = ordered_questions[: exam["sub_exam_count"]]

        question_order = [q["id"] for q in ordered_questions]
        option_orders: Dict[str, List[int]] = {}
        for q in ordered_questions:
            opts = json.loads(q["options_json"] or "[]")
            idxs = list(range(len(opts)))
            if exam["shuffle_options"] and q["q_type"] in ("single_choice", "multi_choice") and not q["fixed_options"]:
                random.shuffle(idxs)
            option_orders[str(q["id"])] = idxs

        cur = conn.execute(
            """
            INSERT INTO attempts (
                exam_id, student_id, guest_name, custom_info_json,
                question_order_json, option_orders_json
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                exam["id"],
                user["id"] if user else None,
                payload.guest_name.strip() if not user else user["fullname"],
                json.dumps({**payload.custom_info, "mode_override": payload.mode_override}, ensure_ascii=False),
                json.dumps(question_order),
                json.dumps(option_orders),
            ),
        )
        attempt_id = cur.lastrowid

    return _build_attempt_session_payload(attempt_id)


def _build_attempt_session_payload(attempt_id: int) -> dict:
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy lượt làm bài.")
        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (att["exam_id"],)).fetchone()
        groups = {
            g["id"]: dict(g)
            for g in conn.execute("SELECT * FROM exam_groups WHERE exam_id = ?", (exam["id"],)).fetchall()
        }
        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ?", (exam["id"],)).fetchall()
        }

        q_order = json.loads(att["question_order_json"] or "[]")
        opt_orders = json.loads(att["option_orders_json"] or "{}")
        saved_answers = json.loads(att["answers_json"] or "{}")
        essay_files = json.loads(att["essay_files_json"] or "{}")

        sanitized_questions = []
        for idx, qid in enumerate(q_order):
            q = q_rows.get(qid)
            if not q:
                continue
            raw_opts = json.loads(q["options_json"] or "[]")
            o_order = opt_orders.get(str(qid), list(range(len(raw_opts))))
            ordered_opts = [{"orig_index": oi, "text": raw_opts[oi]} for oi in o_order if oi < len(raw_opts)]
            grp = groups.get(q["group_id"])
            sanitized_questions.append(
                {
                    "id": q["id"],
                    "display_index": idx + 1,
                    "q_type": q["q_type"],
                    "prompt": q["prompt"],
                    "options": ordered_opts,
                    "points": q["points"],
                    "group_id": q["group_id"],
                    "group_title": "" if exam["hide_group_titles"] else (grp["title"] if grp else ""),
                    "group_passage": grp["passage"] if grp else "",
                    "is_reading_group": bool(grp["is_reading_group"]) if grp else False,
                    "saved_answer": saved_answers.get(str(qid)),
                    "essay_files": essay_files.get(str(qid), []),
                }
            )

        c_info = json.loads(att["custom_info_json"] or "{}")
        effective_kind = c_info.get("mode_override") or exam["exam_kind"]
        return {
            "attempt_id": att["id"],
            "status": att["status"],
            "started_at": att["started_at"],
            "tab_violations": att["tab_violations"],
            "exam": {
                "id": exam["id"],
                "title": exam["title"],
                "subject": exam["subject"],
                "exam_kind": effective_kind,
                "duration_minutes": 0 if effective_kind == "practice" else exam["duration_minutes"],
                "anti_cheat_tab": False if effective_kind == "practice" else bool(exam["anti_cheat_tab"]),
                "block_copy_paste": bool(exam["block_copy_paste"]),
                "header_info": exam["header_info"],
                "computer_lab_mode": bool(exam["computer_lab_mode"]),
            },
            "questions": sanitized_questions,
        }


@router.get("/attempts/{attempt_id}/session")
def get_attempt_session(attempt_id: int):
    return _build_attempt_session_payload(attempt_id)


@router.post("/attempts/{attempt_id}/save-answer")
def save_answer(attempt_id: int, payload: SaveAnswerRequest):
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy lượt làm bài.")
        if att["status"] != "in_progress":
            raise HTTPException(status_code=400, detail="Bài thi đã được nộp.")

        answers = json.loads(att["answers_json"] or "{}")
        history = json.loads(att["answer_history_json"] or "[]")
        qid_str = str(payload.question_id)
        prev = answers.get(qid_str)
        answers[qid_str] = payload.answer
        if prev != payload.answer:
            history.append(
                {
                    "question_id": payload.question_id,
                    "from": prev,
                    "to": payload.answer,
                    "at": datetime.datetime.now().strftime("%H:%M:%S"),
                }
            )
        conn.execute(
            "UPDATE attempts SET answers_json = ?, answer_history_json = ? WHERE id = ?",
            (json.dumps(answers, ensure_ascii=False), json.dumps(history, ensure_ascii=False), attempt_id),
        )
    return {"ok": True}


@router.post("/attempts/{attempt_id}/check-question")
def check_practice_question(attempt_id: int, payload: SaveAnswerRequest):
    """Used in Practice Mode (Luyện tập) to immediately show right/wrong + explanation."""
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy lượt làm bài.")
        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (att["exam_id"],)).fetchone()
        q = conn.execute("SELECT * FROM exam_questions WHERE id = ? AND exam_id = ?", (payload.question_id, exam["id"])).fetchone()
        if not q:
            raise HTTPException(status_code=404, detail="Không tìm thấy câu hỏi.")

        # Save answer too
        answers = json.loads(att["answers_json"] or "{}")
        answers[str(payload.question_id)] = payload.answer
        conn.execute("UPDATE attempts SET answers_json = ? WHERE id = ?", (json.dumps(answers, ensure_ascii=False), attempt_id))

        tf_scoring = json.loads(exam["tf_scoring_json"] or "[10, 25, 50, 100]")
        qd = dict(q)
        earned = _grade_question(qd, payload.answer, tf_scoring, {})
        max_pts = float(qd["points"] or 1.0)
        return {
            "is_correct": earned >= max_pts and max_pts > 0,
            "earned_points": earned,
            "max_points": max_pts,
            "correct_answer": json.loads(qd["answer_json"] or "null"),
            "explanation": qd["explanation"],
        }


@router.post("/attempts/{attempt_id}/anti-cheat")
def log_anti_cheat(attempt_id: int, payload: AntiCheatLogRequest):
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att or att["status"] != "in_progress":
            return {"ok": False}
        logs = json.loads(att["anti_cheat_logs_json"] or "[]")
        logs.append(
            {
                "event": payload.event,
                "detail": payload.detail,
                "at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            }
        )
        conn.execute(
            "UPDATE attempts SET tab_violations = tab_violations + 1, anti_cheat_logs_json = ? WHERE id = ?",
            (json.dumps(logs, ensure_ascii=False), attempt_id),
        )
    return {"ok": True}


@router.post("/attempts/{attempt_id}/upload-essay")
async def upload_essay_file(
    attempt_id: int,
    question_id: int = Form(...),
    file: UploadFile = File(...),
):
    sub_dir = UPLOAD_DIR / "submissions" / str(attempt_id)
    sub_dir.mkdir(parents=True, exist_ok=True)
    ext = Path(file.filename or "file").suffix
    fname = f"q{question_id}_{secrets.token_hex(4)}{ext}"
    (sub_dir / fname).write_bytes(await file.read())
    url = f"/uploads/submissions/{attempt_id}/{fname}"

    with db_session() as conn:
        att = conn.execute("SELECT essay_files_json FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy lượt làm bài.")
        files_map = json.loads(att["essay_files_json"] or "{}")
        files_map.setdefault(str(question_id), []).append({"name": file.filename, "url": url})
        conn.execute(
            "UPDATE attempts SET essay_files_json = ? WHERE id = ?",
            (json.dumps(files_map, ensure_ascii=False), attempt_id),
        )
    return {"url": url, "name": file.filename}


@router.post("/attempts/{attempt_id}/submit")
def submit_attempt(attempt_id: int):
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy lượt làm bài.")
        if att["status"] != "in_progress":
            return {"attempt_id": attempt_id, "already_submitted": True}

        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (att["exam_id"],)).fetchone()
        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ?", (exam["id"],)).fetchall()
        }
        conn.execute(
            "UPDATE attempts SET status = 'submitted', submitted_at = datetime('now', 'localtime') WHERE id = ?",
            (attempt_id,),
        )
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        scores = _recompute_attempt_scores(conn, att, exam, q_rows)

    return {"attempt_id": attempt_id, **scores, "computer_lab_mode": bool(exam["computer_lab_mode"])}


@router.get("/attempts/{attempt_id}/result")
def get_attempt_result(attempt_id: int, user: Optional[dict] = Depends(get_optional_user)):
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy kết quả.")
        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (att["exam_id"],)).fetchone()

        is_teacher = user and user["role"] == "teacher"
        now = datetime.datetime.now()
        close_dt = _parse_dt(exam["close_at"])
        exam_closed = bool(close_dt and now >= close_dt)

        can_see_score = (
            is_teacher
            or exam["show_score_mode"] == "after_submit"
            or (exam["show_score_mode"] == "after_close" and exam_closed)
        )
        can_see_answers = (
            is_teacher
            or exam["show_answer_mode"] == "after_submit"
            or (exam["show_answer_mode"] == "after_close" and exam_closed)
            or (exam["show_answer_mode"] == "min_score" and att["total_score"] >= exam["show_answer_min_score"])
        )

        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ?", (exam["id"],)).fetchall()
        }
        q_order = json.loads(att["question_order_json"] or "[]")
        answers = json.loads(att["answers_json"] or "{}")
        essay_scores = json.loads(att["essay_scores_json"] or "{}")
        essay_files = json.loads(att["essay_files_json"] or "{}")
        tf_scoring = json.loads(exam["tf_scoring_json"] or "[10, 25, 50, 100]")

        items = []
        for idx, qid in enumerate(q_order):
            q = q_rows.get(qid)
            if not q:
                continue
            u_ans = answers.get(str(qid))
            earned = _grade_question(q, u_ans, tf_scoring, essay_scores)
            max_pts = float(q["points"] or 1.0)
            is_correct = earned >= max_pts and max_pts > 0

            correct_ans = json.loads(q["answer_json"] or "null")
            hide_this_correct = bool(exam["hide_wrong_answers"]) and not is_correct and not is_teacher

            items.append(
                {
                    "id": q["id"],
                    "display_index": idx + 1,
                    "q_type": q["q_type"],
                    "prompt": q["prompt"],
                    "options": json.loads(q["options_json"] or "[]"),
                    "user_answer": u_ans,
                    "earned_points": earned if can_see_score else None,
                    "max_points": max_pts,
                    "is_correct": is_correct if can_see_score else None,
                    "correct_answer": (None if (not can_see_answers or hide_this_correct) else correct_ans),
                    "explanation": ("" if (not can_see_answers or hide_this_correct) else q["explanation"]),
                    "essay_files": essay_files.get(str(qid), []),
                    "awarded_full": bool(q["awarded_full"]),
                }
            )

        return {
            "attempt": {
                "id": att["id"],
                "student_name": att["guest_name"],
                "status": att["status"],
                "started_at": att["started_at"],
                "submitted_at": att["submitted_at"],
                "tab_violations": att["tab_violations"],
                "anti_cheat_logs": json.loads(att["anti_cheat_logs_json"] or "[]") if is_teacher else [],
                "answer_history": json.loads(att["answer_history_json"] or "[]") if is_teacher else [],
                "total_score": att["total_score"] if can_see_score else None,
                "auto_score": att["auto_score"] if can_see_score else None,
                "essay_score": att["essay_score"] if can_see_score else None,
                "teacher_comment": att["teacher_comment"],
            },
            "exam": {
                "id": exam["id"],
                "title": exam["title"],
                "subject": exam["subject"],
                "share_code": exam["share_code"],
                "can_see_score": can_see_score,
                "can_see_answers": can_see_answers,
            },
            "items": items,
        }


@router.get("/my-attempts")
def list_my_attempts(user: dict = Depends(require_user)):
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT a.id, a.exam_id, a.status, a.total_score, a.tab_violations, a.started_at, a.submitted_at,
                   e.title AS exam_title, e.subject, e.share_code, e.exam_kind
            FROM attempts a
            JOIN exams e ON e.id = a.exam_id
            WHERE a.student_id = ?
            ORDER BY a.id DESC LIMIT 100
            """,
            (user["id"],),
        ).fetchall()
    return {"attempts": [dict(r) for r in rows]}


@router.post("/attempts/{attempt_id}/grade-essay")
def grade_essay(attempt_id: int, payload: GradeEssayRequest, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        if not att:
            raise HTTPException(status_code=404, detail="Không tìm thấy bài làm.")
        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (att["exam_id"],)).fetchone()
        conn.execute(
            "UPDATE attempts SET essay_scores_json = ?, teacher_comment = ?, status = 'graded' WHERE id = ?",
            (json.dumps(payload.essay_scores), payload.teacher_comment, attempt_id),
        )
        att = conn.execute("SELECT * FROM attempts WHERE id = ?", (attempt_id,)).fetchone()
        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ?", (exam["id"],)).fetchall()
        }
        scores = _recompute_attempt_scores(conn, att, exam, q_rows)
    return {"ok": True, **scores}


@router.post("/exams/{exam_id}/award-question/{question_id}")
def award_question_full(exam_id: int, question_id: int, teacher: dict = Depends(require_teacher)):
    """Azota 'Hưởng điểm' feature: grant full points for a question across all attempts."""
    with db_session() as conn:
        exam = conn.execute("SELECT * FROM exams WHERE id = ? AND teacher_id = ?", (exam_id, teacher["id"])).fetchone()
        if not exam:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")
        conn.execute("UPDATE exam_questions SET awarded_full = 1 WHERE id = ? AND exam_id = ?", (question_id, exam_id))
        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ?", (exam_id,)).fetchall()
        }
        atts = conn.execute("SELECT * FROM attempts WHERE exam_id = ? AND status != 'in_progress'", (exam_id,)).fetchall()
        for att in atts:
            _recompute_attempt_scores(conn, att, exam, q_rows)
    return {"ok": True, "regraded_attempts": len(atts)}


@router.post("/exams/{exam_id}/regrade")
def regrade_exam(exam_id: int, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        exam = conn.execute("SELECT * FROM exams WHERE id = ? AND teacher_id = ?", (exam_id, teacher["id"])).fetchone()
        if not exam:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")
        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ?", (exam_id,)).fetchall()
        }
        atts = conn.execute("SELECT * FROM attempts WHERE exam_id = ? AND status != 'in_progress'", (exam_id,)).fetchall()
        for att in atts:
            _recompute_attempt_scores(conn, att, exam, q_rows)
    return {"ok": True, "regraded_attempts": len(atts)}


@router.get("/exams/{exam_id}/analytics")
def exam_analytics(exam_id: int, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (exam_id,)).fetchone()
        if not exam:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")

        atts = [
            dict(a)
            for a in conn.execute(
                "SELECT * FROM attempts WHERE exam_id = ? AND status != 'in_progress' ORDER BY id DESC",
                (exam_id,),
            ).fetchall()
        ]
        q_rows = {
            q["id"]: dict(q)
            for q in conn.execute("SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC", (exam_id,)).fetchall()
        }
        tf_scoring = json.loads(exam["tf_scoring_json"] or "[10, 25, 50, 100]")

        scores = [a["total_score"] for a in atts]
        avg_score = round(sum(scores) / len(scores), 2) if scores else 0.0
        le_1 = sum(1 for s in scores if s <= 1.0)
        ge_5 = sum(1 for s in scores if s >= 5.0)

        # Score histogram 0..10
        bins = {str(i): 0 for i in range(11)}
        for s in scores:
            b = min(10, max(0, int(round(s))))
            bins[str(b)] += 1

        # Item analysis
        q_stats = {qid: {"id": qid, "prompt": q["prompt"][:80], "correct": 0, "total": 0} for qid, q in q_rows.items()}
        for a in atts:
            ans_map = json.loads(a["answers_json"] or "{}")
            es_map = json.loads(a["essay_scores_json"] or "{}")
            for qid, q in q_rows.items():
                if qid not in json.loads(a["question_order_json"] or "[]"):
                    continue
                q_stats[qid]["total"] += 1
                earned = _grade_question(q, ans_map.get(str(qid)), tf_scoring, es_map)
                if earned >= float(q["points"] or 1.0):
                    q_stats[qid]["correct"] += 1

        item_analysis = []
        for idx, (qid, st) in enumerate(q_stats.items(), start=1):
            tot = st["total"]
            wrong = tot - st["correct"]
            pct_correct = round((st["correct"] / tot) * 100, 1) if tot > 0 else 0.0
            item_analysis.append(
                {
                    "index": idx,
                    "question_id": qid,
                    "prompt": st["prompt"],
                    "correct_count": st["correct"],
                    "wrong_count": wrong,
                    "total_count": tot,
                    "correct_rate": pct_correct,
                }
            )

        most_missed = sorted(item_analysis, key=lambda x: x["wrong_count"], reverse=True)[:5]

        return {
            "exam": {"id": exam["id"], "title": exam["title"], "share_code": exam["share_code"]},
            "summary": {
                "total_attempts": len(atts),
                "avg_score": avg_score,
                "le_1": le_1,
                "ge_5": ge_5,
            },
            "distribution": bins,
            "item_analysis": item_analysis,
            "most_missed": most_missed,
            "attempts": [
                {
                    "id": a["id"],
                    "student_name": a["guest_name"],
                    "status": a["status"],
                    "total_score": a["total_score"],
                    "tab_violations": a["tab_violations"],
                    "submitted_at": a["submitted_at"],
                }
                for a in atts
            ],
        }


@router.get("/exams/{exam_id}/export-excel")
def export_exam_excel(exam_id: int, teacher: dict = Depends(require_teacher)):
    data = exam_analytics(exam_id, teacher)
    wb = Workbook()

    ws1 = wb.active
    ws1.title = "Bang diem"
    ws1.append(["STT", "Họ và tên", "Trạng thái", "Điểm (thang 10)", "Số lần thoát tab", "Thời gian nộp"])
    for i, a in enumerate(data["attempts"], start=1):
        ws1.append([i, a["student_name"], a["status"], a["total_score"], a["tab_violations"], a["submitted_at"]])

    ws2 = wb.create_sheet("Pho diem")
    ws2.append(["Mốc điểm", "Số lượng học sinh"])
    for k, v in data["distribution"].items():
        ws2.append([k, v])

    ws3 = wb.create_sheet("Phan tich cau hoi")
    ws3.append(["Câu", "Nội dung tóm tắt", "Số lượt làm", "Số câu đúng", "Số câu sai", "Tỷ lệ đúng (%)"])
    for item in data["item_analysis"]:
        ws3.append([item["index"], item["prompt"], item["total_count"], item["correct_count"], item["wrong_count"], item["correct_rate"]])

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="ket_qua_de_{exam_id}.xlsx"'},
    )


@router.get("/exams/{exam_id}/export-docx")
def export_exam_docx(exam_id: int, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        exam = conn.execute("SELECT * FROM exams WHERE id = ?", (exam_id,)).fetchone()
        if not exam:
            raise HTTPException(status_code=404, detail="Không tìm thấy đề thi.")
        qs = conn.execute("SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY order_index ASC", (exam_id,)).fetchall()

    doc = Document()
    doc.add_heading(exam["title"], level=1)
    if exam["subject"]:
        doc.add_paragraph(f"Môn: {exam['subject']} | Thời gian: {exam['duration_minutes']} phút")

    for i, q in enumerate(qs, start=1):
        doc.add_paragraph(f"Câu {i}. {q['prompt']}")
        opts = json.loads(q["options_json"] or "[]")
        if q["q_type"] in ("single_choice", "multi_choice"):
            for oi, opt in enumerate(opts):
                doc.add_paragraph(f"   {chr(65 + oi)}. {opt}")
        elif q["q_type"] == "true_false":
            for oi, opt in enumerate(opts):
                doc.add_paragraph(f"   {chr(97 + oi)}) {opt}")

    doc.add_paragraph("HẾT")
    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="de_thi_{exam_id}.docx"'},
    )
