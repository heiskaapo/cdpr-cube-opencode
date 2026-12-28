---
name: cdpr-motor-bringup
description: Check and restore access to all 4 CDPR XIAO RP2040 motor-controller boards (8 motors) on Windows USB. Use whenever the user says the app can't access all motor controllers/boards, a COM port is missing or changed, "which port can you access", "try again" after replugging USB, or before debugging any motor_cli app (stepper_cli, kinematics_cli/cdpr, tension_cli, box_learner, cdpr_game, spatial_cal). Covers PnP enumeration, USB-hub Code 43 descriptor failures, COM renumbering, boards.json identity updates, and the safe --check verification procedure.
---

# CDPR Motor Board Bring-Up

The rig has **4× Seeed XIAO RP2040 boards × 2× TMC2209 = 8 motors**. Identity ground truth is `motor_cli/boards.json` (serial + fallbackPort + per-motor corner/reelDir/fixedMres). COM numbers in this skill are examples — always re-read `boards.json` and live enumeration.

## Hard rules

- **Access checks command no motion.** Use only `HELLO` / `STOP` / `TMC_SCAN`-class checks (`stepper_cli.js --check`). Never jog/move motors to test access.
- **Global motor ID = `(board − 1) × 2 + channel`, always.** Never derive IDs from detection order or `--ports` argument order — that silently remaps every motor after a missing board (real bug, fixed 2026-12-19). All apps must use `motor_cli/xiao_boards.js` (`detectXiaoDevices`, `explicitDevices`, `resolveBoardNum`, `motorIdsForBoard`, `motorIdFor`, `missingBoardsMessage`). Do not copy-paste a new detector into an app.
- **All 4 boards (8 TMC2209 drivers) are full UART (`v0x21`, 1/8 microstep)** as of 2026-12-28 (Board 2's missing `J4.1–J4.2` & `J5.1–J5.2` `P4↔P5` bridges were soldered and verified online). All 4 boards should report `UART_OK` when 12 V VMOT is ON (`fixedMres: null`, `sgThresh: 70/80` in `boards.json`).

## Expected healthy state (verified 2026-12-28)

| Board | Serial (stable part) | Motors (ch1/ch2) | TMC UART |
|---|---|---|---|
| 1 | `4250304B38353816` | TOP_BR / BOT_BR | OK (`v0x21`) |
| 2 | `4250304B38353815` | BOT_BL / TOP_BL | OK (`v0x21`) |
| 3 | `4250304B38353817` | BOT_FR / TOP_FR | OK (`v0x21`) |
| 4 | hub-path serial, e.g. `6&934B388&0&2` (changes per USB port!) | BOT_FL / TOP_FL | OK (`v0x21`) |

Boards 1–3 have unique USB serials and keep them anywhere. Board 4 has no unique serial: Windows synthesizes `#.&…` instance IDs from the hub path, so its serial **and COM number change whenever it moves hub port** (seen: COM14 `7&1A6ECBB5&0&4` → COM16 `6&1A2BE4F&0&2`).

## Procedure

Run from `motor_cli/` unless noted. Report per-board results as a table: board, expected serial/port, present?, firmware check result.

### 1. Enumerate USB (PnP layer — is the board even on the bus?)

```powershell
Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports' AND Present=True" |
  Select-Object Name,DeviceID,Status | Format-List
Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like '*VID_2E8A*' -or $_.InstanceId -like '*VID_0000*' } |
  Select-Object Status,Class,FriendlyName,InstanceId | Format-List
```

Interpretation:

- `USB\VID_2E8A&PID_000A\<serial>` + `USB Serial Device (COMn)` Status OK → board present. Ignore Bluetooth COM8/COM9.
- **`VID_0000&PID_0002/0003` Status Error (Code 43, "Device/Device-Descriptor… Failed") on a hub** → a board *is plugged in* but USB enumeration failed: cable, hub port, hub power, or board USB fault. This is physical, not firmware/software. (`pnputil /restart-device` needs elevation; expect "Access is denied" — don't claim it worked.)
- Board absent entirely (no COM, no error device) → unplugged, no USB power, or dead cable/port.
- Working boards were on PC root hubs while failing ones sat on the external Genesys hub (`VID_05E3&PID_0610`) — hub/cable suspicion is legitimate.

### 2. Firmware/TMC layer — the access check

```powershell
node stepper_cli.js --check
```

Sends only `HELLO`, `STOP`, `TMC_SCAN` per board. Healthy output: 4× `BOARD n [COMx]`, M1–M8 with correct corners' boards, all 4 boards `UART_OK` (`v0x21`). A `WARNING: missing XIAO board(s) …` line names exactly which boards are gone. Explicit-open probe for a specific port: `New-Object System.IO.Ports.SerialPort COMx,115200` → Open fails with "Could not find file" when absent.

### 3. If a board is missing: physical isolation (ask the user — you can't replug USB)

Give the user this exact sequence, then re-run steps 1–2 after each change ("try again" loops are expected):

1. Reseat that board's USB cable at both ends; try a different hub port.
2. **Move the board direct to a PC USB port, bypassing the hub** (working boards were direct on root hubs).
3. Swap in a known-good cable (e.g. from a working board) — separates cable vs board vs hub port.
4. Still Code 43 when direct → suspect the board's USB connector/circuit or a VMOT/power short dragging it down; still absent → no USB power/link at all.

### 4. If enumeration changed: update `boards.json`, then re-verify

Match devices by serial first, `fallbackPort` second (that's what `xiao_boards.js` does). If exactly **one** unmatched XIAO remains, it is Board 4: update its `serial` + `fallbackPort` in `boards.json` to the live values. If more than one is unmatched, stop and ask the user which physical board is which — never guess. Re-run `node stepper_cli.js --check` and confirm it prints `BOARD 4 [COM…]: M7… M8…`; then `node kinematics_cli.js --check` must show M7=BOT_FL, M8=TOP_FL on that port (wrong fallback corners mean identity is still broken).

### 5. Verify the other apps (brief, no motion beyond their designed `--check` hold)

```powershell
node kinematics_cli.js --check   # full 8-motor pulley table; subset --ports= prints WARNING and still reports present boards. Flight mode refuses <4 boards.
node tension_cli.js --check      # per-board M-line summary
node box_learner.js --check      # prints COMx -> board mapping first; exit-1 afterwards about the phone camera/IMU stream is pre-existing and unrelated to motors
```

Web servers (connect via API only when verifying; always release and kill the tree after):

```powershell
$env:NO_TUNNEL='1'; node cdpr_game/server.js    # :8785  POST /api/rig/connect -> GET /api/state (motors[]) -> POST /api/rig/estop
$env:NO_TUNNEL='1'; node spatial_cal/server.js  # :8782  POST /api/rig/connect -> poll GET /api/state (rig.connected, ~8 s) -> POST /api/rig/disconnect
```

Healthy: `boardCount=4`, motors M1–M8 on the right boards/ports/corners, 8/8 `online` (all 4 boards UART_OK), held after connect. Kill via `taskkill /PID <pid> /T /F` (tree, so `serial-bridge.ps1` children die too) and confirm ports free with a final `stepper_cli.js --check`.

### 6. Subset regression test (proves IDs survive a missing board)

```powershell
node stepper_cli.js --check --ports=COM11,COM13   # ports per current boards.json, deliberately reversed
```

Must print the missing-boards WARNING (1, 4), `BOARD 3 … M5/M6`, `BOARD 2 … M3/M4` — identity from `boards.json`, not argument/detection order.

## When editing motor apps

- Board/motor plumbing goes through `motor_cli/xiao_boards.js` only. New app? Require it; don't fork `detectXiaoDevices`.
- Partial rigs: `stepper_cli`/`tension_cli` may run present boards (with the WARNING); `kinematics_cli` flight must refuse <4 boards; `box_learner` already requires 4 mapped boards.
- After any USB replug/hub move, repeat steps 1–2 before trusting COM numbers from older docs, logs, or this skill's examples.
