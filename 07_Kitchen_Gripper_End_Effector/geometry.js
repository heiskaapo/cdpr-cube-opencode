// Parametric Three.js geometry builder for CDPR 05 · Compact 8-Cable Kitchen Gripper
// Exact millimeter-matched to design.py (Three.js Y-up: CAD X->X, CAD Z->Y, CAD Y->-Z)

(function (global) {
  'use strict';

  const P = {
    lugX: 46, lugY: 62, lugZ: 5, eyeletD: 4,
    deckW: 104, deckL: 136, deckT: 14,
    servoY: 28, servoW: 25.4, servoL: 46.0, servoH: 35.5,
    pinionR: 11.0, pinionZ: -22.0,
    camY: -34.0, camZ: 1.0, camPitchDeg: 22.0,
    jawCy: 4.0, jawThick: 10.5, jawYSpan: 32.0,
    cradleDepth: 5.0, keyZTop: -46.0, keyZBot: -70.0,
    keyDepth: 3.5, keyMouthY: 16.0, keyBackY: 9.0,
    sClosed: 0.2, sTool: 13.0, sTinCan: 36.6, sTunaCan: 41.6, sOpen: 46.0,
    tunaOD: 83.0, tunaChimeOD: 85.5, tunaH: 40.0,
    tinOD: 73.0, tinChimeOD: 75.0, tinH: 110.0,
    dockFloorT: 5.0, dockW: 96.0, dockL: 118.0,
    hookW: 46.0, latchW: 26.0, dockYokeZ: 45.8,
  };

  function cadToThree(x, y, z) {
    return new THREE.Vector3(x, z, -y);
  }

  function createMaterials() {
    return {
      deck: new THREE.MeshStandardMaterial({ color: 0x344654, roughness: 0.46, metalness: 0.22 }),
      deckGhost: new THREE.MeshStandardMaterial({ color: 0x344654, roughness: 0.35, metalness: 0.1, transparent: true, opacity: 0.20, depthWrite: false }),
      jaw: new THREE.MeshStandardMaterial({ color: 0x266a94, roughness: 0.42, metalness: 0.12 }),
      jawGhost: new THREE.MeshStandardMaterial({ color: 0x266a94, roughness: 0.30, metalness: 0.1, transparent: true, opacity: 0.24, depthWrite: false }),
      pinion: new THREE.MeshStandardMaterial({ color: 0xe38b2c, roughness: 0.42, metalness: 0.10 }),
      servo: new THREE.MeshStandardMaterial({ color: 0x23282e, roughness: 0.45, metalness: 0.25 }),
      pcb: new THREE.MeshStandardMaterial({ color: 0x195c3c, roughness: 0.48, metalness: 0.12 }),
      lens: new THREE.MeshStandardMaterial({ color: 0x1482bd, roughness: 0.12, metalness: 0.65 }),
      steel: new THREE.MeshStandardMaterial({ color: 0xc9d3db, roughness: 0.24, metalness: 0.82 }),
      darkSteel: new THREE.MeshStandardMaterial({ color: 0x566470, roughness: 0.36, metalness: 0.72 }),
      coupler: new THREE.MeshStandardMaterial({ color: 0xd96b2b, roughness: 0.42, metalness: 0.08 }),
      dock: new THREE.MeshStandardMaterial({ color: 0x4c606b, roughness: 0.50, metalness: 0.12 }),
      dockGhost: new THREE.MeshStandardMaterial({ color: 0x4c606b, roughness: 0.40, metalness: 0.1, transparent: true, opacity: 0.24, depthWrite: false }),
      latch: new THREE.MeshStandardMaterial({ color: 0xe38b2c, roughness: 0.45, metalness: 0.08 }),
      riser: new THREE.MeshStandardMaterial({ color: 0x2f8574, roughness: 0.46, metalness: 0.10 }),
      cableUpper: new THREE.MeshStandardMaterial({ color: 0x25a56a, roughness: 0.4, metalness: 0.1 }),
      cableLower: new THREE.MeshStandardMaterial({ color: 0x2f87b8, roughness: 0.4, metalness: 0.1 }),
      canTin: new THREE.MeshStandardMaterial({ color: 0xd5dde3, roughness: 0.26, metalness: 0.80 }),
      canLabel: new THREE.MeshStandardMaterial({ color: 0x1d5584, roughness: 0.55, metalness: 0.08 }),
      canLabelTin: new THREE.MeshStandardMaterial({ color: 0xb64232, roughness: 0.55, metalness: 0.08 }),
      canInside: new THREE.MeshStandardMaterial({ color: 0xdcb49a, roughness: 0.75, metalness: 0.02 }),
      fovCone: new THREE.MeshBasicMaterial({ color: 0x1cb2e8, transparent: true, opacity: 0.10, side: THREE.DoubleSide, depthWrite: false }),
      fovEdge: new THREE.LineBasicMaterial({ color: 0x0c8fc2, transparent: true, opacity: 0.45 }),
      edgeLine: new THREE.LineBasicMaterial({ color: 0x162028, transparent: true, opacity: 0.38 }),
    };
  }

  function addEdges(mesh, edgeMat, threshold) {
    const geom = new THREE.EdgesGeometry(mesh.geometry, threshold || 24);
    mesh.add(new THREE.LineSegments(geom, edgeMat));
    return mesh;
  }

  function makeBox(w, h, d, mat, edgeMat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  function makeCyl(rTop, rBot, h, segs, mat, edgeMat) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, segs || 36), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 28);
    return m;
  }

  function extrudeCadXY(pts2d, z0, z1, mat, edgeMat) {
    const shape = new THREE.Shape();
    pts2d.forEach((p, idx) => (idx === 0 ? shape.moveTo(p[0], p[1]) : shape.lineTo(p[0], p[1])));
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false });
    geom.translate(0, 0, z0);
    geom.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  function extrudeCadYZ(ptsYZ, x0, x1, mat, edgeMat) {
    const shape = new THREE.Shape();
    ptsYZ.forEach((p, idx) => (idx === 0 ? shape.moveTo(p[0], p[1]) : shape.lineTo(p[0], p[1])));
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false });
    geom.translate(0, 0, x0);
    geom.rotateY(Math.PI / 2);
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  function extrudeCadXZ(ptsXZ, y0, y1, mat, edgeMat) {
    const shape = new THREE.Shape();
    ptsXZ.forEach((p, idx) => (idx === 0 ? shape.moveTo(-p[0], p[1]) : shape.lineTo(-p[0], p[1])));
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
    geom.translate(0, 0, y0);
    geom.rotateY(Math.PI);
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  // =========================================================================
  // 1. Compact 8-Cable CDPR Deck + STS3215 + Pinion + ESP32-CAM + 8 Cables
  // =========================================================================
  function buildCdprDeck(mats) {
    const g = new THREE.Group();
    const shell = new THREE.Group();
    g.add(shell);

    // Outer perimeter beams around open front sight-well & rear servo pocket
    const leftRail = makeBox(18, P.deckT, P.deckL, mats.deck, mats.edgeLine);
    leftRail.position.copy(cadToThree(-43, 0, 0));
    shell.add(leftRail);

    const rightRail = makeBox(18, P.deckT, P.deckL, mats.deck, mats.edgeLine);
    rightRail.position.copy(cadToThree(43, 0, 0));
    shell.add(rightRail);

    const frontBar = makeBox(68, P.deckT, 14, mats.deck, mats.edgeLine);
    frontBar.position.copy(cadToThree(0, -61, 0));
    shell.add(frontBar);

    const midBar = makeBox(68, P.deckT, 24, mats.deck, mats.edgeLine);
    midBar.position.copy(cadToThree(0, 4, 0));
    shell.add(midBar);

    const rearBar = makeBox(68, P.deckT, 10, mats.deck, mats.edgeLine);
    rearBar.position.copy(cadToThree(0, 63, 0));
    shell.add(rearBar);

    // Rear STS3215 collar sides
    [-16.2, 16.2].forEach((sx) => {
      const side = makeBox(7, 24, 52, mats.deck, mats.edgeLine);
      side.position.copy(cadToThree(sx, P.servoY + 10.5, 4));
      shell.add(side);
    });

    // Under-deck Twin Dovetail Guide Track housing
    const trackFrontWall = makeBox(P.deckW, 24, 3, mats.deck, mats.edgeLine);
    trackFrontWall.position.copy(cadToThree(0, 8, -20));
    shell.add(trackFrontWall);

    const trackMidWall = makeBox(P.deckW, 24, 16, mats.deck, mats.edgeLine);
    trackMidWall.position.copy(cadToThree(0, 28, -20));
    shell.add(trackMidWall);

    const trackRearWall = makeBox(P.deckW, 24, 3, mats.deck, mats.edgeLine);
    trackRearWall.position.copy(cadToThree(0, 48, -20));
    shell.add(trackRearWall);

    // 8 Cable Anchor Eyelets at exact (±46, ±62, ±5) mm
    const cableGroup = new THREE.Group();
    [-1, 1].forEach((sx) => {
      [-1, 1].forEach((sy) => {
        [-1, 1].forEach((sz) => {
          const lugPos = cadToThree(sx * P.lugX, sy * P.lugY, sz * P.lugZ);
          const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.7, 8, 16), mats.steel);
          ring.rotation.y = Math.PI / 2;
          ring.position.copy(lugPos);
          g.add(ring);

          // Schematic 8-cable departure line to CDPR frame corners
          const endPos = cadToThree(
            sx * (P.lugX + 95),
            sy * (P.lugY + 95),
            sz > 0 ? 115 : -85
          );
          const dir = new THREE.Vector3().subVectors(endPos, lugPos);
          const len = dir.length();
          const cable = new THREE.Mesh(
            new THREE.CylinderGeometry(0.55, 0.55, len, 8),
            sz > 0 ? mats.cableUpper : mats.cableLower
          );
          cable.position.copy(lugPos).addScaledVector(dir, 0.5);
          cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
          cableGroup.add(cable);
        });
      });
    });
    g.add(cableGroup);

    // Reference Feetech STS3215 Servo + Horn + Printed Pinion
    const hw = new THREE.Group();
    const servo = makeBox(24.8, 35.5, 45.4, mats.servo, mats.edgeLine);
    servo.position.copy(cadToThree(0, P.servoY + 10.5, 0.5));
    hw.add(servo);

    const horn = makeCyl(10, 10, 2.5, 24, mats.steel, mats.edgeLine);
    horn.position.copy(cadToThree(0, P.servoY, -17.5));
    hw.add(horn);

    // Printed 12T Spur Pinion
    const gearPts = [];
    const nT = 12, rRoot = P.pinionR - 1.8, rTip = P.pinionR + 1.6;
    for (let i = 0; i < nT; i++) {
      const a0 = (2 * Math.PI * i) / nT;
      const da = (2 * Math.PI) / (nT * 4);
      gearPts.push([rRoot * Math.cos(a0), rRoot * Math.sin(a0)]);
      gearPts.push([rTip * Math.cos(a0 + da), rTip * Math.sin(a0 + da)]);
      gearPts.push([rTip * Math.cos(a0 + 2 * da), rTip * Math.sin(a0 + 2 * da)]);
      gearPts.push([rRoot * Math.cos(a0 + 3 * da), rRoot * Math.sin(a0 + 3 * da)]);
    }
    const pinion = extrudeCadXY(gearPts, -4, 4, mats.pinion, mats.edgeLine);
    pinion.position.copy(cadToThree(0, P.servoY, P.pinionZ));
    hw.add(pinion);
    g.add(hw);

    // AI-Thinker ESP32-CAM (pitched 22 deg down-back toward jaws & fingertips!)
    const camGroup = new THREE.Group();
    camGroup.position.copy(cadToThree(0, P.camY, P.camZ));
    // Looking down (-Y in Three.js) tilted toward CAD +Y (-Z in Three.js)!
    // Standard Three.js PerspectiveCamera looks along -Z: rotate X by -(90 - 22) = -68 deg!
    const pitchRad = (P.camPitchDeg * Math.PI) / 180;
    const camCradle = makeBox(48, 5, 32, mats.deck, mats.edgeLine);
    camCradle.rotation.x = -pitchRad;
    shell.add(camCradle);
    camCradle.position.copy(cadToThree(0, P.camY, P.camZ));

    const board = makeBox(40.5, 4.5, 27.0, mats.pcb, mats.edgeLine);
    board.rotation.x = -pitchRad;
    board.position.copy(cadToThree(0, P.camY, P.camZ + 3));
    camGroup.add(board);
    board.position.set(0, 3, 0);

    const lens = makeCyl(4.2, 4.2, 4.5, 20, mats.lens, null);
    lens.rotation.x = -pitchRad;
    lens.position.set(0, -2.5, -1.0);
    camGroup.add(lens);

    // Optical Lens Node pointing down & toward jaws (CAD +Y = Three -Z, CAD -Z = Three -Y)
    const lensNode = new THREE.Object3D();
    lensNode.position.set(0, -4, -1.5);
    lensNode.rotation.x = -(Math.PI / 2 - pitchRad); // Points down-forward along (0, -cos22, -sin22)!
    camGroup.add(lensNode);

    // Translucent ESP32-CAM FOV Frustum (64 deg H x 48 deg V, 115 mm reach)
    const fovGroup = new THREE.Group();
    const dF = 115;
    const fw = Math.tan((32 * Math.PI) / 180) * dF;
    const fh = Math.tan((24 * Math.PI) / 180) * dF;
    const ap = new THREE.Vector3(0, 0, 0);
    const p1 = new THREE.Vector3(-fw, fh, -dF);
    const p2 = new THREE.Vector3(fw, fh, -dF);
    const p3 = new THREE.Vector3(fw, -fh, -dF);
    const p4 = new THREE.Vector3(-fw, -fh, -dF);
    const fGeom = new THREE.BufferGeometry();
    fGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      ap.x, ap.y, ap.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z,
      ap.x, ap.y, ap.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z,
      ap.x, ap.y, ap.z, p3.x, p3.y, p3.z, p4.x, p4.y, p4.z,
      ap.x, ap.y, ap.z, p4.x, p4.y, p4.z, p1.x, p1.y, p1.z,
    ]), 3));
    fovGroup.add(new THREE.Mesh(fGeom, mats.fovCone));
    const lGeom = new THREE.BufferGeometry();
    lGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      ap.x, ap.y, ap.z, p1.x, p1.y, p1.z, ap.x, ap.y, ap.z, p2.x, p2.y, p2.z,
      ap.x, ap.y, ap.z, p3.x, p3.y, p3.z, ap.x, ap.y, ap.z, p4.x, p4.y, p4.z,
      p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z,
      p3.x, p3.y, p3.z, p4.x, p4.y, p4.z, p4.x, p4.y, p4.z, p1.x, p1.y, p1.z,
    ]), 3));
    fovGroup.add(new THREE.LineSegments(lGeom, mats.fovEdge));
    lensNode.add(fovGroup);

    g.add(camGroup);
    return { group: g, shell, hw, pinion, camGroup, fovGroup, lensNode, cableGroup };
  }

  // =========================================================================
  // 2. Compact Downward Multi-Zone Jaw (side: +1 right/front, -1 left/rear)
  // =========================================================================
  function buildJaw(side, mats) {
    const g = new THREE.Group();
    const t = P.jawThick, c = P.cradleDepth, cy = P.jawCy;
    const xMap = (x) => side * x;
    const ord = (pts) => (side > 0 ? pts : pts.slice().reverse().map(([x, y]) => [-x, y]));
    const shells = [];

    // Dovetail slider bar
    if (side > 0) {
      const sl = extrudeCadYZ([[9.6, -15.6], [18.4, -15.6], [16.5, -30.4], [11.5, -30.4]], -18, t, mats.jaw, mats.edgeLine);
      shells.push(sl);
      const nk = makeBox(t, 5, 5.4, mats.jaw, mats.edgeLine);
      nk.position.copy(cadToThree(t / 2, 14, -32.2));
      shells.push(nk);
      const sh = makeBox(t, 4.5, P.jawYSpan, mats.jaw, mats.edgeLine);
      sh.position.copy(cadToThree(t / 2, cy, -36));
      shells.push(sh);
    } else {
      const sl = extrudeCadYZ([[37.6, -15.6], [46.4, -15.6], [44.5, -30.4], [39.5, -30.4]], -t, 18, mats.jaw, mats.edgeLine);
      shells.push(sl);
      const nk = makeBox(t, 5, 5.4, mats.jaw, mats.edgeLine);
      nk.position.copy(cadToThree(-t / 2, 42, -32.2));
      shells.push(nk);
      const tb = makeBox(t, 4.5, 58, mats.jaw, mats.edgeLine);
      tb.position.copy(cadToThree(-t / 2, 16, -36));
      shells.push(tb);
    }

    // Concave 4-point can cradle bands (above & below the recessed 6-DOF tool keyway)
    const ptsFull = [
      [0, cy - 16], [0, cy - 10], [c, cy - 4], [c, cy + 4], [0, cy + 10], [0, cy + 16], [t, cy + 16], [t, cy - 16],
    ];
    const ptsKey = [
      [0, cy - 16], [0, cy - 10], [2.5, cy - 8], [c, cy - 8], [c + P.keyDepth, cy - 4.5],
      [c + P.keyDepth, cy + 4.5], [c, cy + 8], [2.5, cy + 8], [0, cy + 10], [0, cy + 16], [t, cy + 16], [t, cy - 16],
    ];
    shells.push(extrudeCadXY(ord(ptsFull), -46, -38, mats.jaw, mats.edgeLine));
    shells.push(extrudeCadXY(ord(ptsKey), -70, -46, mats.jaw, mats.edgeLine));
    shells.push(extrudeCadXY(ord(ptsFull), -74, -70, mats.jaw, mats.edgeLine));

    // Distal Pull-Tab Pry Wedge + Positive Hook Notch (Z = -88..-74)
    const tipXZ = side > 0
      ? [[0, -74], [0, -77.5], [2.2, -77.5], [2.2, -82.5], [0.4, -82.5], [0.4, -85], [0, -88], [1.4, -88], [8.5, -74]]
      : [[-8.5, -74], [-1.4, -88], [0, -88], [-0.4, -85], [-0.4, -82.5], [-2.2, -82.5], [-2.2, -77.5], [0, -77.5], [0, -74]];
    g.add(extrudeCadXZ(tipXZ, cy - 6, cy + 6, mats.steel, mats.edgeLine));

    shells.forEach((m) => g.add(m));
    return { group: g, shells };
  }

  // =========================================================================
  // 3. Compact Universal 6-DOF Tool Coupler + Knife / Spoon / Whisk
  // =========================================================================
  function buildToolCoupler(mats) {
    const g = new THREE.Group();
    const s = P.sTool, c = P.cradleDepth, cy = P.jawCy, clr = 0.35;
    const xN = s - clr, xW = s + c - clr;
    const ptsCore = [
      [xN, cy - 14], [xN, cy - 10], [xW, cy - 4], [xW, cy + 4], [xN, cy + 10], [xN, cy + 14],
      [-xN, cy + 14], [-xN, cy + 10], [-xW, cy + 4], [-xW, cy - 4], [-xN, cy - 10], [-xN, cy - 14],
    ];
    g.add(extrudeCadXY(ptsCore, -72, -44, mats.coupler, mats.edgeLine));

    const wX0 = xW - 1, wX1 = xW, wX2 = s + c + P.keyDepth - 0.35;
    const ym = P.keyMouthY / 2 - 0.55, yb = P.keyBackY / 2 - 0.55;
    const rW = [[wX0, cy - ym], [wX1, cy - ym], [wX2, cy - yb], [wX2, cy + yb], [wX1, cy + ym], [wX0, cy + ym]];
    const lW = [[-wX2, cy - yb], [-wX1, cy - ym], [-wX0, cy - ym], [-wX0, cy + ym], [-wX1, cy + ym], [-wX2, cy + yb]];
    g.add(extrudeCadXY(rW, P.keyZBot + 0.5, P.keyZTop - 0.5, mats.coupler, mats.edgeLine));
    g.add(extrudeCadXY(lW, P.keyZBot + 0.5, P.keyZTop - 0.5, mats.coupler, mats.edgeLine));

    const boss = makeBox(14, 12, 14, mats.coupler, mats.edgeLine);
    boss.position.copy(cadToThree(0, cy, -78));
    g.add(boss);

    const bolt = makeCyl(2.0, 2.0, 17, 14, mats.steel, mats.edgeLine);
    bolt.rotation.z = Math.PI / 2;
    bolt.position.copy(cadToThree(0, cy, -79));
    g.add(bolt);
    return g;
  }

  function buildToolKnife(mats) {
    const g = new THREE.Group();
    g.add(buildToolCoupler(mats));
    const cy = P.jawCy;
    const pts = [[cy + 6, -82], [cy - 86, -96], [cy - 98, -108], [cy - 82, -116], [cy - 10, -116], [cy + 6, -96]];
    g.add(extrudeCadYZ(pts, -0.9, 0.9, mats.steel, mats.edgeLine));
    return g;
  }

  function buildToolSpoon(mats) {
    const g = new THREE.Group();
    g.add(buildToolCoupler(mats));
    const cy = P.jawCy;
    const sh = makeBox(7, 44, 4.5, mats.steel, mats.edgeLine);
    sh.position.copy(cadToThree(0, cy, -104));
    g.add(sh);
    const geom = new THREE.SphereGeometry(1, 26, 14, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
    geom.scale(15, 9, 22);
    const bMat = mats.steel.clone(); bMat.side = THREE.DoubleSide;
    const bowl = new THREE.Mesh(geom, bMat);
    bowl.position.copy(cadToThree(0, cy - 12, -126));
    bowl.castShadow = true;
    addEdges(bowl, mats.edgeLine, 35);
    g.add(bowl);
    return g;
  }

  function buildToolWhisk(mats) {
    const g = new THREE.Group();
    g.add(buildToolCoupler(mats));
    const cy = P.jawCy;
    const fer = makeCyl(6.5, 6.5, 16, 22, mats.steel, mats.edgeLine);
    fer.position.copy(cadToThree(0, cy, -91));
    g.add(fer);
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 4;
      const pts = [
        [3, -96], [14, -118], [20, -142], [13, -162], [0, -168],
        [-13, -162], [-20, -142], [-14, -118], [-3, -96],
      ].map(([u, z]) => cadToThree(u * Math.cos(ang), cy + u * Math.sin(ang), z));
      const wire = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false), 42, 0.95, 8, false), mats.steel);
      wire.castShadow = true;
      g.add(wire);
    }
    return g;
  }

  // =========================================================================
  // 4. Tuna Can & Tall Tin Can + Compact Open-Side Desk Can-Opening Dock
  // =========================================================================
  function buildCan(isTall, mats) {
    const g = new THREE.Group();
    const od = isTall ? P.tinOD : P.tunaOD;
    const chimeOD = isTall ? P.tinChimeOD : P.tunaChimeOD;
    const h = isTall ? P.tinH : P.tunaH;
    const r = od / 2, rc = chimeOD / 2;

    const body = makeCyl(r, r, h - 2.5, 44, mats.canTin, mats.edgeLine);
    body.position.set(0, (h - 2.5) / 2, 0);
    g.add(body);

    const label = makeCyl(r + 0.25, r + 0.25, h * (isTall ? 0.72 : 0.56), 44, isTall ? mats.canLabelTin : mats.canLabel, null);
    label.position.set(0, h * 0.46, 0);
    g.add(label);

    const chime = new THREE.Mesh(new THREE.TorusGeometry(rc - 1.3, 1.3, 12, 48), mats.canTin);
    chime.rotation.x = Math.PI / 2;
    chime.position.set(0, h - 1.2, 0);
    g.add(chime);

    const food = makeCyl(r - 2.5, r - 2.5, 2, 36, mats.canInside, null);
    food.position.set(0, h - 3.0, 0);
    g.add(food);

    const lidPivot = new THREE.Group();
    lidPivot.position.copy(cadToThree(0, r - 4, h - 1.0));
    g.add(lidPivot);

    const lidDisc = makeCyl(r - 3, r - 3, 1, 40, mats.canTin, mats.edgeLine);
    lidDisc.position.copy(cadToThree(0, -(r - 4), 0));
    lidPivot.add(lidDisc);

    const tabPivot = new THREE.Group();
    tabPivot.position.copy(cadToThree(0, -(r - 4) - (r - 13), 0.7));
    lidPivot.add(tabPivot);

    tabPivot.add(makeCyl(2.6, 2.6, 1.6, 16, mats.darkSteel, null));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(6.8, 1.3, 10, 28), mats.steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(cadToThree(0, 9.5, 0.3));
    tabPivot.add(ring);

    const bridge = makeBox(6.0, 1.4, 6.5, mats.steel, null);
    bridge.position.copy(cadToThree(0, 3.6, 0.3));
    tabPivot.add(bridge);

    return { group: g, lidPivot, tabPivot, height: h, radius: r };
  }

  function buildDeskDock(mats) {
    const g = new THREE.Group();
    const ft = P.dockFloorT, yz = P.dockYokeZ;
    const shells = [];

    const base = makeBox(P.dockW, ft, P.dockL, mats.dock, mats.edgeLine);
    base.position.copy(cadToThree(0, 1, ft / 2));
    shells.push(base);
    g.add(base);

    [-39, 39].forEach((sx) => {
      [-49, 51].forEach((sy) => {
        const bolt = makeCyl(3.2, 3.2, 1.5, 16, mats.darkSteel, mats.edgeLine);
        bolt.position.copy(cadToThree(sx, sy, ft + 0.75));
        g.add(bolt);
      });
    });

    // Rear centerline over-rim hold-down tower (X in [-23, +23])
    const rearPts = [[43.2, ft], [58, ft], [58, yz + 6.2], [39.2, yz + 6.2], [39.2, yz], [43.2, yz]];
    const rearTower = extrudeCadYZ(rearPts, -P.hookW / 2, P.hookW / 2, mats.dock, mats.edgeLine);
    shells.push(rearTower);
    g.add(rearTower);

    // Front centerline compliant over-rim snap-latch (animated flexure!)
    const latchPivot = new THREE.Group();
    latchPivot.position.copy(cadToThree(0, -51.5, ft));
    g.add(latchPivot);

    const lPts = [[-3.5, 0], [4, 0], [4, yz - ft - 1.5], [8.3, yz - ft], [12.3, yz - ft], [12.3, yz - ft + 2.8], [6.7, yz - ft + 6.5], [0, yz - ft + 6.5], [0, 4], [-3.5, 4]];
    latchPivot.add(extrudeCadYZ(lPts, -P.latchW / 2, P.latchW / 2, mats.latch, mats.edgeLine));

    return { group: g, shells, latchPivot };
  }

  function buildTinRiser(mats) {
    const g = new THREE.Group();
    const ft = P.dockFloorT, yzTall = ft + P.tinH + 0.8;
    const pts = [[58.4, ft + 3], [66.4, ft + 3], [66.4, yzTall + 6.5], [34, yzTall + 6.5], [34, yzTall], [58.4, yzTall]];
    g.add(extrudeCadYZ(pts, -16, 16, mats.riser, mats.edgeLine));

    const rShape = new THREE.Shape();
    rShape.absarc(0, 0, 41.6, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, 37.0, 0, Math.PI * 2, true);
    rShape.holes.push(hole);
    const rGeom = new THREE.ExtrudeGeometry(rShape, { depth: 5, bevelEnabled: false });
    rGeom.translate(0, 0, ft);
    rGeom.rotateX(-Math.PI / 2);
    const rMesh = new THREE.Mesh(rGeom, mats.riser);
    rMesh.castShadow = true;
    addEdges(rMesh, mats.edgeLine, 26);
    g.add(rMesh);
    return g;
  }

  // =========================================================================
  // Master Assembly & Kinematic Scrub Controller
  // =========================================================================
  function buildSystemScene() {
    const mats = createMaterials();
    const root = new THREE.Group();

    const dock = buildDeskDock(mats);
    root.add(dock.group);

    const riser = buildTinRiser(mats);
    riser.visible = false;
    root.add(riser);

    const tunaCan = buildCan(false, mats);
    root.add(tunaCan.group);

    const tinCan = buildCan(true, mats);
    tinCan.group.visible = false;
    root.add(tinCan.group);

    const cdprRoot = new THREE.Group();
    root.add(cdprRoot);

    const deck = buildCdprDeck(mats);
    cdprRoot.add(deck.group);

    const jawR = buildJaw(1, mats);
    const jawL = buildJaw(-1, mats);
    cdprRoot.add(jawR.group);
    cdprRoot.add(jawL.group);

    const tools = {
      knife: buildToolKnife(mats),
      spoon: buildToolSpoon(mats),
      whisk: buildToolWhisk(mats),
    };
    const toolHolder = new THREE.Group();
    Object.values(tools).forEach((t) => { t.visible = false; toolHolder.add(t); });
    root.add(toolHolder);

    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(240, 240, 2, 64),
      new THREE.MeshStandardMaterial({ color: 0xe9eff2, roughness: 0.92 })
    );
    floor.position.set(0, -1, 0);
    floor.receiveShadow = true;
    root.add(floor);

    function setTranslucent(flag) {
      deck.shell.traverse((o) => { if (o.isMesh) o.material = flag ? mats.deckGhost : mats.deck; });
      jawR.shells.forEach((m) => (m.material = flag ? mats.jawGhost : mats.jaw));
      jawL.shells.forEach((m) => (m.material = flag ? mats.jawGhost : mats.jaw));
      dock.shells.forEach((m) => (m.material = flag ? mats.dockGhost : mats.dock));
    }

    function setShowFov(flag) { deck.fovGroup.visible = flag; }
    function setShowCables(flag) { deck.cableGroup.visible = flag; }

    function getEspCamPose() {
      root.updateMatrixWorld(true);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      deck.lensNode.getWorldPosition(pos);
      deck.lensNode.getWorldQuaternion(quat);
      return { pos, quat };
    }

    function lerp(a, b, t) { return a + (b - a) * Math.max(0, Math.min(1, t)); }
    function smooth(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }

    function updatePose(mode, u, explode) {
      const isCan = (mode === 'tuna' || mode === 'tin');
      const isTall = (mode === 'tin');

      dock.group.visible = isCan;
      riser.visible = isTall;
      tunaCan.group.visible = (mode === 'tuna');
      tinCan.group.visible = (mode === 'tin');
      Object.entries(tools).forEach(([k, obj]) => { obj.visible = (k === mode); });

      cdprRoot.rotation.set(0, 0, 0);
      toolHolder.position.set(0, 0, 0);
      dock.latchPivot.rotation.set(0, 0, 0);

      let jawS = P.sOpen;
      let statusLabel = '', phaseMetric = '';

      if (isCan) {
        const can = isTall ? tinCan : tunaCan;
        const canS = isTall ? P.sTinCan : P.sTunaCan;
        const canTopZ = P.dockFloorT + can.height;
        const dockZ = isTall ? 156 : 96; // Downward tips sit cleanly above floor / inside bay

        can.lidPivot.rotation.set(0, 0, 0);
        can.tabPivot.rotation.set(0, 0, 0);

        if (u <= 0.30) {
          // Phase 1: Vertical drop-in from above into Open-Side Over-Rim Desk Dock!
          const t = smooth(u / 0.30);
          const canZ = lerp(P.dockFloorT + 56, P.dockFloorT, t);
          can.group.position.copy(cadToThree(0, 0, canZ));
          jawS = canS;
          cdprRoot.position.copy(cadToThree(0, -P.jawCy, canZ - P.dockFloorT + dockZ));
          // Front compliant over-rim latch deflects outward as can passes Z_can in [8, 42]
          const snap = (canZ > 8 && canZ < 38) ? Math.sin(((canZ - 8) / 30) * Math.PI) : 0;
          dock.latchPivot.rotation.x = snap * 0.16;
          statusLabel = 'Phase 1 · Drop Can Vertically Into Over-Rim Dock';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · Z ${canZ.toFixed(0)} mm`;
        } else if (u <= 0.50) {
          // Phase 2: Release can, lift clear, center pry tips behind pull-tab
          const t = smooth((u - 0.30) / 0.20);
          can.group.position.copy(cadToThree(0, 0, P.dockFloorT));
          jawS = lerp(canS, P.sOpen, Math.min(1, t * 2));
          const cz = lerp(dockZ, canTopZ + 92, t);
          const cy = lerp(-P.jawCy, -24, t);
          cdprRoot.position.copy(cadToThree(0, cy, cz));
          statusLabel = 'Phase 2 · Release & Position Pry-Wedge Tips';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · Z ${cz.toFixed(0)} mm`;
        } else if (u <= 0.68) {
          // Phase 3: Pry flush pull-tab up & lock ring inside distal retention notch
          const t = smooth((u - 0.50) / 0.18);
          can.group.position.copy(cadToThree(0, 0, P.dockFloorT));
          jawS = lerp(P.sOpen, 0.8, Math.min(1, t * 1.3));
          const cy = lerp(-24, -18, t);
          const cz = lerp(canTopZ + 92, canTopZ + 86, t);
          cdprRoot.position.copy(cadToThree(0, cy, cz));
          const tabLift = smooth((t - 0.3) / 0.7) * 0.78;
          can.tabPivot.rotation.x = tabLift;
          statusLabel = 'Phase 3 · Pry Tab & Lock In Hook Notch';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · Tab ${(tabLift * 57.3).toFixed(0)}°`;
        } else {
          // Phase 4: Pure vertical/back CDPR 8-cable pull peels lid open while Front+Rear hooks lock rim!
          const t = smooth((u - 0.68) / 0.32);
          can.group.position.copy(cadToThree(0, 0, P.dockFloorT));
          jawS = 0.8;
          can.tabPivot.rotation.x = 0.78;
          const peelAng = t * 1.32;
          can.lidPivot.rotation.x = -peelAng;
          const hingeY = can.radius - 4;
          const tabR = (can.radius - 4) + (can.radius - 13) - 9.5;
          const ringY = hingeY - tabR * Math.cos(peelAng);
          const ringZ = (canTopZ - 1.0) + tabR * Math.sin(peelAng) + 10;
          cdprRoot.position.copy(cadToThree(0, ringY - P.jawCy, ringZ + 80));
          statusLabel = 'Phase 4 · 8-Cable Vertical Peel (Rim Locked)';
          phaseMetric = `Peel ${(peelAng * 57.3).toFixed(0)}° · Gap ${(jawS * 2).toFixed(1)} mm`;
        }
      } else {
        const baseZ = 185;
        if (u <= 0.42) {
          const t = smooth(u / 0.42);
          jawS = lerp(P.sOpen, P.sTool, t);
          const dz = lerp(28, 0, Math.min(1, t * 1.35));
          cdprRoot.position.copy(cadToThree(0, 0, baseZ + dz));
          toolHolder.position.copy(cadToThree(0, 0, baseZ));
          statusLabel = `Phase 1 · Clamp 6-DOF Keyway Onto ${mode.toUpperCase()}`;
          phaseMetric = `Jaw Gap ${(jawS * 2).toFixed(1)} mm · Lock ${(t * 100).toFixed(0)}%`;
        } else {
          const t = (u - 0.42) / 0.58;
          jawS = P.sTool;
          let dx = 0, dy = 0, dz = 0;
          if (mode === 'knife') {
            const cyc = t * Math.PI * 2;
            dy = Math.sin(cyc) * 26;
            dz = -Math.max(0, Math.sin(cyc - 0.4)) * 18;
            statusLabel = 'Phase 2 · Zero-Tilt CDPR Knife Slicing';
            phaseMetric = `Stroke ${dy.toFixed(0)} mm · Z ${(baseZ + dz).toFixed(0)} mm`;
          } else if (mode === 'spoon') {
            const cyc = t * Math.PI * 2;
            dx = Math.sin(cyc) * 20; dy = Math.cos(cyc) * 16; dz = Math.sin(cyc * 2) * 8;
            statusLabel = 'Phase 2 · CDPR Spoon Stirring Orbit';
            phaseMetric = `X ${dx.toFixed(0)} mm · Y ${dy.toFixed(0)} mm`;
          } else {
            const cyc = t * Math.PI * 4;
            dx = Math.cos(cyc) * 20; dy = Math.sin(cyc) * 20;
            statusLabel = 'Phase 2 · CDPR Orbital Whisking (0° Yaw Slip)';
            phaseMetric = `Orbit ${(t * 720).toFixed(0)}° · R 20 mm`;
          }
          cdprRoot.position.copy(cadToThree(dx, dy, baseZ + dz));
          toolHolder.position.copy(cdprRoot.position);
        }
      }

      jawR.group.position.set(jawS + explode * 32, -explode * 16, 0);
      jawL.group.position.set(-(jawS + explode * 32), -explode * 16, 0);
      deck.pinion.rotation.y = -(jawS / P.pinionR);

      if (explode > 0.001) {
        deck.shell.position.set(0, explode * 24, 0);
        deck.hw.position.set(0, explode * 44, 0);
        deck.camGroup.position.copy(cadToThree(0, P.camY - explode * 18, P.camZ + explode * 36));
        if (isCan) {
          const can = isTall ? tinCan : tunaCan;
          can.group.position.y += explode * 22;
          cdprRoot.position.y += explode * 42;
        } else {
          toolHolder.position.y -= explode * 44;
        }
      } else {
        deck.shell.position.set(0, 0, 0);
        deck.hw.position.set(0, 0, 0);
        deck.camGroup.position.copy(cadToThree(0, P.camY, P.camZ));
      }

      return { statusLabel, phaseMetric };
    }

    return { root, updatePose, setTranslucent, setShowFov, setShowCables, getEspCamPose, P };
  }

  global.CompactCdprCAD = { buildSystemScene, P };
})(window);
