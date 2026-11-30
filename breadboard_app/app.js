'use strict';

(() => {
  const ROWS = 63;
  const COLS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const RAIL_GROUPS = [
    { id: 'L+', label: 'L+', polarity: '+' },
    { id: 'L-', label: 'L-', polarity: '-' },
    { id: 'R+', label: 'R+', polarity: '+' },
    { id: 'R-', label: 'R-', polarity: '-' },
  ];

  // World coordinate system (row 1 at bottom, row 63 at top — matching the photo)
  const PITCH = 15.5;
  const BOARD_W = 352;
  const BOARD_H = ROWS * PITCH + 58; // ~1034.5
  const BOARD_Y = 105;
  const BOARD_POS = {
    BB1: { x: 265, y: BOARD_Y, title: 'LEFT BREADBOARD — XIAO RP2040 (M3 + M4)' },
    BB2: { x: 845, y: BOARD_Y, title: 'RIGHT BREADBOARD — XIAO SAMD21 (M1 + M2)' },
  };

  // Four NEMA 17 stepper motors along the left and right edges, with 6-pin JST-PH female connectors
  // Standard bipolar NEMA 17 6-pin JST-PH pinout: 1=1A, 2=NC, 3=1B, 4=2A, 5=NC, 6=2B
  const JST_PINS = [
    { num: 1, name: '1A', active: true },
    { num: 2, name: 'NC', active: false },
    { num: 3, name: '1B', active: true },
    { num: 4, name: '2A', active: true },
    { num: 5, name: 'NC', active: false },
    { num: 6, name: '2B', active: true },
  ];

  const DEFAULT_MOTORS = [
    { id: 'M4', driverId: 'A4', label: 'M4 vasemmalla', sub: 'NEMA 17 · RP2040', side: 'left', x: 30, y: 245, w: 126, h: 136 },
    { id: 'M3', driverId: 'A3', label: 'M3 edessä', sub: 'NEMA 17 · RP2040', side: 'left', x: 30, y: 530, w: 126, h: 136 },
    { id: 'M2', driverId: 'A2', label: 'M2 takana', sub: 'NEMA 17 · SAMD21', side: 'right', x: 1306, y: 245, w: 126, h: 136 },
    { id: 'M1', driverId: 'A1', label: 'M1 oikea', sub: 'NEMA 17 · SAMD21', side: 'right', x: 1306, y: 530, w: 126, h: 136 },
  ];

  const DEFAULT_PSU = { x: 585, y: 1175, w: 308, h: 102, label: 'PSU 1 · 12V DC', voltage: '12V', currentCap: 'No Current Cap' };
  const DEFAULT_PSU_TOP = { x: 585, y: -32, w: 308, h: 102, label: 'PSU 2 · 12V DC', voltage: '12V', currentCap: 'No Current Cap' };
  const PSU_IDS = ['PSU', 'PSU_TOP'];
  const PSU_PORTS = [
    { rail: '12V', pin: 1, label: '+12V #1' },
    { rail: '12V', pin: 2, label: '+12V #2' },
    { rail: '12V', pin: 3, label: '+12V #3' },
    { rail: '12V', pin: 4, label: '+12V #4' },
    { rail: 'GND', pin: 1, label: 'GND #1' },
    { rail: 'GND', pin: 2, label: 'GND #2' },
    { rail: 'GND', pin: 3, label: 'GND #3' },
    { rail: 'GND', pin: 4, label: 'GND #4' },
  ];

  function cloneDefaultMotors() {
    return DEFAULT_MOTORS.map((m) => ({ ...m }));
  }

  function cloneDefaultPsu(psuId = 'PSU') {
    return psuId === 'PSU_TOP' ? { ...DEFAULT_PSU_TOP } : { ...DEFAULT_PSU };
  }

  function getMotors() {
    return (typeof state !== 'undefined' && state && Array.isArray(state.motors)) ? state.motors : DEFAULT_MOTORS;
  }

  function getPsu(psuId = 'PSU') {
    if (psuId === 'PSU_TOP') {
      return (typeof state !== 'undefined' && state && state.psuTop) ? state.psuTop : DEFAULT_PSU_TOP;
    }
    return (typeof state !== 'undefined' && state && state.psu) ? state.psu : DEFAULT_PSU;
  }

  function isPsuBoard(board) {
    return board === 'PSU' || board === 'PSU_TOP';
  }

  function toDisplayRow(internalRow) {
    return internalRow;
  }

  function fromDisplayRow(displayRow) {
    return displayRow;
  }

  function halfStripOf(col) {
    return COLS.indexOf(col) < 5 ? 'L' : 'R';
  }

  const WORLD_BOUNDS = { minX: 12, minY: -40, maxX: 1450, maxY: 1285 };

  const WIRE_COLORS = [
    { name: 'Red', hex: '#ef4444' },
    { name: 'Black', hex: '#1f2937' },
    { name: 'Blue', hex: '#3b82f6' },
    { name: 'Green', hex: '#22c55e' },
    { name: 'Dark Green', hex: '#166534' },
    { name: 'Yellow', hex: '#eab308' },
    { name: 'Orange', hex: '#f97316' },
    { name: 'Brown', hex: '#8b4513' },
    { name: 'White', hex: '#e5e7eb' },
    { name: 'Purple', hex: '#a855f7' },
    { name: 'Grey', hex: '#94a3b8' },
  ];

  const MODULE_DEFS = {
    xiao_samd21: {
      name: 'Seeed XIAO SAMD21',
      short: 'XIAO SAMD21',
      widthHoles: 4, // blocks 5 pins across center gap (c, d, e | f, g)
      lengthRows: 7,
      color: '#111827',
      accent: '#cbd5e1',
      ledColor: '#f59e0b',
      hasShield: true,
      pins180: {
        left: ['D7', 'D8', 'D9', 'D10', '3V3', 'GND', '5V'],
        right: ['D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'],
      },
      pins0: {
        left: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6'],
        right: ['5V', 'GND', '3V3', 'D10', 'D9', 'D8', 'D7'],
      },
    },
    xiao_rp2040: {
      name: 'Seeed XIAO RP2040',
      short: 'XIAO RP2040',
      widthHoles: 4, // blocks 5 pins across center gap (c, d, e | f, g)
      lengthRows: 7,
      color: '#0f172a',
      accent: '#10b981',
      ledColor: '#22c55e',
      hasShield: false,
      pins180: {
        left: ['D7', 'D8', 'D9', 'D10', '3V3', 'GND', '5V'],
        right: ['D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'],
      },
      pins0: {
        left: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6'],
        right: ['5V', 'GND', '3V3', 'D10', 'D9', 'D8', 'D7'],
      },
    },
    tmc2208: {
      name: 'TMC2208 StepStick',
      short: 'TMC2208',
      widthHoles: 3, // blocks 4 pins across center gap (d, e | f, g)
      lengthRows: 8,
      color: '#18181b',
      accent: '#facc15',
      pins0: {
        left: ['EN', 'MS1', 'MS2', 'PDN', 'NC', 'CLK', 'STEP', 'DIR'],
        right: ['VM', 'GND_M', '2B', '2A', '1A', '1B', 'VIO', 'GND_L'],
      },
      pins180: {
        left: ['GND_L', 'VIO', '1B', '1A', '2A', '2B', 'GND_M', 'VM'],
        right: ['DIR', 'STEP', 'CLK', 'NC', 'PDN', 'MS2', 'MS1', 'EN'],
      },
    },
    cap_bulk: {
      name: '100uF Electrolytic Cap',
      short: '100uF',
      twoPin: true,
      spanRows: 2,
      pins: ['+', '-'],
      color: '#1e3a8a',
    },
    cap_cer: {
      name: '100nF Ceramic Cap',
      short: '100nF',
      twoPin: true,
      spanRows: 1,
      pins: ['1', '2'],
      color: '#d97706',
    },
    resistor: {
      name: '10kOhm Pull-up Resistor',
      short: '10kR',
      twoPin: true,
      spanRows: 3,
      pins: ['1', '2'],
      color: '#d6b384',
    },
  };

  function railRows() {
    const rows = [];
    for (let g = 0; g < 10; g++) {
      const base = 2 + g * 6;
      for (let i = 0; i < 5; i++) rows.push(base + i);
    }
    return rows;
  }
  const RAIL_ROWS = railRows();

  function motorPinXY(motor, pinNum) {
    const pinPitch = 16;
    const startY = motor.y + motor.h / 2 - ((JST_PINS.length - 1) * pinPitch) / 2;
    const y = startY + (pinNum - 1) * pinPitch;
    const x = motor.side === 'left' ? motor.x + motor.w + 22 : motor.x - 22;
    return { x, y };
  }

  function motorPinHole(motorId, pinNum) {
    const m = getMotors().find((x) => x.id === motorId);
    const pDef = JST_PINS.find((p) => p.num === pinNum);
    return {
      board: 'MOTOR',
      motor: motorId,
      pin: pinNum,
      label: `${motorId} JST-${pinNum} (${pDef?.name || ''})`,
      ...(m ? motorPinXY(m, pinNum) : { x: 0, y: 0 }),
    };
  }

  function psuPinXY(psu, rail, pin, psuId = 'PSU') {
    const idx = rail === '12V' ? (pin - 1) : (4 + (pin - 1));
    const groupOffset = rail === 'GND' ? 28 : 0;
    const x = psu.x + 31 + idx * 31 + groupOffset;
    const y = psuId === 'PSU_TOP' ? psu.y + psu.h - 20 : psu.y + 18;
    return { x, y };
  }

  function psuPinHole(rail, pin, psuId = 'PSU') {
    const psu = getPsu(psuId);
    const prefix = psuId === 'PSU_TOP' ? 'PSU Top' : 'PSU';
    return {
      board: psuId,
      rail,
      pin,
      label: `${prefix} ${rail === '12V' ? '+12V' : 'GND'} #${pin}`,
      ...psuPinXY(psu, rail, pin, psuId),
    };
  }

  function holeToXY(hole) {
    if (!hole) return { x: 0, y: 0 };
    if (isPsuBoard(hole.board)) {
      return psuPinXY(getPsu(hole.board), hole.rail, hole.pin, hole.board);
    }
    if (hole.board === 'MOTOR') {
      const m = getMotors().find((x) => x.id === hole.motor);
      if (m) return motorPinXY(m, hole.pin);
      return { x: hole.x || 0, y: hole.y || 0 };
    }
    if (hole.board === 'EXT') {
      return { x: hole.x || 730, y: hole.y || 1180 };
    }
    const bp = BOARD_POS[hole.board];
    if (!bp) return { x: 0, y: 0 };
    const rowY = bp.y + BOARD_H - 29 - (hole.row - 1) * PITCH;

    if (hole.rail) {
      const railXMap = {
        'L+': bp.x + 22,
        'L-': bp.x + 39,
        'R-': bp.x + BOARD_W - 39,
        'R+': bp.x + BOARD_W - 22,
      };
      return { x: railXMap[hole.rail], y: rowY };
    }

    const colIdx = COLS.indexOf(hole.col);
    const trenchGap = colIdx >= 5 ? 24 : 0;
    const x = bp.x + 84 + colIdx * PITCH + trenchGap;
    return { x, y: rowY };
  }

  function holeKey(h) {
    if (!h) return '';
    if (isPsuBoard(h.board)) return `${h.board}:${h.rail}:${h.pin}`;
    if (h.board === 'MOTOR') return `MOTOR:${h.motor}:${h.pin}`;
    if (h.board === 'EXT') return `EXT:${h.id || `${h.x},${h.y}`}`;
    if (h.rail) return `${h.board}:${h.rail}:${h.row}`;
    return `${h.board}:${h.col}${h.row}`;
  }

  function formatHole(h) {
    if (!h) return '—';
    if (isPsuBoard(h.board)) {
      const prefix = h.board === 'PSU_TOP' ? 'PSU Top' : 'PSU';
      return `${prefix} ${h.rail === '12V' ? '+12V' : 'GND'} #${h.pin}`;
    }
    if (h.board === 'MOTOR') {
      const pDef = JST_PINS.find((p) => p.num === h.pin);
      return `${h.motor} JST-PH #${h.pin} (${pDef?.name || ''})`;
    }
    if (h.board === 'EXT') return h.label || `EXT (${h.id})`;
    const dispRow = toDisplayRow(h.row);
    if (h.rail) return `${h.board} ${h.rail} r${dispRow}`;
    return `${h.board} ${h.col.toUpperCase()}${dispRow}`;
  }

  function parseHoleKey(hk) {
    if (!hk || hk.startsWith('EXT:')) return null;
    const parts = hk.split(':');
    if (isPsuBoard(parts[0])) return psuPinHole(parts[1], Number(parts[2]), parts[0]);
    if (parts[0] === 'MOTOR') {
      return motorPinHole(parts[1], Number(parts[2]));
    }
    if (parts.length === 3) {
      return { board: parts[0], rail: parts[1], row: Number(parts[2]) };
    }
    const [board, cr] = parts;
    return { board, col: cr[0], row: Number(cr.slice(1)) };
  }

  function encodeHoleString(h) {
    if (!h) return '';
    if (isPsuBoard(h.board)) return `${h.board}:${h.rail}:${h.pin}`;
    if (h.board === 'MOTOR') return `MOTOR:${h.motor}:${h.pin}`;
    if (h.board === 'EXT') return `EXT:${h.label || h.id}`;
    const dispRow = toDisplayRow(h.row);
    if (h.rail) return `${h.board}:${h.rail}:${dispRow}`;
    return `${h.board}:${h.col}${dispRow}`;
  }

  function parseHoleString(str) {
    const s = String(str || '').trim();
    const mPsu = s.match(/^(PSU|PSU_TOP):(12V|GND):([1-4])$/i);
    if (mPsu) return psuPinHole(mPsu[2].toUpperCase(), Number(mPsu[3]), mPsu[1].toUpperCase());
    const mMotor = s.match(/^MOTOR:(M[1-4]):([1-6])$/i);
    if (mMotor) return motorPinHole(mMotor[1].toUpperCase(), Number(mMotor[2]));
    const mRail = s.match(/^(BB[12]):([LR][+-]):(\d{1,2})$/i);
    if (mRail) {
      const dispRow = Number(mRail[3]);
      if (dispRow >= 1 && dispRow <= ROWS) return { board: mRail[1].toUpperCase(), rail: mRail[2].toUpperCase(), row: fromDisplayRow(dispRow) };
    }
    const mHole = s.match(/^(BB[12]):([a-j])(\d{1,2})$/i);
    if (mHole) {
      const dispRow = Number(mHole[3]);
      if (dispRow >= 1 && dispRow <= ROWS) return { board: mHole[1].toUpperCase(), col: mHole[2].toLowerCase(), row: fromDisplayRow(dispRow) };
    }
    return null;
  }

  // Static breadboard holes; motor JST-PH sockets are checked dynamically so moved motors always snap accurately
  const BREADBOARD_HOLES = [];
  for (const bb of ['BB1', 'BB2']) {
    for (let r = 1; r <= ROWS; r++) {
      for (const c of COLS) {
        const h = { board: bb, col: c, row: r };
        BREADBOARD_HOLES.push({ hole: h, pt: holeToXY(h) });
      }
    }
    for (const rg of RAIL_GROUPS) {
      for (const r of RAIL_ROWS) {
        const h = { board: bb, rail: rg.id, row: r };
        BREADBOARD_HOLES.push({ hole: h, pt: holeToXY(h) });
      }
    }
  }

  function findNearestHole(wx, wy, maxDist = 14) {
    let best = null;
    let bestD2 = maxDist * maxDist;
    for (const item of BREADBOARD_HOLES) {
      const dx = item.pt.x - wx;
      const dy = item.pt.y - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = item.hole;
      }
    }
    for (const m of getMotors()) {
      for (const jp of JST_PINS) {
        if (!jp.active) continue;
        const pt = motorPinXY(m, jp.num);
        const dx = pt.x - wx;
        const dy = pt.y - wy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = motorPinHole(m.id, jp.num);
        }
      }
    }
    for (const psuId of PSU_IDS) {
      const psu = getPsu(psuId);
      for (const pp of PSU_PORTS) {
        const pt = psuPinXY(psu, pp.rail, pp.pin, psuId);
        const dx = pt.x - wx;
        const dy = pt.y - wy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = psuPinHole(pp.rail, pp.pin, psuId);
        }
      }
    }
    return best;
  }

  function collectAttachedWireEnds(mod) {
    const pinStrips = new Map(); // "BB1:L:24" -> { board, half, row, pinColIdx }
    for (const p of getModulePins(mod)) {
      if (!p.hole || p.hole.rail || p.hole.board === 'EXT' || p.hole.board === 'MOTOR' || isPsuBoard(p.hole.board)) continue;
      const half = halfStripOf(p.hole.col);
      pinStrips.set(`${p.hole.board}:${half}:${p.hole.row}`, {
        board: p.hole.board,
        half,
        row: p.hole.row,
        pinColIdx: COLS.indexOf(p.hole.col),
      });
    }
    const attached = [];
    for (const w of state.wires) {
      for (const endKey of ['from', 'to']) {
        const h = w[endKey];
        if (!h || h.rail || !h.col || (h.board !== 'BB1' && h.board !== 'BB2')) continue;
        const key = `${h.board}:${halfStripOf(h.col)}:${h.row}`;
        if (pinStrips.has(key)) {
          attached.push({
            wireId: w.id,
            endKey,
            origHole: { ...h },
          });
        }
      }
    }
    return attached;
  }

  function moveAttachedWireEnds(attachedEnds, targetBoard, dCol, dRow) {
    for (const item of attachedEnds) {
      const w = state.wires.find((x) => x.id === item.wireId);
      if (!w) continue;
      const origColIdx = COLS.indexOf(item.origHole.col);
      const origHalf = origColIdx < 5 ? 0 : 5;
      const minC = origHalf;
      const maxC = origHalf + 4;
      const newColIdx = dCol === 0 ? origColIdx : Math.max(minC, Math.min(maxC, origColIdx + dCol));
      const newRow = Math.max(1, Math.min(ROWS, item.origHole.row + dRow));
      w[item.endKey] = {
        board: targetBoard,
        col: COLS[newColIdx],
        row: newRow,
      };
    }
  }

  function getModulePins(mod) {
    const def = MODULE_DEFS[mod.type];
    if (!def) return [];
    const list = [];

    if (def.twoPin) {
      const p1 = { board: mod.board, col: mod.col, row: mod.row + def.spanRows, rail: mod.rail || null };
      const p2 = { board: mod.board, col: mod.col, row: mod.row, rail: mod.rail || null };
      list.push({ name: def.pins[0], hole: p1 });
      list.push({ name: def.pins[1], hole: p2 });
      return list;
    }

    const basePins = mod.orientation === 180 ? def.pins180 : def.pins0;
    let leftPins = [...basePins.left];
    let rightPins = [...basePins.right];
    if (mod.flipY) {
      leftPins.reverse();
      rightPins.reverse();
    }
    if (mod.flipX) {
      [leftPins, rightPins] = [rightPins, leftPins];
    }
    const leftCol = mod.col;
    const rightCol = COLS[COLS.indexOf(mod.col) + def.widthHoles];
    const len = leftPins.length;

    for (let i = 0; i < len; i++) {
      const row = mod.row + (len - 1 - i);
      list.push({ name: leftPins[i], side: 'left', index: i, hole: { board: mod.board, col: leftCol, row } });
      list.push({ name: rightPins[i], side: 'right', index: i, hole: { board: mod.board, col: rightCol, row } });
    }
    return list;
  }

  function getPinHole(modId, pinName, modules) {
    const mod = modules.find((m) => m.id === modId);
    if (!mod) return null;
    const found = getModulePins(mod).find((p) => p.name === pinName);
    return found ? { ...found.hole } : null;
  }

  function adjacentHole(hole, deltaCol) {
    if (!hole || hole.rail || hole.board === 'EXT' || hole.board === 'MOTOR') return hole;
    const idx = COLS.indexOf(hole.col) + deltaCol;
    if (idx < 0 || idx >= COLS.length) return hole;
    return { board: hole.board, col: COLS[idx], row: hole.row };
  }

  // Baseline matching the photo + firmware (left BB1 = RP2040 M3 down / M4 above; right BB2 = SAMD21 M1 down / M2 above)
  function createPhotoBaseline() {
    const modules = [
      { id: 'U2', type: 'xiao_rp2040', label: 'U2 RP2040', board: 'BB1', col: 'c', row: 8, orientation: 180, note: 'Black USB-C cable (COM7)' },
      { id: 'A3', type: 'tmc2208', label: 'M3 edessä', board: 'BB1', col: 'd', row: 24, orientation: 0, flipY: true, flipX: false, note: 'STEP=D1, DIR=D2, EN=D0' },
      { id: 'A4', type: 'tmc2208', label: 'M4 vasemmalla', board: 'BB1', col: 'd', row: 42, orientation: 0, flipY: true, flipX: false, note: 'STEP=D8, DIR=D7, EN=D9' },

      { id: 'U1', type: 'xiao_samd21', label: 'U1 SAMD21', board: 'BB2', col: 'c', row: 8, orientation: 180, note: 'White USB-C cable (COM4)' },
      { id: 'A1', type: 'tmc2208', label: 'M1 oikea', board: 'BB2', col: 'd', row: 24, orientation: 0, flipY: true, flipX: false, note: 'STEP=D2, DIR=D1, EN=D0' },
      { id: 'A2', type: 'tmc2208', label: 'M2 takana', board: 'BB2', col: 'd', row: 42, orientation: 0, flipY: true, flipX: false, note: 'STEP=D8, DIR=D7, EN=D9' },
    ];

    const pin = (mId, pName, dCol = 0) => adjacentHole(getPinHole(mId, pName, modules), dCol);

    let wId = 1;
    const wire = (from, to, color, label = '', opts = {}) => ({
      id: `W${wId++}`,
      from,
      to,
      color,
      label,
      spliced: Boolean(opts.spliced),
      motorLead: Boolean(opts.motorLead),
      curve: opts.curve ?? 18,
    });

    const wires = [
      // --- BB1: XIAO RP2040 Power & Ground ---
      wire(pin('U2', 'GND', -1), { board: 'BB1', rail: 'L-', row: 5 }, '#1f2937', 'U2 GND -> BB1 L-'),
      wire(pin('U2', '3V3', -1), { board: 'BB1', rail: 'L+', row: 11 }, '#e5e7eb', 'U2 3V3 -> BB1 L+ (VIO)', { curve: 26 }),
      wire({ board: 'BB1', rail: 'L-', row: 2 }, { board: 'BB1', rail: 'R-', row: 2 }, '#e5e7eb', 'BB1 GND bridge', { curve: 32 }),

      // --- BB1: Motor 3 (edessä, down) STEP/DIR/EN ---
      wire(pin('U2', 'D0', 2), pin('A3', 'EN', -1), '#3b82f6', 'D0 -> M3 EN', { curve: -36 }),
      wire(pin('U2', 'D1', 2), pin('A3', 'STEP', -2), '#eab308', 'D1 -> M3 STEP', { curve: 40 }),
      wire(pin('U2', 'D2', 1), pin('A3', 'DIR', -1), '#22c55e', 'D2 -> M3 DIR', { curve: 28 }),

      // --- BB1: Motor 4 (vasemmalla, above) STEP/DIR/EN ---
      wire(pin('U2', 'D9', -1), pin('A4', 'EN', -1), '#a855f7', 'D9 -> M4 EN', { curve: -44 }),
      wire(pin('U2', 'D8', -1), pin('A4', 'STEP', -1), '#3b82f6', 'D8 -> M4 STEP', { curve: -54 }),
      wire(pin('U2', 'D7', -1), pin('A4', 'DIR', -1), '#22c55e', 'D7 -> M4 DIR', { curve: -62 }),

      // --- BB1: Driver Power (VIO on L+ = 3.3V / GND / VM on R+) ---
      wire(pin('A3', 'VIO', 1), { board: 'BB1', rail: 'L+', row: 30 }, '#f97316', 'M3 VIO (3.3V from L+)', { curve: -36 }),
      wire(pin('A3', 'GND_L', 2), { board: 'BB1', rail: 'R-', row: 30 }, '#1f2937', 'M3 Logic GND'),
      wire(pin('A3', 'GND_M', 2), { board: 'BB1', rail: 'R-', row: 24 }, '#1f2937', 'M3 Motor GND'),
      wire(pin('A3', 'VM', 2), { board: 'BB1', rail: 'R+', row: 24 }, '#ef4444', 'M3 VM (12-24V)'),

      wire(pin('A4', 'VIO', 1), { board: 'BB1', rail: 'L+', row: 48 }, '#f97316', 'M4 VIO (3.3V from L+)', { curve: -36 }),
      wire(pin('A4', 'GND_L', 2), { board: 'BB1', rail: 'R-', row: 48 }, '#1f2937', 'M4 Logic GND'),
      wire(pin('A4', 'GND_M', 2), { board: 'BB1', rail: 'R-', row: 42 }, '#1f2937', 'M4 Motor GND'),
      wire(pin('A4', 'VM', 2), { board: 'BB1', rail: 'R+', row: 42 }, '#ef4444', 'M4 VM (12-24V)'),

      // --- BB2: XIAO SAMD21 Power & Ground ---
      wire(pin('U1', 'GND', -1), { board: 'BB2', rail: 'L-', row: 5 }, '#eab308', 'U1 GND -> BB2 L-'),
      wire(pin('U1', '3V3', -1), { board: 'BB2', rail: 'L+', row: 11 }, '#3b82f6', 'U1 3V3 -> BB2 L+ (VIO)', { curve: 26 }),
      wire({ board: 'BB2', rail: 'L-', row: 2 }, { board: 'BB2', rail: 'R-', row: 2 }, '#e5e7eb', 'BB2 GND bridge', { curve: 32 }),

      // --- BB2: Motor 1 (oikea, down) STEP/DIR/EN ---
      wire(pin('U1', 'D0', 2), pin('A1', 'EN', -1), '#f97316', 'D0 -> M1 EN', { curve: -36 }),
      wire(pin('U1', 'D2', 2), pin('A1', 'STEP', -2), '#ef4444', 'D2 -> M1 STEP', { curve: 40 }),
      wire(pin('U1', 'D1', 1), pin('A1', 'DIR', -1), '#3b82f6', 'D1 -> M1 DIR', { curve: 28 }),

      // --- BB2: Motor 2 (takana, above) STEP/DIR/EN ---
      wire(pin('U1', 'D9', -1), pin('A2', 'EN', -1), '#eab308', 'D9 -> M2 EN', { curve: -44 }),
      wire(pin('U1', 'D8', -1), pin('A2', 'STEP', -1), '#3b82f6', 'D8 -> M2 STEP', { curve: -54 }),
      wire(pin('U1', 'D7', -1), pin('A2', 'DIR', -1), '#e5e7eb', 'D7 -> M2 DIR', { curve: -62 }),

      // --- BB2: Driver Power (VIO on L+ = 3.3V / GND / VM on R+) ---
      wire(pin('A1', 'VIO', 1), { board: 'BB2', rail: 'L+', row: 30 }, '#f97316', 'M1 VIO (3.3V from L+)', { curve: -36 }),
      wire(pin('A1', 'GND_L', 2), { board: 'BB2', rail: 'R-', row: 30 }, '#1f2937', 'M1 Logic GND'),
      wire(pin('A1', 'GND_M', 2), { board: 'BB2', rail: 'R-', row: 24 }, '#1f2937', 'M1 Motor GND'),
      wire(pin('A1', 'VM', 2), { board: 'BB2', rail: 'R+', row: 24 }, '#ef4444', 'M1 VM'),

      wire(pin('A2', 'VIO', 1), { board: 'BB2', rail: 'L+', row: 48 }, '#f97316', 'M2 VIO (3.3V from L+)', { curve: -36 }),
      wire(pin('A2', 'GND_L', 2), { board: 'BB2', rail: 'R-', row: 48 }, '#1f2937', 'M2 Logic GND'),
      wire(pin('A2', 'GND_M', 2), { board: 'BB2', rail: 'R-', row: 42 }, '#1f2937', 'M2 Motor GND'),
      wire(pin('A2', 'VM', 2), { board: 'BB2', rail: 'R+', row: 42 }, '#ef4444', 'M2 VM'),

      // --- Cross-breadboard jumpers seen in photo ---
      wire({ board: 'BB1', rail: 'R-', row: 36 }, { board: 'BB2', rail: 'L-', row: 26 }, '#3b82f6', 'Inter-board GND jumper (thin wire)', { curve: -50 }),
      wire({ board: 'BB1', rail: 'R+', row: 58 }, { board: 'BB2', rail: 'R+', row: 58 }, '#ef4444', 'Inter-board VMOT jumper', { curve: -45 }),

      // --- Bare / hanging wires seen at bottom of photo ---
      wire({ board: 'BB1', rail: 'R-', row: 3 }, { board: 'EXT', id: 'PSU_GND', label: 'PSU GND (bare splice!)', x: 670, y: 1185 }, '#e5e7eb', 'Bare twisted/soldered splice over 3030 rail!', { spliced: true, curve: 12 }),
      wire({ board: 'BB2', rail: 'R-', row: 3 }, { board: 'EXT', id: 'DANGLE_BLUE', label: 'Blue lead off-board', x: 1320, y: 1105 }, '#3b82f6', 'Off-board blue lead', { curve: 16 }),

      // --- 4-wire Stepper Motor Cables to edge NEMA 17 6-pin JST-PH connectors (pins 1=1A, 3=1B, 4=2A, 6=2B) ---
      wire(pin('A3', '1A', 1), motorPinHole('M3', 1), '#ef4444', 'M3 1A -> JST-PH #1', { motorLead: true, curve: -28 }),
      wire(pin('A3', '1B', 1), motorPinHole('M3', 3), '#e5e7eb', 'M3 1B -> JST-PH #3', { motorLead: true, curve: -22 }),
      wire(pin('A3', '2A', 1), motorPinHole('M3', 4), '#eab308', 'M3 2A -> JST-PH #4', { motorLead: true, curve: -18 }),
      wire(pin('A3', '2B', 1), motorPinHole('M3', 6), '#1f2937', 'M3 2B -> JST-PH #6', { motorLead: true, curve: -14 }),

      wire(pin('A4', '1A', 1), motorPinHole('M4', 1), '#3b82f6', 'M4 1A -> JST-PH #1', { motorLead: true, curve: -28 }),
      wire(pin('A4', '1B', 1), motorPinHole('M4', 3), '#22c55e', 'M4 1B -> JST-PH #3', { motorLead: true, curve: -22 }),
      wire(pin('A4', '2A', 1), motorPinHole('M4', 4), '#1f2937', 'M4 2A -> JST-PH #4', { motorLead: true, curve: -18 }),
      wire(pin('A4', '2B', 1), motorPinHole('M4', 6), '#ef4444', 'M4 2B -> JST-PH #6', { motorLead: true, curve: -14 }),

      wire(pin('A1', '1A', 1), motorPinHole('M1', 1), '#3b82f6', 'M1 1A -> JST-PH #1', { motorLead: true, curve: 18 }),
      wire(pin('A1', '1B', 1), motorPinHole('M1', 3), '#22c55e', 'M1 1B -> JST-PH #3', { motorLead: true, curve: 14 }),
      wire(pin('A1', '2A', 1), motorPinHole('M1', 4), '#a855f7', 'M1 2A -> JST-PH #4', { motorLead: true, curve: 10 }),
      wire(pin('A1', '2B', 1), motorPinHole('M1', 6), '#e5e7eb', 'M1 2B -> JST-PH #6', { motorLead: true, curve: 6 }),

      wire(pin('A2', '1A', 1), motorPinHole('M2', 1), '#e5e7eb', 'M2 1A -> JST-PH #1', { motorLead: true, curve: 18 }),
      wire(pin('A2', '1B', 1), motorPinHole('M2', 3), '#f97316', 'M2 1B -> JST-PH #3', { motorLead: true, curve: 14 }),
      wire(pin('A2', '2A', 1), motorPinHole('M2', 4), '#a855f7', 'M2 2A -> JST-PH #4', { motorLead: true, curve: 10 }),
      wire(pin('A2', '2B', 1), motorPinHole('M2', 6), '#3b82f6', 'M2 2B -> JST-PH #6', { motorLead: true, curve: 6 }),
    ];

    return {
      version: 2,
      _tmcFlipYMigrated: true,
      _boardSwapMigrated: true,
      _chipWidthMigrated: true,
      preset: 'photo',
      splitRails: false,
      showRails: true,
      showLabels: true,
      motors: cloneDefaultMotors(),
      psu: cloneDefaultPsu('PSU'),
      psuTop: cloneDefaultPsu('PSU_TOP'),
      modules,
      wires,
    };
  }

  function createImprovedBaseline() {
    const base = createPhotoBaseline();
    base.preset = 'improved';
    base.wires = base.wires.filter((w) => !w.spliced && w.to?.id !== 'DANGLE_BLUE');

    const pin = (mId, pName, dCol = 0) => adjacentHole(getPinHole(mId, pName, base.modules), dCol);

    base.modules.push(
      { id: 'C3', type: 'cap_bulk', label: 'C3 100uF', board: 'BB1', col: 'j', row: 22, orientation: 0, note: 'A3 VM-GND bulk cap' },
      { id: 'C4', type: 'cap_bulk', label: 'C4 100uF', board: 'BB1', col: 'j', row: 40, orientation: 0, note: 'A4 VM-GND bulk cap' },
      { id: 'C1', type: 'cap_bulk', label: 'C1 100uF', board: 'BB2', col: 'j', row: 22, orientation: 0, note: 'A1 VM-GND bulk cap' },
      { id: 'C2', type: 'cap_bulk', label: 'C2 100uF', board: 'BB2', col: 'j', row: 40, orientation: 0, note: 'A2 VM-GND bulk cap' },
      { id: 'R3', type: 'resistor', label: 'R3 10k', board: 'BB1', col: 'a', row: 21, orientation: 0, note: 'EN pull-up to 3V3' },
      { id: 'R4', type: 'resistor', label: 'R4 10k', board: 'BB1', col: 'a', row: 39, orientation: 0, note: 'EN pull-up to 3V3' },
      { id: 'R1', type: 'resistor', label: 'R1 10k', board: 'BB2', col: 'a', row: 21, orientation: 0, note: 'EN pull-up to 3V3' },
      { id: 'R2', type: 'resistor', label: 'R2 10k', board: 'BB2', col: 'a', row: 39, orientation: 0, note: 'EN pull-up to 3V3' }
    );

    let nextId = 100;
    const w = (from, to, color, label) => ({ id: `W${nextId++}`, from, to, color, label, curve: 14 });
    const nearestRailRow = (r) => RAIL_ROWS.reduce((best, cur) => (Math.abs(cur - r) < Math.abs(best - r) ? cur : best), RAIL_ROWS[0]);

    for (const [bb, drv, rEn, cBulk] of [
      ['BB1', 'A3', 'R3', 'C3'],
      ['BB1', 'A4', 'R4', 'C4'],
      ['BB2', 'A1', 'R1', 'C1'],
      ['BB2', 'A2', 'R2', 'C2'],
    ]) {
      const rBotRow = base.modules.find((m) => m.id === rEn).row;
      const cMod = base.modules.find((m) => m.id === cBulk);
      const ms1Row = getPinHole(drv, 'MS1', base.modules).row;
      const ms2Row = getPinHole(drv, 'MS2', base.modules).row;
      base.wires.push(
        w(pin(drv, 'MS1', -1), { board: bb, rail: 'L-', row: nearestRailRow(ms1Row) }, '#1f2937', `${drv} MS1 -> GND`),
        w(pin(drv, 'MS2', -1), { board: bb, rail: 'L-', row: nearestRailRow(ms2Row) }, '#1f2937', `${drv} MS2 -> GND`),
        w({ board: bb, col: 'a', row: rBotRow }, { board: bb, rail: 'L+', row: nearestRailRow(rBotRow) }, '#f97316', `${rEn} -> 3V3`),
        w({ board: bb, col: 'j', row: cMod.row + 2 }, { board: bb, rail: 'R+', row: nearestRailRow(cMod.row + 2) }, '#ef4444', `${cBulk}+ -> VM`),
        w({ board: bb, col: 'j', row: cMod.row }, { board: bb, rail: 'R-', row: nearestRailRow(cMod.row) }, '#1f2937', `${cBulk}- -> GND`)
      );
    }

    base.wires.push(
      w({ board: 'BB1', rail: 'R+', row: 59 }, { board: 'EXT', id: 'PSU_VM', label: 'PSU +12V/24V', x: 730, y: 65 }, '#ef4444', 'PSU VMOT +'),
      w({ board: 'BB1', rail: 'R-', row: 59 }, { board: 'EXT', id: 'PSU_GND', label: 'PSU GND (Star)', x: 730, y: 90 }, '#1f2937', 'PSU GND -'),
      w({ board: 'BB2', rail: 'R-', row: 59 }, { board: 'EXT', id: 'PSU_GND', label: 'PSU GND (Star)', x: 730, y: 90 }, '#1f2937', 'BB2 Star GND')
    );

    return base;
  }

  // App State & Camera
  let state = loadInitialState();
  const undoStack = [];
  let mode = 'select'; // select | wire | pan | delete
  let activeColor = WIRE_COLORS[0].hex;
  let selection = null;
  let wireStartHole = null;
  let spaceHeld = false;
  let lastDiskSavedJson = null;
  let diskSaveInFlight = false;

  // Camera transform: screen = world * cam.zoom + (cam.x, cam.y)
  const cam = { x: 0, y: 0, zoom: 0.75 };
  let activeDrag = null; // { kind: 'pan'|'module'|'motor'|'wireEnd'|'wireCurve', ... }
  let lastMouseWorld = null;
  let currentNets = null;

  function migrateSavedState(s) {
    if (!s || !Array.isArray(s.modules)) return s;
    let changed = false;
    if (!s._tmcFlipYMigrated) {
      for (const m of s.modules) {
        if (m.type === 'tmc2208' && m.flipY === undefined) {
          m.flipY = true;
          if (m.flipX === undefined) m.flipX = false;
        }
      }
      s._tmcFlipYMigrated = true;
      changed = true;
    }
    if (!Array.isArray(s.motors) || s.motors.length === 0) {
      s.motors = cloneDefaultMotors();
      changed = true;
    }
    if (!s.psu || typeof s.psu.x !== 'number') {
      s.psu = cloneDefaultPsu('PSU');
      changed = true;
    } else {
      if (s.psu.h < 102) { s.psu.h = 102; changed = true; }
      if (s.psu.w < 308) { s.psu.w = 308; changed = true; }
      if (!s.psu.voltage) { s.psu.voltage = '12V'; changed = true; }
      if (!s.psu.currentCap) { s.psu.currentCap = 'No Current Cap'; changed = true; }
    }
    if (!s.psuTop || typeof s.psuTop.x !== 'number') {
      s.psuTop = cloneDefaultPsu('PSU_TOP');
      changed = true;
    } else {
      if (s.psuTop.h < 102) { s.psuTop.h = 102; changed = true; }
      if (s.psuTop.w < 308) { s.psuTop.w = 308; changed = true; }
      if (!s.psuTop.voltage) { s.psuTop.voltage = '12V'; changed = true; }
      if (!s.psuTop.currentCap) { s.psuTop.currentCap = 'No Current Cap'; changed = true; }
    }
    if (!s._boardSwapMigrated) {
      const modMap = {
        U1: { id: 'U2', type: 'xiao_rp2040', label: 'U2 RP2040', note: 'Black USB-C cable (COM7)' },
        U2: { id: 'U1', type: 'xiao_samd21', label: 'U1 SAMD21', note: 'White USB-C cable (COM4)' },
        A1: { id: 'A3', label: 'M3 edessä' },
        A2: { id: 'A4', label: 'M4 vasemmalla' },
        A3: { id: 'A1', label: 'M1 oikea' },
        A4: { id: 'A2', label: 'M2 takana' },
      };
      for (const m of s.modules) {
        const mapped = modMap[m.id];
        if (mapped) Object.assign(m, mapped);
      }
      const motorMap = {
        M1: { id: 'M3', driverId: 'A3', label: 'M3 edessä', sub: 'NEMA 17 · RP2040' },
        M2: { id: 'M4', driverId: 'A4', label: 'M4 vasemmalla', sub: 'NEMA 17 · RP2040' },
        M3: { id: 'M1', driverId: 'A1', label: 'M1 oikea', sub: 'NEMA 17 · SAMD21' },
        M4: { id: 'M2', driverId: 'A2', label: 'M2 takana', sub: 'NEMA 17 · SAMD21' },
      };
      for (const mot of s.motors) {
        const mapped = motorMap[mot.id];
        if (mapped) Object.assign(mot, mapped);
      }
      const swapMotor = { M1: 'M3', M3: 'M1', M2: 'M4', M4: 'M2' };
      const swapTokens = { M1: 'M3', M3: 'M1', M2: 'M4', M4: 'M2', U1: 'U2', U2: 'U1' };
      const swapText = (txt) => String(txt || '').replace(/\b(M[1-4]|U[12])\b/g, (tok) => swapTokens[tok] || tok);
      for (const w of s.wires || []) {
        for (const endKey of ['from', 'to']) {
          const end = w[endKey];
          if (end && end.board === 'MOTOR' && swapMotor[end.motor]) {
            end.motor = swapMotor[end.motor];
            if (end.label) end.label = swapText(end.label);
          }
        }
        if (w.label) w.label = swapText(w.label);
      }
      s._boardSwapMigrated = true;
      changed = true;
    }
    if (!s._chipWidthMigrated) {
      for (const m of s.modules) {
        if (m.type === 'tmc2208' && (m.col === 'a' || m.col === 'b' || m.col === 'c')) {
          m.col = 'd';
        } else if (m.type.startsWith('xiao_') && (m.col === 'a' || m.col === 'b')) {
          m.col = 'c';
        }
      }
      s._chipWidthMigrated = true;
      changed = true;
    }
    if (changed) {
      try {
        localStorage.setItem('cdpr_breadboard_state_v2', JSON.stringify(s));
      } catch {}
    }
    return s;
  }

  function loadInitialState() {
    try {
      const saved = localStorage.getItem('cdpr_breadboard_state_v2');
      if (saved) return migrateSavedState(JSON.parse(saved));
    } catch {}
    return createPhotoBaseline();
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(state));
    if (undoStack.length > 50) undoStack.shift();
  }

  function persistLocal() {
    try {
      localStorage.setItem('cdpr_breadboard_state_v2', JSON.stringify(state));
    } catch {}
  }

  function silentSaveToDisk(useBeacon = false) {
    const payload = JSON.stringify(state);
    try {
      localStorage.setItem('cdpr_breadboard_state_v2', payload);
    } catch {}
    if (payload === lastDiskSavedJson || diskSaveInFlight) return;
    if (useBeacon && navigator.sendBeacon) {
      try {
        const ok = navigator.sendBeacon('/api/layout', new Blob([payload], { type: 'application/json' }));
        if (ok) lastDiskSavedJson = payload;
      } catch {}
      return;
    }
    diskSaveInFlight = true;
    fetch('/api/layout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    })
      .then((res) => {
        if (res.ok) lastDiskSavedJson = payload;
      })
      .catch(() => {})
      .finally(() => {
        diskSaveInFlight = false;
      });
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // Camera Helpers
  function screenToWorld(clientX, clientY) {
    const rect = document.getElementById('svgViewport').getBoundingClientRect();
    return {
      x: (clientX - rect.left - cam.x) / cam.zoom,
      y: (clientY - rect.top - cam.y) / cam.zoom,
    };
  }

  function applyCamera() {
    document.getElementById('cameraGroup').setAttribute('transform', `translate(${cam.x.toFixed(2)}, ${cam.y.toFixed(2)}) scale(${cam.zoom.toFixed(4)})`);
    document.getElementById('zoomReadout').textContent = `${Math.round(cam.zoom * 100)}%`;
  }

  function fitBox(minX, minY, maxX, maxY, padPx = 36) {
    const vp = document.getElementById('svgViewport');
    const vw = vp.clientWidth || 1000;
    const vh = vp.clientHeight || 720;
    const bw = Math.max(10, maxX - minX);
    const bh = Math.max(10, maxY - minY);
    const z = Math.max(0.25, Math.min(5.0, Math.min((vw - padPx * 2) / bw, (vh - padPx * 2) / bh)));
    cam.zoom = z;
    cam.x = (vw - bw * z) / 2 - minX * z;
    cam.y = (vh - bh * z) / 2 - minY * z;
    applyCamera();
  }

  function zoomAtClient(clientX, clientY, factor) {
    const rect = document.getElementById('svgViewport').getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const wx = (sx - cam.x) / cam.zoom;
    const wy = (sy - cam.y) / cam.zoom;
    cam.zoom = Math.max(0.25, Math.min(6.0, cam.zoom * factor));
    cam.x = sx - wx * cam.zoom;
    cam.y = sy - wy * cam.zoom;
    applyCamera();
  }

  function focusTarget(target) {
    if (target === 'all') {
      let minX = WORLD_BOUNDS.minX;
      let minY = WORLD_BOUNDS.minY;
      let maxX = WORLD_BOUNDS.maxX;
      let maxY = WORLD_BOUNDS.maxY;
      for (const m of getMotors()) {
        minX = Math.min(minX, m.x - 35);
        minY = Math.min(minY, m.y - 35);
        maxX = Math.max(maxX, m.x + m.w + 45);
        maxY = Math.max(maxY, m.y + m.h + 35);
      }
      for (const psuId of PSU_IDS) {
        const psu = getPsu(psuId);
        minX = Math.min(minX, psu.x - 30);
        minY = Math.min(minY, psu.y - 30);
        maxX = Math.max(maxX, psu.x + psu.w + 30);
        maxY = Math.max(maxY, psu.y + psu.h + 30);
      }
      fitBox(minX, minY, maxX, maxY, 24);
      return;
    }
    if (isPsuBoard(target)) {
      const psu = getPsu(target);
      fitBox(psu.x - 60, psu.y - 60, psu.x + psu.w + 60, psu.y + psu.h + 60, 30);
      selection = { kind: 'psu', id: target };
      render();
      return;
    }
    if (target === 'BB1' || target === 'BB2') {
      const bp = BOARD_POS[target];
      const padLeft = target === 'BB1' ? 235 : 40;
      const padRight = target === 'BB2' ? 235 : 40;
      fitBox(bp.x - padLeft, bp.y - 30, bp.x + BOARD_W + padRight, bp.y + BOARD_H + 35, 24);
      return;
    }
    const mod = state.modules.find((m) => m.id === target);
    if (mod) {
      const pins = getModulePins(mod);
      const xs = pins.map((p) => holeToXY(p.hole).x);
      const ys = pins.map((p) => holeToXY(p.hole).y);
      fitBox(Math.min(...xs) - 110, Math.min(...ys) - 80, Math.max(...xs) + 110, Math.max(...ys) + 80, 28);
      selection = { kind: 'module', id: mod.id };
      render();
      return;
    }
    const motor = getMotors().find((m) => m.id === target);
    if (motor) {
      fitBox(motor.x - 50, motor.y - 50, motor.x + motor.w + 70, motor.y + motor.h + 50, 30);
      selection = { kind: 'motor', id: motor.id };
      render();
    }
  }

  // Union-Find Net Builder
  function buildNets() {
    const parent = new Map();
    const find = (k) => {
      if (!parent.has(k)) parent.set(k, k);
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r);
      let c = k;
      while (c !== r) {
        const nxt = parent.get(c);
        parent.set(c, r);
        c = nxt;
      }
      return r;
    };
    const union = (a, b) => {
      if (!a || !b) return;
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };

    for (const bb of ['BB1', 'BB2']) {
      for (let r = 1; r <= ROWS; r++) {
        for (let i = 1; i < 5; i++) union(`${bb}:${COLS[i - 1]}${r}`, `${bb}:${COLS[i]}${r}`);
        for (let i = 6; i < 10; i++) union(`${bb}:${COLS[i - 1]}${r}`, `${bb}:${COLS[i]}${r}`);
      }
      for (const rg of RAIL_GROUPS) {
        for (let i = 1; i < RAIL_ROWS.length; i++) {
          const rPrev = RAIL_ROWS[i - 1];
          const rCur = RAIL_ROWS[i];
          if (state.splitRails && rPrev < 32 && rCur >= 32) continue;
          union(`${bb}:${rg.id}:${rPrev}`, `${bb}:${rg.id}:${rCur}`);
        }
      }
    }

    // Two independent PSUs: each PSU's 4x +12V sockets share its own +12V bus,
    // and each PSU's 4x GND sockets share its own GND bus. They are ONLY linked if
    // wired externally (e.g. via a Dupont GND reference cable between boards/PSUs).
    for (const psuId of PSU_IDS) {
      for (let i = 2; i <= 4; i++) {
        union(`${psuId}:12V:1`, `${psuId}:12V:${i}`);
        union(`${psuId}:GND:1`, `${psuId}:GND:${i}`);
      }
    }

    for (const w of state.wires) {
      union(holeKey(w.from), holeKey(w.to));
    }

    const pinMap = new Map();
    const allPins = [];
    for (const mod of state.modules) {
      for (const p of getModulePins(mod)) {
        const hk = holeKey(p.hole);
        const root = find(hk);
        if (!pinMap.has(root)) pinMap.set(root, []);
        const entry = { modId: mod.id, modType: mod.type, modLabel: mod.label, pinName: p.name, holeKey: hk, hole: p.hole };
        pinMap.get(root).push(entry);
        allPins.push({ ...entry, root });
      }
    }
    for (const m of getMotors()) {
      for (const jp of JST_PINS) {
        if (!jp.active) continue;
        const h = motorPinHole(m.id, jp.num);
        const hk = holeKey(h);
        const root = find(hk);
        if (!pinMap.has(root)) pinMap.set(root, []);
        const entry = { modId: m.id, modType: 'motor', modLabel: m.label, pinName: `JST#${jp.num}(${jp.name})`, holeKey: hk, hole: h };
        pinMap.get(root).push(entry);
        allPins.push({ ...entry, root });
      }
    }
    for (const psuId of PSU_IDS) {
      for (const pp of PSU_PORTS) {
        const h = psuPinHole(pp.rail, pp.pin, psuId);
        const hk = holeKey(h);
        const root = find(hk);
        if (!pinMap.has(root)) pinMap.set(root, []);
        const entry = { modId: psuId, modType: 'psu', modLabel: getPsu(psuId).label, pinName: pp.label, holeKey: hk, hole: h };
        pinMap.get(root).push(entry);
        allPins.push({ ...entry, root });
      }
    }

    const netsByRoot = new Map();
    for (const k of parent.keys()) {
      const r = find(k);
      if (!netsByRoot.has(r)) netsByRoot.set(r, []);
      netsByRoot.get(r).push(k);
    }

    return { find, pinMap, allPins, netsByRoot };
  }

  function analyzeCircuit(nets) {
    const issues = [];
    const { pinMap, allPins } = nets;

    const netRootsFor = (modId, pinName) => {
      const p = allPins.find((x) => x.modId === modId && x.pinName === pinName);
      return p ? p.root : null;
    };

    const splicedWires = state.wires.filter((w) => w.spliced);
    if (splicedWires.length > 0) {
      issues.push({
        severity: 'critical',
        title: `Exposed bare wire splice (${splicedWires.length})`,
        body: `Visible hanging off the bottom of Left Breadboard over the aluminum 3030 frame. Replace with an insulated wire or screw terminal.`,
      });
    }

    const drivers = state.modules.filter((m) => m.type === 'tmc2208');
    const bulkCaps = state.modules.filter((m) => m.type === 'cap_bulk');
    for (const drv of drivers) {
      const vmRoot = netRootsFor(drv.id, 'VM');
      const gndRoot = netRootsFor(drv.id, 'GND_M');
      const hasBulk = bulkCaps.some((cap) => {
        const cp = netRootsFor(cap.id, '+');
        const cn = netRootsFor(cap.id, '-');
        return (cp === vmRoot && cn === gndRoot) || (cn === vmRoot && cp === gndRoot);
      });
      if (!hasBulk) {
        issues.push({
          severity: 'critical',
          title: `Missing 100µF bulk capacitor on ${drv.label} (${drv.id})`,
          body: `TMC2208 requires a >= 47–100 µF electrolytic capacitor across VM and GND right beside the driver.`,
        });
      }
    }

    const xiao5vRoots = new Set(state.modules.filter((m) => m.type.startsWith('xiao_')).map((m) => netRootsFor(m.id, '5V')).filter(Boolean));
    const xiao3v3Roots = new Set(state.modules.filter((m) => m.type.startsWith('xiao_')).map((m) => netRootsFor(m.id, '3V3')).filter(Boolean));
    for (const drv of drivers) {
      const vioRoot = netRootsFor(drv.id, 'VIO');
      if (xiao5vRoots.has(vioRoot)) {
        issues.push({
          severity: 'critical',
          title: `${drv.label} VIO tied to 5V`,
          body: `XIAO GPIOs are strictly 3.3V tolerant! Tie VIO to 3V3 instead of 5V.`,
        });
      } else if (!xiao3v3Roots.has(vioRoot)) {
        issues.push({
          severity: 'warning',
          title: `${drv.label} VIO not connected to XIAO 3V3`,
          body: `Verify VIO connects to the local XIAO 3.3V rail.`,
        });
      }
    }

    const gndRoots = new Set();
    for (const m of state.modules) {
      if (m.type.startsWith('xiao_')) gndRoots.add(netRootsFor(m.id, 'GND'));
      if (m.type === 'tmc2208') {
        gndRoots.add(netRootsFor(m.id, 'GND_M'));
        gndRoots.add(netRootsFor(m.id, 'GND_L'));
      }
    }
    if (gndRoots.size > 1) {
      issues.push({
        severity: 'critical',
        title: `Ground domain split (${gndRoots.size} disconnected GND nets)`,
        body: `Not all XIAO and TMC2208 GND pins share a continuous ground net.`,
      });
    }

    if (state.wires.some((w) => w.motorLead)) {
      issues.push({
        severity: 'warning',
        title: `Motor phase current routed through breadboard spring clips`,
        body: `NEMA 17 coil currents through breadboard clips risk voltage drop and hot-disconnect arcing that can blow TMC2208 outputs.`,
      });
    }

    const floatingMs = drivers.filter((drv) => {
      const c1 = (pinMap.get(netRootsFor(drv.id, 'MS1')) || []).length;
      const c2 = (pinMap.get(netRootsFor(drv.id, 'MS2')) || []).length;
      return c1 <= 1 || c2 <= 1;
    });
    if (floatingMs.length > 0) {
      issues.push({
        severity: 'info',
        title: `MS1/MS2 relying on internal pull-downs (${floatingMs.map((d) => d.id).join(', ')})`,
        body: `Firmware expects 1/8 microstepping (MS1=LOW, MS2=LOW); tie explicitly to GND.`,
      });
    }

    const resistors = state.modules.filter((m) => m.type === 'resistor');
    const hasEnPullup = drivers.some((drv) => {
      const enRoot = netRootsFor(drv.id, 'EN');
      return resistors.some((r) => netRootsFor(r.id, '1') === enRoot || netRootsFor(r.id, '2') === enRoot);
    });
    if (!hasEnPullup) {
      issues.push({
        severity: 'warning',
        title: `No 10kΩ pull-up on active-low EN pins`,
        body: `Add 10 kΩ pull-ups to 3.3V so motors stay disabled during MCU reset and USB flashing.`,
      });
    }

    const psu1HasWire = state.wires.some((w) => w.from?.board === 'PSU' || w.to?.board === 'PSU');
    const psu2HasWire = state.wires.some((w) => w.from?.board === 'PSU_TOP' || w.to?.board === 'PSU_TOP');
    if (psu1HasWire && psu2HasWire) {
      const p1Pos = nets.find('PSU:12V:1');
      const p2Pos = nets.find('PSU_TOP:12V:1');
      const p1Gnd = nets.find('PSU:GND:1');
      const p2Gnd = nets.find('PSU_TOP:GND:1');
      if (p1Pos === p2Pos) {
        issues.push({
          severity: 'critical',
          title: `2-PSU conflict: +12V rails are shorted together`,
          body: `PSU 1 and PSU 2 have their +12V outputs tied together. Remove the cross-board +12V jumper so each PSU feeds only its own breadboard.`,
        });
      }
      if (p1Gnd !== p2Gnd) {
        issues.push({
          severity: 'critical',
          title: `2-PSU ground reference missing`,
          body: `PSU 1 and PSU 2 grounds are isolated. Add a Dupont wire connecting the negative rails of both breadboards to level the signal ground reference.`,
        });
      }
      if (p1Pos !== p2Pos && p1Gnd === p2Gnd) {
        issues.push({
          severity: 'info',
          title: `2-PSU topology valid: isolated +12V, common signal GND`,
          body: `Both 12V PSUs stay isolated on +12V while sharing a common GND reference through your Dupont ground link.`,
        });
      }
    }

    issues.push({
      severity: 'warning',
      title: `Root cause candidate for COM4 / COM7 USB drops`,
      body: `Long single-wire inter-board GND/VM loops + zero VM bulk caps induce ground bounce that resets XIAO SAMD21's native USB CDC (COM4) and aborts COM7 I/O.`,
    });

    return issues;
  }

  // SVG Builder
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs = {}, parent = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (parent) parent.appendChild(el);
    return el;
  }

  function wireControlPoint(w) {
    const p1 = holeToXY(w.from);
    const p2 = holeToXY(w.to);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const curve = w.curve ?? 18;
    return {
      p1,
      p2,
      cx: (p1.x + p2.x) / 2 + nx * curve,
      cy: (p1.y + p2.y) / 2 + ny * curve,
      nx,
      ny,
    };
  }

  function render() {
    currentNets = buildNets();
    const issues = analyzeCircuit(currentNets);

    renderFrame();
    renderBoards(currentNets);
    renderMotors(currentNets);
    renderPsu(currentNets);
    renderModules(currentNets);
    renderWires(currentNets);
    renderHandles();
    renderHighlights(currentNets);
    renderAnnotations();
    renderQuickWireBar();
    renderDiagnostics(issues);
    renderNetlist(currentNets);
    renderInspector(currentNets);
    updateViewportCursor();

    document.getElementById('toggleRails').checked = state.showRails;
    document.getElementById('toggleSplitRails').checked = state.splitRails;
    document.getElementById('toggleLabels').checked = state.showLabels;
    document.getElementById('presetSelect').value = state.preset || 'photo';
  }

  function updateViewportCursor() {
    const vp = document.getElementById('svgViewport');
    vp.classList.toggle('pan-mode', mode === 'pan' || spaceHeld);
    vp.classList.toggle('wire-mode', mode === 'wire' && !spaceHeld);
    vp.classList.toggle('panning', activeDrag?.kind === 'pan');
  }

  function renderFrame() {
    const g = document.getElementById('layerFrame');
    g.innerHTML = '';
    if (!state.showRails) return;

    for (const y of [220, 490, 760, 1020]) {
      svgEl('rect', { x: 165, y, width: 1132, height: 52, rx: 4, fill: 'url(#alumPattern)', stroke: '#3d4759', 'stroke-width': 1.5, opacity: 0.72 }, g);
      svgEl('line', { x1: 165, y1: y + 26, x2: 1297, y2: y + 26, stroke: '#151922', 'stroke-width': 8 }, g);
    }
    svgEl('text', { x: 731, y: 1282, fill: '#64748b', 'font-size': 12, 'text-anchor': 'middle' }, g).textContent =
      '3030 Aluminum Extrusion Frame (conductive surface directly beneath breadboards)';
  }

  function renderMotors(nets) {
    const g = document.getElementById('layerBoards');

    for (const m of getMotors()) {
      const isSelected = selection?.kind === 'motor' && selection.id === m.id;
      const grp = svgEl('g', { class: 'motor-unit module-group', 'data-motor-id': m.id }, g);

      // NEMA 17 dark square stepper body with chamfered corners
      svgEl('rect', {
        x: m.x,
        y: m.y,
        width: m.w,
        height: m.h,
        rx: 12,
        fill: '#181c24',
        stroke: isSelected ? '#38bdf8' : '#64748b',
        'stroke-width': isSelected ? 3.2 : 2.2,
        filter: 'url(#shadow)',
      }, grp);

      grp.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        focusTarget(m.id);
      });

      grp.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || spaceHeld || mode === 'pan' || mode === 'wire' || mode === 'delete') return;
        ev.stopPropagation();
        selection = { kind: 'motor', id: m.id };
        const wPt = screenToWorld(ev.clientX, ev.clientY);
        activeDrag = {
          kind: 'motor',
          motorId: m.id,
          startW: wPt,
          origX: m.x,
          origY: m.y,
          moved: false,
        };
        render();
      });

      // Inner brushed metal flange plate
      svgEl('rect', {
        x: m.x + 10,
        y: m.y + 10,
        width: m.w - 20,
        height: m.h - 20,
        rx: 8,
        fill: '#232936',
        stroke: '#475569',
        'stroke-width': 1.2,
      }, grp);

      // 4 M3 NEMA 17 corner mounting screws
      for (const [sx, sy] of [
        [m.x + 18, m.y + 18],
        [m.x + m.w - 18, m.y + 18],
        [m.x + 18, m.y + m.h - 18],
        [m.x + m.w - 18, m.y + m.h - 18],
      ]) {
        svgEl('circle', { cx: sx, cy: sy, r: 4.5, fill: '#94a3b8', stroke: '#0f172a', 'stroke-width': 1.2 }, grp);
        svgEl('circle', { cx: sx, cy: sy, r: 2, fill: '#334155' }, grp);
      }

      // Central boss + 5mm D-shaft
      const cx = m.x + m.w / 2;
      const cy = m.y + m.h / 2;
      svgEl('circle', { cx, cy, r: 28, fill: '#2e3646', stroke: '#64748b', 'stroke-width': 1.5 }, grp);
      svgEl('circle', { cx, cy, r: 9.5, fill: '#cbd5e1', stroke: '#475569', 'stroke-width': 1.5 }, grp);
      svgEl('line', { x1: cx - 6, y1: cy - 6, x2: cx + 6, y2: cy - 6, stroke: '#475569', 'stroke-width': 1.5 }, grp);

      // Motor title & subtitle
      svgEl('text', { x: cx, y: m.y - 16, fill: '#f8fafc', 'font-size': 12.5, 'font-weight': 700, 'text-anchor': 'middle' }, grp).textContent = m.label;
      svgEl('text', { x: cx, y: m.y - 4, fill: '#94a3b8', 'font-size': 9.5, 'text-anchor': 'middle' }, grp).textContent = `${m.sub} · 6-pin JST-PH`;

      // 6-Pin JST-PH Female Connector Housing mounted on the inward edge
      const jstW = 30;
      const jstH = 104;
      const jstX = m.side === 'left' ? m.x + m.w - 2 : m.x - jstW + 2;
      const jstY = m.y + (m.h - jstH) / 2;

      // White/cream JST-PH shroud
      svgEl('rect', {
        x: jstX,
        y: jstY,
        width: jstW,
        height: jstH,
        rx: 3,
        fill: '#f5f2e6',
        stroke: '#94a3b8',
        'stroke-width': 1.6,
        filter: 'url(#shadow)',
      }, grp);

      // Polarization/keying ribs on the JST-PH housing
      const ribX = m.side === 'left' ? jstX + jstW - 4 : jstX;
      svgEl('rect', { x: ribX, y: jstY + 6, width: 4, height: 12, fill: '#cbd5e1' }, grp);
      svgEl('rect', { x: ribX, y: jstY + jstH - 18, width: 4, height: 12, fill: '#cbd5e1' }, grp);

      // Vertical "JST-PH 6P" mark on housing
      const lblX = m.side === 'left' ? jstX + 6 : jstX + jstW - 6;
      svgEl('text', {
        x: lblX,
        y: jstY + jstH / 2,
        fill: '#475569',
        'font-size': 7.2,
        'font-weight': 700,
        'text-anchor': 'middle',
        transform: `rotate(${m.side === 'left' ? -90 : 90} ${lblX} ${jstY + jstH / 2})`,
      }, grp).textContent = 'JST-PH 6P';

      // Draw all 6 female socket cavities (pins 1..6; 2 & 5 are NC)
      for (const jp of JST_PINS) {
        const pt = motorPinXY(m, jp.num);
        const h = motorPinHole(m.id, jp.num);
        const hk = holeKey(h);

        // Female receptacle cavity
        const sock = svgEl('rect', {
          x: pt.x - 5.5,
          y: pt.y - 5.5,
          width: 11,
          height: 11,
          rx: 2,
          fill: jp.active ? '#1e293b' : '#cbd5e1',
          stroke: jp.active ? '#eab308' : '#94a3b8',
          'stroke-width': jp.active ? 1.4 : 0.9,
          class: jp.active ? 'hole-hit' : '',
          'data-hole': hk,
        }, grp);

        if (jp.active) {
          // Metallic female contact clip inside cavity
          svgEl('circle', { cx: pt.x, cy: pt.y, r: 2.3, fill: '#e2e8f0', 'pointer-events': 'none' }, grp);
          sock.addEventListener('mousedown', (ev) => ev.stopPropagation());
          sock.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (spaceHeld || mode === 'pan') return;
            handleHoleClick(h, nets);
          });
          sock.addEventListener('mouseenter', (ev) => showHoleHover(h, nets, ev));
          sock.addEventListener('mouseleave', hideTooltip);
        } else {
          // Cross mark for NC cavity
          svgEl('line', { x1: pt.x - 3, y1: pt.y - 3, x2: pt.x + 3, y2: pt.y + 3, stroke: '#94a3b8', 'stroke-width': 1 }, grp);
          svgEl('line', { x1: pt.x + 3, y1: pt.y - 3, x2: pt.x - 3, y2: pt.y + 3, stroke: '#94a3b8', 'stroke-width': 1 }, grp);
        }

        // Pin number & coil label beside cavity
        if (state.showLabels) {
          const textX = m.side === 'left' ? pt.x + 10 : pt.x - 10;
          const anchor = m.side === 'left' ? 'start' : 'end';
          svgEl('text', {
            x: textX,
            y: pt.y + 3,
            fill: jp.active ? '#e2e8f0' : '#64748b',
            'font-size': 8.5,
            'font-weight': jp.active ? 700 : 500,
            'text-anchor': anchor,
            'pointer-events': 'none',
          }, grp).textContent = `${jp.num}:${jp.name}`;
        }
      }
    }
  }

  function renderPsu(nets) {
    const g = document.getElementById('layerBoards');
    const p1Pos = nets.find('PSU:12V:1');
    const p2Pos = nets.find('PSU_TOP:12V:1');
    const p1Gnd = nets.find('PSU:GND:1');
    const p2Gnd = nets.find('PSU_TOP:GND:1');
    const posShorted = p1Pos === p2Pos;
    const gndLinked = p1Gnd === p2Gnd;

    for (const psuId of PSU_IDS) {
      const psu = getPsu(psuId);
      const isTop = psuId === 'PSU_TOP';
      const isSelected = selection?.kind === 'psu' && (selection.id || 'PSU') === psuId;
      const grp = svgEl('g', { class: 'psu-unit module-group', 'data-psu': psuId }, g);
      const w = psu.w || 308;
      const h = psu.h || 102;

      svgEl('rect', {
        x: psu.x,
        y: psu.y,
        width: w,
        height: h,
        rx: 10,
        fill: '#141a24',
        stroke: isSelected ? '#38bdf8' : posShorted ? '#ef4444' : '#64748b',
        'stroke-width': isSelected ? 3 : 2,
        filter: 'url(#shadow)',
      }, grp);

      // Left +12V bus plate & Right GND bus plate (sockets face toward the breadboards)
      const plateY = isTop ? psu.y + 44 : psu.y + 6;
      const plateH = isTop ? 50 : 44;
      svgEl('rect', { x: psu.x + 10, y: plateY, width: 136, height: plateH, rx: 5, fill: 'rgba(220, 38, 38, 0.14)', stroke: posShorted ? '#f87171' : '#dc2626', 'stroke-width': posShorted ? 1.8 : 1.1 }, grp);
      svgEl('rect', { x: psu.x + 162, y: plateY, width: 136, height: plateH, rx: 5, fill: 'rgba(37, 99, 235, 0.14)', stroke: gndLinked ? '#22c55e' : '#3b82f6', 'stroke-width': 1.2 }, grp);

      const subY = isTop ? psu.y + 37 : psu.y + 63;
      const titleY = isTop ? psu.y + 20 : psu.y + 82;
      const badgeY = isTop ? psu.y + 7 : psu.y + 95;
      const capText = `${psu.voltage || '12V'} · ${psu.currentCap || 'No Current Cap'}`;
      const posBadge = posShorted ? '⚠ +12V SHORTED' : 'ISOLATED +12V';
      const gndBadge = gndLinked ? 'GND REF LINKED' : 'GND FLOATING';

      svgEl('text', { x: psu.x + 78, y: subY, fill: posShorted ? '#fecaca' : '#fca5a5', 'font-size': 10, 'font-weight': 700, 'text-anchor': 'middle', 'pointer-events': 'none' }, grp).textContent = `+12V (${posBadge})`;
      svgEl('text', { x: psu.x + 230, y: subY, fill: gndLinked ? '#86efac' : '#93c5fd', 'font-size': 10, 'font-weight': 700, 'text-anchor': 'middle', 'pointer-events': 'none' }, grp).textContent = `GND (${gndBadge})`;
      svgEl('text', { x: psu.x + w / 2, y: titleY, fill: '#f1f5f9', 'font-size': 11.5, 'font-weight': 700, 'text-anchor': 'middle', 'pointer-events': 'none' }, grp).textContent = `${psu.label || (isTop ? 'PSU 2 · 12V DC' : 'PSU 1 · 12V DC')}  [${capText}]`;
      svgEl('text', { x: psu.x + w / 2, y: badgeY, fill: '#94a3b8', 'font-size': 8.5, 'font-weight': 600, 'text-anchor': 'middle', 'pointer-events': 'none' }, grp).textContent = isTop ? 'Independent Supply #2 · Signal GND leveled via Dupont bridge' : 'Independent Supply #1 · Signal GND leveled via Dupont bridge';

      grp.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        focusTarget(psuId);
      });

      grp.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || spaceHeld || mode === 'pan' || mode === 'wire' || mode === 'delete') return;
        ev.stopPropagation();
        selection = { kind: 'psu', id: psuId };
        const wPt = screenToWorld(ev.clientX, ev.clientY);
        activeDrag = {
          kind: 'psu',
          psuId,
          startW: wPt,
          origX: psu.x,
          origY: psu.y,
          moved: false,
        };
        render();
      });

      for (const pp of PSU_PORTS) {
        const pt = psuPinXY(psu, pp.rail, pp.pin, psuId);
        const h = psuPinHole(pp.rail, pp.pin, psuId);
        const hk = holeKey(h);
        const isPos = pp.rail === '12V';

        const sock = svgEl('rect', {
          x: pt.x - 6,
          y: pt.y - 6,
          width: 12,
          height: 12,
          rx: 2.5,
          fill: '#0f172a',
          stroke: isPos ? '#ef4444' : '#3b82f6',
          'stroke-width': 1.8,
          class: 'hole-hit',
          'data-hole': hk,
        }, grp);
        svgEl('circle', { cx: pt.x, cy: pt.y, r: 2.6, fill: isPos ? '#fca5a5' : '#93c5fd', 'pointer-events': 'none' }, grp);

        if (state.showLabels) {
          svgEl('text', {
            x: pt.x,
            y: isTop ? pt.y - 11 : pt.y + 16,
            fill: isPos ? '#fecaca' : '#bfdbfe',
            'font-size': 7.5,
            'font-weight': 700,
            'text-anchor': 'middle',
            'pointer-events': 'none',
          }, grp).textContent = `${isPos ? '+' : '-'}${pp.pin}`;
        }

        sock.addEventListener('mousedown', (ev) => ev.stopPropagation());
        sock.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (spaceHeld || mode === 'pan') return;
          handleHoleClick(h, nets);
        });
        sock.addEventListener('mouseenter', (ev) => showHoleHover(h, nets, ev));
        sock.addEventListener('mouseleave', hideTooltip);
      }
    }
  }

  function renderBoards(nets) {
    const g = document.getElementById('layerBoards');
    g.innerHTML = '';

    for (const [bbId, bp] of Object.entries(BOARD_POS)) {
      const titleEl = svgEl('text', {
        x: bp.x + BOARD_W / 2,
        y: bp.y - 16,
        fill: '#cbd5e1',
        'font-size': 13,
        'font-weight': 700,
        'text-anchor': 'middle',
      }, g);
      titleEl.textContent = bp.title;
      titleEl.style.cursor = 'pointer';
      titleEl.addEventListener('click', () => focusTarget(bbId));

      svgEl('rect', {
        x: bp.x,
        y: bp.y,
        width: BOARD_W,
        height: BOARD_H,
        rx: 10,
        fill: '#e9e7df',
        stroke: '#9ca3af',
        'stroke-width': 2,
        filter: 'url(#shadow)',
      }, g);

      svgEl('rect', {
        x: bp.x + BOARD_W / 2 - 7,
        y: bp.y + 12,
        width: 14,
        height: BOARD_H - 24,
        rx: 2,
        fill: '#d5d2c8',
        stroke: '#b8b4a8',
        'stroke-width': 1,
      }, g);

      // Both left and right power busses on both boards: BLUE (-) on the left, RED (+) on the right
      const railLines = [
        { rail: 'L+', x: bp.x + 15, color: '#2563eb', sign: '−' },
        { rail: 'L-', x: bp.x + 46, color: '#dc2626', sign: '+' },
        { rail: 'R-', x: bp.x + BOARD_W - 46, color: '#2563eb', sign: '−' },
        { rail: 'R+', x: bp.x + BOARD_W - 15, color: '#dc2626', sign: '+' },
      ];
      for (const rl of railLines) {
        if (state.splitRails) {
          const midY = bp.y + BOARD_H / 2;
          svgEl('line', { x1: rl.x, y1: bp.y + 20, x2: rl.x, y2: midY - 12, stroke: rl.color, 'stroke-width': 2.2 }, g);
          svgEl('line', { x1: rl.x, y1: midY + 12, x2: rl.x, y2: bp.y + BOARD_H - 20, stroke: rl.color, 'stroke-width': 2.2 }, g);
          svgEl('text', { x: rl.x, y: midY + 4, fill: '#dc2626', 'font-size': 9, 'text-anchor': 'middle', 'font-weight': 700 }, g).textContent = '×';
        } else {
          svgEl('line', { x1: rl.x, y1: bp.y + 20, x2: rl.x, y2: bp.y + BOARD_H - 20, stroke: rl.color, 'stroke-width': 2.2 }, g);
        }
        svgEl('text', { x: rl.x, y: bp.y + 15, fill: rl.color, 'font-size': 11, 'font-weight': 800, 'text-anchor': 'middle' }, g).textContent = rl.sign;
        svgEl('text', { x: rl.x, y: bp.y + BOARD_H - 6, fill: rl.color, 'font-size': 11, 'font-weight': 800, 'text-anchor': 'middle' }, g).textContent = rl.sign;
      }

      const isLeftBoard = bbId === 'BB1';
      for (let i = 0; i < COLS.length; i++) {
        const col = COLS[i];
        const dispCol = isLeftBoard ? COLS[COLS.length - 1 - i] : col;
        const pt = holeToXY({ board: bbId, col, row: 1 });
        if (isLeftBoard) {
          const botY = bp.y + BOARD_H - 11.5;
          const topY = bp.y + 12.5;
          svgEl('text', {
            x: pt.x,
            y: botY,
            fill: '#475569',
            'font-size': 10,
            'font-weight': 700,
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            transform: `rotate(180 ${pt.x} ${botY})`,
          }, g).textContent = dispCol;
          svgEl('text', {
            x: pt.x,
            y: topY,
            fill: '#475569',
            'font-size': 10,
            'font-weight': 700,
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            transform: `rotate(180 ${pt.x} ${topY})`,
          }, g).textContent = dispCol;
        } else {
          svgEl('text', { x: pt.x, y: bp.y + BOARD_H - 8, fill: '#475569', 'font-size': 10, 'font-weight': 700, 'text-anchor': 'middle' }, g).textContent = dispCol;
          svgEl('text', { x: pt.x, y: bp.y + 16, fill: '#475569', 'font-size': 10, 'font-weight': 700, 'text-anchor': 'middle' }, g).textContent = dispCol;
        }
      }

      for (const rg of RAIL_GROUPS) {
        for (const row of RAIL_ROWS) drawHole(g, { board: bbId, rail: rg.id, row }, nets);
      }

      // Reversed breadboard numbering matching physical photo: 1 at bottom -> 60 near top (every 5 rows, rotated 180°)
      for (let row = 1; row <= ROWS; row++) {
        const dispRow = toDisplayRow(row);
        if (dispRow === 1 || dispRow % 5 === 0) {
          const ptL = holeToXY({ board: bbId, col: 'a', row });
          const ptR = holeToXY({ board: bbId, col: 'j', row });
          const lx = ptL.x - 19;
          const rx = ptR.x + 19;
          svgEl('text', {
            x: lx,
            y: ptL.y,
            fill: '#64748b',
            'font-size': 9.2,
            'font-weight': 600,
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            transform: `rotate(180 ${lx} ${ptL.y})`,
          }, g).textContent = String(dispRow);
          svgEl('text', {
            x: rx,
            y: ptR.y,
            fill: '#64748b',
            'font-size': 9.2,
            'font-weight': 600,
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            transform: `rotate(180 ${rx} ${ptR.y})`,
          }, g).textContent = String(dispRow);
        }
        for (const col of COLS) drawHole(g, { board: bbId, col, row }, nets);
      }
    }
  }

  function showHoleHover(hole, nets, ev) {
    const k = holeKey(hole);
    const netRoot = nets.find(k);
    const pins = nets.pinMap.get(netRoot) || [];
    const pinText = pins.length ? ` · ${pins.map((p) => `${p.modId}.${p.pinName}`).slice(0, 4).join(', ')}` : '';
    document.getElementById('statusHint').innerHTML = `<span class="mono">${formatHole(hole)}</span>${escapeHtml(pinText)}`;

    if (mode === 'wire' || activeDrag?.kind === 'wireEnd') {
      showTooltip(`${formatHole(hole)}${pinText}`, ev.clientX, ev.clientY);
    }
  }

  function showTooltip(text, clientX, clientY) {
    const tt = document.getElementById('cursorTooltip');
    const rect = document.getElementById('svgViewport').getBoundingClientRect();
    tt.textContent = text;
    tt.style.left = `${Math.min(rect.width - 210, clientX - rect.left + 14)}px`;
    tt.style.top = `${Math.max(8, clientY - rect.top - 26)}px`;
    tt.classList.remove('hidden');
  }

  function hideTooltip() {
    document.getElementById('cursorTooltip').classList.add('hidden');
  }

  function drawHole(parent, hole, nets) {
    const pt = holeToXY(hole);
    const k = holeKey(hole);
    const rect = svgEl('rect', {
      x: pt.x - 4.4,
      y: pt.y - 4.4,
      width: 8.8,
      height: 8.8,
      rx: 1.6,
      fill: '#1e242d',
      stroke: '#94a3b8',
      'stroke-width': 0.5,
      class: 'hole-hit',
      'data-hole': k,
    }, parent);

    rect.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (spaceHeld || mode === 'pan') return;
      handleHoleClick(hole, nets);
    });
    rect.addEventListener('mouseenter', (ev) => showHoleHover(hole, nets, ev));
    rect.addEventListener('mouseleave', hideTooltip);
  }

  function renderModules(nets) {
    const g = document.getElementById('layerModules');
    g.innerHTML = '';

    for (const mod of state.modules) {
      const def = MODULE_DEFS[mod.type];
      if (!def) continue;
      const isSelected = selection?.kind === 'module' && selection.id === mod.id;
      const grp = svgEl('g', { class: 'module-group', 'data-mod-id': mod.id }, g);

      if (def.twoPin) {
        const p1 = holeToXY({ board: mod.board, col: mod.col, row: mod.row + def.spanRows });
        const p2 = holeToXY({ board: mod.board, col: mod.col, row: mod.row });
        const cx = (p1.x + p2.x) / 2;
        const cy = (p1.y + p2.y) / 2;
        svgEl('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: '#cbd5e1', 'stroke-width': 2.5 }, grp);
        if (mod.type === 'cap_bulk') {
          svgEl('circle', { cx, cy, r: 10, fill: '#1d4ed8', stroke: isSelected ? '#38bdf8' : '#93c5fd', 'stroke-width': isSelected ? 2.5 : 1.5 }, grp);
          svgEl('text', { x: cx, y: cy + 3, fill: '#fff', 'font-size': 7.5, 'font-weight': 700, 'text-anchor': 'middle' }, grp).textContent = '100u';
        } else if (mod.type === 'cap_cer') {
          svgEl('ellipse', { cx, cy, rx: 6, ry: 8, fill: '#f59e0b', stroke: isSelected ? '#38bdf8' : '#78350f', 'stroke-width': isSelected ? 2.5 : 1.2 }, grp);
        } else {
          svgEl('rect', { x: cx - 5, y: cy - 11, width: 10, height: 22, rx: 4, fill: '#e5c08d', stroke: isSelected ? '#38bdf8' : '#78350f', 'stroke-width': isSelected ? 2.5 : 1.2 }, grp);
          svgEl('text', { x: cx, y: cy + 3, fill: '#451a03', 'font-size': 7, 'font-weight': 700, 'text-anchor': 'middle' }, grp).textContent = '10k';
        }
        svgEl('circle', { cx: p1.x, cy: p1.y, r: 3, fill: '#e2e8f0' }, grp);
        svgEl('circle', { cx: p2.x, cy: p2.y, r: 3, fill: '#94a3b8' }, grp);
      } else {
        const pins = getModulePins(mod);
        const xs = pins.map((p) => holeToXY(p.hole).x);
        const ys = pins.map((p) => holeToXY(p.hole).y);
        const minX = Math.min(...xs) - 9;
        const maxX = Math.max(...xs) + 9;
        const minY = Math.min(...ys) - 9;
        const maxY = Math.max(...ys) + 9;

        svgEl('rect', {
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
          rx: 5,
          fill: def.color,
          stroke: isSelected ? '#38bdf8' : '#475569',
          'stroke-width': isSelected ? 3 : 1.5,
          filter: 'url(#shadow)',
        }, grp);

        if (mod.type.startsWith('xiao_')) {
          const usbY = mod.orientation === 180 ? maxY - 8 : minY - 12;
          svgEl('rect', { x: (minX + maxX) / 2 - 18, y: usbY, width: 36, height: 20, rx: 4, fill: '#94a3b8', stroke: '#475569', 'stroke-width': 1.2 }, grp);
          const cableY1 = mod.orientation === 180 ? usbY + 20 : usbY;
          const cableY2 = mod.orientation === 180 ? usbY + 85 : usbY - 60;
          svgEl('line', {
            x1: (minX + maxX) / 2,
            y1: cableY1,
            x2: (minX + maxX) / 2,
            y2: cableY2,
            stroke: mod.type === 'xiao_samd21' ? '#f1f5f9' : '#0f172a',
            'stroke-width': 10,
            'stroke-linecap': 'round',
          }, grp);

          if (def.hasShield) {
            const shieldW = Math.max(24, maxX - minX - 66);
            svgEl('rect', { x: (minX + maxX) / 2 - shieldW / 2, y: minY + 18, width: shieldW, height: maxY - minY - 40, rx: 3, fill: '#cbd5e1', stroke: '#94a3b8' }, grp);
            svgEl('text', { x: (minX + maxX) / 2, y: (minY + maxY) / 2, fill: '#334155', 'font-size': 8.5, 'font-weight': 700, 'text-anchor': 'middle' }, grp).textContent = 'FCC';
          } else {
            svgEl('rect', { x: (minX + maxX) / 2 - 12, y: (minY + maxY) / 2 - 13, width: 24, height: 24, rx: 2, fill: '#020617', stroke: '#334155' }, grp);
          }
          svgEl('circle', { cx: (minX + maxX) / 2 - 15, cy: maxY - 14, r: 3.2, fill: def.ledColor }, grp);
        } else if (mod.type === 'tmc2208') {
          svgEl('rect', { x: (minX + maxX) / 2 - 10, y: (minY + maxY) / 2 - 10, width: 20, height: 20, rx: 2, fill: '#09090b', stroke: '#52525b' }, grp);
          const potAtTop = (mod.orientation === 180) !== Boolean(mod.flipY);
          const potAtLeft = (mod.orientation === 180) !== Boolean(mod.flipX);
          const potY = potAtTop ? minY + 20 : maxY - 20;
          const potX = potAtLeft ? (minX + maxX) / 2 - 5 : (minX + maxX) / 2 + 5;
          svgEl('circle', { cx: potX, cy: potY, r: 5.5, fill: '#d4af37', stroke: '#713f12' }, grp);
          svgEl('line', { x1: potX - 3, y1: potY, x2: potX + 3, y2: potY, stroke: '#422006', 'stroke-width': 1.3 }, grp);
          // Pin-1 (EN) orientation marker dot
          const enPin = pins.find((p) => p.name === 'EN');
          if (enPin) {
            const ep = holeToXY(enPin.hole);
            const dotX = enPin.side === 'left' ? ep.x + 8 : ep.x - 8;
            svgEl('circle', { cx: dotX, cy: ep.y - 6, r: 2.2, fill: '#38bdf8' }, grp);
          }
        }

        svgEl('text', {
          x: (minX + maxX) / 2,
          y: minY - 6,
          fill: '#f8fafc',
          'font-size': 11,
          'font-weight': 700,
          'text-anchor': 'middle',
          stroke: '#0f172a',
          'stroke-width': 3,
          'paint-order': 'stroke',
        }, grp).textContent = mod.label;

        for (const p of pins) {
          const pt = holeToXY(p.hole);
          svgEl('circle', { cx: pt.x, cy: pt.y, r: 3.5, fill: '#facc15', stroke: '#422006', 'stroke-width': 1 }, grp);
          if (state.showLabels) {
            const tx = p.side === 'left' ? pt.x + 6 : pt.x - 6;
            const anchor = p.side === 'left' ? 'start' : 'end';
            svgEl('text', { x: tx, y: pt.y + 2.6, fill: '#e2e8f0', 'font-size': 7.2, 'font-weight': 600, 'text-anchor': anchor, 'pointer-events': 'none' }, grp).textContent =
              p.name.replace('_M', '').replace('_L', '');
          }
        }
      }

      grp.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        focusTarget(mod.id);
      });

      grp.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || spaceHeld || mode === 'pan') return;
        if (mode === 'delete') {
          ev.stopPropagation();
          if (def.twoPin) {
            pushUndo();
            state.modules = state.modules.filter((m) => m.id !== mod.id);
            selection = null;
            persistLocal();
            render();
          } else {
            showToast('Core MCUs/drivers stay mounted — select to drag or rotate.');
          }
          return;
        }
        if (mode !== 'select') return;
        ev.stopPropagation();
        selection = { kind: 'module', id: mod.id };
        const wPt = screenToWorld(ev.clientX, ev.clientY);
        activeDrag = {
          kind: 'module',
          modId: mod.id,
          startW: wPt,
          origBoard: mod.board,
          origRow: mod.row,
          origCol: mod.col,
          attachedEnds: collectAttachedWireEnds(mod),
          moved: false,
        };
        render();
      });
    }
  }

  function renderWires() {
    const g = document.getElementById('layerWires');
    g.innerHTML = '';

    for (const w of state.wires) {
      const { p1, p2, cx, cy } = wireControlPoint(w);
      const isSelected = selection?.kind === 'wire' && selection.id === w.id;
      const d = `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`;

      const grp = svgEl('g', { class: 'wire-group' }, g);

      if (isSelected) {
        svgEl('path', { d, fill: 'none', stroke: '#38bdf8', 'stroke-width': 9, 'stroke-linecap': 'round', opacity: 0.72 }, grp);
      }

      // Visible wire
      svgEl('path', {
        d,
        fill: 'none',
        stroke: w.color,
        'stroke-width': w.motorLead ? 3.2 : 3.6,
        'stroke-linecap': 'round',
        'stroke-dasharray': w.spliced ? '7 4' : 'none',
        filter: 'url(#wireShadow)',
        class: 'wire-vis',
        'pointer-events': 'none',
      }, grp);

      // Generous invisible click target for effortless wire clicking
      const hit = svgEl('path', {
        d,
        fill: 'none',
        stroke: 'transparent',
        'stroke-width': 13,
        'stroke-linecap': 'round',
        class: 'wire-hit',
      }, grp);

      svgEl('circle', { cx: p1.x, cy: p1.y, r: 3.3, fill: '#111827', stroke: w.color, 'stroke-width': 1.5, 'pointer-events': 'none' }, grp);
      svgEl('circle', { cx: p2.x, cy: p2.y, r: 3.3, fill: '#111827', stroke: w.color, 'stroke-width': 1.5, 'pointer-events': 'none' }, grp);

      if (w.spliced) {
        const mx = (p1.x + 2 * cx + p2.x) / 4;
        const my = (p1.y + 2 * cy + p2.y) / 4;
        svgEl('circle', { cx: mx, cy: my, r: 7, fill: '#ef4444', stroke: '#fef08a', 'stroke-width': 2, 'pointer-events': 'none' }, grp);
        svgEl('text', { x: mx, y: my + 3.5, fill: '#fff', 'font-size': 10, 'font-weight': 800, 'text-anchor': 'middle', 'pointer-events': 'none' }, grp).textContent = '!';
      }

      if (w.to?.board === 'EXT') {
        svgEl('rect', {
          x: p2.x - 56,
          y: p2.y - 10,
          width: 112,
          height: 20,
          rx: 5,
          fill: '#1e293b',
          stroke: w.spliced ? '#ef4444' : '#475569',
          'stroke-width': 1.2,
        }, grp);
        svgEl('text', {
          x: p2.x,
          y: p2.y + 3.5,
          fill: w.spliced ? '#fecaca' : '#e2e8f0',
          'font-size': 9,
          'font-weight': 600,
          'text-anchor': 'middle',
        }, grp).textContent = (w.to.label || w.to.id).slice(0, 20);
      }

      hit.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (spaceHeld || mode === 'pan') return;
        if (mode === 'delete') {
          pushUndo();
          state.wires = state.wires.filter((x) => x.id !== w.id);
          if (selection?.id === w.id) selection = null;
          persistLocal();
          render();
          return;
        }
        selection = { kind: 'wire', id: w.id };
        render();
      });
    }
  }

  // Draggable endpoint & curve handles for selected wire
  function renderHandles() {
    const g = document.getElementById('layerHandles');
    g.innerHTML = '';
    if (selection?.kind !== 'wire' || mode !== 'select') return;
    const w = state.wires.find((x) => x.id === selection.id);
    if (!w) return;

    const { p1, p2, cx, cy } = wireControlPoint(w);
    const midX = (p1.x + 2 * cx + p2.x) / 4;
    const midY = (p1.y + 2 * cy + p2.y) / 4;

    const makeEndHandle = (endKey, pt) => {
      if (w[endKey]?.board === 'EXT') return;
      const c = svgEl('circle', {
        cx: pt.x,
        cy: pt.y,
        r: 7.5,
        fill: '#38bdf8',
        stroke: '#0f172a',
        'stroke-width': 2,
        class: 'handle-end',
      }, g);
      c.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        activeDrag = { kind: 'wireEnd', wireId: w.id, endKey, moved: false };
      });
    };

    makeEndHandle('from', p1);
    makeEndHandle('to', p2);

    // Midpoint arc-bend handle
    const bend = svgEl('circle', {
      cx: midX,
      cy: midY,
      r: 5.5,
      fill: '#f8fafc',
      stroke: '#38bdf8',
      'stroke-width': 2,
      class: 'handle-end',
    }, g);
    bend.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      activeDrag = { kind: 'wireCurve', wireId: w.id, moved: false };
    });
  }

  function addPsuLead(rail, psuId = null) {
    const targetPsuId = psuId || (selection?.kind === 'psu' ? (selection.id || 'PSU') : 'PSU');
    const isTop = targetPsuId === 'PSU_TOP';
    const usedPins = new Set();
    for (const w of state.wires) {
      for (const end of [w.from, w.to]) {
        if (end && end.board === targetPsuId && end.rail === rail) usedPins.add(end.pin);
      }
    }
    let pin = 1;
    for (let i = 1; i <= 4; i++) {
      if (!usedPins.has(i)) {
        pin = i;
        break;
      }
    }
    const targetBoard = pin % 2 === 1 ? 'BB1' : 'BB2';
    const targetRail = rail === '12V' ? 'R+' : 'R-';
    const targetRow = isTop
      ? RAIL_ROWS[Math.max(0, RAIL_ROWS.length - 1 - pin)]
      : RAIL_ROWS[Math.min(RAIL_ROWS.length - 1, pin)];
    pushUndo();
    const id = `W${Date.now().toString(36)}`;
    const color = rail === '12V' ? '#ef4444' : '#1f2937';
    const prefix = isTop ? 'PSU Top' : 'PSU';
    state.wires.push({
      id,
      from: { board: targetBoard, rail: targetRail, row: targetRow },
      to: psuPinHole(rail, pin, targetPsuId),
      color,
      label: `${targetBoard} ${targetRail} -> ${prefix} ${rail === '12V' ? '+12V' : 'GND'} #${pin}`,
      spliced: false,
      motorLead: false,
      curve: targetBoard === 'BB1' ? (isTop ? -18 : 18) : (isTop ? 18 : -18),
    });
    selection = { kind: 'wire', id };
    persistLocal();
    render();
    showToast(`Added individual Dupont lead to ${prefix} ${rail === '12V' ? '+12V' : 'GND'} #${pin} — drag blue dots to move ends`);
  }

  function addGndBridge() {
    pushUndo();
    const id = `W${Date.now().toString(36)}`;
    state.wires.push({
      id,
      from: { board: 'BB1', rail: 'R-', row: 56 },
      to: { board: 'BB2', rail: 'R-', row: 56 },
      color: '#1f2937',
      label: 'BB1 R- <-> BB2 R- (2-PSU Signal GND Reference)',
      spliced: false,
      motorLead: false,
      curve: -36,
    });
    selection = { kind: 'wire', id };
    persistLocal();
    render();
    showToast('Added Dupont GND reference bridge between negative rails');
  }

  function renderQuickWireBar() {
    const bar = document.getElementById('quickWireBar');
    if (selection?.kind === 'psu') {
      const psuId = selection.id || 'PSU';
      const psu = getPsu(psuId);
      bar.classList.remove('hidden');
      bar.innerHTML = `
        <span class="mono" style="font-size:11px;color:#bae6fd">${escapeHtml(psu.label || (psuId === 'PSU_TOP' ? '12V DC PSU (Top)' : '12V DC PSU'))}</span>
        <span style="color:var(--muted);font-size:11px">Drag PSU to move</span>
        <button class="mini-btn" id="qPsu12vBtn">+ 12V Lead</button>
        <button class="mini-btn" id="qPsuGndBtn">+ GND Lead</button>
        <button class="mini-btn" id="qResetPsuBtn">Reset Pos</button>
        <button class="mini-btn" id="qFocusPsuBtn">Zoom Here</button>
      `;
      document.getElementById('qPsu12vBtn').onclick = () => addPsuLead('12V', psuId);
      document.getElementById('qPsuGndBtn').onclick = () => addPsuLead('GND', psuId);
      document.getElementById('qResetPsuBtn').onclick = () => {
        pushUndo();
        if (psuId === 'PSU_TOP') state.psuTop = cloneDefaultPsu('PSU_TOP');
        else state.psu = cloneDefaultPsu('PSU');
        persistLocal();
        render();
      };
      document.getElementById('qFocusPsuBtn').onclick = () => focusTarget(psuId);
      return;
    }

    if (selection?.kind === 'motor') {
      const m = getMotors().find((x) => x.id === selection.id);
      if (!m) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
      }
      bar.classList.remove('hidden');
      bar.innerHTML = `
        <span class="mono" style="font-size:11px;color:#bae6fd">${escapeHtml(m.label)} (${m.id})</span>
        <span style="color:var(--muted);font-size:11px">Drag motor to move</span>
        <button class="mini-btn" id="qFlipMotorSideBtn" title="Switch 6-pin JST-PH connector between right and left side">Flip JST Side</button>
        <button class="mini-btn" id="qResetMotorBtn" title="Restore default motor position">Reset Pos</button>
        <button class="mini-btn" id="qFocusMotorBtn" title="Zoom tight onto this motor">Zoom Here</button>
      `;
      document.getElementById('qFlipMotorSideBtn').onclick = () => {
        pushUndo();
        m.side = m.side === 'left' ? 'right' : 'left';
        persistLocal();
        render();
      };
      document.getElementById('qResetMotorBtn').onclick = () => {
        const def = DEFAULT_MOTORS.find((x) => x.id === m.id);
        if (!def) return;
        pushUndo();
        m.x = def.x;
        m.y = def.y;
        m.side = def.side;
        persistLocal();
        render();
      };
      document.getElementById('qFocusMotorBtn').onclick = () => focusTarget(m.id);
      return;
    }

    if (selection?.kind === 'module') {
      const mod = state.modules.find((m) => m.id === selection.id);
      const def = mod && MODULE_DEFS[mod.type];
      if (!mod || !def || def.twoPin) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
      }
      bar.classList.remove('hidden');
      bar.innerHTML = `
        <span class="mono" style="font-size:11px;color:#bae6fd">${escapeHtml(mod.label)} (${mod.id})</span>
        <button class="mini-btn ${mod.flipY ? 'active' : ''}" id="qFlipYBtn" title="Flip pins top-to-bottom (longitude-wise)">Flip Top&harr;Bottom</button>
        <button class="mini-btn ${mod.flipX ? 'active' : ''}" id="qFlipXBtn" title="Mirror pins left-to-right">Flip Left&harr;Right</button>
        <button class="mini-btn" id="qRot180Btn" title="Rotate 180 degrees">Rotate 180&deg;</button>
        <button class="mini-btn" id="qFocusModBtn" title="Zoom tight onto this module">Zoom Here</button>
      `;
      document.getElementById('qFlipYBtn').onclick = () => {
        pushUndo();
        mod.flipY = !mod.flipY;
        persistLocal();
        render();
      };
      document.getElementById('qFlipXBtn').onclick = () => {
        pushUndo();
        mod.flipX = !mod.flipX;
        persistLocal();
        render();
      };
      document.getElementById('qRot180Btn').onclick = () => {
        pushUndo();
        mod.orientation = mod.orientation === 180 ? 0 : 180;
        persistLocal();
        render();
      };
      document.getElementById('qFocusModBtn').onclick = () => focusTarget(mod.id);
      return;
    }

    if (selection?.kind !== 'wire') {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    const w = state.wires.find((x) => x.id === selection.id);
    if (!w) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    bar.innerHTML = `
      <span class="mono" style="font-size:11px;color:#bae6fd">${w.id}</span>
      <span style="color:var(--muted);font-size:11px">Drag blue dots to move ends · white dot to bend</span>
      <div style="display:inline-flex;gap:3px;align-items:center">
        ${WIRE_COLORS.map((c) => `<button class="color-swatch ${w.color === c.hex ? 'active' : ''}" data-qcolor="${c.hex}" style="background:${c.hex}" title="${c.name}"></button>`).join('')}
      </div>
      <button class="mini-btn" id="qFlipBtn" title="Flip arc direction">Flip Arc</button>
      <button class="mini-btn action-btn danger" id="qDelBtn">Delete</button>
    `;

    bar.querySelectorAll('[data-qcolor]').forEach((btn) => {
      btn.onclick = () => {
        pushUndo();
        w.color = btn.dataset.qcolor;
        persistLocal();
        render();
      };
    });
    document.getElementById('qFlipBtn').onclick = () => {
      pushUndo();
      w.curve = -(w.curve ?? 18);
      persistLocal();
      render();
    };
    document.getElementById('qDelBtn').onclick = () => {
      pushUndo();
      state.wires = state.wires.filter((x) => x.id !== w.id);
      selection = null;
      persistLocal();
      render();
    };
  }

  function renderTempWire(mouseWorld) {
    const g = document.getElementById('layerTempWire');
    g.innerHTML = '';
    if (mode !== 'wire' || !wireStartHole || !mouseWorld) return;
    const p1 = holeToXY(wireStartHole);
    const snapped = findNearestHole(mouseWorld.x, mouseWorld.y, 14);
    const p2 = snapped ? holeToXY(snapped) : mouseWorld;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    const cx = (p1.x + p2.x) / 2 + (-dy / dist) * 22;
    const cy = (p1.y + p2.y) / 2 + (dx / dist) * 22;
    svgEl('path', {
      d: `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`,
      fill: 'none',
      stroke: activeColor,
      'stroke-width': 3.5,
      'stroke-dasharray': '6 4',
      'stroke-linecap': 'round',
      'pointer-events': 'none',
    }, g);
    if (snapped) {
      svgEl('circle', { cx: p2.x, cy: p2.y, r: 7.5, fill: 'rgba(56,189,248,0.25)', stroke: '#38bdf8', 'stroke-width': 2, 'pointer-events': 'none' }, g);
    }
  }

  function renderHighlights(nets) {
    const g = document.getElementById('layerHighlights');
    g.innerHTML = '';

    if (wireStartHole) {
      const pt = holeToXY(wireStartHole);
      svgEl('circle', { cx: pt.x, cy: pt.y, r: 8, fill: 'rgba(56,189,248,0.25)', stroke: '#38bdf8', 'stroke-width': 2.5 }, g);
    }

    if (selection?.kind === 'hole') {
      const root = nets.find(holeKey(selection.hole));
      const members = nets.netsByRoot.get(root) || [holeKey(selection.hole)];
      for (const hk of members) {
        const parsed = parseHoleKey(hk);
        if (!parsed) continue;
        const pt = holeToXY(parsed);
        svgEl('circle', { cx: pt.x, cy: pt.y, r: 6.5, fill: 'rgba(56, 189, 248, 0.25)', stroke: '#38bdf8', 'stroke-width': 1.6, 'pointer-events': 'none' }, g);
      }
    }
  }

  function renderAnnotations() {
    const g = document.getElementById('layerAnnotations');
    g.innerHTML = '';
    for (const w of state.wires) {
      if (w.spliced) {
        const p2 = holeToXY(w.to);
        svgEl('text', { x: p2.x, y: p2.y + 24, fill: '#fca5a5', 'font-size': 10, 'font-weight': 700, 'text-anchor': 'middle' }, g).textContent =
          'BARE SPLICE OVER FRAME';
      }
    }
  }

  function handleHoleClick(hole, nets) {
    if (mode === 'wire') {
      if (!wireStartHole) {
        wireStartHole = hole;
        renderHighlights(nets);
        showToast(`Start: ${formatHole(hole)} — click destination hole (Esc to cancel)`);
      } else {
        if (holeKey(wireStartHole) === holeKey(hole)) {
          wireStartHole = null;
          document.getElementById('layerTempWire').innerHTML = '';
          renderHighlights(nets);
          return;
        }
        pushUndo();
        const id = `W${Date.now().toString(36)}`;
        state.wires.push({
          id,
          from: wireStartHole,
          to: hole,
          color: activeColor,
          label: `${formatHole(wireStartHole)} -> ${formatHole(hole)}`,
          motorLead: wireStartHole.board === 'MOTOR' || hole.board === 'MOTOR',
          curve: 20,
        });
        wireStartHole = null;
        document.getElementById('layerTempWire').innerHTML = '';
        selection = { kind: 'wire', id };
        persistLocal();
        render();
      }
      return;
    }

    selection = { kind: 'hole', hole };
    render();
  }

  function renderInspector(nets) {
    const el = document.getElementById('inspectorContent');
    if (!selection) {
      el.innerHTML = `
        <div class="empty-card">
          <h3>Quick Controls</h3>
          <ul>
            <li><b>Zoom anywhere:</b> scroll mouse wheel over any pin, wire, or motor.</li>
            <li><b>Pan:</b> drag empty canvas, hold <b>Space</b> + drag, or pick <b>Pan (H)</b>.</li>
            <li><b>Focus jump:</b> click <b>Left BB / Right BB / U1 / M1..M4</b> above or double-click any part.</li>
            <li><b>Edit wires:</b> click any wire, then drag its <b>blue end dots</b> onto any breadboard or JST-PH hole, or drag the <b>white dot</b> to bend.</li>
            <li><b>Fullscreen:</b> press <b>F</b> or click <b>Fullscreen</b>.</li>
          </ul>
        </div>`;
      return;
    }

    if (selection.kind === 'hole') {
      const k = holeKey(selection.hole);
      const root = nets.find(k);
      const pins = nets.pinMap.get(root) || [];
      const members = nets.netsByRoot.get(root) || [];
      el.innerHTML = `
        <div class="card">
          <h3>Hole <span class="mono">${formatHole(selection.hole)}</span></h3>
          <p style="color:var(--muted);margin:0 0 8px;">Connected nodes in net: <b>${members.length}</b></p>
          ${pins.length ? `
            <table class="pin-table">
              <thead><tr><th>Part</th><th>Pin</th><th>Location</th></tr></thead>
              <tbody>
                ${pins.map((p) => `<tr><td>${escapeHtml(p.modLabel)}</td><td class="mono">${escapeHtml(p.pinName)}</td><td class="mono">${escapeHtml(formatHole(p.hole))}</td></tr>`).join('')}
              </tbody>
            </table>` : '<p style="color:var(--muted)">No component pins on this net yet.</p>'}
        </div>`;
      return;
    }

    if (selection.kind === 'psu') {
      const psuId = selection.id || 'PSU';
      const psu = getPsu(psuId);
      const isTop = psuId === 'PSU_TOP';
      el.innerHTML = `
        <div class="card">
          <h3>Power Supply (${isTop ? 'PSU 2 · Top' : 'PSU 1 · Bottom'})</h3>
          <div class="form-grid">
            <label>Label</label>
            <input id="psuLabelInput" value="${escapeHtml(psu.label || (isTop ? 'PSU 2 · 12V DC' : 'PSU 1 · 12V DC'))}" />
            <label>Voltage</label>
            <input id="psuVoltInput" value="${escapeHtml(psu.voltage || '12V')}" />
            <label>Current Cap</label>
            <input id="psuCapInput" value="${escapeHtml(psu.currentCap || 'No Current Cap')}" />
            <label>Position X</label>
            <input id="psuXInput" type="number" step="5" value="${Math.round(psu.x)}" />
            <label>Position Y</label>
            <input id="psuYInput" type="number" step="5" value="${Math.round(psu.y)}" />
          </div>
          <div class="row-actions">
            <button class="action-btn primary" id="applyPsuBtn">Apply</button>
            <button class="action-btn" id="inspPsu12vBtn">+ 12V Lead</button>
            <button class="action-btn" id="inspPsuGndBtn">+ GND Lead</button>
            <button class="action-btn" id="inspGndBridgeBtn">+ GND Bridge</button>
            <button class="action-btn" id="resetPsuPosBtn">Reset Pos</button>
          </div>
          <p style="color:var(--muted);font-size:11px;margin-top:8px;">
            Each PSU has an independent +12V bus and GND bus. Keep PSU 1 and PSU 2 +12V rails separate (one per breadboard), and connect a Dupont GND wire between the negative rails to level the signal ground reference.
          </p>
        </div>`;

      document.getElementById('applyPsuBtn').onclick = () => {
        pushUndo();
        psu.label = document.getElementById('psuLabelInput').value.trim() || psu.label;
        psu.voltage = document.getElementById('psuVoltInput').value.trim() || '12V';
        psu.currentCap = document.getElementById('psuCapInput').value.trim() || 'No Current Cap';
        psu.x = Number(document.getElementById('psuXInput').value) || 0;
        psu.y = Number(document.getElementById('psuYInput').value) || 0;
        persistLocal();
        render();
      };
      document.getElementById('inspPsu12vBtn').onclick = () => addPsuLead('12V', psuId);
      document.getElementById('inspPsuGndBtn').onclick = () => addPsuLead('GND', psuId);
      document.getElementById('inspGndBridgeBtn').onclick = () => addGndBridge();
      document.getElementById('resetPsuPosBtn').onclick = () => {
        pushUndo();
        if (isTop) state.psuTop = cloneDefaultPsu('PSU_TOP');
        else state.psu = cloneDefaultPsu('PSU');
        persistLocal();
        render();
      };
      return;
    }

    if (selection.kind === 'motor') {
      const m = getMotors().find((x) => x.id === selection.id);
      if (!m) return;
      el.innerHTML = `
        <div class="card">
          <h3>Stepper Motor ${m.id}</h3>
          <div class="form-grid">
            <label>Label</label>
            <input id="motorLabelInput" value="${escapeHtml(m.label)}" />
            <label>Position X</label>
            <input id="motorXInput" type="number" step="5" value="${Math.round(m.x)}" />
            <label>Position Y</label>
            <input id="motorYInput" type="number" step="5" value="${Math.round(m.y)}" />
            <label>JST-PH Side</label>
            <select id="motorSideSelect">
              <option value="left" ${m.side === 'left' ? 'selected' : ''}>Connector on Right Edge (Left Motor)</option>
              <option value="right" ${m.side === 'right' ? 'selected' : ''}>Connector on Left Edge (Right Motor)</option>
            </select>
          </div>
          <div class="row-actions">
            <button class="action-btn primary" id="applyMotorBtn">Apply</button>
            <button class="action-btn" id="zoomMotorBtn">Zoom Here</button>
            <button class="action-btn" id="resetMotorPosBtn">Reset Pos</button>
          </div>
          <p style="color:var(--muted);font-size:11px;margin-top:8px;">
            Drag the stepper motor anywhere on the canvas — attached JST-PH wires follow automatically.
          </p>
        </div>`;

      document.getElementById('applyMotorBtn').onclick = () => {
        pushUndo();
        m.label = document.getElementById('motorLabelInput').value.trim() || m.label;
        m.x = Number(document.getElementById('motorXInput').value) || 0;
        m.y = Number(document.getElementById('motorYInput').value) || 0;
        m.side = document.getElementById('motorSideSelect').value;
        persistLocal();
        render();
      };
      document.getElementById('zoomMotorBtn').onclick = () => focusTarget(m.id);
      document.getElementById('resetMotorPosBtn').onclick = () => {
        const def = DEFAULT_MOTORS.find((x) => x.id === m.id);
        if (!def) return;
        pushUndo();
        m.x = def.x;
        m.y = def.y;
        m.side = def.side;
        persistLocal();
        render();
      };
      return;
    }

    if (selection.kind === 'module') {
      const mod = state.modules.find((m) => m.id === selection.id);
      if (!mod) return;
      const def = MODULE_DEFS[mod.type];
      const maxRow = ROWS - (def.twoPin ? def.spanRows : def.lengthRows - 1);
      const maxColIdx = def.twoPin ? COLS.length - 1 : COLS.length - 1 - def.widthHoles;

      el.innerHTML = `
        <div class="card">
          <h3>${mod.id}: ${def.name}</h3>
          <div class="form-grid">
            <label>Label</label>
            <input id="modLabelInput" value="${escapeHtml(mod.label)}" />
            <label>Breadboard</label>
            <select id="modBoardSelect">
              <option value="BB1" ${mod.board === 'BB1' ? 'selected' : ''}>BB1 (Left - RP2040)</option>
              <option value="BB2" ${mod.board === 'BB2' ? 'selected' : ''}>BB2 (Right - SAMD21)</option>
            </select>
            <label>Left Col</label>
            <select id="modColSelect">
              ${COLS.slice(0, maxColIdx + 1).map((c) => `<option value="${c}" ${mod.col === c ? 'selected' : ''}>${c.toUpperCase()}</option>`).join('')}
            </select>
            <label>Row (1=bottom)</label>
            <input id="modRowInput" type="number" min="1" max="${ROWS}" value="${toDisplayRow(mod.row)}" />
            <label>Carry Wires</label>
            <input id="modCarryWiresInput" type="checkbox" checked style="width:auto" title="Move connected row Dupont cable ends along with component" />
            ${!def.twoPin ? `
              <label>Orientation</label>
              <select id="modOrientSelect">
                <option value="0" ${mod.orientation === 0 ? 'selected' : ''}>0° (Standard)</option>
                <option value="180" ${mod.orientation === 180 ? 'selected' : ''}>180° (Rotated)</option>
              </select>
              <label>Flip Top↔Bot</label>
              <input id="modFlipYInput" type="checkbox" ${mod.flipY ? 'checked' : ''} style="width:auto" />
              <label>Flip L↔R</label>
              <input id="modFlipXInput" type="checkbox" ${mod.flipX ? 'checked' : ''} style="width:auto" />` : ''}
            <label>Note</label>
            <input id="modNoteInput" value="${escapeHtml(mod.note || '')}" />
          </div>
          <div class="row-actions">
            <button class="action-btn primary" id="applyModBtn">Apply</button>
            <button class="action-btn" id="zoomModBtn">Zoom Here</button>
            ${def.twoPin ? '<button class="action-btn danger" id="delModBtn">Remove</button>' : ''}
          </div>
        </div>`;

      document.getElementById('applyModBtn').onclick = () => {
        const carryWires = document.getElementById('modCarryWiresInput').checked;
        const attached = carryWires ? collectAttachedWireEnds(mod) : [];
        const oldBoard = mod.board;
        const oldColIdx = COLS.indexOf(mod.col);
        const oldRow = mod.row;
        const newBoard = document.getElementById('modBoardSelect').value;
        const newCol = document.getElementById('modColSelect').value;
        const dispRowVal = Math.max(1, Math.min(ROWS, Number(document.getElementById('modRowInput').value) || toDisplayRow(oldRow)));
        const newRow = Math.max(1, Math.min(maxRow, fromDisplayRow(dispRowVal)));
        pushUndo();
        mod.label = document.getElementById('modLabelInput').value.trim() || mod.label;
        mod.board = newBoard;
        mod.col = newCol;
        mod.row = newRow;
        if (!def.twoPin) {
          mod.orientation = Number(document.getElementById('modOrientSelect').value);
          mod.flipY = document.getElementById('modFlipYInput').checked;
          mod.flipX = document.getElementById('modFlipXInput').checked;
        }
        mod.note = document.getElementById('modNoteInput').value;
        if (carryWires && (newBoard !== oldBoard || newCol !== COLS[oldColIdx] || newRow !== oldRow)) {
          moveAttachedWireEnds(attached, newBoard, COLS.indexOf(newCol) - oldColIdx, newRow - oldRow);
        }
        persistLocal();
        render();
      };
      document.getElementById('zoomModBtn').onclick = () => focusTarget(mod.id);
      if (def.twoPin) {
        document.getElementById('delModBtn').onclick = () => {
          pushUndo();
          state.modules = state.modules.filter((m) => m.id !== mod.id);
          selection = null;
          persistLocal();
          render();
        };
      }
      return;
    }

    if (selection.kind === 'wire') {
      const w = state.wires.find((x) => x.id === selection.id);
      if (!w) return;
      el.innerHTML = `
        <div class="card">
          <h3>Wire ${w.id}</h3>
          <div class="form-grid">
            <label>Label</label>
            <input id="wireLabelInput" value="${escapeHtml(w.label || '')}" />
            <label>From</label>
            <input id="wireFromInput" class="mono" value="${escapeHtml(encodeHoleString(w.from))}" />
            <label>To</label>
            <input id="wireToInput" class="mono" value="${escapeHtml(encodeHoleString(w.to))}" ${w.to?.board === 'EXT' ? 'disabled' : ''} />
            <label>Color</label>
            <select id="wireColorSelect">
              ${WIRE_COLORS.map((c) => `<option value="${c.hex}" ${w.color === c.hex ? 'selected' : ''}>${c.name}</option>`).join('')}
            </select>
            <label>Arc Curve</label>
            <input id="wireCurveInput" type="number" min="-160" max="160" value="${Math.round(w.curve ?? 18)}" />
            <label>Bare Splice</label>
            <input id="wireSplicedInput" type="checkbox" ${w.spliced ? 'checked' : ''} style="width:auto" />
          </div>
          <div class="row-actions">
            <button class="action-btn primary" id="applyWireBtn">Apply</button>
            <button class="action-btn danger" id="delWireBtn">Delete Wire</button>
          </div>
          <p style="color:var(--muted);font-size:11px;margin-top:8px;">
            Tip: drag the blue end handles directly on the canvas to snap onto any breadboard or JST-PH motor pin.
          </p>
        </div>`;

      document.getElementById('applyWireBtn').onclick = () => {
        const parsedFrom = parseHoleString(document.getElementById('wireFromInput').value);
        const parsedTo = w.to?.board === 'EXT' ? w.to : parseHoleString(document.getElementById('wireToInput').value);
        if (!parsedFrom || !parsedTo) {
          showToast('Invalid hole format (e.g. BB1:b14, BB1:L-:5, MOTOR:M1:1)');
          return;
        }
        pushUndo();
        w.label = document.getElementById('wireLabelInput').value;
        w.from = parsedFrom;
        w.to = parsedTo;
        w.color = document.getElementById('wireColorSelect').value;
        w.curve = Number(document.getElementById('wireCurveInput').value) || 0;
        w.spliced = document.getElementById('wireSplicedInput').checked;
        persistLocal();
        render();
      };
      document.getElementById('delWireBtn').onclick = () => {
        pushUndo();
        state.wires = state.wires.filter((x) => x.id !== w.id);
        selection = null;
        persistLocal();
        render();
      };
    }
  }

  function renderDiagnostics(issues) {
    const badge = document.getElementById('issueCountBadge');
    const badCount = issues.filter((i) => i.severity === 'critical' || i.severity === 'warning').length;
    badge.textContent = String(badCount);
    badge.className = badCount === 0 ? 'badge ok' : 'badge';

    document.getElementById('diagnosticsContent').innerHTML = issues
      .map(
        (i) => `
      <div class="issue-card ${i.severity}">
        <div class="issue-title">
          <span>${escapeHtml(i.title)}</span>
          <span class="issue-tag">${i.severity}</span>
        </div>
        <div class="issue-body">${escapeHtml(i.body)}</div>
      </div>`
      )
      .join('');
  }

  function renderNetlist(nets) {
    const drivers = state.modules.filter((m) => m.type === 'tmc2208');
    const rowsHtml = drivers
      .map((drv) => {
        const netPins = ['STEP', 'DIR', 'EN', 'VIO', '1A', '2A'].map((pName) => {
          const pinEntry = nets.allPins.find((x) => x.modId === drv.id && x.pinName === pName);
          if (!pinEntry) return '—';
          const peers = (nets.pinMap.get(pinEntry.root) || []).filter((x) => !(x.modId === drv.id && x.pinName === pName));
          return peers.length ? peers.map((p) => `${p.modId}.${p.pinName}`).slice(0, 2).join(', ') : '<span style="color:var(--warn)">open</span>';
        });
        return `
          <tr>
            <td><b>${escapeHtml(drv.label)}</b><br/><span class="mono" style="color:var(--muted)">${drv.id}</span></td>
            <td class="mono">${netPins[0]}</td>
            <td class="mono">${netPins[1]}</td>
            <td class="mono">${netPins[2]}</td>
            <td class="mono">${netPins[3]}</td>
            <td class="mono">${netPins[4]}</td>
          </tr>`;
      })
      .join('');

    document.getElementById('netlistContent').innerHTML = `
      <div class="card">
        <h3>Driver &amp; JST-PH Mapping</h3>
        <table class="pin-table">
          <thead><tr><th>Driver</th><th>STEP</th><th>DIR</th><th>EN</th><th>VIO</th><th>Coil 1A</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <div class="card">
        <h3>6-Pin JST-PH Motor Pinout</h3>
        <p style="color:var(--muted);margin:0;line-height:1.45">
          <span class="mono">1:1A · 2:NC · 3:1B · 4:2A · 5:NC · 6:2B</span><br/>
          Click any active JST-PH socket or drag a wire end onto it to rewire coil polarity.
        </p>
      </div>`;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toggleFullscreenWorkspace() {
    const entering = !document.body.classList.contains('canvas-fullscreen');
    document.body.classList.toggle('canvas-fullscreen', entering);
    document.getElementById('fullscreenBtn').classList.toggle('active', entering);
    document.getElementById('fullscreenBtn').textContent = entering ? 'Exit Fullscreen' : 'Fullscreen';
    document.getElementById('canvasMaxBtn').classList.toggle('active', entering);

    if (entering && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else if (!entering && document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    setTimeout(() => applyCamera(), 60);
  }

  function initUI() {
    const palette = document.getElementById('colorPalette');
    WIRE_COLORS.forEach((c) => {
      const btn = document.createElement('button');
      btn.className = 'color-swatch' + (c.hex === activeColor ? ' active' : '');
      btn.style.background = c.hex;
      btn.title = c.name;
      btn.onclick = () => {
        activeColor = c.hex;
        palette.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      };
      palette.appendChild(btn);
    });

    document.querySelectorAll('.tool-btn[data-mode]').forEach((btn) => {
      btn.onclick = () => {
        mode = btn.dataset.mode;
        wireStartHole = null;
        document.getElementById('layerTempWire').innerHTML = '';
        document.querySelectorAll('.tool-btn[data-mode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        render();
      };
    });

    document.querySelectorAll('.jump-btn[data-focus]').forEach((btn) => {
      btn.onclick = () => focusTarget(btn.dataset.focus);
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      };
    });

    document.getElementById('presetSelect').onchange = (ev) => {
      pushUndo();
      state = ev.target.value === 'improved' ? createImprovedBaseline() : createPhotoBaseline();
      selection = null;
      persistLocal();
      render();
    };

    document.getElementById('resetBtn').onclick = () => {
      pushUndo();
      state = document.getElementById('presetSelect').value === 'improved' ? createImprovedBaseline() : createPhotoBaseline();
      selection = null;
      persistLocal();
      render();
      showToast('Reset to preset');
    };

    document.getElementById('undoBtn').onclick = () => {
      if (!undoStack.length) return;
      state = JSON.parse(undoStack.pop());
      selection = null;
      persistLocal();
      render();
    };

    const addPart = (type, labelPrefix) => {
      pushUndo();
      const n = state.modules.filter((m) => m.type === type).length + 1;
      const mod = {
        id: `${labelPrefix}${n}`,
        type,
        label: `${labelPrefix}${n} ${MODULE_DEFS[type].short}`,
        board: 'BB1',
        col: 'j',
        row: 16 + ((n * 4) % 30),
        orientation: 0,
      };
      state.modules.push(mod);
      selection = { kind: 'module', id: mod.id };
      persistLocal();
      render();
      showToast(`Added ${mod.label} — drag to place`);
    };

    document.getElementById('addPsu12vBtn').onclick = () => addPsuLead('12V');
    document.getElementById('addPsuGndBtn').onclick = () => addPsuLead('GND');
    document.getElementById('addCapBulkBtn').onclick = () => addPart('cap_bulk', 'C');
    document.getElementById('addCapCerBtn').onclick = () => addPart('cap_cer', 'C');
    document.getElementById('addResBtn').onclick = () => addPart('resistor', 'R');

    document.getElementById('toggleRails').onchange = (ev) => { state.showRails = ev.target.checked; persistLocal(); render(); };
    document.getElementById('toggleSplitRails').onchange = (ev) => { state.splitRails = ev.target.checked; persistLocal(); render(); };
    document.getElementById('toggleLabels').onchange = (ev) => { state.showLabels = ev.target.checked; persistLocal(); render(); };

    // Sidebar collapse & fullscreen buttons
    const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
    toggleSidebarBtn.onclick = () => {
      const hidden = document.body.classList.toggle('sidebar-hidden');
      toggleSidebarBtn.textContent = hidden ? 'Show Panel' : 'Hide Panel';
      toggleSidebarBtn.classList.toggle('active', hidden);
    };
    document.getElementById('fullscreenBtn').onclick = toggleFullscreenWorkspace;
    document.getElementById('canvasMaxBtn').onclick = toggleFullscreenWorkspace;
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && document.body.classList.contains('canvas-fullscreen')) {
        // Keep maximized layout unless user explicitly exited via button, or sync cleanly
        applyCamera();
      }
    });

    // Resizable sidebar splitter
    const splitter = document.getElementById('sidebarSplitter');
    splitter.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      splitter.classList.add('dragging');
      const onMove = (e) => {
        const w = Math.max(240, Math.min(620, window.innerWidth - e.clientX));
        document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
      };
      const onUp = () => {
        splitter.classList.remove('dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    // Zoom buttons (zoom around viewport center)
    const zoomCenter = (factor) => {
      const rect = document.getElementById('svgViewport').getBoundingClientRect();
      zoomAtClient(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
    };
    document.getElementById('zoomInBtn').onclick = () => zoomCenter(1.25);
    document.getElementById('zoomOutBtn').onclick = () => zoomCenter(1 / 1.25);
    document.getElementById('zoomResetBtn').onclick = () => focusTarget('all');

    // Cursor-centered mouse wheel zoom
    const vp = document.getElementById('svgViewport');
    vp.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomAtClient(ev.clientX, ev.clientY, factor);
    }, { passive: false });

    // Prevent context menu when right-dragging to pan
    vp.addEventListener('contextmenu', (ev) => ev.preventDefault());

    // Start pan on empty canvas (left click in select/pan mode, middle/right click anywhere, or Space+drag)
    vp.addEventListener('mousedown', (ev) => {
      const isPanGesture =
        ev.button === 1 ||
        ev.button === 2 ||
        spaceHeld ||
        mode === 'pan' ||
        (ev.button === 0 && mode === 'select' && (ev.target.id === 'boardSvg' || ev.target.tagName === 'rect' && !ev.target.classList.contains('hole-hit')));

      if (isPanGesture) {
        ev.preventDefault();
        activeDrag = {
          kind: 'pan',
          startClientX: ev.clientX,
          startClientY: ev.clientY,
          origCamX: cam.x,
          origCamY: cam.y,
          moved: false,
        };
        updateViewportCursor();
      }
    });

    window.addEventListener('mousemove', (ev) => {
      const wPt = screenToWorld(ev.clientX, ev.clientY);
      lastMouseWorld = wPt;

      if (mode === 'wire' && wireStartHole && !activeDrag) {
        renderTempWire(wPt);
      }

      if (!activeDrag) return;

      if (activeDrag.kind === 'pan') {
        const dx = ev.clientX - activeDrag.startClientX;
        const dy = ev.clientY - activeDrag.startClientY;
        if (Math.hypot(dx, dy) > 3) activeDrag.moved = true;
        cam.x = activeDrag.origCamX + dx;
        cam.y = activeDrag.origCamY + dy;
        applyCamera();
        return;
      }

      if (activeDrag.kind === 'motor') {
        const m = getMotors().find((x) => x.id === activeDrag.motorId);
        if (!m) return;
        const dx = wPt.x - activeDrag.startW.x;
        const dy = wPt.y - activeDrag.startW.y;
        if (Math.hypot(dx, dy) > 2) {
          if (!activeDrag.moved) {
            pushUndo();
            activeDrag.moved = true;
          }
          m.x = Math.round(activeDrag.origX + dx);
          m.y = Math.round(activeDrag.origY + dy);
          render();
        }
        return;
      }

      if (activeDrag.kind === 'psu') {
        const psu = getPsu(activeDrag.psuId || 'PSU');
        const dx = wPt.x - activeDrag.startW.x;
        const dy = wPt.y - activeDrag.startW.y;
        if (Math.hypot(dx, dy) > 2) {
          if (!activeDrag.moved) {
            pushUndo();
            activeDrag.moved = true;
          }
          psu.x = Math.round(activeDrag.origX + dx);
          psu.y = Math.round(activeDrag.origY + dy);
          render();
        }
        return;
      }

      if (activeDrag.kind === 'module') {
        const mod = state.modules.find((m) => m.id === activeDrag.modId);
        if (!mod) return;
        const dx = wPt.x - activeDrag.startW.x;
        const dy = wPt.y - activeDrag.startW.y;
        const dCol = Math.round(dx / PITCH);
        const dRow = Math.round(-dy / PITCH);
        // Allow dragging seamlessly between BB1 and BB2
        const targetBoard = wPt.x > (BOARD_POS.BB1.x + BOARD_W + BOARD_POS.BB2.x) / 2 ? 'BB2' : 'BB1';
        if (dCol !== 0 || dRow !== 0 || targetBoard !== mod.board) {
          const def = MODULE_DEFS[mod.type];
          const maxRow = ROWS - (def.twoPin ? def.spanRows : def.lengthRows - 1);
          const maxColIdx = def.twoPin ? COLS.length - 1 : COLS.length - 1 - def.widthHoles;
          const boardShiftCols = targetBoard === activeDrag.origBoard ? 0 : Math.round((BOARD_POS[activeDrag.origBoard].x - BOARD_POS[targetBoard].x) / PITCH);
          const newIdx = Math.max(0, Math.min(maxColIdx, COLS.indexOf(activeDrag.origCol) + dCol + boardShiftCols));
          const newRow = Math.max(1, Math.min(maxRow, activeDrag.origRow + dRow));
          const newCol = COLS[newIdx];
          if (newRow !== mod.row || newCol !== mod.col || targetBoard !== mod.board) {
            if (!activeDrag.moved) {
              pushUndo();
              activeDrag.moved = true;
            }
            mod.board = targetBoard;
            mod.col = newCol;
            mod.row = newRow;
            const appliedDCol = newIdx - COLS.indexOf(activeDrag.origCol);
            const appliedDRow = newRow - activeDrag.origRow;
            moveAttachedWireEnds(activeDrag.attachedEnds || [], targetBoard, appliedDCol, appliedDRow);
            render();
          }
        }
        return;
      }

      if (activeDrag.kind === 'wireEnd') {
        const w = state.wires.find((x) => x.id === activeDrag.wireId);
        if (!w) return;
        const snapped = findNearestHole(wPt.x, wPt.y, 16);
        if (snapped) {
          showTooltip(`Snap: ${formatHole(snapped)}`, ev.clientX, ev.clientY);
          if (holeKey(w[activeDrag.endKey]) !== holeKey(snapped)) {
            if (!activeDrag.moved) {
              pushUndo();
              activeDrag.moved = true;
            }
            w[activeDrag.endKey] = snapped;
            w.motorLead = w.from.board === 'MOTOR' || w.to.board === 'MOTOR';
            render();
          }
        } else {
          hideTooltip();
        }
        return;
      }

      if (activeDrag.kind === 'wireCurve') {
        const w = state.wires.find((x) => x.id === activeDrag.wireId);
        if (!w) return;
        if (!activeDrag.moved) {
          pushUndo();
          activeDrag.moved = true;
        }
        const p1 = holeToXY(w.from);
        const p2 = holeToXY(w.to);
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist;
        const ny = dx / dist;
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        // Quadratic Bezier midpoint offset = 0.5 * curve, so multiply projection by 2
        const proj = ((wPt.x - mx) * nx + (wPt.y - my) * ny) * 2;
        w.curve = Math.max(-180, Math.min(180, Math.round(proj)));
        render();
      }
    });

    window.addEventListener('mouseup', () => {
      if (activeDrag) {
        const wasMoved = activeDrag.moved;
        const kind = activeDrag.kind;
        activeDrag = null;
        hideTooltip();
        updateViewportCursor();
        if (wasMoved && kind !== 'pan') persistLocal();
        if (kind === 'pan' && !wasMoved && mode === 'select') {
          selection = null;
          render();
        }
      }
    });

    // Export / Import / Save
    document.getElementById('exportJsonBtn').onclick = () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cdpr-breadboard-layout.json';
      a.click();
      URL.revokeObjectURL(url);
    };

    document.getElementById('importJsonInput').onchange = async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!Array.isArray(parsed.modules) || !Array.isArray(parsed.wires)) throw new Error('Invalid breadboard JSON');
        pushUndo();
        state = migrateSavedState(parsed);
        selection = null;
        persistLocal();
        render();
        showToast('Imported breadboard JSON');
      } catch (err) {
        showToast(`Import failed: ${err.message}`);
      }
      ev.target.value = '';
    };

    document.getElementById('saveDiskBtn').onclick = async () => {
      persistLocal();
      const payload = JSON.stringify(state);
      try {
        const res = await fetch('/api/layout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        lastDiskSavedJson = payload;
        showToast('Saved layout to breadboard_app/breadboard_layout.json');
      } catch {
        showToast('Saved to browser storage');
      }
    };

    // Keyboard shortcuts
    window.addEventListener('keydown', (ev) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (ev.code === 'Space') {
        ev.preventDefault();
        if (!spaceHeld) {
          spaceHeld = true;
          updateViewportCursor();
        }
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        document.getElementById('undoBtn').click();
      } else if (ev.key === 'Escape') {
        wireStartHole = null;
        document.getElementById('layerTempWire').innerHTML = '';
        selection = null;
        render();
      } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
        if (selection?.kind === 'wire') {
          pushUndo();
          state.wires = state.wires.filter((x) => x.id !== selection.id);
          selection = null;
          persistLocal();
          render();
        }
      } else if (ev.key.toLowerCase() === 'w') {
        document.querySelector('.tool-btn[data-mode="wire"]').click();
      } else if (ev.key.toLowerCase() === 'v') {
        document.querySelector('.tool-btn[data-mode="select"]').click();
      } else if (ev.key.toLowerCase() === 'h') {
        document.querySelector('.tool-btn[data-mode="pan"]').click();
      } else if (ev.key.toLowerCase() === 'd') {
        document.querySelector('.tool-btn[data-mode="delete"]').click();
      } else if (ev.key.toLowerCase() === 'f') {
        toggleFullscreenWorkspace();
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        toggleSidebarBtn.click();
      } else if (ev.key === '0') {
        focusTarget('all');
      } else if (ev.key === '=' || ev.key === '+') {
        zoomCenter(1.2);
      } else if (ev.key === '-') {
        zoomCenter(1 / 1.2);
      }
    });

    window.addEventListener('keyup', (ev) => {
      if (ev.code === 'Space') {
        spaceHeld = false;
        updateViewportCursor();
      }
    });

    window.addEventListener('resize', () => applyCamera());

    fetch('/api/layout')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.exists && data.layout) {
          if (!localStorage.getItem('cdpr_breadboard_state_v2')) {
            state = migrateSavedState(data.layout);
            lastDiskSavedJson = JSON.stringify(state);
            render();
          } else if (JSON.stringify(data.layout) === JSON.stringify(state)) {
            lastDiskSavedJson = JSON.stringify(state);
          }
        }
      })
      .catch(() => {});

    // Silent background auto-save every 10 seconds + flush on tab hide/close
    setInterval(() => silentSaveToDisk(false), 10000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') silentSaveToDisk(true);
    });
    window.addEventListener('pagehide', () => silentSaveToDisk(true));
  }

  initUI();
  render();
  focusTarget('all');
})();
