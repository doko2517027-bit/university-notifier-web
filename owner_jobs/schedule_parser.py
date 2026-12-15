from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import fitz
import json
import re
import unicodedata

KNOWN_SUBJECTS = [
    "国家試験模試",
    "国試学習会",
    "チューターガイダンス",
    "コミュニケーション論",
    "チーム医療論Ⅰ",
    "チーム医療論Ⅱ",
    "英語Ⅰ",
    "英語Ⅱ",
    "英語Ⅲ",
    "中国語",
    "韓国語",
    "文学",
    "教育学",
    "文化人類学",
    "国際保健医療論",
    "音楽論",
    "レクリエーションスポーツ",
    "情報リテラシー",
    "保健統計学の基礎",
    "法学",
    "生物学",
    "物理学",
    "生化学",
    "環境論",
    "放射線概論",
    "哲学",
    "生命倫理学",
    "社会学",
    "ジェンダー学",
    "人間の行動と心理",
    "ボランティア学",
    "人体の構造・機能Ⅰ",
    "人体の構造・機能Ⅱ",
    "病態学Ⅰ",
    "病態学Ⅱ",
    "病態学Ⅲ",
    "病態学Ⅳ（精神）",
    "病態学Ⅴ（母子）",
    "微生物学",
    "病理学",
    "現代医療論",
    "薬と毒性学入門",
    "臨床心理学",
    "臨床栄養学",
    "関係法規",
    "社会福祉論",
    "公衆衛生学",
    "疫学Ⅰ",
    "疫学Ⅱ",
    "保健行政論",
    "保健医療情報学",
    "看護学概論",
    "ヘルスアセスメント学Ⅰ",
    "ヘルスアセスメント学Ⅱ",
    "ヘルスアセスメント学Ⅲ",
    "ナーシングスキル学Ⅰ",
    "ナーシングスキル学Ⅱ",
    "ナーシングプロセスⅠ",
    "ナーシングプロセスⅡ",
    "地域・在宅看護学",
    "生涯発達看護論",
    "看護倫理",
    "看護基礎ゼミ",
    "臨床薬理看護学",
    "リハビリテーション看護論",
    "成人看護学",
    "成人看護方法論Ⅰ",
    "成人看護方法論Ⅱ",
    "老年看護学",
    "老年看護方法論",
    "小児看護学",
    "小児看護方法論",
    "母性看護学",
    "母性看護方法論",
    "精神看護学",
    "精神看護方法論",
    "在宅看護方法論",
    "地域看護方法論",
    "災害看護学",
    "国際看護学",
    "看護管理学",
    "看護研究",
    "プロフェッショナル論Ⅰ",
    "プロフェッショナル論Ⅱ",
    "プロフェッショナル論Ⅲ",
    "保健医療看護の最前線",
    "看護応用ゼミ",
    "看護基盤実習Ⅰ",
    "看護基盤実習Ⅱ",
    "ヘルスプロモーション実習",
    "急性期看護実習",
    "慢性期看護実習",
    "統合実習",
    "公衆衛生看護学",
    "公衆衛生看護活動論Ⅰ",
    "公衆衛生看護活動論Ⅱ",
    "公衆衛生看護学演習",
    "公衆衛生看護学実習Ⅰ",
    "公衆衛生看護学実習Ⅱ",
]

# 公式時間割の表記と履修科目マスタの表記が異なる科目。
# PDF上の表記を確実に拾いつつ、Firestoreには履修登録側の正式名で保存する。
SCHEDULE_SUBJECT_ALIASES = {
    "病態学Ⅳ": "病態学Ⅳ（精神）",
    "病態学Ⅴ": "病態学Ⅴ（母子）",
}

# 履修登録の対象外でも時間割に載せる大学共通・科目外の予定。
# 通常の未履修科目を誤って表示しないよう、予定を示す語で判定する。
COMMON_EVENT_PATTERN = re.compile(
    r"(?:前期|後期|国試|国家試験|OSCE|チューター)?\s*"
    r"(?:ガイダンス|オリエンテーション)"
    r"|ホームルーム|健康診断|入学式|卒業式|説明会"
    r"|国家試験対策|国試対策|模擬試験|模試"
    r"|特別講義|講演会?|セミナー|研修会?"
    r"|学内行事|就職支援|キャリア支援|防災訓練|避難訓練"
    r"|予防接種|ワクチン接種"
)

PERIOD_TIMES = {
    "1": ("09:00", "10:30"),
    "2": ("10:40", "12:10"),
    "3": ("13:00", "14:30"),
    "4": ("14:40", "16:10"),
    "5": ("16:20", "17:50"),
}


def _horizontal_drawing_lines(page):
    """PDF上に描画された水平線を取得する（表罫線の矩形は含めない）。"""

    lines = []
    for drawing in page.get_drawings():
        for item in drawing.get("items", []):
            if item[0] != "l":
                continue

            start, end = item[1], item[2]
            if abs(start.y - end.y) > 0.8:
                continue

            left, right = sorted((start.x, end.x))
            lines.append((left, start.y, right))

    return lines


def _word_has_strikethrough(word, horizontal_lines):
    """文字矩形の中央を十分に横切る描画線を取消線として判定する。"""

    x0, y0, x1, y1 = word[:4]
    width = x1 - x0
    height = y1 - y0
    if width <= 0 or height <= 0:
        return False

    for line_x0, line_y, line_x1 in horizontal_lines:
        # 下線や表罫線を誤検出しないよう、文字高の中央付近だけを対象にする。
        if not (y0 + height * 0.25 < line_y < y0 + height * 0.75):
            continue

        overlap = max(0, min(x1, line_x1) - max(x0, line_x0))
        if overlap >= width * 0.45:
            return True

    return False


def _cell_text_without_strikethrough(
    page,
    cell_bbox,
    horizontal_lines,
    page_words=None,
):
    """セル内の取消線付き文字を除外し、残った文字と除外数を返す。"""

    if not cell_bbox:
        return "", 0

    cell = fitz.Rect(cell_bbox)
    words = []
    removed_count = 0

    source_words = page_words
    if source_words is None:
        source_words = page.get_text("words", sort=True)

    for word in source_words:
        x0, y0, x1, y1 = word[:4]
        center = fitz.Point((x0 + x1) / 2, (y0 + y1) / 2)
        if not cell.contains(center):
            continue
        # PDF側で隣の「区分」と同じwordに連結されることがあるため、
        # セル外から始まるwordは混ぜない。
        if x0 < cell.x0 - 1.5:
            continue
        if _word_has_strikethrough(word, horizontal_lines):
            removed_count += 1
            continue
        words.append(word)

    if not words:
        return "", removed_count

    lines = []
    current_key = None
    current_words = []
    for word in words:
        key = (word[5], word[6])
        if current_key is not None and key != current_key:
            lines.append(" ".join(current_words))
            current_words = []
        current_key = key
        current_words.append(word[4])

    if current_words:
        lines.append(" ".join(current_words))

    return "\n".join(lines), removed_count


def _merge_split_lecture_rows(rows, table):
    """A strike line may split one subject cell into a metadata-free extra row.

    Reattach only fragments geometrically contained inside the same lecture's
    full row. A genuine following period must never inherit the previous slot.
    """
    result = []
    parent = None
    parent_bbox = None
    for index, row in enumerate(rows):
        cells = table.rows[index].cells
        boxes = [fitz.Rect(box) for box in cells if box]
        if not boxes:
            result.append(row)
            continue
        bbox = fitz.Rect(min(box.x0 for box in boxes), min(box.y0 for box in boxes),
                         max(box.x1 for box in boxes), max(box.y1 for box in boxes))
        has_metadata = len(row) >= 3 and all(row[:3])
        fragment = len(row) >= 3 and not any(row[:3])
        if (fragment and parent is not None and parent_bbox is not None
                and bbox.y0 >= parent_bbox.y0 - 0.5 and bbox.y1 <= parent_bbox.y1 + 0.5):
            for column, value in enumerate(row):
                if column < 3 or not value:
                    continue
                prior = str(parent[column] or '').strip()
                value = str(value).strip()
                if value != prior:
                    parent[column] = f"{prior}\n{value}".strip()
            continue
        result.append(row)
        if has_metadata:
            parent, parent_bbox = row, bbox
        else:
            parent, parent_bbox = None, None
    return result


def extract_table_rows_without_strikethrough(page, table):
    """表抽出結果から、取消線付きの旧予定だけを除外する。"""

    rows = [list(row) for row in table.extract()]
    horizontal_lines = _horizontal_drawing_lines(page)
    if not horizontal_lines:
        return _merge_split_lecture_rows(rows, table)

    page_words = page.get_text("words", sort=True)
    struck_words = [
        word
        for word in page_words
        if _word_has_strikethrough(word, horizontal_lines)
    ]
    if not struck_words:
        return _merge_split_lecture_rows(rows, table)

    for row_index, table_row in enumerate(table.rows):
        if row_index >= len(rows):
            break
        for column_index, cell_bbox in enumerate(table_row.cells):
            if column_index >= len(rows[row_index]) or not cell_bbox:
                continue

            cell = fitz.Rect(cell_bbox)
            if not any(
                cell.contains(
                    fitz.Point(
                        (word[0] + word[2]) / 2,
                        (word[1] + word[3]) / 2,
                    )
                )
                for word in struck_words
            ):
                continue

            cleaned_text, removed_count = _cell_text_without_strikethrough(
                page,
                cell_bbox,
                horizontal_lines,
                page_words,
            )
            # 取消線がないセルは従来のtable.extract()結果をそのまま保つ。
            if removed_count:
                rows[row_index][column_index] = cleaned_text

    return _merge_split_lecture_rows(rows, table)


def normalize_class_group_label(value):
    """「看護2年 Bクラ ス」等から選択用の「Bクラス」を取り出す。"""

    text = unicodedata.normalize("NFKC", str(value or ""))
    text = text.replace("ｸﾗｽ", "クラス")
    match = re.search(
        r"([A-Za-z](?:\s*[,、・/／&＆〜～-]\s*[A-Za-z])*)\s*ク\s*ラ\s*ス",
        text,
        flags=re.IGNORECASE,
    )
    if not match:
        return " ".join(text.split()).replace("ク ラ ス", "クラス")

    groups = re.findall(r"[A-Za-z]", match.group(1).upper())
    return f"{'・'.join(dict.fromkeys(groups))}クラス" if groups else ""


def find_known_subjects(subject_text):
    """
    セル内からKNOWN_SUBJECTSに登録された正式科目名だけを取得する。
    長い科目名を先に判定し、部分一致による重複を防ぐ。
    """

    text = str(subject_text or "")
    found_subjects = []

    subject_candidates = [
        *KNOWN_SUBJECTS,
        *SCHEDULE_SUBJECT_ALIASES.keys(),
    ]

    sorted_subjects = sorted(
        subject_candidates,
        key=len,
        reverse=True
    )

    for subject in sorted_subjects:
        if subject not in text:
            continue

        # すでに長い科目名の一部として取得済みなら追加しない
        canonical_subject = SCHEDULE_SUBJECT_ALIASES.get(subject, subject)

        if any(
            canonical_subject in found
            for found in found_subjects
        ):
            continue

        found_subjects.append(canonical_subject)

    return found_subjects


def extract_subject_blocks(subject_text):
    """
    セル内から正式科目名と、その直前にある注釈を取得する。
    """

    text = str(subject_text or "").replace("\n", " ")
    text = " ".join(text.split()).strip()

    if not text:
        return []

    subject_pattern = "|".join(
        re.escape(subject)
        for subject in sorted(
            [*KNOWN_SUBJECTS, *SCHEDULE_SUBJECT_ALIASES.keys()],
            key=len,
            reverse=True
        )
    )

    matches = list(
        re.finditer(subject_pattern, text)
    )

    if not matches:
        return []

    blocks = []
    previous_end = 0

    for match_index, match in enumerate(matches):
        subject = match.group(0)

        next_subject_start = (
            matches[match_index + 1].start()
            if match_index + 1 < len(matches)
            else len(text)
        )

        # 科目名の後ろに書かれたクラス区分は、科目名とは別に保持する。
        # manaba等で使う正式科目名へは連結しない。
        trailing_text = text[match.end():next_subject_start]
        class_match = re.search(
            r"[（(]\s*([^()（）]{1,40}?(?:ク\s*ラ\s*ス|ｸﾗｽ))\s*[)）]",
            trailing_text
        )
        class_group = ""

        if class_match:
            class_group = normalize_class_group_label(class_match.group(1))

        note = text[
            previous_end:match.start()
        ].strip()
        # PDFのセル内改行で「へ移\n動」「取\n消」のように分割されても、
        # 移動元・取消・休講を確実に判定できるよう比較時だけ空白を除く。
        note_key = re.sub(r"\s+", "", note)

        previous_end = match.end()

        # 「へ移動」はその日の授業ではない
        if (
            "へ移動" in note_key
            or "削除" in note_key
            or "取消" in note_key
            or "取り消" in note_key
            or "へ変更" in note_key

        ):
            continue

        # 単純な休講は除外
        # 振替・移動元と、過去の休講に対する補講は残す
        if (
            "休講" in note_key
            and not re.search(r"休講(?:分)?(?:の|を)?補講", note_key)
            and "振替" not in note_key
            and "から移動" not in note_key
            and "より移動" not in note_key
            and "から変更" not in note_key

        ):
            continue

        blocks.append({
            "note": note,
            "subject": subject,
            "classGroup": class_group
        })

    return blocks


def extract_common_event(subject_text):
    """履修登録外の大学共通・科目外予定を、PDFのセルから安全に拾う。"""

    text = " ".join(str(subject_text or "").split())
    if not text:
        return ""

    return text if COMMON_EVENT_PATTERN.search(text) else ""


def extract_common_event_metadata(subject_text, default_start="", default_end=""):
    """科目外予定に埋め込まれた対象クラスと実施時刻を取り出す。"""

    text = unicodedata.normalize("NFKC", str(subject_text or ""))
    class_group = ""
    class_match = re.search(
        r"[（(]\s*([^()（）]{1,50}?(?:ク\s*ラ\s*ス|クラス|ｸﾗｽ))\s*[)）]",
        text,
        flags=re.IGNORECASE,
    )
    if class_match:
        class_group = normalize_class_group_label(class_match.group(1))

    start_time = default_start
    end_time = default_end
    time_match = re.search(
        r"(\d{1,2})\s*[:：]\s*(\d{2})\s*[〜～~\-–—]\s*"
        r"(\d{1,2})\s*[:：]\s*(\d{2})",
        text,
    )
    if time_match:
        start_time = f"{int(time_match.group(1)):02d}:{time_match.group(2)}"
        end_time = f"{int(time_match.group(3)):02d}:{time_match.group(4)}"

    display_subject = " ".join(text.split())
    if re.search(r"イン\s*フルエンザ\s*予防接種|予防接種", text):
        display_subject = "インフルエンザ予防接種"

    return {
        "subject": display_subject,
        "classGroup": class_group,
        "startTime": start_time,
        "endTime": end_time,
    }

def get_schedule(data, base, day_name):

    schedule = []

    for row in data[2:]:

        target = row[0]

        grade = row[1]

        period = row[2]

        # 結合セルの続き行・注釈だけの行は飛ばす
        if not target or not grade or not period:
            continue

        kubun = row[base]

        subject = row[base + 1]

        building = row[base + 2]

        room = row[base + 3]

        teacher = row[base + 4]

        # 空のセルは飛ばす
        if not subject:
            continue

        # 改行をスペースにする
        subject = subject.replace("\n", " ")
        building = (building or "").replace("\n", " ")
        room = (room or "").replace("\n", " ")
        teacher = (teacher or "").replace("\n", " ")
        
        subject = " ".join(subject.split())
        building = " ".join(building.split())
        room = " ".join(room.split())
        teacher = " ".join(teacher.split())

        # ---------- 空白の補正 ----------
        subject = subject.replace("スポー ツ", "スポーツ")
        subject = subject.replace("ス ポーツ", "スポーツ")
        subject = subject.replace("栄養 学", "栄養学")
        subject = subject.replace("身体 Ⅱ", "身体Ⅱ")
        subject = subject.replace("学Ⅰ(総 論）", "学Ⅰ(総論）")

        building = building.replace("薬学部 棟", "薬学部棟")

        room = room.replace("講義室 ", "講義室")
        room = room.replace("大講義室 ", "大講義室")
        room = room.replace("評価 実習室", "評価実習室")
        room = room.replace("評価実習 室", "評価実習室")
        room = room.replace("基礎医学 実習室", "基礎医学実習室")
        room = room.replace("作業療法 学実習室", "作業療法学実習室")
        
        teacher = teacher.replace("岡 本", "岡本")
        teacher = teacher.replace("内 藤", "内藤")
        teacher = teacher.replace("望 月", "望月")
        teacher = teacher.replace("松 島", "松島")
        teacher = teacher.replace(", 坂", ",坂")
        teacher = teacher.replace("下 桃", "下桃")  # 必要なら後で追加修正

        # ---------- セル内の科目を個別に処理 ----------
        subject_blocks = extract_subject_blocks(subject)

        matched_any_subject = False

        for block in subject_blocks:

            matched_subjects = find_known_subjects(
                block["subject"]
            )

            for cleaned_subject in matched_subjects:

                matched_any_subject = True

                normalized_period = unicodedata.normalize(
                    "NFKC",
                    str(period or "")
                )
                period_match = re.search(r"\d+", normalized_period)
                period_key = period_match.group(0) if period_match else ""
                start_time, end_time = PERIOD_TIMES.get(
                    period_key,
                    ("", "")
                )

                schedule.append({
                    "target": target,
                    "grade": grade,
                    "period": period,
                    "startTime": start_time,
                    "endTime": end_time,
                    "day": day_name,
                    "kubun": kubun,
                    "subject": cleaned_subject,
                    "classGroup": block.get("classGroup", ""),
                    "building": building,
                    "room": room,
                    "teacher": teacher,
                })

        # 履修登録にない通常科目は従来どおり除外する。一方、ガイダンスや
        # 国家試験対策等の科目外予定は全員に表示できるよう明示して保存する。
        if not matched_any_subject:
            common_event = extract_common_event(subject)
            if common_event:
                normalized_period = unicodedata.normalize(
                    "NFKC",
                    str(period or "")
                )
                period_match = re.search(r"\d+", normalized_period)
                period_key = period_match.group(0) if period_match else ""
                start_time, end_time = PERIOD_TIMES.get(
                    period_key,
                    ("", "")
                )
                event_metadata = extract_common_event_metadata(
                    common_event,
                    start_time,
                    end_time,
                )

                schedule.append({
                    "target": target,
                    "grade": grade,
                    "period": period,
                    "startTime": event_metadata["startTime"],
                    "endTime": event_metadata["endTime"],
                    "day": day_name,
                    "kubun": kubun,
                    "subject": event_metadata["subject"],
                    "classGroup": event_metadata["classGroup"],
                    "building": building,
                    "room": room,
                    "teacher": teacher,
                    "isCommonEvent": True,
                    "displayForAll": True,
                })

    return schedule

def get_day_title(real_today, target_day):

    diff = (target_day.date() - real_today.date()).days

    if diff == 0:
        return "今日"

    if diff == 1:
        return "明日"

    if diff == 2:
        return "明後日"

    if diff == 3:
        return "明明後日"

    return "次回講義日"

def merge_schedule_archive(previous, incoming):
    """Keep out-of-range archived days; the latest PDF wins for dates it contains."""
    merged = dict(incoming)
    old_days = {day["date"]: day for day in previous.get("allDays", []) if day.get("date")}
    new_days = {day["date"]: day for day in incoming.get("allDays", []) if day.get("date")}
    merged["allDays"] = sorted({**old_days, **new_days}.values(), key=lambda day: day["date"])
    notices = {}
    for notice in previous.get("changeNotices", []) + incoming.get("changeNotices", []):
        notices[json.dumps(notice, sort_keys=True, ensure_ascii=False)] = notice
    merged["changeNotices"] = sorted(notices.values(), key=lambda item: item.get("updatedDate", ""), reverse=True)
    return merged


def timetable_metadata(doc):
    text = "\n".join(page.get_text() for page in doc)
    stamps = re.findall(r"(20\d{2})[/-](\d{1,2})[/-](\d{1,2})", doc[0].get_text()[:250])
    valid = []
    for year, month, day in stamps:
        try:
            valid.append(datetime(int(year), int(month), int(day)))
        except ValueError:
            pass
    latest = max(valid) if valid else None
    fiscal = re.search(r"(20\d{2})\s*年度", text)
    now = datetime.now(ZoneInfo("Asia/Tokyo"))
    reference = latest or now
    academic_year = int(fiscal.group(1)) if fiscal else reference.year - (reference.month <= 3)
    notices = []
    for page in doc:
        if "時間割表修正履歴" not in page.get_text():
            continue
        for table in page.find_tables().tables:
            for row in table.extract():
                if len(row) < 12 or not re.search(r"\d+月\d+日", str(row[0] or "")):
                    continue
                fields = ["revisedDate", "grade", "department", "changeType", "lectureDate", "weekday", "period", "subject", "building", "room", "teacher", "description"]
                notice = {key: " ".join(str(value or "").split()) for key, value in zip(fields, row)}
                match = re.search(r"(\d+)月(\d+)日", notice["revisedDate"])
                month, day = map(int, match.groups())
                notice["updatedDate"] = f"{academic_year + (month <= 3):04}-{month:02}-{day:02}"
                notices.append(notice)
    return {"academicYear": academic_year, "sourceUpdatedAt": latest.strftime("%Y-%m-%d") if latest else "", "changeNotices": notices}


def extract_schedule(pdf_path="data/schedule.pdf"):
    doc = fitz.open(pdf_path)

    metadata = timetable_metadata(doc)

    real_today = datetime.now(
        ZoneInfo("Asia/Tokyo")
    )

    search_today = real_today

    if search_today.hour >= 18:
        search_today += timedelta(days=1)

    days = []

    for page in doc:

        text = page.get_text()

        if "時間割表修正履歴" in text:
            continue

        tables = page.find_tables()

        for table in tables.tables:

            rows = extract_table_rows_without_strikethrough(page, table)

            if not rows or len(rows) < 3:
                continue

            headers = rows[0]

            for column_index, header in enumerate(headers):

                if not header:
                    continue

                header_text = str(header).strip()

                date_match = re.search(
                    r"(\d{1,2})月(\d{1,2})日",
                    header_text
                )

                if not date_match:
                    continue

                month = int(date_match.group(1))
                day = int(date_match.group(2))

                year = metadata["academicYear"] + (month <= 3)
                target_date = datetime(year, month, day, tzinfo=ZoneInfo("Asia/Tokyo"))

                schedule = get_schedule(
                    rows,
                    column_index,
                    header_text
                )

                days.append({
                    "date": target_date.strftime("%Y-%m-%d"),
                    "title": get_day_title(
                        real_today,
                        target_date
                    ),
                    "label": header_text,
                    "schedules": schedule
                })

    doc.close()

    # 同じ日付が複数ページにある場合は結合
    grouped_days = {}

    for day_data in days:

        date_key = day_data["date"]

        if date_key not in grouped_days:
            grouped_days[date_key] = {
                "date": date_key,
                "title": day_data["title"],
                "label": day_data["label"],
                "schedules": []
            }

        grouped_days[date_key]["schedules"].extend(
            day_data["schedules"]
        )

    all_days = sorted(
        grouped_days.values(),
        key=lambda item: item["date"]
    )

    # 今日以降の日程だけにする
    today_date = search_today.date()

    future_days = [
        day_data
        for day_data in all_days
        if datetime.strptime(
            day_data["date"],
            "%Y-%m-%d"
        ).date() >= today_date
    ]

    if not future_days:
        print("今後の講義日程が見つかりませんでした")

        return {
            # 個人時間割の日付選択用。PDFに掲載された過去日程も保持する。
            **metadata,
            "allDays": all_days,
            "days": [],
            "todayTitle": "",
            "nextTitle": "",
            "todayLabel": "",
            "nextLabel": "",
            "today": [],
            "next": []
        }

    first_day = future_days[0]

    second_day = (
        future_days[1]
        if len(future_days) > 1
        else future_days[0]
    )

    print(
        f"全日程取得: {len(future_days)}日分"
    )

    return {
        # 個人時間割の日付選択用。既存のdaysは今日以降のまま維持する。
        **metadata,
        "allDays": all_days,
        # 新しい全日程データ
        "days": future_days,

        # 既存ホームとの互換性を残す
        "todayTitle": first_day["title"],
        "nextTitle": second_day["title"],

        "todayLabel": first_day["label"],
        "nextLabel": second_day["label"],

        "today": first_day["schedules"],
        "next": second_day["schedules"]
    }

if __name__ == "__main__":
    extract_schedule()
