#!/usr/bin/env python3
"""Small copies of the card art for the album, trades and other card grids (the full file opens with the card).

Run after adding or changing art:  python3 scripts/build-card-thumbs.py
Needs Pillow. The results are committed, because the Vercel build has no image tools.
"""
import hashlib, json, os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "docs/design/assets"
OUT = ASSETS / "thumbs"
WIDTH, QUALITY = 400, 76

cards = json.loads((ROOT / "app/public/catalog.json").read_text())["cards"]
keys = sorted({c["artKey"] for c in cards if c.get("artKey") and "/" not in c["artKey"]})
avatars = json.loads((ROOT / "app/data/avatars.json").read_text())["avatars"]
keys = sorted({*keys, "hero-art-knesset.png"})  # the small picture on the home page
keys += sorted({a["art"] for a in avatars if a.get("art")})
(OUT / "avatars").mkdir(parents=True, exist_ok=True)
manifest_path = OUT / "sources.json"
before = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}


def build(key):
    data = (ASSETS / key).read_bytes()
    digest = hashlib.sha256(data).hexdigest()[:16]
    target = OUT / f"{key}.webp"
    if before.get(key) != digest or not target.exists():
        image = Image.open(ASSETS / key)
        image = image.convert("RGBA" if image.mode in ("RGBA", "LA", "P") else "RGB")
        width = 320 if key.startswith("avatars/") else WIDTH
        if image.width > width:
            image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
        image.save(target, "webp", quality=QUALITY, method=6)
    return key, digest


with ThreadPoolExecutor(4) as pool:
    manifest = dict(pool.map(build, keys))
for old in OUT.rglob("*.webp"):
    if str(old.relative_to(OUT))[: -len(".webp")] not in manifest:
        old.unlink()
manifest_path.write_text(json.dumps(manifest, indent=0, sort_keys=True) + "\n")
print(f"{len(manifest)} thumbs, {sum(f.stat().st_size for f in OUT.rglob('*.webp')) // 1024} KB")
