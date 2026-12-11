import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';

/**
 * CDPR 3030 — Real-World 3D Cable-Driven Parallel Robot Simulation
 *
 * Exact CAD dimensions (millimetres, scaled to metres in Three.js):
 *  - Frame: 30x30 Slot-8 B-type anodized grey aluminum extrusion cube
 *    Inner clear opening: 500 x 500 x 420 mm (bottom rails Z=0..30, top rails Z=450..480)
 *    Outer footprint: 560 x 560 x 480 mm, 24x cast 28 mm corner gussets
 *  - Top corner cable guides (4x): real CAD 3D-printed 3030 rail-mounted wire-guide
 *    ring clips (wire_guide_clip_short.stl) locked into the inner T-slots of the top
 *    3030 rails at (±250, ±206, 465 mm), guiding the fishing wires cleanly through
 *    each smooth elliptical eyelet
 *  - Bottom winches (4x): NEMA 17 Shenli SL42S247A steppers in real CAD horizontal-rail
 *    parallel M8 T-nut holders (11/12_parallel_motor_cradle_right/left.stl) bolted onto
 *    the outside face of the bottom horizontal X-rails (zero XY interior footprint,
 *    motor body & Ø20 mm spool parallel to the rail, half the cantilever leverage at
 *    35.4 mm, open casing & JST connector facing outward, 2x M8x16 SHCS + T-nuts)
 *  - End tool: real CAD OnePlus 8 horizontal phone mount cradle + snap-lock orange gate
 *    with modeled OnePlus 8 smartphone (screen up, triple-camera visible through underside cutout)
 *  - Kinematics: exact cable lengths through the 4 rail-mounted wire-guide eyelets & spool rotation
 */

// ---------------------------------------------------------------------------
// Parametric Mechanical Constants (mm — from cad/params.py, phone_mount.py, rig_app)
// ---------------------------------------------------------------------------
const MM = 0.001;

const FRAME = {
  rail: 30.0,
  innerW: 500.0,
  innerD: 500.0,
  topRailTopZ: 480.0,
  topRailBotZ: 450.0,
  botRailTopZ: 30.0,
};

const HALF_W = FRAME.innerW / 2.0;               // 250 mm
const HALF_D = FRAME.innerD / 2.0;               // 250 mm
const RAIL_CTR_X = HALF_W + FRAME.rail / 2.0;    // 265 mm
const RAIL_CTR_Y = HALF_D + FRAME.rail / 2.0;    // 265 mm

const WIRE_GUIDE = {
  railY: 206.0,                                  // clears 28 mm corner gusset (206 + 4 = 210 < 222)
  railZ: FRAME.topRailTopZ - FRAME.rail / 2.0,   // 465.0 mm (center of top horizontal rail T-slot)
  eyeInwardX: 15.0,                              // inner edge of elliptical hole (6..18 mm from rail face)
  eyeHalfThick: 3.92,                            // clip half-thickness along Y-rail (7.84 mm total)
  eyeLowerZOffset: -1.8,                         // wire bears against smooth rounded inner-lower rim
};

const MOTOR = {
  railX: 192.0,                                  // upper X-rail winch center (front tab 247 < 250 post!)
  lowerRailY: 148.0,                             // lower Y-rail winch center (spool at Y=192.4 clears box!)
  bodyW: 42.3,
  bodyLen: 48.0,
  chamfer: 4.5,
  bossD: 22.0,
  bossH: 2.0,
  shaftD: 5.0,
  shaftLen: 22.0,
  // Horizontal-rail parallel M8 T-nut holder (cad/stepper_holder_parallel.py, full top+bottom box)
  flangeT: 8.0,                                  // rear M8 mounting tab thickness
  boltRearX: -43.5,                              // symmetric rear M8 bolt X offset (pitch = 87.0 mm)
  boltFrontX: 43.5,                              // front M8 bolt X offset (right beside spool drum!)
  boltZ: 15.0,                                   // dead center of bottom 3030 horizontal T-slot
  frontFaceInX: 24.0,                            // motor front faceplate inside cradle
  spoolRearX: 31.8,                              // outer faceplate (31.0) + 0.8 mm clearance
  motorCtrY: 35.4,                               // 35.4 mm outward from rail face (half vertical leverage!)
  motorCtrZ: 26.4,                               // 5.0 mm floor + 21.4 mm half-cage
  spoolDrumR: 10.0,                              // Ø20 mm drum root
  spoolFlangeR: 16.0,                            // Ø32 mm flanges
  spoolDrumW: 8.0,
  spoolFlangeT: 2.4,
  spoolFlareH: 6.0 * Math.tan((46 * Math.PI) / 180), // 6.213 mm
};
const SPOOL_DRUM_CTR_X = MOTOR.spoolRearX + MOTOR.spoolFlangeT + MOTOR.spoolFlareH + MOTOR.spoolDrumW / 2.0; // 44.41 mm
const OUTER_FACE_X = HALF_W + FRAME.rail;        // 280.0 mm (outer X face of bottom horizontal Y-rails)
const OUTER_FACE_Y = HALF_D + FRAME.rail;        // 280.0 mm (outer Y face of bottom horizontal X-rails)

const PHONE_MOUNT = {
  cradleH: 16.0,
  floorT: 3.2,
  lugX: 94.98,                                   // outer_half_l (87.48) + 7.5
  lugY: 46.0,                                    // outer_half_w (42.00) + 4.0
  eyeletZ: 10.5,                                 // hole center above cradle bottom
  wireAttachZ: 11.8,                             // upper cable knot contact inside eyelet
  wireAttachLowerZ: 8.8,                         // lower cable knot contact inside eyelet
  gateSlotX: 80.20,                              // gate_slot_x0 (80.02) + GATE_CLEAR_X (0.18)
  gateCenterZ: 10.275,                           // z_root (1.75) + half_height (8.525)
  phoneL: 160.2,
  phoneW: 72.9,
  phoneT: 7.9,
};

// Safe base translation bounds (mm) — exact 6-DOF pose feasibility is enforced dynamically by the wrench & collision solver
const HOME_POS = { x: 0, y: 0, z: 220 };
const HOME_ROT = { roll: 0, pitch: 0, yaw: 0 }; // degrees
const BOUNDS = {
  xMin: -125, xMax: 125,
  yMin: -165, yMax: 165,
  zMin: 56,   zMax: 375,
};

const PHYSICS = {
  payloadMassKg: 0.225,                          // OnePlus 8 (~180 g) + PETG cradle & gate (~45 g)
  gravity: 9.81,                                 // m/s² -> 2.207 N downward weight
  tMinN: 0.35,                                   // minimum positive cable tension (no slack wires!)
  tMaxN: 18.0,                                   // safe NEMA 17 working tension on Ø20 mm drum
  minCableGapMm: 6.0,                            // minimum 3D clearance between separate cables
};

// 4 corner definitions matching rig_app/robot_config.json (oikea/vasen, takana/edessä)
const CORNERS = [
  { id: 'M1', sx:  1, sy: -1 },  // +X, -Y (right-back)
  { id: 'M2', sx:  1, sy:  1 },  // +X, +Y (right-front)
  { id: 'M3', sx: -1, sy: -1 },  // -X, -Y (left-back)
  { id: 'M4', sx: -1, sy:  1 },  // -X, +Y (left-front)
];

// ---------------------------------------------------------------------------
// Procedural Satin Anodized Aluminum Texture
// ---------------------------------------------------------------------------
function createAnodizedTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Subtle fine bead-blasted anodized grain + directional extrusion micro-streaks
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < size; y++) {
    const streak = (rand() - 0.5) * 14;
    for (let x = 0; x < size; x++) {
      const grain = (rand() - 0.5) * 18;
      const v = Math.max(0, Math.min(255, Math.round(128 + streak * 0.55 + grain * 0.7)));
      const idx = (y * size + x) * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  return tex;
}

// ---------------------------------------------------------------------------
// Exact 30x30 Slot-8 B-Type Aluminum Extrusion Geometry (mm, along +Z)
// ---------------------------------------------------------------------------
function createExtrusion3030Shape() {
  const s = 15.0;       // half-width (30 mm)
  const r = 1.5;        // outer corner fillet
  const sw = 4.0;       // half slot opening (8.0 mm)
  const lip = 2.4;      // outer lip thickness
  const cw = 8.1;       // half inner undercut cavity (16.2 mm)
  const cf = 4.6;       // full cavity depth
  const cb = 9.0;       // V-taper bottom depth
  const bw = 3.7;       // half V-taper bottom width (7.4 mm)

  const shape = new THREE.Shape();

  // Helper to rotate a point by angle (0, 90, 180, 270 deg)
  const rotPt = (x, y, a) => {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    return [x * c - y * sn, x * sn + y * c];
  };

  // Trace CCW starting just after bottom-right corner on +X edge -> top-right -> +Y slot -> ...
  // One canonical side along +Y going CCW from (s, s - r) around top-right fillet across +Y slot to (-s + r, s)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const [p0x, p0y] = rotPt(s, s - r, a);
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    // Rounded outer corner (quadratic curve approximates 1.5 mm fillet cleanly)
    const [cx, cy] = rotPt(s, s, a);
    const [p1x, p1y] = rotPt(s - r, s, a);
    shape.quadraticCurveTo(cx, cy, p1x, p1y);

    // Recessed T-slot with 45-deg V-taper cavity
    const slotPts = [
      [sw, s],
      [sw, s - lip],
      [cw, s - lip],
      [cw, s - cf],
      [bw, s - cb],
      [-bw, s - cb],
      [-cw, s - cf],
      [-cw, s - lip],
      [-sw, s - lip],
      [-sw, s],
      [-(s - r), s],
    ];
    for (const [lx, ly] of slotPts) {
      const [wx, wy] = rotPt(lx, ly, a);
      shape.lineTo(wx, wy);
    }
  }
  shape.closePath();

  // Center M8 tap bore (Ø6.8 mm)
  const bore = new THREE.Path();
  bore.absarc(0, 0, 3.4, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  return shape;
}

function buildExtrusionBar(lengthMm, material) {
  const shape = createExtrusion3030Shape();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: lengthMm,
    bevelEnabled: false,
    curveSegments: 4,
    steps: 1,
  });
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// Cast Aluminum 28x28x28 mm 3030 Inner Corner Gusset
// ---------------------------------------------------------------------------
function createGussetGeometry() {
  const s = 28.0;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(s, 0);
  shape.lineTo(s, 3.2);
  shape.lineTo(3.2, s);
  shape.lineTo(0, s);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 26.0,
    bevelEnabled: true,
    bevelThickness: 0.6,
    bevelSize: 0.5,
    bevelSegments: 2,
  });
  geom.translate(0, 0, -13.0);
  geom.computeVertexNormals();
  return geom;
}

// ---------------------------------------------------------------------------
// Rounded Rectangle Extrusion Helper (XY plane, Z from 0..height)
// ---------------------------------------------------------------------------
function createRoundedRectShape(w, h, r) {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  s.closePath();
  return s;
}

function createChamferedRectShape(w, h, ch) {
  const hw = w / 2;
  const hh = h / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw + ch, -hh);
  s.lineTo(hw - ch, -hh);
  s.lineTo(hw, -hh + ch);
  s.lineTo(hw, hh - ch);
  s.lineTo(hw - ch, hh);
  s.lineTo(-hw + ch, hh);
  s.lineTo(-hw, hh - ch);
  s.lineTo(-hw, -hh + ch);
  s.closePath();
  return s;
}

// ---------------------------------------------------------------------------
// Detailed NEMA 17 Stepper Motor (Shenli SL42S247A, front face Y=0, body -Y)
// ---------------------------------------------------------------------------
function buildNema17Motor(mats) {
  const g = new THREE.Group();
  const bodyShape = createChamferedRectShape(MOTOR.bodyW, MOTOR.bodyW, MOTOR.chamfer);
  const endcapT = 8.0;
  const statorLen = MOTOR.bodyLen - 2 * endcapT;

  const makeSlice = (len, mat, yStart) => {
    const geom = new THREE.ExtrudeGeometry(bodyShape, { depth: len, bevelEnabled: false });
    // Extrude is along +Z; rotate -90 around X so +Z -> +Y, wait: we want body along -Y from yStart
    geom.rotateX(Math.PI / 2); // +Z -> +Y? Check: Rx(+90) maps (x,y,z)->(x,-z,y), so +Z -> -Y!
    const m = new THREE.Mesh(geom, mat);
    m.position.y = yStart;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  g.add(makeSlice(endcapT, mats.motorEndcap, 0));
  g.add(makeSlice(statorLen, mats.motorStator, -endcapT));
  g.add(makeSlice(endcapT, mats.motorEndcap, -(endcapT + statorLen)));

  // Raised Ø22 mm front pilot boss (+Y)
  const bossGeom = new THREE.CylinderGeometry(MOTOR.bossD / 2, MOTOR.bossD / 2, MOTOR.bossH, 28);
  const boss = new THREE.Mesh(bossGeom, mats.motorEndcap);
  boss.position.y = MOTOR.bossH / 2;
  g.add(boss);

  // Ø5 mm stainless output shaft (+Y)
  const shaftGeom = new THREE.CylinderGeometry(MOTOR.shaftD / 2, MOTOR.shaftD / 2, MOTOR.shaftLen, 18);
  const shaft = new THREE.Mesh(shaftGeom, mats.stainless);
  shaft.position.y = MOTOR.shaftLen / 2;
  g.add(shaft);

  // 4 front M3 corner bolt heads visible on stator/endcap
  const boltGeom = new THREE.CylinderGeometry(2.1, 2.1, 1.5, 12);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const b = new THREE.Mesh(boltGeom, mats.darkSteel);
      b.position.set(sx * 15.5, -MOTOR.bodyLen - 0.5, sz * 15.5);
      g.add(b);
    }
  }

  // Top-rear white 6-pin JST PH 2.0 mm shrouded header (+Z)
  const conn = new THREE.Mesh(new THREE.BoxGeometry(14.5, 7.8, 6.0), mats.jstWhite);
  conn.position.set(0, -MOTOR.bodyLen + 5.5, MOTOR.bodyW / 2 + 3.0);
  conn.castShadow = true;
  g.add(conn);

  return g;
}

// ---------------------------------------------------------------------------
// M8 x 16 mm DIN 912 Socket Head Bolt + Washer + 3030 M8 T-Nut (cad/stepper_holder_side.py)
// Local origin at rail outer face (Y = 0), bolt axis along +Y
// ---------------------------------------------------------------------------
function buildM8Fastener(mats) {
  const g = new THREE.Group();

  // M8 DIN 125 flat stainless washer (Ø16 x 1.6 mm at Y = 8.0..9.6)
  const washer = new THREE.Mesh(new THREE.CylinderGeometry(8.0, 8.0, 1.6, 20), mats.stainless);
  washer.position.y = MOTOR.flangeT + 0.8;
  g.add(washer);

  // M8 DIN 912 black socket head (Ø13 x 8 mm at Y = 9.6..17.6) with dark hex recess
  const head = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 8.0, 20), mats.darkSteel);
  head.position.y = MOTOR.flangeT + 1.6 + 4.0;
  head.castShadow = true;
  g.add(head);

  const hexSocket = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 0.6, 6), mats.rubberFoot);
  hexSocket.position.y = MOTOR.flangeT + 9.45;
  g.add(hexSocket);

  // M8 bolt shank spanning tab into T-nut (Y = -5.5..9.6)
  const shank = new THREE.Mesh(new THREE.CylinderGeometry(3.95, 3.95, 15.1, 14), mats.darkSteel);
  shank.position.y = 2.05;
  g.add(shank);

  // 3030 Slot-8 M8 T-nut seated inside the vertical aluminum T-slot cavity (Y = -6.0..-2.5)
  const tnut = new THREE.Mesh(new THREE.BoxGeometry(15.6, 3.5, 16.0), mats.stainless);
  tnut.position.y = -4.25;
  g.add(tnut);

  return g;
}

// ---------------------------------------------------------------------------
// Symmetric 46-deg Flared Motor Spool v2 (exact cad/motor_spool_v2.py profile)
// Axis along local +Y, rear face at Y = 0
// ---------------------------------------------------------------------------
function buildMotorSpoolV2(mats) {
  const g = new THREE.Group();
  const rDrum = MOTOR.spoolDrumR;
  const rFlange = MOTOR.spoolFlangeR;
  const fT = MOTOR.spoolFlangeT;
  const flareH = MOTOR.spoolFlareH;
  const drumW = MOTOR.spoolDrumW;

  const y1 = fT;
  const y2 = y1 + flareH;
  const y3 = y2 + drumW;
  const y4 = y3 + flareH;
  const y5 = y4 + fT;

  const pts = [
    new THREE.Vector2(2.6, 0),
    new THREE.Vector2(rFlange - 0.5, 0),
    new THREE.Vector2(rFlange, 0.5),
    new THREE.Vector2(rFlange, y1),
    new THREE.Vector2(rDrum, y2),
    new THREE.Vector2(rDrum, y3),
    new THREE.Vector2(rFlange, y4),
    new THREE.Vector2(rFlange, y5 - 0.7),
    new THREE.Vector2(rFlange - 0.7, y5),
    new THREE.Vector2(2.6, y5),
  ];
  const latheGeom = new THREE.LatheGeometry(pts, 44);
  latheGeom.computeVertexNormals();
  const spoolMesh = new THREE.Mesh(latheGeom, mats.petgOrange);
  spoolMesh.castShadow = true;
  spoolMesh.receiveShadow = true;
  g.add(spoolMesh);

  // Coiled fishing line wound neatly on the Ø20 mm drum root
  const coilGeom = new THREE.CylinderGeometry(rDrum + 0.55, rDrum + 0.55, drumW - 0.6, 36);
  const coil = new THREE.Mesh(coilGeom, mats.cableCoil);
  coil.position.y = (y2 + y3) / 2;
  g.add(coil);

  // Visual knot-bay pocket & bollard indicator on front face so spool rotation is clearly readable
  const pocket = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1.0, 16), mats.petgDark);
  pocket.position.set(8.8, y5 - 0.25, 0);
  g.add(pocket);

  const bollard = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.3, 1.2, 14), mats.petgOrange);
  bollard.position.set(8.8, y5 - 0.1, 0);
  g.add(bollard);

  // Shaft center cap
  const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.55, 0.8, 16), mats.stainless);
  hubCap.position.set(0, y5 - 0.3, 0);
  g.add(hubCap);

  return g;
}

// ---------------------------------------------------------------------------
// Modeled OnePlus 8 Smartphone (exact cad/phone_mount.py build_reference_oneplus8)
// Seated inside cradle at Z = 3.25..11.15 mm, top edge at -X, USB-C at +X, screen +Z
// ---------------------------------------------------------------------------
function buildOnePlus8(mats) {
  const g = new THREE.Group();
  const L = PHONE_MOUNT.phoneL;      // 160.2 mm
  const W = PHONE_MOUNT.phoneW;      // 72.9 mm
  const T = PHONE_MOUNT.phoneT;      // 7.9 mm
  const z0 = PHONE_MOUNT.floorT + 0.08;

  // 1. Satin Glacial-Slate / Deep Emerald-Grey glass-and-aluminum phone body
  const bodyShape = createRoundedRectShape(L, W, 8.5);
  const bodyGeom = new THREE.ExtrudeGeometry(bodyShape, {
    depth: T - 0.9,
    bevelEnabled: true,
    bevelThickness: 0.45,
    bevelSize: 0.45,
    bevelSegments: 3,
  });
  bodyGeom.computeVertexNormals();
  const body = new THREE.Mesh(bodyGeom, mats.phoneBody);
  body.position.z = z0 + 0.45;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // 2. Brushed aluminum mid-frame perimeter trim band
  const trimGeom = new THREE.ExtrudeGeometry(createRoundedRectShape(L + 0.15, W + 0.15, 8.5), {
    depth: 3.4,
    bevelEnabled: false,
  });
  const trim = new THREE.Mesh(trimGeom, mats.phoneRail);
  trim.position.z = z0 + (T - 3.4) / 2;
  g.add(trim);

  // 3. Front glossy OLED display glass (+Z face, facing upward)
  const scrShape = createRoundedRectShape(L - 4.8, W - 3.8, 6.8);
  const scrGeom = new THREE.ExtrudeGeometry(scrShape, { depth: 0.25, bevelEnabled: false });
  const screen = new THREE.Mesh(scrGeom, mats.phoneScreen);
  screen.position.z = z0 + T - 0.06;
  screen.receiveShadow = true;
  g.add(screen);

  // Subtle top earpiece speaker slit (-X end of screen)
  const speaker = new THREE.Mesh(new THREE.BoxGeometry(0.9, 13.5, 0.12), mats.darkSteel);
  speaker.position.set(-L / 2 + 2.2, 0, z0 + T + 0.16);
  g.add(speaker);

  // Front punch-hole selfie camera (top-left of screen, -X / -Y)
  const selfieRing = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.14, 18), mats.lensBezel);
  selfieRing.rotation.x = Math.PI / 2;
  selfieRing.position.set(-L / 2 + 7.2, -W / 2 + 8.6, z0 + T + 0.17);
  g.add(selfieRing);

  const selfieGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.18, 16), mats.lensGlass);
  selfieGlass.rotation.x = Math.PI / 2;
  selfieGlass.position.set(-L / 2 + 7.2, -W / 2 + 8.6, z0 + T + 0.18);
  g.add(selfieGlass);

  // 4. Underside Rear Vertical Pill Triple-Camera Island (-Z, clearly visible through flared window!)
  const camLen = 36.0;
  const camW = 11.5;
  const camH = 1.35;
  const camCx = -L / 2 + 32.0; // -48.1 mm
  const camShape = createRoundedRectShape(camLen, camW, 5.5);
  const camGeom = new THREE.ExtrudeGeometry(camShape, {
    depth: camH,
    bevelEnabled: true,
    bevelThickness: 0.2,
    bevelSize: 0.2,
    bevelSegments: 2,
  });
  const camIsland = new THREE.Mesh(camGeom, mats.camIsland);
  camIsland.position.set(camCx, 0, z0 - camH - 0.05);
  camIsland.castShadow = true;
  g.add(camIsland);

  // Subtle metallic chrome rim around the camera pill
  const rimGeom = new THREE.ExtrudeGeometry(createRoundedRectShape(camLen + 0.6, camW + 0.6, 5.7), {
    depth: 0.45,
    bevelEnabled: false,
  });
  const camRim = new THREE.Mesh(rimGeom, mats.phoneRail);
  camRim.position.set(camCx, 0, z0 - 0.5);
  g.add(camRim);

  // 3 Individual Optical Lenses (Ultrawide top, 48MP Main middle, Macro bottom)
  const lensOffsetsX = [-10.8, 0.0, 10.8];
  const lensRadii = [3.7, 4.1, 3.2];
  for (let i = 0; i < 3; i++) {
    const lx = camCx + lensOffsetsX[i];
    const r = lensRadii[i];

    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.35, 24), mats.lensBezel);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(lx, 0, z0 - camH - 0.22);
    g.add(bezel);

    const glass = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 0.42, 24), mats.lensGlass);
    glass.rotation.x = Math.PI / 2;
    glass.position.set(lx, 0, z0 - camH - 0.24);
    g.add(glass);

    const pupil = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.32, r * 0.32, 0.46, 18), mats.lensPupil);
    pupil.rotation.x = Math.PI / 2;
    pupil.position.set(lx, 0, z0 - camH - 0.25);
    g.add(pupil);
  }

  // Dual-tone LED flash beside camera pill (+Y side of pill)
  const flash = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.25, 16), mats.ledFlash);
  flash.rotation.x = Math.PI / 2;
  flash.position.set(camCx + 10.5, 9.8, z0 - 0.08);
  g.add(flash);

  // 5. Physical Side Buttons (aligned with the cradle's 46-deg scalloped cutouts)
  const btnZ = z0 + T / 2;
  // Right (+Y): Alert Slider + Power Button
  const alertSlider = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.9, 2.1), mats.phoneRail);
  alertSlider.position.set(-L / 2 + 42.0, W / 2 + 0.35, btnZ);
  g.add(alertSlider);

  const powerBtn = new THREE.Mesh(new THREE.BoxGeometry(13.0, 0.9, 2.1), mats.phoneRail);
  powerBtn.position.set(-L / 2 + 65.0, W / 2 + 0.35, btnZ);
  g.add(powerBtn);

  // Left (-Y): Volume Rocker
  const volBtn = new THREE.Mesh(new THREE.BoxGeometry(24.0, 0.9, 2.1), mats.phoneRail);
  volBtn.position.set(-L / 2 + 55.0, -W / 2 - 0.35, btnZ);
  g.add(volBtn);

  // Bottom (+X): Recessed USB-C port aligned with the End-Gate's 21 mm U-cutout
  const usbc = new THREE.Mesh(new THREE.BoxGeometry(0.8, 9.2, 3.0), mats.darkSteel);
  usbc.position.set(L / 2 + 0.05, 0, btnZ);
  g.add(usbc);

  return g;
}

// ---------------------------------------------------------------------------
// Pre-allocated Tubular 3D Cable Mesh (zero GC per frame, crisp lighting & shadows)
// ---------------------------------------------------------------------------
class DynamicCableMesh {
  constructor(pointCount, radius, material, radialSegments = 8) {
    this.pointCount = pointCount;
    this.radius = radius;
    this.radialSegments = radialSegments;

    const ringVerts = radialSegments + 1;
    const vertCount = pointCount * ringVerts;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const indices = [];

    for (let i = 0; i < pointCount - 1; i++) {
      for (let j = 0; j < radialSegments; j++) {
        const a = i * ringVerts + j;
        const b = (i + 1) * ringVerts + j;
        const c = (i + 1) * ringVerts + (j + 1);
        const d = i * ringVerts + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    this.geometry.setIndex(indices);

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;

    this._tan = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._b = new THREE.Vector3();
  }

  update(points) {
    const posAttr = this.geometry.attributes.position;
    const normAttr = this.geometry.attributes.normal;
    const posArr = posAttr.array;
    const normArr = normAttr.array;
    const segs = this.radialSegments;
    const ringVerts = segs + 1;
    const r = this.radius;

    for (let i = 0; i < this.pointCount; i++) {
      const p = points[i];
      if (i === 0) {
        this._tan.subVectors(points[1], points[0]);
      } else if (i === this.pointCount - 1) {
        this._tan.subVectors(points[i], points[i - 1]);
      } else {
        this._tan.subVectors(points[i + 1], points[i - 1]);
      }
      if (this._tan.lengthSq() < 1e-10) this._tan.set(0, 0, 1);
      else this._tan.normalize();

      // Stable parallel frame orthogonal to tangent
      if (Math.abs(this._tan.z) < 0.9) this._up.set(0, 0, 1);
      else this._up.set(1, 0, 0);

      this._n.crossVectors(this._up, this._tan).normalize();
      this._b.crossVectors(this._tan, this._n).normalize();

      for (let j = 0; j <= segs; j++) {
        const ang = (j / segs) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const nx = this._n.x * ca + this._b.x * sa;
        const ny = this._n.y * ca + this._b.y * sa;
        const nz = this._n.z * ca + this._b.z * sa;

        const idx = (i * ringVerts + j) * 3;
        posArr[idx] = p.x + nx * r;
        posArr[idx + 1] = p.y + ny * r;
        posArr[idx + 2] = p.z + nz * r;
        normArr[idx] = nx;
        normArr[idx + 1] = ny;
        normArr[idx + 2] = nz;
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Real-World 6-DOF CDPR Physics & Geometry Feasibility Engine
//   1) Rigid frame & floor clearance for all 8 rotated phone-mount corners
//   2) Local-space AABB segment test (no cable may slice through phone/cradle)
//   3) Exact 3D segment-to-segment cable-to-cable anti-tangle clearance
//   4) Exact 6x8 positive-tension static wrench equilibrium (W * t = [0,0,mg,0,0,0])
//      via Householder QR (8x6) -> 2D nullspace -> 16-half-plane convex polygon clipping
// ---------------------------------------------------------------------------
const MOUNT_BOX_CORNERS = [];
for (const sx of [-1, 1]) {
  for (const sy of [-1, 1]) {
    for (const sz of [-8.0, 10.8]) {
      MOUNT_BOX_CORNERS.push(new THREE.Vector3(sx * 101.4, sy * 52.4, sz));
    }
  }
}

function segmentIntersectsAABB(p0, p1, bMin, bMax) {
  let tMin = 0.0;
  let tMax = 1.0;
  const dirs = [p1.x - p0.x, p1.y - p0.y, p1.z - p0.z];
  const orig = [p0.x, p0.y, p0.z];
  const mins = [bMin.x, bMin.y, bMin.z];
  const maxs = [bMax.x, bMax.y, bMax.z];

  for (let i = 0; i < 3; i++) {
    if (Math.abs(dirs[i]) < 1e-8) {
      if (orig[i] < mins[i] || orig[i] > maxs[i]) return false;
    } else {
      let t1 = (mins[i] - orig[i]) / dirs[i];
      let t2 = (maxs[i] - orig[i]) / dirs[i];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }
  }
  return tMax >= 0.0 && tMin <= 1.0;
}

function segmentDistanceSq3D(p1, q1, p2, q2) {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x,  ry = p1.y - p2.y,  rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0, t = 0;
  if (a <= 1e-10 && e <= 1e-10) {
    return rx * rx + ry * ry + rz * rz;
  }
  if (a <= 1e-10) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-10) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > 1e-10 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }
  const dx = rx + d1x * s - d2x * t;
  const dy = ry + d1y * s - d2y * t;
  const dz = rz + d1z * s - d2z * t;
  return dx * dx + dy * dy + dz * dz;
}

function clipConvexPoly2D(poly, a, b, c) {
  // Keep points satisfying a*x + b*y + c >= 0
  if (poly.length === 0) return poly;
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % n];
    const v1 = a * p1[0] + b * p1[1] + c;
    const v2 = a * p2[0] + b * p2[1] + c;
    if (v1 >= -1e-9) out.push(p1);
    if ((v1 > 1e-9 && v2 < -1e-9) || (v1 < -1e-9 && v2 > 1e-9)) {
      const t = v1 / (v1 - v2);
      out.push([p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])]);
    }
  }
  return out;
}

/**
 * Exact 6x8 positive-tension static wrench equilibrium solver:
 * Solves W * t = [0, 0, mg, 0, 0, 0]^T subject to tMin <= t_i <= tMax (i=0..7)
 * using Householder QR on W^T (8x6) to obtain minimum-norm t0 + 2D nullspace (n1, n2),
 * then exact 2D half-plane intersection of the 16 tension bounds.
 */
function solveWrench8Cable(W, mg, tMin, tMax) {
  // Build A = W^T (8 rows x 6 cols) and Q = I_8
  const A = Array.from({ length: 8 }, (_, r) =>
    Array.from({ length: 6 }, (_, c) => W[c][r])
  );
  const Q = Array.from({ length: 8 }, (_, r) =>
    Array.from({ length: 8 }, (_, c) => (r === c ? 1.0 : 0.0))
  );

  // Householder QR: A = Q * R
  for (let k = 0; k < 6; k++) {
    let normSq = 0;
    for (let i = k; i < 8; i++) normSq += A[i][k] * A[i][k];
    const norm = Math.sqrt(normSq);
    if (norm < 1e-8) return null;

    const sign = A[k][k] >= 0 ? 1 : -1;
    const v = new Float64Array(8);
    v[k] = A[k][k] + sign * norm;
    for (let i = k + 1; i < 8; i++) v[i] = A[i][k];

    let vNormSq = 0;
    for (let i = k; i < 8; i++) vNormSq += v[i] * v[i];
    if (vNormSq < 1e-14) continue;
    const beta = 2.0 / vNormSq;

    // Apply H = I - beta * v * v^T from the left to A[:, k..5]
    for (let j = k; j < 6; j++) {
      let dot = 0;
      for (let i = k; i < 8; i++) dot += v[i] * A[i][j];
      const s = beta * dot;
      for (let i = k; i < 8; i++) A[i][j] -= s * v[i];
    }

    // Accumulate Q = Q * H (apply H from the right to Q[:, k..7])
    for (let i = 0; i < 8; i++) {
      let dot = 0;
      for (let j = k; j < 8; j++) dot += Q[i][j] * v[j];
      const s = beta * dot;
      for (let j = k; j < 8; j++) Q[i][j] -= s * v[j];
    }
  }

  // Check full rank of R (6x6 upper triangular in A[0..5][0..5])
  for (let k = 0; k < 6; k++) {
    if (Math.abs(A[k][k]) < 1e-5) return null;
  }

  // Solve R^T * y = b (forward substitution; R^T[i][j] = A[j][i])
  const b = [0, 0, mg, 0, 0, 0];
  const y = new Float64Array(6);
  for (let i = 0; i < 6; i++) {
    let sum = b[i];
    for (let j = 0; j < i; j++) sum -= A[j][i] * y[j];
    y[i] = sum / A[i][i];
  }

  // Minimum-norm particular solution t0 = Q[:, 0..5] * y, nullspace basis n1 = Q[:, 6], n2 = Q[:, 7]
  const t0 = new Float64Array(8);
  const n1 = new Float64Array(8);
  const n2 = new Float64Array(8);
  for (let i = 0; i < 8; i++) {
    let s = 0;
    for (let j = 0; j < 6; j++) s += Q[i][j] * y[j];
    t0[i] = s;
    n1[i] = Q[i][6];
    n2[i] = Q[i][7];
  }

  // Clip 2D feasible tension polygon in (alpha, beta)
  let poly = [[-200, -200], [200, -200], [200, 200], [-200, 200]];
  for (let i = 0; i < 8; i++) {
    poly = clipConvexPoly2D(poly, n1[i], n2[i], t0[i] - tMin);
    if (poly.length < 3) return null;
    poly = clipConvexPoly2D(poly, -n1[i], -n2[i], tMax - t0[i]);
    if (poly.length < 3) return null;
  }

  // Centroid of feasible polygon gives a balanced, well-centered positive tension vector
  let cx = 0, cy = 0;
  for (const p of poly) { cx += p[0]; cy += p[1]; }
  cx /= poly.length;
  cy /= poly.length;

  const tensions = new Float64Array(8);
  for (let i = 0; i < 8; i++) {
    const ti = t0[i] + cx * n1[i] + cy * n2[i];
    if (ti < tMin - 1e-4 || ti > tMax + 1e-4) return null;
    tensions[i] = ti;
  }
  return tensions;
}

// ---------------------------------------------------------------------------
// Main Application Bootstrap
// ---------------------------------------------------------------------------
async function init() {
  const viewport = document.getElementById('viewport');
  const coordXEl = document.getElementById('coordX');
  const coordYEl = document.getElementById('coordY');
  const coordZEl = document.getElementById('coordZ');
  const rotREl = document.getElementById('rotR');
  const rotPEl = document.getElementById('rotP');
  const rotYEl = document.getElementById('rotY');
  const orientRow = document.getElementById('orientRow');
  const limitTag = document.getElementById('limitTag');
  const rpyGroup = document.getElementById('rpyGroup');
  const btnLower = document.getElementById('btnLower');
  const btnReset = document.getElementById('btnReset');
  const keycapEls = Array.from(document.querySelectorAll('.keycap[data-key]'));

  // Renderer
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewport.clientWidth, viewport.clientHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  viewport.appendChild(renderer.domElement);

  // Scene & PMREM studio environment
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.72;

  // Camera (Three.js Y-up, metres) — crisp 3/4 architectural angle with full unobstructed phone view
  const camera = new THREE.PerspectiveCamera(35, viewport.clientWidth / viewport.clientHeight, 0.02, 20);
  const DEFAULT_CAM_POS = new THREE.Vector3(0.52, 0.60, 1.22);
  const DEFAULT_TARGET = new THREE.Vector3(0.0, 0.225, 0.0);
  camera.position.copy(DEFAULT_CAM_POS);

  // OrbitControls — full all-angle viewing (360° around + underneath to view rear camera!)
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(DEFAULT_TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.82;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.75;
  controls.minDistance = 0.22;
  controls.maxDistance = 2.4;
  controls.minPolarAngle = 0.04;
  controls.maxPolarAngle = Math.PI - 0.06;
  controls.update();

  // Warm architectural studio lighting
  const hemiLight = new THREE.HemisphereLight(0xfff7ee, 0xe8b58a, 0.85);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff3e2, 1.95);
  keyLight.position.set(1.15, 1.85, 1.10);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.3;
  keyLight.shadow.camera.far = 4.5;
  keyLight.shadow.camera.left = -0.65;
  keyLight.shadow.camera.right = 0.65;
  keyLight.shadow.camera.top = 0.65;
  keyLight.shadow.camera.bottom = -0.65;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.radius = 3.2;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xeef3ff, 0.58);
  rimLight.position.set(-1.2, 0.9, -1.1);
  scene.add(rimLight);

  const underBounce = new THREE.DirectionalLight(0xffdfc2, 0.42);
  underBounce.position.set(0.2, -1.0, 0.4);
  scene.add(underBounce);

  // Studio floor shadow catcher (FrontSide only — vanishes cleanly when orbiting underneath!)
  const floorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 3.2),
    new THREE.ShadowMaterial({ color: 0x6b3814, opacity: 0.16, side: THREE.FrontSide })
  );
  floorShadow.rotation.x = -Math.PI / 2;
  floorShadow.position.y = -0.0005;
  floorShadow.receiveShadow = true;
  scene.add(floorShadow);

  // -------------------------------------------------------------------------
  // Shared PBR Materials
  // -------------------------------------------------------------------------
  const anodizedTex = createAnodizedTexture();

  const mats = {
    // Anodized grey 6063-T5 aluminum extrusions
    aluminum: new THREE.MeshStandardMaterial({
      color: 0xa4aab2,
      metalness: 0.78,
      roughness: 0.34,
      roughnessMap: anodizedTex,
      bumpMap: anodizedTex,
      bumpScale: 0.00025,
    }),
    // Cast bead-blasted grey aluminum corner gussets
    gusset: new THREE.MeshStandardMaterial({
      color: 0x848b94,
      metalness: 0.72,
      roughness: 0.46,
    }),
    // Matte charcoal-graphite 3D-printed structural PETG (mount cradle, saddles, motor holders)
    petgDark: new THREE.MeshStandardMaterial({
      color: 0x3b3f46,
      metalness: 0.06,
      roughness: 0.56,
    }),
    petgSlate: new THREE.MeshStandardMaterial({
      color: 0x4b5059,
      metalness: 0.08,
      roughness: 0.52,
    }),
    // Signature warm signal-orange 3D-printed mechanical PETG (gate, spools, pulley yokes, twist keys)
    petgOrange: new THREE.MeshStandardMaterial({
      color: 0xea7226,
      metalness: 0.05,
      roughness: 0.44,
    }),
    // Matte warm-white 3D-printed PETG for rail-mounted wire-guide hooks (matches CAD renders)
    guideClip: new THREE.MeshStandardMaterial({
      color: 0xeee8df,
      metalness: 0.04,
      roughness: 0.46,
    }),
    // NEMA 17 materials
    motorEndcap: new THREE.MeshStandardMaterial({
      color: 0xb7bdc4,
      metalness: 0.80,
      roughness: 0.30,
    }),
    motorStator: new THREE.MeshStandardMaterial({
      color: 0x202328,
      metalness: 0.35,
      roughness: 0.55,
    }),
    stainless: new THREE.MeshStandardMaterial({
      color: 0xc9cfd6,
      metalness: 0.90,
      roughness: 0.22,
    }),
    darkSteel: new THREE.MeshStandardMaterial({
      color: 0x2a2d33,
      metalness: 0.60,
      roughness: 0.42,
    }),
    jstWhite: new THREE.MeshStandardMaterial({
      color: 0xf0ece6,
      metalness: 0.02,
      roughness: 0.60,
    }),
    rubberFoot: new THREE.MeshStandardMaterial({
      color: 0x25272b,
      metalness: 0.04,
      roughness: 0.88,
    }),
    // Taut dark braided fishing wire
    cable: new THREE.MeshStandardMaterial({
      color: 0x262b33,
      metalness: 0.20,
      roughness: 0.38,
    }),
    cableCoil: new THREE.MeshStandardMaterial({
      color: 0x2f353f,
      metalness: 0.18,
      roughness: 0.48,
    }),
    // OnePlus 8 smartphone materials
    phoneBody: new THREE.MeshPhysicalMaterial({
      color: 0x274d5a,
      metalness: 0.42,
      roughness: 0.24,
      clearcoat: 0.75,
      clearcoatRoughness: 0.16,
    }),
    phoneRail: new THREE.MeshStandardMaterial({
      color: 0x7d8f98,
      metalness: 0.84,
      roughness: 0.24,
    }),
    phoneScreen: new THREE.MeshPhysicalMaterial({
      color: 0x0c0f13,
      metalness: 0.08,
      roughness: 0.07,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.95,
    }),
    camIsland: new THREE.MeshPhysicalMaterial({
      color: 0x111317,
      metalness: 0.15,
      roughness: 0.12,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
    }),
    lensBezel: new THREE.MeshStandardMaterial({
      color: 0x3b4048,
      metalness: 0.85,
      roughness: 0.25,
    }),
    lensGlass: new THREE.MeshPhysicalMaterial({
      color: 0x101d2e,
      metalness: 0.15,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
    }),
    lensPupil: new THREE.MeshStandardMaterial({
      color: 0x05070b,
      metalness: 0.2,
      roughness: 0.15,
    }),
    ledFlash: new THREE.MeshStandardMaterial({
      color: 0xffe4b5,
      emissive: 0x3b2c12,
      roughness: 0.25,
      metalness: 0.1,
    }),
  };

  // -------------------------------------------------------------------------
  // Robot Root in exact CAD Coordinates (mm, Z-up, +X right, +Y away)
  // -------------------------------------------------------------------------
  const robotRoot = new THREE.Group();
  robotRoot.scale.setScalar(MM);
  robotRoot.rotation.x = -Math.PI / 2;
  scene.add(robotRoot);

  // -------------------------------------------------------------------------
  // 1. 30x30 Anodized Grey Aluminum Extrusion Frame + 24 Corner Gussets
  // -------------------------------------------------------------------------
  const frameGroup = new THREE.Group();
  robotRoot.add(frameGroup);

  // 4 Vertical corner posts (Z: 0..480 mm)
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const post = buildExtrusionBar(FRAME.topRailTopZ, mats.aluminum);
      post.position.set(sx * RAIL_CTR_X, sy * RAIL_CTR_Y, 0);
      frameGroup.add(post);

      // Subtle low-profile leveling pad under each post
      const foot = new THREE.Mesh(new THREE.BoxGeometry(28.5, 28.5, 2.0), mats.rubberFoot);
      foot.position.set(sx * RAIL_CTR_X, sy * RAIL_CTR_Y, -1.0);
      frameGroup.add(foot);
    }
  }

  // 4 Horizontal X-rails (2 bottom at Z=15, 2 top at Z=465; spanning X = -250..+250)
  for (const sy of [-1, 1]) {
    for (const zc of [FRAME.rail / 2, FRAME.topRailTopZ - FRAME.rail / 2]) {
      const bar = buildExtrusionBar(FRAME.innerW, mats.aluminum);
      bar.rotation.y = Math.PI / 2;
      bar.position.set(-HALF_W, sy * RAIL_CTR_Y, zc);
      frameGroup.add(bar);
    }
  }

  // 4 Horizontal Y-rails (2 bottom at Z=15, 2 top at Z=465; spanning Y = -250..+250)
  for (const sx of [-1, 1]) {
    for (const zc of [FRAME.rail / 2, FRAME.topRailTopZ - FRAME.rail / 2]) {
      const bar = buildExtrusionBar(FRAME.innerD, mats.aluminum);
      bar.rotation.x = -Math.PI / 2;
      bar.position.set(sx * RAIL_CTR_X, -HALF_D, zc);
      frameGroup.add(bar);
    }
  }

  // 24 Cast Aluminum Inner Corner Gussets (3 per corner at all 8 cube corners)
  const gussetGeom = createGussetGeometry();
  const addCornerGussets = (sx, sy, isTop) => {
    const cornerG = new THREE.Group();
    const rotZ =
      sx === -1 && sy === -1 ? 0 :
      sx ===  1 && sy === -1 ? Math.PI / 2 :
      sx ===  1 && sy ===  1 ? Math.PI : -Math.PI / 2;
    cornerG.position.set(sx * HALF_W, sy * HALF_D, isTop ? FRAME.topRailTopZ : 0);
    cornerG.rotation.z = rotZ;
    if (!isTop) {
      // Mirror vertically across Z so gussets sit inside bottom corner (Z: 0..58)
      cornerG.scale.z = -1;
    }

    // Horizontal inner gusset between X and Y rails (Z = -15)
    const gh = new THREE.Mesh(gussetGeom, mats.gusset);
    gh.position.set(0.2, 0.2, -15.0);
    gh.castShadow = true;
    gh.receiveShadow = true;
    cornerG.add(gh);

    // Vertical gusset under Rail X (X in [0..28], Z in [-58..-30], centered at Y = -15)
    const gvx = new THREE.Mesh(gussetGeom, mats.gusset);
    gvx.rotation.x = -Math.PI / 2;
    gvx.position.set(0.2, -15.0, -30.2);
    gvx.castShadow = true;
    cornerG.add(gvx);

    // Vertical gusset under Rail Y (Y in [0..28], Z in [-58..-30], centered at X = -15)
    const gvy = new THREE.Mesh(gussetGeom, mats.gusset);
    gvy.rotation.order = 'ZYX';
    gvy.rotation.z = Math.PI / 2;
    gvy.rotation.x = -Math.PI / 2;
    gvy.position.set(-15.0, 0.2, -30.2);
    gvy.castShadow = true;
    cornerG.add(gvy);

    frameGroup.add(cornerG);
  };

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      addCornerGussets(sx, sy, true);
      addCornerGussets(sx, sy, false);
    }
  }

  // Subtle floor footprint crosshair under the end tool for effortless 3D depth perception
  const floorMarker = new THREE.Group();
  floorMarker.position.z = 0.6;
  const ringGeom = new THREE.RingGeometry(11.0, 12.6, 40);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xe86f24,
    transparent: true,
    opacity: 0.38,
    side: THREE.FrontSide,
    depthWrite: false,
  });
  floorMarker.add(new THREE.Mesh(ringGeom, ringMat));
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0xe86f24,
    transparent: true,
    opacity: 0.55,
    side: THREE.FrontSide,
    depthWrite: false,
  });
  floorMarker.add(new THREE.Mesh(new THREE.CircleGeometry(2.4, 20), dotMat));
  robotRoot.add(floorMarker);

  // Subtle translucent inner floor boundary square so cage base reads cleanly
  const boundPts = [
    new THREE.Vector3(-HALF_W, -HALF_D, 0.4),
    new THREE.Vector3( HALF_W, -HALF_D, 0.4),
    new THREE.Vector3( HALF_W,  HALF_D, 0.4),
    new THREE.Vector3(-HALF_W,  HALF_D, 0.4),
    new THREE.Vector3(-HALF_W, -HALF_D, 0.4),
  ];
  const boundLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(boundPts),
    new THREE.LineBasicMaterial({ color: 0xb87442, transparent: true, opacity: 0.22 })
  );
  robotRoot.add(boundLine);

  // -------------------------------------------------------------------------
  // 2. Load Real CAD STL Assets in Parallel
  // -------------------------------------------------------------------------
  const loader = new STLLoader();
  const loadSTL = (path) =>
    new Promise((resolve, reject) => {
      loader.load(path, (geom) => {
        geom.computeVertexNormals();
        resolve(geom);
      }, undefined, reject);
    });

  const [
    wireGuideGeom,
    parallelRightGeom,
    parallelLeftGeom,
    phoneCradleGeom,
    phoneGateGeom,
  ] = await Promise.all([
    loadSTL('./assets/wire_guide_clip_short.stl'),
    loadSTL('./assets/11_parallel_motor_cradle_right.stl'),
    loadSTL('./assets/12_parallel_motor_cradle_left.stl'),
    loadSTL('./assets/09_phone_mount_cradle.stl'),
    loadSTL('./assets/10_phone_mount_gate.stl'),
  ]);

  // -------------------------------------------------------------------------
  // 3. Build 4x Upper + 4x Lower Parallel T-Nut Winches, Rail Clips & Cables
  // -------------------------------------------------------------------------
  const winches = [];
  const lowerWinches = [];
  const lowerSystemGroup = new THREE.Group();
  robotRoot.add(lowerSystemGroup);
  const CABLE_PTS_COUNT = 5; // spoolTangent -> guideOuter -> guideMid -> guideInner -> eyelet

  // Shared helper to populate one parallel M8 T-nut NEMA 17 winch inside its positioned group
  function populateParallelWinch(parentGroup, dirSign) {
    const mCradle = new THREE.Mesh(
      dirSign > 0 ? parallelRightGeom : parallelLeftGeom,
      mats.petgDark
    );
    mCradle.castShadow = true;
    mCradle.receiveShadow = true;
    parentGroup.add(mCradle);

    for (const bx of [MOTOR.boltRearX, MOTOR.boltFrontX]) {
      const m8 = buildM8Fastener(mats);
      m8.position.set(dirSign * bx, 0, MOTOR.boltZ);
      parentGroup.add(m8);
    }

    const motor = buildNema17Motor(mats);
    motor.position.set(dirSign * MOTOR.frontFaceInX, MOTOR.motorCtrY, MOTOR.motorCtrZ);
    const motorBasis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, dirSign), // motor +X
      new THREE.Vector3(dirSign, 0, 0), // motor +Y (shaft) -> parallel to rail toward corner
      new THREE.Vector3(0, 1, 0)        // motor +Z (JST connector) -> outward (+Y)!
    );
    motor.quaternion.setFromRotationMatrix(motorBasis);
    parentGroup.add(motor);

    const spoolMount = new THREE.Group();
    spoolMount.position.set(dirSign * MOTOR.spoolRearX, MOTOR.motorCtrY, MOTOR.motorCtrZ);
    spoolMount.rotation.z = dirSign > 0 ? -Math.PI / 2 : Math.PI / 2;
    parentGroup.add(spoolMount);

    const spoolGroup = buildMotorSpoolV2(mats);
    spoolMount.add(spoolGroup);
    return spoolGroup;
  }

  for (const c of CORNERS) {
    // === A. UPPER 4-WIRE SYSTEM (Bottom X-rail outer winches -> Top Y-rail clips -> Upper eyelets) ===
    const clipMesh = new THREE.Mesh(wireGuideGeom, mats.guideClip);
    clipMesh.position.set(c.sx * HALF_W, c.sy * WIRE_GUIDE.railY, WIRE_GUIDE.railZ);
    const clipBasis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(c.sx, 0, 0),
      new THREE.Vector3(0, c.sx, 0)
    );
    clipMesh.quaternion.setFromRotationMatrix(clipBasis);
    clipMesh.castShadow = true;
    clipMesh.receiveShadow = true;
    robotRoot.add(clipMesh);

    const eyeX = c.sx * (HALF_W - WIRE_GUIDE.eyeInwardX);
    const eyeZ = WIRE_GUIDE.railZ + WIRE_GUIDE.eyeLowerZOffset;
    const guideOuter = new THREE.Vector3(
      eyeX,
      c.sy * (WIRE_GUIDE.railY + WIRE_GUIDE.eyeHalfThick),
      eyeZ - 0.6
    );
    const guideMid = new THREE.Vector3(
      eyeX,
      c.sy * WIRE_GUIDE.railY,
      eyeZ + 0.8
    );
    const guideInner = new THREE.Vector3(
      eyeX - c.sx * 1.2,
      c.sy * (WIRE_GUIDE.railY - WIRE_GUIDE.eyeHalfThick),
      eyeZ - 0.6
    );

    const dirSign = c.sx * c.sy;
    const winchGroup = new THREE.Group();
    winchGroup.position.set(c.sx * MOTOR.railX, c.sy * OUTER_FACE_Y, 0);
    winchGroup.rotation.z = c.sy > 0 ? 0 : Math.PI;
    robotRoot.add(winchGroup);

    const spoolGroup = populateParallelWinch(winchGroup, dirSign);

    const spoolTangent = new THREE.Vector3(
      c.sx * (MOTOR.railX + SPOOL_DRUM_CTR_X),
      c.sy * (OUTER_FACE_Y + MOTOR.motorCtrY - MOTOR.spoolDrumR),
      MOTOR.motorCtrZ
    );

    const cable = new DynamicCableMesh(CABLE_PTS_COUNT, 0.58, mats.cable, 8);
    robotRoot.add(cable.mesh);

    winches.push({
      corner: c,
      guideOuter,
      guideMid,
      guideInner,
      spoolGroup,
      spoolTangent,
      cable,
      pts: Array.from({ length: CABLE_PTS_COUNT }, () => new THREE.Vector3()),
      homeLength: null,
    });

    // === B. LOWER 4-WIRE SYSTEM (Bottom Y-rail outer winches -> Bottom Y-rail clips -> Lower eyelets) ===
    // Toggleable via the minimal "8W" pill / B hotkey (no passive J-hook system yet).
    // Lower wire threads cleanly from spool (Y=±192.4) into the standing elliptical ring (Y=±208)
    const lowerClipY = 208.0;
    const lowerClipMesh = new THREE.Mesh(wireGuideGeom, mats.guideClip);
    lowerClipMesh.position.set(c.sx * RAIL_CTR_X, c.sy * lowerClipY, FRAME.botRailTopZ);
    const lowerClipBasis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, -1), // T-head down into top T-slot, elliptical ring standing UP (+Z)
      new THREE.Vector3(0, 1, 0)
    );
    lowerClipMesh.quaternion.setFromRotationMatrix(lowerClipBasis);
    lowerClipMesh.castShadow = true;
    lowerClipMesh.receiveShadow = true;
    lowerSystemGroup.add(lowerClipMesh);

    // Smooth hook-through points hugging the rounded inner lip of the standing elliptical ring
    const lGuideOuter = new THREE.Vector3(
      c.sx * (RAIL_CTR_X + 0.5),
      c.sy * (lowerClipY - WIRE_GUIDE.eyeHalfThick),
      42.0
    );
    const lGuideMid = new THREE.Vector3(
      c.sx * (RAIL_CTR_X - 1.2),
      c.sy * lowerClipY,
      42.6
    );
    const lGuideInner = new THREE.Vector3(
      c.sx * (RAIL_CTR_X - 3.2),
      c.sy * (lowerClipY - WIRE_GUIDE.eyeHalfThick),
      43.2
    );

    const lowerDirSign = -c.sx * c.sy;
    const lowerWinchGroup = new THREE.Group();
    lowerWinchGroup.position.set(c.sx * OUTER_FACE_X, c.sy * MOTOR.lowerRailY, 0);
    lowerWinchGroup.rotation.z = c.sx > 0 ? -Math.PI / 2 : Math.PI / 2;
    lowerSystemGroup.add(lowerWinchGroup);

    const lowerSpoolGroup = populateParallelWinch(lowerWinchGroup, lowerDirSign);

    // Cable leaves top drum tangent (+6.4 mm above bottom Y-rail top, +13.4 mm clear of motor box!)
    const lowerSpoolTangent = new THREE.Vector3(
      c.sx * (OUTER_FACE_X + MOTOR.motorCtrY),
      c.sy * (MOTOR.lowerRailY + SPOOL_DRUM_CTR_X),
      MOTOR.motorCtrZ + MOTOR.spoolDrumR
    );

    const lowerCable = new DynamicCableMesh(CABLE_PTS_COUNT, 0.56, mats.cable, 8);
    lowerSystemGroup.add(lowerCable.mesh);

    lowerWinches.push({
      corner: c,
      guideOuter: lGuideOuter,
      guideMid: lGuideMid,
      guideInner: lGuideInner,
      spoolGroup: lowerSpoolGroup,
      spoolTangent: lowerSpoolTangent,
      cable: lowerCable,
      pts: Array.from({ length: CABLE_PTS_COUNT }, () => new THREE.Vector3()),
      homeLength: null,
    });
  }

  // -------------------------------------------------------------------------
  // 4. End-Effector: Real CAD Phone Mount Cradle + Orange Gate + OnePlus 8
  // -------------------------------------------------------------------------
  const eeGroup = new THREE.Group();
  robotRoot.add(eeGroup);

  // Offset vertically by -cradleH/2 so eeGroup.position is the cradle's geometric center
  const eeModel = new THREE.Group();
  eeModel.position.z = -PHONE_MOUNT.cradleH / 2.0;
  eeGroup.add(eeModel);

  // Real CAD OnePlus 8 cradle
  const cradleMesh = new THREE.Mesh(phoneCradleGeom, mats.petgDark);
  cradleMesh.castShadow = true;
  cradleMesh.receiveShadow = true;
  eeModel.add(cradleMesh);

  // Real CAD snap-locking End-Gate (orange PETG, inverse of printable Ry(-90))
  const gateMesh = new THREE.Mesh(phoneGateGeom, mats.petgOrange);
  gateMesh.rotation.y = Math.PI / 2;
  gateMesh.position.set(PHONE_MOUNT.gateSlotX, 0, PHONE_MOUNT.gateCenterZ);
  gateMesh.castShadow = true;
  gateMesh.receiveShadow = true;
  eeModel.add(gateMesh);

  // Modeled OnePlus 8 smartphone seated inside the cradle
  const oneplus8 = buildOnePlus8(mats);
  eeModel.add(oneplus8);

  // Small dark knot collar rings at each of the 4 diagonal corner eyelets
  const knotGeom = new THREE.TorusGeometry(1.35, 0.45, 8, 16);
  for (const c of CORNERS) {
    const knot = new THREE.Mesh(knotGeom, mats.cable);
    knot.position.set(c.sx * PHONE_MOUNT.lugX, c.sy * PHONE_MOUNT.lugY, PHONE_MOUNT.wireAttachZ);
    knot.rotation.z = Math.atan2(c.sy, c.sx) + Math.PI / 2;
    knot.rotation.x = Math.PI / 2;
    eeModel.add(knot);
  }

  // -------------------------------------------------------------------------
  // 5. Real-World 6-DOF Kinematics, Wrench Feasibility & Collision Solver
  // -------------------------------------------------------------------------
  const state = {
    pos: { ...HOME_POS },
    rot: { ...HOME_ROT }, // degrees: roll (X), pitch (Y), yaw (Z)
    vel: { x: 0, y: 0, z: 0 },
    rotVel: { roll: 0, pitch: 0, yaw: 0 },
    homing: false,
    leveling: false,
    limitReason: '',
    limitFlashUntil: 0,
  };

  eeGroup.rotation.order = 'ZYX';

  // Pre-allocated local attachment vectors relative to eeGroup origin (cradle center = cradleBot + 8 mm)
  const localUpperAnchors = CORNERS.map(
    (c) => new THREE.Vector3(c.sx * PHONE_MOUNT.lugX, c.sy * PHONE_MOUNT.lugY, PHONE_MOUNT.wireAttachZ - PHONE_MOUNT.cradleH / 2.0)
  );
  const localLowerAnchors = CORNERS.map(
    (c) => new THREE.Vector3(c.sx * PHONE_MOUNT.lugX, c.sy * PHONE_MOUNT.lugY, PHONE_MOUNT.wireAttachLowerZ - PHONE_MOUNT.cradleH / 2.0)
  );
  const PHONE_AABB_MIN = new THREE.Vector3(-87.8, -42.5, -8.2);
  const PHONE_AABB_MAX = new THREE.Vector3( 87.8,  42.5, 11.2);
  const DEG2RAD = Math.PI / 180;

  // Scratch vectors/matrices for zero-GC 6-DOF pose validation
  const _euler = new THREE.Euler(0, 0, 0, 'ZYX');
  const _quat = new THREE.Quaternion();
  const _invQuat = new THREE.Quaternion();
  const _posV = new THREE.Vector3();
  const _tmpV = new THREE.Vector3();
  const _tmpV2 = new THREE.Vector3();
  const _tmpDir = new THREE.Vector3();
  const _tmpCross = new THREE.Vector3();
  const _worldUp = Array.from({ length: 4 }, () => new THREE.Vector3());
  const _worldLo = Array.from({ length: 4 }, () => new THREE.Vector3());

  let lowerEnabled = true;

  function evaluatePose6DOF(pos, rotDeg, is8W) {
    // Hard sanity bounds
    if (
      pos.x < BOUNDS.xMin || pos.x > BOUNDS.xMax ||
      pos.y < BOUNDS.yMin || pos.y > BOUNDS.yMax ||
      pos.z < BOUNDS.zMin || pos.z > BOUNDS.zMax
    ) {
      return { ok: false, reason: 'Frame limit' };
    }
    if (!is8W && (Math.abs(rotDeg.roll) > 0.05 || Math.abs(rotDeg.pitch) > 0.05 || Math.abs(rotDeg.yaw) > 0.05)) {
      return { ok: false, reason: '8W required' };
    }

    _euler.set(rotDeg.roll * DEG2RAD, rotDeg.pitch * DEG2RAD, rotDeg.yaw * DEG2RAD, 'ZYX');
    _quat.setFromEuler(_euler);
    _invQuat.copy(_quat).invert();
    _posV.set(pos.x, pos.y, pos.z);

    // 1. Rigid cage interior & floor clearance for all 8 rotated phone-mount corners
    for (let i = 0; i < MOUNT_BOX_CORNERS.length; i++) {
      _tmpV.copy(MOUNT_BOX_CORNERS[i]).applyQuaternion(_quat).add(_posV);
      if (
        Math.abs(_tmpV.x) > 232.0 ||
        Math.abs(_tmpV.y) > 228.0 ||
        _tmpV.z < 34.0 ||
        _tmpV.z > 430.0
      ) {
        return { ok: false, reason: 'Frame limit' };
      }
    }

    // Compute world attachment points & check local-space phone/cradle cable clearance
    for (let i = 0; i < 4; i++) {
      _worldUp[i].copy(localUpperAnchors[i]).applyQuaternion(_quat).add(_posV);

      // Local-frame cable clearance against phone + cradle body (start 2 mm past lug eyelet)
      _tmpV.copy(winches[i].guideInner).sub(_posV).applyQuaternion(_invQuat);
      _tmpDir.copy(_tmpV).sub(localUpperAnchors[i]);
      const upLen = _tmpDir.length();
      if (upLen < 35.0) return { ok: false, reason: 'Frame limit' };
      _tmpV2.copy(localUpperAnchors[i]).addScaledVector(_tmpDir, 2.5 / upLen);
      if (segmentIntersectsAABB(_tmpV2, _tmpV, PHONE_AABB_MIN, PHONE_AABB_MAX)) {
        return { ok: false, reason: 'Phone clearance' };
      }

      if (is8W) {
        _worldLo[i].copy(localLowerAnchors[i]).applyQuaternion(_quat).add(_posV);
        _tmpV.copy(lowerWinches[i].guideInner).sub(_posV).applyQuaternion(_invQuat);
        _tmpDir.copy(_tmpV).sub(localLowerAnchors[i]);
        const loLen = _tmpDir.length();
        if (loLen < 35.0) return { ok: false, reason: 'Frame limit' };
        _tmpV2.copy(localLowerAnchors[i]).addScaledVector(_tmpDir, 2.5 / loLen);
        if (segmentIntersectsAABB(_tmpV2, _tmpV, PHONE_AABB_MIN, PHONE_AABB_MAX)) {
          return { ok: false, reason: 'Phone clearance' };
        }
      }
    }

    // 2. Cable-to-cable anti-tangle clearance (every non-shared-corner pair of active cables)
    const minGapSq = PHYSICS.minCableGapMm * PHYSICS.minCableGapMm;
    const segA = [];
    const segB = [];
    const segCorner = [];
    for (let i = 0; i < 4; i++) {
      segA.push(winches[i].guideInner); segB.push(_worldUp[i]); segCorner.push(i);
    }
    if (is8W) {
      for (let i = 0; i < 4; i++) {
        segA.push(lowerWinches[i].guideInner); segB.push(_worldLo[i]); segCorner.push(i);
      }
    }
    for (let i = 0; i < segA.length; i++) {
      for (let j = i + 1; j < segA.length; j++) {
        if (segCorner[i] === segCorner[j]) continue;
        if (segmentDistanceSq3D(segA[i], segB[i], segA[j], segB[j]) < minGapSq) {
          return { ok: false, reason: 'Cable clearance' };
        }
      }
    }

    // 3. Exact static wrench equilibrium (all cables must stay strictly taut!)
    if (is8W) {
      const W = Array.from({ length: 6 }, () => new Float64Array(8));
      for (let i = 0; i < 4; i++) {
        // Upper cable i
        _tmpV.copy(localUpperAnchors[i]).applyQuaternion(_quat); // r_i in mm
        _tmpDir.copy(winches[i].guideInner).sub(_worldUp[i]).normalize();
        _tmpCross.copy(_tmpV).multiplyScalar(MM).cross(_tmpDir);
        W[0][i] = _tmpDir.x; W[1][i] = _tmpDir.y; W[2][i] = _tmpDir.z;
        W[3][i] = _tmpCross.x; W[4][i] = _tmpCross.y; W[5][i] = _tmpCross.z;

        // Lower cable 4+i
        _tmpV.copy(localLowerAnchors[i]).applyQuaternion(_quat);
        _tmpDir.copy(lowerWinches[i].guideInner).sub(_worldLo[i]).normalize();
        _tmpCross.copy(_tmpV).multiplyScalar(MM).cross(_tmpDir);
        W[0][4 + i] = _tmpDir.x; W[1][4 + i] = _tmpDir.y; W[2][4 + i] = _tmpDir.z;
        W[3][4 + i] = _tmpCross.x; W[4][4 + i] = _tmpCross.y; W[5][4 + i] = _tmpCross.z;
      }

      const mg = PHYSICS.payloadMassKg * PHYSICS.gravity;
      const tensions = solveWrench8Cable(W, mg, PHYSICS.tMinN, PHYSICS.tMaxN);
      if (!tensions) {
        return { ok: false, reason: 'Tension limit' };
      }
      return { ok: true, tensions };
    }

    // 4W suspended mode: verify all 4 upper cables pull upward & inward cleanly
    for (let i = 0; i < 4; i++) {
      if (winches[i].guideInner.z - _worldUp[i].z < 45.0) {
        return { ok: false, reason: 'Tension limit' };
      }
    }
    return { ok: true, tensions: null };
  }

  function updateKinematics() {
    eeGroup.position.set(state.pos.x, state.pos.y, state.pos.z);
    eeGroup.rotation.set(
      state.rot.roll * DEG2RAD,
      state.rot.pitch * DEG2RAD,
      state.rot.yaw * DEG2RAD
    );
    floorMarker.position.x = state.pos.x;
    floorMarker.position.y = state.pos.y;

    _euler.set(state.rot.roll * DEG2RAD, state.rot.pitch * DEG2RAD, state.rot.yaw * DEG2RAD, 'ZYX');
    _quat.setFromEuler(_euler);
    _posV.set(state.pos.x, state.pos.y, state.pos.z);

    for (let i = 0; i < 4; i++) {
      const w = winches[i];
      const c = w.corner;
      _tmpV.copy(localUpperAnchors[i]).applyQuaternion(_quat).add(_posV);

      w.pts[0].copy(w.spoolTangent);
      w.pts[1].copy(w.guideOuter);
      w.pts[2].copy(w.guideMid);
      w.pts[3].copy(w.guideInner);
      w.pts[4].copy(_tmpV);
      w.cable.update(w.pts);

      const totalLen =
        w.pts[0].distanceTo(w.pts[1]) +
        w.pts[1].distanceTo(w.pts[2]) +
        w.pts[2].distanceTo(w.pts[3]) +
        w.pts[3].distanceTo(w.pts[4]);

      if (w.homeLength === null) w.homeLength = totalLen;
      const dL = totalLen - w.homeLength;

      w.spoolGroup.rotation.y = -(c.sx * c.sy) * (dL / MOTOR.spoolDrumR);
    }

    for (let i = 0; i < 4; i++) {
      const lw = lowerWinches[i];
      const c = lw.corner;
      _tmpV.copy(localLowerAnchors[i]).applyQuaternion(_quat).add(_posV);

      lw.pts[0].copy(lw.spoolTangent);
      lw.pts[1].copy(lw.guideOuter);
      lw.pts[2].copy(lw.guideMid);
      lw.pts[3].copy(lw.guideInner);
      lw.pts[4].copy(_tmpV);
      lw.cable.update(lw.pts);

      const totalLen =
        lw.pts[0].distanceTo(lw.pts[1]) +
        lw.pts[1].distanceTo(lw.pts[2]) +
        lw.pts[2].distanceTo(lw.pts[3]) +
        lw.pts[3].distanceTo(lw.pts[4]);

      if (lw.homeLength === null) lw.homeLength = totalLen;
      const dL = totalLen - lw.homeLength;

      lw.spoolGroup.rotation.y = -(c.sx * c.sy) * (dL / MOTOR.spoolDrumR);
    }

    // Update live minimal 6-DOF pose readout
    coordXEl.textContent = Math.round(state.pos.x);
    coordYEl.textContent = Math.round(state.pos.y);
    coordZEl.textContent = Math.round(state.pos.z);
    rotREl.textContent = Math.round(state.rot.roll);
    rotPEl.textContent = Math.round(state.rot.pitch);
    rotYEl.textContent = Math.round(state.rot.yaw);
  }

  // Initial pose
  updateKinematics();

  // -------------------------------------------------------------------------
  // 6. Smooth 6-DOF Keyboard & Interactive Pill Controls (X,Y,Z + R,P,Y)
  // -------------------------------------------------------------------------
  const pressedKeys = new Set();
  const pointerKeys = new Set();

  const KEY_TO_HUD = {
    KeyW: 'KeyW', ArrowUp: 'KeyW',
    KeyS: 'KeyS', ArrowDown: 'KeyS',
    KeyA: 'KeyA', ArrowLeft: 'KeyA',
    KeyD: 'KeyD', ArrowRight: 'KeyD',
    KeyE: 'KeyE', Space: 'KeyE', PageUp: 'KeyE',
    KeyQ: 'KeyQ', ShiftLeft: 'KeyQ', ShiftRight: 'KeyQ', PageDown: 'KeyQ',
    KeyI: 'KeyI',
    KeyK: 'KeyK',
    KeyJ: 'KeyJ',
    KeyL: 'KeyL',
    KeyU: 'KeyU',
    KeyO: 'KeyO',
  };

  function syncKeycapHighlights() {
    const activeHud = new Set();
    for (const k of pressedKeys) {
      if (KEY_TO_HUD[k]) activeHud.add(KEY_TO_HUD[k]);
    }
    for (const k of pointerKeys) activeHud.add(k);
    for (const el of keycapEls) {
      el.classList.toggle('active', activeHud.has(el.dataset.key));
    }
  }

  function resetAll() {
    state.homing = true;
    state.leveling = false;
    state.limitReason = '';
    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_TARGET);
    controls.update();
  }

  function setLowerEnabled(enabled) {
    lowerEnabled = Boolean(enabled);
    lowerSystemGroup.visible = lowerEnabled;
    btnLower.classList.toggle('active', lowerEnabled);
    btnLower.setAttribute('aria-pressed', String(lowerEnabled));
    btnLower.innerHTML = `<span class="toggle-dot" aria-hidden="true"></span>${lowerEnabled ? '8W' : '4W'}`;
    rpyGroup.classList.toggle('disabled', !lowerEnabled);
    orientRow.classList.toggle('disabled', !lowerEnabled);
    // In 4-wire mode, gravity passively levels the suspended phone mount
    if (!lowerEnabled) {
      state.leveling = true;
      state.rotVel.roll = state.rotVel.pitch = state.rotVel.yaw = 0;
    } else {
      state.leveling = false;
    }
  }
  btnLower.addEventListener('click', () => setLowerEnabled(!lowerEnabled));

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyB') {
      setLowerEnabled(!lowerEnabled);
      return;
    }
    if (e.code === 'KeyR') {
      resetAll();
      return;
    }
    if (KEY_TO_HUD[e.code]) {
      e.preventDefault();
      state.homing = false;
      pressedKeys.add(e.code);
      syncKeycapHighlights();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (pressedKeys.delete(e.code)) {
      syncKeycapHighlights();
    }
  });

  window.addEventListener('blur', () => {
    pressedKeys.clear();
    pointerKeys.clear();
    syncKeycapHighlights();
  });

  // Allow pressing/holding the minimal keycaps directly with mouse/touch too
  for (const el of keycapEls) {
    const code = el.dataset.key;
    const onDown = (e) => {
      e.preventDefault();
      state.homing = false;
      pointerKeys.add(code);
      syncKeycapHighlights();
    };
    const onUp = () => {
      pointerKeys.delete(code);
      syncKeycapHighlights();
    };
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  btnReset.addEventListener('click', resetAll);

  // Resize handling
  window.addEventListener('resize', () => {
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // -------------------------------------------------------------------------
  // 7. Render & Real-Time 6-DOF Physics Loop
  // -------------------------------------------------------------------------
  const MAX_SPEED = 145.0;      // mm/s smooth translation
  const MAX_ROT_SPEED = 55.0;   // deg/s smooth Roll / Pitch / Yaw
  const ACCEL_RATE = 14.0;
  let lastTime = performance.now();

  function isActive(codes) {
    for (const code of codes) {
      if (pressedKeys.has(code) || pointerKeys.has(code)) return true;
    }
    return false;
  }

  function applyStepWithSlidingLimits(dx, dy, dz, dRoll, dPitch, dYaw, now) {
    const candPos = { x: state.pos.x + dx, y: state.pos.y + dy, z: state.pos.z + dz };
    const candRot = { roll: state.rot.roll + dRoll, pitch: state.rot.pitch + dPitch, yaw: state.rot.yaw + dYaw };

    // Fast path: full combined 6-DOF step is physically feasible
    const fullCheck = evaluatePose6DOF(candPos, candRot, lowerEnabled);
    if (fullCheck.ok) {
      state.pos = candPos;
      state.rot = candRot;
      return true;
    }

    // Sliding boundary resolution: advance each requested DOF right up to the exact physical limit
    let moved = false;
    let blockedReason = fullCheck.reason;

    const tryAxis = (isRot, key, delta) => {
      if (Math.abs(delta) < 1e-6) return;
      const testPos = { ...state.pos };
      const testRot = { ...state.rot };
      if (isRot) testRot[key] += delta;
      else testPos[key] += delta;

      const res = evaluatePose6DOF(testPos, testRot, lowerEnabled);
      if (res.ok) {
        state.pos = testPos;
        state.rot = testRot;
        moved = true;
        return;
      }

      blockedReason = res.reason;
      // Binary-search 5 steps to glide right up to the exact real physical envelope
      let lo = 0.0;
      let hi = 1.0;
      for (let it = 0; it < 5; it++) {
        const mid = 0.5 * (lo + hi);
        const bp = { ...state.pos };
        const br = { ...state.rot };
        if (isRot) br[key] += delta * mid;
        else bp[key] += delta * mid;
        if (evaluatePose6DOF(bp, br, lowerEnabled).ok) lo = mid;
        else hi = mid;
      }
      if (lo > 0.02) {
        if (isRot) state.rot[key] += delta * lo;
        else state.pos[key] += delta * lo;
        moved = true;
      }
      // Damp blocked velocity component so there's zero bounce
      if (isRot) state.rotVel[key] = 0;
      else state.vel[key] = 0;
    };

    tryAxis(false, 'x', dx);
    tryAxis(false, 'y', dy);
    tryAxis(false, 'z', dz);
    if (lowerEnabled) {
      tryAxis(true, 'roll', dRoll);
      tryAxis(true, 'pitch', dPitch);
      tryAxis(true, 'yaw', dYaw);
    }

    if (blockedReason) {
      state.limitReason = blockedReason;
      state.limitFlashUntil = now + 450;
    }
    return moved;
  }

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (state.homing) {
      const k = 1 - Math.exp(-8.5 * dt);
      state.pos.x += (HOME_POS.x - state.pos.x) * k;
      state.pos.y += (HOME_POS.y - state.pos.y) * k;
      state.pos.z += (HOME_POS.z - state.pos.z) * k;
      state.rot.roll  += (HOME_ROT.roll  - state.rot.roll)  * k;
      state.rot.pitch += (HOME_ROT.pitch - state.rot.pitch) * k;
      state.rot.yaw   += (HOME_ROT.yaw   - state.rot.yaw)   * k;
      state.vel.x = state.vel.y = state.vel.z = 0;
      state.rotVel.roll = state.rotVel.pitch = state.rotVel.yaw = 0;
      if (
        Math.hypot(state.pos.x - HOME_POS.x, state.pos.y - HOME_POS.y, state.pos.z - HOME_POS.z) < 0.15 &&
        Math.hypot(state.rot.roll, state.rot.pitch, state.rot.yaw) < 0.1
      ) {
        state.pos = { ...HOME_POS };
        state.rot = { ...HOME_ROT };
        state.homing = false;
      }
      updateKinematics();
    } else {
      // Passive gravity self-leveling when switching from 8W to 4W mode
      let dirty = false;
      if (state.leveling) {
        const k = 1 - Math.exp(-9.0 * dt);
        state.rot.roll  *= (1 - k);
        state.rot.pitch *= (1 - k);
        state.rot.yaw   *= (1 - k);
        dirty = true;
        if (Math.hypot(state.rot.roll, state.rot.pitch, state.rot.yaw) < 0.08) {
          state.rot = { ...HOME_ROT };
          state.leveling = false;
        }
      }

      let ix = 0, iy = 0, iz = 0;
      if (isActive(['KeyD', 'ArrowRight'])) ix += 1;
      if (isActive(['KeyA', 'ArrowLeft']))  ix -= 1;
      if (isActive(['KeyW', 'ArrowUp']))    iy += 1;
      if (isActive(['KeyS', 'ArrowDown']))  iy -= 1;
      if (isActive(['KeyE', 'Space', 'PageUp']))                     iz += 1;
      if (isActive(['KeyQ', 'ShiftLeft', 'ShiftRight', 'PageDown'])) iz -= 1;

      let ir = 0, ip = 0, ia = 0;
      if (lowerEnabled) {
        if (isActive(['KeyL'])) ir += 1;
        if (isActive(['KeyJ'])) ir -= 1;
        if (isActive(['KeyI'])) ip += 1;
        if (isActive(['KeyK'])) ip -= 1;
        if (isActive(['KeyU'])) ia += 1;
        if (isActive(['KeyO'])) ia -= 1;
      }

      const tMag = Math.hypot(ix, iy, iz);
      const tx = tMag > 0 ? (ix / tMag) * MAX_SPEED : 0;
      const ty = tMag > 0 ? (iy / tMag) * MAX_SPEED : 0;
      const tz = tMag > 0 ? (iz / tMag) * MAX_SPEED : 0;

      const rMag = Math.hypot(ir, ip, ia);
      const tr = rMag > 0 ? (ir / rMag) * MAX_ROT_SPEED : 0;
      const tp = rMag > 0 ? (ip / rMag) * MAX_ROT_SPEED : 0;
      const ta = rMag > 0 ? (ia / rMag) * MAX_ROT_SPEED : 0;

      const blend = 1 - Math.exp(-ACCEL_RATE * dt);
      state.vel.x += (tx - state.vel.x) * blend;
      state.vel.y += (ty - state.vel.y) * blend;
      state.vel.z += (tz - state.vel.z) * blend;
      state.rotVel.roll  += (tr - state.rotVel.roll)  * blend;
      state.rotVel.pitch += (tp - state.rotVel.pitch) * blend;
      state.rotVel.yaw   += (ta - state.rotVel.yaw)   * blend;

      if (Math.abs(state.vel.x) < 0.05 && tx === 0) state.vel.x = 0;
      if (Math.abs(state.vel.y) < 0.05 && ty === 0) state.vel.y = 0;
      if (Math.abs(state.vel.z) < 0.05 && tz === 0) state.vel.z = 0;
      if (Math.abs(state.rotVel.roll)  < 0.04 && tr === 0) state.rotVel.roll = 0;
      if (Math.abs(state.rotVel.pitch) < 0.04 && tp === 0) state.rotVel.pitch = 0;
      if (Math.abs(state.rotVel.yaw)   < 0.04 && ta === 0) state.rotVel.yaw = 0;

      const hasMotion =
        state.vel.x !== 0 || state.vel.y !== 0 || state.vel.z !== 0 ||
        state.rotVel.roll !== 0 || state.rotVel.pitch !== 0 || state.rotVel.yaw !== 0;

      if (hasMotion) {
        if (
          applyStepWithSlidingLimits(
            state.vel.x * dt,
            state.vel.y * dt,
            state.vel.z * dt,
            state.rotVel.roll * dt,
            state.rotVel.pitch * dt,
            state.rotVel.yaw * dt,
            now
          )
        ) {
          dirty = true;
        }
      }

      if (dirty) updateKinematics();
    }

    // Whisper-minimal limit badge only while actively pressing against a real physical boundary
    const showLimit = Boolean(state.limitReason && now < state.limitFlashUntil);
    limitTag.hidden = !showLimit;
    if (showLimit && limitTag.textContent !== state.limitReason) {
      limitTag.textContent = state.limitReason;
    }

    controls.update();
    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);
}

init().catch((err) => {
  console.error('CDPR Simulation failed to initialize:', err);
});
