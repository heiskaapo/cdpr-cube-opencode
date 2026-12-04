---
name: headless-cad-pcb-workflow
description: >-
  Run and maintain the repo's headless 3D CAD, KiCad 10 PCB, xTool F2 Ultra UV
  CAM, FreeCAD conversion, PrusaSlicer CLI, and SSH web-viewer workflows on
  Ubuntu 24.04 x86_64 Linux (mirroring the Windows workstation toolchain). Use
  when building/rendering build123d models via `cad`, running headless ERC/DRC
  or raytraced KiCad renders, converting STEP to FCStd, slicing STL/3MF via CLI,
  or troubleshooting `cad` / `xvfb-run` / SSH viewer forwarding on Linux.
---

# Headless 3D CAD & PCB Workflow (Linux / UpCloud)

Runbook for operating the `cdpr-cube-opencode` CAD and PCB toolchain on headless Ubuntu 24.04 `x86_64` with parity to the Windows workstation.

## Toolchain Inventory

- **Parametric 3D CAD & Headless KiCad (`text-to-cad`):** `cad` CLI (installed via `uv` in `~/.local/bin/cad`) + `earthtojake/text-to-cad` Antigravity plugin (8 skills: `cad`, `pcb`, `fea`, `engineering-drawing`, `print3d`, `render`, `robot-simulation`, `sendcutsend`). Auto-provisions `build123d`/OCP, `kicode` (`cad[kicad]`), `netgen`, `calculix`, `blender` (`bpy`), `trimesh`, `mujoco`, and `coacd` on demand in `~/.cache/cad/base/`.
- **Stable Native KiCad:** `kicad-cli` 10.0.x (`ppa:kicad/kicad-10.0-releases`) + stock `kicad-symbols` & `kicad-footprints` (`${KICAD10_SYMBOL_DIR}`).
- **Python CAM Runtime:** `uv run --with shapely --with pillow` (ephemeral, zero manual venv setup).
- **Local Web PCB Viewer & Motor CLIs:** Node.js 22 LTS (`node pcb_viewer/server.js`, port `8767`; `stepper_cli_four.js`).
- **Optional Conversions & Slicing:** `freecadcmd` (`freecad-python3` from `ppa:freecad-maintainers/freecad-stable` on Ubuntu 24.04 Noble) and `prusa-slicer` CLI.

## Core Headless Commands

### 1. Start `cad` Daemon Safely
```bash
export PATH="$HOME/.local/bin:$PATH"
CAD_UPDATE_CHECK=0 cad server start
cad doctor
```

### 2. Build & Render 3D `build123d` Models
```bash
cad run pcb/xiao_2ch_1s/scripts/cdpr_xiao_2ch_1s_3d.py
xvfb-run -a -s "-screen 0 1920x1080x24 +extension GLX" \
  cad model snapshot <MODEL_ID> preview.png --preview
```

### 3. End-to-End Headless PCB Verification & Export
```bash
# 1. Generate native KiCad 10.0 project
python3 pcb/<board>/scripts/build_<board>.py

# 2. Verify 0 ERC / 0 DRC in both cad (kicode) and stable kicad-cli 10.0
cad kicad_sch erc pcb/<board>/kicad/<board>.kicad_sch
cad kicad_pcb drc pcb/<board>/kicad/<board>.kicad_pcb
kicad-cli sch erc --severity-all pcb/<board>/kicad/<board>.kicad_sch
kicad-cli pcb drc --severity-all pcb/<board>/kicad/<board>.kicad_pcb

# 3. Export Gerbers + metric Excellon drill files
kicad-cli pcb export gerbers -o pcb/<board>/fab/gerbers/ pcb/<board>/kicad/<board>.kicad_pcb
kicad-cli pcb export drill --format excellon --excellon-units mm -o pcb/<board>/fab/gerbers/ pcb/<board>/kicad/<board>.kicad_pcb

# 4. Raytraced copper-side render (requires xvfb-run when headless)
xvfb-run -a -s "-screen 0 1920x1080x24 +extension GLX" \
  kicad-cli pcb render --side bottom --quality high -o pcb/<board>/fab/render_bottom.png pcb/<board>/kicad/<board>.kicad_pcb

# 5. Generate USB-ready Aalto FabLab xTool F2 Ultra UV .svg + verification PNG
uv run --with shapely --with pillow python pcb/<board>/scripts/generate_f2_uv_svg.py
```

### 4. FreeCAD `.step` → `.FCStd` Conversion & CLI Slicing
```bash
freecadcmd cad/convert_to_freecad.py
prusa-slicer --export-gcode --output out.gcode part.stl
```

### 5. Interactive Viewers Over SSH
Both `cad viewer` and `pcb_viewer` bind to `127.0.0.1`. Forward ports from the laptop:
```bash
ssh -L 8767:127.0.0.1:8767 -L <CAD_SERVER_PORT>:127.0.0.1:<CAD_SERVER_PORT> <user>@<server-ip>
```

## Key Environment Variables & Paths

| Variable / Path | Purpose |
|---|---|
| `~/.local/state/cad` | `cad` server state, settings, and model records |
| `~/.cache/cad` | Auto-managed OCP / `kicode` / CalculiX / Blender environments |
| `CAD_UPDATE_CHECK=0` | Prevents background auto-updates from restarting headless `cad server` |
| `CAD_KICAD_CLI=/usr/bin/kicad-cli` | Optional fallback forcing `cad` read/check commands to use system `kicad-cli` |
| `CAD_KICAD_REFILL=0` | Optional flag to inspect `.kicad_pcb` without triggering zone refill |

## Verification Checklist
1. `cad doctor` shows `kernel OK`, `kicad` cached, `server running`, and `plugin` up to date.
2. `kicad-cli --version` reports `10.0.x` (matching `kicad-symbols` and `kicad-footprints`).
3. `xvfb-run -a -s "-screen 0 1920x1080x24 +extension GLX" cad model snapshot ...` and `kicad-cli pcb render ...` produce non-blank PNGs.
