# CDPR 3030 · Z-Rail Hook Routing

Minimalistic full-bleed interactive visualizer for the 30×30 8-cable CDPR with corner Z-axis linear-rail routing hooks and an animated wire clip-in / cam-release procedure.

## Views

- **3D System:** Direct 3D manipulation of all 4 corner Z-rail carriages (`↕`), payload (`Shift+Drag` for Z), blockage, and camera orbit, with a compact floating 2D vertical slice and collapsible `⚙` dimensions drawer.
- **Route / Remove:** Full-bleed mechanical cutaway + 3× magnified snatch-hook close-up with a single timeline scrub rail showing:
  1. `01 Park` — carriage parked low beside the bottom wire
  2. `02 Clip In` — wire pushes past the one-way spring keeper gate into the V-groove roller
  3. `03 Climb` — carriage climbs the Z-rail while the winch feeds coupled `ΔL`, lifting the wire over the blockage
  4. `04 Descend` — carriage returns to park stop while the winch reels in `ΔL`
  5. `05 Release` — bottom park-stop cam pin (or thumb tab) pushes the spring gate open
  6. `06 Free` — wire slips cleanly out the open throat back to direct corner routing

## Preview Locally

Open [`index.html`](index.html) directly or serve locally:

```bash
python -m http.server 8772 -d cdpr_hook_routing_viz
```
