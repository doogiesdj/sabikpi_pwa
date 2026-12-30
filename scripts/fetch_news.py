"""부여군 관련 뉴스를 웹에서 모아 하루치 소식(js/news.js)으로 정리한다.

- 출처: Bing 뉴스 RSS(요약문·원문 주소 제공)와 Google 뉴스 RSS(기사 수가 많음). 인증키가 필요 없다.
- 정리: '부여' 가 '권한 부여' 같은 일반 낱말로 쓰인 기사는 빼고, 같은 사건을 다룬 기사는 하나로 묶어
  '관련 기사 n건' 으로 보여 준다. 많이 보도된 소식 → 최신 순으로 10건을 고른다.
- 분류: 제목·요약의 낱말로 대시보드의 6개 분야(인구·관광·농업·경제·복지·환경) 가운데 하나를 붙인다.

file:// 로 열어도 동작하도록 전역 변수(window.BK_NEWS)에 담는다.
매일 GitHub Actions(.github/workflows/news.yml)가 실행해 갱신한다.

    python scripts/fetch_news.py            # 받아서 js/news.js 갱신
    python scripts/fetch_news.py --dry-run  # 결과만 출력
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "js" / "news.js"
KST = timezone(timedelta(hours=9))

TOP_N = 10
MAX_AGE_DAYS = 7
SIMILARITY = 0.45  # 제목 2글자 묶음(bigram) 겹침 계수가 이 값 이상이고
MIN_SHARED = 5     # 겹치는 묶음이 이만큼 있으면 같은 소식으로 본다
MIN_TITLE_CHARS = 10  # 이보다 짧은 제목('이용우 부여군수')은 기사 제목이 아닌 것으로 본다
HALF_LIFE_DAYS = 2.0  # 순위: 보도한 언론사 수 × 0.5^(경과일/반감기)
GENERIC = ("부여군수", "부여군", "충남도", "충남", "부여", "개최", "행사", "2026년", "2027년", "보도자료", "기사")
TIMEOUT_S = 20
USER_AGENT = "Mozilla/5.0 (compatible; buyeo-kpi-news/1.0)"

QUERIES = ["부여군", "부여 백제", "부여군수"]
BING_URL = "https://www.bing.com/news/search?q={q}&format=rss&setlang=ko&cc=KR"
GOOGLE_URL = "https://news.google.com/rss/search?q={q}+when:{days}d&hl=ko&gl=KR&ceid=KR:ko"

# '부여' 뒤에 이 글자가 오면 동사·명사('권한 부여', '의미를 부여해') 로 본다.
VERB_AFTER = re.compile(r"부여(?:하|한|할|함|해|했|된|되|됐|돼|받|를|가\s*되)")
PLACE_WORDS = ("부여군", "부여읍", "부여=", "부여]", "[부여", "부여서", "부여경찰", "부여소방", "부여교육",
               "백제", "궁남지", "정림사", "부소산", "낙화암", "굿뜨래", "규암", "홍산", "임천", "세도", "은산",
               "장암", "외산", "내산", "구룡", "옥산", "남면", "충화", "양화", "석성", "초촌")

# 분야 분류 낱말. 먼저 많이 맞은 분야를 고르고, 동점이면 이 순서대로.
DOMAINS = [
    ("tour", "관광·역사문화", ("관광", "축제", "백제", "문화재", "유산", "궁남지", "정림사", "박물관", "공연", "타종",
                          "연꽃", "체험", "숙박", "방문객", "역사", "문화")),
    ("agri", "농업·농촌", ("농업", "농가", "농촌", "농협", "굿뜨래", "수박", "멜론", "토마토", "밤", "양송이", "쌀",
                        "벼", "축산", "귀농", "스마트팜", "농산물", "로컬푸드", "작물")),
    ("care", "복지·보건", ("복지", "돌봄", "어르신", "노인", "장애", "보건", "의료", "건강", "출산", "아동", "다자녀",
                        "육아", "나눔", "기부", "취약", "치매", "경로")),
    ("env", "환경·안전", ("환경", "안전", "재난", "화재", "소방", "경찰", "사고", "폭설", "한파", "탄소", "온실가스",
                       "기후", "하천", "미세먼지", "방역", "제설", "호국원")),
    ("pop", "인구·정주", ("인구", "정주", "청년", "주거", "주택", "전입", "귀촌", "인구감소", "생활인구", "주차", "교통",
                       "도로", "버스")),
    ("econ", "경제·일자리·재정", ("예산", "재정", "교부세", "특교세", "보조금", "일자리", "고용", "기업", "투자", "산업",
                             "경제", "창업", "소상공인", "지역화폐", "청렴", "감사", "공모", "국비", "세수")),
]
DEFAULT_DOMAIN = ("gov", "군정")


# ---------------------------------------------------------------- 받기·읽기
def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "ko-KR,ko;q=0.9"})
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 - 고정된 https 주소만 연다
        return resp.read()


def clean(text: str | None) -> str:
    """RSS 의 HTML 조각·엔티티·공백을 평문으로 바꾼다."""
    text = re.sub(r"<[^>]+>", " ", html.unescape(text or ""))
    return re.sub(r"\s+", " ", text).strip()


def parse_date(text: str | None) -> datetime | None:
    try:
        dt = parsedate_to_datetime(text or "")
    except (TypeError, ValueError):
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def bing_target(link: str) -> str:
    """Bing 클릭 추적 주소(apiclick.aspx?url=...)에서 원문 주소를 꺼낸다."""
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(link).query)
    return qs.get("url", [link])[0]


def parse_bing(xml: bytes) -> list[dict]:
    root = ET.fromstring(xml)
    items = []
    for it in root.iter("item"):
        url = bing_target(it.findtext("link") or "")
        source = next((el.text for el in it if el.tag.endswith("}Source") or el.tag == "Source"), None)
        items.append({
            "title": clean(it.findtext("title")),
            "summary": clean(it.findtext("description")),
            "url": url,
            "press": re.sub(r"\s+on MSN$", "", clean(source)) or urllib.parse.urlparse(url).hostname or "",
            "date": parse_date(it.findtext("pubDate")),
        })
    return items


def parse_google(xml: bytes) -> list[dict]:
    root = ET.fromstring(xml)
    items = []
    for it in root.iter("item"):
        press = clean(it.findtext("source"))
        title = clean(it.findtext("title"))
        if press and title.endswith(f" - {press}"):  # 'OOO - 언론사' 꼬리 떼기
            title = title[: -len(press) - 3].strip()
        items.append({"title": title, "summary": "", "url": it.findtext("link") or "",
                      "press": press, "date": parse_date(it.findtext("pubDate"))})
    return items


# ---------------------------------------------------------------- 정리
def is_buyeo(item: dict) -> bool:
    """충남 부여군 소식인지 본다. '부여' 가 동사로만 쓰였으면 뺀다."""
    text = f"{item['title']} {item['summary']}"
    if "부여" not in text:
        return False
    if any(w in text for w in PLACE_WORDS):
        return True
    return VERB_AFTER.sub("", text).count("부여") > 0


def bigrams(title: str) -> set[str]:
    s = re.sub(r"[^0-9A-Za-z가-힣]", "", re.sub(r"\[[^\]]*\]|\([^)]*\)", "", title))
    for w in GENERIC:  # 거의 모든 기사에 들어가는 낱말은 비교에서 뺀다
        s = s.replace(w, "")
    return {s[i:i + 2] for i in range(len(s) - 1)}


def similar(a: set[str], b: set[str]) -> float:
    """겹침 계수: 짧은 제목이 긴 제목에 얼마나 들어 있는지. 제목 길이가 달라도 같은 소식을 잡는다.
    겹치는 묶음이 MIN_SHARED 보다 적으면 우연으로 보고 0 을 준다."""
    shared = len(a & b)
    return shared / min(len(a), len(b)) if shared >= MIN_SHARED else 0.0


def cluster(items: list[dict]) -> list[list[dict]]:
    """같은 소식을 다룬 기사끼리 묶는다. 묶음 안 어느 기사와든 충분히 비슷하면 같은 묶음이다."""
    groups: list[list[tuple[set[str], dict]]] = []
    for it in items:
        grams = bigrams(it["title"])
        score = lambda g: max(similar(m, grams) for m, _ in g)  # noqa: E731
        best = max(groups, key=score, default=None)
        if best is not None and score(best) >= SIMILARITY:
            best.append((grams, it))
        else:
            groups.append([(grams, it)])
    return [[it for _, it in g] for g in groups]


STOP_WORDS = {"부여군", "부여군수", "충남도", "충청남도", "2026년", "2027년", "보도자료", "개최한다", "밝혔다"}


def keywords(title: str) -> set[str]:
    """3글자 이상 낱말(조사 붙은 채로). 묶음끼리 다시 견줄 때 쓴다."""
    words = re.findall(r"[0-9A-Za-z가-힣]{3,}", re.sub(r"\[[^\]]*\]", "", title))
    return {w for w in words if w not in STOP_WORDS}


def shares_story(a: set[str], b: set[str]) -> bool:
    """두 묶음의 낱말 가운데 서로 같거나 한쪽이 다른 쪽을 품는 쌍이 둘 이상이면 같은 소식이다
    ('보조금' ⊂ '지방보조금', '특교세' = '특교세')."""
    hits = sum(1 for x in a if any(x in y or y in x for y in b))
    return hits >= 2


def merge_groups(groups: list[list[dict]]) -> list[list[dict]]:
    """제목 표현이 달라 1차에서 갈린 같은 소식을 묶음 단위로 다시 합친다."""
    merged = [(set().union(*(keywords(x["title"]) for x in g)), list(g)) for g in groups]
    changed = True
    while changed:  # 합친 뒤 낱말이 늘어 새로 맞는 쌍이 생길 수 있으므로 더 합칠 것이 없을 때까지
        changed = False
        for i in range(len(merged)):
            j = next((j for j in range(i + 1, len(merged)) if shares_story(merged[i][0], merged[j][0])), None)
            if j is not None:
                words, members = merged.pop(j)
                merged[i] = (merged[i][0] | words, merged[i][1] + members)
                changed = True
                break
    return [g for _, g in merged]


def classify(text: str) -> tuple[str, str]:
    scores = [(sum(text.count(w) for w in words), -i, did, name) for i, (did, name, words) in enumerate(DOMAINS)]
    best = max(scores)
    return (best[2], best[3]) if best[0] > 0 else DEFAULT_DOMAIN


def headline_of(group: list[dict]) -> dict:
    """묶음의 대표 기사: 요약이 있는 기사(Bing) 가운데 제목이 묶음의 다른 기사들과 가장 비슷한 것.
    잘못 섞여 들어온 기사가 대표가 되지 않게 한다."""
    grams = [bigrams(g["title"]) for g in group]

    def centrality(i: int) -> float:
        return sum(len(grams[i] & grams[j]) / (len(grams[i] | grams[j]) or 1) for j in range(len(group)) if j != i)

    order = sorted(range(len(group)), key=lambda i: (bool(group[i]["summary"]), centrality(i)), reverse=True)
    return group[order[0]]


def shorten(text: str, limit: int = 120) -> str:
    text = re.sub(r"^\s*[\[(【][^\])】]{0,40}[\])】]\s*", "", text)  # [부여=OOO 기자] 같은 머리말
    text = re.sub(r"^[^=]{0,20}=\s*[^=]{0,12}기자\s*[=]?\s*", "", text)  # 부여=OOO 기자
    text = re.sub(r"^[가-힣]{2,4}\s*기자\s*[=\]]\s*", "", text)  # OOO 기자 = / OOO 기자]
    text = re.sub(r"^▲[^=]{0,80}=\s*", "", text)  # ▲ 제목 = 본문(연합뉴스 묶음 기사)
    if len(text) <= limit:
        return text
    cut = text[:limit]
    end = max(cut.rfind(". "), cut.rfind("다."))
    return cut[: end + (2 if cut[end:end + 2] == "다." else 1)] if end > limit * 0.5 else cut.rstrip() + "…"


def rank_score(group: list[dict], now: datetime) -> float:
    """많이 보도된 소식일수록, 최근일수록 위로. 하루 이틀 지난 큰 소식과 오늘의 작은 소식을 함께 견준다."""
    latest = max((x["date"] for x in group if x["date"]), default=now)
    age_days = max((now - latest).total_seconds() / 86400, 0)
    return len({x["press"] for x in group}) * 0.5 ** (age_days / HALF_LIFE_DAYS)


def build(items: list[dict], now: datetime, top_n: int = TOP_N) -> list[dict]:
    fresh = [it for it in items if len(it["title"]) >= MIN_TITLE_CHARS and it["url"] and is_buyeo(it)
             and (it["date"] is None or now - it["date"] <= timedelta(days=MAX_AGE_DAYS))]
    groups = merge_groups(cluster(fresh))
    ranked = sorted(groups, key=lambda g: rank_score(g, now), reverse=True)
    out = []
    for g in ranked[:top_n]:
        head = headline_of(g)
        did, dname = classify(f"{head['title']} {head['summary']}")
        seen = {head["press"]}
        related = []
        for x in sorted(g, key=lambda x: x["date"] or now, reverse=True):
            if x["press"] not in seen:
                seen.add(x["press"])
                related.append({"press": x["press"], "url": x["url"]})
        out.append({
            "title": head["title"],
            "summary": shorten(head["summary"]),
            "url": head["url"],
            "press": head["press"],
            "date": (head["date"] or now).astimezone(KST).isoformat(timespec="minutes"),
            "domain": did,
            "domainName": dname,
            "count": len(seen),
            "related": related[:5],
        })
    return out


# ---------------------------------------------------------------- 실행
def collect() -> tuple[list[dict], list[str]]:
    items, errors = [], []
    for q in QUERIES:
        qq = urllib.parse.quote(q)
        for name, url, parser in (("bing", BING_URL.format(q=qq), parse_bing),
                                  ("google", GOOGLE_URL.format(q=qq, days=MAX_AGE_DAYS), parse_google)):
            try:
                items += parser(fetch(url))
            except Exception as exc:  # 한 출처가 막혀도 나머지로 만든다
                errors.append(f"{name}:{q}: {exc}")
    return items, errors


def enrich(news: list[dict], search=None) -> list[dict]:
    """요약이 없는 소식(Google 에만 있던 기사)은 제목으로 Bing 을 다시 찾아 요약·원문 주소를 채운다.
    search(title) -> list[dict] 는 시험에서 바꿔 끼울 수 있다."""
    search = search or (lambda t: parse_bing(fetch(BING_URL.format(q=urllib.parse.quote(t)))))
    out = []
    for n in news:
        if n["summary"]:
            out.append(n)
            continue
        try:
            hits = search(n["title"])
        except Exception as exc:  # 채우지 못해도 제목만으로 보여 준다
            print(f"warning: 요약 보충 실패({n['title'][:20]}): {exc}", file=sys.stderr)
            out.append(n)
            continue
        grams = bigrams(n["title"])
        hit = next((h for h in hits if h["summary"] and similar(bigrams(h["title"]), grams) >= SIMILARITY), None)
        out.append({**n, "summary": shorten(hit["summary"]),
                    **({"url": hit["url"]} if "news.google.com" in n["url"] else {})} if hit else n)
    return out


def write(news: list[dict], now: datetime) -> None:
    payload = {"updated": now.astimezone(KST).isoformat(timespec="minutes"),
               "sources": ["Bing 뉴스", "Google 뉴스"], "items": news}
    OUT.write_text(
        "// 자동 생성 파일: scripts/fetch_news.py 로 다시 만든다. 직접 고치지 않는다.\n"
        f"window.BK_NEWS = {json.dumps(payload, ensure_ascii=False, indent=1)};\n",
        encoding="utf-8",
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    args = ap.parse_args(argv)

    now = datetime.now(timezone.utc)
    items, errors = collect()
    for e in errors:
        print(f"warning: {e}", file=sys.stderr)
    news = enrich(build(items, now))
    for i, n in enumerate(news, 1):
        print(f"{i:2}. [{n['domainName']}] {n['title']} — {n['press']} 외 {n['count'] - 1}곳")
    if not news:
        print("error: 부여 관련 기사를 하나도 받지 못해 기존 파일을 그대로 둡니다.", file=sys.stderr)
        return 1
    if not args.dry_run:
        write(news, now)
        sys.path.insert(0, str(ROOT / "scripts"))
        from build_data import stamp_index  # 캐시 무효화용 ?v= 해시 갱신
        stamp_index()
        print(f"wrote {OUT} ({len(news)}건, 원자료 {len(items)}건)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
