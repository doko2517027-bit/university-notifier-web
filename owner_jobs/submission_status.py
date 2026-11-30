"""Read only explicit, personal submission fields; absence is never submission."""
import re
from urllib.parse import urlsplit


def submission_identity(url):
    path = urlsplit(str(url or "")).path.rsplit("/", 1)[-1]
    match = re.match(r"^(course_\d+_(?:report|query|survey|project)_\d+)(?:_|$)", path)
    return match[1] if match else path


def submission_record_urls(soup):
    """Only links in the signed-in student's submission log prove submission."""
    if not any("提出記録" in heading.get_text() for heading in soup.select("h1,h2,h3")):
        return set()
    paths = set()
    for link in soup.select("table.edit a[href]"):
        path = submission_identity(link["href"])
        if re.fullmatch(r"course_\d+_(?:report|query|survey|project)_\d+", path):
            paths.add(path)
    return paths


def read_submission_status(soup):
    for row in soup.select("tr"):
        cells = row.find_all(["th", "td"], recursive=False)
        if len(cells) < 2:
            continue
        label = cells[0].get_text(" ", strip=True).rstrip("：:")
        value = cells[1].get_text(" ", strip=True)
        if label in ("状態", "提出状況", "あなたの提出状況", "解答状況", "受験状況"):
            tokens = value.split()
            if any(token in ("未提出", "未解答", "未受験", "提出していません") for token in tokens):
                return False
            if any(token in ("提出済", "提出済み", "提出完了", "解答済", "解答済み", "受験済み") for token in tokens):
                return True
        if label in ("提出日時", "あなたの提出日時", "最終提出日時") and re.search(r"20\d{2}[/年-]\d", value):
            return True
    return None
