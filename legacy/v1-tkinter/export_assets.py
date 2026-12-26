"""Export 1:1 Option-D pixel-art sprite frames, sprite sheet, manifest, and preview."""

from __future__ import annotations

import json
import os
from PIL import Image, ImageDraw

from sprites import ANCHOR_X, ANCHOR_Y, CANVAS_H, CANVAS_W, get_pose_names, render_frame


def export_all(base_dir: str | None = None) -> None:
    if base_dir is None:
        base_dir = os.path.dirname(os.path.abspath(__file__))

    assets_dir = os.path.join(base_dir, "assets")
    frames_dir = os.path.join(assets_dir, "frames")
    os.makedirs(frames_dir, exist_ok=True)

    poses = get_pose_names()
    rendered = []

    for idx, pose in enumerate(poses):
        bubble = "heart" if pose == "happy" else ("z" if pose == "sleep_1" else None)
        img = render_frame(pose, facing=1, bubble_char=bubble)
        fname = f"{pose}.png" if pose != "idle" else "idle_0.png"
        if pose == "idle_breathe":
            fname = "idle_1.png"
        img.save(os.path.join(frames_dir, fname))
        rendered.append((pose, fname, img))

    # Horizontal 1x transparent sprite sheet
    sheet = Image.new("RGBA", (CANVAS_W * len(rendered), CANVAS_H), (0, 0, 0, 0))
    for i, (_pose, _fname, img) in enumerate(rendered):
        sheet.paste(img, (i * CANVAS_W, 0))
    sheet.save(os.path.join(assets_dir, "whale_maid_sheet.png"))

    # Manifest for future porting (Shimeji-ee / DyberPet / Godot / etc.)
    manifest = {
        "name": "whale_maid_celeste_option_d",
        "version": "2.0-original-exact",
        "frame_width": CANVAS_W,
        "frame_height": CANVAS_H,
        "anchor_x": ANCHOR_X,
        "anchor_y": ANCHOR_Y,
        "recommended_scale": 6,
        "frames": [
            {"index": i, "pose": pose, "file": f"frames/{fname}"}
            for i, (pose, fname, _img) in enumerate(rendered)
        ],
    }
    with open(os.path.join(assets_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    # 6x upscaled preview grid on original light-grey backdrop for easy visual inspection
    preview_poses = ["idle", "blink", "walk_0", "walk_2", "dash", "sleep_0", "happy", "drag_0"]
    scale = 6
    cell_w = CANVAS_W * scale + 20
    cell_h = CANVAS_H * scale + 34
    cols = 4
    rows = 2
    preview = Image.new("RGB", (cols * cell_w + 20, rows * cell_h + 20), (211, 216, 221))
    draw = ImageDraw.Draw(preview)

    for i, pname in enumerate(preview_poses):
        r, c = divmod(i, cols)
        bubble = "heart" if pname == "happy" else ("z" if pname == "sleep_0" else None)
        fr = render_frame(pname, facing=1, bubble_char=bubble)
        up = fr.resize((CANVAS_W * scale, CANVAS_H * scale), Image.Resampling.NEAREST)
        x = 10 + c * cell_w + 10
        y = 10 + r * cell_h + 8
        preview.paste(up, (x, y), mask=up.split()[3])
        draw.text((x + 4, y + CANVAS_H * scale + 6), pname, fill=(40, 42, 62))

    preview.save(os.path.join(assets_dir, "preview_poses.png"))
    print(f"Exported {len(rendered)} frames to {assets_dir}")


if __name__ == "__main__":
    export_all()
