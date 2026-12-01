# The Simplified Chinese line's own scans — every card whose set page carries its
# printed number, not just the 21 redrawn ones.
#
# TCG Collector publishes a Simplified Chinese set page per set, and each card in the
# grid carries the printed number in its own image title ("Charmander (Brave Stars
# (Charm) 001/127)", "Pineco (Eternal Birth 001/127)"), so the page supplies the
# number-to-picture mapping itself. The pictures are the Chinese cards: the printed
# number, the set mark and the Chinese text are visible at full size (300x419).
#
# The build ships them at 260px wide WebP, quality 78 — the size and setting the 21
# China-only scans already ship at. Files already on disk are left alone, so a re-run
# is a resume and the 21 Bulbapedia scans survive unchanged.
#
# What gets shot is the release file's own card ids, not the page's rows: the five sets
# outside the Scarlet & Violet pipeline (both Vivid Portrayals halves, Black Bolt, White
# Flare, Collection 151) hold fewer cards than their pages picture — Bulbapedia's lists
# drop Victini's unsupported Black White Rare, and Black Bolt / White Flare number their
# tail 173/174 — so the file decides, and a page row the catalogue does not carry is
# reported rather than downloaded. Every id the file holds must appear on the page; a
# missing one means the path points at the wrong set and nothing is written.
#
#   python tmp/cs-art-tcc.py            # every set, resuming what is on disk
#   python tmp/cs-art-tcc.py csv3       # one set
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
OUT = "public/catalog-art/cs"
CACHE = "tmp/cs/tcc"
WORKERS = 6

# setId -> TCG Collector set path. The nine Scarlet & Violet imports read theirs from
# the import config, so the page is stated once for the crawl, the emitter, the repricer,
# the check and this: tmp/cn-sets.mjs already carries it.
TABLE = json.loads(
    subprocess.run(
        [
            "node",
            "-e",
            "import('./tmp/cn-sets.mjs').then((m) => console.log(JSON.stringify(Object.fromEntries("
            "Object.entries(m.CN_SETS).map(([k, v]) => [k, v.tcc])))))",
        ],
        check=True,
        capture_output=True,
    ).stdout
)
SETS = {k: v for k, v in TABLE.items()}

# The five sets imported before the pipeline existed, or by their own emitters, so no
# CN_SETS row carries their page. TCG Collector files them in its Simplified Chinese
# index (https://www.tcgcollector.com/sets/cn), and each path below is read from there:
# the two Vivid Portrayals halves, the Black Bolt / White Flare pair and Collection 151.
EXTRA = {
    "cs2a": "11725/vivid-portrayals-obsidian",
    "cs2b": "11726/vivid-portrayals-indigo",
    "csv10pt5": "111251/black-bolt",
    "csv10pt6": "111252/white-flare",
    "csv151c": "11768/collect-151",
}
SETS.update({k: v + "?setCardCountMode=anyCardVariant" for k, v in EXTRA.items()})

# The cards this build actually holds, per set, so the page is asked for those and no
# others. Read from the release file because that is the file the emitter writes.
RELEASE = json.load(open("server/catalog/releases/zh-cn.json", encoding="utf-8"))
HELD = {}
for _card in RELEASE["cards"]:
    HELD.setdefault(_card["set_id"], []).append(_card["id"])

# Before a set's first emit its rows are not in the release file yet, and the crawl the
# emitter consumes is the list of ids it is about to write. A set the file does not hold
# is therefore shot from its crawl, so an import can start with the pictures rather than
# emit rows that point at another language's printing (the emitter refuses a card with
# no scan).
for _setId in SETS:
    if HELD.get(_setId):
        continue
    _crawl = f"tmp/{_setId}/crawl.json"
    if os.path.exists(_crawl):
        HELD[_setId] = [f"{_setId}-{c['num']}" for c in json.load(open(_crawl, encoding="utf-8"))["cards"]]


def get(url, binary=True, attempts=5, timeout=60):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
            return data if binary else data.decode("utf-8", "replace")
        except Exception as e:  # timeouts, resets, throttling
            last = e
            time.sleep(min(20, 2 * (i + 1)))
    raise last


def set_page(path, setName):
    os.makedirs(CACHE, exist_ok=True)
    cache = f"{CACHE}/{setName}.html"
    if os.path.exists(cache) and os.path.getsize(cache) > 200_000:
        return open(cache, encoding="utf-8").read()
    page = get(f"https://www.tcgcollector.com/sets/{path}", binary=False)
    open(cache, "w", encoding="utf-8").write(page)
    return page


def cards_on(page):
    """number -> image url, one row per printed number."""
    rows = {}
    items = re.findall(
        r'<div[^>]*class="[^"]*card-image-grid-item[^"]*"[^>]*data-card-id="(\d+)"[^>]*>(.*?)</a>',
        page,
        re.S,
    )
    for _cardId, body in items:
        title = re.search(r'title="([^"]+)"', body)
        img = re.search(r'src="(https://static\.tcgcollector\.com/content/images[^"]+)"', body)
        if not (title and img):
            continue
        # The title is where the number lives: "Charmander (Brave Stars (Charm) 001/127)".
        num = re.search(r"(\d{3})/\d{3}\)", html.unescape(title.group(1)))
        if not num:
            continue
        rows[num.group(1)] = img.group(1)
    return rows


def shoot(work):
    cardId, url = work
    # The emitter reads one folder per set, and the folder is checked against the
    # card's own set, so the path is part of the claim — not a filing convenience.
    target = f"{OUT}/{cardId.split('-')[0]}/{cardId}.webp"
    if os.path.exists(target) and os.path.getsize(target) > 3_000:
        with open(target, "rb") as f:
            if f.read(12)[8:12] == b"WEBP":
                return "kept", os.path.getsize(target)
    raw = get(url)
    if raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
        raise RuntimeError(f"{cardId}: not a webp")
    tmp = f"{CACHE}/{cardId}.src.webp"
    open(tmp, "wb").write(raw)
    im = Image.open(tmp).convert("RGB")
    w, h = im.size
    im = im.resize((260, round(h * 260 / w)), Image.LANCZOS)
    im.save(target, "WEBP", quality=78, method=6)
    os.unlink(tmp)
    return "new", os.path.getsize(target)


os.makedirs(OUT, exist_ok=True)
report = {"sets": {}}
total = {"kept": 0, "new": 0, "bytes": 0}

only = set(sys.argv[1:])
for setId, path in SETS.items():
    if only and setId not in only:
        continue
    ours = HELD.get(setId) or []
    if not ours:
        raise SystemExit(f"{setId}: the release file holds no cards for this set")
    page = set_page(path, setId)
    rows = cards_on(page)
    nums = sorted({card.rsplit("-", 1)[1] for card in ours})
    missing = [n for n in nums if n not in rows]
    if missing:
        raise SystemExit(
            f"{setId}: {len(missing)} cards the catalogue holds are not on {path} ({missing[:5]})"
        )
    extra = sorted(set(rows) - set(nums))
    work = [(f"{setId}-{num}", rows[num]) for num in nums]
    os.makedirs(f"{OUT}/{setId}", exist_ok=True)
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(shoot, work))
    kept = sum(1 for r in results if r[0] == "kept")
    new = sum(1 for r in results if r[0] == "new")
    size = sum(r[1] for r in results)
    total["kept"] += kept
    total["new"] += new
    total["bytes"] += size
    report["sets"][setId] = {"cards": len(work), "kept": kept, "new": new, "bytes": size, "extra": extra}
    tail = f" · {len(extra)} page rows not in the catalogue" if extra else ""
    print(f"{setId}: {len(work)} cards · {new} new, {kept} kept · {size/1024:.0f} KB{tail}", flush=True)

os.makedirs(CACHE, exist_ok=True)
json.dump(report, open(f"{CACHE}/art-report.json", "w"), indent=1)
print(f"total: {total['new']} new, {total['kept']} kept · {total['bytes']/1024/1024:.1f} MB", flush=True)
