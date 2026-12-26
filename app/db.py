import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterable, List, Optional

import httpx2

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
UPLOAD_DIR = BASE_DIR / "uploads"
DB_PATH = DATA_DIR / "toolontapthi.db"

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
(UPLOAD_DIR / "exam_images").mkdir(parents=True, exist_ok=True)
(UPLOAD_DIR / "submissions").mkdir(parents=True, exist_ok=True)


class D1Row(dict):
    """Dict subclass supporting both key['col'] and index[0] access like sqlite3.Row."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


class D1Cursor:
    def __init__(self, rows: List[dict], meta: dict):
        self._rows = [D1Row(r) for r in rows]
        self.lastrowid = meta.get("last_row_id")
        self.rowcount = meta.get("changes", len(self._rows))

    def fetchone(self) -> Optional[D1Row]:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> List[D1Row]:
        return self._rows


class D1Connection:
    """Minimal sqlite3-compatible connection backed by Cloudflare D1 REST API."""

    def __init__(self, account_id: str, database_id: str, api_token: str):
        self.url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/d1/database/{database_id}/query"
        self.client = httpx2.Client(
            headers={
                "Authorization": f"Bearer {api_token}",
                "Content-Type": "application/json",
            },
            timeout=20.0,
        )

    def execute(self, sql: str, params: Iterable[Any] = ()) -> D1Cursor:
        clean_params = []
        for p in params or ():
            if isinstance(p, bool):
                clean_params.append(1 if p else 0)
            else:
                clean_params.append(p)
        resp = self.client.post(self.url, json={"sql": sql, "params": clean_params})
        resp.raise_for_status()
        data = resp.json()
        if not data.get("success"):
            raise RuntimeError(f"Cloudflare D1 error: {data.get('errors')}")
        first = (data.get("result") or [{}])[0]
        return D1Cursor(first.get("results") or [], first.get("meta") or {})

    def executescript(self, script: str) -> None:
        for stmt in script.split(";"):
            s = stmt.strip()
            if s:
                self.execute(s)

    def commit(self) -> None:
        pass

    def rollback(self) -> None:
        pass

    def close(self) -> None:
        self.client.close()


def _use_d1() -> bool:
    return bool(
        os.environ.get("CF_ACCOUNT_ID")
        and os.environ.get("CF_D1_DATABASE_ID")
        and os.environ.get("CF_API_TOKEN")
    )


def get_connection():
    if _use_d1():
        return D1Connection(
            os.environ["CF_ACCOUNT_ID"],
            os.environ["CF_D1_DATABASE_ID"],
            os.environ["CF_API_TOKEN"],
        )
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def db_session():
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    if _use_d1():
        # Schema is already provisioned on Cloudflare D1
        return
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                role TEXT NOT NULL CHECK (role IN ('teacher', 'student')),
                fullname TEXT NOT NULL,
                identifier TEXT NOT NULL UNIQUE,
                email TEXT,
                phone TEXT,
                username TEXT UNIQUE,
                password_hash TEXT NOT NULL,
                birth_year INTEGER,
                parent_email TEXT,
                parent_verified INTEGER NOT NULL DEFAULT 0,
                created_by_teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                recovery_code TEXT,
                dark_mode INTEGER NOT NULL DEFAULT 0,
                language TEXT NOT NULL DEFAULT 'vi',
                created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS classes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                grade TEXT DEFAULT '',
                school_year TEXT DEFAULT '',
                join_code TEXT NOT NULL UNIQUE,
                archived INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS class_members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
                student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
                student_code TEXT DEFAULT '',
                joined_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                UNIQUE(class_id, student_id)
            );

            CREATE TABLE IF NOT EXISTS class_posts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
                author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS question_bank (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                subject TEXT DEFAULT '',
                chapter TEXT DEFAULT '',
                yccd TEXT DEFAULT '',
                cognitive_level TEXT DEFAULT 'NB' CHECK (cognitive_level IN ('NB', 'TH', 'VD', 'VDC')),
                q_type TEXT NOT NULL CHECK (q_type IN ('single_choice', 'multi_choice', 'true_false', 'short_answer', 'essay')),
                prompt TEXT NOT NULL,
                options_json TEXT NOT NULL DEFAULT '[]',
                answer_json TEXT NOT NULL DEFAULT 'null',
                explanation TEXT DEFAULT '',
                points REAL NOT NULL DEFAULT 1.0,
                created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS exams (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                share_code TEXT NOT NULL UNIQUE,
                title TEXT NOT NULL,
                subject TEXT DEFAULT '',
                grade TEXT DEFAULT '',
                purpose TEXT DEFAULT '',
                exam_kind TEXT NOT NULL DEFAULT 'exam' CHECK (exam_kind IN ('exam', 'practice')),
                duration_minutes INTEGER NOT NULL DEFAULT 45,
                open_at TEXT DEFAULT '',
                close_at TEXT DEFAULT '',
                access_type TEXT NOT NULL DEFAULT 'public' CHECK (access_type IN ('public', 'class', 'students')),
                assigned_class_ids_json TEXT NOT NULL DEFAULT '[]',
                assigned_student_ids_json TEXT NOT NULL DEFAULT '[]',
                max_attempts INTEGER NOT NULL DEFAULT 0,
                password TEXT DEFAULT '',
                computer_lab_mode INTEGER NOT NULL DEFAULT 0,
                anti_cheat_tab INTEGER NOT NULL DEFAULT 0,
                block_copy_paste INTEGER NOT NULL DEFAULT 0,
                shuffle_questions INTEGER NOT NULL DEFAULT 0,
                shuffle_options INTEGER NOT NULL DEFAULT 0,
                shuffle_groups INTEGER NOT NULL DEFAULT 0,
                sub_exam_count INTEGER NOT NULL DEFAULT 0,
                hide_group_titles INTEGER NOT NULL DEFAULT 0,
                header_info TEXT DEFAULT '',
                custom_fields_json TEXT NOT NULL DEFAULT '[]',
                show_score_mode TEXT NOT NULL DEFAULT 'after_submit' CHECK (show_score_mode IN ('never', 'after_submit', 'after_close')),
                show_answer_mode TEXT NOT NULL DEFAULT 'after_submit' CHECK (show_answer_mode IN ('never', 'after_submit', 'after_close', 'min_score')),
                show_answer_min_score REAL NOT NULL DEFAULT 5.0,
                hide_wrong_answers INTEGER NOT NULL DEFAULT 0,
                tf_scoring_json TEXT NOT NULL DEFAULT '[10, 25, 50, 100]',
                is_published INTEGER NOT NULL DEFAULT 1,
                edit_history_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS exam_groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
                order_index INTEGER NOT NULL,
                title TEXT NOT NULL,
                passage TEXT DEFAULT '',
                is_reading_group INTEGER NOT NULL DEFAULT 0,
                fixed_questions INTEGER NOT NULL DEFAULT 0,
                fixed_options INTEGER NOT NULL DEFAULT 0,
                draw_count INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS exam_questions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
                group_id INTEGER REFERENCES exam_groups(id) ON DELETE SET NULL,
                order_index INTEGER NOT NULL,
                q_type TEXT NOT NULL CHECK (q_type IN ('single_choice', 'multi_choice', 'true_false', 'short_answer', 'essay')),
                prompt TEXT NOT NULL,
                options_json TEXT NOT NULL DEFAULT '[]',
                answer_json TEXT NOT NULL DEFAULT 'null',
                explanation TEXT DEFAULT '',
                points REAL NOT NULL DEFAULT 1.0,
                yccd TEXT DEFAULT '',
                cognitive_level TEXT DEFAULT 'NB',
                fixed_options INTEGER NOT NULL DEFAULT 0,
                awarded_full INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS exam_shares (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
                teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                permission TEXT NOT NULL DEFAULT 'grade' CHECK (permission IN ('edit', 'grade', 'proctor', 'proctor_grade')),
                UNIQUE(exam_id, teacher_id)
            );

            CREATE TABLE IF NOT EXISTS attempts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
                student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                guest_name TEXT DEFAULT '',
                custom_info_json TEXT NOT NULL DEFAULT '{}',
                status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'graded')),
                question_order_json TEXT NOT NULL DEFAULT '[]',
                option_orders_json TEXT NOT NULL DEFAULT '{}',
                answers_json TEXT NOT NULL DEFAULT '{}',
                answer_history_json TEXT NOT NULL DEFAULT '[]',
                essay_files_json TEXT NOT NULL DEFAULT '{}',
                essay_scores_json TEXT NOT NULL DEFAULT '{}',
                teacher_comment TEXT DEFAULT '',
                auto_score REAL NOT NULL DEFAULT 0.0,
                essay_score REAL NOT NULL DEFAULT 0.0,
                total_score REAL NOT NULL DEFAULT 0.0,
                max_score REAL NOT NULL DEFAULT 10.0,
                tab_violations INTEGER NOT NULL DEFAULT 0,
                anti_cheat_logs_json TEXT NOT NULL DEFAULT '[]',
                started_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                submitted_at TEXT DEFAULT ''
            );

            CREATE INDEX IF NOT EXISTS idx_users_identifier ON users(identifier);
            CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
            CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes(teacher_id);
            CREATE INDEX IF NOT EXISTS idx_classes_join_code ON classes(join_code);
            CREATE INDEX IF NOT EXISTS idx_exams_teacher ON exams(teacher_id);
            CREATE INDEX IF NOT EXISTS idx_exams_share_code ON exams(share_code);
            CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(exam_id);
            CREATE INDEX IF NOT EXISTS idx_attempts_student ON attempts(student_id);
            """
        )
