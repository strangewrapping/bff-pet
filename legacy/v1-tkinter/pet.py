"""Celeste-style Whale-Girl Desktop Pet Prototype (Option D, 1:1 Original Pixel Art).

Zero extra dependencies beyond Python stdlib (tkinter, ctypes) + Pillow.
Run with `python pet.py` or `pythonw pet.py` (or double-click `start_pet.bat`).
Default scale=6 (~162px character height on 1080p, ~4x larger than v1).
Scroll mouse wheel over the pet or use right-click menu to resize anytime.
"""

from __future__ import annotations

import ctypes
import math
import os
import random
import subprocess
import sys
import time
import tkinter as tk
from typing import List, Optional, Tuple

from PIL import Image, ImageTk

from sprites import ANCHOR_X, ANCHOR_Y, CANVAS_H, CANVAS_W, render_frame

# Transparent chroma key color (verified unused in original Option-D pixels)
CHROMA_HEX = "#ff00ff"
CHROMA_RGB = (255, 0, 255)


class _RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


def _enable_dpi_awareness() -> None:
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def _get_work_area() -> Tuple[int, int, int, int]:
    """Return Windows primary work area (left, top, right, bottom) excluding taskbar."""
    if sys.platform == "win32":
        rect = _RECT()
        if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):
            return rect.left, rect.top, rect.right, rect.bottom
    return 0, 0, 1920, 1040


def _rgba_to_chroma_tk(img: Image.Image, scale: int) -> ImageTk.PhotoImage:
    """Composite crisp binary-alpha pixel art onto chroma key and nearest-neighbor upscale."""
    bg = Image.new("RGB", img.size, CHROMA_RGB)
    bg.paste(img, mask=img.split()[3])
    if scale != 1:
        bg = bg.resize((img.width * scale, img.height * scale), Image.Resampling.NEAREST)
    return ImageTk.PhotoImage(bg)


class Particle:
    """Tiny logical-pixel particle rendered in sprite-local space."""

    def __init__(
        self,
        world_x: float,
        world_y: float,
        vx: float,
        vy: float,
        life: float,
        color_key: str,
    ) -> None:
        self.wx = world_x
        self.wy = world_y
        self.vx = vx
        self.vy = vy
        self.life = life
        self.color_key = color_key


class WhalePetApp:
    FPS = 30
    FRAME_MS = int(1000 / FPS)
    MIN_SCALE = 3
    MAX_SCALE = 8

    def __init__(self, scale: int = 6) -> None:
        _enable_dpi_awareness()

        self.scale = max(self.MIN_SCALE, min(self.MAX_SCALE, int(scale)))
        self.work_left, self.work_top, self.work_right, self.work_bottom = _get_work_area()
        self.topmost = True

        # Foot position in screen pixel coordinates
        self.foot_x = float(self.work_right - 220)
        self.foot_y = float(self.work_bottom)
        self.vx = 0.0  # screen px / sec
        self.vy = 0.0  # screen px / sec
        self.facing = -1  # start facing left toward center of screen

        # State machine
        self.state = "idle"
        self.state_timer = 2.5
        self.anim_time = 0.0
        self.blink_timer = random.uniform(2.2, 5.0)
        self.blink_remaining = 0.0
        self.squash_timer = 0.0
        self.bubble_char: Optional[str] = None
        self.bubble_timer = 0.0

        # Drag / click tracking
        self.dragging = False
        self.drag_moved = False
        self.press_screen_x = 0
        self.press_screen_y = 0
        self.drag_offset_x = 0.0
        self.drag_offset_y = 0.0
        self.prev_drag_x = 0.0
        self.prev_drag_y = 0.0
        self.drag_vx = 0.0
        self.drag_vy = 0.0
        self.last_click_time = 0.0
        self._pending_pat_id: Optional[str] = None

        self.particles: List[Particle] = []

        # Tkinter borderless transparent overlay window
        self.root = tk.Tk()
        self.root.title("Whale-Girl Pet (Celeste Option D)")
        self.root.overrideredirect(True)
        self.root.configure(bg=CHROMA_HEX)
        self.root.wm_attributes("-topmost", self.topmost)
        if sys.platform == "win32":
            self.root.wm_attributes("-transparentcolor", CHROMA_HEX)

        self.win_w = CANVAS_W * self.scale
        self.win_h = CANVAS_H * self.scale
        self.label = tk.Label(self.root, bg=CHROMA_HEX, bd=0, highlightthickness=0)
        self.label.pack()
        self._tk_photo: Optional[ImageTk.PhotoImage] = None

        # Right-click context menu
        self.scale_var = tk.IntVar(value=self.scale)
        self.topmost_var = tk.BooleanVar(value=self.topmost)
        self.menu = self._build_menu()

        # Bind mouse & key events
        self.label.bind("<ButtonPress-1>", self._on_left_down)
        self.label.bind("<B1-Motion>", self._on_left_drag)
        self.label.bind("<ButtonRelease-1>", self._on_left_up)
        self.label.bind("<Double-Button-1>", self._on_double_click)
        self.label.bind("<ButtonRelease-3>", self._on_right_click)
        self.label.bind("<MouseWheel>", self._on_mouse_wheel)
        self.root.bind("<Escape>", lambda _e: self.quit())
        self.root.bind("<space>", lambda _e: self.trigger_dash())

        self._sync_window_geometry()
        self._last_tick = time.perf_counter()
        self._workarea_refresh_timer = 0.0
        self._tick()

    def _speed_unit(self) -> float:
        """Normalize physics speed around scale=6 so motion feels snappy at every size."""
        return self.scale / 6.0

    def _build_menu(self) -> tk.Menu:
        menu = tk.Menu(self.root, tearoff=0)
        menu.add_command(label="冲刺一下 (Dash!)", command=self.trigger_dash)
        menu.add_command(label="跳一下 (Hop)", command=self.trigger_hop)
        menu.add_command(label="睡觉 / 叫醒", command=self.toggle_sleep)
        menu.add_separator()

        size_menu = tk.Menu(menu, tearoff=0)
        for s, desc in [
            (3, "3x 小巧 (~81px)"),
            (4, "4x 中等 (~108px)"),
            (5, "5x 舒适 (~135px)"),
            (6, "6x 推荐 (~162px)"),
            (7, "7x 大号 (~189px)"),
            (8, "8x 超大 (~216px)"),
        ]:
            size_menu.add_radiobutton(
                label=desc,
                variable=self.scale_var,
                value=s,
                command=lambda val=s: self.set_scale(val),
            )
        menu.add_cascade(label="缩放大小 (也可滚轮调节)", menu=size_menu)
        menu.add_checkbutton(
            label="窗口置顶",
            variable=self.topmost_var,
            command=self._toggle_topmost,
        )
        menu.add_separator()
        menu.add_command(label="重新导出透明帧素材包 (供移植)", command=self._export_frames_pack)
        menu.add_separator()
        menu.add_command(label="退出桌宠", command=self.quit)
        return menu

    def set_scale(self, new_scale: int) -> None:
        clamped = max(self.MIN_SCALE, min(self.MAX_SCALE, int(new_scale)))
        if clamped == self.scale:
            return
        self.scale = clamped
        self.scale_var.set(self.scale)
        self.win_w = CANVAS_W * self.scale
        self.win_h = CANVAS_H * self.scale
        self._sync_window_geometry()

    def _on_mouse_wheel(self, event: tk.Event) -> None:
        if event.delta > 0:
            self.set_scale(self.scale + 1)
        elif event.delta < 0:
            self.set_scale(self.scale - 1)

    def _toggle_topmost(self) -> None:
        self.topmost = bool(self.topmost_var.get())
        self.root.wm_attributes("-topmost", self.topmost)

    def _export_frames_pack(self) -> None:
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "export_assets.py")
        if os.path.exists(script):
            subprocess.Popen([sys.executable, script], cwd=os.path.dirname(script))
            self.bubble_char = "heart"
            self.bubble_timer = 1.2

    def quit(self) -> None:
        self.root.destroy()

    # ------------------------------------------------------------------
    # Actions & State Transitions
    # ------------------------------------------------------------------

    def trigger_dash(self, direction: Optional[int] = None) -> None:
        if self.dragging:
            return
        u = self._speed_unit()
        if direction is not None:
            self.facing = 1 if direction >= 0 else -1
        else:
            if self.foot_x < self.work_left + 220:
                self.facing = 1
            elif self.foot_x > self.work_right - 220:
                self.facing = -1
        self.state = "dash"
        self.state_timer = 0.30
        self.vx = self.facing * (600.0 * u)
        self.vy = -130.0 * u
        self.bubble_char = None
        # Burst of Celeste cyan pixel droplets
        for _ in range(8):
            self.particles.append(
                Particle(
                    self.foot_x - self.facing * random.uniform(4, 10) * self.scale,
                    self.foot_y - random.uniform(8, 22) * self.scale,
                    -self.facing * random.uniform(70, 170) * u,
                    random.uniform(-65, 55) * u,
                    random.uniform(0.22, 0.46),
                    random.choice(["H", "L", "B"]),
                )
            )

    def trigger_hop(self) -> None:
        if self.dragging:
            return
        u = self._speed_unit()
        self.state = "jump"
        self.state_timer = 0.8
        self.vx = self.facing * (140.0 * u)
        self.vy = -490.0 * u
        self.bubble_char = None

    def trigger_pat(self) -> None:
        if self.dragging:
            return
        u = self._speed_unit()
        self.state = "happy"
        self.state_timer = 0.78
        self.vx = 0.0
        self.vy = -260.0 * u if self.foot_y >= self.work_bottom - 2 else self.vy
        self.bubble_char = "heart"
        self.bubble_timer = 0.95

    def toggle_sleep(self) -> None:
        u = self._speed_unit()
        if self.state == "sleep":
            self.state = "idle"
            self.state_timer = 2.0
            self.bubble_char = None
            self.vy = -200.0 * u
        else:
            self.state = "sleep"
            self.state_timer = random.uniform(12.0, 22.0)
            self.vx = 0.0
            self.vy = 0.0
            self.foot_y = float(self.work_bottom)

    def _choose_next_grounded_state(self) -> None:
        u = self._speed_unit()
        roll = random.random()
        if roll < 0.48:
            self.state = "walk"
            self.state_timer = random.uniform(2.2, 5.2)
            if self.foot_x < self.work_left + 180:
                self.facing = 1
            elif self.foot_x > self.work_right - 180:
                self.facing = -1
            elif random.random() < 0.45:
                self.facing = -self.facing
            self.vx = self.facing * (115.0 * u)
        elif roll < 0.76:
            self.state = "idle"
            self.state_timer = random.uniform(2.0, 4.6)
            self.vx = 0.0
        elif roll < 0.88:
            self.state = "sleep"
            self.state_timer = random.uniform(7.5, 15.0)
            self.vx = 0.0
        elif roll < 0.95:
            self.trigger_hop()
        else:
            self.trigger_dash()

    # ------------------------------------------------------------------
    # Mouse Event Handlers
    # ------------------------------------------------------------------

    def _on_left_down(self, event: tk.Event) -> None:
        self.dragging = True
        self.drag_moved = False
        self.press_screen_x = event.x_root
        self.press_screen_y = event.y_root
        self.drag_offset_x = self.foot_x - event.x_root
        self.drag_offset_y = self.foot_y - event.y_root
        self.prev_drag_x = float(event.x_root)
        self.prev_drag_y = float(event.y_root)
        self.drag_vx = 0.0
        self.drag_vy = 0.0
        self.vx = 0.0
        self.vy = 0.0

    def _on_left_drag(self, event: tk.Event) -> None:
        if not self.dragging:
            return
        dist = math.hypot(event.x_root - self.press_screen_x, event.y_root - self.press_screen_y)
        if dist > 5:
            self.drag_moved = True
            self.state = "drag"
            self.bubble_char = None

        if self.drag_moved:
            dx = event.x_root - self.prev_drag_x
            dy = event.y_root - self.prev_drag_y
            self.drag_vx = self.drag_vx * 0.55 + (dx * self.FPS) * 0.45
            self.drag_vy = self.drag_vy * 0.55 + (dy * self.FPS) * 0.45
            self.prev_drag_x = float(event.x_root)
            self.prev_drag_y = float(event.y_root)

            if abs(dx) >= 3:
                self.facing = 1 if dx > 0 else -1

            self.foot_x = float(event.x_root) + self.drag_offset_x
            self.foot_y = float(event.y_root) + self.drag_offset_y
            self._sync_window_geometry()

    def _on_left_up(self, _event: tk.Event) -> None:
        if not self.dragging:
            return
        self.dragging = False

        if self.drag_moved:
            u = self._speed_unit()
            max_throw = 1050.0 * u
            self.vx = max(-max_throw, min(max_throw, self.drag_vx * 0.65))
            self.vy = max(-max_throw, min(max_throw, self.drag_vy * 0.65))
            if self.foot_y < self.work_bottom - 2:
                self.state = "fall"
            else:
                self.foot_y = float(self.work_bottom)
                self.vx = 0.0
                self.vy = 0.0
                self.squash_timer = 0.11
                self.state = "idle"
                self.state_timer = 1.6
        else:
            now = time.perf_counter()
            if now - self.last_click_time < 0.28:
                if self._pending_pat_id is not None:
                    self.root.after_cancel(self._pending_pat_id)
                    self._pending_pat_id = None
            else:
                self._pending_pat_id = self.root.after(220, self._run_pending_pat)
            self.last_click_time = now

    def _run_pending_pat(self) -> None:
        self._pending_pat_id = None
        if not self.dragging and self.state != "dash":
            self.trigger_pat()

    def _on_double_click(self, _event: tk.Event) -> None:
        if self._pending_pat_id is not None:
            self.root.after_cancel(self._pending_pat_id)
            self._pending_pat_id = None
        self.dragging = False
        self.trigger_dash()

    def _on_right_click(self, event: tk.Event) -> None:
        try:
            self.menu.tk_popup(event.x_root, event.y_root)
        finally:
            self.menu.grab_release()

    # ------------------------------------------------------------------
    # Simulation & Rendering Loop
    # ------------------------------------------------------------------

    def _sync_window_geometry(self) -> None:
        foot_local_x = ANCHOR_X if self.facing > 0 else (CANVAS_W - 1 - ANCHOR_X)
        win_x = int(round(self.foot_x - foot_local_x * self.scale))
        win_y = int(round(self.foot_y - (ANCHOR_Y + 1) * self.scale))
        self.root.geometry(f"{self.win_w}x{self.win_h}+{win_x}+{win_y}")

    def _spawn_landing_dust(self) -> None:
        u = self._speed_unit()
        for sign in (-1, 1):
            self.particles.append(
                Particle(
                    self.foot_x + sign * 3 * self.scale,
                    self.foot_y - 1 * self.scale,
                    sign * random.uniform(45, 95) * u,
                    -random.uniform(25, 60) * u,
                    random.uniform(0.18, 0.30),
                    "W",
                )
            )

    def _update_physics(self, dt: float) -> None:
        self.anim_time += dt
        if self.squash_timer > 0:
            self.squash_timer = max(0.0, self.squash_timer - dt)
        if self.bubble_timer > 0:
            self.bubble_timer = max(0.0, self.bubble_timer - dt)
            if self.bubble_timer <= 0 and self.state != "sleep":
                self.bubble_char = None

        # Blink scheduler
        if self.blink_remaining > 0:
            self.blink_remaining = max(0.0, self.blink_remaining - dt)
        else:
            self.blink_timer -= dt
            if self.blink_timer <= 0:
                self.blink_remaining = 0.14
                self.blink_timer = random.uniform(2.5, 5.5)

        self._workarea_refresh_timer += dt
        if self._workarea_refresh_timer >= 3.0:
            self._workarea_refresh_timer = 0.0
            self.work_left, self.work_top, self.work_right, self.work_bottom = _get_work_area()

        u = self._speed_unit()
        gravity = 1650.0 * u
        margin_x = 14.0 * self.scale

        if self.dragging and self.drag_moved:
            self.vx = self.drag_vx
            self.vy = self.drag_vy
        elif self.state == "dash":
            self.state_timer -= dt
            self.foot_x += self.vx * dt
            self.foot_y += self.vy * dt
            self.vy += gravity * 0.36 * dt
            if random.random() < 0.72:
                self.particles.append(
                    Particle(
                        self.foot_x - self.facing * random.uniform(5, 11) * self.scale,
                        self.foot_y - random.uniform(8, 22) * self.scale,
                        -self.facing * random.uniform(40, 100) * u,
                        random.uniform(-28, 28) * u,
                        random.uniform(0.18, 0.34),
                        random.choice(["H", "L", "B"]),
                    )
                )
            if self.state_timer <= 0:
                self.vx *= 0.35
                self.state = "fall" if self.foot_y < self.work_bottom - 2 else "idle"
                self.state_timer = 1.2
        elif self.state in ("jump", "fall", "happy"):
            self.foot_x += self.vx * dt
            self.foot_y += self.vy * dt
            self.vy += gravity * dt
            if self.state == "happy":
                self.state_timer -= dt
            if self.foot_y >= self.work_bottom:
                was_falling_fast = self.vy > 280.0 * u
                self.foot_y = float(self.work_bottom)
                self.vy = 0.0
                if was_falling_fast:
                    self.squash_timer = 0.11
                    self._spawn_landing_dust()
                if self.state == "happy" and self.state_timer > 0:
                    self.vx = 0.0
                else:
                    self.vx = 0.0
                    self.state = "idle"
                    self.state_timer = random.uniform(1.2, 2.8)
        elif self.state == "walk":
            self.state_timer -= dt
            self.foot_x += self.vx * dt
            self.foot_y = float(self.work_bottom)
            if self.state_timer <= 0:
                self._choose_next_grounded_state()
        elif self.state in ("idle", "sleep"):
            self.state_timer -= dt
            self.vx = 0.0
            self.foot_y = float(self.work_bottom)
            if self.state_timer <= 0:
                self._choose_next_grounded_state()

        # Screen horizontal bounds with gentle turnaround
        min_x = self.work_left + margin_x
        max_x = self.work_right - margin_x
        if self.foot_x < min_x:
            self.foot_x = min_x
            self.vx = abs(self.vx) * 0.5
            self.facing = 1
        elif self.foot_x > max_x:
            self.foot_x = max_x
            self.vx = -abs(self.vx) * 0.5
            self.facing = -1

        if self.foot_y < self.work_top + 28 * self.scale:
            self.foot_y = float(self.work_top + 28 * self.scale)
            if self.vy < 0:
                self.vy = 0.0

        # Update particles
        alive: List[Particle] = []
        for p in self.particles:
            p.life -= dt
            if p.life > 0:
                p.wx += p.vx * dt
                p.wy += p.vy * dt
                alive.append(p)
        self.particles = alive

    def _select_pose(self) -> Tuple[str, Optional[str], int]:
        bubble = self.bubble_char
        eye_dx = 0

        if self.dragging and self.drag_moved:
            pose = "drag_0" if int(self.anim_time * 7.5) % 2 == 0 else "drag_1"
            return pose, None, 0
        if self.state == "dash":
            return "dash", None, 0
        if self.state == "happy":
            return "happy", "heart", 0
        if self.state == "sleep":
            phase = int(self.anim_time * 1.3) % 2
            pose = "sleep_0" if phase == 0 else "sleep_1"
            z_phase = int(self.anim_time * 1.1) % 3
            bubble = "z" if z_phase == 0 else ("Z" if z_phase == 1 else None)
            return pose, bubble, 0
        if self.state in ("jump", "fall"):
            return ("jump" if self.vy < 0 else "fall"), bubble, 0
        if self.state == "walk":
            idx = int(self.anim_time * 8.5) % 4
            return f"walk_{idx}", bubble, 0

        if self.blink_remaining > 0:
            return "blink", bubble, 0

        # Subtle glance toward cursor when mouse is nearby behind her
        try:
            mx = self.root.winfo_pointerx()
            my = self.root.winfo_pointery()
            dx_mouse = mx - self.foot_x
            dy_mouse = my - (self.foot_y - 14 * self.scale)
            if abs(dx_mouse) < 320 and abs(dy_mouse) < 260:
                if dx_mouse * self.facing < -35:
                    eye_dx = -1
        except Exception:
            pass

        breathe = int(self.anim_time * 2.0) % 2
        return ("idle" if breathe == 0 else "idle_breathe"), bubble, eye_dx

    def _tick(self) -> None:
        now = time.perf_counter()
        dt = min(0.05, max(0.001, now - self._last_tick))
        self._last_tick = now

        self._update_physics(dt)
        pose_name, bubble_char, eye_dx = self._select_pose()

        local_particles: List[Tuple[float, float, str]] = []
        for p in self.particles:
            dx_logical = (p.wx - self.foot_x) / self.scale * self.facing
            dy_logical = (p.wy - self.foot_y) / self.scale
            lx = ANCHOR_X + dx_logical
            ly = ANCHOR_Y + dy_logical
            if 0 <= lx < CANVAS_W and 0 <= ly < CANVAS_H:
                local_particles.append((lx, ly, p.color_key))

        frame = render_frame(
            pose_name=pose_name,
            facing=self.facing,
            particles=local_particles,
            bubble_char=bubble_char,
            eye_dx=eye_dx,
            squash_y=(1 if self.squash_timer > 0 else 0),
        )

        self._tk_photo = _rgba_to_chroma_tk(frame, self.scale)
        self.label.configure(image=self._tk_photo)
        self._sync_window_geometry()

        self.root.after(self.FRAME_MS, self._tick)

    def run(self) -> None:
        self.root.mainloop()


def main() -> None:
    scale = 6
    if len(sys.argv) > 1:
        try:
            scale = max(WhalePetApp.MIN_SCALE, min(WhalePetApp.MAX_SCALE, int(sys.argv[1])))
        except ValueError:
            pass
    app = WhalePetApp(scale=scale)
    app.run()


if __name__ == "__main__":
    main()
