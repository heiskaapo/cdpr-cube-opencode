"""
Encode rendered Blender frames (frames/frame_%04d.png) into an HD H.264 MP4
with crisp step-by-step HUD captions for the 1.00m x 0.50m CDPR Korean Chicken Burger demo.
"""

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FRAMES_PAT = str(HERE / "frames" / "frame_%04d.png")
OUT_MP4 = str(HERE / "cdpr_korean_chicken_burger.mp4")

FONT_BOLD = "C\\:/Windows/Fonts/segoeuib.ttf"
FONT_REG = "C\\:/Windows/Fonts/segoeui.ttf"

# Beat captions matching build_and_render.py (24 fps, 432 frames = 18.0s)
BEATS = [
    (0.0,   2.63, "1.00 m x 0.50 m CDPR KITCHEN WORKCELL", "8-Cable 3030 Cube · Homemade Mayo · Pan-Fried Chicken · Coleslaw · Ready Buns"),
    (2.63,  5.63, "STEP 1 · WHIPPING HOMEMADE MAYO", "Orbital whisking emulsifies egg yolk & oil into creamy homemade mayo"),
    (5.63,  9.75, "STEP 2 · PAN-FRIED KOREAN CHICKEN", "180° mid-air flip in cast-iron skillet + glossy crimson gochujang glaze"),
    (9.75,  12.0, "STEP 3 · CRUNCHY COLESLAW & READY BUN", "Tossing cabbage-carrot slaw & piping homemade mayo spiral on toasted bun"),
    (12.0,  15.38,"STEP 4 · AUTOMATED BURGER ASSEMBLY", "Plating glazed chicken, coleslaw mound, mayo drizzle & sesame top bun"),
    (15.38, 18.1, "KOREAN FRIED CHICKEN BURGER READY", "Built inside a 1.00 m x 0.50 m 8-Cable CDPR · Exact 6-DOF Kinematics"),
]


def esc(txt: str) -> str:
    return txt.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")


def build_filter() -> str:
    parts = [
        # Subtle top-right dimension badge
        f"drawbox=x=955:y=18:w=305:h=34:color=0x070b12@0.72:t=fill",
        f"drawbox=x=955:y=18:w=305:h=34:color=0x38bdf8@0.55:t=1",
        f"drawtext=fontfile='{FONT_BOLD}':text='CDPR WORKSPACE\\: 1.00 m x 0.50 m':fontcolor=0x7dd3fc:fontsize=15:x=970:y=27",
        # Bottom caption bar backdrop
        "drawbox=x=24:y=624:w=820:h=72:color=0x070b12@0.76:t=fill",
        "drawbox=x=24:y=624:w=4:h=72:color=0x22c55e@0.95:t=fill",
    ]
    for t0, t1, title, sub in BEATS:
        en = f"between(t,{t0:.2f},{t1:.2f})"
        parts.append(
            f"drawtext=fontfile='{FONT_BOLD}':text='{esc(title)}':fontcolor=0xf8fafc:fontsize=21:x=42:y=635:enable='{en}'"
        )
        parts.append(
            f"drawtext=fontfile='{FONT_REG}':text='{esc(sub)}':fontcolor=0xcbd5e1:fontsize=15:x=42:y=666:enable='{en}'"
        )
    # Clean subtle bottom accent strip
    parts.append("drawbox=x=0:y=716:w=iw:h=4:color=0x38bdf8@0.85:t=fill")
    return ",".join(parts)


def main():
    vf = build_filter()
    cmd = [
        "ffmpeg", "-y",
        "-framerate", "24",
        "-i", FRAMES_PAT,
        "-vf", vf,
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-crf", "18",
        "-preset", "medium",
        "-movflags", "+faststart",
        OUT_MP4,
    ]
    print("Running ffmpeg:", " ".join(cmd[:8]), "...", OUT_MP4)
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        print(res.stderr, file=sys.stderr)
        sys.exit(res.returncode)
    size_mb = Path(OUT_MP4).stat().st_size / (1024 * 1024)
    print(f"ENCODED_OK {OUT_MP4} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
