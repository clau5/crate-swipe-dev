"""Build the optional Barcelona snapshot. No personal API keys or wantlists.

python3 scripts/stock.py --fetch /tmp/crate-public
Add --sellers to read the public catalogue credential from stdin and include all six sellers.
python3 scripts/stock.py /tmp/crate-public --date YYYY-MM-DD
"""
import argparse
import datetime
import gzip
import json
import math
from pathlib import Path
import re
import time
import urllib.error
import urllib.request
import sys

SELLERS = ("nut_records","djbrucelee","biteitrecords","dailyrecords","pentagram.musicstore","ultralocal")

SHOPS = ("NUT Records","Rhythm Control","Bite It","Daily Records","Pentagram","Ultra-Local")
USER_AGENT = "CrateSwipe/3.3 Barcelona vinyl lookup"

def fetch(url, token=None):
    headers = {"User-Agent":USER_AGENT}
    if token:
        headers["Authorization"] = "Discogs token="+token
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=45) as response:
                return response.read().decode()
        except urllib.error.HTTPError as error:
            if attempt==3 or (error.code!=429 and error.code<500):
                raise
            time.sleep(65 if error.code==429 else 3**attempt)
        except (urllib.error.URLError,TimeoutError):
            if attempt==3:
                raise
            time.sleep(3**attempt)

def inventories(root,token):
    if not token:
        raise ValueError("Missing catalogue access")
    out = root/"inventory"
    out.mkdir(parents=True,exist_ok=False)
    for seller in SELLERS:
        page = 1
        while True:
            time.sleep(1.25)
            url = f"https://api.discogs.com/users/{seller}/inventory?status=For%20Sale&per_page=100&page={page}"
            data = json.loads(fetch(url,token))
            pagination = data["pagination"]
            if pagination["page"]!=page or not data["listings"] or not page<=pagination["pages"]<=500:
                raise ValueError(f"Incomplete inventory for {seller} on page {page}")
            (out/f"{seller}_{page}.json").write_text(json.dumps({"listings":data["listings"]}))
            if page==pagination["pages"]:
                break
            page+=1

def download(root):
    # Read public catalogue pages only. Use a new directory for each snapshot.
    pages = root / "pages"
    pages.mkdir(parents=True, exist_ok=False)
    page = 1
    while True:
        url = f"https://dancingvinyl.com/catalog?sort=featured&status=in_stock&page={page}"
        html = fetch(url)
        raw = "".join(json.loads(m)[1] for m in re.findall(r'self\.__next_f\.push\((\[1,.*?\])\)</script>',html,re.S))
        items = []
        for m in re.finditer(r'\{"shopifyProductId":',raw):
            p = json.JSONDecoder().raw_decode(raw[m.start():])[0]
            if p.get("catalogProductKind") != "RECORD" or p.get("currency")!="EUR" or p.get("commerceAvailable") is False:
                continue
            row = {k:p.get(k) for k in ("itemId","title","artist","catno","price","catalogAvailability","stockQuantity","shippingFromDate","isPreorder")}
            row["tracks"] = [[t.get("position"),t.get("title"),t.get("artists")] for t in p["previewTracks"]]
            items.append(row)
        if not items:
            raise ValueError(f"No records on page {page}. Check catalogue format.")
        (pages/f"{page}.json").write_text(json.dumps(items))
        total = int(re.search(r"Items found: (\d+)",html)[1])
        if not 0<total<100000:
            raise ValueError("Unexpected catalogue size")
        if page >= math.ceil(total/24):
            break
        page += 1
        time.sleep(1.25)

def offers(root):
    # Only public listing metadata. Exclude images, previews, credentials, buyer data and seller comments.
    seen = set()
    for path in sorted((root/"pages").glob("[0-9]*.json")):
        for d in json.loads(path.read_text()):
            i = d["itemId"]
            if not d.get("artist") or (d.get("stockQuantity") or 0)<=0 or (d.get("price") or 0)<=0 or i in seen:
                continue
            if re.search(r'\b(CD|CDs|CDR|Cassette|Tape|DVD|T-shirt)\b',d["title"],re.I):
                continue
            if d["catalogAvailability"] not in ("PHYSICAL","STOCK_VIRTUAL"):
                continue
            seen.add(i)
            tracks = []
            for pos,title,artists in d["tracks"]:
                if not title:
                    continue
                credit = re.sub(r"^(?:[A-Z]{1,2}\d*|\d+)(?:[.: -]+|$)","",pos or "")
                tracks.append((credit+" "+title).strip())
            status = "shop" if d["catalogAvailability"] == "PHYSICAL" and not d.get("isPreorder") else (d.get("shippingFromDate") or "order")[:10]
            yield ["Dancing Vinyl",int(i),0,d["artist"],d["title"],d["catno"],d["price"],status,tracks]
    # Optionally include public Discogs marketplace inventory page exports for these shops.
    for seller,shop in zip(SELLERS,SHOPS):
        for path in sorted((root/"inventory").glob(seller+"_[0-9]*.json")):
            for d in json.loads(path.read_text())["listings"]:
                r = d["release"]
                if d.get("seller",{}).get("username","").lower()!=seller or d["status"]!="For Sale" or d["price"]["currency"]!="EUR" or d["price"]["value"]<=0:
                    continue
                if not re.search(r'\bLP\b|\bVinyl\b|\d+"',r.get("format","")) or re.search(r'\b(CD|CDR|DVD|Cassette)\b',r["format"]):
                    continue
                yield [shop,int(d["id"]),int(r["id"]),r["artist"],r["title"],r["catalog_number"],d["price"]["value"],"listed",[]]

def build(root,date,*,full=False,dest=None):
    rows = {(row[0],row[1]):row for row in offers(root)}
    if not rows:
        raise ValueError("No inventory")
    # Keep chunks small so phones can process one batch at a time.
    data = list(rows.values())
    dest = dest or Path(__file__).resolve().parents[1]/"stock"
    if full:
        # A partial scrape must never replace a good feed.
        sources = {r[0] for r in data}
        if sources!=set(SHOPS)|{"Dancing Vinyl"}:
            raise ValueError("Missing shop inventory")
        if (dest/"index.json").exists():
            previous = json.loads((dest/"index.json").read_text())["count"]
            if len(data)<previous*0.75:
                raise ValueError("Unexpected inventory drop")
    dest.mkdir(exist_ok=True)
    files = []
    for offset in range(0,len(data),3000):
        name = f"offers-{len(files)}.json.gz"
        payload = json.dumps(data[offset:offset+3000],separators=(',',':'),ensure_ascii=False)
        (dest/name).write_bytes(gzip.compress(payload.encode(),mtime=0))
        files.append(name)
    (dest/"index.json").write_text(json.dumps(dict(date=date,files=files,count=len(data)))+"\n")
    for path in dest.glob("offers-*.json.gz"):
        if path.name not in files:
            path.unlink()

if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root",type=Path)
    cli.add_argument("--fetch",action="store_true")
    cli.add_argument("--sellers",action="store_true")
    cli.add_argument("--date",type=datetime.date.fromisoformat)
    args=cli.parse_args()
    if args.sellers and not args.fetch:
        cli.error("--sellers requires --fetch")
    if args.fetch:
        if args.sellers:
            inventories(args.root,sys.stdin.read().strip())
        download(args.root)
    if not args.fetch and not args.date:
        cli.error("--date is required for saved catalogue pages")
    build(args.root,str(args.date or datetime.date.today()),full=args.sellers)
