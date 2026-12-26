// Parametric Three.js geometry builder for CDPR 05 · Minimal-Part 100%-Printed Kitchen Gripper
// Exact millimeter-matched to design.py (5 core printed parts + 3 monolithic 1-piece printed tools)

(function (global) {
  'use strict';

  const P = {
    lugX: 46, lugY: 62, lugZ: 5, eyeletD: 4,
    deckW: 104, deckL: 136, deckT: 14,
    servoY: 28, servoW: 25.4, servoL: 46.0, servoH: 35.5,
    gearM: 2.5, gearZ: 10, pinionR: 12.5, pinionZ: -22.0,
    camY: -34.0, camZ: 1.0, camPitchDeg: 22.0,
    jawCy: 4.0, jawThick: 10.5, jawYSpan: 32.0,
    cradleDepth: 5.0, keyZTop: -46.0, keyZBot: -70.0,
    keyDepth: 3.5, keyMouthY: 16.0, keyBackY: 9.0,
    sClosed: 0.2, sTool: 13.0, sTinCan: 36.6, sTunaCan: 41.6, sOpen: 46.0,
    tunaOD: 83.0, tunaChimeOD: 85.5, tunaH: 40.0,
    tinOD: 73.0, tinChimeOD: 75.0, tinH: 110.0,
    pestoOD: 66.0, pestoNeckID: 44.0, pestoH: 92.0,
    dockFloorT: 5.5, tinFloorZ: 3.0, dockW: 96.0, dockL: 122.0,
    hookW: 44.0, latchW: 24.0, tunaHookZ: 46.3, tinHookZ: 113.8,
  };

  function cadToThree(x, y, z) {
    return new THREE.Vector3(x, z, -y);
  }

  function createMaterials() {
    return {
      deck: new THREE.MeshStandardMaterial({ color: 0x344654, roughness: 0.46, metalness: 0.14 }),
      deckGhost: new THREE.MeshStandardMaterial({ color: 0x344654, roughness: 0.35, metalness: 0.08, transparent: true, opacity: 0.20, depthWrite: false }),
      jaw: new THREE.MeshStandardMaterial({ color: 0x266a94, roughness: 0.42, metalness: 0.08 }),
      jawGhost: new THREE.MeshStandardMaterial({ color: 0x266a94, roughness: 0.30, metalness: 0.06, transparent: true, opacity: 0.24, depthWrite: false }),
      pinion: new THREE.MeshStandardMaterial({ color: 0xe38b2c, roughness: 0.44, metalness: 0.06 }),
      servo: new THREE.MeshStandardMaterial({ color: 0x23282e, roughness: 0.45, metalness: 0.25 }),
      pcb: new THREE.MeshStandardMaterial({ color: 0x195c3c, roughness: 0.48, metalness: 0.12 }),
      lens: new THREE.MeshStandardMaterial({ color: 0x1482bd, roughness: 0.12, metalness: 0.65 }),
      steel: new THREE.MeshStandardMaterial({ color: 0xc9d3db, roughness: 0.24, metalness: 0.80 }),
      darkSteel: new THREE.MeshStandardMaterial({ color: 0x566470, roughness: 0.36, metalness: 0.70 }),
      printedTool: new THREE.MeshStandardMaterial({ color: 0xd96b2b, roughness: 0.44, metalness: 0.05 }),
      dock: new THREE.MeshStandardMaterial({ color: 0x4c606b, roughness: 0.50, metalness: 0.08 }),
      dockGhost: new THREE.MeshStandardMaterial({ color: 0x4c606b, roughness: 0.40, metalness: 0.06, transparent: true, opacity: 0.24, depthWrite: false }),
      cableUpper: new THREE.MeshStandardMaterial({ color: 0x25a56a, roughness: 0.4, metalness: 0.1 }),
      cableLower: new THREE.MeshStandardMaterial({ color: 0x2f87b8, roughness: 0.4, metalness: 0.1 }),
      canTin: new THREE.MeshStandardMaterial({ color: 0xd5dde3, roughness: 0.26, metalness: 0.80 }),
      canLabel: new THREE.MeshStandardMaterial({ color: 0x1d5584, roughness: 0.55, metalness: 0.08 }),
      canLabelTin: new THREE.MeshStandardMaterial({ color: 0xb64232, roughness: 0.55, metalness: 0.08 }),
      canInside: new THREE.MeshStandardMaterial({ color: 0xdcb49a, roughness: 0.75, metalness: 0.02 }),
      jarGlass: new THREE.MeshStandardMaterial({ color: 0xdcf0eb, roughness: 0.14, metalness: 0.08, transparent: true, opacity: 0.34, depthWrite: false }),
      pestoFill: new THREE.MeshStandardMaterial({ color: 0x4a7a34, roughness: 0.72, metalness: 0.04 }),
      fovCone: new THREE.MeshBasicMaterial({ color: 0x1cb2e8, transparent: true, opacity: 0.10, side: THREE.DoubleSide, depthWrite: false }),
      fovEdge: new THREE.LineBasicMaterial({ color: 0x0c8fc2, transparent: true, opacity: 0.45 }),
      edgeLine: new THREE.LineBasicMaterial({ color: 0x162028, transparent: true, opacity: 0.38 }),
    };
  }

  function addEdges(mesh, edgeMat, threshold) {
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, threshold || 24), edgeMat));
    return mesh;
  }

  function makeBox(w, h, d, mat, edgeMat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true; m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  function makeCyl(rTop, rBot, h, segs, mat, edgeMat) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, segs || 36), mat);
    m.castShadow = true; m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 28);
    return m;
  }

  function extrudeCadXY(pts2d, z0, z1, mat, edgeMat) {
    const shape = new THREE.Shape();
    pts2d.forEach((p, idx) => (idx === 0 ? shape.moveTo(p[0], p[1]) : shape.lineTo(p[0], p[1])));
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false });
    geom.translate(0, 0, z0); geom.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true; m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  function extrudeCadYZ(ptsYZ, x0, x1, mat, edgeMat) {
    const shape = new THREE.Shape();
    ptsYZ.forEach((p, idx) => (idx === 0 ? shape.moveTo(p[0], p[1]) : shape.lineTo(p[0], p[1])));
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false });
    geom.translate(0, 0, x0); geom.rotateY(Math.PI / 2);
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true; m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  function extrudeCadXZ(ptsXZ, y0, y1, mat, edgeMat) {
    const shape = new THREE.Shape();
    ptsXZ.forEach((p, idx) => (idx === 0 ? shape.moveTo(-p[0], p[1]) : shape.lineTo(-p[0], p[1])));
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
    geom.translate(0, 0, y0); geom.rotateY(Math.PI);
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = true; m.receiveShadow = true;
    if (edgeMat) addEdges(m, edgeMat, 22);
    return m;
  }

  // =========================================================================
  // Part 1 & 2: 1-Piece CDPR Deck + Pinion + Reference Electronics
  // =========================================================================
  function buildCdprDeck(mats) {
    const g = new THREE.Group();
    const shell = new THREE.Group();
    g.add(shell);

    const addPart = (mesh, x, y, z) => { mesh.position.copy(cadToThree(x, y, z)); shell.add(mesh); };
    addPart(makeBox(18, P.deckT, P.deckL, mats.deck, mats.edgeLine), -43, 0, 0);
    addPart(makeBox(18, P.deckT, P.deckL, mats.deck, mats.edgeLine), 43, 0, 0);
    addPart(makeBox(68, P.deckT, 14, mats.deck, mats.edgeLine), 0, -61, 0);
    addPart(makeBox(68, P.deckT, 24, mats.deck, mats.edgeLine), 0, 4, 0);
    addPart(makeBox(68, P.deckT, 10, mats.deck, mats.edgeLine), 0, 63, 0);
    [-16.2, 16.2].forEach((sx) => addPart(makeBox(7, 24, 52, mats.deck, mats.edgeLine), sx, P.servoY + 10.5, 4));
    // Under-deck C-dovetail front & rear guide rails (open center bay shows meshing M2.5 pinion + dual racks!)
    addPart(makeBox(P.deckW, 24, 3.4, mats.deck, mats.edgeLine), 0, 3.7, -20);
    addPart(makeBox(P.deckW, 24, 3.4, mats.deck, mats.edgeLine), 0, 52.3, -20);
    addPart(makeBox(P.deckW, 2.6, 8.6, mats.deck, mats.edgeLine), 0, 6.3, -32);
    addPart(makeBox(P.deckW, 2.6, 8.6, mats.deck, mats.edgeLine), 0, 49.7, -32);

    // 8 High-Load 100%-Printed Corner Bollard Tie-Offs at exact (±46, ±62, ±5) mm (NO metal rings/inserts!)
    const cableGroup = new THREE.Group();
    [-1, 1].forEach((sx) => [-1, 1].forEach((sy) => {
      // Reinforced printed PETG corner bollard boss + dual vertical cable bores
      const boss = makeCyl(7.5, 7.5, P.deckT, 24, mats.deck, mats.edgeLine);
      boss.position.copy(cadToThree(sx * P.lugX, sy * P.lugY, 0));
      shell.add(boss);

      // Visual bore caps showing the exit fairlead + inner bollard tie-off hole (pure printed PETG!)
      [0, -sy * 6.8].forEach((dy) => {
        const hole = makeCyl(1.75, 1.75, P.deckT + 0.5, 14, mats.servo, null);
        hole.position.copy(cadToThree(sx * P.lugX, sy * P.lugY + dy, 0));
        g.add(hole);
      });

      [-1, 1].forEach((sz) => {
        const lugPos = cadToThree(sx * P.lugX, sy * P.lugY, sz * P.lugZ);
        // Printed cable wrap loop + departure line straight out of the chamfered fairlead bore
        const wrap = new THREE.Mesh(
          new THREE.CylinderGeometry(0.65, 0.65, 6.8, 8),
          sz > 0 ? mats.cableUpper : mats.cableLower
        );
        wrap.rotation.x = Math.PI / 2;
        wrap.position.copy(cadToThree(sx * P.lugX, sy * P.lugY - sy * 3.4, sz * (P.deckT / 2 + 0.4)));
        cableGroup.add(wrap);

        const endPos = cadToThree(sx * (P.lugX + 95), sy * (P.lugY + 95), sz > 0 ? 115 : -85);
        const dir = new THREE.Vector3().subVectors(endPos, lugPos);
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, dir.length(), 8), sz > 0 ? mats.cableUpper : mats.cableLower);
        cable.position.copy(lugPos).addScaledVector(dir, 0.5);
        cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        cableGroup.add(cable);
      });
    }));
    g.add(cableGroup);

    const hw = new THREE.Group();
    const servo = makeBox(24.8, 35.5, 45.4, mats.servo, mats.edgeLine);
    servo.position.copy(cadToThree(0, P.servoY + 10.5, 0.5)); hw.add(servo);
    const horn = makeCyl(10, 10, 2.5, 24, mats.steel, mats.edgeLine);
    horn.position.copy(cadToThree(0, P.servoY, -17.5)); hw.add(horn);

    // Exact M2.5 10T Spur Pinion (valley centered at +-90 deg so s=0 meshes with rack peaks!)
    const gearPts = [], nT = P.gearZ, rp = P.pinionR, rRoot = rp - 2.85, rTip = rp + 2.00;
    const step = (2 * Math.PI) / nT;
    for (let i = 0; i < nT; i++) {
      const am = -Math.PI / 2 + (i + 0.5) * step;
      gearPts.push(
        [rRoot * Math.cos(am - 0.30 * step), rRoot * Math.sin(am - 0.30 * step)],
        [rTip * Math.cos(am - 0.13 * step), rTip * Math.sin(am - 0.13 * step)],
        [rTip * Math.cos(am + 0.13 * step), rTip * Math.sin(am + 0.13 * step)],
        [rRoot * Math.cos(am + 0.30 * step), rRoot * Math.sin(am + 0.30 * step)]
      );
    }
    const pinion = extrudeCadXY(gearPts, -4, 4, mats.pinion, mats.edgeLine);
    pinion.position.copy(cadToThree(0, P.servoY, P.pinionZ)); hw.add(pinion);
    g.add(hw);

    const camGroup = new THREE.Group();
    camGroup.position.copy(cadToThree(0, P.camY, P.camZ));
    const pitchRad = (P.camPitchDeg * Math.PI) / 180;
    const camCradle = makeBox(48, 5.5, 32, mats.deck, mats.edgeLine);
    camCradle.rotation.x = -pitchRad; camCradle.position.copy(cadToThree(0, P.camY, P.camZ)); shell.add(camCradle);

    const board = makeBox(40.5, 4.5, 27.0, mats.pcb, mats.edgeLine);
    board.rotation.x = -pitchRad; board.position.set(0, 3, 0); camGroup.add(board);

    const lens = makeCyl(4.2, 4.2, 4.5, 20, mats.lens, null);
    lens.rotation.x = -pitchRad; lens.position.set(0, -2.5, -1.0); camGroup.add(lens);

    const lensNode = new THREE.Object3D();
    lensNode.position.set(0, -4, -1.5);
    lensNode.rotation.x = -(Math.PI / 2 - pitchRad);
    camGroup.add(lensNode);

    const fovGroup = new THREE.Group();
    const dF = 125, fw = Math.tan((32 * Math.PI) / 180) * dF, fh = Math.tan((24 * Math.PI) / 180) * dF;
    const ap = new THREE.Vector3(0, 0, 0), p1 = new THREE.Vector3(-fw, fh, -dF), p2 = new THREE.Vector3(fw, fh, -dF),
      p3 = new THREE.Vector3(fw, -fh, -dF), p4 = new THREE.Vector3(-fw, -fh, -dF);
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
  // Parts 3 & 4: 1-Piece Printed Jaws (Integrated Printed Pry-Wedge Tips)
  // =========================================================================
  function buildRackStrip(xMin, xMax, sideSign, mat, edgeMat) {
    const pitch = Math.PI * P.gearM;
    const yBack = sideSign > 0 ? 10.5 : 45.5;
    const yRoot = sideSign > 0 ? 12.8 : 43.2;
    const yTip = sideSign > 0 ? 17.4 : 38.6;
    const k0 = Math.ceil((xMin + 2.2) / pitch);
    const k1 = Math.floor((xMax - 2.2) / pitch);
    let pts = [[xMin, yBack], [xMin, yRoot]];
    for (let k = k0; k <= k1; k++) {
      const xc = k * pitch;
      pts.push([xc - 0.25 * pitch, yRoot], [xc - 0.11 * pitch, yTip], [xc + 0.11 * pitch, yTip], [xc + 0.25 * pitch, yRoot]);
    }
    pts.push([xMax, yRoot], [xMax, yBack]);
    if (sideSign < 0) pts = pts.reverse();
    return extrudeCadXY(pts, P.pinionZ - 4, P.pinionZ + 4, mat, edgeMat);
  }

  function buildJaw(side, mats) {
    const g = new THREE.Group();
    const t = P.jawThick, c = P.cradleDepth, cy = P.jawCy;
    const ord = (pts) => (side > 0 ? pts : pts.slice().reverse().map(([x, y]) => [-x, y]));
    const shells = [];

    if (side > 0) {
      shells.push(extrudeCadYZ([[5.9, -15.8], [13.2, -15.8], [13.2, -30.2], [8.9, -30.2], [5.9, -27.2]], -50, t, mats.jaw, mats.edgeLine));
      g.add(buildRackStrip(-50, t - 0.5, +1, mats.jaw, mats.edgeLine));
      const nk = makeBox(t, 6.0, 4.4, mats.jaw, mats.edgeLine); nk.position.copy(cadToThree(t / 2, 14.8, -32.5)); shells.push(nk);
      const sh = makeBox(t, 4.5, P.jawYSpan + 6, mats.jaw, mats.edgeLine); sh.position.copy(cadToThree(t / 2, cy, -36.5)); shells.push(sh);
    } else {
      shells.push(extrudeCadYZ([[42.8, -15.8], [50.1, -15.8], [50.1, -27.2], [47.1, -30.2], [42.8, -30.2]], -t, 50, mats.jaw, mats.edgeLine));
      g.add(buildRackStrip(-t + 0.5, 50, -1, mats.jaw, mats.edgeLine));
      const nk = makeBox(t, 6.0, 4.4, mats.jaw, mats.edgeLine); nk.position.copy(cadToThree(-t / 2, 41.2, -32.5)); shells.push(nk);
      const tb = makeBox(t, 4.5, 56, mats.jaw, mats.edgeLine); tb.position.copy(cadToThree(-t / 2, 15.5, -36.5)); shells.push(tb);
    }

    const ptsFull = [[0, cy - 16], [0, cy - 10], [c, cy - 4], [c, cy + 4], [0, cy + 10], [0, cy + 16], [t, cy + 16], [t, cy - 16]];
    const ptsKey = [
      [0, cy - 16], [0, cy - 10], [2.5, cy - 8], [c, cy - 8], [c + P.keyDepth, cy - 4.5],
      [c + P.keyDepth, cy + 4.5], [c, cy + 8], [2.5, cy + 8], [0, cy + 10], [0, cy + 16], [t, cy + 16], [t, cy - 16],
    ];
    shells.push(extrudeCadXY(ord(ptsFull), -46, -38, mats.jaw, mats.edgeLine));
    shells.push(extrudeCadXY(ord(ptsKey), -70, -46, mats.jaw, mats.edgeLine));
    shells.push(extrudeCadXY(ord(ptsFull), -74, -70, mats.jaw, mats.edgeLine));

    // 100%-printed integrated pry-wedge tip (same blue PETG part!)
    const tipXZ = side > 0
      ? [[0, -74], [0, -77.5], [2.2, -77.5], [2.2, -82.5], [0.4, -82.5], [0.4, -85], [0, -88], [1.6, -88], [8.8, -74]]
      : [[-8.8, -74], [-1.6, -88], [0, -88], [-0.4, -85], [-0.4, -82.5], [-2.2, -82.5], [-2.2, -77.5], [0, -77.5], [0, -74]];
    shells.push(extrudeCadXZ(tipXZ, cy - 6, cy + 6, mats.jaw, mats.edgeLine));

    shells.forEach((m) => g.add(m));
    return { group: g, shells };
  }

  // =========================================================================
  // Part 5: 1-Piece Monolithic Dual-Tier Desk Can & Jar Dock
  // =========================================================================
  function buildDualDock(mats) {
    const g = new THREE.Group();
    const ft = P.dockFloorT, yt = P.tunaHookZ, ytin = P.tinHookZ;
    const shells = [];

    const base = makeBox(P.dockW, ft, P.dockL, mats.dock, mats.edgeLine);
    base.position.copy(cadToThree(0, 2, ft / 2));
    shells.push(base); g.add(base);

    // Concentric Ø73 inner floor recess ring visual indicator
    const recessRing = new THREE.Mesh(new THREE.RingGeometry(37.2, 42.0, 44), mats.dock);
    recessRing.rotation.x = -Math.PI / 2;
    recessRing.position.set(0, ft + 0.15, 0);
    g.add(recessRing);

    [-39, 39].forEach((sx) => [-49, 53].forEach((sy) => {
      const hole = makeCyl(2.4, 2.4, 0.8, 14, mats.darkSteel, null);
      hole.position.copy(cadToThree(sx, sy, ft + 0.3)); g.add(hole);
    }));

    // Monolithic Dual-Height Rear Centerline Tower (lower tuna hook + upper tall-tin hook!)
    const rearPts = [
      [43.2, ft], [60, ft], [60, ytin + 6.5], [34, ytin + 6.5], [34, ytin],
      [48, ytin], [48, yt + 6], [39.2, yt + 6], [39.2, yt], [43.2, yt],
    ];
    const rearTower = extrudeCadYZ(rearPts, -P.hookW / 2, P.hookW / 2, mats.dock, mats.edgeLine);
    shells.push(rearTower); g.add(rearTower);

    // Integrated Front Compliant Over-Rim Snap-Latch (monolithic part of dock!)
    const latchPivot = new THREE.Group();
    latchPivot.position.copy(cadToThree(0, -51.5, ft));
    g.add(latchPivot);
    const lPts = [
      [-4, 0], [3.7, 0], [3.7, yt - ft - 1.5], [8.3, yt - ft], [12.3, yt - ft],
      [12.3, yt - ft + 2.8], [6.7, yt - ft + 6.5], [0, yt - ft + 6.5], [0, 4], [-4, 4],
    ];
    const latchMesh = extrudeCadYZ(lPts, -P.latchW / 2, P.latchW / 2, mats.dock, mats.edgeLine);
    shells.push(latchMesh); latchPivot.add(latchMesh);

    return { group: g, shells, latchPivot };
  }

  // =========================================================================
  // Parts 6, 7 & 8: 100%-Printed 1-Piece Tools (Zero Metal / Zero Fasteners)
  // =========================================================================
  function buildCouplerCore(mats) {
    const g = new THREE.Group();
    const s = P.sTool, c = P.cradleDepth, cy = P.jawCy, clr = 0.35;
    const xN = s - clr, xW = s + c - clr;
    const ptsCore = [
      [xN, cy - 14], [xN, cy - 10], [xW, cy - 4], [xW, cy + 4], [xN, cy + 10], [xN, cy + 14],
      [-xN, cy + 14], [-xN, cy + 10], [-xW, cy + 4], [-xW, cy - 4], [-xN, cy - 10], [-xN, cy - 14],
    ];
    g.add(extrudeCadXY(ptsCore, -72, -44, mats.printedTool, mats.edgeLine));
    const wX0 = xW - 1, wX1 = xW, wX2 = s + c + P.keyDepth - 0.35;
    const ym = P.keyMouthY / 2 - 0.55, yb = P.keyBackY / 2 - 0.55;
    const rW = [[wX0, cy - ym], [wX1, cy - ym], [wX2, cy - yb], [wX2, cy + yb], [wX1, cy + ym], [wX0, cy + ym]];
    const lW = [[-wX2, cy - yb], [-wX1, cy - ym], [-wX0, cy - ym], [-wX0, cy + ym], [-wX1, cy + ym], [-wX2, cy + yb]];
    g.add(extrudeCadXY(rW, P.keyZBot + 0.5, P.keyZTop - 0.5, mats.printedTool, mats.edgeLine));
    g.add(extrudeCadXY(lW, P.keyZBot + 0.5, P.keyZTop - 0.5, mats.printedTool, mats.edgeLine));
    return g;
  }

  function buildJarSpoon(mats) {
    const g = new THREE.Group();
    g.add(buildCouplerCore(mats));
    const cy = P.jawCy;
    const nk = makeBox(11, 14, 10, mats.printedTool, mats.edgeLine); nk.position.copy(cadToThree(0, cy, -77.5)); g.add(nk);
    const stem = makeBox(6.4, 96, 4.4, mats.printedTool, mats.edgeLine); stem.position.copy(cadToThree(0, cy, -130)); g.add(stem);
    const rib = makeBox(2.8, 94, 3.6, mats.printedTool, mats.edgeLine); rib.position.copy(cadToThree(0, cy + 2.4, -130)); g.add(rib);

    // Narrow 22 mm wide x 34 mm tall concave vertical-dip jar scoop bowl!
    const bGeom = new THREE.SphereGeometry(1, 24, 16, 0, Math.PI, 0, Math.PI);
    bGeom.scale(11.0, 17.0, 8.5);
    const bMat = mats.printedTool.clone(); bMat.side = THREE.DoubleSide;
    const bowl = new THREE.Mesh(bGeom, bMat);
    bowl.rotation.y = Math.PI; // Open concave face toward front (-Y = Three +Z)
    bowl.position.copy(cadToThree(0, cy - 2.0, -189));
    bowl.castShadow = true;
    addEdges(bowl, mats.edgeLine, 35);
    g.add(bowl);
    return g;
  }

  function buildSerratedKnife(mats) {
    const g = new THREE.Group();
    g.add(buildCouplerCore(mats));
    const cy = P.jawCy;
    const nk = makeBox(10, 12, 14, mats.printedTool, mats.edgeLine); nk.position.copy(cadToThree(0, cy, -77)); g.add(nk);
    const spPts = [[cy + 6, -80], [cy - 86, -94], [cy - 92, -101], [cy - 82, -102], [cy + 6, -90]];
    g.add(extrudeCadYZ(spPts, -2.0, 2.0, mats.printedTool, mats.edgeLine));
    // Scalloped serrated printed blade profile
    const blPts = [[cy + 6, -84], [cy - 88, -96], [cy - 96, -107], [cy - 80, -116]];
    for (let i = 6; i >= 0; i--) {
      const ny = (cy - 14) - i * 9.5;
      blPts.push([ny - 2.4, -116], [ny, -113.4], [ny + 2.4, -116]);
    }
    blPts.push([cy - 6, -116], [cy + 6, -96]);
    g.add(extrudeCadYZ(blPts, -1.1, 1.1, mats.printedTool, mats.edgeLine));
    return g;
  }

  function buildPrintedWhisk(mats) {
    const g = new THREE.Group();
    g.add(buildCouplerCore(mats));
    const cy = P.jawCy;
    const col = makeCyl(7.5, 7.5, 20, 20, mats.printedTool, mats.edgeLine); col.position.copy(cadToThree(0, cy, -81)); g.add(col);
    const cap = makeCyl(4, 4, 4, 16, mats.printedTool, mats.edgeLine); cap.position.copy(cadToThree(0, cy, -162)); g.add(cap);
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 4;
      const pts = [
        [3.6, -89], [14, -112], [19, -136], [12, -156], [0, -162],
        [-12, -156], [-19, -136], [-14, -112], [-3.6, -89],
      ].map(([u, z]) => cadToThree(u * Math.cos(ang), cy + u * Math.sin(ang), z));
      const tine = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false), 42, 1.6, 8, false), mats.printedTool);
      tine.castShadow = true;
      g.add(tine);
    }
    return g;
  }

  // =========================================================================
  // Reference Containers (Tuna Can, Tall Tin Can, Finnish 190 g Pesto Glass Jar)
  // =========================================================================
  function buildCan(isTall, mats) {
    const g = new THREE.Group();
    const od = isTall ? P.tinOD : P.tunaOD, chimeOD = isTall ? P.tinChimeOD : P.tunaChimeOD, h = isTall ? P.tinH : P.tunaH;
    const r = od / 2, rc = chimeOD / 2;
    const body = makeCyl(r, r, h - 2.5, 44, mats.canTin, mats.edgeLine); body.position.set(0, (h - 2.5) / 2, 0); g.add(body);
    const label = makeCyl(r + 0.25, r + 0.25, h * (isTall ? 0.72 : 0.56), 44, isTall ? mats.canLabelTin : mats.canLabel, null);
    label.position.set(0, h * 0.46, 0); g.add(label);
    const chime = new THREE.Mesh(new THREE.TorusGeometry(rc - 1.3, 1.3, 12, 48), mats.canTin);
    chime.rotation.x = Math.PI / 2; chime.position.set(0, h - 1.2, 0); g.add(chime);
    const food = makeCyl(r - 2.5, r - 2.5, 2, 36, mats.canInside, null); food.position.set(0, h - 3.0, 0); g.add(food);

    const lidPivot = new THREE.Group(); lidPivot.position.copy(cadToThree(0, r - 4, h - 1.0)); g.add(lidPivot);
    const lidDisc = makeCyl(r - 3, r - 3, 1, 40, mats.canTin, mats.edgeLine); lidDisc.position.copy(cadToThree(0, -(r - 4), 0)); lidPivot.add(lidDisc);
    const tabPivot = new THREE.Group(); tabPivot.position.copy(cadToThree(0, -(r - 4) - (r - 13), 0.7)); lidPivot.add(tabPivot);
    tabPivot.add(makeCyl(2.6, 2.6, 1.6, 16, mats.darkSteel, null));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(6.8, 1.3, 10, 28), mats.steel);
    ring.rotation.x = Math.PI / 2; ring.position.copy(cadToThree(0, 9.5, 0.3)); tabPivot.add(ring);
    const bridge = makeBox(6.0, 1.4, 6.5, mats.steel, null); bridge.position.copy(cadToThree(0, 3.6, 0.3)); tabPivot.add(bridge);
    return { group: g, lidPivot, tabPivot, height: h, radius: r };
  }

  function buildPestoJar(mats) {
    const g = new THREE.Group();
    // Translucent Finnish 190 g Pesto Glass Jar (Ø66 body, narrow Ø44 inner mouth, H=92 mm)
    const body = makeCyl(33, 33, 74, 40, mats.jarGlass, mats.edgeLine); body.position.set(0, 37, 0); g.add(body);
    const shoulder = makeCyl(25.5, 33, 8, 40, mats.jarGlass, null); shoulder.position.set(0, 78, 0); g.add(shoulder);
    const neck = makeCyl(25.5, 25.5, 10, 40, mats.jarGlass, mats.edgeLine); neck.position.set(0, 87, 0); g.add(neck);
    // Rim highlight ring showing exact Ø44 mm inner mouth opening!
    const mouthRing = new THREE.Mesh(new THREE.TorusGeometry(23.7, 1.8, 10, 40), mats.jarGlass);
    mouthRing.rotation.x = Math.PI / 2; mouthRing.position.set(0, 92, 0); g.add(mouthRing);
    // Green pesto sauce inside bottom half of jar
    const pesto = makeCyl(29.5, 29.5, 42, 36, mats.pestoFill, null); pesto.position.set(0, 24, 0); g.add(pesto);
    return g;
  }

  // =========================================================================
  // Master Assembly & Kinematic Scrub Engine
  // =========================================================================
  function buildSystemScene() {
    const mats = createMaterials();
    const root = new THREE.Group();

    const dock = buildDualDock(mats); root.add(dock.group);
    const tunaCan = buildCan(false, mats); root.add(tunaCan.group);
    const tinCan = buildCan(true, mats); tinCan.group.visible = false; root.add(tinCan.group);
    const pestoJar = buildPestoJar(mats); pestoJar.visible = false; root.add(pestoJar);

    const cdprRoot = new THREE.Group(); root.add(cdprRoot);
    const deck = buildCdprDeck(mats); cdprRoot.add(deck.group);
    const jawR = buildJaw(1, mats); const jawL = buildJaw(-1, mats);
    cdprRoot.add(jawR.group); cdprRoot.add(jawL.group);

    const tools = {
      spoon: buildJarSpoon(mats),
      knife: buildSerratedKnife(mats),
      whisk: buildPrintedWhisk(mats),
    };
    const toolHolder = new THREE.Group();
    Object.values(tools).forEach((t) => { t.visible = false; toolHolder.add(t); });
    root.add(toolHolder);

    const floor = new THREE.Mesh(new THREE.CylinderGeometry(240, 240, 2, 64), new THREE.MeshStandardMaterial({ color: 0xe9eff2, roughness: 0.92 }));
    floor.position.set(0, -1, 0); floor.receiveShadow = true; root.add(floor);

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
      const pos = new THREE.Vector3(), quat = new THREE.Quaternion();
      deck.lensNode.getWorldPosition(pos); deck.lensNode.getWorldQuaternion(quat);
      return { pos, quat };
    }
    function lerp(a, b, t) { return a + (b - a) * Math.max(0, Math.min(1, t)); }
    function smooth(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }

    function updatePose(mode, u, explode) {
      const isCan = (mode === 'tuna' || mode === 'tin');
      const isTall = (mode === 'tin');
      const isSpoon = (mode === 'spoon');

      dock.group.visible = (isCan || isSpoon);
      tunaCan.group.visible = (mode === 'tuna');
      tinCan.group.visible = (mode === 'tin');
      pestoJar.visible = isSpoon;
      Object.entries(tools).forEach(([k, obj]) => { obj.visible = (k === mode); });

      cdprRoot.rotation.set(0, 0, 0);
      toolHolder.position.set(0, 0, 0);
      dock.latchPivot.rotation.set(0, 0, 0);

      let jawS = P.sOpen, statusLabel = '', phaseMetric = '';

      if (isCan) {
        const can = isTall ? tinCan : tunaCan;
        const canS = isTall ? P.sTinCan : P.sTunaCan;
        const baseZ = isTall ? P.tinFloorZ : P.dockFloorT;
        const canTopZ = baseZ + can.height;
        const dockZ = isTall ? 156 : 96.5;

        can.lidPivot.rotation.set(0, 0, 0); can.tabPivot.rotation.set(0, 0, 0);
        if (u <= 0.30) {
          const t = smooth(u / 0.30);
          const canZ = lerp(baseZ + 56, baseZ, t);
          can.group.position.copy(cadToThree(0, 0, canZ));
          jawS = canS;
          cdprRoot.position.copy(cadToThree(0, -P.jawCy, canZ - baseZ + dockZ));
          const snap = (!isTall && canZ > 8 && canZ < 38) ? Math.sin(((canZ - 8) / 30) * Math.PI) : 0;
          dock.latchPivot.rotation.x = snap * 0.16;
          statusLabel = 'Phase 1 · Drop Can Into 1-Piece Dual Dock';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · Z ${canZ.toFixed(0)} mm`;
        } else if (u <= 0.50) {
          const t = smooth((u - 0.30) / 0.20);
          can.group.position.copy(cadToThree(0, 0, baseZ));
          jawS = lerp(canS, P.sOpen, Math.min(1, t * 2));
          cdprRoot.position.copy(cadToThree(0, lerp(-P.jawCy, -24, t), lerp(dockZ, canTopZ + 92, t)));
          statusLabel = 'Phase 2 · Release & Align Printed Pry Tips';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm`;
        } else if (u <= 0.68) {
          const t = smooth((u - 0.50) / 0.18);
          can.group.position.copy(cadToThree(0, 0, baseZ));
          jawS = lerp(P.sOpen, 0.8, Math.min(1, t * 1.3));
          cdprRoot.position.copy(cadToThree(0, lerp(-24, -18, t), lerp(canTopZ + 92, canTopZ + 86, t)));
          const tabLift = smooth((t - 0.3) / 0.7) * 0.78;
          can.tabPivot.rotation.x = tabLift;
          statusLabel = 'Phase 3 · Pry Tab & Trap In Hook Notch';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · Tab ${(tabLift * 57.3).toFixed(0)}°`;
        } else {
          const t = smooth((u - 0.68) / 0.32);
          can.group.position.copy(cadToThree(0, 0, baseZ));
          jawS = 0.8; can.tabPivot.rotation.x = 0.78;
          const peelAng = t * 1.32; can.lidPivot.rotation.x = -peelAng;
          const hingeY = can.radius - 4, tabR = (can.radius - 4) + (can.radius - 13) - 9.5;
          const ringY = hingeY - tabR * Math.cos(peelAng), ringZ = (canTopZ - 1.0) + tabR * Math.sin(peelAng) + 10;
          cdprRoot.position.copy(cadToThree(0, ringY - P.jawCy, ringZ + 80));
          statusLabel = 'Phase 4 · 8-Cable Vertical Peel (Rim Locked)';
          phaseMetric = `Peel ${(peelAng * 57.3).toFixed(0)}° · Gap ${(jawS * 2).toFixed(1)} mm`;
        }
      } else if (isSpoon) {
        // Slim 22 mm Spoon dipping cleanly through Ø44 mm Finnish Pesto Jar mouth down to bottom!
        pestoJar.position.copy(cadToThree(0, 0, P.tinFloorZ));
        if (u <= 0.30) {
          const t = smooth(u / 0.30);
          jawS = lerp(P.sOpen, P.sTool, t);
          cdprRoot.position.copy(cadToThree(0, -P.jawCy, 305));
          toolHolder.position.copy(cdprRoot.position);
          statusLabel = 'Phase 1 · Lock 1-Piece Jar Spoon (22 mm Wide)';
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · Neck Ø44 mm`;
        } else {
          const t = (u - 0.30) / 0.70;
          jawS = P.sTool;
          // Dip down from Z=305 -> Z=216 (bowl reaches bottom of Ø44 mm pesto jar!), scoop circle, lift back out!
          const dip = Math.sin(t * Math.PI);
          const zNow = lerp(305, 216, smooth(Math.min(1, dip * 1.25)));
          const swirl = (dip > 0.75) ? Math.sin(t * Math.PI * 6) * 5.0 : 0;
          cdprRoot.position.copy(cadToThree(swirl, -P.jawCy, zNow));
          toolHolder.position.copy(cdprRoot.position);
          const bowlZ = zNow - 206;
          statusLabel = 'Phase 2 · Scoop Bottom Of Ø44 mm Pesto Jar';
          phaseMetric = `Bowl Z ${bowlZ.toFixed(0)} mm · +11 mm/side Neck Clr`;
        }
      } else {
        const baseZ = 185;
        if (u <= 0.42) {
          const t = smooth(u / 0.42);
          jawS = lerp(P.sOpen, P.sTool, t);
          cdprRoot.position.copy(cadToThree(0, 0, baseZ + lerp(28, 0, Math.min(1, t * 1.35))));
          toolHolder.position.copy(cadToThree(0, 0, baseZ));
          statusLabel = `Phase 1 · Lock 1-Piece Printed ${mode.toUpperCase()}`;
          phaseMetric = `Gap ${(jawS * 2).toFixed(1)} mm · 0 Metal Parts`;
        } else {
          const t = (u - 0.42) / 0.58;
          jawS = P.sTool;
          let dx = 0, dy = 0, dz = 0;
          if (mode === 'knife') {
            const cyc = t * Math.PI * 2;
            dy = Math.sin(cyc) * 26; dz = -Math.max(0, Math.sin(cyc - 0.4)) * 18;
            statusLabel = 'Phase 2 · Printed Serrated Knife Slice';
            phaseMetric = `Stroke ${dy.toFixed(0)} mm · Z ${(baseZ + dz).toFixed(0)} mm`;
          } else {
            const cyc = t * Math.PI * 4;
            dx = Math.cos(cyc) * 20; dy = Math.sin(cyc) * 20;
            statusLabel = 'Phase 2 · Printed 4-Tine Cage Whisk Orbit';
            phaseMetric = `Orbit ${(t * 720).toFixed(0)}° · R 20 mm`;
          }
          cdprRoot.position.copy(cadToThree(dx, dy, baseZ + dz));
          toolHolder.position.copy(cdprRoot.position);
        }
      }

      jawR.group.position.set(jawS + explode * 32, -explode * 14, 0);
      jawL.group.position.set(-(jawS + explode * 32), -explode * 14, 0);
      // CCW (+Y in Three.js = +Z in CAD) opens both jaws symmetrically by s = R_p * theta!
      deck.pinion.rotation.y = (jawS / P.pinionR);

      if (explode > 0.001) {
        deck.shell.position.set(0, explode * 24, 0);
        deck.hw.position.set(0, explode * 44, 0);
        deck.camGroup.position.copy(cadToThree(0, P.camY - explode * 18, P.camZ + explode * 36));
        if (isCan) {
          (isTall ? tinCan : tunaCan).group.position.y += explode * 22;
          cdprRoot.position.y += explode * 42;
        } else {
          toolHolder.position.y -= explode * 40;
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
