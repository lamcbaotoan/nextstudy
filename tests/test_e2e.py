import tempfile
from pathlib import Path

import app.db as db_mod
from fastapi.testclient import TestClient

# Use isolated temp database so operational data/toolontapthi.db stays clean
_tmp_db = Path(tempfile.gettempdir()) / "toolontapthi_test_e2e.db"
if _tmp_db.exists():
    _tmp_db.unlink()
db_mod.DB_PATH = _tmp_db

from app.main import app  # noqa: E402


def run_all():
    with TestClient(app) as client:
        # 1. Health & Index
        assert client.get("/health").status_code == 200
        assert client.get("/").status_code == 200

        # 2. Register under-16 restriction check
        r_bad = client.post(
            "/api/auth/register",
            json={
                "birth_year": 2015,
                "role": "teacher",
                "fullname": "Be 11 Tuoi",
                "identifier": "kid@test.local",
                "password": "123456",
            },
        )
        assert r_bad.status_code == 400

        r_kid = client.post(
            "/api/auth/register",
            json={
                "birth_year": 2015,
                "role": "student",
                "fullname": "Be 11 Tuoi",
                "identifier": "kid11@test.local",
                "password": "123456",
                "parent_email": "parent@test.local",
            },
        )
        assert r_kid.status_code == 200, r_kid.text

        # 3. Register a Teacher (>=16) & login
        r_reg_t = client.post(
            "/api/auth/register",
            json={
                "birth_year": 1995,
                "role": "teacher",
                "fullname": "Giao Vien Test",
                "identifier": "gv@test.local",
                "password": "123456",
            },
        )
        assert r_reg_t.status_code == 200, r_reg_t.text

        # 4. Parse Azota-formatted text
        sample_text = """
PHẦN I. Trắc nghiệm
Câu 1. 1 + 1 = ?
A. 1
*B. 2
C. 3
D. 4
Lời giải
1 + 1 = 2.

PHẦN II. Đúng - Sai
Câu 2. Số 4:
*a) Là số chẵn.
b) Là số lẻ.
*c) Chia hết cho 2.
d) Lớn hơn 10.

PHẦN III. Trả lời ngắn
Câu 3. Thủ đô Việt Nam?
Đáp án: Hà Nội | Ha Noi
"""
        r_parse = client.post("/api/exams/parse", data={"raw_text": sample_text})
        assert r_parse.status_code == 200, r_parse.text
        parsed = r_parse.json()
        assert parsed["total_questions"] == 3

        # 5. Create exam & take it
        r_create = client.post(
            "/api/exams",
            json={
                "title": "E2E Test Exam",
                "subject": "Toán",
                "exam_kind": "exam",
                "duration_minutes": 15,
                "access_type": "public",
                "groups": parsed["groups"],
                "questions": parsed["questions"],
            },
        )
        assert r_create.status_code == 200, r_create.text
        ex = r_create.json()["exam"]
        share_code = ex["share_code"]

        r_start = client.post(f"/api/exams/{share_code}/start", json={"guest_name": "Tester"})
        assert r_start.status_code == 200, r_start.text
        ses = r_start.json()
        att_id = ses["attempt_id"]
        qs = ses["questions"]

        client.post(f"/api/attempts/{att_id}/save-answer", json={"question_id": qs[0]["id"], "answer": 1})
        client.post(
            f"/api/attempts/{att_id}/save-answer",
            json={"question_id": qs[1]["id"], "answer": {"0": True, "1": False, "2": True, "3": True}},
        )
        client.post(f"/api/attempts/{att_id}/save-answer", json={"question_id": qs[2]["id"], "answer": "ha noi"})

        r_sub = client.post(f"/api/attempts/{att_id}/submit")
        assert r_sub.status_code == 200
        assert r_sub.json()["total_score"] == 8.33, r_sub.json()

        # 6. Analytics, Excel & Word export
        r_ana = client.get(f"/api/exams/{ex['id']}/analytics")
        assert r_ana.status_code == 200
        assert r_ana.json()["summary"]["total_attempts"] == 1

        assert client.get(f"/api/exams/{ex['id']}/export-excel").status_code == 200
        assert client.get(f"/api/exams/{ex['id']}/export-docx").status_code == 200

    if _tmp_db.exists():
        _tmp_db.unlink()
    print("ALL E2E TESTS PASSED!")


if __name__ == "__main__":
    run_all()
