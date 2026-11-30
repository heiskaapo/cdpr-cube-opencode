# CDPR Cube — Interactive Breadboard Designer

Interactive dual-breadboard studio reproducing the 2× Seeed XIAO (SAMD21 + RP2040) + 4× TMC2208 bench setup from your photo and `stepper_control.ino`.

## Run

```powershell
node breadboard_app/server.js
```

Then open <http://127.0.0.1:8766/>.

## Features

- **Edit to match your exact breadboard:** Click holes in `+ Wire` mode to route new jumpers, click existing wires to change color/endpoints/splice flags, and drag modules (`XIAO SAMD21`, `XIAO RP2040`, `TMC2208` drivers, capacitors, resistors) across rows `1–63` and columns `a–j`.
- **Live electrical net tracer:** Click any hole to highlight its connected 5-hole strip, power rail, and attached component pins.
- **Built-in error finder (`Issues` tab):** Checks for missing `100 µF` `VM` bulk capacitors, `VIO` 5V vs 3.3V logic hazards, split power rails, exposed splices over the 3030 frame, floating `MS1`/`MS2`, and missing `EN` pull-ups.
- **Presets & Persistence:** Switch between `Current Breadboard` and `Recommended Safe Breadboard`, or export/save `breadboard_layout.json`.
