"""Shared parametric dimensions for the 30x30 CDPR Cube 3D-printable mounts.

All dimensions are in millimetres (mm).
Adjust SLOT_W / SLOT_LIP_T / MOTOR_LEN if your extrusion profile or NEMA 17
length differs from the defaults measured from the setup photos.
"""

# ---------------------------------------------------------------------------
# 30x30 Aluminum Extrusion (Standard 3030 B-Type / Bosch-style, Slot 8)
# ---------------------------------------------------------------------------
RAIL_SIZE = 30.0        # Outer profile width & height (30x30 mm)
SLOT_W = 8.0            # T-slot outer opening width (8 mm standard B-type)
SLOT_LIP_T = 2.5        # Thickness of the aluminum T-slot lip
SLOT_INNER_W = 16.5     # Internal T-slot cavity width
SLOT_DEPTH = 9.0        # Total T-slot depth from outer face
GUSSET_CLEARANCE = 32.0 # Keep-out size of inner cast 3030 corner gussets

# ---------------------------------------------------------------------------
# 3D Printing Tolerances (FDM, 0.4 mm nozzle, 0.2 mm layer height)
# ---------------------------------------------------------------------------
FIT_SLIP = 0.25         # Per-side slip clearance for rail skirts / motor cradle
FIT_RUN = 0.30          # Radial running clearance for swivel & pulley axle
FIT_SLOT = 0.25         # Per-side clearance for T-slot tongues / twist keys

# ---------------------------------------------------------------------------
# Corner Swivel Pulley Assembly (Fishing Wire Routing)
# ---------------------------------------------------------------------------
SWIVEL_POS_XY = 42.0    # (X, Y) offset of vertical swivel axis from inner corner
SADDLE_TOP_T = 8.0      # Top plate thickness over the 3030 corner rails
SADDLE_ARM_LEN = 76.0   # Arm reach along each top horizontal rail from inner corner
SADDLE_SKIRT_H = 26.0   # Downward outer wrap height on outside of 3030 corner
SADDLE_SKIRT_T = 6.0    # Wall thickness of outer wrap skirts
SADDLE_BOSS_DROP = 3.0  # Extra downward boss depth under saddle at swivel bore

SWIVEL_BORE_D = 12.6    # Saddle vertical swivel bore diameter
SWIVEL_SHAFT_D = 12.0   # Yoke swivel shaft diameter (0.3 mm radial clearance)
SWIVEL_RECESS_D = 20.6  # Top recessed thrust pocket diameter in saddle
SWIVEL_THEAD_LEN = 19.6 # T-head overall span along axle axis
SWIVEL_THEAD_W = 4.0    # T-head thickness (passes through 4.6 mm bayonet slot)
SWIVEL_SLOT_W = 4.6     # Bayonet insertion slot width in saddle

PULLEY_OD = 30.0        # Outer diameter of pulley wheel
PULLEY_GROOVE_DEPTH = 3.5  # Deep 90-deg (45-deg flank) V-groove for thin fishing wire
PULLEY_PITCH_R = (PULLEY_OD / 2.0) - PULLEY_GROOVE_DEPTH  # 11.5 mm groove root radius
PULLEY_RIM_W = 10.0     # Rim width
PULLEY_HUB_W = 10.8     # Overall hub width (0.4 mm standoff bosses each side)
PULLEY_HUB_D = 12.5     # Hub standoff diameter
PULLEY_BORE_D = 6.5     # Pulley wheel center bore diameter

AXLE_D = 6.0            # Printable twist-lock axle pin diameter
YOKE_CHEEK_GAP = 11.4   # Inner gap between yoke cheeks (0.3 mm/side to hub)
YOKE_CHEEK_T = 4.6      # Thickness of each yoke cheek wall
YOKE_AXLE_Z = -26.5     # Z height of pulley axle below top face of 3030 rail

# ---------------------------------------------------------------------------
# Boltless NEMA 17 Stepper Motor Holder (30x30 Rail, Set-and-Twist)
# Sized for Shenli SL42S247A (NEMA 17, 47 mm body, 2.5 A, 5.0 kg·cm,
# Ø5 mm D-shaft, top-rear 6-pin JST PH 2.0 mm radial connector).
# ---------------------------------------------------------------------------
MOTOR_W = 42.3          # Standard NEMA 17 body width & height
MOTOR_LEN = 48.0        # Measured Shenli SL42S247A body length (incl. rear silver connector lip)
MOTOR_AXIAL_CLEAR = 1.0 # Rear axial clearance behind nominal body (49.0 mm clear corner pocket)
MOTOR_CHAMFER = 4.5     # NEMA 17 endcap corner chamfer size
MOTOR_BOSS_D = 22.0     # NEMA 17 front raised pilot boss diameter
MOTOR_BOSS_H = 2.0      # NEMA 17 front raised pilot boss height
MOTOR_HOLE_PITCH = 31.0 # Standard NEMA 17 M3 hole spacing (optional holes)
MOTOR_SHAFT_D = 5.0     # Standard NEMA 17 output shaft diameter
MOTOR_SHAFT_FLAT = 4.5  # D-cut across-flat dimension
MOTOR_SHAFT_LEN = 22.0  # Total shaft protrusion past front faceplate (20 mm past pilot boss)

CRADLE_BASE_T = 5.5     # Base deck thickness above the 3030 rail top
CRADLE_WALL_T = 5.0     # Side wall thickness of NEMA 17 cage
CRADLE_FRONT_T = 7.0    # Front faceplate thickness (3.6 mm M3 SHCS counterbore + 3.4 mm web)
CRADLE_M3_CBORE_D = 6.5 # Counterbore diameter for M3 DIN 912 socket head (Ø5.5 mm + FDM clearance)
CRADLE_M3_CBORE_DEPTH = 3.6  # Counterbore depth (sinks 3.0 mm tall M3 SHCS 0.6 mm below flush)
CRADLE_SKIRT_H = 14.0   # Downward skirt depth hugging 3030 rail sides
CRADLE_SKIRT_T = 4.2    # Thickness of rail-hugging skirts
CRADLE_HALF_LEN = 48.0  # Half-length along the 3030 rail (total 96 mm)
TWIST_KEY_X = 38.0      # Distance from center to each quarter-turn twist-lock key
