# Aalto FabLab xTool F2 Ultra UV PCB Engraving Reference

Source: [Getting started with xTool F2 Ultra UV PCB Engraving — Aalto Wiki](https://wiki.aalto.fi/spaces/AF/pages/462329853/Getting+started+with+xTool+F2+Ultra+UV+PCB+Engraving)

## Software & Tools

| Stage | Tool | Link / Fallback |
|---|---|---|
| PCB Export | KiCad (Plot + Drill Files) | Local KiCad installation (`kicad-cli`) |
| CAM / Laser Paths | Direct Python SVG Generator (preferred for `.kicad_pcb`) **or** EasyTrace5000 (EasyCAM5000) | `uv run --with shapely --with pillow python pcb/scripts/generate_f2_uv_svg.py` (no browser UI needed, xTool Studio `#FE0002`/`#2366FF` palette, pre-mirrored `B.Cu`, border/NPTH etch stripped) or `https://cam.eltryus.design/` |
| Laser Control | xTool Studio | Installed on the computer next to the xTool F2 Ultra UV |

## FR2 Stock Size & Board Footprint Constraint

- **FabLab single-sided FR2 blank size:** `100 × 75 mm`.
- **Design target:** Keep PCB outlines **under `95 × 70 mm`** whenever possible (leaving ~2.5 mm margin on every side of the `100 × 75 mm` sheet).
- **Why the margin matters on the xTool F2 Ultra UV:** Because the FR2 sheet must be placed off-center (toward the edge/exhaust) so specular copper reflections do not hit the optics, the galvo UV beam strikes the board at a slight angle. Keeping the outline inside `95 × 70 mm` provides room for beam-angle parallax/offset and camera-alignment tolerance so traces, drills, and `Edge.Cuts` stay safely inside the copper-clad blank.

## Layer & Preset Mapping

| KiCad Layer | EasyTrace5000 Operation | EasyTrace5000 Action | xTool Studio Mode | xTool Studio Preset |
|---|---|---|---|---|
| `F.Cu` | Isolation Routing | Set Isolation Width → **Generate Laser Paths** | Engrave | `FR2 Traces` |
| `Edge.Cuts` | Board Cutout | **Generate Laser Cut Path** | Cut | `FR2 Cut` |
| Drill file (`.drl`) | Drilling | **Generate Drill Marks** | Cut | `FR2 Cut` |
| `F.Silkscreen` (optional) | Copper Clearing | Set unique Clearing colour → **Generate Laser Paths** | Engrave | `FR2 Silkscreen Dark` or `FR2 Silkscreen Light` |

### Direct Headless Python SVG Generation (Preferred Over EasyTrace5000 UI)

When generating xTool Studio SVGs from a `.kicad_pcb` directly (reference script: `pcb/scripts/generate_f2_uv_svg.py`, run with `uv run --with shapely --with pillow`), you skip the browser UI completely and get deterministic, pre-verified output:

- **Exact xTool Studio colour grouping (`export/profiles/xtoolstudio.json`):** `#FE0002` (filled `fill-rule="evenodd"`, `stroke="none"`) for copper isolation (`FR2 Traces` Engrave) and `#2366FF` (hairline stroke, `fill="none"`) for all drill circles + `Edge.Cuts` outline (`FR2 Cut` Cut), with direct baked `mm` coordinates and `width`/`height`/`viewBox` in millimetres (no nested SVG matrix transforms).
- **KiCad `filled_polygon` keyhole recovery:** KiCad encodes interior holes in zone `filled_polygon` blocks via zero-width antiparallel bridge edges; cancel exact antiparallel pairs, `polygonize`, and select elementary faces with odd ray-casting parity against the raw ring so every pad cutout and thermal relief is preserved.
- **No wasted edge or mounting-hole etching:** Strip the outer perimeter border-clearance strip and NPTH corner mounting-hole disks from the `#FE0002` etched layer—`FR2 Cut` cuts cleanly through both copper foil and FR-2 on its own, saving ~20% laser engraving time.
- **Single-sided `B.Cu` pre-mirroring:** For through-hole boards with copper on `B.Cu`, mirror coordinates horizontally (`x' = board_w - x`) directly in the exported SVG so it can be imported straight into xTool Studio copper-side-up without manually flipping at the machine.
- **Mandatory automated checks:** Assert `0.00 mm` drill-to-pad alignment against the `.drl` file, assert minimum net-to-net clearance (`> 0.30 mm`), assert zero net-to-net shorts on the effective copper (`board_poly.difference(isolation_region)`), and visually verify a rendered PNG preview.

### Critical Export & Import Settings (EasyTrace5000 UI)

- **KiCad Plot:** Format = `Gerber`; **Plot on All Layers** = nothing checked.
- **EasyTrace5000 Mode:** **Start with Laser** → **Select UV**.
- **EasyTrace5000 Machine Settings:** **SVG Grouping** = **Colour**.
- **EasyTrace5000 Export Manager:** Check **Export as single file** → **Export Files** (`.svg`).
- **xTool Studio:** Turn **Auto mode** OFF, set mode to **Process on flat surface**, Material = **FR2**.
- **Per-object silkscreen:** Individual text or shapes can be selected in **Layer and object list** to mix `FR2 Silkscreen Light` and `FR2 Silkscreen Dark` on the same board.

## Troubleshooting & Recovery

| Symptom | Cause | Fix |
|---|---|---|
| Machine will not power on; red LED is on | Emergency stop is engaged | Twist E-stop clockwise to release (red LED turns off) → press reset button above the LED at the top of the black bar (green LED turns on) → press silver power button. |
| xTool Studio does not show **Ready** | Lab PC auto-connected to Aalto VPN | Open Cisco VPN client from the Windows taskbar tray and click **Disconnect**. Wait a moment; if still not ready, click **Connect device** → **Connect**. |
| Machine refuses to start job | Missing safety key or enclosure open | Check that the safety key is inserted (ask FabLab staff if missing) and the enclosure is fully closed. |
| Board does not cut all the way through | Placed too far back on the bed or focus not measured | Re-measure focus with the blue dot on the FR2 board in the center, then move only **slightly** off-center toward the exhaust (not far back). |
| Risk of optics damage | Reflective copper placed at dead center during lasing | Always measure focus at center, then move the board off-center toward the exhaust so no engraving or cutting occurs at the exact center. |
| Air filter remote shows `--` | Air filter is powered off | Press the **Power** button on the remote. |
| Air filter remote shows `AU` | Auto mode on remote | Press `+` again, then adjust fan speed with `+`/`-` (speed `20` works well). |

## Pre-Run & Post-Run Checklist

**Before pressing the orange xTool button:**
1. Air filter is turned on (speed ~20).
2. Safety key is present.
3. Enclosure is completely closed.
4. Operator will stay next to the machine for the entire run.

**After the machine beeps and xTool Studio shows finished:**
1. Open enclosure, remove the PCB, and wipe it clean.
2. Clean out debris/bits between the black bed fins.
3. Power off using the **silver power button** (never the E-stop).
