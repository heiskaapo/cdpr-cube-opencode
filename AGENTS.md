# Workspace Rules

## Automatic Git Commit & Push

- Whenever you create, edit, or delete files in this repository, stage the relevant changes, commit them with a clear, concise commit message, and push to GitHub (`origin` on the current branch) before finishing your response.
- Always check `git status` before staging and never commit secrets, credentials, temporary/cache files, or editor/KiCad lock files (such as `*.lck`, `fp-info-cache`, or `*.kicad_prl`).
- Verify that `git push` succeeds before reporting completion; if the remote has new commits, pull with rebase (`git pull --rebase`) when safe, or report any conflict or push error clearly.

## Workspace Skills Preference

- Always store and update skills as workspace skills under `.agents/skills/` (committed and pushed to GitHub) rather than machine-local global skills, so they stay accessible across the user's PCs.

## PCB Hardware Constraints

- **TMC2208 Motor Driver Modules Mounted Components-Up (Mirrored Pinout):** The project's physical TMC2208 StepStick modules have their header pins soldered on the non-component side so they plug into top-side sockets **components-up** (flipped face-over relative to standard SilentStepStick orientation). Do **not** assume standard counter-clockwise DIP-16 StepStick footprints or suggest desoldering the pins. For **every new PCB design**, use a mirrored top-side (`F.Cu`) footprint (e.g., `TMC2208_StepStick_DIP16_CompUp`, `12.70 mm` row pitch) where pins `1 (EN) → 8 (DIR) → 9 (GND_L) → 16 (VM)` run **clockwise** when viewed from the top of the board (opposite pairs unchanged: `EN↔VM`, `MS1↔GND_M`, `MS2↔2B`, `PDN↔2A`, `NC↔1A`, `CLK↔1B`, `STEP↔VIO`, `DIR↔GND_L`), keep the footprint on `F.Cu` (do not double-mirror by flipping to `B.Cu`), clearly mark `EN`, `VM`, and `COMPONENTS UP` on silkscreen/docs, and model the components facing up in 3D previews.
- **Easy-Solder Oversized Pads & Wide Traces on FR-2 Boards:** Because Aalto FabLab FR-2 laser/milled PCBs have no solder mask and no plated through-hole barrels, never use tight fab-house pad sizes (`<= 2.0 mm`) or hairline `0.50–0.60 mm` traces. For **every new PCB design**, prioritize hand-solderability (allowing modest board growth within the `< 95 × 70 mm` FR-2 safe window) using: `3.20 × 1.95 mm` elongated oval pads on `2.54 mm` headers/sockets (`1.0 mm` drill, `0.59 mm` pin-to-pin gap), `>= 2.80 mm` pads on axial resistors/ceramic caps/jumpers, `>= 2.60 × 3.00 mm` pads on `3.50 mm`-pitch electrolytics, `>= 3.60 mm` pads on `5.00 mm` screw terminals, `>= 2.60/0.90 mm` wire-vias on double-sided boards, `>= 0.70 mm` thermal relief spokes, and wide traces (`>= 1.00 mm` logic, `>= 1.20 mm` logic power, `>= 1.60 mm` motor coils, `>= 2.00–2.20 mm` `VMOT`/Star `GND`), expanding footprint silkscreen/courtyards outside the enlarged pads so KiCad DRC stays at 0 warnings.
