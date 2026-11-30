# CDPR cube — development handoff

Open `C:\Users\aapoh\Desktop\cdpr-cube-opencode` as the workspace in Google Antigravity. This folder contains the firmware, Windows control tools, local web interface, and saved bench results. It is not currently a Git repository. Start with [the four-motor CLI guide](FOUR_MOTOR_CLI.md) for operation and this handoff for the file map and test status.

For parts and tools lookups, see [Add Fablab Finder to Google Antigravity](ANTIGRAVITY_FABLAB_SETUP.md).

## What has been built

- A standalone SAMD21 wiring-test sketch, followed by serial-controlled firmware shared by the XIAO SAMD21 and XIAO RP2040. Each board controls two STEP/DIR/EN drivers. The shared firmware supports timed jogs, linear and quadratic ramps, legacy continuous control, and watchdog-protected live commands.
- A local two-motor web app for the SAMD21 with jogging, a speed/travel calculator, a bench sequence queue, and a serial log. It supports either the Windows serial bridge or browser-direct Web Serial. It was not extended to four motors.
- An interactive two-motor CLI and a separate speed-ramp tool that saves bench runs. The newer four-motor CLI is the starting point for further four-motor development: it detects both boards, keeps independent targets for each motor, slews through zero on reversal, and stops the session on a serial fault.
- This is a bench motor-control workspace. There is no CDPR positioning or kinematics layer, cable-length or tension feedback, or measured shaft-speed feedback in these files. The four-motor CLI sends per-board velocity commands over separate USB links; it does not synchronize STEP edges across boards.

## Where to find the files

| File | Purpose |
| --- | --- |
| [`stepper_control/stepper_control.ino`](stepper_control/stepper_control.ino) | Main Arduino sketch for **both** boards. USB serial at 115200; `HELLO` / `LIVE` for the four-motor CLI, plus `PING`, `JOG`, `RAMP`, `SET`, and `STOP`. |
| [`stepper_cli_four.js`](stepper_cli_four.js) | Current four-motor keyboard CLI. Uses one serial-bridge process per board. |
| [`FOUR_MOTOR_CLI.md`](FOUR_MOTOR_CLI.md) | Operating instructions, keyboard controls, board/core selection, and flashing notes. |
| [`stepper_cli_four.test.js`](stepper_cli_four.test.js) | Hardware-free tests for USB board ordering, CLI argument validation, and slew/reversal logic. |
| [`stepper_cli_four_faults.log`](stepper_cli_four_faults.log) | Recorded serial faults and host timing diagnostics. |
| [`stepper_cli.js`](stepper_cli.js) | Older single-board, two-motor live CLI. Uses `SET`, not the newer `LIVE` watchdog. |
| [`ramp_motors.js`](ramp_motors.js) / [`last_speed_test.json`](last_speed_test.json) | Single-board bench speed-ramp tool and its saved run history. |
| [`stepper_test/stepper_test.ino`](stepper_test/stepper_test.ino) | Original SAMD21 wiring-test sketch. Automatically enables the drivers and sends repeated pulse bursts; not the normal firmware. |
| [`motor_control/README.md`](motor_control/README.md) | Two-motor web app setup and usage. |
| [`motor_control/server.js`](motor_control/server.js) | Local Node.js HTTP server and serial-bridge API, default `http://127.0.0.1:8765/`. |
| [`motor_control/index.html`](motor_control/index.html), [`style.css`](motor_control/style.css), [`app.js`](motor_control/app.js) | Browser interface, styling, and UI/transport logic. |
| [`motor_control/serial-bridge.ps1`](motor_control/serial-bridge.ps1) | Shared Windows PowerShell/C# USB serial adapter used by the CLIs and web server. |
| [`motor_control/upload-firmware.cmd`](motor_control/upload-firmware.cmd) / [`upload-firmware.js`](motor_control/upload-firmware.js) | Windows Arduino CLI upload helper for **SAMD21 only**. For RP2040, select its board/core in Arduino IDE and use the main sketch. |

The `xiao-motors` shortcut lives **outside** the workspace at `C:\Users\aapoh\.local\bin\xiao-motors.cmd`. It points to the current Desktop folder. If you move or copy the project, use `node stepper_cli_four.js` from the new root or update the shortcut separately.

## Resume development

The Node tools use built-in modules; there is no `npm install` step. The Windows bridge uses `powershell.exe`. Arduino IDE or Arduino CLI and the two board cores are needed only for compiling/flashing firmware.

```powershell
# From the workspace root — no hardware required:
node --test stepper_cli_four.test.js

# Boards connected — checks board identities without commanding movement:
node stepper_cli_four.js --check
```

Close Arduino Serial Monitor and disconnect the web app before opening the four-motor CLI. If autodetection is ambiguous, pass `--ports=COMx,COMy` (replace with actual ports; SAMD21 first). The RP2040 COM number can change after flashing. `node stepper_cli_four.js` opens the live controller in an interactive terminal; its initial selection is **all motors**, so select `1`–`4` before adjusting speed for a single-motor test. For the separate web UI, run `node motor_control/server.js` and open `http://127.0.0.1:8765/`.

| CLI motor | Name | Board | STEP | DIR | EN (active-low) |
| --- | --- | --- | --- | --- | --- |
| 1 | oikea | SAMD21 | D2 | D1 | D0 |
| 2 | takana | SAMD21 | D8 | D7 | D9 |
| 3 | edessä | RP2040 | D1 | D2 | D0 |
| 4 | vasemmalla | RP2040 | D8 | D7 | D9 |

The default conversion is 200 full steps × 8 microsteps = 1,600 pulses/rev. Four-motor `LIVE` control is capped at 4,000 pulses/s per motor (150 commanded RPM at that setting), with a 500 ms firmware watchdog while live motion is active. The host refreshes each board independently and checks for missing acknowledgments. Software STOP and watchdog expiry disable the drivers and release holding torque: bench-test with unloaded motors, not a suspended platform. Follow the isolation and power-up notes in [FOUR_MOTOR_CLI.md](FOUR_MOTOR_CLI.md) when flashing or rewiring.

## Verification and open items

- All **3** Node unit tests passed when preparing this handoff. No hardware handshake, firmware upload, or motor movement was performed during the handoff.
- `last_speed_test.json` contains seven older two-motor linear ramp runs. The latest recorded stop was **8,681 pulses/s (325.5 calculated RPM)** in reverse; the highest recorded stop was **14,236 pulses/s (533.9 calculated RPM)** forward. These are commanded rates converted using the step settings, not measured speeds, validated stall limits, or four-motor results.
- `stepper_cli_four_faults.log` contains a Windows I/O-aborted report for `COM7` dated 2026-11-26. It shows a 324 ms maximum host tick gap and stale last-ACK timestamps with no write pending. It does not establish a root cause or confirm a fault during motion. If it recurs, check the current COM assignments, run the no-motion handshake, and compare fresh timing logs before changing the watchdog or serial code.
