---
name: fablab-finder
description: Check whether the fablab/makerspace has a required component, tool, or material and return its exact storage location. Use when the user asks "do you have X", "where is X", needs anything for a project, checks a BOM, or wants an in-stock alternative. Searches references/makerspace_inventory.csv.
---

# Fablab Finder

Search-focused lookup skill backed by the makerspace inventory snapshot in this skill directory.

## Inventory source

- Dataset: `references/makerspace_inventory.csv`
- Columns: `Location, Section, Row, Column, Item`
- Size: 606 rows, 526 unique item names.
- Storage groups in the data:
  - `Active Components Cabinet` (251 rows): sections `1.1 Upper Left` .. `1.7 Lower (Blue Bins)`. MCUs, sensors, dev boards, motor drivers.
  - `Rotating Electrical Components Tower (Passive Components)` (287 rows): `Side 1` connectors/switches/hardware, `Side 2` USB/cables/PCB, `Side 3` diodes/LEDs/ICs, `Side 4` resistors/capacitors/batteries.
  - `Motor & Mechanical Components Cabinet` (23 rows).
  - `Auxiliary Component Storage - Shelf Next to 3D Printers` (45 rows).
- 68 rows have a blank `Section` — report them as "section not recorded", never invent one.

Paths in this file are relative to the folder containing this `SKILL.md` (the skill base directory).

## Core workflow

1. Extract the requested items from the user message. Keep the user's wording as the "requested" label, and note specs that matter for compatibility (voltage 3.3V/5V, protocol I2C/SPI, connector size, MCU vs. raw IC).
2. Search each item in the inventory before answering. Never guess stock or locations from memory.
3. Score hits by relevance:
   - **Exact** — the item name matches the request (case-insensitive, tolerant of `-`/`/`/space variants).
   - **Similar** — same category/spec from the CSV (e.g. another Arduino board, another PIR sensor).
   - **Not listed** — no match in the CSV.
4. Return every distinct storage slot found. If the same `Item` appears on multiple rows, list each `Location | Section | Row | Column` — duplicates mean multiple slots/qty.
5. If nothing matches, try one broader category search (see Synonyms) and then report the item as not listed. Never claim an item exists if it is not in the CSV.

## How to search

In order of preference:

1. **Script** (deterministic, ranked):
   `scripts/search-inventory.ps1 -Query "<item>" -Top 10`
   Run it from the skill base directory, e.g. via PowerShell:
   `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/search-inventory.ps1 -Query "arduino nano"`
   Switch the `Query` per item. If the script fails, fall back to step 2.
2. **Direct lookup**: read or `grep` `references/makerspace_inventory.csv` with a case-insensitive partial match on `Item`, e.g. `grep -i "esp32" references/makerspace_inventory.csv`.

Both must actually be run — do not answer from the keyword list below alone.

## Synonyms and query expansion

Item names in the CSV are uppercase and often abbreviated. When a full-phrase query returns 0 rows, retry with shorter tokens and category words:

- `ESP32` → `ESP32`, then `ESP`; `Arduino` → `ARDUINO`; `Raspberry` → `RPI`, `RASPBERRY`
- `breadboard`/`protoboard` → `BREADBOARD`, `PROTO`; `multimeter` → `MULTI`, `METER`
- `resistor`/`capacitor` → search the exact value (e.g. `10K`, `100N`) and the `Side 4` tower sections
- `motor driver`/`H-bridge` → `MOTOR DRIVER`, `DRV`, `TB67`, `A49`, `H-BRIDGE`
- `sensor` → `SENSOR` to browse the category, then pick by spec (I2C, PIR, PIR vs. distance)
- `jumper wire`/`杜邦线` → `JUMPER`, `WIRE`, `DUPONT`; `header`/`pin` → `PIN`, `HEADER`
- Try removing fillers: "a 10k resistor" → `10K`; "M2.5 screw" → `M2.5`, `M2`, `SCREW`

If a query still has 0 hits, report **Not listed** — do not substitute a synonym hit without labeling it as similar.

## Output format

Match the user's language (default English; Finnish if the user writes Finnish).

Single or few items — table:

| Requested | Status | Found as | Location | Section | Row | Column |
|---|---|---|---|---|---|---|
| e.g. Arduino Nano | Found exact | ARDUINO NANO ... | Active Components Cabinet | 1.5 Center-Center | ... | ... |
| e.g. laser cutter | Not listed | — | — | — | — | — |

Rules:

- **Status** is exactly one of `Found exact`, `Found similar`, `Not listed`.
- For `Found similar`, show the item's own exact location — never reuse the requested item's location.
- For `Not listed`, write that it is not in the 606-row inventory snapshot and suggest verifying physically in the lab or asking staff. Do **not** claim it is definitely unavailable lab-wide.
- If a slot has blank `Section`/`Row`/`Column` in the CSV, write "not recorded" for that cell.
- Keep locations verbatim from the CSV (spelling/caps) so the user can match cabinet labels.

BOM / multi-item requests — also add a summary line ("7 of 9 listed; missing: ...") and a short shopping/verify list of the missing items only.

## Alternatives

Only propose alternatives that are present in the CSV, each with its own location. Prefer same-function items compatible with the stated spec (voltage, protocol, footprint). Example pattern: if the requested 5V sensor is absent, a 3.3V I2C sensor that *is* listed is similar — but flag the voltage/protocol tradeoff and suggest a level shifter only if a shifter is itself listed (search `TXB`, `LSHIFT`, `LEVEL` first).

## Tools and facility equipment

The CSV mainly lists components, boards, sensors, drivers, passive parts, connectors, and cables. General lab tools/machines (3D printers, laser cutter, soldering stations, power tools) are rarely itemized. If the user asks for those and the CSV has no hit, say so plainly and do not hallucinate a cabinet location — direct them to check the machine area or ask staff.

## If the user asks for build guidance (mentor-lite)

The default mode is lookup only. If the user follows up with "how do I build/wire/code it", switch to a brief mentor mode:

- Adapt language: beginners get jargon explained (I2C, H-bridge) and pin-by-pin wiring; advanced users get concise tables and spec-focused notes.
- Go step by step (breadboard → test code → permanent assembly), one step at a time, waiting for confirmation.
- Re-verify every component's stock/location from the CSV before recommending it; never recommend an unlisted part without labeling it as to-buy.
