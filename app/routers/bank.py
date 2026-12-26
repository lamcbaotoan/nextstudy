import json
import random
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db_session
from app.security import require_teacher

router = APIRouter(prefix="/api/bank", tags=["bank"])


class BankQuestionCreate(BaseModel):
    subject: str = ""
    chapter: str = ""
    yccd: str = ""
    cognitive_level: str = Field(default="NB", pattern="^(NB|TH|VD|VDC)$")
    q_type: str = Field(..., pattern="^(single_choice|multi_choice|true_false|short_answer|essay)$")
    prompt: str = Field(..., min_length=1)
    options: List[str] = []
    answer: Any = None
    explanation: str = ""
    points: float = 1.0


class MatrixRule(BaseModel):
    subject: Optional[str] = None
    chapter: Optional[str] = None
    q_type: Optional[str] = None
    cognitive_level: Optional[str] = None
    count: int = Field(..., ge=1, le=100)


class MatrixDrawRequest(BaseModel):
    rules: List[MatrixRule]


@router.get("")
def list_bank_questions(
    subject: str = "",
    chapter: str = "",
    cognitive_level: str = "",
    q_type: str = "",
    q: str = "",
    teacher: dict = Depends(require_teacher),
):
    sql = "SELECT * FROM question_bank WHERE teacher_id = ?"
    params: list = [teacher["id"]]
    if subject:
        sql += " AND subject LIKE ?"
        params.append(f"%{subject}%")
    if chapter:
        sql += " AND chapter LIKE ?"
        params.append(f"%{chapter}%")
    if cognitive_level:
        sql += " AND cognitive_level = ?"
        params.append(cognitive_level)
    if q_type:
        sql += " AND q_type = ?"
        params.append(q_type)
    if q:
        sql += " AND (prompt LIKE ? OR yccd LIKE ?)"
        params.extend([f"%{q}%", f"%{q}%"])
    sql += " ORDER BY id DESC LIMIT 200"

    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()

    items = []
    for r in rows:
        d = dict(r)
        d["options"] = json.loads(d.pop("options_json"))
        d["answer"] = json.loads(d.pop("answer_json"))
        items.append(d)
    return {"questions": items}


@router.post("")
def create_bank_question(payload: BankQuestionCreate, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO question_bank (
                teacher_id, subject, chapter, yccd, cognitive_level,
                q_type, prompt, options_json, answer_json, explanation, points
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                teacher["id"],
                payload.subject.strip(),
                payload.chapter.strip(),
                payload.yccd.strip(),
                payload.cognitive_level,
                payload.q_type,
                payload.prompt.strip(),
                json.dumps(payload.options, ensure_ascii=False),
                json.dumps(payload.answer, ensure_ascii=False),
                payload.explanation.strip(),
                payload.points,
            ),
        )
        row = conn.execute("SELECT * FROM question_bank WHERE id = ?", (cur.lastrowid,)).fetchone()
    d = dict(row)
    d["options"] = json.loads(d.pop("options_json"))
    d["answer"] = json.loads(d.pop("answer_json"))
    return {"question": d}


@router.delete("/{qid}")
def delete_bank_question(qid: int, teacher: dict = Depends(require_teacher)):
    with db_session() as conn:
        res = conn.execute("DELETE FROM question_bank WHERE id = ? AND teacher_id = ?", (qid, teacher["id"]))
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Không tìm thấy câu hỏi.")
    return {"ok": True}


@router.post("/matrix-draw")
def draw_from_matrix(payload: MatrixDrawRequest, teacher: dict = Depends(require_teacher)):
    drawn = []
    used_ids = set()
    with db_session() as conn:
        for rule in payload.rules:
            sql = "SELECT * FROM question_bank WHERE teacher_id = ?"
            params: list = [teacher["id"]]
            if rule.subject:
                sql += " AND subject = ?"
                params.append(rule.subject)
            if rule.chapter:
                sql += " AND chapter = ?"
                params.append(rule.chapter)
            if rule.q_type:
                sql += " AND q_type = ?"
                params.append(rule.q_type)
            if rule.cognitive_level:
                sql += " AND cognitive_level = ?"
                params.append(rule.cognitive_level)
            rows = [dict(r) for r in conn.execute(sql, params).fetchall() if r["id"] not in used_ids]
            random.shuffle(rows)
            for r in rows[: rule.count]:
                used_ids.add(r["id"])
                r["options"] = json.loads(r.pop("options_json"))
                r["answer"] = json.loads(r.pop("answer_json"))
                drawn.append(r)

    return {"questions": drawn, "count": len(drawn)}
