# CDPR 3030 · Interactive 3D Robot Simulation

Minimalistic, real-world 3D simulation of the 30×30 anodized grey aluminum Cable-Driven Parallel Robot (CDPR) carrying the 3D-printed OnePlus 8 phone mount, built directly from the repository's CAD dimensions and STL parts.

## Controls

- **Orbit (all angles):** Left-drag · **Pan:** Right-drag · **Zoom:** Scroll
- **Move X / Y:** `W` `A` `S` `D` or Arrow keys
- **Move Z (Up / Down):** `E` / `Q` (or `Space` / `Shift`)
- **6-DOF Tilt (8W mode):** `I` / `K` Pitch · `J` / `L` Roll · `U` / `O` Yaw (clamped live by exact 6×8 positive-tension wrench equilibrium, cable-to-cable, phone, and frame clearance)
- **Toggle 8-wire 6-DOF / 4-wire 3-DOF:** `B` (or `8W / 4W` pill — switching to `4W` self-levels under gravity)
- **Reset pose & camera:** `R` (or `↺`)

## Run Locally

```bash
python -m http.server 8775 -d cdpr_sim
```

Then open http://127.0.0.1:8775/ in your browser.
