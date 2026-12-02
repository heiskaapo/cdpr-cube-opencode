# CDPR Cube — Interactive PCB Current & Subpath Tracer

Interactive web viewer that parses all KiCad PCBs under `pcb/` live from disk (plus any dropped `.kicad_pcb` file), stitches `0Ω` jumper-bridged sub-nets into complete electrical paths, and highlights where current flows on touch or hover.

## Run

```powershell
node pcb_viewer/server.js
```

Then open <http://127.0.0.1:8767/>.

## Features

- **Touch / Hover Highlighting:** Hover or tap any trace, pad, via, or jumper wire to light up its full electrical path with animated source-to-sink current flow and dim everything else.
- **Full Path vs. Single Subpath:** Switch between following current across top-side `0Ω` jumpers (`JP*`) or isolating any individual KiCad copper subpath.
- **All 5 Repo PCBs + Live Reload:** Switch between the modular 4-ch driver, ESP32-S3 controller, compact 1-sided, compact 2-sided, and original Rev 2.0 boards, or drag-and-drop any `.kicad_pcb` file.
- **Top View / Bottom (Mirrored) Flip:** Flip the board to match soldering or probing the bottom copper side while keeping all labels upright.
- **Current & Ampacity Inspector:** Shows source/destination pins with schematic pin names, jumper bridges, trace width range, copper length, IPC-2221 1 oz current capacity estimates, and attached decoupling/pull-up passives.
