"""Open Graph image (1200x630) and PNG icons, drawn with Pillow in the black-PCB style.

Fonts come from the self-hosted @fontsource-variable packages in node_modules (Pillow's FreeType
reads WOFF2). If they are missing, Pillow's bundled default font is used so the build still works.
"""

from __future__ import annotations

import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from .config import FONTS_DIR, REVISION

BG = (10, 14, 12)
BOARD = (16, 22, 19)
GOLD = (212, 168, 75)
SILK = (237, 234, 224)
CYAN = (54, 226, 217)
MUTED = (154, 165, 159)
AMBER = (255, 176, 32)

S = 2  # supersampling factor

_GROTESK = FONTS_DIR / "space-grotesk" / "files" / "space-grotesk-latin-wght-normal.woff2"
_MONO = FONTS_DIR / "jetbrains-mono" / "files" / "jetbrains-mono-latin-wght-normal.woff2"


def _font(path: Path, size: int, weight: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        f = ImageFont.truetype(str(path), size)
        try:
            f.set_variation_by_axes([weight])
        except OSError:
            pass
        return f
    except OSError:
        return ImageFont.load_default(size)


def _alpha(color: tuple[int, int, int], a: float) -> tuple[int, int, int, int]:
    return (*color, int(255 * a))


def _trace(d: ImageDraw.ImageDraw, pts: list[tuple[float, float]], color, width: int) -> None:
    pts = [(x * S, y * S) for x, y in pts]
    d.line(pts, fill=color, width=width * S, joint="curve")
    for x, y in (pts[0], pts[-1]):
        r = (width + 3) * S
        d.ellipse((x - r, y - r, x + r, y + r), outline=color, width=max(1, width * S // 2 + 1))


def _chip(d: ImageDraw.ImageDraw, box: tuple[int, int, int, int], label: str, sub: str, mono, mono_small) -> None:
    x0, y0, x1, y1 = (v * S for v in box)
    pin_w, pin_l, gap = 7 * S, 16 * S, 22 * S
    # pins
    for y in range(y0 + 24 * S, y1 - 16 * S, gap):
        d.rectangle((x0 - pin_l, y, x0, y + pin_w), fill=_alpha(GOLD, 0.9))
        d.rectangle((x1, y, x1 + pin_l, y + pin_w), fill=_alpha(GOLD, 0.9))
    for x in range(x0 + 24 * S, x1 - 16 * S, gap):
        d.rectangle((x, y0 - pin_l, x + pin_w, y0), fill=_alpha(GOLD, 0.9))
        d.rectangle((x, y1, x + pin_w, y1 + pin_l), fill=_alpha(GOLD, 0.9))
    d.rounded_rectangle((x0, y0, x1, y1), radius=10 * S, fill=(22, 28, 25, 255), outline=_alpha(GOLD, 0.55), width=2 * S)
    d.ellipse((x0 + 18 * S, y0 + 18 * S, x0 + 30 * S, y0 + 30 * S), outline=_alpha(SILK, 0.6), width=2 * S)
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    d.text((cx, cy - 12 * S), label, font=mono, fill=SILK, anchor="mm")
    d.text((cx, cy + 34 * S), sub, font=mono_small, fill=_alpha(MUTED, 1), anchor="mm")


def render_og(out: Path, name: str, headline: str, tagline: str, footer: str, status: str) -> None:
    W, H = 1200, 630
    img = Image.new("RGBA", (W * S, H * S), BG + (255,))
    d = ImageDraw.Draw(img, "RGBA")

    # dot grid
    for y in range(12, H, 24):
        for x in range(12, W, 24):
            d.ellipse(((x - 1) * S, (y - 1) * S, (x + 1) * S, (y + 1) * S), fill=(34, 44, 39, 255))

    # board
    d.rounded_rectangle((28 * S, 28 * S, (W - 28) * S, (H - 28) * S), radius=18 * S, fill=BOARD + (255,),
                        outline=_alpha(GOLD, 0.28), width=2 * S)
    # fiducials
    for fx, fy in ((58, 58), (W - 58, H - 58)):
        d.ellipse(((fx - 9) * S, (fy - 9) * S, (fx + 9) * S, (fy + 9) * S), outline=_alpha(GOLD, 0.7), width=2 * S)
        d.ellipse(((fx - 3) * S, (fy - 3) * S, (fx + 3) * S, (fy + 3) * S), fill=_alpha(GOLD, 0.9))

    # traces (45-degree routing) into the chip on the right
    rng = random.Random(7)
    chip = (870, 215, 1070, 415)
    for i in range(7):
        y = 246 + i * 26
        x_bend = 800 + rng.randint(-10, 20)
        dy = rng.choice([-36, -22, 22, 36])
        start_y = y + dy
        _trace(d, [(748, start_y), (x_bend - abs(dy), start_y), (x_bend, y), (chip[0] - 16, y)],
               _alpha(GOLD, 0.5 if i % 3 else 0.85), 3)
    for i in range(5):
        x = 900 + i * 40
        _trace(d, [(x, chip[3] + 16), (x, 470), (x + 60, 530), (x + 60, 560)], _alpha(GOLD, 0.45), 3)
    for i in range(4):
        x = 912 + i * 44
        _trace(d, [(x, chip[1] - 16), (x, 150), (x - 50, 100), (x - 50, 70)], _alpha(GOLD, 0.4), 3)
    # signal pulse glow on one trace
    glow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    g.line([(812 * S, 298 * S), (852 * S, 298 * S)], fill=_alpha(CYAN, 0.95), width=6 * S)
    glow = glow.filter(ImageFilter.GaussianBlur(6 * S))
    img.alpha_composite(glow)
    d = ImageDraw.Draw(img, "RGBA")
    d.line([(814 * S, 298 * S), (850 * S, 298 * S)], fill=_alpha(CYAN, 1), width=3 * S)

    mono_l = _font(_MONO, 26 * S, 600)
    mono_s = _font(_MONO, 15 * S, 500)
    _chip(d, chip, "SJ-01", "PYTHON · CAN · AI", mono_l, mono_s)

    # text block
    grot_name = _font(_GROTESK, 88 * S, 650)
    grot_head = _font(_GROTESK, 30 * S, 500)
    mono = _font(_MONO, 18 * S, 500)
    mono_tag = _font(_MONO, 20 * S, 400)
    x = 84
    d.text((x * S, 96 * S), f"SJ-01 · {REVISION} · PORTFOLIO", font=mono, fill=_alpha(GOLD, 1))
    d.line([(x * S, 132 * S), ((x + 520) * S, 132 * S)], fill=_alpha(GOLD, 0.45), width=1 * S)
    d.text((x * S - 4 * S, 150 * S), name, font=grot_name, fill=SILK)
    _wrap(d, headline, (x * S, 268 * S), grot_head, SILK, 600 * S, 40 * S)
    _wrap(d, tagline, (x * S, 372 * S), mono_tag, MUTED, 600 * S, 30 * S)

    # status LED + footer
    d.ellipse(((x) * S, 494 * S, (x + 12) * S, 506 * S), fill=_alpha(AMBER, 1))
    d.text(((x + 24) * S, 500 * S), status, font=mono, fill=SILK, anchor="lm")
    d.text((x * S, 548 * S), footer, font=mono, fill=_alpha(MUTED, 1), anchor="lm")

    out.parent.mkdir(parents=True, exist_ok=True)
    img.resize((W, H), Image.LANCZOS).convert("RGB").save(out, "PNG", optimize=True)


def _wrap(d, text, xy, font, fill, max_w, line_h) -> None:
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if d.textlength(trial, font=font) <= max_w:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    x, y = xy
    for i, line in enumerate(lines):
        d.text((x, y + i * line_h), line, font=font, fill=fill)


def render_icon(out: Path, size: int) -> None:
    """Square chip icon (apple-touch-icon / favicon PNG), matching favicon.svg."""
    k = 8
    N = size * k
    img = Image.new("RGBA", (N, N), BG + (255,))
    d = ImageDraw.Draw(img, "RGBA")
    m = N * 0.22
    pin = N * 0.06
    for i in range(3):
        c = m + (N - 2 * m) * (i + 1) / 4
        for a, b in ((c - pin / 2, c + pin / 2),):
            d.rectangle((m - N * 0.1, a, m, b), fill=GOLD)
            d.rectangle((N - m, a, N - m + N * 0.1, b), fill=GOLD)
            d.rectangle((a, m - N * 0.1, b, m), fill=GOLD)
            d.rectangle((a, N - m, b, N - m + N * 0.1), fill=GOLD)
    d.rounded_rectangle((m, m, N - m, N - m), radius=N * 0.06, fill=BOARD + (255,), outline=GOLD, width=max(1, int(N * 0.025)))
    f = _font(_GROTESK, int(N * 0.26), 700)
    d.text((N / 2, N / 2 + N * 0.01), "SJ", font=f, fill=SILK, anchor="mm")
    d.ellipse((m + N * 0.06, m + N * 0.06, m + N * 0.11, m + N * 0.11), fill=CYAN)
    out.parent.mkdir(parents=True, exist_ok=True)
    img.resize((size, size), Image.LANCZOS).convert("RGB").save(out, "PNG", optimize=True)
