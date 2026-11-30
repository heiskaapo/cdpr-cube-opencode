"""Convert the generated STEP assemblies and printable kits into native FreeCAD 1.0 .FCStd files.

Run with:
  "C:\Program Files\FreeCAD 1.0\bin\python.exe" cad\convert_to_freecad.py
"""

import os
import sys
import FreeCAD
import Import

CAD_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(CAD_DIR, "out")
FC_DIR = os.path.join(OUT_DIR, "freecad")
os.makedirs(FC_DIR, exist_ok=True)

STEP_JOBS = [
    ("corner_pulley_assembly.step", "corner_pulley_assembly.FCStd"),
    ("corner_pulley_printable_kit.step", "corner_pulley_printable_kit.FCStd"),
    ("stepper_holder_assembly.step", "stepper_holder_assembly.FCStd"),
    ("stepper_holder_printable_kit.step", "stepper_holder_printable_kit.FCStd"),
    ("stepper_holder_side_assembly.step", "stepper_holder_side_assembly.FCStd"),
    ("stepper_holder_side_printable_kit.step", "stepper_holder_side_printable_kit.FCStd"),
    ("stepper_holder_side_34mm_assembly.step", "stepper_holder_side_34mm_assembly.FCStd"),
    ("stepper_holder_side_34mm_printable_kit.step", "stepper_holder_side_34mm_printable_kit.FCStd"),
]

for step_name, fc_name in STEP_JOBS:
    step_path = os.path.join(OUT_DIR, step_name)
    fc_path = os.path.join(FC_DIR, fc_name)
    if not os.path.exists(step_path):
        print(f"MISSING STEP: {step_path}", file=sys.stderr)
        sys.exit(1)

    doc_name = os.path.splitext(fc_name)[0]
    doc = FreeCAD.newDocument(doc_name)
    Import.insert(step_path, doc.Name)
    doc.recompute()
    doc.saveAs(fc_path)
    print(f"Wrote FreeCAD document: {fc_path} ({len(doc.Objects)} objects)")
    FreeCAD.closeDocument(doc.Name)
