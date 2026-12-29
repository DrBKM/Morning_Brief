"""
Builds data/briefing.json for the 8:30 Desk page. Runs daily from GitHub Actions.

Sections
  1. Market briefing        RSS headlines  -> Claude summary            (public)
  2. Research radar         journal RSS + arXiv -> Claude picks top papers (public)
  3. Physics jobs + events  Claude with web search                    (public)
  4. Tasks + emails         Apps Script (your Google Sheet + Gmail)
                            -> Claude digest -> ENCRYPTED with your passphrase (private)

Secrets (GitHub repo -> Settings -> Secrets and variables -> Actions):
  ANTHROPIC_API_KEY   Claude Console API key (starts sk-ant-api03-)
  GAS_URL             Apps Script web-app URL (ends /exec)
  GAS_TOKEN           the token printed by setToken() in the Apps Script
  BRIEF_PASSPHRASE    passphrase that locks the private section on the page
Optional repository variables (same page, "Variables" tab):
  BRIEF_LOCAL_AREA    e.g. "Purulia, West Bengal"
  BRIEF_MODEL         model for summaries      (default claude-haiku-5-5, the cheapest)
  BRIEF_SEARCH_MODEL  model for web search     (default claude-haiku-5-5)
  BRIEF_PAGE_URL      address of the page, used in the e-mail (e.g. https://drbkm.github.io/Morning_Brief/)
  BRIEF_MAIL          "on" e-mails you new job finds (default off; needs GAS_URL + GAS_TOKEN)
"""
import base64
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

import feedparser
import requests

IST = timezone(timedelta(hours=5, minutes=30))
NOW = datetime.now(IST)
TODAY = NOW.strftime("%A, %d %B %Y")

API_KEY = os.environ.get("ANTHROPIC_API_KEY", "").strip()
MODEL = os.environ.get("BRIEF_MODEL") or "claude-haiku-5-5"
SEARCH_MODEL = os.environ.get("BRIEF_SEARCH_MODEL") or "claude-haiku-5-5"
LOCAL_AREA = os.environ.get("BRIEF_LOCAL_AREA") or "Purulia, West Bengal"
GAS_URL = os.environ.get("GAS_URL", "").strip()
GAS_TOKEN = os.environ.get("GAS_TOKEN", "").strip()
PASSPHRASE = os.environ.get("BRIEF_PASSPHRASE", "")
PAGE_URL = os.environ.get("BRIEF_PAGE_URL") or "https://drbkm.github.io/Morning_Brief/"
MAIL_ON = (os.environ.get("BRIEF_MAIL") or "off").lower() == "on"   # e-mail of new jobs: off unless BRIEF_MAIL=on
MAX_SEARCHES = 6          # each web search costs $0.01; this caps the daily search bill
UA = {"User-Agent": "Mozilla/5.0 (Morning_Brief bot)"}


def log(*a):
    print(*a, file=sys.stderr)


# ---------------------------------------------------------------- feeds
MARKET_FEEDS = [
    ("Economic Times — Markets", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    ("Economic Times — Top News", "https://economictimes.indiatimes.com/rssfeedstopstories.cms"),
    ("Moneycontrol — Markets", "https://www.moneycontrol.com/rss/marketreports.xml"),
    ("Moneycontrol — Business", "https://www.moneycontrol.com/rss/business.xml"),
    ("CNBC — Finance", "https://www.cnbc.com/id/20910258/device/rss/rss.html"),
]
# news for the Facebook post: Bengal (local / state), national, and rare / unusual global stories
SOCIAL_FEEDS = {
    "Bengal": [("Times of India — Kolkata", "https://timesofindia.indiatimes.com/rssfeeds/-2128830821.cms"),
               ("The Hindu — West Bengal", "https://www.thehindu.com/news/national/other-states/feeder/default.rss"),
               ("Anandabazar Patrika", "https://www.anandabazar.com/rss/west-bengal")],
    "National": [("The Hindu — National", "https://www.thehindu.com/news/national/feeder/default.rss"),
                 ("Times of India — India", "https://timesofindia.indiatimes.com/rssfeeds/-2128936835.cms")],
    "Rare global": [("BBC — Science & Environment", "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml"),
                    ("BBC — World", "https://feeds.bbci.co.uk/news/world/rss.xml"),
                    ("The Guardian — Science", "https://www.theguardian.com/science/rss")],
}


def fetch_social_news(kind):
    items = []
    for name, url in SOCIAL_FEEDS[kind]:
        try:
            for e in get_feed(url).entries[:12]:
                items.append({"source": name, "title": e.get("title", "").strip(), "link": e.get("link", "")})
        except Exception as ex:
            log(f"[warn] news feed {name}: {ex}")
    return items


RESEARCH_FEEDS = [
    ("Nature", "https://www.nature.com/nature.rss"),
    ("Science", "https://www.science.org/action/showFeed?type=etoc&feed=rss&jc=science"),
    ("Nature Physics", "https://www.nature.com/nphys.rss"),
    ("Nature Nanotechnology", "https://www.nature.com/nnano.rss"),
    ("Nature Materials", "https://www.nature.com/nmat.rss"),
    ("Nature Electronics", "https://www.nature.com/natelectron.rss"),
    ("Nature Machine Intelligence", "https://www.nature.com/natmachintell.rss"),
    ("Nature Communications", "https://www.nature.com/ncomms.rss"),
    ("npj Spintronics", "https://www.nature.com/npjspintronics.rss"),
    ("npj Quantum Information", "https://www.nature.com/npjqi.rss"),
    ("Physical Review Letters", "http://feeds.aps.org/rss/recent/prl.xml"),
    ("PRX Quantum", "http://feeds.aps.org/rss/recent/prxquantum.xml"),
]
ARXIV_QUERY = ("(cat:cond-mat.mes-hall OR cat:cond-mat.mtrl-sci OR cat:quant-ph) AND "
               "(abs:magnon OR abs:spintronic OR abs:skyrmion OR abs:%22spin wave%22 OR "
               "abs:%22spin-orbit torque%22 OR abs:altermagnet OR abs:nanomagnet OR "
               "abs:%22quantum computing%22 OR abs:qubit)")
KEYWORDS = ["magnon", "spin wave", "spintron", "spin-orbit torque", "spin orbit torque", "skyrmion",
            "nanomagnet", "magnetic", "magnetism", "antiferromagnet", "altermagnet", "ferromagnet",
            "spin current", "spin hall", "spin-hall", "qubit", "quantum comput", "quantum error",
            "quantum processor", "quantum advantage", "artificial intelligence", "machine learning",
            "neural network", "deep learning", "language model"]


def get_feed(url):
    r = requests.get(url, timeout=20, headers=UA)
    r.raise_for_status()
    return feedparser.parse(r.content)


def fetch_headlines():
    items = []
    for name, url in MARKET_FEEDS:
        try:
            for e in get_feed(url).entries[:8]:
                items.append({"source": name, "title": e.get("title", "").strip(), "link": e.get("link", "")})
        except Exception as ex:
            log(f"[warn] market feed {name}: {ex}")
    return items


def clean(s, n=320):
    s = re.sub(r"<[^>]+>", " ", s or "")
    return re.sub(r"\s+", " ", s).strip()[:n]


def fetch_research():
    out, seen = [], set()
    cutoff = NOW - timedelta(days=8)
    for name, url in RESEARCH_FEEDS:
        try:
            for e in get_feed(url).entries[:60]:
                title, summ = clean(e.get("title", ""), 220), clean(e.get("summary", ""))
                text = (title + " " + summ).lower()
                if not any(k in text for k in KEYWORDS):
                    continue
                t = e.get("published_parsed") or e.get("updated_parsed")
                if t and datetime(*t[:6], tzinfo=timezone.utc) < cutoff:
                    continue
                link = e.get("link", "")
                if link and link not in seen:
                    seen.add(link)
                    out.append({"source": name, "title": title, "summary": summ, "link": link})
        except Exception as ex:
            log(f"[warn] research feed {name}: {ex}")
    try:
        url = ("http://export.arxiv.org/api/query?search_query=" + ARXIV_QUERY.replace(" ", "+") +
               "&sortBy=submittedDate&sortOrder=descending&max_results=25")
        for e in get_feed(url).entries:
            link = e.get("link", "")
            if link not in seen:
                seen.add(link)
                out.append({"source": "arXiv (preprint)", "title": clean(e.get("title", ""), 220),
                            "summary": clean(e.get("summary", "")), "link": link})
    except Exception as ex:
        log(f"[warn] arXiv: {ex}")
    return out[:70]


def fetch_private():
    if not (GAS_URL and GAS_TOKEN):
        log("[info] GAS_URL / GAS_TOKEN not set: skipping tasks and emails")
        return None
    try:
        r = requests.get(GAS_URL, params={"token": GAS_TOKEN}, timeout=60)
        r.raise_for_status()
        d = r.json()
        if not d.get("ok"):
            log(f"[warn] Apps Script said: {d.get('error')}")
            return None
        return d
    except Exception as ex:
        log(f"[warn] Apps Script call failed: {ex}")
        return None


# ---------------------------------------------------------------- Claude
def claude(prompt, model, max_tokens=1500, search=False, system=None, max_uses=None):
    """Returns (text, urls_seen_in_search_results)."""
    tools = []
    if search:
        tools = [{"type": "web_search_20250305", "name": "web_search", "max_uses": max_uses or MAX_SEARCHES,
                  "user_location": {"type": "approximate", "country": "IN", "timezone": "Asia/Kolkata"}}]
    messages = [{"role": "user", "content": prompt}]
    urls, text = set(), ""
    for _ in range(4):                      # continue if the API pauses a long search turn
        body = {"model": model, "max_tokens": max_tokens, "messages": messages}
        if tools:
            body["tools"] = tools
        if system:
            body["system"] = system
        hdr = {"Authorization": "Bearer " + API_KEY, "anthropic-version": "2023-06-01",
              "content-type": "application/json"}
        if os.environ.get("ANTHROPIC_WORKSPACE_ID"):
            hdr["anthropic-workspace-id"] = os.environ["ANTHROPIC_WORKSPACE_ID"]
        r = requests.post("https://api.anthropic.com/v1/messages", timeout=240, json=body, headers=hdr)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}: {r.text[:400]}")
        data = r.json()
        for b in data.get("content", []):
            if b.get("type") == "web_search_tool_result" and isinstance(b.get("content"), list):
                urls.update(x.get("url") for x in b["content"] if x.get("url"))
            if b.get("type") == "text":
                text += b.get("text", "")
                for c in b.get("citations") or []:
                    if c.get("url"):
                        urls.add(c["url"])
        u = data.get("usage", {})
        log(f"[info] {model}: in {u.get('input_tokens')} out {u.get('output_tokens')} "
            f"searches {u.get('server_tool_use', {}).get('web_search_requests', 0)}")
        if data.get("stop_reason") == "max_tokens":
            log(f"[warn] {model}: reply cut off at max_tokens={max_tokens}")
        if data.get("stop_reason") != "pause_turn":
            break
        messages = [messages[0], {"role": "assistant", "content": data["content"]}]
    return text, urls


def parse_json(text):
    t = text.strip()
    a, b = t.find("{"), t.rfind("}")
    if a < 0 or b < 0:
        raise ValueError("no JSON object in reply" + (" (reply was cut off: raise max_tokens)" if a >= 0 else ""))
    return json.loads(t[a:b + 1])


JSON_ONLY = "Reply with ONLY one raw JSON object: no markdown fences, no text before or after it."


def claude_json(prompt, max_tokens, need=None):
    """Claude call that must return JSON. Bengali text uses many tokens, so a reply that is cut off or broken
    is retried once with 1.6x the room and a request to keep it shorter."""
    last = None
    for attempt in (1, 2):
        p = prompt if attempt == 1 else prompt + (f"\n\nIMPORTANT: your last reply had this problem: {last}. Fix it. "
                                                   "If the reply was cut off, keep the other texts a little shorter and close the JSON properly.")
        text, _ = claude(p, MODEL, max_tokens if attempt == 1 else int(max_tokens * 1.6))
        try:
            d = parse_json(text)
            if need and not need(d):
                raise ValueError("reply is missing the main content")
            return d
        except Exception as ex:
            last = ex
            log(f"[warn] JSON reply unusable (try {attempt}): {ex}")
    raise last


def market_summary(headlines):
    block = "\n".join(f"- [{h['source']}] {h['title']}" for h in headlines) or "(no headlines retrieved)"
    prompt = f"""Today is {TODAY}. Write a concise pre-market briefing for an Indian equity/options
trader reading at 8:30 AM IST, from these overnight headlines. Paraphrase; never copy headline wording.

Headlines:
{block}

{JSON_ONLY} Schema:
{{"global_events": "2-3 sentences on overnight global events and risk sentiment",
  "central_banks": "2-3 sentences on central bank / rate news",
  "policy_sentiment": "1-2 sentences on Indian policy/regulatory news, or 'No major policy news overnight.'",
  "stocks_to_watch": ["Company — one short reason", "... at most 6, only names in the headlines"],
  "regime_hint": "range" | "trend-up" | "trend-down" | "volatile"}}"""
    text, _ = claude(prompt, MODEL, 4000)
    return parse_json(text)


POST_ME = ("Dr. Bipul Kumar Mahato, experimental physicist (Ph.D., S. N. Bose National Centre, Kolkata; postdocs at "
           "UC Santa Cruz, NUS and NIE-NTU Singapore) working on spintronics, nanomagnetism, magnonics and 2-D magnets, "
           "and building skills in AI and quantum computing; he also teaches physics in Purulia, West Bengal")


NO_REPEAT_DAYS = 30   # a paper, news story, topic or quote is not used again within this many days
QUANTUM_WORDS = ("quantum", "qubit", "entangl", "coheren", "magnon-photon", "cavity", "superconduct", "topolog",
                 "nv cent", "spin qubit", "quantum sens", "quantum comput", "quantum magnon")
# Facebook (in Bengali): one inspirational "struggle behind the success" story a day, plus 3 words from the vocabulary book.
FB_KINDS = (
    "a Nobel Prize winner (science, peace, literature or economics) and the struggle before the prize",
    "a famous documentary film and the real struggle it shows (or the struggle of making it)",
    "an Indian scientist, teacher or inventor who rose from hardship",
    "an organisation or institution (e.g. ISRO, Amul, Grameen Bank, a school, a lab) and its hard beginning",
    "a mathematician (Abel Prize / Fields Medal winner or a self-taught genius) and the struggle behind the result",
    "a state or region of India and how it overcame famine, flood, poverty or neglect",
    "a country that rebuilt itself after war, famine or collapse (e.g. Japan, Singapore, South Korea, Rwanda)",
    "a woman who succeeded against heavy odds (science, sport, business, education or social work)",
    "a sportsperson who came back from failure, poverty or injury",
    "an entrepreneur or artist who failed many times before breaking through",
)
FB_VOCAB_DAYS = 1
_key = lambda x: re.sub(r"[^\w\u0980-\u09FF]+", " ", str(x or "").lower()).strip()[:90]


def vocab_of_day(n=3):
    """n words from the 1000-word vocabulary book (assets/vocab.json), a different set each day."""
    try:
        words = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "vocab.json"), encoding="utf8"))["words"]
    except Exception:
        return []
    start = (NOW.toordinal() * n) % len(words)
    return [words[(start + i) % len(words)] for i in range(n)]


def social_posts(papers, headlines, cands=None, history=None):
    """Daily drafts: one LinkedIn post (quantum-leaning) and one Bengali struggle-to-success story for Facebook,
    with nothing repeated from the last NO_REPEAT_DAYS days."""
    since = (NOW - timedelta(days=NO_REPEAT_DAYS)).strftime("%Y-%m-%d")
    hist = [h for h in (history or []) if h.get("date", "") >= since]
    used = {_key(v) for h in hist for v in (h.get("li_link"), h.get("li_title")) if v}

    # paper pool: this week's picks + other fresh candidates, minus anything posted in the last month; quantum first
    pool, seen = [], set()
    for p in list(papers or []) + [{"topic": "", "title": c.get("title"), "source": c.get("source"), "link": c.get("link"),
                                    "why": c.get("summary", "")[:220]} for c in (cands or [])]:
        k1, k2 = _key(p.get("link")), _key(p.get("title"))
        if not p.get("title") or k1 in used or k2 in used or k2 in seen:
            continue
        seen.add(k2); pool.append(p)
    isq = lambda p: any(w in (str(p.get("title")) + " " + str(p.get("why"))).lower() for w in QUANTUM_WORDS)
    pool = sorted(pool, key=lambda p: not isq(p))[:16]
    pblock = "\n".join(f"[{i}] {'(QUANTUM) ' if isq(p) else ''}{p.get('title')} :: {p.get('source')} :: {p.get('why')}"
                       for i, p in enumerate(pool)) or "(no unused papers)"

    # story of the day: a kind of subject rotates daily; the subject itself must not repeat within NO_REPEAT_DAYS
    kind = FB_KINDS[NOW.toordinal() % len(FB_KINDS)]
    recent_fb = "; ".join(h.get("fb_topic", "") for h in hist if h.get("fb_topic")) or "none"
    vw = vocab_of_day(3)
    vblock = "\n".join(f"- {w[1]} = {w[2]}" for w in vw) or "(none)"
    recent_li = "; ".join(h.get("li_topic", "") for h in hist if h.get("li_topic")) or "none"

    prompt = f"""Today is {TODAY}. Write two social-media drafts for {POST_ME}.

1) LINKEDIN post (professional, first person, AT LEAST 200 words: aim for 220-300 words, not counting hashtags;
use 4-5 short paragraphs). FOCUS ON QUANTUM APPROACHES: quantum
magnonics, spin qubits, quantum sensing with spins / NV centres, magnon-photon coupling, quantum materials,
quantum computing hardware and algorithms, and how spintronics / magnonics feed quantum technology. Prefer a
paper marked (QUANTUM); otherwise take a spintronics / AI paper and draw out its quantum angle where it is real.
Base it on ONE paper from the list (say which number), explain the finding in plain words, why it matters,
a short personal researcher's view and a question to invite comments. Credit the journal; do not invent
numbers or claims the summary does not give. If the list is empty, write on a quantum idea without citing
results. End with 4-6 hashtags.
Do NOT repeat these topics from the last month: {recent_li}

2) FACEBOOK post: an INSPIRATIONAL TRUE STORY ABOUT THE STRUGGLE BEHIND SUCCESS, written in simple warm
Bengali (Bengali script) for a general Bengali audience. Subject kind today: {kind}.
Choose ONE real, well-documented subject of that kind. Do NOT use any of these recent subjects: {recent_fb}.
Rules:
  a) first line = a hook that makes people stop scrolling (a striking fact or question, not a cliche), with 1 emoji;
  b) then the story in 6-9 short lines/paragraphs: who they were, the hardest years (rejections, poverty,
     failures, doubts), the turning point, and the success. Show the struggle in concrete scenes, not slogans;
  c) FACTS MUST BE ACCURATE: use only well-known, verifiable facts; give years and names only where you are sure;
     NEVER invent quotes, dialogue, numbers or details; if unsure, leave it out. No copied text from books,
     articles or films: tell it in your own words;
  d) end with one line of lesson (not preachy) and one question that invites comments ("তোমার জীবনে ...?");
  e) then a short block "📚 আজকের ৩টি ইংরেজি শব্দ" listing these three words, each as "word = Bengali meaning"
     (give a short simple Bengali meaning for each; keep the English word as it is):
{vblock}
  f) then 3-5 hashtags (Bengali or English), 3-5 emojis in all. Total 170-260 words.
Also give a PICTURE idea (one line, in English) and 2-4 English search words to find a free photo.

Papers (not used in the last month):
{pblock}

{JSON_ONLY} Schema:
{{"linkedin": {{"paper": <paper number or null>, "topic": "short topic", "text": "the full post with hashtags"}},
  "facebook": {{"news": null, "topic": "the subject: person / film / organisation / place in English, a few words",
               "kind": "{kind}",
               "picture": "one-line picture idea", "photo_words": "2-4 words",
               "text": "the full post: hook, story, lesson, question, 3 words and hashtags"}}}}"""

    tries = []
    def _ok(x):
        tries.append(1)
        li_t = re.sub(r"#\S+", "", str((x.get("linkedin") or {}).get("text", "")))
        if len(li_t.split()) < 190 and len(tries) == 1:      # ask once more for a longer post; keep the 2nd reply anyway
            raise ValueError(f"LinkedIn post has only {len(li_t.split())} words (need 200+)")
        return (x.get("facebook") or {}).get("text")
    d = claude_json(prompt, 9000, need=_ok)
    li, fb = d.get("linkedin") or {}, d.get("facebook") or {}
    i = li.get("paper")
    if isinstance(i, int) and 0 <= i < len(pool):
        li["source"], li["link"], li["paper_title"] = pool[i].get("source", ""), pool[i].get("link", ""), pool[i].get("title", "")
    fb["scope"], fb["issue"] = "Struggle story", fb.get("topic", "")      # fb_topic feeds the no-repeat history
    fb["vocab"] = [w[1] for w in vw]
    for x in (li, fb):
        x["date"] = NOW.strftime("%Y-%m-%d")
    return {"linkedin": li if li.get("text") else None, "facebook": fb if fb.get("text") else None}


def post_history(prev_hist, posts):
    """Remember what was posted (papers, news, topics, quotes) for NO_REPEAT_DAYS + 15 days."""
    li, fb, today = posts.get("linkedin") or {}, posts.get("facebook") or {}, NOW.strftime("%Y-%m-%d")
    keep_from = (NOW - timedelta(days=NO_REPEAT_DAYS + 15)).strftime("%Y-%m-%d")
    hist = [h for h in (prev_hist or []) if h.get("date", "") >= keep_from and h.get("date") != today]
    if li.get("date") == today or fb.get("date") == today:
        fl = fb.get("flair") or {}
        hist.append({"date": today, "li_link": li.get("link", ""), "li_title": li.get("paper_title", ""), "li_topic": li.get("topic", ""),
                     "fb_link": fb.get("link", ""), "fb_title": fb.get("news_title", ""), "fb_topic": fb.get("topic", ""), "fb_issue": fb.get("issue", ""),
                     "quote": (fl.get("text", "") if isinstance(fl, dict) else "")[:120]})
    return hist


ENGLISH_THEMES = [
    "introducing yourself at a conference or a new workplace", "a faculty job interview", "explaining your research simply to a non-scientist",
    "asking a question after a seminar talk", "a phone or video call with a professor or collaborator", "teaching a class: starting, explaining, checking understanding",
    "small talk at tea time with colleagues", "politely disagreeing in a meeting", "asking for help or a favour", "giving and receiving compliments",
    "apologising and explaining a delay", "talking about your family and hometown", "at a doctor's clinic or pharmacy", "at a bank, post office or government office",
    "ordering food and talking with a waiter", "travel: airport, immigration counter, hotel", "giving directions and asking the way",
    "congratulating, condoling and wishing people", "talking about your hobbies and YouTube channel", "negotiating politely (price, deadline, salary)",
    "giving feedback to a student", "presenting a slide in a talk", "talking about news and current events", "telling a short story or an anecdote",
    "handling a complaint calmly", "making plans with friends", "discussing money and trading", "explaining a process step by step",
]


def english_coach(history=None):
    """Daily spoken-English lesson for a Bengali speaker: phrases, corrections, words, a speaking task, a sound tip."""
    since = (NOW - timedelta(days=NO_REPEAT_DAYS)).strftime("%Y-%m-%d")
    recent = [h for h in (history or []) if h.get("date", "") >= since]
    used_t = [h.get("theme", "") for h in recent]
    used_w = sorted({w for h in recent for w in h.get("words", [])})
    left = [t for t in ENGLISH_THEMES if t not in used_t] or ENGLISH_THEMES
    theme = left[NOW.toordinal() % len(left)]
    prompt = f"""You are a warm, practical spoken-English coach for Dr Bipul, a Bengali-speaking physicist (postdoc in Singapore,
teacher, YouTuber) from Purulia, West Bengal. He thinks in Bengali, so his English sentences come out translated, stiff or
too formal; he wants to speak smoothly, simply and politely, with natural feeling and good stress and intonation.
Today's situation: {theme}.
Words already taught in the last month (do not repeat): {", ".join(used_w) or "none"}.

Make today's lesson. Use SHORT, SIMPLE, natural sentences people really say (international English, polite, warm).
- phrases: 6 ready-to-use sentences for the situation; each with the Bengali meaning (Bengali script), when to use it,
  and a softer/more polite variant.
- fix: 4 typical mistakes a Bengali/Indian speaker makes in this situation (direct translation, "Myself…", "do the needful",
  "I am having…", wrong tense or article, "revert back", over-formal words); give the stiff sentence, the natural one, and why (one line).
- words: 3 useful words or phrasal verbs for the situation, with an easy pronunciation guide (stress in CAPITALS, e.g. "in-ter-PRE-ta-tion"),
  Bengali meaning, and one example sentence.
- dialogue: a natural 6-8 line conversation for the situation (A = Bipul, B = the other person).
- speak: a 1-minute speaking task: the question to answer aloud, a 3-step outline, 5 linking phrases, and a model answer of
  110-140 words in simple spoken English (contractions are good).
- sound: one pronunciation/intonation point Bengali speakers find hard (v/w, z/j, s/sh, "th", word stress, falling tone for polite
  statements, rising tone for yes/no questions, not stressing every word), a short tip and one practice sentence.
- confidence: one short encouraging line (not cheesy) about speaking without fear of mistakes.

Return JSON:
{{"theme": "{theme}",
 "phrases": [{{"en": "", "bn": "", "when": "", "polite": ""}}],
 "fix": [{{"stiff": "", "better": "", "why": ""}}],
 "words": [{{"word": "", "say": "", "bn": "", "example": ""}}],
 "dialogue": [{{"who": "A", "line": ""}}],
 "speak": {{"question": "", "outline": ["", "", ""], "links": [""], "model": ""}},
 "sound": {{"focus": "", "tip": "", "practice": ""}},
 "confidence": ""}}
{JSON_ONLY}"""
    d = claude_json(prompt, 6000, need=lambda x: x.get("phrases"))
    d["date"] = NOW.strftime("%Y-%m-%d")
    return d


# Daily grammar lessons follow the chapter order of the standard grammar books
# (Wren & Martin, "High School English Grammar and Composition"; Murphy, "English Grammar in Use").
# Each lesson is written fresh in Claude's own words: rule, typical mistakes, exceptions, quiz.
GRAMMAR_BOOK = "Wren & Martin (High School English Grammar & Composition) and Murphy (English Grammar in Use)"
GRAMMAR_SYLLABUS = [
    # --- sentence and parts of speech
    ("Subject and predicate; the parts of a sentence", "missing subject or verb: 'Is very hot today' ✗"),
    ("Kinds of sentences: statement, question, command, exclamation", "question word order: 'Where you are going?' ✗"),
    ("Nouns: countable and uncountable", "'informations, advices, furnitures, equipments, luggages' ✗"),
    ("Plural forms and their exceptions", "irregular and zero plurals: criteria, phenomena, data, sheep, series, aircraft"),
    ("Collective nouns and agreement", "'The police is coming' ✗; team/family singular vs plural"),
    ("Nouns always plural or always singular", "scissors, trousers, news, mathematics, physics, people, cattle"),
    ("Possessive 's and of", "the table's leg ✗ / the leg of the table; Ramesh's and Suresh's; a friend of mine"),
    ("Pronouns: personal, object and reflexive", "'Myself Bipul' ✗; 'between you and I' ✗; 'Me and him went' ✗"),
    ("Pronoun agreement: each, every, everyone, neither", "'Everyone must bring their…' vs his/her; 'Each of them have' ✗"),
    ("Relative pronouns: who, whom, whose, which, that", "'the man which' ✗; defining vs non-defining commas"),
    ("Articles: a / an", "an hour, a university, an MSc, a one-rupee coin, an honest man"),
    ("Articles: the", "'the nature, the society, the life' ✗ in general sense; 'the Ganga', 'the Sun'"),
    ("Articles: zero article", "go to school / bed / church; by bus; at night; meals; languages; 'He is in hospital'"),
    ("Adjectives: order and position", "opinion-size-age-shape-colour-origin-material-purpose; 'a black big dog' ✗"),
    ("Comparison of adjectives", "'more better, most cleverest' ✗; 'superior than' ✗ → superior to; elder vs older"),
    ("Adjectives with -ed and -ing", "'I am boring' vs 'I am bored'; interested / interesting"),
    ("Determiners: some, any, much, many, few, little", "'a few' vs 'few'; 'less people' ✗ → fewer people"),
    ("Each, every, either, neither, both, all", "'Both of them are not' → neither of them is"),
    # --- verbs and tenses
    ("Verb forms: base, past, past participle", "'I have went' ✗; lie/lay, rise/raise, sit/set confusion"),
    ("Present simple", "third-person -s: 'He go' ✗; 'Does he knows?' ✗"),
    ("Present continuous", "planned future; temporary actions; 'I am having a car' ✗"),
    ("State (stative) verbs", "know, believe, own, belong, understand, love, want: no -ing ('I am understanding' ✗)"),
    ("Present perfect", "with 'yesterday / last year / in 2019' ✗; 'I have seen him yesterday' ✗"),
    ("Present perfect continuous with since and for", "'I am waiting since 2 o'clock' ✗ → have been waiting"),
    ("Past simple", "'Did you went?' ✗; 'I didn't knew' ✗"),
    ("Past continuous", "interrupted actions; 'when' vs 'while'"),
    ("Past perfect", "earlier past action; overusing 'had' for simple past ✗ ('I had gone yesterday')"),
    ("Future: will, going to, present continuous", "decision now vs plan; 'I will go tomorrow, I have booked' ✗"),
    ("Future continuous and future perfect", "'By next year I will complete' → will have completed"),
    ("Time and if clauses with present tense", "'When he will come, I will tell' ✗ → When he comes"),
    ("Used to, be used to, get used to", "'I am used to wake early' ✗ → waking"),
    ("Subject-verb agreement: basic rules", "'One of my friends are' ✗; 'The quality of the mangoes are' ✗"),
    ("Subject-verb agreement: tricky cases", "either…or, neither…nor, as well as, along with, a number of / the number of"),
    # --- modals
    ("Can, could, be able to", "'I can able to' ✗; could for past ability vs managed to"),
    ("May, might, must, have to", "must vs have to; 'mustn't' vs 'don't have to'"),
    ("Should, ought to, had better", "'You had better to go' ✗; 'You should to' ✗"),
    ("Would: requests, habits and politeness", "'Would you please to' ✗; 'I would like that you come' ✗"),
    ("Modal perfects: should have, must have, could have", "'should have done' (regret); 'must have' (deduction)"),
    ("Need and dare", "'You need not to worry' ✗; 'Need I…?'"),
    # --- questions, negatives, tags
    ("Question formation and auxiliaries", "'What you want?' ✗; 'Why you are late?' ✗"),
    ("Indirect (embedded) questions", "'Can you tell me where is the station?' ✗ → where the station is"),
    ("Question tags", "'isn't it?' for everything ✗; 'I am right, aren't I?'; 'Let's go, shall we?'"),
    ("Negatives and double negatives", "'I don't know nothing' ✗; 'hardly / scarcely' are already negative"),
    ("Short answers and so / neither", "'Me also' ✗ → So do I / Me too; 'Neither do I'"),
    # --- voice and speech
    ("Active and passive voice: forms", "'The letter was wrote' ✗; passive in all tenses"),
    ("Passive: when to use it and when not", "by-agent; 'It is being said' overuse; intransitive verbs cannot be passive"),
    ("Causative: have / get something done", "'I cut my hair' (when the barber did it) → I had my hair cut"),
    ("Direct and indirect speech: statements", "tense back-shift; 'He said me' ✗ → told me / said to me"),
    ("Indirect speech: questions and commands", "'He asked me what was my name' ✗; 'told me to', 'asked if'"),
    # --- non-finites
    ("Infinitive after verbs", "want / decide / hope + to-infinitive; 'I want that you go' ✗"),
    ("Gerund (-ing) after verbs", "avoid, enjoy, suggest, mind + -ing; 'suggest him to go' ✗"),
    ("Verbs with to-infinitive or -ing: change of meaning", "stop / remember / forget / try / regret"),
    ("Preposition + -ing", "'look forward to meet' ✗ → to meeting; 'interested in doing'"),
    ("Bare infinitive after make, let, help, see", "'made him to cry' ✗; 'let me to go' ✗"),
    ("Participles and dangling modifiers", "'Walking on the road, a dog bit me' ✗"),
    # --- conditionals and wishes
    ("Conditionals: zero and first", "'If it will rain' ✗"),
    ("Second conditional and 'If I were'", "'If I was you' (informal) vs 'If I were you'; 'would' in the if-clause ✗"),
    ("Third and mixed conditionals", "'If I would have known' ✗ → If I had known"),
    ("Wish, if only, it's time, would rather", "'I wish I can' ✗ → could; 'It's time we go' → went"),
    ("Unless, in case, provided, as long as", "'Unless you don't work' ✗ (double negative)"),
    # --- adverbs and prepositions
    ("Adverbs: form and position", "'He speaks English very well' (not 'speaks very well English'); hard / hardly, late / lately"),
    ("Too, enough, so, such", "'too much beautiful' ✗; 'such a nice' vs 'so nice'"),
    ("Still, yet, already, ever, just", "position and tense; 'Did you eat already?' (AmE) vs 'Have you eaten yet?'"),
    ("Prepositions of time: in, on, at, by, until, since, for", "'on Monday morning', 'at night', 'by Friday' vs 'until Friday'"),
    ("Prepositions of place and movement", "in / at / on; into / onto; 'reach to the station' ✗"),
    ("Verbs with no preposition", "discuss about, return back, enter into (a room), emphasise on, request for ✗"),
    ("Verb + preposition pairs", "depend on, consist of, accuse of, insist on, congratulate on, prefer to"),
    ("Adjective + preposition pairs", "good at, afraid of, married to, different from, angry with a person"),
    ("Noun + preposition pairs", "reason for, cause of, solution to, increase in, demand for, key to"),
    ("Phrasal verbs: common ones in daily talk", "put off, turn down, carry out, look after; 'revert back' ✗"),
    # --- conjunctions and clauses
    ("Coordinating conjunctions and run-on sentences", "comma splices; 'and' / 'but' overuse"),
    ("Although, though, even though, despite, in spite of", "'Although… but' ✗; 'despite of' ✗"),
    ("Because, as, since, so, so that", "'Because of he was ill' ✗"),
    ("Relative clauses: defining and non-defining", "commas, 'that' not after a comma, 'whose' vs 'who's'"),
    ("Reduced relative clauses", "'The man standing there', 'a book written by'"),
    ("Noun clauses: that, what, whether", "'What he said it is true' ✗"),
    ("Inversion after negative adverbs", "'Never I have seen' ✗ → Never have I seen; 'No sooner… than', 'Hardly… when'"),
    ("Emphasis: cleft sentences and do", "'It is he who…', 'What I need is…', 'I do agree'"),
    # --- style, usage and common confusions
    ("Parallel structure", "'He likes reading, to swim and cycling' ✗"),
    ("Misplaced and redundant words", "'cousin brother', 'prepone', 'repeat again', 'return back', 'the reason is because'"),
    ("Indianisms to avoid in international English", "'do the needful', 'kindly revert', 'pass out (graduate)', 'out of station'"),
    ("Confusing words 1: affect / effect, advice / advise, practice / practise", "noun vs verb pairs"),
    ("Confusing words 2: lose / loose, principal / principle, stationary / stationery", "spelling and meaning"),
    ("Confusing words 3: borrow / lend, say / tell, speak / talk, learn / teach", "'Can you borrow me' ✗"),
    ("Confusing words 4: bring / take, come / go, rob / steal, remember / remind", "direction and object"),
    ("Confusing words 5: fun / funny, economic / economical, historic / historical", "-ic vs -ical"),
    ("Each other / one another; other / another / others", "'another books' ✗"),
    ("Numbers, dates and money in English", "'two thousand and twenty-six', 'a lakh' for an Indian audience only, 'twenty-first of December'"),
    ("Punctuation: commas", "after introductory phrases; before non-defining clauses; not between subject and verb"),
    ("Punctuation: apostrophes, colons, semicolons", "it's / its; plural without apostrophe ('PhD's' ✗)"),
    ("Capital letters and titles", "seasons, subjects, 'Dr' vs 'Dr.' (UK / US)"),
    ("Formal and informal register", "contractions, phrasal verbs vs Latin words, emails vs speech"),
    ("Polite requests and softening", "'Give me…' → Could you…; 'I want' → I'd like"),
    ("Sentence stress and weak forms in grammar words", "unstressed 'to, for, of, can, was' in natural speech"),
    ("British and American grammar differences", "have got / have; in the team / on the team; 'Did you eat yet?'"),
]


def grammar_lesson(no):
    """One grammar lesson: the rule, the mistakes Indian / Bengali speakers make, the exceptions and a short quiz."""
    topic, focus = GRAMMAR_SYLLABUS[(no - 1) % len(GRAMMAR_SYLLABUS)]
    rnd = (no - 1) // len(GRAMMAR_SYLLABUS) + 1
    prompt = f"""You are an English grammar teacher for Dr Bipul, a Bengali-speaking physicist who wants to speak and write
correct, natural English. Today is grammar lesson {no}{f" (round {rnd}: go deeper, with harder cases)" if rnd > 1 else ""},
following the chapter order of the standard grammar books ({GRAMMAR_BOOK}).
Topic: {topic}. Typical trouble spot: {focus}.
Write everything in your OWN words and your OWN example sentences (do not copy any book). Simple English; add a short
Bengali explanation (Bengali script) so the rule is clear. Focus on WHERE PEOPLE MAKE MISTAKES and on EXCEPTIONS.
Give:
- book_area: the chapter / unit area of a standard grammar book this belongs to (e.g. "Tenses: present perfect").
- rule: the rule in 2-4 short sentences.
- bn: the same idea in 2-3 Bengali sentences.
- pattern: the form as a formula, e.g. "has / have + past participle".
- examples: 4 natural correct sentences with a short note each.
- mistakes: 5 typical mistakes (especially by Indian / Bengali speakers): wrong sentence, correct sentence, why (one line).
- exceptions: 3 exceptions or special cases with an example each.
- trick: one memory trick.
- quiz: 6 short questions (fill the gap or correct the sentence) with answers.
- say: one correct sentence to say aloud three times.
Return JSON:
{{"no": {no}, "topic": "{topic}", "book_area": "", "rule": "", "bn": "", "pattern": "",
 "examples": [{{"en": "", "note": ""}}], "mistakes": [{{"wrong": "", "right": "", "why": ""}}],
 "exceptions": [{{"point": "", "example": ""}}], "trick": "", "quiz": [{{"q": "", "a": ""}}], "say": ""}}
{JSON_ONLY}"""
    d = claude_json(prompt, 5000, need=lambda x: x.get("rule") and x.get("mistakes"))
    d["no"], d["topic"], d["date"] = no, topic, NOW.strftime("%Y-%m-%d")
    return d


def _days_since(s):
    try:
        return (NOW.date() - datetime.strptime(str(s)[:10], "%Y-%m-%d").date()).days
    except Exception:
        return None


def grammar_plan(prev_g, rows):
    """New lesson only after the last one is marked learnt; revisions 7 and 30 days after it was learnt.
    rows: the Grammar_Lessons tab (None when the Apps Script is the old version without it)."""
    prev_g = prev_g or {}
    pnew = prev_g.get("new") or None
    out = {"book": GRAMMAR_BOOK, "due": [], "learnt": 0, "sheet": rows is not None}
    if rows is None:                                   # sheet not connected: a new lesson every day
        no = (pnew or {}).get("no", 0) + (0 if (pnew or {}).get("date") == NOW.strftime("%Y-%m-%d") else 1)
        out["new"] = pnew if pnew and pnew.get("no") == no else step("grammar lesson", grammar_lesson, max(no, 1), default=pnew)
        return out, None
    rows = sorted([r for r in rows if r.get("no")], key=lambda r: r["no"])
    out["learnt"] = sum(1 for r in rows if r.get("learnt"))
    last = rows[-1] if rows else None
    added = None
    if last is None or last.get("learnt"):
        no = (last["no"] + 1) if last else 1
        new = step("grammar lesson", grammar_lesson, no, default=None)
        if new:
            added = new
        else:
            KEPT.append("grammar lesson")
        out["new"] = new or (last.get("lesson") if last else None)
    else:
        les = last.get("lesson") or (pnew if pnew and pnew.get("no") == last["no"] else None)
        if not les:
            les = step("grammar lesson", grammar_lesson, last["no"], default=None)
            added = les
        out["new"] = les
        log(f"[info] grammar: lesson {last['no']} not marked learnt yet, showing it again")
    for r in rows:
        d = _days_since(r.get("learnt"))
        if d is None or not r.get("lesson"):
            continue
        kind = "7-day" if d >= 7 and not r.get("rev7") else "30-day" if d >= 30 and r.get("rev7") and not r.get("rev30") else None
        if kind:
            out["due"].append({"no": r["no"], "topic": r.get("topic", ""), "kind": kind, "learnt": r.get("learnt"), "lesson": r["lesson"]})
    out["due"] = out["due"][:5]
    log(f"[info] grammar: {out['learnt']} learnt, {len(out['due'])} revision(s) due today")
    return out, added


def grammar_to_sheet(lesson):
    """Adds the new lesson to the Grammar_Lessons tab (the page marks it learnt / revised later)."""
    if not (GAS_URL and GAS_TOKEN and lesson):
        return
    try:
        r = requests.post(GAS_URL, data=json.dumps({"token": GAS_TOKEN, "action": "grammar_add", "no": lesson.get("no"),
                          "topic": lesson.get("topic", ""), "area": lesson.get("book_area", ""),
                          "lesson": json.dumps(lesson, ensure_ascii=False)}), timeout=60, headers={"Content-Type": "text/plain"})
        log(f"[info] grammar lesson saved to sheet: {r.text[:100]}")
    except Exception as ex:
        log(f"[warn] grammar lesson not saved to sheet: {ex}")


# Daily charisma & storytelling practice, built on ideas from Robert Greene's "The Art of Seduction",
# applied to social charm: audiences, students, viewers, colleagues, interviews and warmth at home.
# The book's manipulative steps (isolating people, stirring anxiety, deception, physical lures) are left out on purpose.
CHARM_TOPICS = [
    ("The Charmer", "character type", "make others the centre: listen, mirror their mood, make them feel clever and at ease"),
    ("The Charismatic", "character type", "inner purpose and conviction that shows in voice, eyes and calm; speak from belief"),
    ("The Star", "character type", "a vivid, slightly larger-than-life presence on camera and on stage; a recognisable style"),
    ("The Natural", "character type", "childlike curiosity, play and spontaneity; delight openly in ideas"),
    ("The Ideal Lover (of ideas)", "character type", "notice what people long to become and reflect that ideal back to them"),
    ("The Dandy", "character type", "a distinctive personal style (dress, phrases, habits) that people remember"),
    ("The Siren (as speaker)", "character type", "a voice and pace that pulls people in; pauses, warmth, music in speech"),
    ("The Coquette (as teacher)", "character type", "give, then hold back: reveal ideas step by step so people come back for more"),
    ("Avoid the Anti-Seducer", "warning", "the traits that repel: talking too much, insecurity, complaining, rigidity, no sense of humour"),
    ("Choose the right audience", "process", "know who you speak to: what they need, fear and enjoy; pick your moment"),
    ("Approach indirectly", "process", "start with something interesting to them, not with yourself or your request"),
    ("Send intriguing signals", "process", "show two sides (rigorous scientist + warm villager, serious + funny) to spark curiosity"),
    ("Appear in demand", "process", "let your work speak: results, students' successes, what others say; never beg for attention"),
    ("Master insinuation", "process", "plant ideas with stories and questions instead of lecturing; let people reach the conclusion"),
    ("Enter their spirit", "process", "join people's world: their language, interests and pace before leading them"),
    ("Keep them in suspense", "process", "open loops, cliff-hangers, the unexpected turn; never be fully predictable"),
    ("The power of words", "process", "vivid, sensory, emotional language; speak to feelings and imagination, not only facts"),
    ("Pay attention to detail", "process", "small thoughtful gestures: remembering names, a handwritten note, the right example"),
    ("Poeticise your presence", "process", "leave a pleasant, slightly mysterious memory: end on a high note, do not over-stay"),
    ("Honest vulnerability", "process", "share a real struggle or mistake at the right moment; it disarms and builds trust"),
    ("Prove yourself through action", "process", "one bold, generous, competent act convinces more than many words"),
    ("Spiritual and higher lures", "process", "connect your message to meaning, purpose, service and something larger than self"),
    ("Give them space", "process", "step back after giving value; let people come to you and choose freely"),
    ("The bold move", "process", "know when to stop explaining and ask clearly and confidently"),
    ("Keep the spell alive", "process", "after the first success, keep freshness: new stories, surprises, gratitude"),
    ("The storyteller's hook", "storytelling", "first line that creates a question in the listener's mind"),
    ("Show, don't tell", "storytelling", "scenes, sounds and objects instead of explanations"),
    ("The pause and the turn", "storytelling", "silence before the key line; the twist that changes the meaning"),
]


def charm_lesson(history=None):
    """One technique a day: the idea, behaviours, get-up, a story to tell, and step-by-step actions."""
    since = (NOW - timedelta(days=NO_REPEAT_DAYS)).strftime("%Y-%m-%d")
    recent = [h for h in (history or []) if h.get("date", "") >= since]
    used = {h.get("topic", "") for h in recent}
    used_st = "; ".join(h.get("story", "") for h in recent if h.get("story")) or "none"
    left = [t for t in CHARM_TOPICS if t[0] not in used] or CHARM_TOPICS
    name, kind, idea = left[NOW.toordinal() % len(left)]
    prompt = f"""You are a charisma and storytelling coach for Dr Bipul: Bengali physicist, teacher, YouTuber (Self-love world love),
postdoc in Singapore, from Purulia. He wants to become magnetic and persuasive through storytelling: in classes, talks,
interviews, videos, with colleagues and at home with his family.
Today's technique, from Robert Greene's "The Art of Seduction" ({kind}): {name}, used as: {idea}.
WRITE EVERY TEXT VALUE IN BENGALI (Bengali script, natural spoken Bengali, the way he would tell it in Purulia or on
his YouTube channel). Keep only names of people and books in their usual form. Give the technique name in Bengali with
the English name in brackets. The "script" lines are in Bengali too.
Explain it in your own words (do not quote the book). Keep it ethical: charm built on attention, warmth, honesty and value,
never deception, pressure, guilt or making anyone insecure; use it with audiences, students and colleagues, and to bring
warmth at home, not to pursue anyone romantically.

Give:
- idea: 2-3 sentences on what the technique is and why it works (psychology).
- greene_example: one short historical figure or example Greene uses for it, in your own words (1-2 sentences, accurate).
- behaviour: 4 concrete behaviours to practise TODAY (observable actions).
- getup: what to wear / grooming, voice (pace, pitch, pauses), body (posture, eyes, hands, smile) for today.
- story: an ORIGINAL story he can tell aloud in 2-3 minutes (220-320 words) that uses the technique, built with a
  storytelling method (told in Bengali): hook line, a curious character, tension or puzzle, turning point, resolution and a takeaway.
  Mix science, technology, teaching or spiritual life; Indian/Bengali settings are welcome. If a real person is in it,
  keep facts accurate and well known; otherwise make it clearly a parable. Not one of these recent stories: {used_st}.
  Also list the story beats and mark where to pause.
- steps: 5 step-by-step actions to use the technique and tell the story today (where, to whom, what to say, how).
- script: 3 short lines he can actually say (opening, bridge, close).
- avoid: one line on how this technique turns manipulative or off-putting if overdone.
- reflect: one evening question to review how it went.

Return JSON:
{{"technique": {{"name": "Bengali name ({name})", "kind": "{kind}", "idea": "", "greene_example": ""}},
 "behaviour": ["", "", "", ""],
 "getup": {{"look": "", "voice": "", "body": ""}},
 "story": {{"title": "", "hook": "", "text": "paragraphs separated by blank lines", "beats": [""], "takeaway": ""}},
 "steps": [{{"step": "", "how": ""}}],
 "script": ["", "", ""],
 "avoid": "", "reflect": ""}}
{JSON_ONLY}"""
    d = claude_json(prompt, 10000, need=lambda x: (x.get("story") or {}).get("text"))
    d["date"], d["topic_en"] = NOW.strftime("%Y-%m-%d"), name
    return d


def charm_history(prev_hist, lesson):
    today = NOW.strftime("%Y-%m-%d")
    keep_from = (NOW - timedelta(days=NO_REPEAT_DAYS + 15)).strftime("%Y-%m-%d")
    hist = [h for h in (prev_hist or []) if h.get("date", "") >= keep_from and h.get("date") != today]
    if lesson and lesson.get("date") == today:
        hist.append({"date": today, "topic": lesson.get("topic_en") or (lesson.get("technique") or {}).get("name", ""), "story": (lesson.get("story") or {}).get("title", "")})
    return hist


def english_history(prev_hist, lesson):
    today = NOW.strftime("%Y-%m-%d")
    keep_from = (NOW - timedelta(days=NO_REPEAT_DAYS + 15)).strftime("%Y-%m-%d")
    hist = [h for h in (prev_hist or []) if h.get("date", "") >= keep_from and h.get("date") != today]
    if lesson and lesson.get("date") == today:
        hist.append({"date": today, "theme": lesson.get("theme", ""), "words": [w.get("word", "").lower() for w in lesson.get("words", [])]})
    return hist


def research_pick(cands):
    if not cands:
        return []
    block = "\n".join(f"[{i}] ({c['source']}) {c['title']} :: {c['summary']}" for i, c in enumerate(cands))
    prompt = f"""You are a research assistant for a physicist working on nanomagnetism, magnonics and
spintronics, who also follows artificial intelligence and quantum computing.
From the candidates below (published in the last week), choose the 8 most important. Prefer
high-impact journals (Nature, Science, Nature Physics/Nanotechnology/Materials/Electronics, PRL) over
preprints; include at most 3 arXiv preprints. Cover all five topics if candidates exist.

{block}

{JSON_ONLY} Schema:
{{"papers": [{{"i": <candidate number>, "topic": "Nanomagnetism" | "Magnonics" | "Spintronics" |
  "Artificial intelligence" | "Quantum computing", "why": "one sentence: the finding and why it matters"}}]}}"""
    text, _ = claude(prompt, MODEL, 4000)
    out = []
    for p in parse_json(text).get("papers", []):
        i = p.get("i")
        if isinstance(i, int) and 0 <= i < len(cands):
            c = cands[i]
            out.append({"topic": p.get("topic", ""), "why": p.get("why", ""), "title": c["title"],
                        "source": c["source"], "link": c["link"]})
    return out


def jobs_and_events():
    prompt = f"""Today is {TODAY}. Use web search to find two things. Keep searches focused.

A) JOBS for a physicist with a Ph.D. and postdocs in EXPERIMENTAL nanomagnetism, magnonics and spintronics,
who is also building skills in AI / machine learning and quantum computing. Find currently open posts
(deadline not passed), newest first, up to 15 in total, across these kinds:
  1. Faculty: Assistant Professor in Physics in India (IITs, IISERs, NITs, NISER, IISc, central/state universities,
     and reputed PRIVATE universities/institutes).
  2. Postdoc / research scientist positions in nanomagnetism, magnonics, spintronics, AI/ML or quantum computing,
     in India or abroad.
  3. Industry / company R&D jobs matching these fields: magnetic memory (MRAM), spintronic sensors, hard disk /
     storage, semiconductor and thin-film R&D, quantum computing hardware or software, AI/ML research or engineering
     roles open to physicists.
LinkedIn: also run searches aimed at public LinkedIn job pages (for example "site:linkedin.com/jobs assistant professor physics India",
"site:linkedin.com/jobs postdoctoral spintronics", "site:linkedin.com/jobs quantum computing physicist", "site:linkedin.com/jobs magnetic materials R&D").
Include up to 6 of the best open LinkedIn posts among the 15, using the linkedin.com/jobs page URL you actually found. Skip any LinkedIn
result that is closed, expired or asks for a login to see the title. Do not invent LinkedIn posts.
Pay rule: in India at least INR 1,00,000 per month (or 7th CPC Academic Level 10 or higher; say "about ₹1 L with
DA/HRA" for Level 10); abroad at least INR 5,00,000 per month equivalent (about USD 6,000 / EUR 5,500 / GBP 4,700 /
SGD 8,000 / JPY 900,000 per month). Give the advertised pay with an INR per-month estimate. Skip posts that clearly
pay less; if pay is not stated, include it only for well-known employers and write "not stated".

B) LOCAL EVENTS: worthwhile public events in or near {LOCAL_AREA} in the next 7 days: science, education,
culture, music, fairs, festivals, talks, family outings. Up to 6.

Use only facts from your search results; give the page URL where you found each item. Do not invent
deadlines, salaries or dates: write "see advert" if unknown.

{JSON_ONLY} Schema:
{{"jobs": [{{"type": "Faculty" | "Postdoc" | "Industry", "region": "India" | "Abroad", "post": "...",
            "institution": "...", "location": "...", "pay": "...", "deadline": "...", "url": "..."}}],
  "events": [{{"name": "...", "when": "...", "where": "...", "why": "one short line", "url": "..."}}]}}"""
    text, urls = claude(prompt, SEARCH_MODEL, 5000, search=True)
    d = parse_json(text)
    for k in ("jobs", "events"):         # drop any link that did not come from the search results
        for it in d.get(k, []):
            if it.get("url") and it["url"] not in urls:
                it["url"] = ""
    return d


GOV_SITES = """West Bengal: psc.wb.gov.in (WBPSC), wbcsc.org.in/wbcsc/NoticeBoard.aspx (WB College Service Commission),
  westbengalssc.com/otr/recruitment (WBSSC), wbhealth.gov.in, wbsedcl.in, wb.gov.in, university and state-lab notices in WB.
Central: upsc.gov.in/advertisements, curec.samarth.ac.in (central university faculty), ncs.gov.in, india.gov.in/category/jobs,
  ssc.gov.in, DRDO / ISRO / BARC / DAE / CSIR labs, IITs/NITs/IISERs non-teaching and teaching, PSUs (BEL, BHEL, NTPC, ONGC, SAIL),
  employmentnews.gov.in.
Other states (nearby first): Jharkhand (jpsc.gov.in, jssc.nic.in), Odisha (opsc.gov.in, osssc.gov.in), Bihar (bpsc.bih.nic.in),
  Assam (apsc.nic.in), Tripura, Uttar Pradesh (uppsc.up.nic.in), Maharashtra (mpsc.gov.in), Karnataka (kpsc.kar.nic.in) and others.
Aggregators to discover adverts (always give the OFFICIAL notice link if the search shows it): freejobalert.com, linkingsky.com,
  sarkariresult.com, employment news."""


GOV_CANDIDATE = """the candidate is an OBC-NCL (Other Backward Class, non-creamy layer) Indian citizen, AGED UP TO 43,
with B.Sc., M.Sc. and Ph.D. in Physics and 10+ years of research experience (experimental nanomagnetism, spintronics,
magnetic thin films, lab instruments, micromagnetic simulation; also AI and quantum computing)"""

GOV_RULES = """Rules:
- Age: include a post ONLY if a 43-year-old OBC-NCL candidate can apply: the general upper age limit is 40 or more
  (OBC gets +3 years, so 40 becomes 43), or there is no upper limit, or the advert gives a Ph.D. / experience
  relaxation that reaches 43. Exclude posts whose OBC limit stays below 43 (e.g. general 35 -> OBC 38).
  Write the age as e.g. "40 (OBC 43)".
- Pay: NO minimum salary. Include every Group A, Group B and Group C post (and PSU officer, supervisor or
  technician grades) of any pay; leave out only Group D / Multi-Tasking Staff (MTS), peon, attendant, helper and
  similar posts (7th CPC Level 1). Give the advertised level/scale and the INR per-month figure if known.
- Posts a physics M.Sc./Ph.D. qualifies for, for example: Laboratory Assistant, Technician, Junior Assistant / clerk,
  Technical Assistant, Senior Technical Assistant,
  Junior / Senior Technical Superintendent, Technical Officer, Senior / Principal Technical Officer,
  Scientific Assistant, Scientific Officer, Scientist B/C/D, Research Officer, Instrumentation / Laboratory Officer,
  Assistant / Associate Professor, Lecturer, Education Officer, Examiner of Patents, Assistant Registrar and
  other administrative posts open to any graduate or postgraduate, PSU Executive / Officer / Engineer / Manager
  posts open to M.Sc. Physics (R&D, quality, instrumentation, nuclear, electronics).
- Only adverts that are OPEN today (last date not passed). Newest first. Use only facts from your search
  results; give the OFFICIAL advert or apply page URL when the search shows it, else the page where you found it.
  Do not invent deadlines, salaries or age limits: write "see advert" if unknown."""

GOV_SCHEMA = """{"gov_jobs": [{"scope": "West Bengal" | "Central" | "Other state", "state": "...", "post": "...",
   "organisation": "...", "qualification": "short", "age": "...", "pay": "...", "deadline": "...", "url": "..."}]}"""

GOV_SEARCHES = [
    ("institutes", """Search the career / recruitment pages and recent adverts of: all IITs including IIT (ISM) Dhanbad,
NITs, IISERs, IISc, IIITs, central universities (curec.samarth.ac.in), CSIR labs, DAE (BARC, VECC Kolkata, SINP, IOP,
RRCAT, IPR, UGC-DAE CSR), DRDO, ISRO centres, IMD, IUAC, S. N. Bose Centre, IACS, Bose Institute and other
government research institutes, especially NON-TEACHING TECHNICAL and SCIENTIFIC posts (Technical Assistant,
Technical Superintendent, Technical Officer, Scientific Officer, Scientist). Also employmentnews.gov.in.
Aggregators to discover them: freejobalert.com, linkingsky.com, mysarkarinaukri.com, karmasandhan.com, biotecnika.org."""),
    ("psc-psu", """Search government commissions and PSUs: West Bengal first (psc.wb.gov.in WBPSC, wbcsc.org.in
WB College Service Commission, westbengalssc.com, wbhealth.gov.in, WB state labs and universities), then UPSC
(upsc.gov.in/advertisements), SSC, state PSCs nearby (Jharkhand jpsc.gov.in, Odisha opsc.gov.in, Bihar, Assam) and others,
and PSUs (BEL, BHEL, NTPC, ONGC, SAIL, NPCIL, BHAVINI, ECIL, HAL, IOCL, GAIL, NLC, Coal India, SECI, ...) recruiting
experienced M.Sc. Physics / Ph.D. candidates. Aggregators: freejobalert.com, linkingsky.com, sarkariresult.com,
psuconnect.in, employment news."""),
]


def gov_jobs():
    """Two separate web searches (institutes; commissions and PSUs), merged."""
    out, seen = [], set()
    for name, where in GOV_SEARCHES:
        prompt = f"""Today is {TODAY}. Use web search to find currently OPEN government and PSU job adverts in India for
which {GOV_CANDIDATE} can apply.

{GOV_RULES}
- Up to 25 posts.

Where to look:
{where}

{JSON_ONLY} Schema:
{GOV_SCHEMA}"""
        try:
            text, urls = claude(prompt, SEARCH_MODEL, 6000, search=True, max_uses=10)
            d = parse_json(text)
        except Exception as ex:
            log(f"[warn] government jobs ({name}): {ex}")
            continue
        for it in d.get("gov_jobs", []) or []:
            if not isinstance(it, dict):
                continue
            if it.get("url") and it["url"] not in urls:
                it["url"] = ""
            it.setdefault("institution", it.get("organisation", ""))     # so merge_jobs can key posts without a link
            k = (it.get("url") or "").rstrip("/").lower() or (it.get("post", "") + "|" + it.get("organisation", "")).lower()
            if k and k not in seen:
                seen.add(k); out.append(it)
        log(f"[info] government jobs ({name}): {len(d.get('gov_jobs') or [])} found")
    return out


def manual_jobs():
    """Adverts added by hand in data/manual_jobs.json ({"gov_jobs": [...], "jobs": [...]}): shown until their last date."""
    try:
        with open("data/manual_jobs.json", encoding="utf-8") as f:
            d = json.load(f)
        return d.get("gov_jobs") or [], d.get("jobs") or []
    except FileNotFoundError:
        return [], []
    except Exception as ex:
        log(f"[warn] data/manual_jobs.json: {ex}")
        return [], []


def mail_new_jobs(new_gov, new_jobs):
    """E-mails the posts first found today, through your Apps Script (sent from your own Gmail)."""
    if not (MAIL_ON and GAS_URL and GAS_TOKEN and (new_gov or new_jobs)):
        return
    esc = lambda t: str(t or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    def row(j, extra):
        t = esc(j.get("post") or "Post")
        t = f'<a href="{esc(j["url"])}">{t}</a>' if j.get("url") else t
        return (f'<li style="margin:0 0 10px"><b>{t}</b><br>{esc(j.get("organisation") or j.get("institution"))}'
                f'{" · " + esc(extra) if extra else ""}<br><span style="color:#555">Pay: {esc(j.get("pay"))} · '
                f'Age: {esc(j.get("age", "-"))} · Last date: {esc(j.get("deadline"))}</span></li>')
    html = f'<div style="font-family:Arial,sans-serif;font-size:14px"><p>New posts found on {TODAY}.</p>'
    if new_gov:
        html += "<h3>Government jobs (age 40+, ₹50K+)</h3><ul>" + "".join(row(j, j.get("state") or j.get("scope")) for j in new_gov) + "</ul>"
    if new_jobs:
        html += "<h3>Faculty, postdoc and industry</h3><ul>" + "".join(row(j, j.get("location")) for j in new_jobs) + "</ul>"
    html += f'<p><a href="{PAGE_URL}#sec-gov">Open the Morning Brief</a> for the full list.</p></div>'
    subj = f"Morning Brief: {len(new_gov)} government + {len(new_jobs)} other new job(s), {NOW.strftime('%d %b')}"
    try:
        r = requests.post(GAS_URL, data=json.dumps({"token": GAS_TOKEN, "action": "mail", "subject": subj, "html": html}),
                          headers={"Content-Type": "text/plain"}, timeout=60)
        log(f"[info] new-jobs e-mail: {r.text[:200]}")
    except Exception as ex:
        log(f"[warn] new-jobs e-mail failed: {ex}")


JOB_KEEP_DAYS = 30     # a job stays on the page this long after it was first found (unless its deadline passes)


def _deadline_passed(text):
    """True only when the deadline text holds a clear date that is before today."""
    t = str(text or "")
    for fmt_re, fmt in ((r"\d{1,2} [A-Za-z]{3,9},? \d{4}", None), (r"\d{4}-\d{2}-\d{2}", "%Y-%m-%d"),
                        (r"\d{1,2}[./-]\d{1,2}[./-]\d{4}", None)):
        m = re.search(fmt_re, t)
        if not m:
            continue
        s = m.group(0).replace(",", "")
        for f in ([fmt] if fmt else ["%d %B %Y", "%d %b %Y", "%d.%m.%Y", "%d/%m/%Y", "%d-%m-%Y"]):
            try:
                return datetime.strptime(s, f).date() < NOW.date()
            except ValueError:
                pass
    return False


JOB_MAX = 40
APPLIED = set()       # links / posts you marked "I applied" (Job_Appl tab): taken off the page
HIDDEN = set()        # posts you marked "Not suitable" on the page: taken off and never shown again


def merge_jobs(new, old):
    """Rolling job list: today's finds first, then earlier finds that are still open (max JOB_MAX)."""
    today = NOW.strftime("%Y-%m-%d")
    key = lambda j: (j.get("url") or "").rstrip("/").lower() or (j.get("post", "") + "|" + j.get("institution", "")).lower()
    seen, out = set(), []
    first = {key(j): j.get("seen") for j in (old or []) if j.get("seen")}
    for j in (new or []):
        j["seen"] = first.get(key(j)) or today
    for j in list(new or []) + list(old or []):
        k = key(j)
        u, p = (j.get("url") or "").strip().rstrip("/").lower(), (j.get("post") or "").strip().lower()
        if not k or k in seen or _deadline_passed(j.get("deadline")):
            continue
        if (u and (u in APPLIED or u in HIDDEN)) or (not u and p and (p in APPLIED or p in HIDDEN)):
            continue                                                   # applied or "not suitable": off the page for good
        try:
            if (NOW.date() - datetime.strptime(j.get("seen", today)[:10], "%Y-%m-%d").date()).days > JOB_KEEP_DAYS:
                continue
        except ValueError:
            pass
        seen.add(k)
        out.append(j)
    return out[:JOB_MAX]


def private_digest(p):
    tasks, emails = p.get("tasks") or {}, p.get("emails") or []
    mail_block = "\n".join(f"[{i}] {m.get('date','')} | {m.get('from','')} | {m.get('subject','')} :: {m.get('snippet','')}"
                           for i, m in enumerate(emails)) or "(none)"
    if not emails:                                          # nothing to sort: skip the Claude call
        return {"tasks": [], "emails": [], "sheet": tasks.get("sheet", "")}
    prompt = f"""Today is {TODAY}. You are a personal assistant preparing a morning reminder.

EMAILS from the last 24 hours marked important or starred:
{mail_block}
Pick those that need the user's attention or a reply (at most 8), most important first. Ignore newsletters
and automated notices unless they contain a deadline.

{JSON_ONLY} Schema:
{{"emails": [{{"i": <email number>, "why": "one line", "action": "reply" | "read" | "note deadline" | "none"}}]}}"""
    text, _ = claude(prompt, MODEL, 3500)
    d = parse_json(text)
    mails = []
    for e in d.get("emails", []):
        i = e.get("i")
        if isinstance(i, int) and 0 <= i < len(emails):
            m = emails[i]
            mails.append({"from": m.get("from", ""), "subject": m.get("subject", ""), "date": m.get("date", ""),
                          "link": m.get("link", ""), "why": e.get("why", ""), "action": e.get("action", "")})
    return {"tasks": [], "emails": mails, "sheet": tasks.get("sheet", "")}


def decrypt(blob, passphrase):
    """Opens the previous run's private section (used to reuse the weekend watchlist)."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    d = lambda x: base64.b64decode(x)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=d(blob["salt"]),
                     iterations=blob.get("iter", 250000)).derive(passphrase.encode())
    return json.loads(AESGCM(key).decrypt(d(blob["iv"]), d(blob["ct"]), None))


def encrypt(obj, passphrase):
    """AES-256-GCM, key from PBKDF2-SHA256 (250k rounds). The page decrypts it with WebCrypto."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=250000).derive(passphrase.encode())
    ct = AESGCM(key).encrypt(iv, json.dumps(obj, ensure_ascii=False).encode(), None)
    b = lambda x: base64.b64encode(x).decode()
    return {"v": 1, "iter": 250000, "salt": b(salt), "iv": b(iv), "ct": b(ct)}


# ---------------------------------------------------------------- prices (Yahoo Finance chart API)
def yahoo(sym, hist=False):
    """Last close and change for a Yahoo symbol, e.g. ^NSEI, ^BSESN, SBIN.NS (hist=True adds 3 months of closes)."""
    try:
        r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{requests.utils.quote(sym)}",
                         params={"range": "3mo" if hist else "5d", "interval": "1d"}, timeout=20, headers=UA)
        r.raise_for_status()
        res = r.json()["chart"]["result"][0]
        qd = res["indicators"]["quote"][0]
        closes = [c for c in qd["close"] if c]
        ts = [t for t, c in zip(res["timestamp"], qd["close"]) if c]
        ohl = [(o, h, l) for o, h, l, c in zip(qd.get("open") or [], qd.get("high") or [], qd.get("low") or [], qd["close"]) if c]
        if not closes:
            return None
        last = closes[-1]
        prev = closes[-2] if len(closes) > 1 else res["meta"].get("chartPreviousClose")
        out = {"close": round(last, 2), "date": datetime.fromtimestamp(ts[-1], IST).strftime("%a %d %b")}
        if prev:
            out["chg"] = round(last - prev, 2)
            out["pct"] = round((last - prev) / prev * 100, 2)
        if hist:
            out["hist"] = [round(c, 2) for c in closes]
            out["dates"] = [datetime.fromtimestamp(t, IST).strftime("%d %b") for t in ts]
            if len(ohl) == len(closes):                                   # open / high / low for candlesticks
                out["o"] = [round(o or c, 2) for (o, h, l), c in zip(ohl, closes)]
                out["h"] = [round(max(h or c, o or c, c), 2) for (o, h, l), c in zip(ohl, closes)]
                out["l"] = [round(min(l or c, o or c, c), 2) for (o, h, l), c in zip(ohl, closes)]
        return out
    except Exception as ex:
        log(f"[warn] price {sym}: {ex}")
        return None


def fetch_commod():
    """3-month charts: Nippon India Gold BeES, Silver BeES (NSE ETFs) and Brent crude (US$/bbl)."""
    return {"gold": yahoo("GOLDBEES.NS", True), "silver": yahoo("SILVERBEES.NS", True), "crude": yahoo("BZ=F", True)}


CAL_DAYS = (4,)        # event calendar searched on Friday only (or when no upcoming event is left)


def econ_calendar():
    prompt = f"""Today is {TODAY}. Use web search to build a market event calendar for an Indian equity / options
trader for the next 16 days (today included), like the Sensibull calendar.

1) "economic": scheduled macro events with Medium or High market impact for India and the USA (plus big ones
   for China, Euro area, UK, Japan): RBI / Fed / ECB rate decisions, CPI / WPI inflation, GDP, PMI, IIP,
   non-farm payrolls, jobless claims, FOMC minutes, trade data, etc. Times in IST.
2) "results": quarterly results dates of Nifty 50 / large Indian companies in that window (skip if none).
3) "holidays": NSE / BSE trading holidays in the next 60 days, and US market holidays.

Use only dates your search results show; do not guess. Up to 30 economic events.

{JSON_ONLY} Schema:
{{"economic": [{{"date": "YYYY-MM-DD", "time": "7:00 PM", "country": "USA" | "India" | "China" | "Euro area" | "UK" | "Japan",
   "event": "...", "impact": "High" | "Medium"}}],
  "results": [{{"date": "YYYY-MM-DD", "company": "...", "period": "Q3 FY27"}}],
  "holidays": [{{"date": "YYYY-MM-DD", "name": "...", "market": "NSE/BSE" | "US"}}]}}"""
    text, _ = claude(prompt, SEARCH_MODEL, 6000, search=True, max_uses=5)
    d = parse_json(text)
    return {k: [x for x in (d.get(k) or []) if isinstance(x, dict) and re.match(r"\d{4}-\d{2}-\d{2}$", str(x.get("date", "")))]
            for k in ("economic", "results", "holidays")}


def merge_calendar(new, old):
    """Keep upcoming items from the last search until a new search brings fresh ones; drop past dates."""
    today = NOW.strftime("%Y-%m-%d")
    out = {}
    for k, f in (("economic", "event"), ("results", "company"), ("holidays", "name")):
        seen, L = set(), []
        for x in (new or {}).get(k, []) + (old or {}).get(k, []):
            key = (x.get("date"), str(x.get(f, "")).lower()[:40])
            if x.get("date", "") >= today and key not in seen:
                seen.add(key); L.append(x)
        out[k] = sorted(L, key=lambda x: (x["date"], x.get("time", "")))
    return out


def fetch_indices():
    return {"sensex": yahoo("^BSESN", True), "nifty": yahoo("^NSEI", True), "banknifty": yahoo("^NSEBANK")}


# ---------------------------------------------------------------- stock watchlist (FFA_TIE tab)
def clean_stock(name):
    s = re.sub(r"\bISIN\b|\|", " ", str(name), flags=re.I)
    s = re.sub(r"\bIN[EF][0-9A-Z]{9}\b", " ", s)      # drop ISIN codes
    return re.sub(r"\s+", " ", s).strip()


def stock_news(name):
    url = ("https://news.google.com/rss/search?q=" + requests.utils.quote(f"{name} share when:3d") +
           "&hl=en-IN&gl=IN&ceid=IN:en")
    try:
        return [clean(e.get("title", ""), 160) for e in get_feed(url).entries[:4]]
    except Exception as ex:
        log(f"[warn] news {name}: {ex}")
        return []


WATCH_BATCH = 25      # stocks per Claude call (about 4,000 words of reply)


def watchlist_update(watch):
    rows = (watch or {}).get("rows") or []
    if not rows:
        return []
    items = []
    for r in rows:
        name = clean_stock(r.get("stock", ""))
        if name:
            items.append({"row": r.get("row"), "stock": name, "why": r.get("why", ""), "heads": stock_news(name),
                          "fund": r.get("fund", ""), "checked": r.get("checked", "")})
    replies = []
    for start in range(0, len(items), WATCH_BATCH):      # batches, so no reply is cut off by the length limit
        part = items[start:start + WATCH_BATCH]
        block = "\n".join(f"[{start + i}] {it['stock']} | thesis: {it['why'] or '-'} | headlines: " +
                          (" || ".join(it["heads"]) or "none") for i, it in enumerate(part))
        prompt = f"""Today is {TODAY}. These are stocks on an Indian investor's watchlist, each with the last
3 days of news headlines. For each stock:
- nse: its NSE trading symbol (e.g. SBIN, BHARTIARTL, BAJFINANCE, TORNTPHARM); "" if you are not sure
- news: one short paraphrased line (max 22 words) on what the news says; "No notable news." if none
- tone: "good", "bad", "mixed" or "none"
- lean: "Buy on dips", "Hold", "Watch", "Reduce" or "Avoid", judged ONLY from this news and the thesis
- why: max 12 words
Be conservative: with no clear news, use "Hold" for long-term theses and "Watch" otherwise.
Keep the number in square brackets as "i".

{block}

{JSON_ONLY} Schema: {{"stocks": [{{"i": {start}, "nse": "", "news": "", "tone": "", "lean": "", "why": ""}}]}}"""
        try:
            text, _ = claude(prompt, MODEL, 8000)
            replies += parse_json(text).get("stocks", [])
        except Exception as ex:
            log(f"[warn] watchlist batch {start // WATCH_BATCH + 1}: {ex}")
    out = []
    for s in replies:
        i = s.get("i")
        if not (isinstance(i, int) and 0 <= i < len(items)):
            continue
        it = items[i]
        sym = re.sub(r"[^A-Z0-9&\-]", "", str(s.get("nse", "")).upper())
        q = yahoo(sym + ".NS") if sym else None
        out.append({"row": it["row"], "stock": it["stock"], "why_sheet": it["why"], "nse": sym if q else "",
                    "quote": q, "news": s.get("news", ""), "tone": s.get("tone", "none"),
                    "lean": s.get("lean", ""), "lean_why": s.get("why", ""),
                    "fund": it["fund"], "checked": it["checked"], "fund_new": False})
    return out


# ---------------------------------------------------------------- fundamentals (Screener.in, every 15 days)
FUND_DAYS = 15        # re-check each stock after this many days
NEW_MAX = 40          # new stocks analysed per run (first run fills the whole sheet)
STALE_MAX = 8         # stale stocks refreshed per run, so the work is spread over the fortnight


def screener_text(sym):
    """Key sections of the stock's Screener.in page as plain text (consolidated first, then standalone)."""
    from bs4 import BeautifulSoup
    for path in (f"{sym}/consolidated/", f"{sym}/"):
        try:
            r = requests.get("https://www.screener.in/company/" + path, timeout=25, headers=UA)
            if r.status_code != 200:
                continue
            soup = BeautifulSoup(r.text, "html.parser")
            parts = []
            for sel, label in (("#top-ratios", "RATIOS"), (".ranges-table", "GROWTH"), ("#quarters table", "QUARTERS"),
                               ("#balance-sheet table", "BALANCE SHEET"), ("#shareholding table", "SHAREHOLDING")):
                for el in soup.select(sel)[:4]:
                    parts.append(label + ": " + re.sub(r"\s+", " ", el.get_text(" ", strip=True)))
            txt = "\n".join(parts)
            if "Net Profit" in txt and ("ROE" in txt or "ROCE" in txt):
                return txt[:9000], "https://www.screener.in/company/" + path
        except Exception as ex:
            log(f"[warn] screener {sym}: {ex}")
    return None, None


def fund_due(s):
    if not s.get("fund", "").strip():
        return "new"
    try:
        d = datetime.strptime(s.get("checked", "").strip()[:10], "%Y-%m-%d").replace(tzinfo=IST)
        return "stale" if (NOW - d).days >= FUND_DAYS else ""
    except ValueError:
        s["fund_stamp"] = True          # your own analysis without a date: just record today's date
        return ""


def fundamentals_update(stocks):
    new = [s for s in stocks if fund_due(s) == "new"][:NEW_MAX]
    stale = [s for s in stocks if fund_due(s) == "stale"][:STALE_MAX]
    todo = new + stale
    if not todo:
        return
    log(f"[info] fundamentals: {len(new)} new, {len(stale)} due for the 15-day refresh")
    day = NOW.strftime("%d %b %Y")
    ready = []
    for s in todo:
        txt, url = screener_text(s["nse"]) if s.get("nse") else (None, None)
        if txt:
            ready.append((s, txt))
        else:
            s["fund"] = f"⚪ Not checked ({day}): no Screener.in data found. Check the stock name or NSE symbol."
            s["fund_new"] = True
    for k in range(0, len(ready), 6):
        batch = ready[k:k + 6]
        block = "\n\n".join(f"=== [{i}] {s['stock']} (NSE: {s['nse']}) ===\n{txt}" for i, (s, txt) in enumerate(batch))
        prompt = f"""Below are Screener.in figures for Indian listed companies (consolidated where available; amounts in Rs crore).
For each company judge the business fundamentals:
- Non-financial companies: ROCE and ROE (above 15% is good), borrowings vs reserves (debt),
  3-year compounded sales and profit growth, latest quarter sales and net profit vs the same quarter a year earlier
  (compute from the QUARTERS table: last column vs the column 4 places earlier), P/E, promoter holding trend.
- Banks / NBFCs / insurers: use ROE, price to book (price / book value), profit growth and latest quarter; ignore ROCE and debt.
verdict: "Strong", "Good, caution" or "Weak".
summary: max 30 words, numbers first, e.g. "ROCE 30% / ROE 24%, low debt, 3y sales 9% / profit 6%, Q sales +12% / profit +21%, P/E 20. Cheap, steady."
Use only the figures given. If a figure is missing, leave it out.

{block}

{JSON_ONLY} Schema: {{"stocks": [{{"i": 0, "verdict": "", "summary": ""}}]}}"""
        try:
            text, _ = claude(prompt, MODEL, 2500)
            for r in parse_json(text).get("stocks", []):
                i = r.get("i")
                if isinstance(i, int) and 0 <= i < len(batch):
                    v = str(r.get("verdict", ""))
                    mark = "✅" if v.lower().startswith("strong") else "🔴" if v.lower().startswith("weak") else "🟡"
                    batch[i][0]["fund"] = f"{mark} {v} ({day}): {r.get('summary', '')}"
                    batch[i][0]["fund_new"] = True
        except Exception as ex:
            log(f"[error] fundamentals batch: {ex}")


PI_DAYS = 30           # the PI / grants list is searched again after this many days
PI_SEARCHES = 10       # web searches allowed for that monthly scan
WEEKEND = NOW.weekday() >= 5               # Saturday / Sunday: markets shut, reuse Friday's market analysis
JOB_DAYS = (0, 2, 4)                       # job & event search on Mon, Wed, Fri only (other days reuse the last list)


def pi_due(p):
    if os.environ.get("BRIEF_FORCE_PI") == "1":
        return True
    last = ((p or {}).get("pis") or {}).get("scanned", "")
    try:
        return (NOW.date() - datetime.strptime(last[:10], "%Y-%m-%d").date()).days >= PI_DAYS
    except Exception:
        return True


def remaining(ends):
    """'2029-06' or '2029' -> '2 yr 7 mo left' (or 'ended')."""
    m = re.match(r"(\d{4})(?:-(\d{1,2}))?", str(ends or ""))
    if not m:
        return ""
    y, mo = int(m.group(1)), int(m.group(2) or 12)
    left = (y - NOW.year) * 12 + (mo - NOW.month)
    if left < 0:
        return "ended"
    if left == 0:
        return "ends this month"
    parts = ([f"{left // 12} yr"] if left >= 12 else []) + ([f"{left % 12} mo"] if left % 12 else [])
    return " ".join(parts) + " left"


def pi_scan():
    prompt = f"""Today is {TODAY}. Use web search to build a list of principal investigators (PIs) anywhere in the world
who currently hold LARGE research grants, for a physicist (Ph.D., experimental nanomagnetism, magnonics, spintronics;
also building AI/ML and quantum-computing skills) who wants to approach them for positions.

Areas (aim for about 6 PIs in each, 18 in total):
  1. "Magnetism & Spintronics": EXPERIMENTAL groups only (magnetism, spintronics, magnonics, 2-D magnets, MRAM devices).
     Skip purely theoretical or computational PIs.
  2. "AI / ML": theory or experiment, preferably AI for science / physics / materials.
  3. "Quantum computation": theory or experiment (hardware, algorithms, error correction, quantum materials for qubits).
"Large" means a single active grant of roughly USD 2 million or more, or a centre / programme the PI leads, e.g. ERC
Advanced, Synergy or Consolidator, Leibniz Prize, DFG CRC/SFB speaker, UKRI programme grant or Future Leaders,
NSF/DOE/DARPA/AFOSR MURI or centre awards, ARC Laureate, JST CREST/ERATO, Singapore NRF Investigatorship/CRP,
Moore / Simons / Wellcome Leap awards, India ANRF / DST / National Quantum Mission hubs.
The grant must still be running (end date after today).

For each PI give only facts found in your search results:
- email: ONLY if it is written on an official university / institute page you found; otherwise "".
- website: the group or official profile page URL.
- grant: name of grant / funder; amount: as stated, with currency; inr: rough INR equivalent (e.g. "₹21 Cr").
- ends: end year-month like "2029-06" (or just "2029"); "" if unknown.
- hiring: "Yes" if the group or grant page currently advertises a PERMANENT or long-term staff post
  (staff scientist, research engineer, lab manager, permanent researcher), "Postdoc/PhD only" if only temporary posts
  are advertised, otherwise "Not stated". hiring_note: one short line or the jobs page URL.
- source: the URL where the grant facts were found.
Do not invent names, emails, amounts or dates.

{JSON_ONLY} Schema:
{{"pis": [{{"area": "Magnetism & Spintronics" | "AI / ML" | "Quantum computation", "pi": "...", "email": "...",
           "website": "...", "institution": "...", "country": "...", "grant": "...", "amount": "...", "inr": "...",
           "ends": "...", "hiring": "...", "hiring_note": "...", "source": "..."}}]}}"""
    text, urls = claude(prompt, SEARCH_MODEL, 8000, search=True, max_uses=PI_SEARCHES)
    rows = parse_json(text).get("pis", [])
    for r in rows:
        for k in ("website", "source"):
            if r.get(k) and r[k] not in urls:
                r[k] = ""
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", str(r.get("email", "")), re.I):
            r["email"] = ""
        r["remaining"] = remaining(r.get("ends"))
    rows = [r for r in rows if r.get("pi") and r.get("remaining") != "ended"]
    log(f"[info] PI scan: {len(rows)} PIs")
    return rows


GOV_SEARCHES = 5       # web searches for the monthly government-funding scan


def gov_scan():
    prompt = f"""Today is {TODAY}. Use web search to list CURRENT government funding initiatives (national missions,
programmes, flagship centres) worldwide for these fields: (a) magnetism / spintronics / quantum materials,
(b) artificial intelligence / machine learning, (c) quantum computing and quantum technologies.
Cover India first (e.g. National Quantum Mission and its hubs, IndiaAI Mission, ANRF / DST programmes), then
Singapore, USA, EU / Europe, UK, Germany, Japan, South Korea, China, Australia, Canada and others with large budgets.
About 12 rows. Only initiatives that are still running (end after today) or newly announced.

For each give only facts from your search results:
- country; programme; field: "Magnetism & Spintronics" | "AI / ML" | "Quantum" | "Several";
- amount: total budget as stated with currency; inr: rough INR equivalent (e.g. "₹6,003 Cr");
- period: e.g. "2023–2031"; ends: end year like "2031" ("" if unknown);
- institutions: the main host institutions / hubs / centres funded (short, comma-separated);
- jobs: "Yes" if the programme or its hubs advertise positions now (give the page in jobs_link), else "Not stated";
- link: official page URL. Do not invent numbers.

{JSON_ONLY} Schema:
{{"gov": [{{"country": "...", "programme": "...", "field": "...", "amount": "...", "inr": "...", "period": "...",
           "ends": "...", "institutions": "...", "jobs": "...", "jobs_link": "...", "link": "..."}}]}}"""
    text, urls = claude(prompt, SEARCH_MODEL, 5000, search=True, max_uses=GOV_SEARCHES)
    rows = parse_json(text).get("gov", [])
    for r in rows:
        for k in ("link", "jobs_link"):
            if r.get(k) and r[k] not in urls:
                r[k] = ""
        r["remaining"] = remaining(r.get("ends"))
    rows = [r for r in rows if r.get("programme") and r.get("remaining") != "ended"]
    log(f"[info] government funding scan: {len(rows)} programmes")
    return rows


def pi_update(p):
    """Returns the PI list: a fresh monthly scan when due, otherwise what is stored in the PI_Grants tab."""
    stored = (p or {}).get("pis") or {}
    keep = {"scanned": stored.get("scanned", ""), "rows": stored.get("rows", []), "gov": stored.get("gov", [])}
    if not pi_due(p):
        log(f"[info] PI list: last scanned {stored.get('scanned')}, next scan after {PI_DAYS} days")
        return keep
    rows = step("PI scan", pi_scan, default=[]) or []
    gov = step("government funding", gov_scan, default=[]) or []
    if not rows and not gov:
        return keep
    rows, gov = rows or keep["rows"], gov or keep["gov"]
    try:
        r = requests.post(GAS_URL, data=json.dumps({"token": GAS_TOKEN, "action": "pis", "rows": rows, "gov": gov,
                                                     "date": NOW.strftime("%Y-%m-%d")}), timeout=60,
                          headers={"Content-Type": "text/plain"})
        log(f"[info] PI_Grants write: {r.text[:120]}")
    except Exception as ex:
        log(f"[warn] PI_Grants write failed: {ex}")
    return {"scanned": NOW.strftime("%Y-%m-%d"), "rows": rows, "gov": gov}


def write_watch_back(stocks):
    """Puts today's news / lean into FFA_TIE columns C and D (only cells you left empty or that hold old 🤖 notes)."""
    if not (GAS_URL and GAS_TOKEN and stocks):
        return
    items = [{"row": s["row"], "news": s["news"], "lean": (s["lean"] + (" — " + s["lean_why"] if s["lean_why"] else "")),
              "fund": s["fund"] if s.get("fund_new") else "", "stamp": bool(s.get("fund_stamp"))}
             for s in stocks]
    try:
        r = requests.post(GAS_URL, data=json.dumps({"token": GAS_TOKEN, "action": "watch", "items": items,
                                                     "date": NOW.strftime("%d %b")}), timeout=60,
                          headers={"Content-Type": "text/plain"})
        log(f"[info] sheet write-back: {r.text[:120]}")
    except Exception as ex:
        log(f"[warn] sheet write-back failed: {ex}")


# ---------------------------------------------------------------- NSE derivatives: option chain, participant OI, FII/DII cash
NSE_HDR = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
           "Accept": "application/json, text/plain, */*", "Accept-Language": "en-IN,en;q=0.9",
           "Referer": "https://www.nseindia.com/option-chain"}
_NSE = None


def nse_get(path):
    """Text of an NSE address. Tries NSE directly, then through the Apps Script relay (NSE often blocks cloud servers)."""
    global _NSE
    archive = path.startswith("/content/")
    try:
        if archive:
            for host in ("https://nsearchives.nseindia.com", "https://archives.nseindia.com"):
                r = requests.get(host + path, headers=NSE_HDR, timeout=20)
                if r.status_code == 200 and len(r.text) > 50:
                    return r.text
        else:
            if _NSE is None:
                _NSE = requests.Session(); _NSE.headers.update(NSE_HDR)
                _NSE.get("https://www.nseindia.com/option-chain", timeout=20)
            r = _NSE.get("https://www.nseindia.com" + path, timeout=25)
            if r.status_code == 200 and r.text.strip()[:1] in "[{":
                return r.text
            log(f"[warn] NSE direct {path[:60]}: HTTP {r.status_code}")
    except Exception as ex:
        log(f"[warn] NSE direct {path[:60]}: {ex}")
    if GAS_URL and GAS_TOKEN:
        try:
            d = requests.get(GAS_URL, params={"token": GAS_TOKEN, "what": "nse", "path": path}, timeout=90).json()
            if d.get("ok") and (archive or d.get("body", "").strip()[:1] in "[{"):
                return d["body"]
            log(f"[warn] NSE via Apps Script {path[:60]}: {d.get('status') or d.get('error')}")
        except Exception as ex:
            log(f"[warn] NSE via Apps Script {path[:60]}: {ex}")
    return None


def option_chain(sym):
    rows, exp, under, stamp = [], "", None, ""
    ci = nse_get(f"/api/option-chain-contract-info?symbol={sym}")
    if ci:
        try:
            exps = json.loads(ci).get("expiryDates") or []
            if exps:
                exp = exps[0]
                oc = nse_get(f"/api/option-chain-v3?type=Indices&symbol={sym}&expiry={requests.utils.quote(exp)}")
                if oc:
                    rec = json.loads(oc).get("records", {})
                    rows, under, stamp = rec.get("data", []), rec.get("underlyingValue"), rec.get("timestamp", "")
        except Exception as ex:
            log(f"[warn] option chain v3 {sym}: {ex}")
    if not rows:                                            # older NSE address
        oc = nse_get(f"/api/option-chain-indices?symbol={sym}")
        if oc:
            d = json.loads(oc); rec = d.get("records", {})
            exp = (rec.get("expiryDates") or [""])[0]
            rows = (d.get("filtered") or {}).get("data") or [x for x in rec.get("data", []) if x.get("expiryDate") == exp]
            under, stamp = rec.get("underlyingValue"), rec.get("timestamp", "")
    if not rows:
        return None
    chain = {}
    for x in rows:
        k = x.get("strikePrice")
        if k is None:
            continue
        ce, pe = x.get("CE") or {}, x.get("PE") or {}
        under = under or ce.get("underlyingValue") or pe.get("underlyingValue")
        c = chain.setdefault(float(k), {"k": float(k), "coi": 0, "cchg": 0, "poi": 0, "pchg": 0})
        c["coi"] += ce.get("openInterest") or 0; c["cchg"] += ce.get("changeinOpenInterest") or 0
        c["poi"] += pe.get("openInterest") or 0; c["pchg"] += pe.get("changeinOpenInterest") or 0
    ks = sorted(chain)
    if not ks or not under:
        return None
    tc, tp = sum(chain[k]["coi"] for k in ks), sum(chain[k]["poi"] for k in ks)
    pain = min(ks, key=lambda K: sum(chain[s]["coi"] * max(0, K - s) + chain[s]["poi"] * max(0, s - K) for s in ks))
    atm = min(ks, key=lambda k: abs(k - under)); i = ks.index(atm)
    win = [chain[k] for k in ks[max(0, i - 12): i + 13]]
    return {"symbol": sym, "expiry": exp, "spot": round(float(under), 2), "time": stamp, "atm": atm,
            "pcr": round(tp / tc, 2) if tc else None, "max_pain": pain,
            "res": max(ks, key=lambda k: chain[k]["coi"]), "sup": max(ks, key=lambda k: chain[k]["poi"]),
            "chg_call": sum(chain[k]["cchg"] for k in ks), "chg_put": sum(chain[k]["pchg"] for k in ks), "strikes": win}


def oi_label(bull, bear):
    r = bull / (bull + bear) if bull + bear else 0.5
    for cut, lab in ((0.65, "Strong Bullish"), (0.58, "Medium Bullish"), (0.53, "Mild Bullish"), (0.47, "Indecisive"),
                     (0.42, "Mild Bearish"), (0.35, "Medium Bearish")):
        if r >= cut if cut >= 0.53 else r > cut:
            return lab, round(r, 3)
    return "Strong Bearish", round(r, 3)


def participant_oi():
    import csv, io
    found = []
    for i in range(0, 12):
        d = NOW - timedelta(days=i)
        if d.weekday() >= 5:
            continue
        txt = nse_get(f"/content/nsccl/fao_participant_oi_{d:%d%m%Y}.csv")
        if not txt or "Client Type" not in txt:
            continue
        lines = txt.splitlines(); h = next(j for j, l in enumerate(lines) if "Client Type" in l)
        tab = {}
        for row in csv.DictReader(io.StringIO("\n".join(lines[h:]))):
            row = {(k or "").strip(): (v or "").strip() for k, v in row.items()}
            who = row.get("Client Type", "").upper()
            if who:
                tab[who] = {k: float(v.replace(",", "") or 0) for k, v in row.items() if k != "Client Type" and re.match(r"^-?[\d,.]+$", v or "")}
        found.append((d, tab))
        if len(found) == 2:
            break
    if not found:
        return None
    (d1, t1), prev = found[0], (found[1] if len(found) > 1 else (None, {}))
    def seg(t, who):
        r = t.get(who) or {}
        g = lambda n: r.get(n, 0)
        return {"fut": (g("Future Index Long"), g("Future Index Short")),
                "opt": (g("Option Index Call Long") + g("Option Index Put Short"), g("Option Index Put Long") + g("Option Index Call Short"))}
    out = []
    for who, name in (("FII", "FII"), ("DII", "DII"), ("PRO", "Pro"), ("CLIENT", "Client")):
        a, b = seg(t1, who), seg(prev[1], who)
        for key, segname in (("fut", "Index Futures"), ("opt", "Index Options")):
            bull, bear = a[key]; lab, ratio = oi_label(bull, bear)
            net = bull - bear; pnet = b[key][0] - b[key][1]
            out.append({"who": name, "seg": segname, "bull": bull, "bear": bear, "net": net,
                        "chg": (net - pnet) if prev[0] else None, "label": lab, "ratio": ratio})
    return {"date": d1.strftime("%a %d %b %Y"), "prev": prev[0].strftime("%a %d %b") if prev[0] else "", "rows": out}


def fii_dii_cash():
    t = nse_get("/api/fiidiiTradeReact")
    if not t:
        return None
    out = []
    for x in json.loads(t):
        cat = "DII" if "DII" in x.get("category", "") else "FII/FPI" if "FII" in x.get("category", "") else x.get("category", "")
        num = lambda v: float(str(v).replace(",", "") or 0)
        out.append({"who": cat, "date": x.get("date", ""), "buy": num(x.get("buyValue")), "sell": num(x.get("sellValue")), "net": num(x.get("netValue"))})
    return out


def fetch_derivatives():
    d = {}
    for sym in ("NIFTY", "BANKNIFTY"):
        d[sym.lower()] = step(f"option chain {sym}", option_chain, sym)
    d["participants"] = step("participant OI", participant_oi)
    d["cash"] = step("FII/DII cash", fii_dii_cash)
    log(f"[info] derivatives: nifty={'ok' if d['nifty'] else 'none'} banknifty={'ok' if d['banknifty'] else 'none'} "
        f"participants={'ok' if d['participants'] else 'none'} cash={'ok' if d['cash'] else 'none'}")
    return d


# ---------------------------------------------------------------- main
# ---------------------------------------------------------------- WBCS GK: fortnightly current affairs (Sundays)
CA_FORTNIGHT = 14      # scan on a Sunday when at least this many days have passed since the last scan


def ca_scan(since):
    ISO_TODAY = NOW.strftime("%Y-%m-%d")
    prompt = f"""Today is {ISO_TODAY}. Use web search to collect WBCS / state PSC exam-relevant current affairs from {since} to {ISO_TODAY}
(India, West Bengal, world, economy, science and tech, defence, environment, sports, awards, appointments, important days).
Aim for 40 facts that exam setters pick: who / what / where / when / which number. West Bengal items first (about 8).
Use only facts your search results show. Paraphrase in your own words, one or two short sentences per fact.
Give a short memory hook (a few words) when one is natural, else "".

{JSON_ONLY} Schema:
{{"items": [{{"cat": "West Bengal" | "Polity & Law" | "Economy" | "World" | "Science & Tech" | "Defence" | "Environment" | "Sports" | "Awards & Honours" | "Appointments" | "Important Days",
   "date": "YYYY-MM-DD", "headline": "...", "fact": "...", "hook": "...", "src": "https://source-url"}}]}}"""
    text, _ = claude(prompt, SEARCH_MODEL, 9000, search=True, max_uses=8)
    d = parse_json(text)
    return [x for x in (d.get("items") or []) if isinstance(x, dict) and x.get("headline") and x.get("fact")]


def gk_update(prev_gk, read_ids):
    """Unread items stay until you mark them read; a new batch is added on the first Sunday 14+ days after the last one."""
    ca = dict((prev_gk or {}).get("ca") or {})
    read = set(read_ids or [])
    items = [i for i in ca.get("items", []) if i.get("id") not in read]
    batches = ca.get("batches", [])
    last = ca.get("last_scan") or ""
    iso = NOW.strftime("%Y-%m-%d")
    gap = _days_since(last) if last else None
    due = NOW.weekday() == 6 and (not last or gap is None or gap >= CA_FORTNIGHT)
    if due:
        try:
            since = last or (NOW - timedelta(days=14)).strftime("%Y-%m-%d")
            new = ca_scan(since)
            if new:
                for n, it in enumerate(new, 1):
                    it["id"] = f"{iso}-{n:02d}"; it["batch"] = iso
                items += new
                batches.append({"batch": iso, "period": f"{since} to {iso}", "generated": iso})
                last = iso
                log(f"[info] current affairs: {len(new)} new items scanned for {since} to {iso}")
            else:
                log("[warn] current affairs: scan returned nothing, will retry next run")
        except Exception as ex:
            log(f"[error] current affairs scan: {ex}")
    else:
        log("[info] current affairs: not a scan Sunday, unread items kept")
    return {"ca": {"batches": batches[-6:], "items": items, "last_scan": last}}



def gk_lock_bank():
    """One-time: encrypt the uploaded mnemonic bank with the page passphrase, then delete the plain copies."""
    plain = "tools/gk_mnemonics.plain.json"
    if not (PASSPHRASE and os.path.exists(plain)):
        return
    with open(plain, encoding="utf-8") as f:
        bank = json.load(f)
    with open("assets/gk_mnemonics.enc.json", "w") as f:
        json.dump(encrypt(bank, PASSPHRASE), f)
    os.remove(plain)
    if os.path.exists("tools/ca_seed.json"):
        os.remove("tools/ca_seed.json")
    log("[info] WBCS mnemonics encrypted; the plain copy was removed")


KEPT = []          # sections that kept the last good result this run (shown on the page)


def keep(name, new, old):
    """Return new if it has content; otherwise keep the previous run's result until new results come."""
    empty = new is None or new == [] or new == {} or new == ""
    if empty and old not in (None, [], {}, ""):
        KEPT.append(name); log(f"[info] {name}: nothing new this run, keeping the last result")
        return old
    return new


def step(name, fn, *a, default=None):
    try:
        return fn(*a)
    except Exception as ex:
        log(f"[error] {name}: {ex}")
        return default


# ---------------------------------------------------------------- 3:30 PM BTST / STBT check
def btst_check(idx, der, heads, commod):
    def q(name, v):
        return f"{name}: {v.get('close')} ({v.get('chg', 0):+} / {v.get('pct', 0):+}%), last closes {v.get('hist', [])[-6:]}" if v else f"{name}: n/a"
    lines = [q(k.upper(), v) for k, v in (idx or {}).items()] + [q(k, v) for k, v in (commod or {}).items()]
    for k in ("nifty", "banknifty"):
        o = (der or {}).get(k)
        if o:
            lines.append(f"{k.upper()} options ({o.get('expiry')}): spot {o.get('spot')}, PCR {o.get('pcr')}, max pain {o.get('max_pain')}, "
                         f"call wall {o.get('res')}, put wall {o.get('sup')}, OI change calls {o.get('chg_call')} puts {o.get('chg_put')}")
    for c in (der or {}).get("cash") or []:
        lines.append(f"{c['who']} cash {c['date']}: net {c['net']} cr")
    hb = "\n".join(f"- [{h.get('source', '')}] {h.get('title', '')}" for h in (heads or [])[:20])
    prompt = f"""It is {NOW.strftime('%A %d %B %Y, %I:%M %p')} IST, near the close of the Indian market. Do a quick MACRO and
MICRO check for an Indian trader deciding on BTST (buy today, sell tomorrow) or STBT (sell today, buy back
tomorrow) in Nifty / Bank Nifty and liquid F&O stocks. Use web search for today's afternoon market news,
global cues (US futures, Asia / Europe, crude, dollar, bond yields), sector and stock movers, results or events
due tonight / tomorrow morning.

Data from the script:
{chr(10).join(lines)}

Headlines:
{hb or '(none)'}

Give: an overall verdict for Nifty and Bank Nifty ("Good for BTST", "Good for STBT" or "No trade / stay flat"),
confidence (Low / Medium / High), 3-5 macro points, 3-5 micro points, up to 5 stock ideas (only if well
supported by news or data; each with BTST or STBT, reason, and a stop-loss idea as % from entry), and the key
risks overnight. Be conservative: when signals conflict, say "No trade". Do not invent prices or news.

{JSON_ONLY} Schema:
{{"verdict": {{"nifty": "...", "banknifty": "...", "confidence": "Low|Medium|High", "why": "one line"}},
  "macro": ["..."], "micro": ["..."],
  "stocks": [{{"stock": "...", "call": "BTST" | "STBT", "why": "...", "sl": "e.g. 1.5%"}}],
  "risks": ["..."]}}"""
    text, urls = claude(prompt, SEARCH_MODEL, 5000, search=True, max_uses=5)
    d = parse_json(text)
    d["time"] = NOW.strftime("%Y-%m-%d %H:%M")
    return d


def btst_main():
    """Afternoon run (about 3:30 PM IST, weekdays): only the BTST / STBT section is refreshed; the rest is kept."""
    try:
        with open("data/briefing.json") as f:
            out = json.load(f)
    except Exception:
        out = {}
    if NOW.weekday() >= 5:
        log("[info] btst: weekend, nothing to do"); return
    idx, der = fetch_indices(), fetch_derivatives()
    heads = fetch_headlines()
    commod = fetch_commod()
    res = step("BTST / STBT check", btst_check, idx, der, heads, commod, default=None)
    if res and res.get("verdict"):
        out["btst"] = res
    else:
        log("[info] btst: nothing new this run, keeping the last result")
    os.makedirs("data", exist_ok=True)
    with open("data/briefing.json", "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    log("[info] wrote data/briefing.json (BTST / STBT only)")


def watch_main(recheck=False):
    """Manual run: refresh ONLY the watchlist (prices, news, lean, fundamentals). Everything else is kept as it is.
    recheck=True also re-checks every stock's fundamentals now, not only the new or 15-day-old ones."""
    global FUND_DAYS, STALE_MAX
    if not PASSPHRASE:
        log("[error] BRIEF_PASSPHRASE is not set: the watchlist lives in the private section"); sys.exit(1)
    try:
        with open("data/briefing.json") as f:
            out = json.load(f)
    except Exception:
        log("[error] data/briefing.json not found: run the full briefing once first"); sys.exit(1)
    if not out.get("private"):
        log("[error] no private section in briefing.json: run the full briefing once first"); sys.exit(1)
    try:
        priv = decrypt(out["private"], PASSPHRASE)
    except Exception as ex:
        log(f"[error] could not open the private section (wrong passphrase?): {ex}"); sys.exit(1)
    p = fetch_private()
    if not p or not (p.get("watch") or {}).get("rows"):
        log("[error] could not read the watchlist from the Google Sheet: " + str(((p or {}).get("watch") or {}).get("error", "no rows")))
        sys.exit(1)
    stocks = step("watchlist", watchlist_update, p.get("watch"), default=[]) or []
    log(f"[info] watchlist: {len(stocks)} stocks updated")
    if not stocks:
        log("[error] nothing came back from the watchlist update; the page is left unchanged"); sys.exit(1)
    if recheck:
        FUND_DAYS, STALE_MAX = 0, 200
        for s in stocks:
            if s.get("fund", "").strip():
                s["checked"] = "2000-01-01"       # treat every stock as due
        log("[info] fundamentals: re-checking every stock now")
    step("fundamentals", fundamentals_update, stocks)
    write_watch_back(stocks)
    priv["watch"] = keep("watchlist", stocks, priv.get("watch"))
    out["private"] = encrypt(priv, PASSPHRASE)
    out["watch_updated"] = datetime.now(timezone.utc).isoformat()
    out["kept"] = KEPT
    with open("data/briefing.json", "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    log("[info] wrote data/briefing.json (watchlist only)")


def linkedin_alert_jobs(p):
    """Reads the LinkedIn job-alert e-mails (sent to your Gmail) that the Apps Script collected, and turns them into job rows."""
    mails = [m for m in ((p or {}).get("jobmails") or []) if m.get("body")]
    if not mails:
        return []
    ok_links = {l for m in mails for l in (m.get("links") or [])}
    if not ok_links:
        log("[info] linkedin alerts: e-mails found but no job links in them"); return []
    block = "\n\n".join(f"=== E-MAIL {i}: {m.get('subject', '')} ({str(m.get('date', ''))[:10]}) ===\n{m['body']}" for i, m in enumerate(mails))
    prompt = f"""Below are LinkedIn job-alert e-mails. Each listed job shows a title, a company, a location and a link
(https://www.linkedin.com/jobs/view/<number>). List every distinct job, using the link that belongs to that job.
Do not invent anything. If the pay, deadline or location is not given, write "see advert" / "not stated".
type: "Faculty" if it is a college/university teaching post, "Postdoc" for postdoc / research fellow / scientist roles in a lab or university, otherwise "Industry".
region: "India" if the location is in India, else "Abroad".

{block}

{JSON_ONLY} Schema: {{"jobs": [{{"type": "", "region": "", "post": "", "institution": "", "location": "", "pay": "not stated", "deadline": "see advert", "url": ""}}]}}"""
    text, _ = claude(prompt, MODEL, 4000)
    out = []
    for j in parse_json(text).get("jobs", []):
        if j.get("url") in ok_links and j.get("post"):               # only links that really came from the e-mails
            j["source"] = "LinkedIn alert"
            out.append(j)
    log(f"[info] linkedin alerts: {len(mails)} e-mails, {len(out)} jobs")
    return out


def main():
    if not API_KEY:
        log("[error] ANTHROPIC_API_KEY is not set"); sys.exit(1)
    

    out = {"generated_at": datetime.now(timezone.utc).isoformat(), "local_area": LOCAL_AREA}
    try:
        with open("data/briefing.json") as f:
            prev = json.load(f)
    except Exception:
        prev = {}
    prev_priv = {}
    if prev.get("private") and PASSPHRASE:
        try:
            prev_priv = decrypt(prev["private"], PASSPHRASE)
        except Exception as ex:
            log(f"[warn] could not open the previous private section: {ex}")
    P_EARLY = fetch_private()
    for a in (P_EARLY or {}).get("applied") or []:
        for v in (a.get("url"), a.get("post")):
            if v: APPLIED.add(str(v).strip().rstrip("/").lower())
    for v in ((P_EARLY or {}).get("jobmarks") or {}).get("h") or []:
        if v: HIDDEN.add(str(v).strip().rstrip("/").lower())
    log(f"[info] jobs: {len(APPLIED)} applied and {len(HIDDEN)} 'not suitable' marks will be kept off the page")
    market_keys = ("global_events", "central_banks", "policy_sentiment", "stocks_to_watch", "regime_hint")
    idx, pidx = fetch_indices(), prev.get("indices") or {}
    out["indices"] = {k: keep(f"index {k}", v, pidx.get(k)) for k, v in idx.items()}
    der, pder = fetch_derivatives(), prev.get("derivs") or {}
    out["derivs"] = {k: keep(f"derivatives {k}", v, pder.get(k)) for k, v in der.items()}
    log(f"[info] indices: {out['indices']}")

    cm, pcm = fetch_commod(), prev.get("commod") or {}
    out["commod"] = {k: keep(f"chart {k}", v, pcm.get(k)) for k, v in cm.items()}
    pcal = prev.get("calendar") or {}
    upcoming = [x for x in pcal.get("economic", []) if x.get("date", "") >= NOW.strftime("%Y-%m-%d")]
    if NOW.weekday() in CAL_DAYS or not upcoming:
        cal = step("calendar", econ_calendar, default=None)
    else:
        cal = None; log("[info] calendar: reusing the last search (searched on Fridays)")
    out["calendar"] = merge_calendar(cal, pcal)
    out["calendar_checked"] = NOW.strftime("%Y-%m-%d") if cal else prev.get("calendar_checked", "")
    log(f"[info] calendar: {len(out['calendar']['economic'])} economic events, {len(out['calendar']['results'])} results, {len(out['calendar']['holidays'])} holidays")

    headlines = fetch_headlines()
    log(f"[info] {len(headlines)} market headlines")
    out["headlines"] = keep("headlines", headlines[:20], prev.get("headlines"))
    if WEEKEND and prev.get("global_events"):
        log("[info] weekend: market summary reused from the last weekday (saves a Claude call)")
        out.update({k: prev.get(k) for k in market_keys})
    else:
        ms = step("market summary", market_summary, headlines, default=None) if headlines else None
        if not (ms and ms.get("global_events")):
            ms = keep("market summary", None, {k: prev.get(k) for k in market_keys} if prev.get("global_events") and not str(prev.get("global_events")).startswith("Auto-summary unavailable") else None)
        out.update(ms or {
            "global_events": "Auto-summary unavailable this run — check sources manually.",
            "central_banks": "Auto-summary unavailable this run — check sources manually.",
            "policy_sentiment": "Auto-summary unavailable this run — check sources manually.",
            "stocks_to_watch": [], "regime_hint": "range"})

    cands = fetch_research()
    log(f"[info] {len(cands)} research candidates")
    out["research"] = step("research", research_pick, cands, default=[]) or []
    if out["research"]:
        out["research_date"], out["research_fresh"] = NOW.strftime("%Y-%m-%d"), True
    else:   # nothing new this run: keep the last papers on the page until new ones arrive
        out["research"] = prev.get("research", [])
        out["research_date"], out["research_fresh"] = prev.get("research_date", ""), False
        if out["research"]: KEPT.append("research papers")
        log(f"[info] research: no new papers, keeping {len(out['research'])} from {out['research_date'] or 'earlier'}")

    pp = prev.get("posts") or {}
    hist0 = list(prev.get("post_history") or [])
    if not hist0 and (pp.get("linkedin") or pp.get("facebook")):     # first run: remember the drafts already on the page
        l0, f0 = pp.get("linkedin") or {}, pp.get("facebook") or {}
        hist0.append({"date": l0.get("date") or f0.get("date") or "", "li_link": l0.get("link", ""), "li_topic": l0.get("topic", ""),
                      "fb_link": f0.get("link", ""), "fb_topic": f0.get("topic", "")})
    sp = step("social posts", social_posts, out["research"], out.get("headlines"), cands, hist0, default={}) or {}
    out["posts"] = {k: keep(f"{k} post", sp.get(k), pp.get(k)) for k in ("linkedin", "facebook")}
    out["post_history"] = post_history(hist0, sp)

    eh = list(prev.get("english_history") or [])
    eng = step("English coach", english_coach, eh, default=None)
    out["english"] = keep("English coach", eng, prev.get("english"))
    out["english_history"] = english_history(eh, eng)

    gr_rows = (P_EARLY or {}).get("grammar") if isinstance((P_EARLY or {}).get("grammar"), list) else None
    out["grammar"], g_added = grammar_plan(prev.get("grammar"), gr_rows)
    if g_added and gr_rows is not None:
        grammar_to_sheet(g_added)

    # charisma: a new lesson only after the page's "mark done" (Charisma_Log tab); the old English lessons are replaced
    ch = list(prev.get("charm_history") or [])
    pc = prev.get("charm") or {}
    done = (P_EARLY or {}).get("charm_done")
    bengali = bool(re.search("[\u0980-\u09FF]", str((pc.get("story") or {}).get("text", ""))))
    if pc and bengali and isinstance(done, list) and pc.get("date") not in done:
        log(f"[info] charisma: lesson of {pc.get('date')} not marked done yet, keeping it")
        cl = None
        out["charm"] = pc
    else:
        cl = step("charisma lesson", charm_lesson, ch, default=None)
        out["charm"] = keep("charisma lesson", cl, pc)
    out["charm_history"] = charm_history(ch, cl)

    if NOW.weekday() in JOB_DAYS or not prev.get("jobs"):
        je = step("jobs/events", jobs_and_events, default={}) or {}
    else:
        log("[info] jobs/events: reusing the last search (searched on Mon, Wed and Fri)")
        je = {}
    man_gov, man_jobs = manual_jobs()
    li_jobs = step("LinkedIn alert e-mails", linkedin_alert_jobs, P_EARLY, default=[]) or []
    out["jobs"] = merge_jobs(list(je.get("jobs") or []) + li_jobs + man_jobs, prev.get("jobs", []))
    log(f"[info] jobs: {len(je.get('jobs') or [])} new, {len(out['jobs'])} on the page")
    out["events"] = keep("events", je.get("events"), prev.get("events"))

    if NOW.weekday() in JOB_DAYS or not prev.get("gov_jobs"):
        gj = step("government jobs", gov_jobs, default=[]) or []
    else:
        log("[info] government jobs: reusing the last search (searched on Mon, Wed and Fri)")
        gj = []
    out["gov_jobs"] = merge_jobs(list(gj) + man_gov, prev.get("gov_jobs", []))
    log(f"[info] government jobs: {len(gj)} found, {len(out['gov_jobs'])} on the page")
    today = NOW.strftime("%Y-%m-%d")
    old_keys = {(j.get("url") or j.get("post", "")).lower() for j in prev.get("jobs", []) + prev.get("gov_jobs", [])}
    fresh = lambda L: [j for j in L if j.get("seen") == today and (j.get("url") or j.get("post", "")).lower() not in old_keys]
    mail_new_jobs(fresh(out["gov_jobs"]), fresh(out["jobs"]))
    out["jobs_checked"] = prev.get("jobs_checked", "") if not je else NOW.strftime("%Y-%m-%d")

    # WBCS current affairs live only inside the encrypted private section (older runs kept them in the open: migrate)
    old_gk = prev_priv.get("gk") or prev.get("gk") or {}
    if not old_gk and os.path.exists("tools/ca_seed.json"):
        old_gk = json.load(open("tools/ca_seed.json", encoding="utf-8")); log("[info] current affairs: starting from the 27 Dec seed batch")
    gk_lock_bank()
    GK_NEW = step("WBCS current affairs", gk_update, old_gk, (P_EARLY or {}).get("ca_read"), default=old_gk)

    p = P_EARLY
    if not p and prev.get("private"):             # Apps Script unreachable: keep the last private section as is
        KEPT.append("private sections"); out["private"] = prev["private"]
        log("[info] private: Apps Script gave nothing, keeping the last private section")
    if p:
        digest = step("tasks/emails", private_digest, p, default=None) or {"tasks": [], "emails": []}
        digest["emails"] = keep("emails", digest.get("emails"), prev_priv.get("emails"))
        if p.get("watch", {}).get("error"):
            log(f"[warn] watchlist: {p['watch']['error']}")
        if WEEKEND and prev_priv.get("watch"):
            stocks = prev_priv["watch"]
            log("[info] weekend: watchlist news reused from the last weekday")
        else:
            stocks = step("watchlist", watchlist_update, p.get("watch"), default=[]) or []
            log(f"[info] watchlist: {len(stocks)} stocks updated")
            if stocks:
                step("fundamentals", fundamentals_update, stocks)
                write_watch_back(stocks)
            stocks = keep("watchlist", stocks, prev_priv.get("watch"))
        digest["watch"] = stocks
        digest["pis"] = keep("PI grants", p.get("pis"), prev_priv.get("pis"))   # PI_Grants + Gov_Funds tabs
        digest["journal"] = {"url": GAS_URL, "key": p.get("journalKey", "")}
        digest["gk"] = GK_NEW
        if PASSPHRASE:
            out["private"] = encrypt(digest, PASSPHRASE)
        else:
            log("[warn] BRIEF_PASSPHRASE not set: private sections NOT published (the page is public)")

    if prev.get("btst"):
        out["btst"] = prev["btst"]          # the 3:30 PM BTST / STBT check stays until the next afternoon run
    out["kept"] = KEPT
    os.makedirs("data", exist_ok=True)
    with open("data/briefing.json", "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    log("[info] wrote data/briefing.json")


if __name__ == "__main__":
    _mode = (os.environ.get("BRIEF_MODE") or "").lower()
    if _mode in ("btst", "watchlist", "watchlist-recheck"):
        if not API_KEY:
            log("[error] ANTHROPIC_API_KEY is not set"); sys.exit(1)
        if _mode == "btst":
            btst_main()
        else:
            watch_main(recheck=(_mode == "watchlist-recheck"))
    else:
        main()
