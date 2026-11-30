# XIAO Stepper Control

Zero-dependency local web application for controlling two stepper motors connected to a Seeed Studio XIAO SAMD21 running [`stepper_control.ino`](../stepper_control/stepper_control.ino).

## Quick Start

1. From the project folder, start the local server:
   ```cmd
   node motor_control/server.js
   ```
2. Open <http://127.0.0.1:8765/> in any browser.
3. Click **Connect XIAO**:
   - **Server Bridge (default):** Auto-detects the XIAO SAMD21 (`VID 2886 / PID 802F`) via Windows serial port and works in any browser without port-picker prompts.
   - **Web Serial:** Connects directly from desktop Chrome or Edge using the browser Web Serial API.

## Features

- **Dual Motor Deck (Motor 1 & Motor 2):** Dedicated Reverse / Forward jog controls with live SVG rotor animation and ramp progress ring.
- **Speed & Travel Calculator:** Synced sliders, numeric inputs, presets, microstepping conversion (persisted in `localStorage`), pulse-rate meter against the `2000 pulses/s` firmware limit, and estimated travel accounting for the firmware's trapezoidal ramp (`150 + 2·t` pulses/s).
- **Bench Sequence Queue:** Chain multi-step forward/reverse jogs and pauses with live step tracking and instant abort on Stop.
- **Keyboard Shortcuts:** `1` / `2` select motor, `←` / `→` jog reverse/forward, `Space` or `Esc` sends `STOP` immediately.
- **Live Serial Telemetry Log:** Timestamped `TX` / `RX` / `SYS` console with `PING` verification.

## Pinout

| Motor | STEP | DIR | EN (active-low) |
| --- | --- | --- | --- |
| 1 | D2 | D1 | D0 |
| 2 | D8 | D7 | D9 |

## Flashing & Safety Notes

For USB-only flashing, keep the motor supply off and disconnect the XIAO from both drivers before attaching USB. On Windows, run `upload-firmware.cmd` in this folder to build and flash `stepper_control.ino`. Reconnect the drivers with all power off; bring up motor power to both drivers before USB supplies their shared `VIO`.

Default conversion is `200` full steps/rev and `8` microsteps/full step (TMC2208 with MS1/MS2 low). Jog one unloaded motor at a time and keep the shaft clear. Both drivers release holding torque when idle; do not use with suspended or loaded axes. Software **STOP** is not a hardware emergency stop.
