# xTool F2 Ultra UV — Galvo Laser PCB Etching & Drilling Visualization

An interactive, button-free 3D optical cutaway and live micro-physics explorer demonstrating how a **355 nm UV dual-galvo laser** (like the **xTool F2 Ultra UV** at Aalto FabLab) etches copper isolation moats, drills through-holes via multi-pass helical trepanning, and cuts FR-2 PCBs.

## Open Locally

Open `index.html` directly in any modern browser, or serve locally:

```bash
python -m http.server 8775 -d galvo_uv_viz
```

Then visit `http://127.0.0.1:8775/`.

## Direct-Manipulation Gestures

- **Drag empty space:** Orbit and tilt the 3D optical cutaway view.
- **Scroll wheel:** Zoom smoothly from full enclosure down to individual pads and drill holes.
- **Drag the laser spot / copper surface:** Steer the X/Y galvo mirrors manually to etch custom channels; hold still on the copper to drill down through FR-2. Double-click the PCB to resume the automated cycle.
- **Drag the FR-2 board edge (front grip bar):** Slide the board across the bed to experience dead-center specular copper back-reflection vs. safe off-center placement toward the fume exhaust.
- **Drag the `⇅ Z` focus collar on the left column:** Shift focal waist height to see Gaussian divergence and copper ablation threshold drop-off. Double-click to snap back to LiDAR Auto-Focus.
- **Drag the X-Galvo or Y-Galvo mirror directly:** Rotate the mirror shaft manually and observe the `2·Δθ` optical lever.
- **Hover or click any subsystem:** Inspect internal diagrams (355 nm THG crystal chain, 5× Galilean beam expander, galvo angle-doubling servo, F-Theta flat-field vs. spherical lens, LiDAR Z-ranging, specular back-reflection geometry). Double-click the **355 nm UV Source** (or open `uv-physics.html`) to launch the full **355 nm DPSS Resonator & Cold Ablation Atomic Simulator**, where you can drag the **Q-Switch**, tilt the **THG LBO crystal**, and scrub wavelength (`1064 nm IR ↔ 355 nm UV`) over a live Cu/FR-2 atomic lattice.
- **Drag the bottom timeline bar:** Scrub seamlessly through `01 Focus` → `02 Etch Traces` → `03 Drill Holes` → `04 Cutout` (`Space` pauses/resumes, `R` resets).
