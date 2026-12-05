"""Procedural PCB backdrop (inline SVG) for the hero.

This is what visitors see without WebGL / JS, and what the 3D world fades in over. Deterministic
(seeded), so builds are reproducible. Traces are routed with 45-degree bends, like real PCB tracks.
"""

from __future__ import annotations

import random

W, H = 1600, 1000


def _route(rng: random.Random, x0: float, y0: float, length: int) -> list[tuple[float, float]]:
    pts = [(x0, y0)]
    x, y = x0, y0
    direction = rng.choice([(1, 0), (-1, 0), (0, 1), (0, -1)])
    for _ in range(length):
        seg = rng.choice([60, 90, 120, 160])
        x += direction[0] * seg
        y += direction[1] * seg
        pts.append((x, y))
        # 45-degree bend
        dx, dy = direction
        if dx:
            ny = rng.choice([-1, 1])
            d = rng.choice([30, 45, 60])
            x += dx * d
            y += ny * d
            direction = (0, ny) if rng.random() < 0.5 else (dx, 0)
        else:
            nx = rng.choice([-1, 1])
            d = rng.choice([30, 45, 60])
            x += nx * d
            y += dy * d
            direction = (nx, 0) if rng.random() < 0.5 else (0, dy)
        pts.append((x, y))
    return pts


def render_backdrop(seed: int = 2026) -> str:
    rng = random.Random(seed)
    paths: list[str] = []
    pulses: list[str] = []
    vias: list[str] = []
    # bias trace starts toward the right half so the hero text (left) stays calm
    for i in range(34):
        x0 = rng.choice([rng.uniform(700, 1560), rng.uniform(900, 1560), rng.uniform(80, 1500)])
        y0 = rng.uniform(40, H - 40)
        pts = _route(rng, round(x0 / 10) * 10, round(y0 / 10) * 10, rng.randint(2, 4))
        d = "M" + " L".join(f"{x:.0f} {y:.0f}" for x, y in pts)
        paths.append(f'<path class="t" d="{d}"/>')
        if i % 6 == 0:  # a few traces carry an animated signal pulse (CSS; off with reduced motion)
            pulses.append(f'<path class="pulse" pathLength="100" style="--d:{i % 5}" d="{d}"/>')
        for x, y in (pts[0], pts[-1]):
            vias.append(f'<circle class="via" cx="{x:.0f}" cy="{y:.0f}" r="5"/>')

    chips = []
    for cx, cy, w, h, label in ((1390, 330, 200, 200, "SJ-01"), (1060, 760, 150, 110, "U7"), (1480, 760, 110, 150, "U12")):
        x, y = cx - w / 2, cy - h / 2
        pins = []
        for k in range(int(h // 22) - 1):
            py = y + 20 + k * 22
            pins.append(f'<rect class="pin" x="{x - 12:.0f}" y="{py:.0f}" width="12" height="7"/>')
            pins.append(f'<rect class="pin" x="{x + w:.0f}" y="{py:.0f}" width="12" height="7"/>')
        for k in range(int(w // 22) - 1):
            px = x + 20 + k * 22
            pins.append(f'<rect class="pin" x="{px:.0f}" y="{y - 12:.0f}" width="7" height="12"/>')
            pins.append(f'<rect class="pin" x="{px:.0f}" y="{y + h:.0f}" width="7" height="12"/>')
        chips.append(
            "<g class=\"chip\">" + "".join(pins)
            + f'<rect class="body" x="{x:.0f}" y="{y:.0f}" width="{w}" height="{h}" rx="8"/>'
            + f'<circle class="dot" cx="{x + 18:.0f}" cy="{y + 18:.0f}" r="5"/>'
            + f'<text x="{cx:.0f}" y="{cy + 6:.0f}" text-anchor="middle">{label}</text></g>'
        )

    return (
        f'<svg class="board-svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice" '
        'xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">'
        '<g class="traces">' + "".join(paths) + "</g>"
        '<g class="pulses">' + "".join(pulses) + "</g>"
        '<g class="vias">' + "".join(vias) + "</g>"
        + "".join(chips)
        + "</svg>"
    )
