# CDPR 02 · Parallel phone gripper

[Open the offline viewer](preview.html) in a browser from this checkout. Select a blue test piece to see both jaws at nominal contact. Slide **Opening** to release. **Drive** hides the front guide and makes the sliders transparent. **Explode** separates the stack. The [STEP assembly](assembly.step) is at 19 mm opening. Phone, servo and horn are reference envelopes. Keep the adjacent PCB viewer folder for its local Three.js bundle.

![Suspended phone tray with parallel jaws](assembly.png)

**Bench prototype.** Print the phone gauge and check the horn before making the complete assembly. No powered test, load rating or physical fit test has been performed. The reference photo was unavailable, so this version uses an original self-centering crank mechanism.

## Check the fit first

| Interface | Design basis | Check on hardware |
|---|---|---|
| Bare OnePlus 8 | [OnePlus specifications](https://www.oneplus.com/global/8/specs) give 160.2 × 72.9 × 8.0 mm and 180 g. The pocket is 161.2 × 73.9 mm, with 8.55 mm between seat and bars. | Use the standard 8 without a case. Check screen protector, buttons, glass curvature and bar clearance. |
| Rear camera | The project [phone model](../../cdpr_sim/app.js) locates the island around Y = +48.1 mm. A 28 × 46 × 3 mm keep-out covers estimated camera and flash positions. The through-opening is 58 × 59 mm. | Verify the actual lens position and image with cables connected. Body fit does not guarantee a clear field of view. |
| Motor | [SO-101 follower](https://github.com/TheRobotStudio/SO-ARM100) STS3215. The stronger 12 V variant is assumed. The nominal sleeve is 46 × 25.5 mm. The [SO-101 model](https://github.com/TheRobotStudio/SO-ARM100/blob/main/Simulation/SO101/assets/sts3215_03a_no_horn_v1.stl) is 45.4 × 24.8 mm across the body. | Check the label, connector, 12.5 mm output offset and horn face. Remove any optional rear idler disc. Only the front horn is used. |
| Driven horn | [Feetech drawing, pp. 6–7](https://www.feetechrc.com/Data/feetechrc/upload/file/20200611/6372749961523760249976542.pdf). Round Ø20 mm horn with four M3 threads on a Ø14 mm bolt circle. | Use the supplied horn, centre screw and four M3 × 6 screws. Confirm screw heads fit the Ø6.24 mm counterbores, sit flush, engage through the 4 mm web and do not bottom out. Check the centre head clears Ø7.1 mm. |

1. Print [fit_check.stl](print/fit_check.stl) and one [phone_bar.stl](print/phone_bar.stl). Test the bare phone near an end away from the buttons. This gauge reproduces a cross-section only. The bar should lock in the rails without pressing on the display. Remove burrs first. Do not force anything against glass.
2. Print [rotor.stl](print/rotor.stl) and check it on the motor's horn. If the kit lacks the required horn or fasteners, the design needs adaptation. No additional metal pivots, bearings, nuts, springs or fasteners are part of the assembly.
3. Print the tray and confirm both end stops, buttons, charging opening and lens clearance before suspending anything. Adjust the part dimensions in [design.py](design.py) if needed. Avoid scaling the whole design because this also moves the cable holes and servo axis.

## FDM print set

The three geometry-only 3MF layouts contain all 25 pieces, including the rotor and bars. The optional gauge is separate. If reusing trial parts, omit their duplicates. Choose the correct printer and material profile in PrusaSlicer. Keep the provided orientations, millimetres and 100% scale.

| Layout | Contents | Infill |
|---|---|---|
| [01 · Tray](plates/01_tray.3mf) | Tray, rails, cover | 25% |
| [02 · Frame](plates/02_frame.3mf) | Rear plate, bearing plate, sleeve, left and right fingers | 25% |
| [03 · Moving parts and keys](plates/03_solid.3mf) | Rotor, two sliders, four ties and four tie locks, two jaw locks, two deck locks, two phone bars | 100% |

- PrusaSlicer 2.9.2 test slice used a 250 × 210 mm bed, 0.4 mm nozzle, 0.2 mm layers, four perimeters, five top and bottom layers, rectilinear infill and supports off. The layouts used about 194.5 cm³ or **247 g of PETG** at 1.27 g/cm³. Allow extra for setup and rejected parts. A 180 mm square bed needs a different arrangement or machine.
- [Individual STLs](print/) and [slice report](slice_report.json) are included. Print the sleeve shaft opening down, bearing plate circular recess up, crank pins up and sliders with the bosses up. Leave the ties and wedges flat. Short bridges remain above the bar slots and slider cross-holes. Check bridging and elephant-foot compensation in a small test before committing to the bed.
- Inspect the slot edges, pin roots, crank recesses, cable eyes and all keyways. The nominal 5.6 mm pins use 6.1 mm slots. The 19 × 6 mm slides run in 19.5 × 6.6 mm ways. The key tapers widen to 0.10 mm total interference at the head. Tune BITE for your printer. Reject a loose retainer or cracked print.

## Assembly

Front means the moving jaw side, facing −Y. View it with the deck above the fingers. The camera end is +Y.

1. Insert the servo through the rear of the sleeve with its output toward the front and its body extending to the left of the output. The raised cover seats in the relief. Bring the rear plate over the connectors, towers upward. Route the supplied three-wire lead out the rear and toward the side, away from the lens. Check the connector can be removed without stressing the plug.
2. Feed the four square ties through the rear plate and sleeve from the back. The tie heads stay at the rear and the slots at their tips run vertically. Keep the stack supported until locked.
3. Index the horn with the two printed crank pins vertical at mid-travel. Secure the horn to the servo and the rotor to the horn with the kit screws. Check the rotor clears the sleeve. The bearing plate goes next with the round recess facing the rotor and its two short windows passing the pins.
4. Fit the rails, then the two identical slides. Put the upper slide's rectangular boss on the right, facing out. Turn the lower slide 180° in its plane so its boss is on the left. Both pins must enter their vertical slots. Fit the cover over the bosses and hold the layers together with four small tie locks inserted narrow end down.
5. Put the long right finger on the upper boss and short left finger on the lower boss. Both V grooves face inward at the same height. Insert the two jaw locks from above. Confirm the fingers move parallel without twisting. Never force the servo gearbox to turn.
6. Bring all four towers through the tray from below. Slide one long deck lock per side from rear to front through both towers. Provide slack and strain relief for the bus lead at the side slots. Keep the SO-101 controller off the moving cradle, with USB from controller to PC. Confirm the actual board, motor voltage, polarity and external supply before powering. No controller code is changed.
7. Only after bench checks, install a dummy phone, then the actual phone screen up and camera toward +Y. Slide the two bars from left to right. Ensure neither bar can drift out. Inspect for glass pressure, sliding, screen activation and cable snags.

## What the jaws can reach

![Transparent drive with an 8 mm horizontal rod](drive.png)

The 15 mm crank drives opposed slotted slides. Relative to vertical, the ideal gap in millimetres is `19 + 30 sin(θ)`. The displayed range of ±36.87° gives 1–37 mm. These are geometry limits, not servo commands. Establish a narrower operating range on the actual unit, starting near mid-travel at low torque and speed. Keep hands away, use a soft test object and stop at any binding. Full servo stall torque could break the printed pegs or locks.

Both faces contact modeled 4, 12, 20 and 35 mm blocks. The opposed V grooves seat Ø6 and Ø8 mm horizontal rods with their axes along Y. The groove centres are 11 mm above the tips, so rods need a raised support or an overhanging end. Small rods lying directly on a flat desk cannot reach the groove centres. Grip on smooth objects depends on friction. Verify pickup, hold and release over a padded surface before lifting real parts.

## CDPR integration

- Cable bores follow the eight nominal lug coordinates (±46, ±95, ±5) mm. Measure actual loaded exit points after tying. The centre of the gripping faces is around Y = −39.55 mm. Rod centres are at Z = −75 mm and fingertips at Z = −86 mm relative to the lug origin.
- **Do not run the old flat-desk lift, homing or skip-tension routine with the tool installed.** The deck can no longer rest flat. Start on an open stand with room for fingers and the workpiece. Check rail visibility and line clearance over the complete planned workspace.
- The printed set and phone alone total about 427 g before the servo, fasteners, lead or object. Weigh the complete assembly, locate its centre of gravity, reassess cable loads, update tool offsets and recalibrate before powered suspension. The project's 225 g assumption is too low. First load-test the eyelets and locks with a dummy mass close to a padded surface. No suspended payload is certified.

## Reproduce the checks

This revision uses Text-to-CAD CLI 0.11.20 with build123d 0.13.0 and the OpenCascade solid kernel. The preview renders the CAD triangles in local Three.js. Run from this folder. The last two scripts take an optional path to the PrusaSlicer console executable.

```powershell
$env:CAD_UPDATE_CHECK=0
cad run design.py
cad run check.py
uv run --no-project --with trimesh --with scipy --with manifold3d python servo_check.py
uv run --no-project --with trimesh --with scipy --with shapely python slice_check.py
uv run --no-project --with trimesh --with scipy python plates.py
```

[check.py](check.py) checks solid intersections, designed press fits, the camera keep-out, 19 crank positions, linear extremes and sample contact. [servo_check.py](servo_check.py) checks a hash-pinned SO-101 reference mesh against the surrounding printed parts and 39 rotor angles. Its name in the upstream repository refers to omission of the rear horn. A local copy of that STL can be supplied as its argument. [slice_check.py](slice_check.py) verifies connected watertight solids, print orientation, horizontal roof dimensions, slope and individual slices. [plates.py](plates.py) checks quantities, spacing, bed bounds and support-off slicing of the three layouts. The checks do not model backlash, wear, flex, actual screw and plug geometry, print shrinkage or real grip force.
