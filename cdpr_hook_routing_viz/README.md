# CDPR Z-Column Linear-Rail Hook Routing Explorer

Interactive 3D & 2D engineering website illustrating **modifiable Z-axis linear-rail routing carriages with outreaching hooks** on the 30×30 aluminum extrusion 8-cable CDPR robot.

## What It Demonstrates

When the XY operating area grows large relative to the Z-column height (high aspect ratio), bottom-corner cables run at very shallow angles near the work floor and snag on floor fixtures or blockages. Mounting each corner's outreaching routing hook on a **vertical linear rail** along the 30×30 Z-column lets the bottom cable's exit height `Z_hook(t)` glide continuously upward to clear obstacles — unlocking manipulation far across the workspace — and slide back down when unobstructed.

## Interactive Features

- **Drag any corner Z-Rail Carriage (`C1–C4`) vertically directly in 3D** (`↕`) to raise or lower that bottom cable's routing point along the linear rail.
- **Drag the End-Effector Payload** in 3D (`Shift + drag` for Z height) and **drag the Blockage** anywhere across the floor.
- **3 Control Modes:**
  - `Parked Bottom`: all 4 carriages parked at `Z = 35 mm` (shows floor-level cable collision & blocked workspace shadow).
  - `Manual Z-Rail`: set or drag each corner's linear-rail carriage independently (or sync all 4).
  - `Auto Z-Track`: each corner's linear-rail carriage dynamically glides to the minimum height needed to clear the blockage with a `32 mm` margin while staying as low as possible for maximum downward tension.
- **Floor Workspace Recovery Heatmap:** highlights the exact far-side floor area unlocked by elevating the Z-rail carriage vs. the blocked shadow zone.
- **Synchronized 2D Vertical Elevation Slice:** live cross-section from the selected corner Z-column to the payload showing clearance (`+Δc mm`), cable feed delta (`ΔL`), and tension regime (`Downward Tension` vs. `Hybrid Z_rail ≥ Z_ee`).

## Opening Locally

Open [`index.html`](index.html) directly in any browser, or serve locally:

```bash
python -m http.server 8772 -d cdpr_hook_routing_viz
```

Then visit `http://127.0.0.1:8772`.
