# Finite Reel-Count Four-Motor CLI

Run `cdpr-cli` (or `xiao-motors`) from any terminal folder, or `node stepper_cli_four.js` from the project folder. Close web-app serial connections and Arduino Serial Monitor first. The controller looks for one XIAO SAMD21 and one XIAO RP2040 running `stepper_control` firmware with `LIVE4` support. `--check` verifies both firmware replies without moving any motor.

| CLI motor | Name | Board | STEP | DIR | EN (active low) |
| --- | --- | --- | --- | --- | --- |
| 1 | oikea | SAMD21 | D2 | D1 | D0 |
| 2 | takana | SAMD21 | D8 | D7 | D9 |
| 3 | edessä | RP2040 | D1 | D2 | D0 |
| 4 | vasemmalla | RP2040 | D8 | D7 | D9 |

## Finite Reel Control (No Indefinite Rotation)

Every move runs a **finite number of spool reels (revolutions)** and **automatically decelerates and stops** when the count reaches zero so cables cannot over-wind indefinitely.

- **Default selection:** `M1` (single motor). Press **`1`–`4`** to select one motor or **`0`** for all four.
- **Queue reels:** **`↑`/`↓`** or **`W`/`S`** ±0.25 rev · **`←`/`→`** or **`A`/`D`** ±0.05 rev · **`+`/`-`** ±1.00 rev · **`C`** clear queue.
- **Execute queued reels:** Press **`Enter`** or **`G`**.
- **Type exact reels & run:** Press **`E`**, then type either:
  - a single number for the selected motor(s), e.g. `0.5` or `-1.25`, or
  - per-motor pairs to run simultaneously, e.g. `1:0.5 2:0.5 3:-0.25 4:0`.
- **Speed & counters:** **`[` / `]`** adjusts cruise speed (±5 RPM, default 25 RPM); **`Z`** zeroes the session total reel counters.
- **Emergency stop & exit:** **`Space`/`X`** halts all motors immediately; **`Q`/`Ctrl+C`** stops and exits.
- **Safety cap:** Moves are capped at `±10` reels per command by default (`--max-revs=N` to change). Spool drum diameter is `20 mm` (~`62.8 mm` of cable per reel).

## Continuous Test Mode (Press `M` or `--continuous`)

For bench testing without cables loaded, press **`M`** inside the CLI (or start with `cdpr-cli --continuous`) to toggle **Continuous Test Mode** (switching modes stops all motors first):

- **`F`** or **`Enter`**: run **all 4 motors** continuously at the default speed (`+25 RPM`, adjustable with `[` / `]`).
- **`1`–`4`** select one motor (`0` = all), **`↑`/`↓`** (`W`/`S`) ±5 RPM, **`←`/`→`** (`A`/`D`) ±1 RPM, **`+`/`-`** ±15 RPM, **`R`** reverse (slews through zero).
- **`Space`/`X`**: stop all immediately · **`M`**: return to safe finite reel mode.

To flash, isolate both XIAOs from their driver circuits with power off (or keep `VM` powered when flashing in-place). Use `stepper_control/stepper_control.ino` for both boards:
- SAMD21: `Seeeduino:samd:seeed_XIAO_m0`
- RP2040: `rp2040:rp2040:seeed_xiao_rp2040`
