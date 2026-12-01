# The 共逐荣光 (CSV10) spec tables with their COLSPAN preserved, because the ratio row's
# cells span groups of rarity columns and that grouping is the whole reading. Same for
# 星彩晶璃 (CSV9), whose dealt row is already in tmp/cn-sets.mjs: it is the control.
#
#   python tmp/csv10-spec.py
import html
import re


def cell_of(m):
    attrs = m.group(1)
    body = m.group(2)
    span = re.search(r'colspan\s*=\s*"?(\d+)', attrs)
    t = html.unescape(re.sub(r"<[^>]+>", " ", body))
    t = re.sub(r"\s+", " ", t).strip()
    tag = "td"
    return "[%s%s] %s" % (tag, "c" + span.group(1) if span else "", t) if span else t


def dump(path, out, filter_words=("生产配比", "每包含有")):
    page = open(path, encoding="utf-8").read()
    tables = re.findall(r"<table\b.*?</table>", page, re.S)
    with open(out, "w", encoding="utf-8") as f:
        f.write("tables: %d\n" % len(tables))
        for i, tb in enumerate(tables):
            rows = [
                " | ".join(cell_of(m) for m in re.finditer(r"<t[dh]\b([^>]*)>(.*?)</t[dh]>", tr, re.S))
                for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", tb, re.S)
            ]
            body = " ".join(rows)
            if not any(w in body for w in filter_words):
                continue
            f.write("\n========== TABLE %d ==========\n" % i)
            for r in rows:
                if r.strip(" |"):
                    f.write(r + "\n")


dump("tmp/cs/open/poke52-csv10.html", "tmp/cs/open/csv10-spec-tables.txt")
dump("tmp/cs/open/poke52-csv9.html", "tmp/cs/open/csv9-spec-tables.txt")
print("ok")
