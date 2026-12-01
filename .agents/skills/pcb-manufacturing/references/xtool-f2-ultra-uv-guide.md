# Aalto FabLab xTool F2 Ultra UV PCB Engraving Reference

Source: [Getting started with xTool F2 Ultra UV PCB Engraving — Aalto Wiki](https://wiki.aalto.fi/spaces/AF/pages/462329853/Getting+started+with+xTool+F2+Ultra+UV+PCB+Engraving)

## Software & Tools

| Stage | Tool | Link / Fallback |
|---|---|---|
| PCB Export | KiCad (Plot + Drill Files) | Local KiCad installation |
| CAM / Laser Paths | EasyTrace5000 (EasyCAM5000) | `https://cam.eltryus.design/` or local: `git clone https://github.com/RicardoJCMarques/EasyCAM5000 && cd EasyCAM5000 && python3 -m http.server` |
| Laser Control | xTool Studio | Installed on the computer next to the xTool F2 Ultra UV |

## Layer & Preset Mapping

| KiCad Layer | EasyTrace5000 Operation | EasyTrace5000 Action | xTool Studio Mode | xTool Studio Preset |
|---|---|---|---|---|
| `F.Cu` | Isolation Routing | Set Isolation Width → **Generate Laser Paths** | Engrave | `FR2 Traces` |
| `Edge.Cuts` | Board Cutout | **Generate Laser Cut Path** | Cut | `FR2 Cut` |
| Drill file (`.drl`) | Drilling | **Generate Drill Marks** | Cut | `FR2 Cut` |
| `F.Silkscreen` (optional) | Copper Clearing | Set unique Clearing colour → **Generate Laser Paths** | Engrave | `FR2 Silkscreen Dark` or `FR2 Silkscreen Light` |

### Critical Export & Import Settings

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
