# CDPR 3030 · Interactive 3D Robot Simulation

Minimalistic, real-world 3D simulation of the 30×30 anodized grey aluminum Cable-Driven Parallel Robot (CDPR) carrying the 3D-printed OnePlus 8 phone mount, built directly from the repository's CAD dimensions and STL parts.

![CDPR 3030 in eight-wire mode, with the phone suspended between the winches](preview.jpg)

## Controls

- **Orbit (all angles):** Left-drag · **Pan:** Right-drag · **Zoom toward pointer:** Scroll
- **Inspect a part:** Double-click it. Double-click again or double-click the background to return to the full view without moving the phone.
- **Move X / Y:** `W` `A` `S` `D` or Arrow keys
- **Move Z (Up / Down):** `E` / `Q` (or `Space` / `Shift`)
- **6-DOF Tilt (8W mode):** `I` / `K` Pitch · `J` / `L` Roll · `U` / `O` Yaw (clamped live by exact 6×8 positive-tension wrench equilibrium, cable-to-cable, phone, and frame clearance)
- **Toggle 8-wire 6-DOF / 4-wire 3-DOF:** `B` (or `8W / 4W` pill — switching to `4W` self-levels under gravity)
- **Reset pose & camera:** `R` (or `↺`)

## Run Locally

```bash
python -m http.server 8775 -d cdpr_sim
```

Then open http://127.0.0.1:8775/ in a WebGL 2 browser. The scene, CAD meshes, and Three.js modules are served locally.

## Rendering

`app.js` assembles the mechanism in CAD millimetres and converts it to metres for rendering. `finishes.js` generates the surface grain, print layers, and OLED artwork. `studio.js` lights the scene and renders the tabletop, reflections, and shadows. `occlusion.js` adds contact shading without filtering the thin cables.

`assets/09_motor_spool_v2.stl` is a reduced visualization mesh derived from `cad/out/stl/09_motor_spool_v2.stl` (12,134 triangles). Use the original CAD export for printing.
