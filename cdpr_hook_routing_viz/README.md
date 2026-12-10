# CDPR 3030 · Passive J-Hook Routing

Minimalistic, visual-first 3D explorer for a **static passive corner J-hook** on the 30×30 8-cable CDPR — zero extra motors, hooked and unhooked purely by the remaining 7 system motors.

## Views

- **3D System:** Full-bleed interactive 3D CDPR with clickable static corner J-hooks (`C1–C4`), draggable payload & blockage, floor workspace recovery map, and compact floating 2D elevation slice (`⚙` for dimensions).
- **Hook / Unhook:** Live 3D 0-motor choreography showing the remaining 7 motors flying the payload along a glowing 3D trajectory ribbon to sweep wire `C3` over the passive J-hook horn into its V-groove roller (`01 Approach → 02 Sweep In → 03 Clear Work`) and reverse-lift it back out (`04 Lift High → 05 Sweep Out → 06 Direct`), paired with a synchronized **3× Passive J-Hook Close-Up Loupe**.

## Preview Locally

Open [`index.html`](index.html) directly or serve locally:

```bash
python -m http.server 8772 -d cdpr_hook_routing_viz
```
