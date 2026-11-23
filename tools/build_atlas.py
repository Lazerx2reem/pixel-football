#!/usr/bin/env python3
"""Turn raw generated images into the game's optional art override.

    python3 tools/build_atlas.py                # reads tools/atlas_manifest.json
    python3 tools/build_atlas.py --contact      # also writes a 4x contact sheet to inspect

A manifest entry is one of three kinds:

  "file"   one raw image holding the whole region as an even cols x rows grid
  "parts"  a sprite sheet put together from several raw images (image models draw
           small grids well, e.g. four frames as 2x2, and big ones badly). Each part
           lists, frame by frame, the cells of the sheet that frame fills. The entry
           is built when all of its parts are present, otherwise skipped.
  "from"   a copy of another entry with palette colours swapped ("remap"), so one
           generated character gives every kit and the frames line up exactly.

For every raw image:

  1. background removal  - flood fill from the image border (keeps same-coloured
                           pixels inside the sprite), or use the file's own alpha
  2. slice to the grid   - even cols x rows cells
  3. palette snap        - nearest of the 32 game colours (read from src/palette.js)
  4. downscale           - each target pixel takes the most common palette colour of
                           the source block it covers, so colours stay clean. One
                           shared scale per image, feet anchored bottom-centre, so a
                           character stays the same size in every frame
  5. outline (optional)  - one-pixel palette outline, as the code-drawn sprites have
  6. pack                - assets/atlas.png + assets/atlas.json

The game paints each packed region over the procedural sprite of the same name
(src/procgen.js NAMED_REGIONS). Entries without their raw files are skipped, so the
procedural art stays in place for them. Requires Pillow; nothing else.
"""

import argparse
import json
import re
import sys
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
# Same channel weights as the post-process shader, so "nearest colour" agrees with it.
WEIGHTS = (0.30, 0.50, 0.20)


def load_palette():
    src = (ROOT / "src" / "palette.js").read_text()
    body = src[src.index("PALETTE_HEX"):]
    body = body[:body.index("];")]
    cols = re.findall(r"'#([0-9a-fA-F]{6})'", body)
    if len(cols) != 32:
        sys.exit(f"expected 32 palette entries in src/palette.js, found {len(cols)}")
    return [tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) for c in cols]


def load_palette_names():
    """NAME -> palette index, from the C table in src/palette.js."""
    src = (ROOT / "src" / "palette.js").read_text()
    body = src[src.index("export const C"):]
    body = body[:body.index("};")]
    return {m[0]: int(m[1]) for m in re.findall(r"(\w+):\s*(\d+)", body) if int(m[1]) < 32}


def load_regions():
    """name -> (w, h), from the layout contract in src/procgen.js and src/config.js."""
    src = (ROOT / "src" / "procgen.js").read_text()
    body = src[src.index("NAMED_REGIONS"):]
    body = body[:body.index("};")]
    regions = {m[0]: (int(m[3]), int(m[4]))
               for m in re.findall(r"(\w+):\s*\[(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\]", body)}
    cfg = (ROOT / "src" / "config.js").read_text()
    w = re.search(r"WORLD_W\s*=\s*(\d+)", cfg)
    h = re.search(r"WORLD_H\s*=\s*(\d+)", cfg)
    if w and h:
        regions["pitch"] = (int(w.group(1)), int(h.group(1)))
    return regions


def remove_background(img, tolerance):
    """Clear everything connected to the border that matches the border colour,
    then shave the anti-aliased fringe (at most two source pixels deep)."""
    w, h = img.size
    px = img.load()
    # Background colour: the median of the border, channel by channel. (A generated
    # "flat" background drifts a little, so the corners do not agree exactly.)
    border = [px[x, y] for x in range(w) for y in (0, h - 1)] + [px[x, y] for y in range(h) for x in (0, w - 1)]
    bg = tuple(sorted(c[k] for c in border)[len(border) // 2] for k in range(3))
    tol2 = tolerance * tolerance

    def is_bg(x, y):
        r, g, b, a = px[x, y]
        if a < 128:
            return True
        return (r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2 <= tol2

    seen = bytearray(w * h)
    queue = deque()
    for x in range(w):
        queue.append((x, 0)); queue.append((x, h - 1))
    for y in range(h):
        queue.append((0, y)); queue.append((w - 1, y))
    while queue:
        x, y = queue.popleft()
        i = y * w + x
        if seen[i]:
            continue
        seen[i] = 1
        if not is_bg(x, y):
            continue
        px[x, y] = (0, 0, 0, 0)
        if x > 0: queue.append((x - 1, y))
        if x < w - 1: queue.append((x + 1, y))
        if y > 0: queue.append((x, y - 1))
        if y < h - 1: queue.append((x, y + 1))

    # Fringe: edge pixels that are a blend of sprite and background.
    ftol2 = min(tolerance * 2.5, 150) ** 2
    for _ in range(2):
        edge = []
        for y in range(h):
            for x in range(w):
                r, g, b, a = px[x, y]
                if a < 128 or (r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2 > ftol2:
                    continue
                if ((x > 0 and px[x - 1, y][3] == 0) or (x < w - 1 and px[x + 1, y][3] == 0)
                        or (y > 0 and px[x, y - 1][3] == 0) or (y < h - 1 and px[x, y + 1][3] == 0)):
                    edge.append((x, y))
        for x, y in edge:
            px[x, y] = (0, 0, 0, 0)
    return img


def snap(img, palette):
    """Hard alpha, and every opaque pixel moved to the nearest palette colour."""
    cache = {}
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                px[x, y] = (0, 0, 0, 0)
                continue
            key = (r, g, b)
            best = cache.get(key)
            if best is None:
                bd = 1e18
                for p in palette:
                    d = (WEIGHTS[0] * (r - p[0]) ** 2 + WEIGHTS[1] * (g - p[1]) ** 2
                         + WEIGHTS[2] * (b - p[2]) ** 2)
                    if d < bd:
                        bd, best = d, p
                cache[key] = best
            px[x, y] = (best[0], best[1], best[2], 255)
    return img


def reduce(img, w, h, dark=(), boost=1.0):
    """Downscale a palette-snapped image: each target pixel takes the most common
    colour of the source block it covers (transparent if under half is opaque).
    Colours listed in `dark` count `boost` times, so thin dark lines (outlines, eyes)
    are not voted away by the flat colours next to them."""
    sw, sh = img.size
    if (sw, sh) == (w, h):
        return img.copy()
    src = img.load()
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dst = out.load()
    for y in range(h):
        y0 = y * sh // h
        y1 = max(y0 + 1, (y + 1) * sh // h)
        for x in range(w):
            x0 = x * sw // w
            x1 = max(x0 + 1, (x + 1) * sw // w)
            counts = {}
            for j in range(y0, y1):
                for i in range(x0, x1):
                    p = src[i, j]
                    if p[3]:
                        counts[p] = counts.get(p, 0) + 1
            if counts and sum(counts.values()) * 2 >= (x1 - x0) * (y1 - y0):
                if boost != 1.0:
                    for p in counts:
                        if p in dark:
                            counts[p] *= boost
                dst[x, y] = max(counts, key=counts.get)
    return out


def cover_crop(img, w, h):
    """Centre-crop to the target aspect."""
    sw, sh = img.size
    if sw * h > sh * w:
        cw = round(sh * w / h); x0 = (sw - cw) // 2
        return img.crop((x0, 0, x0 + cw, sh))
    ch = round(sw * h / w); y0 = (sh - ch) // 2
    return img.crop((0, y0, sw, y0 + ch))


def add_outline(img, box, colour, dark=()):
    """One-pixel outline inside box (4-neighbourhood, clipped to the box): the rule of
    Pix.outline in src/procgen.js, except that an edge pixel that is already one of
    the `dark` colours counts as outline, so art that brings its own is not doubled."""
    x0, y0, x1, y1 = box
    px = img.load()
    solid = {(x, y) for y in range(y0, y1) for x in range(x0, x1)
             if px[x, y][3] and px[x, y] not in dark}
    for y in range(y0, y1):
        for x in range(x0, x1):
            if px[x, y][3]:
                continue
            if ((x - 1, y) in solid or (x + 1, y) in solid
                    or (x, y - 1) in solid or (x, y + 1) in solid):
                px[x, y] = colour


def slice_grid(img, cols, rows):
    sw, sh = img.size
    return [img.crop((round(c * sw / cols), round(r * sh / rows),
                      round((c + 1) * sw / cols), round((r + 1) * sh / rows)))
            for r in range(rows) for c in range(cols)]


def fit_frames(frames, ref, stand, maxw, maxh, palette, label, report, dark=(), boost=1.0):
    """Trim each frame to its content and bring all of them down at one scale, chosen
    so the tallest of the `ref` frames ends up `stand` pixels high. A frame that would
    not fit (maxw x maxh) is shrunk further, keeping its proportions.
    Returns one small palette-snapped image (or None) per frame."""
    boxes = [f.getbbox() for f in frames]
    ref_h = max((boxes[i][3] - boxes[i][1] for i in ref if i < len(boxes) and boxes[i]), default=0)
    if ref_h == 0:
        report.append(f"  {label}: nothing left after background removal - skipped")
        return None
    scale = stand / ref_h
    out = []
    for i, (f, b) in enumerate(zip(frames, boxes)):
        if not b:
            report.append(f"  {label}: frame {i} is empty")
            out.append(None)
            continue
        part = f.crop(b)
        k = min(scale, maxw / part.width, maxh / part.height)
        if k < scale * 0.97:
            report.append(f"  {label}: frame {i} did not fit, drawn at {k / scale:.0%} size")
        tw = max(1, min(maxw, round(part.width * k)))
        th = max(1, min(maxh, round(part.height * k)))
        out.append(reduce(snap(part, palette), tw, th, dark, boost))
    return out


def outline_colour(entry, palette, names):
    name = entry.get("outline")
    if not name:
        return None
    if name not in names:
        sys.exit(f'{entry["name"]}: outline colour "{name}" is not in src/palette.js')
    return palette[names[name]] + (255,)


def dark_colours(palette, names):
    return {palette[names[n]] + (255,) for n in ("INK", "NIGHT")}


def place(out, small, x, y, cw, ch, ink, dark=()):
    """Put a frame in its cell with the feet on the bottom row. Upright figures are
    centred on the head and torso, not on the bounding box, so an outstretched leg
    or arm does not push the body sideways from one frame to the next."""
    if small is None:
        return
    pad = 1 if ink else 0
    ax = small.width / 2
    if small.height >= small.width:
        px = small.load()
        top = max(1, round(small.height * 0.55))
        xs = [i + 0.5 for j in range(top) for i in range(small.width) if px[i, j][3]]
        if xs:
            ax = sum(xs) / len(xs)
    ox = round(cw / 2 - ax)
    ox = max(pad, min(cw - pad - small.width, ox))
    out.alpha_composite(small, (x + ox, y + ch - small.height))
    if ink:
        add_outline(out, (x, y, x + cw, y + ch), ink, dark)


def coverage_note(out, name, cols, rows, cw, ch, pw, ph, flag_uneven):
    cover = []
    for r in range(rows):
        for c in range(cols):
            a = out.crop((c * pw, r * ph, c * pw + cw, r * ph + ch)).getchannel("A")
            cover.append(sum(a.histogram()[1:]) / float(cw * ch))
    used = sum(1 for _, p in out.getcolors(maxcolors=out.width * out.height + 1) if p[3])
    lo, hi = min(cover), max(cover)
    flag = "  <- uneven frames, inspect" if flag_uneven and hi > 0 and lo < hi * 0.45 else ""
    return f"  {name}: {cols}x{rows} frames, {used} colours, coverage {lo:.0%}-{hi:.0%}{flag}"


def build_region(entry, raw_dir, size, palette, names, report):
    """One raw image holding the whole region as an even grid."""
    name = entry["name"]
    w, h = size
    img = Image.open(raw_dir / entry["file"]).convert("RGBA")
    bg = entry.get("bg", "auto")
    if bg == "auto":
        remove_background(img, entry.get("tolerance", 40))

    cols, rows = entry.get("grid", [1, 1])
    cw, ch = entry.get("cell", [w // cols, h // rows])          # sprite size inside a slot
    pw, ph = entry.get("pitch", [w // cols, h // rows])         # slot spacing in the region
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    frames = slice_grid(img, cols, rows)
    ink = outline_colour(entry, palette, names)

    if entry.get("fit", "content") == "cell" or bg == "keep":
        for i, cell in enumerate(frames):
            small = reduce(snap(cover_crop(cell, cw, ch), palette), cw, ch)
            out.paste(small, ((i % cols) * pw, (i // cols) * ph))
    else:
        pad = 1 if ink else 0
        maxw, maxh = cw - 2 * pad, ch - pad
        ref = entry.get("ref", list(range(len(frames))))
        dark = dark_colours(palette, names)
        smalls = fit_frames(frames, ref, entry.get("stand", maxh), maxw, maxh, palette, name, report,
                            dark, entry.get("dark_boost", 1.0))
        if smalls is None:
            return None
        for i, small in enumerate(smalls):
            place(out, small, (i % cols) * pw, (i // cols) * ph, cw, ch, ink, dark)

    report.append(coverage_note(out, name, cols, rows, cw, ch, pw, ph, bg != "keep"))
    return out


def build_composed(entry, raw_dir, size, palette, names, report):
    """A sheet assembled from several raw images. Every part is scaled on its own
    (two generations rarely draw the character at the same size) to the same target
    height, measured on that part's `ref` frames: the ones standing upright."""
    name = entry["name"]
    w, h = size
    cols, rows = entry["cells"]
    cw, ch = w // cols, h // rows
    ink = outline_colour(entry, palette, names)
    pad = 1 if ink else 0
    maxw, maxh = cw - 2 * pad, ch - pad
    stand = entry.get("stand", maxh)
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dark = dark_colours(palette, names)
    boost = entry.get("dark_boost", 1.0)
    filled = set()
    for part in entry["parts"]:
        img = Image.open(raw_dir / part["file"]).convert("RGBA")
        if part.get("bg", "auto") == "auto":
            remove_background(img, part.get("tolerance", entry.get("tolerance", 40)))
        gc, gr = part.get("grid", [2, 2])
        frames = slice_grid(img, gc, gr)
        targets = part["to"]
        if len(targets) > len(frames):
            sys.exit(f'{name}: {part["file"]} maps {len(targets)} frames but its grid has {len(frames)}')
        ref = part.get("ref", [i for i, t in enumerate(targets) if t])
        smalls = fit_frames(frames, ref, part.get("stand", stand), maxw, maxh, palette,
                            f'{name} <- {part["file"]}', report, dark, boost)
        if smalls is None:
            return None
        for small, cells in zip(smalls, targets):
            for c, r in cells:
                place(out, small, c * cw, r * ch, cw, ch, ink, dark)
                filled.add((c, r))
    missing = [(c, r) for r in range(rows) for c in range(cols) if (c, r) not in filled]
    if missing:
        report.append(f"  {name}: no frame mapped to cells {missing}")
    report.append(coverage_note(out, name, cols, rows, cw, ch, cw, ch, True))
    return out


def build_derived(entry, images, palette, names, report):
    """Copy of another region with palette colours swapped (all at once, so A->B and
    B->C in the same table do what they say)."""
    name, src = entry["name"], entry["from"]
    if src not in images:
        return None
    table = {}
    for a, b in entry.get("remap", {}).items():
        if a not in names or b not in names:
            sys.exit(f'{name}: remap "{a}" -> "{b}" uses a colour that is not in src/palette.js')
        table[palette[names[a]]] = palette[names[b]]
    out = images[src].copy()
    px = out.load()
    changed = 0
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            t = table.get((r, g, b)) if a else None
            if t:
                px[x, y] = t + (255,)
                changed += 1
    report.append(f"  {name}: {src} recoloured, {changed} pixels changed")
    return out


def size_of(entry, regions):
    """Region size in game pixels. A player sheet may ask for larger cells with "size"
    (12 x 3 square cells of up to 32 px); the game reads the cell size from the atlas."""
    return tuple(entry.get("size", regions[entry["name"]]))


def pack(images):
    """Shelf packing, tallest first. Returns (atlas image, {name: frame})."""
    order = sorted(images, key=lambda n: (-images[n].height, -images[n].width))
    width = max(256, max(i.width for i in images.values()))
    x = y = shelf = 0
    frames = {}
    for n in order:
        im = images[n]
        if x + im.width > width:
            x = 0; y += shelf; shelf = 0
        frames[n] = {"x": x, "y": y, "w": im.width, "h": im.height}
        x += im.width
        shelf = max(shelf, im.height)
    atlas = Image.new("RGBA", (width, y + shelf), (0, 0, 0, 0))
    for n in order:
        atlas.paste(images[n], (frames[n]["x"], frames[n]["y"]))
    return atlas, frames


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--manifest", default=str(ROOT / "tools" / "atlas_manifest.json"))
    ap.add_argument("--raw", default=str(ROOT / "assets" / "raw"), help="folder with the raw downloads")
    ap.add_argument("--out", default=str(ROOT / "assets"), help="where atlas.png / atlas.json go")
    ap.add_argument("--contact", action="store_true", help="write a 4x contact sheet into the raw folder")
    args = ap.parse_args()

    palette = load_palette()
    regions = load_regions()
    raw_dir, out_dir = Path(args.raw), Path(args.out)
    manifest = json.loads(Path(args.manifest).read_text())

    names = load_palette_names()
    images, report = {}, []
    for entry in manifest["sprites"]:
        name = entry["name"]
        if name not in regions:
            report.append(f"  {name}: not a region the game knows - skipped")
            continue
        if "from" in entry:
            continue
        if "parts" in entry:
            have = [(raw_dir / p["file"]).is_file() for p in entry["parts"]]
            if not all(have):
                if any(have):
                    lost = [p["file"] for p, ok in zip(entry["parts"], have) if not ok]
                    report.append(f"  {name}: waiting for {', '.join(lost)} - skipped")
                continue
            img = build_composed(entry, raw_dir, size_of(entry, regions), palette, names, report)
        else:
            if not (raw_dir / entry["file"]).is_file():
                continue
            img = build_region(entry, raw_dir, size_of(entry, regions), palette, names, report)
        if img is not None:
            images[name] = img
    for entry in manifest["sprites"]:
        if "from" in entry and entry["name"] in regions:
            img = build_derived(entry, images, palette, names, report)
            if img is not None:
                images[entry["name"]] = img

    out_dir.mkdir(parents=True, exist_ok=True)
    if not images:
        (out_dir / "atlas.json").write_text(json.dumps({"image": None, "frames": {}}) + "\n")
        png = out_dir / "atlas.png"
        if png.exists():
            png.unlink()
        print(f"no raw files found in {raw_dir}: the game keeps its procedural sprites")
        if report:
            print("\n".join(report))
        return

    atlas, frames = pack(images)
    atlas.save(out_dir / "atlas.png", optimize=True)
    (out_dir / "atlas.json").write_text(json.dumps({"image": "atlas.png", "frames": frames}, indent=1) + "\n")
    print(f"packed {len(images)} region(s) into {out_dir / 'atlas.png'} ({atlas.width}x{atlas.height})")
    print("\n".join(report))
    if args.contact:
        big = atlas.resize((atlas.width * 4, atlas.height * 4), Image.NEAREST)
        sheet = Image.new("RGBA", big.size, (58, 58, 70, 255))
        sheet.alpha_composite(big)
        sheet.save(raw_dir / "_contact.png")
        print(f"contact sheet: {raw_dir / '_contact.png'}")


if __name__ == "__main__":
    main()
