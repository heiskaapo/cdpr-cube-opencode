import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { createStudio } from './studio.js';
import { canvasMap, printUVs, surfaceTexture, wallpaper } from './finishes.js';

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
 *  - Bottom winches (4x): NEMA 17 Anycubic 42HD4027-01 steppers (40 mm body) in real CAD horizontal-rail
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
  railX: 192.0,                                  // legacy horizontal X reference
  lowerRailY: 148.0,                             // legacy horizontal Y reference
  bodyW: 42.3,
  bodyLen: 40.0,
  chamfer: 4.5,
  bossD: 22.0,
  bossH: 2.0,
  shaftD: 5.0,
  shaftLen: 22.0,
  // Vertical-post M8 slide-in T-nut cradle (mounts to open vertical 3030 corner posts — zero drop-in twist-nuts needed!)
  flangeT: 8.0,                                  // vertical spine plate thickness
  boltOffsetZ: 40.0,                             // 2x vertical M8 bolts (80 mm pitch along open vertical post T-slot)
  upperWinchZ: 95.0,                             // low CG on vertical post (~368 mm straight vertical run to top clip)
  lowerWinchZ: 75.0,                             // lower 8W winch Z on ±X face of vertical corner posts
  frontFaceInX: 26.0,                            // motor faceplate (+26 mm inward -> rear at -14 mm, flush inside post corner!)
  spoolRearX: 30.0,                              // outer faceplate + clearance
  motorCtrY: 30.0,                               // compact 30 mm outward cantilever from vertical post face
  motorCtrZ: 0.0,                                // centered on vertical cradle origin
  spoolDrumR: 10.0,                              // Ø20 mm drum root
  spoolFlangeR: 16.0,                            // Ø32 mm flanges
  spoolDrumW: 8.0,
  spoolFlangeT: 2.4,
  spoolFlareH: 6.0 * Math.tan((46 * Math.PI) / 180), // 6.213 mm
};
const SPOOL_DRUM_CTR_X = MOTOR.spoolRearX + MOTOR.spoolFlangeT + MOTOR.spoolFlareH + MOTOR.spoolDrumW / 2.0; // 42.61 mm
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
// Exact 30x30 Slot-8 B-Type Aluminum Extrusion Geometry (mm, along +Z)
// ---------------------------------------------------------------------------
function createExtrusion3030Shape() {
  const s = 15.0;       // half-width (30 mm)
  const r = 1.8;        // outer corner fillet
  const sw = 4.0;       // half slot opening (8.0 mm)
  const lip = 2.5;      // outer lip thickness
  const cw = 8.25;      // half inner undercut cavity (16.5 mm)
  const cf = 6.3;       // full cavity depth
  const cb = 9.0;       // inner relief depth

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

    // Slot-8 undercut and relief per cad/reference_frame.py, with a tiny
    // break on the exposed lips to pick up a fine line of reflected light.
    const slotPts = [
      [sw + .4, s],
      [sw, s - .4],
      [sw, s - lip],
      [cw, s - lip],
      [cw, s - cf],
      [sw, s - cf],
      [sw, s - cb],
      [-sw, s - cb],
      [-sw, s - cf],
      [-cw, s - cf],
      [-cw, s - lip],
      [-sw, s - lip],
      [-sw, s - .4],
      [-sw - .4, s],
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
    steps: 5,
  });
  // Axial grain and baked cavity falloff. The insides of the undercuts
  // receive only a small fraction of the studio light reflected by the lips.
  const { position, normal, uv } = geom.attributes;
  const colors = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  const ends = [0, .65, 14, lengthMm - 14, lengthMm - .65, lengthMm];
  for (let i = 0; i < position.count; i++) {
    const step = Math.round(5 * position.getZ(i) / lengthMm);
    const z = ends[step];
    position.setZ(i, z);
    const x = position.getX(i), y = position.getY(i);
    const cap = Math.abs(normal.getZ(i)) > .9;
    const depth = Math.max(0, 14.6 - Math.max(Math.abs(x), Math.abs(y)));
    const recess = .092 + .908 * Math.exp(-depth * .49);
    const seam = [0.43, .85, 1, 1, .85, .43][step];
    const shade = cap ? .92 : seam * recess;
    colors.setXYZ(i, shade, shade, shade);
    uv.setXY(i, (cap ? x : z) / 90, (cap ? y : x + y) / 28);
  }
  geom.setAttribute('color', colors);
  const mesh = new THREE.Mesh(geom, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// Recessed hex drive and chamfered head, local axis +Y from the bearing face.
// ---------------------------------------------------------------------------
function socketHead(mats, radius, height) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, radius * .94, 0, Math.PI * 2);
  const drive = new THREE.Path();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * i / 3;
    drive[i ? 'lineTo' : 'moveTo'](radius * .57 * Math.cos(a), radius * .57 * Math.sin(a));
  }
  drive.closePath();
  shape.holes.push(drive);
  const bevel = radius * .06;
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1,
  });
  geom.translate(0, 0, bevel).rotateX(-Math.PI / 2);
  const head = new THREE.Mesh(geom, mats.darkSteel);
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(radius * .6, radius * .6, height * .5, 12), mats.lensPupil);
  socket.position.y = height * .25;
  head.add(socket);
  head.castShadow = head.receiveShadow = true;
  return head;
}

// Open, ribbed casting within the 28 x 28 x 28 mm CAD keep-out volume.
function buildGusset(mats) {
  const group = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(.3, .3);
  shape.lineTo(27.5, .3);
  shape.lineTo(27.5, 3.4);
  shape.lineTo(3.4, 27.5);
  shape.lineTo(.3, 27.5);
  shape.closePath();
  const rib = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: 2.1, bevelThickness: .35, bevelSize: .35, bevelSegments: 2,
  }), mats.gusset);
  rib.position.z = -13.4;
  group.add(rib);
  const outer = rib.clone();
  outer.position.z = 11.3;
  group.add(outer);

  const flange = new THREE.Mesh(new THREE.BoxGeometry(27.7, 3.5, 23), mats.gusset);
  flange.geometry.translate(13.85, 1.75, 0);
  const washer = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 1.2, 24), mats.stainless);
  washer.position.set(17, 4.1, 0);
  const bolt = socketHead(mats, 5.4, 4.5);
  bolt.position.set(17, 4.7, 0);
  flange.add(washer, bolt);
  group.add(flange);
  const other = flange.clone();
  other.rotation.set(Math.PI, 0, -Math.PI / 2);
  group.add(other);
  group.traverse(part => {
    if (part.isMesh) part.castShadow = part.receiveShadow = true;
  });
  return group;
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
// Detailed NEMA 17 Stepper Motor (Anycubic 42HD4027-01, 40 mm body, front face Y=0, body -Y)
// ---------------------------------------------------------------------------
function anycubicRearLabel() {
  const map = canvasMap(512, 512, ctx => {
    ctx.clearRect(0, 0, 512, 512);
    // White circle base
    ctx.beginPath();
    ctx.arc(256, 256, 240, 0, Math.PI * 2);
    ctx.fillStyle = '#edf1f5';
    ctx.fill();
    // Signature Anycubic blue half-band
    ctx.save();
    ctx.beginPath();
    ctx.arc(256, 256, 240, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#0e8fd0';
    ctx.fillRect(0, 260, 512, 260);
    ctx.restore();
    // Center shaft hole cutout ring
    ctx.beginPath();
    ctx.arc(256, 256, 72, 0, Math.PI * 2);
    ctx.fillStyle = '#252930';
    ctx.fill();
    // Branding & specs
    ctx.fillStyle = '#14181f';
    ctx.font = 'bold 28px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('ANYCUBIC', 256, 132);
    ctx.font = 'bold 20px Arial';
    ctx.fillText('STEPPER MOTOR', 256, 166);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('Model: 42HD4027-01', 256, 368);
    ctx.font = '18px monospace';
    ctx.fillText('1.8°  1.5A  400mN·m', 256, 404);
  });
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(15.5, 40),
    new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.48, metalness: 0.1 })
  );
  disc.rotation.x = Math.PI / 2;
  return disc;
}

function buildNema17Motor(mats) {
  const g = new THREE.Group();
  const bodyShape = createChamferedRectShape(MOTOR.bodyW - .5, MOTOR.bodyW - .5, MOTOR.chamfer);
  const endcapT = 8.0;
  const statorLen = MOTOR.bodyLen - 2 * endcapT;

  const makeSlice = (len, mat, yStart) => {
    const geom = new THREE.ExtrudeGeometry(bodyShape, {
      depth: len - .5, bevelSegments: 2, bevelSize: .25, bevelThickness: .25,
    });
    geom.translate(0, 0, .25).rotateX(Math.PI / 2);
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

  // Rear circular Anycubic 42HD4027-01 blue/white label + recessed rear bearing
  const rearDisc = anycubicRearLabel();
  rearDisc.position.y = -MOTOR.bodyLen - 0.12;
  g.add(rearDisc);

  for (const [r, depth, material] of [[4.6, .6, mats.darkSteel], [3.0, .9, mats.stainless]]) {
    const bearing = new THREE.Mesh(new THREE.CylinderGeometry(r, r, depth, 24), material);
    bearing.position.y = -MOTOR.bodyLen - depth / 2;
    g.add(bearing);
  }
  const frontBolt = socketHead(mats, 2.75, 3);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const b = frontBolt.clone();
      b.position.set(sx * 15.5, 3.4, sz * 15.5);
      g.add(b);
    }
  }

  // Side-rear white 6-pin JST PH 2.0 mm shrouded header (+Z -> outward +Y in winch frame)
  const conn = new THREE.Mesh(new THREE.BoxGeometry(14.5, 7.8, 6.0), mats.jstWhite);
  conn.position.set(0, -MOTOR.bodyLen + 5.5, MOTOR.bodyW / 2 + 3.0);
  conn.castShadow = true;
  g.add(conn);
  return g;
}

function cord(points, radius, material, segments = 16) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 8), material);
  wire.castShadow = wire.receiveShadow = true;
  return wire;
}

// ---------------------------------------------------------------------------
// Vertical-Post NEMA 17 Motor Cradle (2x slide-in M8 T-nuts on vertical 3030 post)
// Local origin: vertical post outer face (Y=0), post T-slot center (X=0), motor Z=0.
// +Y = outward away from cube, +Z = up along vertical post, dirSign = inward X.
// ---------------------------------------------------------------------------
function buildVerticalPostCradle(mats, dirSign) {
  const g = new THREE.Group();
  const s = dirSign;
  const mat = mats.petgDark;

  const addBox = (w, d, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  };

  // Vertical 3030 mounting spine (28 x 8 x 108 mm) + Slot-8 alignment tongue
  addBox(28.0, MOTOR.flangeT, 108.0, 0, MOTOR.flangeT / 2, 0);
  addBox(7.6, 3.6, 94.0, 0, -1.8, 0);

  // Rigid top & bottom motor cradle shelves (clamping NEMA 17 from rear -14 to faceplate +26)
  const shelfLen = 44.0; // X_loc from -s*14 to +s*30
  const shelfCtrX = s * 8.0;
  const shelfD = 45.0;
  const shelfCtrY = MOTOR.flangeT + shelfD / 2 - 0.5;
  addBox(shelfLen, shelfD, 5.0, shelfCtrX, shelfCtrY, -23.7);
  addBox(shelfLen, shelfD, 5.0, shelfCtrX, shelfCtrY, +23.7);

  // Back backing wall directly behind NEMA 17 body (Y = 8..10 mm)
  addBox(shelfLen, 5.0, 44.0, shelfCtrX, MOTOR.flangeT + 1.0, 0);

  // Front motor faceplate at X_loc = s * 28.0 (thickness 4.5 mm) with Ø24 mm pilot bore
  const fpShape = createRoundedRectShape(46.0, 52.0, 3.5);
  const bore = new THREE.Path();
  bore.absarc(0, 0, 12.2, 0, Math.PI * 2, true);
  fpShape.holes.push(bore);
  const fpGeom = new THREE.ExtrudeGeometry(fpShape, { depth: 4.5, bevelEnabled: false, curveSegments: 24 });
  fpGeom.translate(0, 0, -2.25);
  fpGeom.rotateY(Math.PI / 2);
  const fpMesh = new THREE.Mesh(fpGeom, mat);
  fpMesh.position.set(s * 28.2, MOTOR.motorCtrY, 0);
  fpMesh.castShadow = fpMesh.receiveShadow = true;
  g.add(fpMesh);

  // Top & bottom triangular stiffening gussets joining vertical spine to shelves
  const gusShape = new THREE.Shape();
  gusShape.moveTo(0, 0);
  gusShape.lineTo(34, 0);
  gusShape.lineTo(0, 26);
  gusShape.closePath();
  const gusGeom = new THREE.ExtrudeGeometry(gusShape, { depth: 5.5, bevelEnabled: false });
  gusGeom.translate(0, 0, -2.75);
  gusGeom.rotateY(-Math.PI / 2);
  for (const sz of [-1, 1]) {
    const gus = new THREE.Mesh(gusGeom, mat);
    gus.position.set(s * 10.5, MOTOR.flangeT, sz * 26.0);
    gus.scale.y = sz;
    gus.castShadow = gus.receiveShadow = true;
    g.add(gus);
  }

  return g;
}

// ---------------------------------------------------------------------------
// Photo-Faithful Soldered 2-Channel Driver PCB (78 x 69 mm FR-2, IMG_20261216_192057.jpg)
// Local origin: center of board at vertical post outer face (Z_pcb = 0).
// +X_pcb = right across 78 mm width, +Y_pcb = up across 69 mm height, +Z_pcb = outward!
// ---------------------------------------------------------------------------
function buildDriverPCB(mats, boardTitle, leftMotorId, rightMotorId, postSide = -1) {
  const g = new THREE.Group();
  const W = 78.0, H = 69.0, T = 1.6;
  const STANDOFF = 7.0; // holds soldered bottom copper cleanly off the aluminum 3030 rail

  // 1. Vertical-post dark PETG mounting plate + 4x M3 standoffs + 2x vertical slide-in M8 bolts
  // Post T-slot center sits at local X = postSide * 24 mm (flush with corner edge at postSide * 39)
  const postX = postSide * 24.0;
  const spine = new THREE.Mesh(new THREE.BoxGeometry(28.0, 106.0, 6.0), mats.petgDark);
  spine.position.set(postX, 0, 3.0);
  spine.castShadow = spine.receiveShadow = true;
  g.add(spine);

  const tongue = new THREE.Mesh(new THREE.BoxGeometry(7.6, 94.0, 3.4), mats.petgDark);
  tongue.position.set(postX, 0, -1.7);
  g.add(tongue);

  // Cross-brace arms to support the far two PCB corners cleanly
  const backFrame = new THREE.Mesh(new THREE.BoxGeometry(74.0, 64.0, 3.2), mats.petgDark);
  backFrame.position.set(0, 0, 2.6);
  backFrame.castShadow = backFrame.receiveShadow = true;
  g.add(backFrame);

  // 2x vertical slide-in M8 SHCS + T-nuts along the open vertical post T-slot (clear above & below 69 mm PCB!)
  const m8Proto = buildM8Fastener(mats);
  for (const by of [-44.5, 44.5]) {
    const m8 = m8Proto.clone();
    m8.rotation.x = Math.PI / 2; // fastener +Y -> PCB +Z outward
    m8.position.set(postX, by, 0);
    g.add(m8);
  }

  // 4x corner M3 standoffs + M3 mounting screws
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const cx = sx * (W / 2 - 4.5), cy = sy * (H / 2 - 4.5);
      const so = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, STANDOFF, 16), mats.petgDark);
      so.rotation.x = Math.PI / 2;
      so.position.set(cx, cy, STANDOFF / 2);
      g.add(so);
      const scr = socketHead(mats, 2.7, 2.2);
      scr.rotation.x = Math.PI / 2;
      scr.position.set(cx, cy, STANDOFF + T);
      g.add(scr);
    }
  }

  // 2. Tan phenolic FR-2 PCB substrate (78 x 69 x 1.6 mm with chamfered corners)
  const pcbShape = createChamferedRectShape(W, H, 3.0);
  const pcbGeom = new THREE.ExtrudeGeometry(pcbShape, { depth: T, bevelEnabled: false });
  const pcbMesh = new THREE.Mesh(pcbGeom, mats.fr2Board);
  pcbMesh.position.z = STANDOFF;
  pcbMesh.castShadow = pcbMesh.receiveShadow = true;
  g.add(pcbMesh);

  const zTop = STANDOFF + T;

  // Crisp silkscreen & wire-color legend printed onto the board face
  const silkTex = canvasMap(780, 690, ctx => {
    ctx.clearRect(0, 0, 780, 690);
    // Board title pill near center-top
    ctx.fillStyle = 'rgba(18,22,28,0.88)';
    ctx.fillRect(245, 175, 290, 34);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 21px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(boardTitle, 390, 200);

    // Header labels right under J2 (left) and J1 (right)
    ctx.fillStyle = 'rgba(18,22,28,0.9)';
    ctx.fillRect(88, 92, 172, 30);
    ctx.fillRect(520, 92, 172, 30);
    ctx.fillStyle = '#93c5fd';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(`${leftMotorId} · 1B 1A 2A 2B`, 174, 114);
    ctx.fillText(`${rightMotorId} · 1B 1A 2A 2B`, 606, 114);

    // Subtle 4-wire color code key at bottom-left
    ctx.fillStyle = 'rgba(18,22,28,0.84)';
    ctx.fillRect(36, 560, 215, 86);
    const key = [
      ['1B', '#3b82f6', 'Blue'],
      ['1A', '#22c55e', 'Green'],
      ['2A', '#ef4444', 'Red'],
      ['2B', '#94a3b8', 'Black'],
    ];
    ctx.textAlign = 'left';
    ctx.font = 'bold 16px monospace';
    key.forEach(([pin, col, name], idx) => {
      const y = 582 + idx * 19;
      ctx.fillStyle = col;
      ctx.fillRect(48, y - 12, 18, 12);
      ctx.fillStyle = '#f1f5f9';
      ctx.fillText(`${pin} = ${name}`, 76, y - 1);
    });
  });
  const silkPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshBasicMaterial({ map: silkTex, transparent: true, depthWrite: false })
  );
  silkPlane.position.set(0, 0, zTop + 0.08);
  g.add(silkPlane);

  // 3. Green 2-pin 5.0 mm screw terminal J3 (+12V / GND) at top center
  const term = new THREE.Mesh(new THREE.BoxGeometry(10.2, 7.8, 10.2), mats.termGreen);
  term.position.set(0, 27.2, zTop + 5.1);
  term.castShadow = term.receiveShadow = true;
  g.add(term);
  for (const tx of [-2.5, 2.5]) {
    const scr = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.5, 16), mats.stainless);
    scr.rotation.x = Math.PI / 2;
    scr.position.set(tx, 27.2, zTop + 10.25);
    g.add(scr);
  }

  // 4. Two BLUE 4-pin 2.54 mm male motor headers (J2 left, J1 right) — exact match to photo!
  const headerLeftPins = [];
  const headerRightPins = [];
  for (const [hx, pinArr] of [[-21.5, headerLeftPins], [21.5, headerRightPins]]) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(10.6, 2.8, 2.8), mats.headerBlue);
    base.position.set(hx, 27.5, zTop + 1.4);
    base.castShadow = true;
    g.add(base);
    for (let i = 0; i < 4; i++) {
      const px = hx - 3.81 + i * 2.54;
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.64, 9.2), mats.goldPin);
      pin.position.set(px, 27.5, zTop + 4.6);
      g.add(pin);
      pinArr.push(new THREE.Vector3(px, 27.5, zTop + 8.2));
    }
  }

  // 5. Two TMC2209 StepStick modules with tall anodized BLUE finned aluminum heatsinks!
  for (const mx of [-21.5, 21.5]) {
    const my = 7.5;
    // Black female sockets (2x 8-pin)
    for (const sy of [-6.35, 6.35]) {
      const sock = new THREE.Mesh(new THREE.BoxGeometry(20.4, 2.6, 8.2), mats.petgDark);
      sock.position.set(mx, my + sy, zTop + 4.1);
      sock.castShadow = true;
      g.add(sock);
      // Yellow pin-header strip visible right under StepStick PCB in photo
      const yel = new THREE.Mesh(new THREE.BoxGeometry(20.2, 2.4, 1.6), mats.pinYellow);
      yel.position.set(mx, my + sy, zTop + 8.9);
      g.add(yel);
    }
    // Black StepStick PCB
    const sPcb = new THREE.Mesh(new THREE.BoxGeometry(20.4, 15.2, 1.6), mats.motorStator);
    sPcb.position.set(mx, my, zTop + 10.5);
    sPcb.castShadow = true;
    g.add(sPcb);
    // Silver Vref trimpot on left side
    const pot = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, 1.6), mats.stainless);
    pot.position.set(mx - 6.8, my + 2.4, zTop + 12.1);
    g.add(pot);
    // Tall anodized BLUE 8-fin aluminum heatsink (matching IMG_20261216_192057.jpg!)
    const hsX = mx + 2.2, hsY = my;
    const hsBase = new THREE.Mesh(new THREE.BoxGeometry(14.0, 14.0, 2.2), mats.heatsinkBlue);
    hsBase.position.set(hsX, hsY, zTop + 12.4);
    hsBase.castShadow = true;
    g.add(hsBase);
    for (let f = 0; f < 8; f++) {
      const fy = hsY - 6.2 + f * (12.4 / 7);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(14.0, 0.72, 10.8), mats.heatsinkBlue);
      fin.position.set(hsX, fy, zTop + 18.8);
      fin.castShadow = true;
      g.add(fin);
    }
  }

  // 6. Seeed XIAO RP2040 at bottom center (USB-C pointing downward for clean cable exit)
  const xiaoY = -21.5;
  const xPcb = new THREE.Mesh(new THREE.BoxGeometry(17.8, 21.0, 1.6), mats.motorStator);
  xPcb.position.set(0, xiaoY, zTop + 1.4);
  xPcb.castShadow = true;
  g.add(xPcb);

  // White "seeed studio FC CE" EMI shield
  const xiaoTex = canvasMap(240, 220, ctx => {
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, 240, 220);
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('seeed studio', 120, 72);
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('FC  CE', 120, 134);
    ctx.font = '18px monospace';
    ctx.fillText('XIAO RP2040', 120, 178);
  });
  const shield = new THREE.Mesh(
    new THREE.BoxGeometry(12.2, 11.4, 1.4),
    [mats.stainless, mats.stainless, mats.stainless, mats.stainless,
     new THREE.MeshStandardMaterial({ map: xiaoTex, roughness: 0.45, metalness: 0.15 }), mats.stainless]
  );
  shield.position.set(0, xiaoY + 1.2, zTop + 2.9);
  g.add(shield);

  // Silver USB-C receptacle at bottom edge
  const usbc = new THREE.Mesh(new THREE.BoxGeometry(9.0, 7.4, 3.2), mats.stainless);
  usbc.position.set(0, xiaoY - 8.6, zTop + 3.8);
  usbc.castShadow = true;
  g.add(usbc);

  // Castellation solder beads along XIAO edges
  for (const sx of [-8.2, 8.2]) {
    for (let i = 0; i < 7; i++) {
      const py = xiaoY - 7.62 + i * 2.54;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 8), mats.stainless);
      dome.position.set(sx, py, zTop + 2.2);
      g.add(dome);
    }
  }

  // 7. White arched wire jumpers (faithful to IMG_20261216_192057.jpg!)
  const jumpers = [
    [[-4.5, 11.0, zTop], [-1.0, 6.0, zTop + 8.5], [-4.5, -1.5, zTop]],       // JP1 center-left arch
    [[34.0, 12.0, zTop], [36.5, 4.5, zTop + 7.2], [34.0, -3.5, zTop]],      // JP2 right edge arch
    [[-24.0, -9.5, zTop], [-16.0, -10.5, zTop + 5.8], [-9.5, -11.5, zTop]], // JP3 UART arch
    [[-22.0, -14.5, zTop], [-23.5, -20.0, zTop + 6.5], [-21.0, -25.5, zTop]], // JP6 MS1 arch
    [[2.5, -10.0, zTop], [11.0, -11.0, zTop + 6.2], [19.5, -12.5, zTop]],   // JP5 UART arch
    [[27.0, -17.5, zTop], [29.5, -24.0, zTop + 6.8], [27.0, -29.5, zTop]],  // JP4 STEP arch
  ];
  for (const pts of jumpers) {
    g.add(cord(pts, 0.92, mats.jumperWhite, 16));
  }

  // 8. Blue metal-film axial resistor R3 right beside the XIAO (matching photo!)
  const rBody = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 6.2, 14), mats.resistorBlue);
  rBody.rotation.z = Math.PI / 2;
  rBody.position.set(17.5, -17.8, zTop + 1.6);
  rBody.castShadow = true;
  g.add(rBody);
  g.add(cord([[12.2, -17.8, zTop], [13.4, -17.8, zTop + 1.6], [21.6, -17.8, zTop + 1.6], [22.8, -17.8, zTop]], 0.35, mats.stainless, 10));

  return {
    group: g,
    headerLeftPins,
    headerRightPins,
    powerPos: new THREE.Vector3(-2.5, 31.1, zTop + 5.2),
    powerGnd: new THREE.Vector3(2.5, 31.1, zTop + 5.2),
  };
}

// ---------------------------------------------------------------------------
// Explicit 4-Wire Colored Motor Harness (1B=Blue, 1A=Green, 2A=Red, 2B=Black)
// Connects a PCB's blue 4-pin header directly to its NEMA 17 JST-PH socket!
// ---------------------------------------------------------------------------
function addFourWireMotorHarness(parent, pcbPins, motorPins, midWaypoints, wireSpreadAxis, mats) {
  const g = new THREE.Group();
  const colors = mats.motorWires; // [Blue, Green, Red, Black]

  // 4-pin black DuPont plug seated cleanly over the PCB blue 4-pin header
  const pcbMid = pcbPins[1].clone().add(pcbPins[2]).multiplyScalar(0.5);
  const pcbDir = pcbPins[3].clone().sub(pcbPins[0]).normalize();
  const dupont = new THREE.Mesh(new THREE.BoxGeometry(10.8, 3.0, 9.6), mats.petgDark);
  dupont.position.copy(pcbMid);
  const dupBasis = new THREE.Matrix4().makeBasis(
    pcbDir,
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3().crossVectors(pcbDir, new THREE.Vector3(0, 0, 1)).normalize()
  );
  dupont.quaternion.setFromRotationMatrix(dupBasis);
  dupont.castShadow = true;
  g.add(dupont);

  // 4-pin white JST-PH plug seated into motor socket
  const motMid = motorPins[1].clone().add(motorPins[2]).multiplyScalar(0.5);
  const jstPlug = new THREE.Mesh(new THREE.BoxGeometry(5.6, 5.6, 13.0), mats.jstWhite);
  jstPlug.position.copy(motMid);
  jstPlug.castShadow = true;
  g.add(jstPlug);

  // Route 4 individually colored parallel wires so each coil lead is 100% traceable
  for (let i = 0; i < 4; i++) {
    const spread = (i - 1.5) * 1.55;
    const pts = [pcbPins[i].clone()];
    for (const wp of midWaypoints) {
      pts.push(wp.clone().addScaledVector(wireSpreadAxis, spread));
    }
    pts.push(motorPins[i].clone());
    const wire = cord(pts.map(v => [v.x, v.y, v.z]), 0.72, colors[i], 36);
    g.add(wire);
  }

  parent.add(g);
  return g;
}

function motorLabel() {
  const map = canvasMap(400, 312, ctx => {
    ctx.fillStyle = '#edf1f5';
    ctx.fillRect(0, 0, 400, 312);
    ctx.fillStyle = '#0e8fd0';
    ctx.fillRect(0, 0, 400, 82);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Arial';
    ctx.fillText('ANYCUBIC', 24, 56);
    ctx.fillStyle = '#15181a';
    ctx.font = 'bold 42px monospace';
    ctx.fillText('42HD4027-01', 22, 148);
    ctx.font = '24px monospace';
    ctx.fillText('1.8°  1.5A  400mN·m', 24, 198);
    ctx.font = '20px monospace';
    ctx.fillText('40 mm NEMA 17 · TMC2209', 24, 246);
  });
  const label = new THREE.Mesh(new THREE.PlaneGeometry(23, 18), new THREE.MeshStandardMaterial({
    map, roughness: .54, metalness: .17,
  }));
  label.rotation.order = 'ZXY';
  label.rotation.set(Math.PI / 2, 0, Math.PI);
  label.position.set(5, MOTOR.motorCtrY + MOTOR.bodyW / 2 + .06, MOTOR.motorCtrZ);
  return label;
}

// Flush pad printing on the motor housings and laser marks along the X datum.
function marking(width, height, draw) {
  const map = canvasMap(width * 10, height * 10, ctx => {
    ctx.scale(10, 10);
    draw(ctx);
  });
  const material = new THREE.MeshStandardMaterial({
    map, transparent: true, depthWrite: false, roughness: .65, metalness: .15,
  });
  const print = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  print.receiveShadow = true;
  return print;
}

function frameMarkings(frame, mats) {
  const scale = marking(256, 9, ctx => {
    ctx.font = '3px monospace';
    ctx.textAlign = 'center';
    for (let i = -125; i <= 125; i++) {
      ctx.fillStyle = i === 0 ? '#f64b08' : '#23272b';
      ctx.fillRect(128 + i, 0, i === 0 ? .75 : .24, i % 25 === 0 ? 4.5 : i % 5 === 0 ? 3.1 : 1.55);
      if (i % 25 === 0) ctx.fillText(String(i), 128 + i, 8.4);
    }
  });
  scale.rotation.x = Math.PI / 2;
  scale.position.set(0, -OUTER_FACE_Y - .08, 24);
  const plate = marking(90, 17, ctx => {
    ctx.fillStyle = '#ff5a10';
    ctx.fillRect(11, 4, 3, 9);
    ctx.fillStyle = '#f1f1eb';
    ctx.font = 'bold 9px Arial';
    ctx.fillText('CDPR', 19, 11.8);
    ctx.font = '9px monospace';
    ctx.fillText('3030', 48, 11.8);
  });
  const backing = new THREE.Mesh(new THREE.ExtrudeGeometry(createRoundedRectShape(89, 16, 1.7), {
    depth: 1.2, bevelThickness: .4, bevelSize: .4, bevelSegments: 2,
  }), mats.motorStator);
  backing.rotation.x = Math.PI / 2;
  backing.position.set(-HALF_W + 60, -OUTER_FACE_Y - .4, WIRE_GUIDE.railZ);
  backing.castShadow = true;
  plate.position.z = 1.65;
  backing.add(plate);
  for (const x of [-40, 40]) {
    const screw = socketHead(mats, 2.1, 1.4);
    screw.material = mats.stainless;
    screw.position.set(x, 0, 1.6);
    screw.rotation.x = Math.PI / 2;
    backing.add(screw);
  }
  frame.add(scale, backing);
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

  const head = socketHead(mats, 6.5, 8);
  head.position.y = MOTOR.flangeT + 1.6;
  g.add(head);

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
function buildMotorSpoolV2(mats, geometry) {
  const g = new THREE.Group();
  const spoolMesh = new THREE.Mesh(geometry, mats.petgBlue);
  spoolMesh.rotation.x = -Math.PI / 2;
  spoolMesh.castShadow = true;
  spoolMesh.receiveShadow = true;
  g.add(spoolMesh);

  const start = MOTOR.spoolFlangeT + MOTOR.spoolFlareH;
  const radius = MOTOR.spoolDrumR + .49;
  const winding = Array.from({ length: 145 }, (_, i) => {
    const t = i / 144, a = (t * 14 + .2) * Math.PI;
    return [radius * Math.cos(a), start + .36 + t * (MOTOR.spoolDrumW - .72), radius * Math.sin(a)];
  });
  winding.push([8.09, start + MOTOR.spoolDrumW - .8, 5.88]);
  g.add(cord(winding, .52, mats.cableCoil, 284));
  // The line returns through the two feed holes around the printed bollard.
  const bay = start * 2 + MOTOR.spoolDrumW - 4.2;
  g.add(cord([[6.7, bay - .3, -3.25], [8.7, bay + 1.5, -2.1],
    [10.9, bay + 1.3, 0], [8.7, bay + 1.5, 2.1], [6.7, bay - .3, 3.25]], .53, mats.cable));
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
  const bodyShape = createRoundedRectShape(L - .9, W - .9, 8.05);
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
  const { position, uv } = scrGeom.attributes;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, .5 + position.getX(i) / (L - 4.8), .5 + position.getY(i) / (W - 3.8));
  }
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
// Taut spans, a return loop through the horizontal lug and a crimp sleeve.
// Keep each span cylindrical even when the guide changes direction sharply.
// ---------------------------------------------------------------------------
class DynamicCableMesh {
  constructor(corner, radius, mats) {
    this.mesh = new THREE.Group();
    this.loop = new THREE.CatmullRomCurve3(
      Array.from({ length: 7 }, () => new THREE.Vector3()), false, 'catmullrom', .32
    );
    this.spans = new THREE.InstancedMesh(new THREE.CylinderGeometry(radius, radius, 1, 10), mats.cable, 28);
    this.spans.frustumCulled = false;
    this.spans.castShadow = true;
    this.spans.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.crimp = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 5, 16), mats.stainless);
    const wrap = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.45, 3, 16), mats.motorStator);
    this.crimp.add(wrap);
    this.mesh.add(this.spans, this.crimp);
    this.across = new THREE.Vector3(-corner.sy, corner.sx, 0).normalize();
    this.up = new THREE.Vector3(0, 1, 0);
    this.transform = new THREE.Object3D();
    this.direction = new THREE.Vector3();
    this.rim = new THREE.Vector3();
    this.bend = new THREE.Vector3();
    this.neck = new THREE.Vector3();
    this.axis = new THREE.Vector3();
  }

  span(index, a, b) {
    const t = this.transform;
    this.direction.subVectors(b, a);
    t.position.lerpVectors(a, b, .5);
    t.scale.y = this.direction.length() + .24;
    t.quaternion.setFromUnitVectors(this.up, this.direction.normalize());
    t.updateMatrix();
    this.spans.setMatrixAt(index, t.matrix);
  }

  update(points, rotation) {
    for (let i = 0; i < 3; i++) this.span(i, points[i], points[i + 1]);
    const anchor = points[4];
    this.direction.subVectors(points[3], anchor).normalize();
    this.crimp.position.copy(anchor).addScaledVector(this.direction, 15);
    this.crimp.quaternion.setFromUnitVectors(this.up, this.direction);
    this.neck.copy(anchor).addScaledVector(this.direction, 13.5);
    this.span(3, this.neck, points[3]);
    this.axis.copy(this.across).applyQuaternion(rotation);
    const path = this.loop.points;
    path[3].copy(anchor);
    for (const side of [-1, 1]) {
      path[3 + side].copy(anchor).addScaledVector(this.axis, side * 4.4);
      path[3 + 2 * side].lerpVectors(anchor, this.neck, .56).addScaledVector(this.axis, side * 3.9);
      path[3 + 3 * side].copy(this.neck);
    }
    this.rim.copy(this.neck);
    for (let i = 0; i < 24; i++) {
      this.loop.getPoint((i + 1) / 24, this.bend);
      this.span(4 + i, this.rim, this.bend);
      this.rim.copy(this.bend);
    }
    this.spans.instanceMatrix.needsUpdate = true;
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
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  viewport.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(29, viewport.clientWidth / viewport.clientHeight, 0.005, 20);
  const studio = createStudio(renderer, scene, camera, FRAME, MOTOR);
  let viewDirty = true;
  let robotDirty = true;

  // Fit the projected envelope, including the outboard winches, between the
  // top of the photograph and the control strip. Preserve the lens on portrait.
  const DEFAULT_TARGET = new THREE.Vector3();
  const DEFAULT_CAM_POS = new THREE.Vector3();
  function frameCamera() {
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    const top = w < 960 && h > 570 ? 96 : h * 0.06;
    const bottom = Math.min(h * .43, h - document.querySelector('.hud-dock').getBoundingClientRect().top + h * 0.035);
    const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dir = new THREE.Vector3(.35, .36, .95).normalize();
    const right = new THREE.Vector3().crossVectors(camera.up, dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const centre = new THREE.Vector3(0, .24, 0);
    const corners = [];
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      for (const [a, b, y] of [[.28, .28, .48], [.28, .28, -.005], [.252, .344, 0], [.344, .208, 0]]) {
        const p = new THREE.Vector3(a * x, y, b * z).sub(centre);
        corners.push({ x: p.dot(right), y: p.dot(up), depth: p.dot(dir) });
      }
    }
    const above = slope * (1 - 2 * top / h);
    const below = slope * (1 - 2 * bottom / h);
    const upper = Math.max(...corners.map(p => p.y + p.depth * above));
    const lower = Math.max(...corners.map(p => -p.y + p.depth * below));
    const distance = Math.max((upper + lower) / (above + below),
      ...corners.map(p => p.depth + Math.abs(p.x) / (.884 * slope * camera.aspect)));
    DEFAULT_TARGET.copy(centre).addScaledVector(up, (upper - lower + distance * (below - above)) / 2);
    DEFAULT_CAM_POS.copy(DEFAULT_TARGET).addScaledVector(dir, distance);
  }
  frameCamera();
  camera.position.copy(DEFAULT_CAM_POS);

  // OrbitControls — full all-angle viewing (360° around + underneath to view rear camera!)
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(DEFAULT_TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.105;
  controls.rotateSpeed = 0.82;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.75;
  controls.zoomToCursor = true;
  controls.minDistance = 0.085;
  controls.maxDistance = Math.max(3.6, DEFAULT_CAM_POS.distanceTo(DEFAULT_TARGET) * 1.6);
  controls.minPolarAngle = 0.04;
  controls.maxPolarAngle = Math.PI - 0.06;
  controls.addEventListener('change', () => { viewDirty = true; });
  controls.update();

  // -------------------------------------------------------------------------
  // Shared PBR Materials
  // -------------------------------------------------------------------------
  const anodizedTex = surfaceTexture();
  const petg = surfaceTexture(true);
  const printed = { map: petg, bumpMap: petg, bumpScale: .00012, roughnessMap: petg };

  const mats = {
    // Anodized grey 6063-T5 aluminum extrusions
    aluminum: new THREE.MeshStandardMaterial({
      color: 0xc6c7c8,
      metalness: 0.94,
      roughness: 0.33,
      vertexColors: true,
      map: anodizedTex,
      roughnessMap: anodizedTex,
      bumpMap: anodizedTex,
      bumpScale: 0.000065,
    }),
    // Cast bead-blasted grey aluminum corner gussets
    gusset: new THREE.MeshStandardMaterial({
      color: 0x95999e,
      metalness: 0.82,
      roughness: 0.39,
    }),
    // Matte charcoal-graphite 3D-printed structural PETG (mount cradle, saddles, motor holders)
    petgDark: new THREE.MeshStandardMaterial({
      ...printed,
      color: 0x23252a,
      metalness: 0.04,
      roughness: 0.61,
      envMapIntensity: .62,
    }),
    // Signature warm signal-orange 3D-printed mechanical PETG (gate, wire guides)
    petgOrange: new THREE.MeshStandardMaterial({
      ...printed,
      color: 0xf04a04,
      metalness: 0.03,
      roughness: 0.52,
      envMapIntensity: .69,
    }),
    // Vivid cobalt-blue 3D-printed mechanical PETG (motor pulley/spool wheels)
    petgBlue: new THREE.MeshStandardMaterial({
      ...printed,
      color: 0x1d6ff2,
      metalness: 0.03,
      roughness: 0.52,
      envMapIntensity: .69,
    }),
    // NEMA 17 materials
    motorEndcap: new THREE.MeshStandardMaterial({
      color: 0xa4a7a9,
      metalness: 0.88,
      roughness: 0.24,
    }),
    motorStator: new THREE.MeshStandardMaterial({
      color: 0x15171b,
      metalness: 0.57,
      roughness: 0.39,
    }),
    stainless: new THREE.MeshStandardMaterial({
      color: 0xc9cfd6,
      metalness: 0.90,
      roughness: 0.22,
    }),
    darkSteel: new THREE.MeshStandardMaterial({
      color: 0x434447,
      metalness: 0.84,
      roughness: 0.28,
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
    // Photo-faithful soldered FR-2 driver PCB materials (IMG_20261216_192057.jpg)
    fr2Board: new THREE.MeshStandardMaterial({
      color: 0xd6b07c,
      metalness: 0.04,
      roughness: 0.56,
    }),
    heatsinkBlue: new THREE.MeshStandardMaterial({
      color: 0x1552d6,
      metalness: 0.86,
      roughness: 0.24,
    }),
    headerBlue: new THREE.MeshStandardMaterial({
      color: 0x2266e8,
      metalness: 0.06,
      roughness: 0.42,
    }),
    termGreen: new THREE.MeshStandardMaterial({
      color: 0x2c9c4b,
      metalness: 0.04,
      roughness: 0.48,
    }),
    pinYellow: new THREE.MeshStandardMaterial({
      color: 0xe6c832,
      metalness: 0.05,
      roughness: 0.45,
    }),
    goldPin: new THREE.MeshStandardMaterial({
      color: 0xd9a844,
      metalness: 0.92,
      roughness: 0.22,
    }),
    jumperWhite: new THREE.MeshStandardMaterial({
      color: 0xf0f2f5,
      metalness: 0.02,
      roughness: 0.46,
    }),
    resistorBlue: new THREE.MeshStandardMaterial({
      color: 0x2674b8,
      metalness: 0.08,
      roughness: 0.36,
    }),
    powerWhite: new THREE.MeshStandardMaterial({
      color: 0xeff2f6,
      metalness: 0.02,
      roughness: 0.50,
    }),
    powerBlue: new THREE.MeshStandardMaterial({
      color: 0x1e2c6b,
      metalness: 0.04,
      roughness: 0.52,
    }),
    // 4-wire motor cable colors (1B=Blue, 1A=Green, 2A=Red, 2B=Black)
    motorWires: [
      new THREE.MeshStandardMaterial({ color: 0x1f6feb, roughness: 0.46, metalness: 0.04 }),
      new THREE.MeshStandardMaterial({ color: 0x23a054, roughness: 0.46, metalness: 0.04 }),
      new THREE.MeshStandardMaterial({ color: 0xd93025, roughness: 0.46, metalness: 0.04 }),
      new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.52, metalness: 0.04 }),
    ],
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
      color: 0x04070d,
      emissive: 0xffffff,
      emissiveMap: wallpaper(),
      emissiveIntensity: 1.32,
      envMap: scene.environment,
      envMapIntensity: .085,
      metalness: 0.05,
      roughness: 0.12,
      clearcoat: 0.52,
      clearcoatRoughness: 0.06,
      reflectivity: 0.32,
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
  frameMarkings(frameGroup, mats);

  // 4 Vertical corner posts (Z: 0..480 mm)
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const post = buildExtrusionBar(FRAME.topRailTopZ, mats.aluminum);
      post.position.set(sx * RAIL_CTR_X, sy * RAIL_CTR_Y, 0);
      frameGroup.add(post);

      // Subtle low-profile leveling pad under each post
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(13, 14.5, 5, 32), mats.rubberFoot);
      foot.rotation.x = Math.PI / 2;
      foot.position.set(sx * RAIL_CTR_X, sy * RAIL_CTR_Y, -2.5);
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
  const gusset = buildGusset(mats);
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
    const gh = gusset.clone();
    gh.position.set(0.2, 0.2, -15.0);
    cornerG.add(gh);

    // Vertical gusset under Rail X (X in [0..28], Z in [-58..-30], centered at Y = -15)
    const gvx = gusset.clone();
    gvx.rotation.x = -Math.PI / 2;
    gvx.position.set(0.2, -15.0, -30.2);
    cornerG.add(gvx);

    // Vertical gusset under Rail Y (Y in [0..28], Z in [-58..-30], centered at X = -15)
    const gvy = gusset.clone();
    gvy.rotation.order = 'ZYX';
    gvy.rotation.z = Math.PI / 2;
    gvy.rotation.x = -Math.PI / 2;
    gvy.position.set(-15.0, 0.2, -30.2);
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
  floorMarker.position.z = -4.9;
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

  // -------------------------------------------------------------------------
  // 2. Load Real CAD STL Assets in Parallel
  // -------------------------------------------------------------------------
  const loader = new STLLoader();
  const loadSTL = (path) =>
    new Promise((resolve, reject) => {
      loader.load(path, (geom) => {
        geom.computeVertexNormals();
        printUVs(geom, path.includes('motor_cradle'));
        resolve(geom);
      }, undefined, reject);
    });

  const [
    wireGuideGeom,
    parallelRightGeom,
    parallelLeftGeom,
    phoneCradleGeom,
    phoneGateGeom,
    spoolGeom,
  ] = await Promise.all([
    loadSTL('./assets/wire_guide_clip_short.stl'),
    loadSTL('./assets/11_parallel_motor_cradle_right.stl'),
    loadSTL('./assets/12_parallel_motor_cradle_left.stl'),
    loadSTL('./assets/09_phone_mount_cradle.stl'),
    loadSTL('./assets/10_phone_mount_gate.stl'),
    loadSTL('./assets/09_motor_spool_v2.stl'),
  ]);

  // -------------------------------------------------------------------------
  // 3. Build 4x Upper + 4x Lower Vertical-Post T-Nut Winches, PCBs & 4-Wire Cables
  // -------------------------------------------------------------------------
  const winches = [];
  const lowerWinches = [];
  const lowerSystemGroup = new THREE.Group();
  robotRoot.add(lowerSystemGroup);
  const CABLE_PTS_COUNT = 5; // spoolTangent -> guideOuter -> guideMid -> guideInner -> eyelet
  const fastener = buildM8Fastener(mats);
  const drive = buildNema17Motor(mats);
  const label = motorLabel();
  const spool = buildMotorSpoolV2(mats, spoolGeom);

  // Shared helper to populate one vertical-post slide-in M8 T-nut NEMA 17 winch.
  // Returns { spoolGroup, jstPinsLocal } so explicit 4-wire harnesses connect with 0 mm gap!
  function populateVerticalWinch(parentGroup, dirSign, id) {
    parentGroup.add(buildVerticalPostCradle(mats, dirSign));

    // 2x vertical slide-in M8 bolts + T-nuts along open vertical 3030 T-slot (no drop-in twist-nuts!)
    for (const bz of [-MOTOR.boltOffsetZ, MOTOR.boltOffsetZ]) {
      const m8 = fastener.clone();
      m8.position.set(0, 0, bz);
      parentGroup.add(m8);
    }

    const motor = drive.clone();
    motor.position.set(dirSign * MOTOR.frontFaceInX, MOTOR.motorCtrY, MOTOR.motorCtrZ);
    const motorBasis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, dirSign), // motor +X -> vertical Z
      new THREE.Vector3(dirSign, 0, 0), // motor +Y (shaft) -> horizontal inward along frame side
      new THREE.Vector3(0, 1, 0)        // motor +Z (JST connector) -> outward (+Y)!
    );
    motor.quaternion.setFromRotationMatrix(motorBasis);

    const channel = marking(26, 11, ctx => {
      ctx.fillStyle = '#f25d18';
      ctx.fillRect(0, 2, 2, 7);
      ctx.fillStyle = '#f1f5f9';
      ctx.font = 'bold 8px monospace';
      ctx.fillText(id, 5, 8.6);
    });
    channel.rotation.z = Math.PI;
    channel.position.set(dirSign * 8, MOTOR.motorCtrY + 6, 26.3);
    parentGroup.add(motor, channel);

    const lbl = label.clone();
    lbl.position.set(dirSign * 6, MOTOR.motorCtrY + 21.3, 0);
    lbl.rotation.x = Math.PI / 2;
    parentGroup.add(lbl);

    const spoolMount = new THREE.Group();
    spoolMount.position.set(dirSign * MOTOR.spoolRearX, MOTOR.motorCtrY, MOTOR.motorCtrZ);
    spoolMount.rotation.z = dirSign > 0 ? -Math.PI / 2 : Math.PI / 2;
    parentGroup.add(spoolMount);

    const spoolGroup = spool.clone();
    spoolMount.add(spoolGroup);

    // Exact 4-pin JST-PH contact points in winchGroup local coords (1B, 1A, 2A, 2B along Z)
    const plugX = dirSign * (MOTOR.frontFaceInX - MOTOR.bodyLen + 5.5);
    const plugY = MOTOR.motorCtrY + MOTOR.bodyW / 2 + 5.2;
    const jstPinsLocal = [-4.5, -1.5, 1.5, 4.5].map(oz => new THREE.Vector3(plugX, plugY, oz));

    return { spoolGroup, jstPinsLocal };
  }

  const upperJstWorldById = {};
  const lowerJstWorldById = {};

  for (const c of CORNERS) {
    // === A. UPPER 4-WIRE SYSTEM (Vertical corner post outer ±Y face -> Top Y-rail clips -> Upper eyelets) ===
    const clipMesh = new THREE.Mesh(wireGuideGeom, mats.petgOrange);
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

    const dirSign = -(c.sx * c.sy); // always points INWARD toward X=0!
    const winchGroup = new THREE.Group();
    winchGroup.position.set(c.sx * RAIL_CTR_X, c.sy * OUTER_FACE_Y, MOTOR.upperWinchZ);
    winchGroup.rotation.z = c.sy > 0 ? 0 : Math.PI;
    robotRoot.add(winchGroup);

    const { spoolGroup, jstPinsLocal } = populateVerticalWinch(winchGroup, dirSign, c.id);
    winchGroup.updateMatrix();
    upperJstWorldById[c.id] = jstPinsLocal.map(v => v.clone().applyMatrix4(winchGroup.matrix));

    const spoolTangent = new THREE.Vector3(
      c.sx * (RAIL_CTR_X - SPOOL_DRUM_CTR_X),
      c.sy * (OUTER_FACE_Y + MOTOR.motorCtrY - MOTOR.spoolDrumR),
      MOTOR.upperWinchZ
    );

    const cable = new DynamicCableMesh(c, .58, mats);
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

    // === B. LOWER 4-WIRE SYSTEM (Vertical corner post outer ±X face -> Bottom Y-rail clips -> Lower eyelets) ===
    const lowerClipY = 208.0;
    const lowerClipMesh = new THREE.Mesh(wireGuideGeom, mats.petgOrange);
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

    const lowerDirSign = c.sx * c.sy; // always points INWARD toward Y=0 on ±X face!
    const lowerId = `M${5 + lowerWinches.length}`;
    const lowerWinchGroup = new THREE.Group();
    lowerWinchGroup.position.set(c.sx * OUTER_FACE_X, c.sy * RAIL_CTR_Y, MOTOR.lowerWinchZ);
    lowerWinchGroup.rotation.z = c.sx > 0 ? -Math.PI / 2 : Math.PI / 2;
    lowerSystemGroup.add(lowerWinchGroup);

    const { spoolGroup: lowerSpoolGroup, jstPinsLocal: loJstLocal } = populateVerticalWinch(lowerWinchGroup, lowerDirSign, lowerId);
    lowerWinchGroup.updateMatrix();
    lowerJstWorldById[lowerId] = loJstLocal.map(v => v.clone().applyMatrix4(lowerWinchGroup.matrix));

    const lowerSpoolTangent = new THREE.Vector3(
      c.sx * (OUTER_FACE_X + MOTOR.motorCtrY - MOTOR.spoolDrumR),
      c.sy * (RAIL_CTR_Y - SPOOL_DRUM_CTR_X),
      MOTOR.lowerWinchZ - MOTOR.spoolDrumR
    );

    const lowerCable = new DynamicCableMesh(c, .56, mats);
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
  // 3B. Mounted 2-Channel Driver PCBs (IMG_20261216_192057.jpg) & 4-Wire Harnesses
  //     Bolted onto the open vertical 3030 corner posts above the motor zone!
  // -------------------------------------------------------------------------
  function mountDriverBoardAndWiring(parent, sx, syAnchor, boardZ, title, nearId, farId, nearPins, farPins) {
    const isRight = sx > 0;
    const isFront = syAnchor < 0;
    // On +X face, +X_pcb points along +Y (so front post is at -24); on -X face, +X_pcb points along -Y (front post is at +24)
    const postSide = (isRight ? 1 : -1) * (isFront ? -1 : 1);
    const leftId = postSide < 0 ? nearId : farId;
    const rightId = postSide < 0 ? farId : nearId;
    const pcb = buildDriverPCB(mats, title, leftId, rightId, postSide);

    const basis = isRight
      ? new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0))
      : new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0));
    pcb.group.quaternion.setFromRotationMatrix(basis);
    pcb.group.position.set(sx * OUTER_FACE_X, syAnchor * (RAIL_CTR_Y - 24.0), boardZ);
    parent.add(pcb.group);
    pcb.group.updateMatrix();

    const toWorld = (v) => v.clone().applyMatrix4(pcb.group.matrix);
    const leftW = pcb.headerLeftPins.map(toWorld);
    const rightW = pcb.headerRightPins.map(toWorld);
    const nearHeader = postSide < 0 ? leftW : rightW;
    const farHeader = postSide < 0 ? rightW : leftW;

    // 12V power leads (white +12V & dark-blue GND matching IMG_20261216_192057.jpg) tucked behind the corner post
    const pPos = toWorld(pcb.powerPos);
    const pGnd = toWorld(pcb.powerGnd);
    const pxPost = sx * (OUTER_FACE_X + 3.0);
    const pyEdge = syAnchor * (OUTER_FACE_Y + 4.0);
    parent.add(cord([
      [pPos.x, pPos.y, pPos.z],
      [pPos.x + sx * 3, pPos.y, pPos.z + 16],
      [pxPost, pyEdge, boardZ + 48],
      [pxPost - sx * 2, pyEdge + syAnchor * 2, boardZ],
      [pxPost - sx * 2, pyEdge + syAnchor * 2, 160],
      [pxPost - sx * 2, pyEdge + syAnchor * 2, 14],
    ], 1.05, mats.powerWhite, 26));
    parent.add(cord([
      [pGnd.x, pGnd.y, pGnd.z],
      [pGnd.x + sx * 3, pGnd.y, pGnd.z + 16],
      [pxPost + sx * 2.4, pyEdge + syAnchor * 1.5, boardZ + 46],
      [pxPost + sx * 0.6, pyEdge + syAnchor * 3.5, boardZ],
      [pxPost + sx * 0.6, pyEdge + syAnchor * 3.5, 160],
      [pxPost + sx * 0.6, pyEdge + syAnchor * 3.5, 14],
    ], 1.05, mats.powerBlue, 26));

    // Near 4-wire motor harness (drops neatly down the outer vertical post corner into near motor JST!)
    const nearMid = [
      new THREE.Vector3(nearHeader[1].x + sx * 6, nearHeader[1].y, nearHeader[1].z + 14),
      new THREE.Vector3(sx * (OUTER_FACE_X + 12), syAnchor * (OUTER_FACE_Y + 10), boardZ + 12),
      new THREE.Vector3(sx * (OUTER_FACE_X + 10), syAnchor * (OUTER_FACE_Y + 14), 178),
      new THREE.Vector3(sx * (OUTER_FACE_X + 8), syAnchor * (OUTER_FACE_Y + 44), 124),
    ];
    addFourWireMotorHarness(parent, nearHeader, nearPins, nearMid, new THREE.Vector3(sx * 0.4, 0, 0.9), mats);

    // Far 4-wire motor harness (drops cleanly down to bottom ±X 3030 rail T-slot, runs along the bottom rail, then up into far motor JST!)
    const yFarSign = -syAnchor;
    const farMid = [
      new THREE.Vector3(farHeader[1].x + sx * 6, farHeader[1].y, farHeader[1].z + 14),
      new THREE.Vector3(sx * (OUTER_FACE_X + 10), syAnchor * 195, boardZ - 4),
      new THREE.Vector3(sx * (OUTER_FACE_X + 6), syAnchor * 192, 130),
      new THREE.Vector3(sx * (OUTER_FACE_X + 5), syAnchor * 185, 28),
      new THREE.Vector3(sx * (OUTER_FACE_X + 4), syAnchor * 60, 18),
      new THREE.Vector3(sx * (OUTER_FACE_X + 4), yFarSign * 100, 18),
      new THREE.Vector3(sx * (OUTER_FACE_X + 5), yFarSign * 235, 24),
      new THREE.Vector3(sx * (OUTER_FACE_X + 8), yFarSign * (OUTER_FACE_Y + 14), 66),
      new THREE.Vector3(sx * (OUTER_FACE_X + 6), yFarSign * (OUTER_FACE_Y + 46), 92),
    ];
    addFourWireMotorHarness(parent, farHeader, farPins, farMid, new THREE.Vector3(0, 0, 1), mats);

    // Small 3030 cable-routing clips holding the 4-wire harness neatly against the bottom rail & corner posts
    for (const [cy, cz] of [[syAnchor * 110, 18], [yFarSign * 110, 18], [syAnchor * 265, 178]]) {
      const clip = new THREE.Mesh(new THREE.BoxGeometry(5.5, 12.0, 10.5), mats.petgDark);
      clip.position.set(sx * (OUTER_FACE_X + 2.5), cy, cz);
      clip.castShadow = true;
      parent.add(clip);
    }
  }

  // Primary 4-wire robot build: 2 soldered 2-channel PCBs mounted on the front ±X vertical posts
  mountDriverBoardAndWiring(robotRoot,  1, -1, 248.0, 'PCB-R · M1 + M2', 'M1', 'M2', upperJstWorldById.M1, upperJstWorldById.M2);
  mountDriverBoardAndWiring(robotRoot, -1, -1, 248.0, 'PCB-L · M3 + M4', 'M3', 'M4', upperJstWorldById.M3, upperJstWorldById.M4);

  // Additional 2 PCBs on the rear ±X vertical posts when 8-wire mode is toggled ON
  mountDriverBoardAndWiring(lowerSystemGroup,  1,  1, 248.0, 'PCB-R2 · M6 + M5', 'M6', 'M5', lowerJstWorldById.M6, lowerJstWorldById.M5);
  mountDriverBoardAndWiring(lowerSystemGroup, -1,  1, 248.0, 'PCB-L2 · M8 + M7', 'M8', 'M7', lowerJstWorldById.M8, lowerJstWorldById.M7);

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
    robotDirty = true;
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
      w.cable.update(w.pts, _quat);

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
      lw.cable.update(lw.pts, _quat);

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

  // Double-click a physical part to examine it. Pick visible geometry only:
  // disabled lower drives must not intercept a click in 4-wire mode.
  let focus = null;
  const picker = new THREE.Raycaster();
  controls.addEventListener('start', () => { focus = null; });
  renderer.domElement.addEventListener('dblclick', e => {
    const box = renderer.domElement.getBoundingClientRect();
    picker.setFromCamera({
      x: (e.clientX - box.left) * 2 / box.width - 1,
      y: 1 - (e.clientY - box.top) * 2 / box.height,
    }, camera);
    const parts = [];
    robotRoot.traverseVisible(obj => {
      if (obj.isMesh && obj.parent !== floorMarker) parts.push(obj);
    });
    const hit = picker.intersectObjects(parts, false)[0];
    if (!hit || controls.getDistance() < .65 / Math.min(1, camera.aspect)) {
      focus = { target: DEFAULT_TARGET, position: DEFAULT_CAM_POS };
    } else {
      const offset = camera.position.clone().sub(hit.point);
      const phone = eeModel.getObjectById(hit.object.id);
      offset.setLength(phone ? Math.max(.36, .54 / camera.aspect) : Math.max(.25, .245 / camera.aspect));
      focus = { target: hit.point, position: offset.add(hit.point) };
    }
  });

  function resetAll() {
    focus = null;
    state.homing = true;
    state.leveling = false;
    state.limitReason = '';
    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_TARGET);
    controls.update();
  }

  function setLowerEnabled(enabled) {
    lowerEnabled = Boolean(enabled);
    robotDirty = true;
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
      if (!e.repeat) setLowerEnabled(!lowerEnabled);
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
    focus = null;
    const atHome = camera.position.distanceTo(DEFAULT_CAM_POS) < 0.001 && controls.target.distanceTo(DEFAULT_TARGET) < 0.001;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    frameCamera();
    controls.maxDistance = Math.max(3.6, DEFAULT_CAM_POS.distanceTo(DEFAULT_TARGET) * 1.6);
    if (atHome) {
      camera.position.copy(DEFAULT_CAM_POS);
      controls.target.copy(DEFAULT_TARGET);
    }
    viewDirty = true;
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

    if (focus) {
      const amount = 1 - Math.exp(-10 * dt);
      controls.target.lerp(focus.target, amount);
      camera.position.lerp(focus.position, amount);
      if (camera.position.distanceTo(focus.position) < .0005) {
        controls.target.copy(focus.target);
        camera.position.copy(focus.position);
        focus = null;
      }
      viewDirty = true;
    }
    controls.update();
    if (viewDirty || robotDirty) {
      studio.render(eeGroup, lowerEnabled, robotDirty);
      viewDirty = robotDirty = false;
    }
  }

  // Default to 4-wire mode (4 vertical-post motors + 2 soldered PCBs + 4-wire harnesses); toggle 8W with B or ?mode=8w
  const urlParams = new URLSearchParams(window.location.search);
  setLowerEnabled(urlParams.get('mode') === '8w');
  if (urlParams.get('cam') === 'pcb') {
    // Close-up on right-side mounted driver PCB + vertical-post M1 cradle + 4-wire harness
    controls.target.set(0.285, 0.195, 0.240);
    camera.position.set(0.560, 0.250, 0.365);
    controls.update();
    viewDirty = true;
  } else if (urlParams.get('cam') === 'side') {
    // Full right-side view showcasing PCB-R + both M1 & M2 4-wire harnesses along the frame
    controls.target.set(0.260, 0.185, 0.010);
    camera.position.set(0.920, 0.300, 0.210);
    controls.update();
    viewDirty = true;
  }

  requestAnimationFrame(animate);
}

init().catch((err) => {
  console.error('CDPR Simulation failed to initialize:', err);
});
