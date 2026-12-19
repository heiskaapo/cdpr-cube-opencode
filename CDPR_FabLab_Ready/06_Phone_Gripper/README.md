# CDPR · Phone gripper 01

Mechanical fit prototype for a bare OnePlus 8 and the high-torque Feetech STS3215 follower servo. One stationary jaw and one direct-drive finger. The reference image was unavailable, so the jaw profile is provisional. No additional metal pivots, nuts, springs, bearings or inserts.

Open [the viewer](preview.html) in a browser from this checkout. Drag to orbit, scroll to zoom, move the slider or select Explode. The STEP file includes simplified phone, servo, horn and rear boss envelopes. It shows the gripper at 25°. The servo screws, connectors and cables are omitted.

## Check the hardware first

- [OnePlus 8 dimensions](https://www.oneplus.com/global/8/specs) are 160.2 × 72.9 × 8 mm. The screen faces up and the rear camera sits over the longer opening at +Y. Remove any case. Check the lens bump, curved glass, buttons and screen protector before fitting the bars.
- [SO-101 parts list](https://github.com/TheRobotStudio/SO-ARM100) identifies a 12 V STS3215 high-torque option. Confirm the label before selecting power. The model uses the [Feetech STS3215 mechanical drawing, pp. 6–7](https://www.feetechrc.com/Data/feetechrc/upload/file/20200611/6372749961523760249976542.pdf) as a dimensional proxy. Verify your variant against the 46 × 25.5 mm sleeve, 32.8 mm axial clearance, 12.5 mm shaft offset and assumed 20.5 mm case-midplane to horn face.
- Use only the motor kit's driven round horn, central retaining screw and four M3 × 6 horn screws. Check that the horn has four M3 threads on a 14 mm pitch circle, screw heads fit Ø6.1 mm recesses and the screws engage through 4 mm of plastic without bottoming out. The Ø7.1 mm centre opening must clear the retaining head. **If your kit differs, stop and adapt the CAD before printing the full set.** No metal hardware is needed elsewhere.

## FDM build

Millimetres, 100% scale. Start with PETG, 0.4 mm nozzle, 0.2 mm layers, five perimeters, six top and bottom layers and 35% infill. Use dense infill locally at the four cable eyes and horn. Use the supplied print orientations. Print the finger first to check the horn.

| STL | Count | Notes |
|---|---:|---|
| [Finger](print/finger.stl) | 1 | Flat horn face on bed. Recesses up. |
| [Cassette](print/cassette.stl) | 1 | Fixed jaw down. Use support under elevated sleeve and side wings. Clear the keeper slots and sleeve fully. |
| [Tray](print/tray.stl) | 1 | Flat underside down. Needs 104 × 202 mm plus skirt. Inspect bridges in bar slots and both holes per corner. |
| [Phone bar](print/phone_bar.stl) | 2 | Flat, solid. |
| [Tower key](print/tower_key.stl) | 2 | Flat, solid. |
| [Rear key](print/rear_key.stl) | 1 | Flat, solid. |

The keys taper to a light interference at the head. Deburr and fit incrementally. Adjust the widths in build.py if the fit is loose or needs force. Do not rely on loose keys for suspension. Check for creep and migration before each use. The lower eye has only 1.35 mm of material beneath its bore. Treat these as unqualified prototype lugs and load-test with dummy mass over a padded surface before fitting a phone.

## Bench assembly

1. Slide the unpowered servo into the cassette from +Y, shaft pointing toward −Y and offset toward +X. The left end seats behind the fixed finger. Fit the rear key from below through both ears. Check that the case cannot rotate or slide out.
2. Install the horn with its centre screw. Index the printed finger with the servo safely within its travel. Install the four recessed screws. Check the full sweep by hand with power disconnected and without forcing the gearbox. The jaw should clear the housing, wiring and fixed finger.
3. Bring the two towers up through the deck. Slide both short tower keys from −Y toward +Y across the deck. Check both shoulders are seated. Connect the servo lead and route it laterally clear of the jaws. Two slots at −Y allow a strain-relief loop. Leave enough slack for motion and keep the cable clear of the eight lines and camera.
4. Keep the SO-101 bus controller off the cradle. The three-wire servo lead goes to the controller and USB goes from controller to PC. Confirm connector polarity and the correct external servo supply for the actual motor and board. USB alone is not the motor supply. No controller code or powered test is included.
5. On a stand, first test at low torque and speed with no payload and hands clear. Establish limits from the physical assembly. The preview angle is relative to the closed CAD pose, **not an absolute servo command**. Avoid driving against a hard stop. Check that the rear key remains seated and the horn screws stay clear.
6. Fit a dummy phone first, then the bare phone once retention has been tested. Slide the long bars from −X to +X over the end zones of the screen. Check for movement, accidental touches and pressure on glass. Do not suspend if the phone can shift or the bars can back out.

## Robot integration limits

- Nominal bore reference points match the eight lug entries at (±46, ±95, ±5) mm. The actual line exit and knot positions vary with threading. Smooth the bores and measure loaded line exits before recalibration.
- The nominal closed face gap is 0.5 mm. At 46° the moving inner tip sits approximately 46 mm horizontally from the fixed face. Contact faces diverge as the finger opens. This is not a parallel gripper or a rated payload specification.
- The moving finger reaches about 84 mm below the lug origin during travel. **Do not run the old flat desk startup, blind lift or skip-tension routine with this tool attached.** Support the deck over an open stand with clearance throughout the sweep. Re-establish travel limits, downward camera visibility, pose calibration, cable clearance, measured mass and centre of gravity before enabling motion. The existing 0.225 kg assumption excludes this tool.
- Verification covers solid topology and a 0–46° sweep at 1° intervals against simplified rigid envelopes. It excludes strength, screw heads, cable motion, camera field of view, print tolerances and physical fit. No load or grip force is certified.

## Regeneration

From this directory run `uv run --no-project --with cadquery==2.8.0 --with trimesh python build.py`. This checks fits, regenerates the six STLs, exports assembly.step and writes geometry.js. Keep the sibling PCB viewer's local Three.js bundle available for preview.html.
