import io
import re
import secrets
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from docx import Document

from app.db import UPLOAD_DIR

GROUP_RE = re.compile(
    r"^(?:PHẦN|Phần|phan|NHÓM|Nhóm|nhom|CHƯƠNG|Chương|Part|PART)\s+([IVXLCDM]+|\d+)\b[.:]?\s*(.*)$"
    r"|^((?:XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I))\.\s*(.+)$"
)
READING_GROUP_RE = re.compile(r"^Câu hỏi chùm(?:\s*\d*)?[.:]?\s*(.*)$", re.IGNORECASE)
QUESTION_RE = re.compile(
    r"^(?:Câu|Bài|Question)\s*(\d+)\s*[.:]\s*(.*)$", re.IGNORECASE
)
NUM_QUESTION_RE = re.compile(r"^(\d+)\s*[.:]\s+(.+)$")
OPTION_MC_RE = re.compile(r"^(\*?)\s*([A-H])\s*[.)]\s*(.*)$")
OPTION_TF_RE = re.compile(
    r"^(\*?)\s*(?:\[([^\]]+)\]\s*)?([a-d])\s*[.)]\s*(.*)$"
)
EXPLANATION_RE = re.compile(
    r"^(?:Lời giải|Hướng dẫn giải|Hướng dẫn chi tiết|Giải thích chi tiết|Giải thích|HDG)\s*[.:]?\s*(.*)$",
    re.IGNORECASE,
)
SHORT_ANS_IN_EXP_RE = re.compile(
    r"(?:Đáp số|Đáp án|ĐS)\s*[:.]?\s*([+-]?\d+(?:[.,]\d+)?(?:\s*\|\s*[+-]?\d+(?:[.,]\d+)?)*)",
    re.IGNORECASE,
)
SECTION_TITLE_PREFIX_RE = re.compile(
    r"^(?:Trắc nghiệm|Tự luận|Phần|Mức độ|Đọc hiểu|Làm văn|Nghị luận)",
    re.IGNORECASE,
)
END_MARKER_RE = re.compile(r"^(?:HẾT|THE END|BẢNG ĐÁP ÁN)\b", re.IGNORECASE)
SHORT_ANS_INLINE_RE = re.compile(r"^(?:Đáp án|ĐS|Trả lời)\s*[:]\s*(.+)$", re.IGNORECASE)
ANSWER_PAIR_RE = re.compile(r"(\d+)\s*[-.:]?\s*([A-Ha-h]|Đúng|Sai|Đ|S|true|false|\S+)")


def _detect_subject(text: str) -> str:
    """Detect Vietnamese high-school subject from exam title and content keywords."""
    low = text.lower()
    rules = [
        ("Hóa học", ["hóa học", "hoá học", "ester", "polymer", "amine", "carbohydrate", "saccharose", "glucose", "fructose", "amino acid", "peptide", "kim loại kiềm", "thế điện cực"]),
        ("Tin học", ["tin học", "html", "css", "sql", "python", "giao thức", "tcp/ip", "mạng máy tính", "trí tuệ nhân tạo", "cơ sở dữ liệu", "thẻ <"]),
        ("GDQPAN", ["quốc phòng", "an ninh", "gdqpan", "quân đội nhân dân", "công an nhân dân", "lực lượng vũ trang"]),
        ("Ngữ văn", ["ngữ văn", "đọc hiểu", "đoạn trích", "nghị luận", "biện pháp tu từ", "tác phẩm", "phong cách ngôn ngữ"]),
        ("Tiếng Anh", ["mark the letter", "choose the best", "underline", "closest in meaning", "opposite in meaning", "tiếng anh", "english"]),
        ("Vật lí", ["vật lí", "vật lý", "dao động điều hòa", "sóng cơ", "điện xoay chiều", "cảm ứng từ", "bước sóng", "nhiệt dung riêng"]),
        ("Toán", ["toán", "hàm số", "tích phân", "đạo hàm", "nguyên hàm", "logarit", "phương trình", "hình chóp", "vectơ", "\\frac", "\\int"]),
        ("Sinh học", ["sinh học", "nhiễm sắc thể", "adn", "arn", "phiên mã", "dịch mã", "quần thể", "hệ sinh thái"]),
        ("Lịch sử", ["lịch sử", "chiến dịch", "cách mạng tháng tám", "hiệp định giơ-ne-vơ", "asean", "liên hợp quốc"]),
        ("Địa lí", ["địa lí", "địa lý", "vùng kinh tế", "đồng bằng sông", "khí hậu nhiệt đới", "cán cân xuất nhập khẩu"]),
    ]
    best_subj = ""
    best_score = 0
    for subj, kws in rules:
        score = sum(1 for kw in kws if kw in low)
        if score > best_score:
            best_score = score
            best_subj = subj
    return best_subj if best_score > 0 else "Chung"


def _parse_tf_tags(tag_str: Optional[str]) -> str:
    if not tag_str:
        return "NB"
    for level in ("VDC", "VD", "TH", "NB"):
        if level in tag_str.upper():
            return level
    return "NB"


_SUB_MAP = str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎")
_SUP_MAP = str.maketrans("0123456789+-=()n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ")


def _normalize_azota_inline_tags(text: str) -> str:
    """Convert Azota editor inline tags like [!sub:$2$], [!sup:$2$], [!b:$...$], [!u:$...$] cleanly."""
    if "[!" not in text:
        return text

    def _repl(m):
        tag_str = m.group(1).lower()
        body = m.group(2)
        if "sub" in tag_str:
            return body.translate(_SUB_MAP)
        if "sup" in tag_str:
            return body.translate(_SUP_MAP)
        return body

    return re.sub(r"\[!([a-z!]+):\$([^$]*)\$\]", _repl, text, flags=re.IGNORECASE)
_M_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
_W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _omml_to_latex(elem) -> str:
    """Best-effort recursive converter from Word OMML (<m:oMath>) to LaTeX."""
    tag = elem.tag.split("}")[-1] if "}" in elem.tag else elem.tag
    if tag == "t":
        return elem.text or ""
    if tag == "f":  # fraction
        num = elem.find(f"{_M_NS}num")
        den = elem.find(f"{_M_NS}den")
        return f"\\frac{{{_omml_to_latex(num) if num is not None else ''}}}{{{_omml_to_latex(den) if den is not None else ''}}}"
    if tag == "sSup":  # superscript
        e = elem.find(f"{_M_NS}e")
        sup = elem.find(f"{_M_NS}sup")
        return f"{_omml_to_latex(e) if e is not None else ''}^{{{_omml_to_latex(sup) if sup is not None else ''}}}"
    if tag == "sSub":  # subscript
        e = elem.find(f"{_M_NS}e")
        sub = elem.find(f"{_M_NS}sub")
        return f"{_omml_to_latex(e) if e is not None else ''}_{{{_omml_to_latex(sub) if sub is not None else ''}}}"
    if tag == "sSubSup":
        e = elem.find(f"{_M_NS}e")
        sub = elem.find(f"{_M_NS}sub")
        sup = elem.find(f"{_M_NS}sup")
        return f"{_omml_to_latex(e) if e is not None else ''}_{{{_omml_to_latex(sub) if sub is not None else ''}}}^{{{_omml_to_latex(sup) if sup is not None else ''}}}"
    if tag == "rad":  # sqrt
        deg = elem.find(f"{_M_NS}deg")
        e = elem.find(f"{_M_NS}e")
        deg_txt = _omml_to_latex(deg).strip() if deg is not None else ""
        body = _omml_to_latex(e) if e is not None else ""
        return f"\\sqrt[{deg_txt}]{{{body}}}" if deg_txt else f"\\sqrt{{{body}}}"
    return "".join(_omml_to_latex(child) for child in elem)


def _is_run_marked(run_el) -> bool:
    """Check if a w:r element has underline or non-black font color."""
    rPr = run_el.find(f"{_W_NS}rPr")
    if rPr is None:
        return False
    u = rPr.find(f"{_W_NS}u")
    if u is not None and u.get(f"{_W_NS}val", "single") != "none":
        return True
    col = rPr.find(f"{_W_NS}color")
    if col is not None:
        val = (col.get(f"{_W_NS}val") or "").upper()
        if val and val not in ("000000", "AUTO", "NONE"):
            return True
    return False


def _extract_para_text_with_formatting(para, rel_images: Dict[str, str]) -> Tuple[str, bool]:
    """Extract paragraph text preserving subscripts, superscripts, OMML math, and images."""
    parts: List[str] = []
    any_marked = False
    first_text_seen = False
    first_marked = False

    for child in para._element:
        ctag = child.tag.split("}")[-1] if "}" in child.tag else child.tag
        if ctag == "r":
            rPr = child.find(f"{_W_NS}rPr")
            vert = ""
            if rPr is not None:
                va = rPr.find(f"{_W_NS}vertAlign")
                if va is not None:
                    vert = va.get(f"{_W_NS}val", "")

            run_txt_parts: List[str] = []
            for sub in child:
                stag = sub.tag.split("}")[-1] if "}" in sub.tag else sub.tag
                if stag == "t" and sub.text:
                    run_txt_parts.append(sub.text)
                elif stag == "tab":
                    run_txt_parts.append("   ")
                elif stag == "br":
                    run_txt_parts.append("\n")

            run_txt = "".join(run_txt_parts)
            if vert == "subscript" and run_txt:
                run_txt = run_txt.translate(_SUB_MAP)
            elif vert == "superscript" and run_txt:
                run_txt = run_txt.translate(_SUP_MAP)

            # Check for embedded images inside this run
            for blip in child.xpath(".//a:blip"):
                embed = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
                if embed and embed in rel_images:
                    parts.append(f'<img src="{rel_images[embed]}" class="max-h-64 rounded my-2" alt="exam-img"/>')

            if run_txt:
                marked = _is_run_marked(child)
                if not first_text_seen and run_txt.strip():
                    first_text_seen = True
                    first_marked = marked
                # Only inject "*" for option labels at start of paragraph or after multi-space/tab
                at_opt_pos = (not parts) or parts[-1].endswith(("  ", "\t", "\n"))
                if at_opt_pos and marked and re.match(r"^\s*[A-H](?:\s*[.)]|\s*$)", run_txt):
                    run_txt = re.sub(r"^(\s*)([A-H])", r"\1*\2", run_txt, count=1)
                    any_marked = True
                elif at_opt_pos and marked and re.match(r"^\s*[a-d](?:\s*[.)]|\s*$)", run_txt):
                    run_txt = re.sub(r"^(\s*)([a-d])", r"\1*\2", run_txt, count=1)
                    any_marked = True
                parts.append(run_txt)

        elif ctag in ("oMath", "oMathPara"):
            latex = _omml_to_latex(child).strip()
            if latex:
                parts.append(f"${latex}$")

    return "".join(parts).strip(), (first_marked or any_marked)


def _extract_docx_lines(file_bytes: bytes) -> Tuple[List[Dict[str, Any]], List[List[List[str]]]]:
    """Extract paragraphs with formatting hints (sub/sup/OMML/underline/color) and tables from .docx."""
    doc = Document(io.BytesIO(file_bytes))
    lines: List[Dict[str, Any]] = []
    img_dir = UPLOAD_DIR / "exam_images"
    img_dir.mkdir(parents=True, exist_ok=True)

    # Map relationship IDs to saved image URLs (skip external relationships safely)
    rel_images: Dict[str, str] = {}
    for rel_id, rel in doc.part.rels.items():
        if "image" in rel.reltype:
            if getattr(rel, "is_external", False):
                if isinstance(rel.target_ref, str) and rel.target_ref.startswith(("http://", "https://")):
                    rel_images[rel_id] = rel.target_ref
                continue
            try:
                ext = Path(rel.target_ref).suffix or ".png"
                fname = f"{secrets.token_hex(8)}{ext}"
                (img_dir / fname).write_bytes(rel.target_part.blob)
                rel_images[rel_id] = f"/uploads/exam_images/{fname}"
            except Exception:
                continue

    for para in doc.paragraphs:
        text, is_marked = _extract_para_text_with_formatting(para, rel_images)
        if not text:
            continue
        for sub_line in text.splitlines():
            sl = sub_line.strip()
            if sl:
                lines.append({"text": sl, "marked": is_marked})

    tables: List[List[List[str]]] = []
    for tbl in doc.tables:
        t_rows = []
        for row in tbl.rows:
            t_rows.append([cell.text.strip() for cell in row.cells])
        tables.append(t_rows)

    return lines, tables


def _parse_answer_tables(tables: List[List[List[str]]], tail_lines: List[str]) -> Dict[int, str]:
    """Parse BẢNG ĐÁP ÁN from tables or tail lines (e.g., 1-A, 2.B, or 2-row table)."""
    ans_map: Dict[int, str] = {}

    for tbl in tables:
        # 1. Cell-by-cell format: e.g. "1.A", "2-B", "3:C"
        for row in tbl:
            for cell in row:
                mc = re.match(r"^\s*(?:Câu\s*)?(\d+)\s*[-.:]\s*([A-H]|(?:[ĐS](?:,[ĐS])*))\s*$", cell.strip(), re.IGNORECASE)
                if mc:
                    ans_map[int(mc.group(1))] = mc.group(2).strip()

        # 2. 2-row paired format: row0 = [1, 2, 3...], row1 = [A, B, C...]
        if len(tbl) >= 2:
            for r_idx in range(0, len(tbl) - 1, 2):
                r_nums = tbl[r_idx]
                r_vals = tbl[r_idx + 1]
                for c_idx in range(min(len(r_nums), len(r_vals))):
                    m_num = re.search(r"^\s*(?:Câu\s*)?(\d+)\s*$", r_nums[c_idx].strip(), re.IGNORECASE)
                    val = r_vals[c_idx].strip()
                    if m_num and val and not re.match(r"^(Câu|Chọn|Đáp án)$", val, re.IGNORECASE):
                        ans_map[int(m_num.group(1))] = val

    for line in tail_lines:
        for m in re.finditer(r"(?:Câu\s*)?(\d+)\s*[-.:]\s*([A-H]|(?:[ĐS](?:,[ĐS])*)|[^\s,;]+)", line, re.IGNORECASE):
            ans_map[int(m.group(1))] = m.group(2).strip()

    return ans_map


def parse_exam_content(raw_text: Optional[str] = None, docx_bytes: Optional[bytes] = None) -> Dict[str, Any]:
    """
    Parse Azota-formatted Word (.docx) or text into structured groups & questions.
    Supports single_choice, multi_choice, true_false (a/b/c/d), short_answer, essay.
    """
    if docx_bytes is not None:
        line_objs, tables = _extract_docx_lines(docx_bytes)
    else:
        line_objs = [
            {"text": _normalize_azota_inline_tags(ln.strip()), "marked": False}
            for ln in (raw_text or "").splitlines()
            if ln.strip()
        ]
        tables = []

    groups: List[Dict[str, Any]] = []
    questions: List[Dict[str, Any]] = []
    tail_lines: List[str] = []
    in_answer_tail = False

    current_group_idx: Optional[int] = None
    current_q: Optional[Dict[str, Any]] = None
    in_explanation = False

    def flush_question():
        nonlocal current_q, in_explanation
        if current_q is None:
            return
        # Finalize question type & answer
        if current_q["tf_items"]:
            current_q["q_type"] = "true_false"
            current_q["options"] = [item["text"] for item in current_q["tf_items"]]
            tf_ans = {}
            for idx, item in enumerate(current_q["tf_items"]):
                tf_ans[str(idx)] = bool(item["is_true"])
            current_q["answer"] = tf_ans
            if any(item["level"] != "NB" for item in current_q["tf_items"]):
                current_q["cognitive_level"] = current_q["tf_items"][0]["level"]
        elif current_q["mc_options"]:
            current_q["options"] = [opt["text"] for opt in current_q["mc_options"]]
            correct_indices = [idx for idx, opt in enumerate(current_q["mc_options"]) if opt["is_correct"]]
            if len(correct_indices) > 1:
                current_q["q_type"] = "multi_choice"
                current_q["answer"] = correct_indices
            else:
                current_q["q_type"] = "single_choice"
                current_q["answer"] = correct_indices[0] if correct_indices else 0
        elif current_q["short_answers"]:
            current_q["q_type"] = "short_answer"
            current_q["options"] = []
            current_q["answer"] = current_q["short_answers"]
        else:
            # Check if explanation contains "Đáp số 134." / "Đáp số: 1345"
            m_sa_exp = SHORT_ANS_IN_EXP_RE.search(current_q["explanation"])
            if m_sa_exp:
                raw_sa = m_sa_exp.group(1).strip().rstrip(".")
                current_q["q_type"] = "short_answer"
                current_q["options"] = []
                current_q["answer"] = [a.strip().rstrip(".") for a in raw_sa.split("|") if a.strip()]
            else:
                current_q["q_type"] = "essay"
                current_q["options"] = []
                current_q["answer"] = None

        questions.append(
            {
                "num": current_q["num"],
                "group_index": current_q["group_index"],
                "q_type": current_q["q_type"],
                "prompt": current_q["prompt"].strip(),
                "options": current_q["options"],
                "answer": current_q["answer"],
                "explanation": current_q["explanation"].strip(),
                "points": 1.0,
                "cognitive_level": current_q["cognitive_level"],
                "yccd": "",
            }
        )
        current_q = None
        in_explanation = False

    for obj in line_objs:
        line = obj["text"]
        marked = obj["marked"]

        if END_MARKER_RE.match(line):
            flush_question()
            in_answer_tail = True
            tail_lines.append(line)
            continue

        if in_answer_tail:
            tail_lines.append(line)
            continue

        # Check Group / Reading Group
        m_read = READING_GROUP_RE.match(line)
        if m_read:
            flush_question()
            groups.append(
                {
                    "title": line,
                    "passage": "",
                    "is_reading_group": True,
                }
            )
            current_group_idx = len(groups) - 1
            continue

        m_grp = GROUP_RE.match(line)
        if m_grp and not QUESTION_RE.match(line):
            flush_question()
            groups.append(
                {
                    "title": line,
                    "passage": "",
                    "is_reading_group": False,
                }
            )
            current_group_idx = len(groups) - 1
            continue

        # Check Question start ("Câu N." always starts a new question even after an explanation;
        # bare "N." only starts a new question when not inside an explanation)
        m_q = QUESTION_RE.match(line)
        if m_q and m_q.group(2).strip().isupper() and len(m_q.group(2).strip()) > 10:
            flush_question()
            groups.append({"title": line, "passage": "", "is_reading_group": False})
            current_group_idx = len(groups) - 1
            continue
        if not m_q and not in_explanation:
            m_nq = NUM_QUESTION_RE.match(line)
            if m_nq:
                body_nq = m_nq.group(2).strip()
                if body_nq.isupper() or SECTION_TITLE_PREFIX_RE.match(body_nq):
                    flush_question()
                    groups.append({"title": line, "passage": "", "is_reading_group": False})
                    current_group_idx = len(groups) - 1
                    continue
                m_q = m_nq
        if m_q:
            flush_question()
            q_num = int(m_q.group(1))
            q_text = m_q.group(2).strip()
            current_q = {
                "num": q_num,
                "group_index": current_group_idx,
                "prompt": q_text,
                "mc_options": [],
                "tf_items": [],
                "short_answers": [],
                "explanation": "",
                "cognitive_level": "NB",
            }
            continue

        # If we are inside a reading group before the first question, append to passage
        if current_q is None and current_group_idx is not None and groups[current_group_idx]["is_reading_group"]:
            prev = groups[current_group_idx]["passage"]
            groups[current_group_idx]["passage"] = (prev + "\n" + line).strip()
            continue

        if current_q is None:
            continue

        # Check Explanation start
        m_exp = EXPLANATION_RE.match(line)
        if m_exp:
            in_explanation = True
            if m_exp.group(1).strip():
                current_q["explanation"] += m_exp.group(1).strip() + "\n"
            continue

        if in_explanation:
            current_q["explanation"] += line + "\n"
            continue

        # Check True/False sub-item: a) b) c) d) or a. b. c. d. (possibly multiple on 1 line)
        m_tf = OPTION_TF_RE.match(line)
        if m_tf:
            parts = re.split(r"(?:\t+|\s+)(?=\*?\s*(?:\[[^\]]+\]\s*)?[a-d]\s*[.)]\s+)", line)
            for part in parts:
                pt = OPTION_TF_RE.match(part.strip())
                if pt:
                    star, tag, _letter, body = pt.groups()
                    is_true = bool(star) or (marked and len(parts) == 1)
                    current_q["tf_items"].append(
                        {
                            "text": body.strip(),
                            "is_true": is_true,
                            "level": _parse_tf_tags(tag),
                        }
                    )
            continue

        # Check Multiple Choice option: A. B. C. D. (possibly multiple on 1 line, e.g. "4.   C.2.")
        m_mc = OPTION_MC_RE.match(line)
        if m_mc:
            parts = re.split(r"(?:\t+|\s+)(?=\*?\s*[A-H][.)]\s*\S)", line)
            for part in parts:
                pm = OPTION_MC_RE.match(part.strip())
                if pm:
                    star, _letter, body = pm.groups()
                    current_q["mc_options"].append(
                        {"text": body.strip(), "is_correct": bool(star) or (marked and len(parts) == 1)}
                    )
            continue

        # Check Short Answer inline: Đáp án: x | y
        m_sa = SHORT_ANS_INLINE_RE.match(line)
        if m_sa:
            raw_ans = m_sa.group(1).strip()
            current_q["short_answers"] = [a.strip() for a in raw_ans.split("|") if a.strip()]
            continue

        # Otherwise append to current prompt (or last option if options already started)
        if current_q["tf_items"]:
            current_q["tf_items"][-1]["text"] += "\n" + line
        elif current_q["mc_options"]:
            current_q["mc_options"][-1]["text"] += "\n" + line
        else:
            current_q["prompt"] = (current_q["prompt"] + "\n" + line).strip()

    flush_question()

    # Apply end answer table if present
    ans_map = _parse_answer_tables(tables, tail_lines)
    if ans_map:
        for q in questions:
            num = q["num"]
            if num not in ans_map:
                continue
            val = ans_map[num].strip()
            if q["q_type"] == "single_choice":
                if len(val) == 1 and val.upper() in "ABCDEFGH":
                    idx = ord(val.upper()) - ord("A")
                    if idx < len(q["options"]):
                        q["answer"] = idx
                elif len(val) > 1 and all(ch.upper() in "ABCDEFGH" for ch in val.replace(",", "")):
                    idxs = [ord(ch.upper()) - ord("A") for ch in val.replace(",", "") if ord(ch.upper()) - ord("A") < len(q["options"])]
                    if len(idxs) > 1:
                        q["q_type"] = "multi_choice"
                        q["answer"] = idxs
            elif q["q_type"] == "true_false":
                # e.g., Đ,S,Đ,S or ĐSĐS
                tokens = [t.strip().upper() for t in re.split(r"[,;\s]+", val) if t.strip()]
                if len(tokens) == 1 and len(tokens[0]) == len(q["options"]):
                    tokens = list(tokens[0])
                tf_ans = {}
                for i in range(len(q["options"])):
                    if i < len(tokens):
                        tf_ans[str(i)] = tokens[i] in ("Đ", "D", "T", "TRUE", "1")
                    else:
                        tf_ans[str(i)] = False
                q["answer"] = tf_ans
            elif q["q_type"] in ("short_answer", "essay"):
                q["q_type"] = "short_answer"
                q["answer"] = [a.strip() for a in val.split("|") if a.strip()]

    warnings: List[Dict[str, Any]] = []
    expected_num = 1
    seen_nums = set()
    for idx, q in enumerate(questions):
        q_num = q.get("num", idx + 1)
        if q_num in seen_nums:
            warnings.append(
                {
                    "type": "order",
                    "index": idx,
                    "message": f"Thứ tự câu hỏi bị trùng tại vị trí {idx + 1}: Câu {q_num}.",
                }
            )
        elif q_num != expected_num:
            warnings.append(
                {
                    "type": "order",
                    "index": idx,
                    "message": f"Thứ tự câu hỏi bị sai thứ tự: Câu {q_num} (mong đợi Câu {expected_num}).",
                }
            )
        seen_nums.add(q_num)
        expected_num = q_num + 1

        if q["q_type"] in ("single_choice", "multi_choice") and len(q["options"]) < 2:
            warnings.append(
                {
                    "type": "missing_options",
                    "index": idx,
                    "message": f"Câu {idx + 1} ({q['q_type']}) chỉ có {len(q['options'])} phương án (cần ít nhất 2).",
                }
            )
        if q["q_type"] == "true_false" and len(q["options"]) < 4:
            warnings.append(
                {
                    "type": "missing_tf",
                    "index": idx,
                    "message": f"Câu {idx + 1} (Đúng/Sai) hiện có {len(q['options'])}/4 ý.",
                }
            )

    full_text_sample = "\n".join(obj["text"] for obj in line_objs[:60])
    return {
        "groups": groups,
        "questions": questions,
        "total_questions": len(questions),
        "warnings": warnings,
        "detected_subject": _detect_subject(full_text_sample),
    }
