"""Small HTTP/HTML adapter for the Manaba pages used by the scheduled check.

Manaba exposes these pages as ordinary HTML. Keeping one requests session per
student avoids dozens of heavyweight browser instances in the hourly cron.
"""

from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

ALLOWED_HOST = "sums.manaba.jp"
MANABA_ROOT = "https://sums.manaba.jp/"
MAX_RESPONSE_BYTES = 5 * 1024 * 1024


def safe_manaba_url(base, target):
    url = urljoin(base, target)
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != ALLOWED_HOST or parsed.username or parsed.password:
        raise ValueError("Manaba以外のURLへの移動を拒否しました")
    if parsed.path.startswith(("/course_", "/page_", "/home_")):
        url = parsed._replace(path="/ct" + parsed.path).geturl()
    return url


class HtmlLocator:
    def __init__(self, page, elements):
        self.page = page
        self.elements = list(elements)

    def locator(self, selector):
        return HtmlLocator(
            self.page,
            [child for element in self.elements for child in element.select(selector)],
        )

    def nth(self, index):
        return HtmlLocator(self.page, [self.elements[index]])

    def count(self):
        return len(self.elements)

    def wait_for(self, timeout=None):
        if not self.elements:
            raise LookupError("期待したManabaのHTML要素がありません")

    def inner_text(self):
        self.wait_for()
        return self.elements[0].get_text(" ", strip=True)

    def get_attribute(self, name):
        self.wait_for()
        return self.elements[0].get(name)

    def fill(self, value):
        self.wait_for()
        field_name = self.elements[0].get("name")
        if not field_name:
            raise LookupError("ログイン欄のname属性がありません")
        self.page.form_data[field_name] = value

    def evaluate_all(self, expression):
        include_posted = "posted:" in expression
        links = []
        for element in self.elements:
            item = {
                "text": element.get_text(" ", strip=True),
                "href": element.get("href"),
            }
            if include_posted:
                row = element.find_parent("tr")
                posted = row.select_one("td.center") if row else None
                item["posted"] = posted.get_text(" ", strip=True) if posted else ""
            links.append(item)
        return links


class HtmlAction:
    def __init__(self, page, action):
        self.page = page
        self.action = action

    def click(self):
        self.action()


class ManabaHttpPage:
    def __init__(self):
        self.session = requests.Session()
        self.session.headers["User-Agent"] = (
            "Mozilla/5.0 (compatible; CareMate/1.0; student notifications)"
        )
        self.session.mount("https://", HTTPAdapter(max_retries=Retry(
            total=2, connect=2, read=2, backoff_factor=0.4,
            status_forcelist=(429, 500, 502, 503, 504),
            allowed_methods=frozenset(("GET",)),
        )))
        self.url = ""
        self.soup = BeautifulSoup("", "html.parser")
        self.form_data = {}
        self.default_timeout = 15

    def set_default_timeout(self, timeout_ms):
        self.default_timeout = timeout_ms / 1000

    def _load(self, response):
        response.raise_for_status()
        safe_manaba_url(MANABA_ROOT, response.url)
        length = int(response.headers.get("Content-Length", "0") or 0)
        if length > MAX_RESPONSE_BYTES or len(response.content) > MAX_RESPONSE_BYTES:
            raise ValueError("Manabaの応答サイズが上限を超えました")
        self.url = response.url
        self.soup = BeautifulSoup(response.text, "html.parser")

    def goto(self, url, wait_until=None, timeout=None):
        seconds = timeout / 1000 if timeout else self.default_timeout
        self._load(self.session.get(safe_manaba_url(self.url or MANABA_ROOT, url), timeout=seconds))

    def wait_for_load_state(self, state):
        return None

    def locator(self, selector):
        return HtmlLocator(self, self.soup.select(selector))

    def get_by_role(self, role, name):
        if role == "button" and name == "ログイン":
            def submit():
                form = self.soup.select_one("form[action]")
                if not form:
                    raise LookupError("Manabaのログインフォームがありません")
                payload = {
                    item.get("name"): item.get("value", "")
                    for item in form.select("input[name]")
                    if item.get("name")
                }
                payload.update(self.form_data)
                destination = safe_manaba_url(self.url, form.get("action"))
                self._load(self.session.post(destination, data=payload,
                                             timeout=self.default_timeout))
            return HtmlAction(self, submit)
        if role == "link":
            link = next(
                (item for item in self.soup.select("a")
                 if item.get_text(" ", strip=True) == name), None,
            )
            if link and link.get("href"):
                return HtmlAction(self, lambda: self.goto(safe_manaba_url(self.url, link["href"])))
        raise LookupError(f"Manabaの操作が見つかりません: {role} {name}")

    def close(self):
        self.session.close()
