"""Deterministic Option D v2 (30-frame) sprite sheet builder for BFF-Pet.

Reads frozen CORE-ASSET-01 (manifest.json) and CORE-ASSET-02
(whale_maid_sheet.png) slices for the 11 unchanged base poses, decodes 12
lossless 1:1 pixel-grid sprites extracted from approved Option D v2 sheets
(strictly quantized into the frozen CORE-ASSET-02 RGBA palette), derives 3
seamless 1px breathing frames, and exports deterministic frames, horizontal
sheet, manifest.json, and 6x visual inspection sheets.
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

from PIL import Image, ImageDraw

RGBA = Tuple[int, int, int, int]
REPO_ROOT = Path(__file__).resolve().parents[3]
FROZEN_DIR = REPO_ROOT / "assets" / "sprites" / "option-d"
FROZEN_MANIFEST_PATH = FROZEN_DIR / "manifest.json"
FROZEN_SHEET_PATH = FROZEN_DIR / "whale_maid_sheet.png"

OUT_DIR = Path(__file__).resolve().parent
FRAMES_DIR = OUT_DIR / "frames"
OUT_SHEET_PATH = OUT_DIR / "whale_maid_v2_sheet.png"
OUT_MANIFEST_PATH = OUT_DIR / "manifest.json"
EVIDENCE_DIR = REPO_ROOT / "docs" / "evidence" / "TASK-005"

ALPHA_THRESHOLD = 16
TRANSPARENT: RGBA = (0, 0, 0, 0)

CLIPS_SPEC: Dict[str, Dict[str, object]] = {
    "idle": {"frames": ["idle", "idle_breathe"], "loop": True, "durationMs": 520},
    "walk": {
        "frames": ["walk_0", "walk_1", "walk_2", "walk_3", "walk_4", "walk_5"],
        "loop": True,
        "durationMs": 155,
    },
    "jump": {"frames": ["jump"], "loop": False, "durationMs": 240},
    "fall": {"frames": ["fall_mid"], "loop": True, "durationMs": 180},
    "fall_low": {"frames": ["fall_low"], "loop": True, "durationMs": 180},
    "fall_mid": {"frames": ["fall_mid"], "loop": True, "durationMs": 180},
    "fall_high": {"frames": ["fall_high"], "loop": True, "durationMs": 140},
    "land": {"frames": ["land_squash"], "loop": False, "durationMs": 140},
    "dash": {"frames": ["dash"], "loop": False, "durationMs": 180},
    "sleep": {"frames": ["sleep_0", "sleep_1"], "loop": True, "durationMs": 680},
    "drag": {"frames": ["drag_0", "drag_1"], "loop": True, "durationMs": 160},
    "happy": {"frames": ["happy"], "loop": False, "durationMs": 650},
    "wall_cling": {"frames": ["wall_cling_0", "wall_cling_1"], "loop": True, "durationMs": 420},
    "wall_enter": {"frames": ["wall_enter"], "loop": False, "durationMs": 240},
    "wall_peek": {"frames": ["wall_peek_0", "wall_peek_1", "wall_peek_0", "wall_peek_shy"], "loop": True, "durationMs": 540},
    "floor_loaf": {"frames": ["floor_loaf_0", "floor_loaf_1"], "loop": True, "durationMs": 540},
    "cover_eyes": {"frames": ["cover_eyes_0", "cover_eyes_1"], "loop": True, "durationMs": 400},
}

# Lossless 1:1 RGBA PNG payloads extracted from approved Option D v2 sheets
# and strictly quantized to the frozen CORE-ASSET-02 RGBA palette.
_V2_BASE_SPRITES_B64: Dict[str, str] = {
    "walk_0": (
        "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"
    ),
    "walk_1": (
        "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"
        "TkSuQmCC"
    ),
    "walk_2": (
        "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"
    ),
    "walk_3": (
        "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"
    ),
    "walk_4": (
        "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"
        "/gV3NjwbfmOv5QAAAABJRU5ErkJggg=="
    ),
    "walk_5": (
        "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"
        "SUVORK5CYII="
    ),
    "wall_cling": (
        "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"
    ),
    "floor_loaf": (
        "iVBORw0KGgoAAAANSUhEUgAAABsAAAATCAYAAABhh3Y4AAAEQklEQVR42rWVW2yURRTHf2fmWywN"
        "lxYLBYogFUiXLl1LyqZGMVFCpMECDahRMS0Jl1SjD/rgi4QaefaBBJWbgICJxAZSiyWa8EJUhA1t"
        "2V4W2kKRLuWy20qbStN+840Pu11rIokQnbeZOfM/53/O/5yB/3EFCsvs+L38J6BF5VZbD+N5GGvR"
        "IijH4cuvd/HWK9W0t50WAOeRI9app8al6WItkY44TxfMwloL1qPxSi+VG7aiHd+jM1saXGef3LEX"
        "MWCs4dsN08HzaGy7hfIJCo2HIbgwl6bLMapefZuW1gZ5aGf+xatswc7DCIL2hOPrc2iK9vJJu4OY"
        "pI3VoBA8kuWyWDq2V9HS2iDOw9RlUc0B8kLZ9JzvoyYwyvoTd1H4YAxYJ8G9lBNBmBfKImqT9+rf"
        "OjPuKACx8/0IwvY2H33N7cwKZZFfkoNoYUEomydCWeSFsuk7e568UDYeUPZjHcHgGuv8W1bTnqvC"
        "cw3iKAQhcS7M46Ul3PylH2MN/eFGYBlAOoU3fo4D4DgOeObBagwUldsxNotqDtBx7CiDx64CkDl3"
        "AbkvPJusjbbEz4b57pluNrnFaNGgAZ/mkFNPlfsyrusyYh7gLFBUbufMnkcifhs3L4TnGvT9+xz9"
        "tAqAN98/hLe8FOsoEuFG6pffwroQDzemMepLYwD0hxuZOCOHf+wz/+JVdk7uXAD+GLmPv7IKg8f8"
        "zZvZ+OFXlK8tSdsqI9SV3Ej2kJORdvCXQTIzPQd30N52+u9qHGMEYLBk+CYQ3VFJwceHAZhfWUnd"
        "/n3pOogHkwPTCaz7Au34aK7dAtYDIFixB2MtM8reSeM74xlh3GRAYjEWcqblErvZzd1zF8guKSZ+"
        "LsxUf1FS5sYiIohYWk9WJ9lZ8FJ4zSe2AbByv2DGSz9QWGYfK1yZPvSsoBFEa+bMzudO/S4u12xi"
        "qKuJgc4oiR8+T9lZBiJxrEiyv8aNCIsmWLGHaUVLGPWSIajgktV2QuFLKNForehP3AFj6bnRRW/s"
        "Gj23rpE5MROtFR9tXsFo5xl8OoNrO7fiKFh7diZHDv7EUFeCwchtghV7WLp+H0vW7WZCfimSkUmG"
        "1knm/sWrbMbCFUzJL2Dw1xOM3OsF7ZD94hasdRnq7kL3XGB4eJBvavfzxmvVzJyRh2jN9d860SKg"
        "HTAuh45/hiiHbRs/wMNF4TA8PJiejY7WCtfRDFyNMjm0loErLUxa6EewWOVjtPMMw9bS1trA9e6b"
        "jIyOIKlII5fqUEqwnae4dzHG86+/l/wFTlZjlMY3v4w15e+i1WrbHDklTkvke/Ebz/qKKxi6G2PS"
        "U4sY6u5iyoICEg27OVK7l4miaYr2Eol2orUi3teLtpqmyzGsaynOVExZNheMS9bkqYgoHDPKhUsd"
        "/J5IYFI1k/Gyx7hopdKXY+nRSiGicFNqTc/L1Ec5Zjd+jeFopWiOnBKAPwEvENyEZH6POAAAAABJ"
        "RU5ErkJggg=="
    ),
    "cover_eyes": (
        "iVBORw0KGgoAAAANSUhEUgAAABkAAAAcCAYAAACUJBTQAAAFBklEQVR42rWWfUyWVRjGf+ecB4gv"
        "pyKYZWZLTfLN1yYxLWurrRIThSxbzQ9Sp6VlH1vfa7HVmpm52dRFTsM2XdZcIkRoc2vLlhnJZ4CK"
        "ZQiBaVKmqbzPOXd/PPQGwUBXnf/O85xzX+e6r/u+zoH/YYTDM6Tr3Ps3wQpffE5WldRh/QgARikA"
        "Nm5dw9z7O6S+rkxdMkhoXJYYrfGVwvk+jVfdzoHyFWh3FhWXgEJR1dDKQ7MWdNunLhpgfLakTH2U"
        "ITdloJTw0aw0nFik4zwHj/4GQIcoxo0dyuGDbTww+xFqq4svnkk4nCvX5Rdg/WD+Qe4QKhtaWVUf"
        "yzkcztfBiT2Nqv8FTSxXznoa60ekvq5M6YtJ0TUvrWfExCEoo3g+/Tz3bf+Z12o9zlv3d3BPo1AI"
        "gkMYs3BKNEa/IJiA7A9fn0Q5WNkQT3t5BQDD0xNxvuXqzBSuzUhlROZgTu37liszBwGQvbuYcDhX"
        "Lkl4J0L7N/tJmZSJAE2HznCyvAK4McoEoGV/OwCCYP3z/TOJHZ7B0cJNHHlvAye+/IoBGRNRNvjX"
        "XtVAyaQWlKcR3+F8CxFLYXwxF90n4fAMcXhsWZ1HhygWPL+FwTdnYsXSvq+CokktAJzY9210T8mt"
        "bbhz8PMXX5M4MAnjxfQNYv0IYxctZs5zhcy8ZwK+ZzDKYMVSNKmFHeWNAJTernHngiL465vvUmna"
        "9gb1dWWqT5CIgMUxcv48ija/jwc4Ixhr2FHeyNy8yTgMWwr3kpMxih3ljcyZezPKCGsW7oo6gNdX"
        "qka/shGH4HxLwvCRDJucie87NI6cjFGI0mix3bvbBLaVEudo66+E//IjjaK9vAJlPBreXA5Adf4i"
        "knIWcKbmOIdKa5jz8C0kpacxN28yh0pr0KNn8sKKZ0Cr/oV3dJqptRjj8e629czLmU+M1uAsyTkP"
        "k3fvU2y6/Bh3vF7GBT9CZe0nWLE8OW8ZtXW7VJ/eFRqXJWNe3cyv+/ZjbQD2S9l6EhOSGTQwFYDm"
        "400MTEhEx8Wxen0+eQ8uZ/gVVwPwY1Mj/buw8Th9oAKLxhhHa8laAE6fPc3ZP37HaE1VVRHiXNcc"
        "03zsCGgVBehTk9rqYnWieB3av0BryVpqqneydfsmIs5hRche+jhaabT2UNqj8mALFzoipN65CPOP"
        "BHld04PxovYMUFW1U4X8iBilqDp8nPmzl3BZjMfmDwsAqGxoiwaKN7HExcbQtntDNxbdNAmNz5a0"
        "qUtoLVnbYxFA+vVTJTF+AEoF+uz/ZhvS6VYiAuKYMHEW1ZVFPfbqriVrI8Kw6Y8RGp8t/7ywBiQO"
        "wGjQSpEyKA0nDkQCAAAlHDiwvcf93qO60q+fKmlZyxDrOPXZO0GdO8GKkJSQjFaKQSlpnacSdu5+"
        "GyMBG6UgK2s5zceOUPvdpz3TFbphmuCElLuWIuI4c6iS5NBNnd4SdPTJPQXExyQwZHBqZ/V1iWMF"
        "jMIzQvOxJiq76AqgQuOyJPXuxTjlBQz2FIAyYH1yn322G+2PV67EaI3yPC4fehVaCU5UFKj5p+97"
        "sAiqSyvaygoCMzMetTWlfy96ywvyKxZrHfV1ZSocniGfvzwd19HBba+WgPHYmz+DKfk7ewUA8LoF"
        "7aVXevO05FAqYkygmfVJCg+Nel1vQ1/yi854OK25IXsdtTWlymiNdjZq6/8JiFEeuU/sIjYmPnhr"
        "Wcu0x/dEHxy9jT8B/F8tzx2BSKIAAAAASUVORK5CYII="
    ),
    "fall_low": (
        "iVBORw0KGgoAAAANSUhEUgAAABgAAAAdCAYAAACwuqxLAAAFU0lEQVR42q2Wf2xW5RXHP+c+94VC"
        "S7ADqwHMthhS+/ZtX6pdGArJohu2tDBEMonyB1ECgSImJs4Yf5E4NRJ1TMZgCdRCDOoCFqv8qIGY"
        "iKkFq6WWt2/f1kCpVFApdcxJ7Xuf5+yP2xZq6Ri456977j33fJ9znu/5ngf+zytWOFcvtv2fEiwv"
        "WqJGBIyPDdIYEf6++VmWLklrsmWfXDFAXrREjfEwCCIeDUeqSbV9RTR3En3qSCQ6ue+eFRg/cuVp"
        "50VLdObqap3/j1Na19qlzjkNgj5NtHZporVLG5NfqrVOk62nNJZfOlgm+V+CTylfRVbxzQRBwM67"
        "skmkTvOtwl9axw7zVwPfH+vgROVTJFv2yWVLZIM0GdMKUas8W+j4w65zwNgR/V1gmbqoiBOVoe1d"
        "bvc5pRV4vkENPP6Zx5m6Q1i1TJqRzaQZ2QCDz2fqDnHDrRMxCHe+9y6xgjl62QyypxfjAosRQ09D"
        "IxNmTQfg5OGzaODoaWhETXHoHDGcPHwWQfAFEPPfM/Cn/JqOqkpaX93MmY8byC4uwgUWABNYeo98"
        "xq54avAdwKvUoChpVYy6kWkayy/VH4Lv2fHKSgAWP7qdib8qxqql++AhsjjPG7P+CWTRU9+IDSzv"
        "3PI5kMU3Bw+TeU0WfdaODGBVyV26ivsermTewlv7OedAoXp6J96oUQDMXFPDh2vm9f+Vxcwn32L8"
        "7cvo2vnyyCyKx+fp1Ke34FB+seR+aqoqkcgorFN8Yxg/bTJqBTUe2IBxsWtRK+CHXe0Zgw3Sl2ZR"
        "XrREpz69ZdDuaWhkfG5hmIDvoW6A7x5iHU3Vy8NvRhF1HNmxDE8EIzIcIFYwR2/601YciiNsxnOp"
        "BOeOtYbOVrBquX2j4V+fdiJGUfFQuRCmYP4GsqO5+MYfDmAQDB7d9Q0oyvGtW4dkd+y1rXga7uze"
        "qiRlq/dz7pMv+K75K+ILtxCbv4lr77i/v0H7hgP0WYvF0b1vIxERZPRQ0Uof/4C255ZDxPDSusd4"
        "ad1jnIjfxcK/NVD1+ithWcSQ+vNqmltqh6tpsmWfjNm8SQH60hb9ITyo3vYDGOMx5fpfEmjA6d3r"
        "yXthN3NmPzj477TcyWSOHcfZ97cwINWXlOu+E/VYVc7sPxAG9iO0JPZSMnsl1sDpLzoxngdq2VO7"
        "DlRAPJwLsA4yM7KI5ZeqqKO5pXY4TY8m9gpAPDJGEzUrQB3fbl/HnvfWE8svByAzI5N39jcy97dF"
        "KB6CpfajVnrT58kcPYa/Vq5lWlc9s57gghYNaPgAQFNTtRQuCNQGaRJvL6eo8PcYEXqtZcO2Fxkj"
        "hmTb12EJ1fH8I89hgzT/tgER3/CbNTU0t9SKXAyQU1ZB996NNDXvliEz1gYAZGSMC9nmQf3hN1FV"
        "RARVBXXkF5RT9eYGFi9YTnv7fhnGIptWfva7pVw8kbABoycVDJoiSvaEHNRZwIbBAcQjcXQPDyxa"
        "NRh8CMDRxF75unYDTnxyyiqIFc7VWH6pTpi9EoxBjcERMGHidWCV8vKHEPEBS2Oqi8ZUF+VlD4IZ"
        "eqwy0ME4JaesAptWvkvWMb7wNgBuy88M9b9bqd+8FoCfT74RjOAbxY94dBzrIOgv48XnCCB50RLN"
        "ubMCExF6Ukl62w9c6GwTyoBYi1XFiPDhMwuY+eRbF7boCXVr78add8x4YueQHgCQeEGZ9tn+ISIy"
        "BP1SKvvJjqWIOmLzNwGQeDsUu6KF22hqqparvmTF4/PUtu1S27ZLc6MhCWIFc7S8rELzoiU64lS8"
        "EpC7/3iAVFs7qYEyiKGj8/iwslz9vTO/VH9897zc+g//g3B1Eq4ZXwAAAABJRU5ErkJggg=="
    ),
    "fall_high": (
        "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"
    ),
    "land_squash": (
        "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"
        "SUVORK5CYII="
    ),
}

def load_frozen_slices() -> Tuple[dict, Dict[str, Image.Image], Set[RGBA]]:
    """Slice all 15 frozen frames directly from CORE-ASSET-01 and CORE-ASSET-02."""
    manifest = json.loads(FROZEN_MANIFEST_PATH.read_text(encoding="utf-8"))
    sheet = Image.open(FROZEN_SHEET_PATH).convert("RGBA")
    fw, fh = int(manifest["frame_width"]), int(manifest["frame_height"])
    slices = {
        str(e["pose"]): sheet.crop((int(e["index"]) * fw, 0, (int(e["index"]) + 1) * fw, fh)).copy()
        for e in manifest["frames"]
    }
    palette: Set[RGBA] = set(sheet.getdata())
    palette.add(TRANSPARENT)
    return manifest, slices, palette


def decode_base_sprite(name: str) -> Image.Image:
    """Decode an embedded lossless 1:1 RGBA base sprite."""
    raw = base64.b64decode(_V2_BASE_SPRITES_B64[name])
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def place_on_canvas(sprite: Image.Image, fw: int, fh: int, px: int, py: int) -> Image.Image:
    """Place a cropped 1:1 sprite onto the unified 36x34 transparent canvas."""
    canvas = Image.new("RGBA", (fw, fh), TRANSPARENT)
    canvas.alpha_composite(sprite, (px, py))
    return canvas


def make_breathe_frame(base: Image.Image, split_y: int) -> Image.Image:
    """Shift upper body down 1px over a clean anatomical seam while lower anchor stays fixed."""
    fw, fh = base.size
    out = Image.new("RGBA", (fw, fh), TRANSPARENT)
    out.paste(base.crop((0, split_y, fw, fh)), (0, split_y))
    out.alpha_composite(base.crop((0, 0, fw, split_y)), (0, 1))
    return out


def apply_pixel_edits(img: Image.Image, edits: Dict[Tuple[int, int], RGBA]) -> None:
    """Apply surgical frozen-palette pixel touch-ups directly onto a frame."""
    px = img.load()
    for (x, y), rgba in edits.items():
        px[x, y] = rgba


def build_extended_poses(slices: Dict[str, Image.Image], fw: int, fh: int) -> Dict[str, Image.Image]:
    """Assemble all 15 new poses aligned to Option D anchor (20, 31) and head axis (x=23)."""
    walk_0 = place_on_canvas(decode_base_sprite("walk_0"), fw, fh, px=3, py=4)
    walk_1 = place_on_canvas(decode_base_sprite("walk_1"), fw, fh, px=3, py=4)
    walk_2 = place_on_canvas(decode_base_sprite("walk_2"), fw, fh, px=1, py=2)
    walk_3 = place_on_canvas(decode_base_sprite("walk_3"), fw, fh, px=3, py=4)
    walk_4 = place_on_canvas(decode_base_sprite("walk_4"), fw, fh, px=3, py=4)
    walk_5 = place_on_canvas(decode_base_sprite("walk_5"), fw, fh, px=1, py=2)

    # Restore crisp 1x2 dark slate-blue left eye on walk_2 and clear 2px smudge next to walk_5 left eye.
    apply_pixel_edits(walk_2, {
        (19, 11): (239, 170, 147, 255),
        (18, 12): (239, 170, 147, 255),
        (18, 13): (253, 218, 176, 255),
        (19, 12): (44, 45, 74, 255),
        (19, 13): (41, 42, 72, 255),
    })
    apply_pixel_edits(walk_5, {
        (18, 12): (240, 174, 155, 255),
        (18, 13): (253, 218, 176, 255),
    })

    fall_low = place_on_canvas(decode_base_sprite("fall_low"), fw, fh, px=3, py=2)
    fall_high = place_on_canvas(decode_base_sprite("fall_high"), fw, fh, px=3, py=2)
    land_squash = place_on_canvas(decode_base_sprite("land_squash"), fw, fh, px=1, py=6)

    # wall_cling_0/1: hands + both bent legs/shoes firmly pressed on right wall x=31
    wall_cling_0 = place_on_canvas(decode_base_sprite("wall_cling"), fw, fh, px=10, py=1)
    wc_clear = {
        (x, y): TRANSPARENT
        for y in range(22, 33)
        for x in range(25, 32)
        if not (x == 25 and y <= 24)
    }
    wc_clear[(24, 28)] = TRANSPARENT
    wc_clear[(24, 29)] = TRANSPARENT
    apply_pixel_edits(wall_cling_0, wc_clear)
    wc_out: RGBA = (44, 43, 73, 255)
    wc_shoe: RGBA = (55, 53, 86, 255)
    wc_skirt: RGBA = (72, 72, 108, 255)
    wc_sk_l: RGBA = (254, 219, 175, 255)
    wc_sk_m: RGBA = (252, 221, 178, 255)
    wc_sk_s: RGBA = (240, 174, 155, 255)
    apply_pixel_edits(wall_cling_0, {
        (26, 21): wc_out, (27, 21): wc_out, (28, 21): wc_out,
        (26, 22): wc_sk_m, (27, 22): wc_sk_l, (28, 22): wc_sk_l, (29, 22): wc_out,
        (26, 23): wc_sk_s, (27, 23): wc_sk_l, (28, 23): wc_sk_l, (29, 23): wc_sk_m, (30, 23): wc_out,
        (26, 24): wc_out, (27, 24): wc_sk_s, (28, 24): wc_sk_m, (29, 24): wc_sk_l, (30, 24): wc_out, (31, 24): wc_out,
        (25, 25): wc_out, (26, 25): wc_skirt, (27, 25): wc_out, (28, 25): wc_sk_s, (29, 25): wc_shoe, (30, 25): wc_shoe, (31, 25): wc_out,
        (25, 26): wc_sk_s, (26, 26): wc_sk_m, (27, 26): wc_out, (28, 26): wc_out, (29, 26): wc_out, (30, 26): wc_out, (31, 26): wc_out,
        (24, 27): wc_out, (25, 27): wc_out, (26, 27): wc_sk_s, (27, 27): wc_sk_m, (28, 27): wc_out,
        (26, 28): wc_out, (27, 28): wc_sk_s, (28, 28): wc_sk_m, (29, 28): wc_out,
        (27, 29): wc_out, (28, 29): wc_shoe, (29, 29): wc_shoe, (30, 29): wc_shoe, (31, 29): wc_out,
        (28, 30): wc_out, (29, 30): wc_shoe, (30, 30): wc_shoe, (31, 30): wc_out,
        (29, 31): wc_out, (30, 31): wc_out, (31, 31): wc_out,
    })
    wall_cling_1 = make_breathe_frame(wall_cling_0, split_y=23)

    # wall_enter & wall_peek_*: composed directly from frozen Option D head + gripping hands flush at x=31
    p_out: RGBA = (44, 43, 73, 255)
    p_white: RGBA = (254, 254, 254, 255)
    p_cuff: RGBA = (203, 210, 222, 255)
    p_sk_l: RGBA = (254, 219, 175, 255)
    p_sk_m: RGBA = (252, 221, 178, 255)
    p_sk_s: RGBA = (240, 174, 155, 255)

    def make_wall_enter(src_idle: Image.Image) -> Image.Image:
        out = Image.new("RGBA", (fw, fh), TRANSPARENT)
        opx, spx = out.load(), src_idle.load()
        for y in range(fh):
            for x in range(fw):
                sx = x - 10
                if 0 <= sx < fw and x <= 31 and spx[sx, y][3] > 0:
                    opx[x, y] = spx[sx, y]
        return out

    def make_wall_peek(head_src: Image.Image, shift_x: int, shift_y: int, upper_hand: bool = True) -> Image.Image:
        flipped = head_src.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        out = Image.new("RGBA", (fw, fh), TRANSPARENT)
        opx, spx = out.load(), flipped.load()
        for y in range(5, 21):
            for x in range(fw):
                if (y == 20 and x < 19) or (y == 19 and x < 14):
                    continue
                pv = spx[x, y]
                if pv[3] > 0:
                    dx, dy = x + shift_x, y + shift_y
                    if 0 <= dx <= 31 and 0 <= dy < fh:
                        opx[dx, dy] = pv
        for dx in range(16, 32):
            by = 19 + shift_y
            if opx[dx, by][3] > 0 and opx[dx, by + 1][3] == 0:
                opx[dx, by + 1] = p_out
        dy0 = shift_y - 3
        hands: Dict[Tuple[int, int], RGBA] = {
            (28, 20 + dy0): p_out, (29, 20 + dy0): p_out, (30, 20 + dy0): p_out, (31, 20 + dy0): p_out,
            (27, 21 + dy0): p_out, (28, 21 + dy0): p_sk_l, (29, 21 + dy0): p_sk_m, (30, 21 + dy0): p_white, (31, 21 + dy0): p_out,
            (27, 22 + dy0): p_out, (28, 22 + dy0): p_sk_m, (29, 22 + dy0): p_sk_s, (30, 22 + dy0): p_cuff, (31, 22 + dy0): p_out,
            (28, 23 + dy0): p_out, (29, 23 + dy0): p_out, (30, 23 + dy0): p_out, (31, 23 + dy0): p_out,
        }
        if upper_hand:
            hands.update({
                (29, 8 + dy0): p_out, (30, 8 + dy0): p_out, (31, 8 + dy0): p_out,
                (28, 9 + dy0): p_out, (29, 9 + dy0): p_sk_l, (30, 9 + dy0): p_sk_m, (31, 9 + dy0): p_out,
                (28, 10 + dy0): p_out, (29, 10 + dy0): p_sk_m, (30, 10 + dy0): p_white, (31, 10 + dy0): p_out,
                (29, 11 + dy0): p_out, (30, 11 + dy0): p_out, (31, 11 + dy0): p_out,
            })
        apply_pixel_edits(out, hands)
        return out

    wall_enter = make_wall_enter(slices["idle"])
    wall_peek_0 = make_wall_peek(slices["idle"], shift_x=8, shift_y=3, upper_hand=True)
    wall_peek_1 = make_wall_peek(slices["happy"], shift_x=8, shift_y=4, upper_hand=True)
    wall_peek_shy = make_wall_peek(slices["idle"], shift_x=13, shift_y=3, upper_hand=False)

    # floor_loaf_0/1: low cozy cat-loaf grounded at y=31 (headTopY 13/14 >= idle+4)
    floor_loaf_0 = place_on_canvas(decode_base_sprite("floor_loaf"), fw, fh, px=2, py=13)
    floor_loaf_1 = make_breathe_frame(floor_loaf_0, split_y=27)

    # cover_eyes_0/1: shy hands-over-eyes grounded at y=31; softly sharpen fingertip edges using frozen mid-slate
    cover_eyes_0 = place_on_canvas(decode_base_sprite("cover_eyes"), fw, fh, px=2, py=4)
    soft_edge: RGBA = (94, 96, 125, 255)
    soft_taper: RGBA = (145, 107, 108, 255)
    apply_pixel_edits(cover_eyes_0, {
        (17, 14): soft_edge,
        (18, 14): soft_edge,
        (22, 14): soft_edge,
        (23, 14): soft_edge,
        (16, 15): soft_edge,
        (19, 15): soft_edge,
        (21, 15): soft_edge,
        (19, 16): soft_taper,
        (21, 16): soft_taper,
    })
    cover_eyes_1 = make_breathe_frame(cover_eyes_0, split_y=20)

    return {
        "walk_0": walk_0,
        "walk_1": walk_1,
        "walk_2": walk_2,
        "walk_3": walk_3,
        "walk_4": walk_4,
        "walk_5": walk_5,
        "fall_low": fall_low,
        "fall_mid": slices["fall"].copy(),
        "fall_high": fall_high,
        "land_squash": land_squash,
        "wall_cling_0": wall_cling_0,
        "wall_cling_1": wall_cling_1,
        "wall_enter": wall_enter,
        "wall_peek_0": wall_peek_0,
        "wall_peek_1": wall_peek_1,
        "wall_peek_shy": wall_peek_shy,
        "floor_loaf_0": floor_loaf_0,
        "floor_loaf_1": floor_loaf_1,
        "cover_eyes_0": cover_eyes_0,
        "cover_eyes_1": cover_eyes_1,
    }


def scan_frame_metrics(frame: Image.Image) -> Tuple[int, Optional[Dict[str, int]]]:
    fw, fh = frame.size
    px = frame.load()
    min_x, min_y, max_x, max_y = fw, fh, -1, -1
    for y in range(fh):
        for x in range(fw):
            if px[x, y][3] >= ALPHA_THRESHOLD:
                min_x, max_x = min(min_x, x), max(max_x, x)
                min_y, max_y = min(min_y, y), max(max_y, y)
    if max_x < 0:
        return 0, None
    return min_y, {"minX": min_x, "minY": min_y, "maxX": max_x, "maxY": max_y}


def verify_palette_subset(frames: Sequence[Tuple[str, Image.Image]], palette: Set[RGBA]) -> None:
    for pose, img in frames:
        for pixel in img.getdata():
            if pixel not in palette:
                raise ValueError(f"Pixel {pixel} in pose '{pose}' is outside frozen CORE-ASSET-02 palette!")


def render_preview_grid(
    items: Sequence[Tuple[str, Image.Image]], cols: int, scale: int, out_path: Path
) -> None:
    fw, fh = items[0][1].size
    rows = (len(items) + cols - 1) // cols
    cell_w, cell_h, pad = fw * scale + 24, fh * scale + 36, 16
    canvas = Image.new("RGB", (cols * cell_w + pad * 2, rows * cell_h + pad * 2), (214, 220, 228))
    draw = ImageDraw.Draw(canvas)
    for i, (label, fr) in enumerate(items):
        r, c_idx = divmod(i, cols)
        x, y = pad + c_idx * cell_w + 12, pad + r * cell_h + 6
        draw.rectangle(
            [x - 4, y - 4, x + fw * scale + 4, y + fh * scale + 4],
            fill=(234, 238, 244),
            outline=(176, 186, 200),
        )
        ground_y = y + 31 * scale + scale - 1
        draw.line([(x, ground_y), (x + fw * scale, ground_y)], fill=(195, 205, 218), width=1)
        up = fr.resize((fw * scale, fh * scale), Image.Resampling.NEAREST)
        canvas.paste(up, (x, y), mask=up.split()[3])
        draw.text((x, y + fh * scale + 8), label, fill=(36, 38, 56))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format="PNG", optimize=True)


def build_all() -> None:
    frozen_manifest, slices, frozen_palette = load_frozen_slices()
    fw, fh = int(frozen_manifest["frame_width"]), int(frozen_manifest["frame_height"])
    anchor_x, anchor_y = int(frozen_manifest["anchor_x"]), int(frozen_manifest["anchor_y"])
    rec_scale = int(frozen_manifest["recommended_scale"])
    ext = build_extended_poses(slices, fw, fh)

    ordered: List[Tuple[str, Image.Image]] = [
        ("idle", slices["idle"].copy()), ("idle_breathe", slices["idle_breathe"].copy()),
        ("blink", slices["blink"].copy()),
        ("walk_0", ext["walk_0"]), ("walk_1", ext["walk_1"]), ("walk_2", ext["walk_2"]),
        ("walk_3", ext["walk_3"]), ("walk_4", ext["walk_4"]), ("walk_5", ext["walk_5"]),
        ("jump", slices["jump"].copy()),
        ("fall_low", ext["fall_low"]), ("fall_mid", ext["fall_mid"]),
        ("fall_high", ext["fall_high"]), ("land_squash", ext["land_squash"]),
        ("dash", slices["dash"].copy()),
        ("sleep_0", slices["sleep_0"].copy()), ("sleep_1", slices["sleep_1"].copy()),
        ("drag_0", slices["drag_0"].copy()), ("drag_1", slices["drag_1"].copy()),
        ("happy", slices["happy"].copy()),
        ("wall_cling_0", ext["wall_cling_0"]), ("wall_cling_1", ext["wall_cling_1"]),
        ("wall_enter", ext["wall_enter"]), ("wall_peek_0", ext["wall_peek_0"]),
        ("wall_peek_1", ext["wall_peek_1"]), ("wall_peek_shy", ext["wall_peek_shy"]),
        ("floor_loaf_0", ext["floor_loaf_0"]), ("floor_loaf_1", ext["floor_loaf_1"]),
        ("cover_eyes_0", ext["cover_eyes_0"]), ("cover_eyes_1", ext["cover_eyes_1"]),
    ]
    verify_palette_subset(ordered, frozen_palette)

    FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    sheet = Image.new("RGBA", (fw * len(ordered), fh), TRANSPARENT)
    manifest_frames: List[dict] = []
    for idx, (pose, img) in enumerate(ordered):
        rel_file = f"frames/whale_{pose}.png"
        img.save(OUT_DIR / rel_file, format="PNG", optimize=True)
        sheet.paste(img, (idx * fw, 0))
        head_top_y, bounds = scan_frame_metrics(img)
        manifest_frames.append({
            "index": idx, "pose": pose, "file": rel_file,
            "headTopY": head_top_y, "contentBounds": bounds,
        })

    sheet.save(OUT_SHEET_PATH, format="PNG", optimize=True)
    manifest = {
        "name": "whale_maid_celeste_option_d_v2",
        "version": "2.3-extracted-30f",
        "frame_width": fw, "frame_height": fh,
        "anchor_x": anchor_x, "anchor_y": anchor_y, "recommended_scale": rec_scale,
        "clips": CLIPS_SPEC,
        "frames": manifest_frames,
    }
    with open(OUT_MANIFEST_PATH, "w", encoding="utf-8", newline="\n") as fh_out:
        fh_out.write(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")

    render_preview_grid([(f"{i:02d} {p}", img) for i, (p, img) in enumerate(ordered)], 6, 6, EVIDENCE_DIR / "sheet_preview_6x.png")
    lookup = dict(ordered)
    key_poses = [
        "walk_0", "walk_1", "walk_2", "walk_3", "walk_4", "walk_5",
        "fall_low", "fall_mid", "fall_high", "land_squash", "wall_cling_0", "wall_cling_1",
        "wall_enter", "wall_peek_0", "wall_peek_1", "wall_peek_shy", "floor_loaf_0", "cover_eyes_0",
    ]
    render_preview_grid([(p, lookup[p]) for p in key_poses], 6, 6, EVIDENCE_DIR / "key_poses_compare_6x.png")
    print(f"Built {len(ordered)} frames ({sheet.width}x{sheet.height}) -> {OUT_DIR}")


if __name__ == "__main__":
    build_all()
