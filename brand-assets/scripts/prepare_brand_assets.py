#!/usr/bin/env python3
"""Prepare production logo assets for Brandzy from the supplied master PNG.

The master image is an RGB PNG with a pure black background. This script:
1. Keeps an untouched copy of the master.
2. Removes the black background with a colour-aware matte (no dark fringe).
3. Isolates the B + growth-arrow symbol with connected components.
4. Writes transparent primary, header, footer, symbol, favicon and app icons.
5. Writes QA composites on all four brand colours.

Requires: Pillow, numpy, scipy.
Usage: python brand-assets/scripts/prepare_brand_assets.py [path-to-master.png]
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import label, maximum_filter

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MASTER = ROOT / "logo" / "brandzy-logo-original.png"

DARK_VOID = (12, 12, 12)
DARK_MAROON = (57, 0, 7)
MAUI_MIST = (240, 244, 245)
SHINING_KNIGHT = (155, 160, 171)


def build_transparent(master: Image.Image) -> tuple[Image.Image, np.ndarray]:
    """Return a full-canvas RGBA image and the component label array."""
    arr = np.array(master.convert("RGB")).astype(np.float32)
    mx = arr.max(axis=2)

    # Connected components above the black-noise floor.
    labels, count = label(mx > 16, structure=np.ones((3, 3)))
    sizes = np.bincount(labels.ravel())
    keep = sizes >= 20
    keep[0] = False
    content = keep[labels]

    # Colour-aware matte: estimate coverage from the brightest pixel in a 3x3
    # neighbourhood, then un-premultiply the observed colour from black.
    local_max = maximum_filter(mx, size=3)
    alpha = np.where(content, mx / np.maximum(local_max, 1e-6), 0.0)
    alpha = np.clip(alpha, 0.0, 1.0)
    alpha[alpha < 0.03] = 0.0

    safe_alpha = np.where(alpha > 0, alpha, 1.0)[..., None]
    unmixed = np.clip(arr / safe_alpha, 0.0, 255.0)
    rgb = np.where(alpha[..., None] >= 0.99, arr, unmixed)

    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA"), labels


def crop_tight(img: Image.Image) -> Image.Image:
    bbox = img.getchannel("A").getbbox()
    return img.crop(bbox) if bbox else img


def pad_transparent(img: Image.Image, pad: int) -> Image.Image:
    canvas = Image.new("RGBA", (img.width + pad * 2, img.height + pad * 2), (0, 0, 0, 0))
    canvas.paste(img, (pad, pad), img)
    return canvas


def fit_width(img: Image.Image, width: int) -> Image.Image:
    if img.width <= width:
        return img
    height = round(width * img.height / img.width)
    return img.resize((width, height), Image.LANCZOS)


def square_tile(symbol: Image.Image, size: int, bg_color, margin_ratio: float = 0.16, radius_ratio: float = 0.2) -> Image.Image:
    """Place the symbol on a square tile with a rounded background."""
    tile = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    radius = round(size * radius_ratio)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    bg = Image.new("RGBA", (size, size), bg_color + (255,))
    tile.paste(bg, (0, 0), mask)

    inner = round(size * (1 - 2 * margin_ratio))
    sym = symbol.copy()
    sym.thumbnail((inner, inner), Image.LANCZOS)
    x = (size - sym.width) // 2
    y = (size - sym.height) // 2
    tile.paste(sym, (x, y), sym)
    return tile


def composite(img: Image.Image, color, pad: int = 40) -> Image.Image:
    canvas = Image.new("RGB", (img.width + pad * 2, img.height + pad * 2), color)
    canvas.paste(img, (pad, pad), img)
    return canvas


def stack_sheet(tiles: list[Image.Image], color=(12, 12, 12)) -> Image.Image:
    width = max(t.width for t in tiles)
    height = sum(t.height for t in tiles)
    sheet = Image.new("RGB", (width, height), color)
    y = 0
    for tile in tiles:
        sheet.paste(tile, (0, y))
        y += tile.height
    return sheet


def main() -> None:
    master_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_MASTER
    logo_dir = ROOT / "logo"
    icon_dir = ROOT / "icons"
    qa_dir = ROOT / "qa"
    for folder in (logo_dir, icon_dir, qa_dir):
        folder.mkdir(parents=True, exist_ok=True)

    source_copy = logo_dir / "brandzy-logo-original.png"
    if master_path.resolve() != source_copy.resolve():
        shutil.copyfile(master_path, source_copy)
        master_path = source_copy

    master = Image.open(master_path).convert("RGB")
    print(f"Master: {master_path.name} {master.size} mode=RGB")

    canvas, labels = build_transparent(master)
    arr = np.array(master).astype(np.float32)
    mx = arr.max(axis=2)

    # The B + arrow is split into several pieces by the logo's black stripes.
    # Keep every piece that lives in the symbol box and exclude the "r".
    symbol_ids = []
    unique = np.unique(labels[240:600, 80:530])
    for cid in unique:
        if cid == 0:
            continue
        ys, xs = np.where(labels == cid)
        if len(xs) < 20:
            continue
        if xs.max() <= 525 and ys.max() <= 600:
            symbol_ids.append(int(cid))
    symbol_mask = np.isin(labels, symbol_ids)
    alpha = np.array(canvas.getchannel("A"))
    symbol_arr = np.array(canvas)
    symbol_arr[~symbol_mask, 3] = 0
    symbol_canvas = Image.fromarray(symbol_arr, "RGBA")
    symbol = crop_tight(symbol_canvas)

    # Full lockup (B + wordmark + tagline).
    full = crop_tight(canvas)
    primary = pad_transparent(full, 32)
    primary.save(logo_dir / "brandzy-logo-primary-transparent.png", optimize=True)
    footer = fit_width(pad_transparent(full, 24), 1200)
    footer.save(logo_dir / "brandzy-logo-footer.png", optimize=True)

    # Header lockup: B + wordmark, no tagline (tagline rows start below y=620).
    header_arr = np.array(canvas)
    header_arr[615:, :, 3] = 0
    header = crop_tight(Image.fromarray(header_arr, "RGBA"))
    header = fit_width(header, 900)
    header.save(logo_dir / "brandzy-logo-header.png", optimize=True)

    # Symbol-only: 512 square transparent canvas.
    symbol_512 = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    sym = symbol.copy()
    sym.thumbnail((432, 432), Image.LANCZOS)
    symbol_512.paste(sym, ((512 - sym.width) // 2, (512 - sym.height) // 2), sym)
    symbol_512.save(logo_dir / "brandzy-logo-symbol.png", optimize=True)

    # Browser + app icons.
    for size in (16, 32):
        square_tile(symbol, size, DARK_VOID, margin_ratio=0.1, radius_ratio=0.22).save(
            icon_dir / f"favicon-{size}x-{size}.png", optimize=True
        )
    ico_sizes = [16, 32, 48]
    ico_tiles = [square_tile(symbol, s, DARK_VOID, margin_ratio=0.1, radius_ratio=0.22) for s in ico_sizes]
    ico_tiles[-1].save(icon_dir / "favicon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes], append_images=ico_tiles[:-1])

    # apple-touch-icon: full-bleed Dark Void square (iOS applies its own mask).
    apple = Image.new("RGBA", (180, 180), DARK_VOID + (255,))
    sym = symbol.copy()
    sym.thumbnail((132, 132), Image.LANCZOS)
    apple.paste(sym, ((180 - sym.width) // 2, (180 - sym.height) // 2), sym)
    apple.convert("RGB").save(icon_dir / "apple-touch-icon.png", optimize=True)

    for size in (192, 512):
        tile = Image.new("RGBA", (size, size), DARK_VOID + (255,))
        sym = symbol.copy()
        sym.thumbnail((round(size * 0.72), round(size * 0.72)), Image.LANCZOS)
        tile.paste(sym, ((size - sym.width) // 2, (size - sym.height) // 2), sym)
        tile.convert("RGB").save(icon_dir / f"icon-{size}.png", optimize=True)

    # QA composites on every brand colour.
    sheet_tiles = [
        composite(fit_width(primary, 720), DARK_VOID),
        composite(fit_width(primary, 720), DARK_MAROON),
        composite(fit_width(primary, 720), MAUI_MIST),
        composite(fit_width(primary, 720), SHINING_KNIGHT),
    ]
    stack_sheet(sheet_tiles).save(qa_dir / "logo-background-check.png", optimize=True)

    symbol_tiles = [
        composite(fit_width(symbol_512, 220), DARK_VOID, 24),
        composite(fit_width(symbol_512, 220), DARK_MAROON, 24),
        composite(fit_width(symbol_512, 220), MAUI_MIST, 24),
        composite(fit_width(symbol_512, 220), SHINING_KNIGHT, 24),
    ]
    row = Image.new("RGB", (sum(t.width for t in symbol_tiles), symbol_tiles[0].height), DARK_VOID)
    x = 0
    for tile in symbol_tiles:
        row.paste(tile, (x, 0))
        x += tile.width
    row.save(qa_dir / "logo-symbol-background-check.png", optimize=True)

    icon_preview = Image.new("RGB", (16 + 32 + 48 + 180 + 192 + 60, 220), MAUI_MIST)
    x = 10
    for name, up in [
        ("favicon-16x-16.png", 2),
        ("favicon-32x-32.png", 2),
        ("favicon.ico", 1),
        ("apple-touch-icon.png", 1),
        ("icon-192.png", 1),
    ]:
        icon = Image.open(icon_dir / name).convert("RGBA")
        if name.endswith(".ico"):
            icon = icon.resize((48, 48), Image.LANCZOS)
        if up > 1:
            icon = icon.resize((icon.width * up, icon.height * up), Image.NEAREST)
        icon_preview.paste(icon, (x, 10), icon)
        x += icon.width + 10
    icon_preview.save(qa_dir / "favicon-check.png", optimize=True)

    print("Logo assets written:")
    for path in sorted(list(logo_dir.glob("*.png")) + list(icon_dir.glob("*"))):
        if path.name == "brandzy-logo-original.png":
            continue
        img = Image.open(path)
        print(f"  {path.relative_to(ROOT)}  {img.size}  {img.mode}  {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
