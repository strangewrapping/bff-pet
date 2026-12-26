"""Pixel-exact Celeste-style Whale-Girl Sprite Engine (Option D, 1:1 Original Restoration).

Extracts and renders the 4 lossless original Option-D pixel-art poses
(idle 21x27, run 23x27, dash 27x24, sit 23x23) on a unified 36x34 logical canvas
with zero extra synthetic black outlines, plus faithful 1px derived animation frames
(breathe, blink, 4-frame run, jump, fall, drag swing, happy, sleep breathe).
"""

from __future__ import annotations

import base64
import io
from typing import Dict, List, Optional, Sequence, Tuple

from PIL import Image

# Unified logical canvas size (36x34).
# Character body is ~27 logical px tall -> at 6x scale, ~162px tall on screen (~4x larger than v1).
CANVAS_W = 36
CANVAS_H = 34
ANCHOR_X = 20  # horizontal foot/body center (facing right)
ANCHOR_Y = 31  # ground line (bottom pixel of shoes sits on y = ANCHOR_Y)

# Particle & bubble colors sampled directly from the original sprite palette
PARTICLE_COLORS: Dict[str, Tuple[int, int, int, int]] = {
    "H": (128, 225, 245, 255),  # bright cyan hair highlight
    "L": (86, 172, 232, 255),   # mid sky blue
    "B": (63, 112, 172, 255),   # deeper whale blue
    "W": (245, 249, 252, 255),  # crisp dust / apron white
    "P": (255, 112, 150, 255),  # heart pink
    "O": (42, 40, 62, 255),     # soft slate outline matching original sprite
}

# 100% lossless 1x RGBA sprites extracted from the exact 128x72 grid of Option D
_BASE_SPRITES_B64: Dict[str, str] = {
    "idle": (
        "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"
    ),
    "run": (
        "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"
    ),
    "dash": (
        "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"
    ),
    "sit": (
        "iVBORw0KGgoAAAANSUhEUgAAABcAAAAXCAYAAADgKtSgAAAFZ0lEQVR42pWUfWyW5RXGf+fcz9sW5keDsKUyvmoU5GNBRlp1aHAfGRTa0rUiRRluxmQxU7IwzQxjZmm2gLKPbGQuk0lc+arQFdYXkRAUbBQmBKisGYWZIpTVKkXmJoG+z33O/njqwsj+2f3XnTu5r5z8znVd8pfud/n/juCm4J7dxVFRVJUFNQ2+rbVFJBguRvK/vrsLBihg4gTAXCEqDQsWOxYQSZEAuBBjxAS2tm2hvnaR/7F9iyByrbgAjoiAKGZOgiMONTVL3aJSXv80xUWBfNMcDh09ScX0W3ERDh85QcOCRbTnt4mrgV87uQeQCBiYo664CbXfWOp3NW0k4nDFaX7o8zgguYSDx3vwmFI5YxKbWjdSV9vorTs2SBRBrmYeXVARBMNdQALz5j/sFU3NIFCCsX7hGA519bDmxDCCgDgQAriRI6H3jf2cya9he36LaIbiKjCuuAsiDuaMr15GCIIjfHdSQmPrB/y6u5icgLrgEjAzFOESkRlPVRFCERioe7ZAd0EJkEEhNaW2erGXVc5EgKDwi78K77/ZwajKkZRVjsIsZdysUsbcM4Izr+1j3N2lJFJCxU82UFf9gCcink1KwN1xIIjiKOYBs0iwQNDA2SNHGTPrLvr+fB6Pwvk3DhFzFZQgaC5H/1sDuCcYOVQSFMgQfGqWocv9dQ/5DRNn0/2HFzje/FvOdXZSNmMa0ZUSFz56q4OWWb0UuWRC8TJ9r3UAkAQhESFxF0xkSFgIQBojlgJJEb9f9S0sOo+s3Mxnp0/D3Ojdt4+tX76AhBz9+w4QfJDtd/YBytzdexgxrozUIsm1U0eBYELEmfTgwyxZvp7Zc+9FcgmJBtQLbL3nQ0onT8A1sHdKEfgg4rcx0HWWYhuke/0KduRbJMPi/l+OiaJILoeEwIxvf5OOV18nqBDEUU0YUTmVL9T+lGlzf4hxBUSYUt3E3U82QyhC3BEpZCESBCeLsrhQN7/eZ65qg6D8/dhpht84koKlRAN3x9IrvLNrBYKCgWMcf2UlBS3hq6v6QRJcBM0a5D8mRwEVMHe8UODjv53AVFEN9B09Rok4A+/0oS6IFUBBJIFUmPi1HxGGF6NiCELiVyFxGWKf5CjWwIkdeUQKqMM/3m7hk87rGT9zHU8Nzua5t3dCUO59ehNmKVEDN1cto2RkKVntgYo49qkFLeLukBqFWKC0vBxcQQIWYNzosez/fgMLR1/i/nWdfKUpz+9efgnPDeeG0XegMeXUi8/Q+qdNAkPFpT7UESiYE9OU03te57qbRyMi6NCbApNvm87yRx7n2V+thuB8dOEiwz5Tysd9XVx/x30YEcMICJqlMlBX84DXzm90R2nftU0GOtZzub+fpHCZ/gMb+PHPVnOypxPHGT9hCj94cgXLHn2CXFAGL11g757N9L3yS9rzm7NVZlgE84ilypivP0Zd7SLXRNjR3iz9u9fy4eE2cmqsfuY5XnhxHae6j7Az/3MOPruYoiCkNojFAsnhXSAgQQiaiSfRNbMYxsWeM4yd8wRVVUtcYwoByud+h55dz4Moy7+3kjW/WcvUL9YTJPByfgtTJ01g3qkD3FmxEMdxB3MjhIB0dr3HgupGH1v1OGqCUUBJuHiuF2eQfx3fScl1NyEqfG5kGaqCa+Dcu8dIYwqaEIJSMmwU4sY/P/kAF2N7frPowvqlfsu8xwgqXDx7kt7dz/Peq2uZN2ca86tmogEScdSd8wPvEwKcOd3J/lVL6NrbxITxtxMLKW3L7+Pgtkcpv2UyIgEc5NaJX/KYRoIoiQot7S1iaYGGmkbHQYLiAsHBzLIYIHgAI2A2iJijFBFUKATH3Wlr3yj/BgtGe/9ESfbGAAAAAElFTkSuQmCC"
    ),
}


def _decode_sprite(name: str) -> Image.Image:
    raw = base64.b64decode(_BASE_SPRITES_B64[name])
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def _place_on_canvas(
    sprite: Image.Image,
    dx: int = 0,
    dy: int = 0,
    bottom_y: int = ANCHOR_Y,
    ahoge_local_x: int = 17,
    ahoge_target_x: int = 23,
) -> Image.Image:
    """Place a cropped sprite onto the unified 36x34 canvas aligned by feet & head."""
    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    px = ahoge_target_x - ahoge_local_x + dx
    py = bottom_y - sprite.height + 1 + dy
    canvas.alpha_composite(sprite, (px, py))
    return canvas


def _make_blink_or_happy(idle_canvas: Image.Image, happy: bool = False) -> Image.Image:
    """Replace the 2px vertical eyes on idle with the original sit-style closed eyes."""
    img = idle_canvas.copy()
    px = img.load()
    # On idle placed at (ox=6, oy=5):
    # Original eyes sit at sprite local (13, 10..11) and (17, 10..11)
    # -> canvas coords: left eye x=19, y=15..16; right eye x=23, y=15..16
    skin_top = (236, 169, 146, 255)   # original forehead shadow skin
    skin_mid = (253, 220, 180, 255)   # original main peach skin
    eye_dark = (38, 35, 56, 255)      # original closed-eye slate
    blush = (244, 152, 148, 255)      # warm rosy cheek for happy

    # Clear upper eye pixels to forehead skin
    px[19, 15] = skin_top
    px[23, 15] = skin_top

    if happy:
        # Gentle smiling closed eyes (matching original sit style) + rosy cheeks
        px[18, 16] = eye_dark
        px[19, 16] = eye_dark
        px[22, 16] = eye_dark
        px[23, 16] = eye_dark
        px[17, 17] = blush
        px[18, 17] = blush
        px[23, 17] = blush
    else:
        # Peaceful horizontal closed eyes matching original sit sprite
        px[18, 16] = eye_dark
        px[19, 16] = eye_dark
        px[22, 16] = eye_dark
        px[23, 16] = eye_dark

    return img


def _make_breathe(base_canvas: Image.Image, split_y: int) -> Image.Image:
    """Shift upper body down 1px while keeping lower hem/feet planted on ground."""
    img = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    # Lower half stays anchored
    lower = base_canvas.crop((0, split_y, CANVAS_W, CANVAS_H))
    img.paste(lower, (0, split_y))
    # Upper half drops 1px for a soft idle/sleep breathing pulse
    upper = base_canvas.crop((0, 0, CANVAS_W, split_y))
    img.alpha_composite(upper, (0, 1))
    return img


def _make_walk_alt(run_canvas: Image.Image) -> Image.Image:
    """Clean seamless 1px-bounced run frame preserving 100% original silhouette integrity."""
    img = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    # Lift entire run sprite by 1px for an airy Celeste-style stride bounce
    img.paste(run_canvas.crop((0, 1, CANVAS_W, CANVAS_H)), (0, 0))
    return img


def _make_drag_frame(run_canvas: Image.Image, idle_canvas: Image.Image, phase: int) -> Image.Image:
    """Clean seamless dangling-pose frames alternating between airy run & idle without seam breaks."""
    base = run_canvas if phase == 0 else idle_canvas
    img = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    dx = -1 if phase == 0 else 0
    dy = -1 if phase == 0 else 0
    img.alpha_composite(base, (dx, dy))
    return img


def _build_pose_cache() -> Dict[str, Image.Image]:
    raw_idle = _decode_sprite("idle")  # 21x27, ahoge_x=17
    raw_run = _decode_sprite("run")    # 23x27, ahoge_x=19
    raw_dash = _decode_sprite("dash")  # 27x24, ahoge_x=23
    raw_sit = _decode_sprite("sit")    # 23x23, ahoge_x=19

    # Align all 4 poses cleanly to head center (ahoge_target_x=23) and ground (ANCHOR_Y=31)
    idle_0 = _place_on_canvas(raw_idle, dx=0, dy=0, bottom_y=ANCHOR_Y, ahoge_local_x=17, ahoge_target_x=23)
    idle_1 = _make_breathe(idle_0, split_y=24)
    blink = _make_blink_or_happy(idle_0, happy=False)
    happy = _make_blink_or_happy(idle_0, happy=True)

    run_0 = _place_on_canvas(raw_run, dx=0, dy=0, bottom_y=ANCHOR_Y, ahoge_local_x=19, ahoge_target_x=23)
    walk_1 = _place_on_canvas(raw_idle, dx=0, dy=-1, bottom_y=ANCHOR_Y, ahoge_local_x=17, ahoge_target_x=23)
    walk_2 = _make_walk_alt(run_0)
    walk_3 = _place_on_canvas(raw_idle, dx=0, dy=0, bottom_y=ANCHOR_Y, ahoge_local_x=17, ahoge_target_x=23)

    # Jump & Fall derived faithfully from run and dash
    jump = _place_on_canvas(raw_run, dx=0, dy=-1, bottom_y=ANCHOR_Y, ahoge_local_x=19, ahoge_target_x=23)
    fall = _place_on_canvas(raw_dash, dx=0, dy=1, bottom_y=ANCHOR_Y - 1, ahoge_local_x=23, ahoge_target_x=24)

    # Dash 100% original (floating slightly above ground)
    dash = _place_on_canvas(raw_dash, dx=1, dy=0, bottom_y=ANCHOR_Y - 2, ahoge_local_x=23, ahoge_target_x=25)

    # Sleep 100% original sit pose + soft breathe
    sleep_0 = _place_on_canvas(raw_sit, dx=0, dy=0, bottom_y=ANCHOR_Y, ahoge_local_x=19, ahoge_target_x=23)
    sleep_1 = _make_breathe(sleep_0, split_y=27)

    # Dragged dangling legs (seamless original poses)
    drag_0 = _make_drag_frame(run_0, idle_0, phase=0)
    drag_1 = _make_drag_frame(run_0, idle_0, phase=1)

    return {
        "idle": idle_0,
        "idle_breathe": idle_1,
        "blink": blink,
        "walk_0": run_0,
        "walk_1": walk_1,
        "walk_2": walk_2,
        "walk_3": walk_3,
        "jump": jump,
        "fall": fall,
        "dash": dash,
        "sleep_0": sleep_0,
        "sleep_1": sleep_1,
        "drag_0": drag_0,
        "drag_1": drag_1,
        "happy": happy,
    }


POSE_CACHE: Dict[str, Image.Image] = _build_pose_cache()


def _draw_bubble(img: Image.Image, bubble_char: str, is_sleeping: bool = False) -> None:
    """Draw a tiny crisp pixel-art bubble (heart, z, Z) above the character's head."""
    px = img.load()
    w, h = img.size

    def put(x: int, y: int, rgba: Tuple[int, int, int, int]) -> None:
        if 0 <= x < w and 0 <= y < h:
            px[x, y] = rgba

    if bubble_char == "heart":
        # 5x5 pixel heart floating above head
        ox, oy = 18, 0
        pink = PARTICLE_COLORS["P"]
        hi = (255, 200, 218, 255)
        pattern = [
            ".P.P.",
            "PHPPP",
            "PPPPP",
            ".PPP.",
            "..P..",
        ]
        for j, row in enumerate(pattern):
            for i, ch in enumerate(row):
                if ch == "P":
                    put(ox + i, oy + j, pink)
                elif ch == "H":
                    put(ox + i, oy + j, hi)
    elif bubble_char in ("z", "Z"):
        # Floating sleep z/Z to the top-right of sleeping head
        ox = 26 if bubble_char == "z" else 28
        oy = 5 if is_sleeping else 2
        col = PARTICLE_COLORS["H"] if bubble_char == "z" else PARTICLE_COLORS["W"]
        out = PARTICLE_COLORS["O"]
        pattern = (
            [
                "CCC",
                "..C",
                ".C.",
                "CCC",
            ]
            if bubble_char == "z"
            else [
                "CCCC",
                "...C",
                "..C.",
                ".C..",
                "CCCC",
            ]
        )
        # Subtle 1px dark drop shadow for readability on bright wallpapers
        for j, row in enumerate(pattern):
            for i, ch in enumerate(row):
                if ch == "C":
                    put(ox + i + 1, oy + j + 1, out)
        for j, row in enumerate(pattern):
            for i, ch in enumerate(row):
                if ch == "C":
                    put(ox + i, oy + j, col)


def _apply_eye_glance(img: Image.Image, eye_dx: int) -> None:
    """Subtly shift the 2px vertical eyes 1px left when glancing behind."""
    if eye_dx >= 0:
        return
    px = img.load()
    skin_top = (236, 169, 146, 255)
    skin_mid = (253, 220, 180, 255)
    eye_dark = (38, 35, 56, 255)
    # Restore original right-looking eye positions
    px[19, 15] = skin_top
    px[19, 16] = skin_mid
    px[23, 15] = skin_top
    px[23, 16] = skin_mid
    # Draw eyes shifted 1px left
    px[18, 15] = eye_dark
    px[18, 16] = eye_dark
    px[22, 15] = eye_dark
    px[22, 16] = eye_dark


def _apply_squash(img: Image.Image) -> Image.Image:
    """Gentle 1px landing squash keeping feet anchored at ANCHOR_Y."""
    out = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    lower = img.crop((0, 26, CANVAS_W, CANVAS_H))
    out.paste(lower, (0, 26))
    upper = img.crop((0, 0, CANVAS_W, 26))
    out.alpha_composite(upper, (0, 1))
    return out


def render_frame(
    pose_name: str,
    facing: int = 1,
    particles: Optional[Sequence[Tuple[float, float, str]]] = None,
    bubble_char: Optional[str] = None,
    eye_dx: int = 0,
    squash_y: int = 0,
) -> Image.Image:
    """Render one crisp logical-pixel RGBA frame (36x34) without any extra outline."""
    base = POSE_CACHE.get(pose_name, POSE_CACHE["idle"])
    frame = base.copy()

    if pose_name in ("idle", "idle_breathe") and eye_dx < 0:
        _apply_eye_glance(frame, eye_dx)

    if squash_y > 0:
        frame = _apply_squash(frame)

    # Render world particles in facing-right local logical coordinates
    if particles:
        px = frame.load()
        for lx, ly, ckey in particles:
            ix, iy = int(round(lx)), int(round(ly))
            if 0 <= ix < CANVAS_W and 0 <= iy < CANVAS_H:
                rgba = PARTICLE_COLORS.get(ckey, PARTICLE_COLORS["H"])
                if px[ix, iy][3] == 0:
                    px[ix, iy] = rgba

    if bubble_char:
        _draw_bubble(frame, bubble_char, is_sleeping=pose_name.startswith("sleep"))

    if facing < 0:
        frame = frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT)

    return frame


def get_pose_names() -> List[str]:
    return [
        "idle",
        "idle_breathe",
        "blink",
        "walk_0",
        "walk_1",
        "walk_2",
        "walk_3",
        "jump",
        "fall",
        "dash",
        "sleep_0",
        "sleep_1",
        "drag_0",
        "drag_1",
        "happy",
    ]
