'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.KiCadPathParser = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  function parseSexp(text) {
    const tokens = [];
    const n = text.length;
    let i = 0;
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        i++;
      } else if (c === '(' || c === ')') {
        tokens.push(c);
        i++;
      } else if (c === '"') {
        let j = i + 1;
        let out = '';
        while (j < n) {
          if (text[j] === '\\' && j + 1 < n) {
            out += text[j + 1];
            j += 2;
          } else if (text[j] === '"') {
            break;
          } else {
            out += text[j];
            j++;
          }
        }
        tokens.push({ str: out });
        i = j + 1;
      } else {
        let j = i;
        while (
          j < n &&
          text[j] !== ' ' &&
          text[j] !== '\t' &&
          text[j] !== '\r' &&
          text[j] !== '\n' &&
          text[j] !== '(' &&
          text[j] !== ')'
        ) {
          j++;
        }
        tokens.push(text.slice(i, j));
        i = j;
      }
    }

    const root = [];
    const stack = [root];
    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      if (tok === '(') {
        const arr = [];
        stack[stack.length - 1].push(arr);
        stack.push(arr);
      } else if (tok === ')') {
        if (stack.length > 1) stack.pop();
      } else if (typeof tok === 'object') {
        stack[stack.length - 1].push(tok.str);
      } else {
        stack[stack.length - 1].push(tok);
      }
    }
    return root[0] || [];
  }

  function findChild(node, tag) {
    if (!Array.isArray(node)) return null;
    for (let i = 1; i < node.length; i++) {
      if (Array.isArray(node[i]) && node[i][0] === tag) return node[i];
    }
    return null;
  }

  function findChildren(node, tag) {
    const out = [];
    if (!Array.isArray(node)) return out;
    for (let i = 1; i < node.length; i++) {
      if (Array.isArray(node[i]) && node[i][0] === tag) out.push(node[i]);
    }
    return out;
  }

  function parseSymbolPins(symText) {
    const symMap = {};
    if (!symText) return symMap;
    const tree = parseSexp(symText);
    for (let i = 1; i < tree.length; i++) {
      const node = tree[i];
      if (!Array.isArray(node) || node[0] !== 'symbol') continue;
      const symName = String(node[1] || '');
      const pins = {};
      function walk(arr) {
        for (let k = 0; k < arr.length; k++) {
          const ch = arr[k];
          if (!Array.isArray(ch) || !ch.length) continue;
          if (ch[0] === 'pin') {
            const nameNode = findChild(ch, 'name');
            const numNode = findChild(ch, 'number');
            const pnum = numNode ? String(numNode[1] || '') : '';
            const pname = nameNode ? String(nameNode[1] || '') : '';
            if (pnum) pins[pnum] = pname === '~' ? '' : pname;
          } else {
            walk(ch);
          }
        }
      }
      walk(node.slice(2));
      if (Object.keys(pins).length > 0) {
        symMap[symName] = pins;
      }
    }
    return symMap;
  }

  function parseSchematicRefToSym(schText) {
    const refToSym = {};
    if (!schText) return refToSym;
    const tree = parseSexp(schText);
    for (let i = 1; i < tree.length; i++) {
      const node = tree[i];
      if (!Array.isArray(node) || node[0] !== 'symbol') continue;
      const libNode = findChild(node, 'lib_id');
      if (!libNode) continue;
      const libId = String(libNode[1] || '');
      const symName = libId.includes(':') ? libId.split(':').pop() : libId;
      let ref = '';
      for (let k = 1; k < node.length; k++) {
        const ch = node[k];
        if (Array.isArray(ch) && ch[0] === 'property' && ch[1] === 'Reference') {
          ref = String(ch[2] || '');
          break;
        }
      }
      if (ref && symName) {
        refToSym[ref] = symName;
      }
    }
    return refToSym;
  }

  function cleanNetName(raw) {
    if (!raw) return '';
    return String(raw).replace(/^\/+/, '');
  }

  function isUnconnectedNet(name) {
    return !name || name.toLowerCase().startsWith('unconnected-');
  }

  function transformPoint(fx, fy, fangDeg, lx, ly) {
    const rad = (fangDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: round4(fx + lx * cos + ly * sin),
      y: round4(fy - lx * sin + ly * cos),
    };
  }

  function round4(v) {
    return Math.round(v * 10000) / 10000;
  }

  function snapKey(x, y) {
    return `${Math.round(x * 20)},${Math.round(y * 20)}`;
  }

  function ipc2221Ampacity(widthMm, copperOz, deltaTC) {
    const oz = copperOz || 1.0;
    const dt = deltaTC || 10.0;
    const widthMils = widthMm * 39.3701;
    const thicknessMils = oz * 1.378;
    const areaMils2 = widthMils * thicknessMils;
    if (areaMils2 <= 0) return 0;
    const amps = 0.048 * Math.pow(dt, 0.44) * Math.pow(areaMils2, 0.725);
    return Math.round(amps * 100) / 100;
  }

  function classifyPath(canonicalName, subNetNames) {
    const allNames = [canonicalName, ...subNetNames].map((n) => cleanNetName(n).toUpperCase());
    const joined = allNames.join(' ');

    if (allNames.some((n) => n === 'GND' || n.startsWith('GND_') || n.endsWith('_GND'))) {
      return {
        category: 'gnd',
        categoryLabel: 'Ground Return',
        voltage: '0V Ref',
        currentHint: 'Motor + logic return path',
        color: '#38bdf8',
        priority: 50,
      };
    }
    if (allNames.some((n) => n.includes('VMOT') || n === 'VM' || n.includes('12V') || n.includes('24V'))) {
      return {
        category: 'power_vmot',
        categoryLabel: 'Motor Power',
        voltage: '12–24V DC',
        currentHint: 'High current (up to ~4–6A peak)',
        color: '#ff4d4f',
        priority: 10,
      };
    }
    if (allNames.some((n) => n.includes('5V') || n.includes('VUSB') || n.includes('VIN'))) {
      return {
        category: 'power_5v',
        categoryLabel: '5V Supply',
        voltage: '5V DC',
        currentHint: 'Logic / USB power',
        color: '#fb7185',
        priority: 15,
      };
    }
    if (allNames.some((n) => n.includes('3V3') || n.includes('VIO'))) {
      return {
        category: 'power_3v3',
        categoryLabel: '3.3V Logic Rail',
        voltage: '3.3V DC',
        currentHint: 'Low current (~50–150 mA)',
        color: '#22c55e',
        priority: 20,
      };
    }
    if (/_(1A|1B|2A|2B)$/.test(cleanNetName(canonicalName).toUpperCase()) ||
        allNames.some((n) => /_(1A|1B|2A|2B)$/.test(n))) {
      const mMatch = joined.match(/(?:CH|M)(\d)/);
      const chIdx = mMatch ? Number(mMatch[1]) : 1;
      const coilPalette = ['#ff9f1c', '#f59e0b', '#fb923c', '#eab308'];
      const color = coilPalette[(chIdx - 1) % coilPalette.length];
      return {
        category: 'motor_coil',
        categoryLabel: 'Motor Coil',
        voltage: '12–24V PWM',
        currentHint: 'Bipolar coil drive (~0.8–1.4A RMS)',
        color,
        priority: 30 + chIdx,
      };
    }
    if (allNames.some((n) => n.includes('STEP'))) {
      return {
        category: 'signal_step',
        categoryLabel: 'STEP Signal',
        voltage: '3.3V Logic',
        currentHint: 'Digital step pulses (<1 mA)',
        color: '#06b6d4',
        priority: 40,
      };
    }
    if (allNames.some((n) => n.includes('DIR'))) {
      return {
        category: 'signal_dir',
        categoryLabel: 'DIR Signal',
        voltage: '3.3V Logic',
        currentHint: 'Direction control (<1 mA)',
        color: '#a855f7',
        priority: 42,
      };
    }
    if (allNames.some((n) => n === 'EN' || n.includes('_EN') || n.startsWith('EN_'))) {
      return {
        category: 'signal_en',
        categoryLabel: 'ENABLE Signal',
        voltage: '3.3V Active-Low',
        currentHint: 'Driver enable (<1 mA, pull-up)',
        color: '#ec4899',
        priority: 44,
      };
    }
    if (allNames.some((n) => n.includes('AUX') || n.includes('ESTOP') || n.includes('TX') || n.includes('RX'))) {
      return {
        category: 'signal_aux',
        categoryLabel: 'Aux / Comm',
        voltage: '3.3V Logic',
        currentHint: 'Auxiliary I/O (<5 mA)',
        color: '#84cc16',
        priority: 46,
      };
    }
    return {
      category: 'other',
      categoryLabel: 'Signal',
      voltage: 'Signal',
      currentHint: 'Board net',
      color: '#94a3b8',
      priority: 60,
    };
  }

  function classifyComponentRole(fp) {
    const ref = fp.ref || '';
    const val = (fp.value || '').toUpperCase();
    const fpName = (fp.footprint || '').toUpperCase();

    if (ref.startsWith('JP') || val.includes('JMP') || fpName.includes('JUMPER')) return 'jumper';
    if (ref.startsWith('H') || fpName.includes('MOUNTINGHOLE')) return 'mounting';
    if (ref.startsWith('A') || val.includes('TMC') || fpName.includes('TMC2208')) return 'driver';
    if (ref.startsWith('U') || val.includes('XIAO') || val.includes('ESP32') || val.includes('NANO')) return 'mcu';
    if (fpName.includes('TERMINALBLOCK') || val.includes('VMOT') || val.includes('12V')) return 'power_in';
    if (fpName.includes('CONN_2X06') || val.includes('LOGIC_2X6') || val.includes('BANK_')) return 'idc_bus';
    if (val.includes('MOTOR') || /^M\d_/.test(val) || fpName.includes('CONN_1X04')) return 'motor_conn';
    if (ref.startsWith('J')) return 'connector';
    if (ref.startsWith('C')) return 'capacitor';
    if (ref.startsWith('R')) return 'resistor';
    return 'part';
  }

  function pickCanonicalName(subNetNames) {
    const cleaned = subNetNames.map(cleanNetName).filter(Boolean);
    if (!cleaned.length) return 'NET';
    const sorted = [...cleaned].sort((a, b) => {
      const score = (name) => {
        const u = name.toUpperCase();
        if (u === 'GND') return -100;
        if (u === 'VMOT') return -95;
        if (u === '+3V3') return -90;
        if (u === '+3V3_IN') return -85;
        if (u === '+3V3_A' || u === '+3V3_B') return -82;
        if (u === 'EN_BUS' || u === 'EN_IN') return -78;
        let s = name.length;
        if (u.endsWith('_MID') || u.endsWith('_IN') || u.endsWith('_J6') || u.endsWith('_J6R')) s += 20;
        if (/_A\d$/.test(u) || /_M\d[A-Z]?$/.test(u)) s += 15;
        return s;
      };
      const diff = score(a) - score(b);
      return diff !== 0 ? diff : a.localeCompare(b);
    });
    const best = sorted[0];
    if (best.toUpperCase() === '+3V3_IN' && cleaned.some((n) => n.startsWith('+3V3'))) {
      return '+3V3';
    }
    if (best.toUpperCase() === 'EN_IN' || best.toUpperCase() === 'EN_BUS') {
      return 'EN';
    }
    return best;
  }

  function isSourcePad(pad, fp, pathCategory, boardHasMcu) {
    const role = fp.role;
    const pname = (pad.pinName || '').toUpperCase();

    if (pathCategory === 'power_vmot') {
      return role === 'power_in';
    }
    if (pathCategory === 'power_3v3' || pathCategory === 'power_5v') {
      if (boardHasMcu) {
        return role === 'mcu' && (pname.includes('3V3') || pname.includes('5V') || pname.includes('VUSB'));
      }
      return role === 'idc_bus' || role === 'power_in';
    }
    if (pathCategory === 'motor_coil') {
      return role === 'driver';
    }
    if (
      pathCategory === 'signal_step' ||
      pathCategory === 'signal_dir' ||
      pathCategory === 'signal_en' ||
      pathCategory === 'signal_aux'
    ) {
      if (boardHasMcu) {
        return role === 'mcu';
      }
      return role === 'idc_bus';
    }
    if (pathCategory === 'gnd') {
      // For GND, current returns FROM drivers/MCUs/caps TO power terminal or IDC ground
      return role === 'driver' || role === 'mcu';
    }
    return false;
  }

  function isSinkPad(pad, fp, pathCategory, boardHasMcu) {
    const role = fp.role;
    if (role === 'jumper' || role === 'mounting') return false;
    if (pathCategory === 'power_vmot') {
      return role === 'driver' || role === 'capacitor';
    }
    if (pathCategory === 'power_3v3' || pathCategory === 'power_5v') {
      if (boardHasMcu) {
        return role === 'driver' || role === 'idc_bus' || role === 'capacitor' || role === 'resistor';
      }
      return role === 'driver' || role === 'capacitor' || role === 'resistor';
    }
    if (pathCategory === 'motor_coil') {
      return role === 'motor_conn' || role === 'connector';
    }
    if (
      pathCategory === 'signal_step' ||
      pathCategory === 'signal_dir' ||
      pathCategory === 'signal_en' ||
      pathCategory === 'signal_aux'
    ) {
      if (boardHasMcu) {
        return role === 'driver' || role === 'idc_bus' || role === 'connector' || role === 'resistor';
      }
      return role === 'driver' || role === 'resistor';
    }
    if (pathCategory === 'gnd') {
      return role === 'power_in' || (!boardHasMcu && role === 'idc_bus');
    }
    return false;
  }

  function parseBoard(pcbText, options) {
    const opts = options || {};
    const symPins = parseSymbolPins(opts.symText || '');
    const refToSym = parseSchematicRefToSym(opts.schText || '');
    const tree = parseSexp(pcbText);

    const edgeLines = [];
    const boardTexts = [];
    const footprints = [];
    const segments = [];
    const vias = [];
    const zones = [];
    const layersPresent = new Set();

    // Parse top-level elements
    for (let i = 1; i < tree.length; i++) {
      const node = tree[i];
      if (!Array.isArray(node) || !node.length) continue;
      const tag = node[0];

      if (tag === 'gr_line') {
        const layerNode = findChild(node, 'layer');
        const layer = layerNode ? String(layerNode[1] || '') : '';
        const st = findChild(node, 'start');
        const en = findChild(node, 'end');
        if (layer === 'Edge.Cuts' && st && en) {
          edgeLines.push({
            x1: parseFloat(st[1]),
            y1: parseFloat(st[2]),
            x2: parseFloat(en[1]),
            y2: parseFloat(en[2]),
          });
        }
      } else if (tag === 'gr_rect') {
        const layerNode = findChild(node, 'layer');
        const layer = layerNode ? String(layerNode[1] || '') : '';
        const st = findChild(node, 'start');
        const en = findChild(node, 'end');
        if (layer === 'Edge.Cuts' && st && en) {
          const x1 = parseFloat(st[1]);
          const y1 = parseFloat(st[2]);
          const x2 = parseFloat(en[1]);
          const y2 = parseFloat(en[2]);
          edgeLines.push(
            { x1, y1, x2, y2: y1 },
            { x1: x2, y1, x2, y2 },
            { x1: x2, y1: y2, x2: x1, y2 },
            { x1, y1: y2, x2: x1, y2: y1 }
          );
        }
      } else if (tag === 'gr_text') {
        const text = String(node[1] || '');
        const at = findChild(node, 'at');
        const layerNode = findChild(node, 'layer');
        if (at && layerNode) {
          boardTexts.push({
            text,
            x: parseFloat(at[1]),
            y: parseFloat(at[2]),
            angle: at.length > 3 ? parseFloat(at[3]) : 0,
            layer: String(layerNode[1] || ''),
          });
        }
      } else if (tag === 'segment') {
        const st = findChild(node, 'start');
        const en = findChild(node, 'end');
        const w = findChild(node, 'width');
        const l = findChild(node, 'layer');
        const netNode = findChild(node, 'net');
        if (st && en && w && l) {
          const layer = String(l[1] || '');
          const rawNet = netNode ? String(netNode[netNode.length - 1] || '') : '';
          const net = cleanNetName(rawNet);
          const x1 = parseFloat(st[1]);
          const y1 = parseFloat(st[2]);
          const x2 = parseFloat(en[1]);
          const y2 = parseFloat(en[2]);
          const width = parseFloat(w[1]);
          const length = Math.hypot(x2 - x1, y2 - y1);
          layersPresent.add(layer);
          segments.push({
            id: `seg_${segments.length}`,
            x1,
            y1,
            x2,
            y2,
            width,
            length: round4(length),
            layer,
            net,
          });
        }
      } else if (tag === 'via') {
        const at = findChild(node, 'at');
        const sz = findChild(node, 'size');
        const dr = findChild(node, 'drill');
        const netNode = findChild(node, 'net');
        const layersNode = findChild(node, 'layers');
        if (at) {
          const rawNet = netNode ? String(netNode[netNode.length - 1] || '') : '';
          vias.push({
            id: `via_${vias.length}`,
            x: parseFloat(at[1]),
            y: parseFloat(at[2]),
            size: sz ? parseFloat(sz[1]) : 1.6,
            drill: dr ? parseFloat(dr[1]) : 0.8,
            layers: layersNode ? layersNode.slice(1).map(String) : ['F.Cu', 'B.Cu'],
            net: cleanNetName(rawNet),
          });
        }
      } else if (tag === 'zone') {
        const netNameNode = findChild(node, 'net_name');
        const netNode = findChild(node, 'net');
        const layerNode = findChild(node, 'layer');
        const rawNet = netNameNode
          ? String(netNameNode[1] || '')
          : netNode
            ? String(netNode[netNode.length - 1] || '')
            : '';
        const net = cleanNetName(rawNet);
        const layer = layerNode ? String(layerNode[1] || '') : 'B.Cu';
        const polygons = [];
        const fpolys = findChildren(node, 'filled_polygon');
        for (const fp of fpolys) {
          const ptsNode = findChild(fp, 'pts');
          if (!ptsNode) continue;
          const pts = [];
          for (let p = 1; p < ptsNode.length; p++) {
            const pt = ptsNode[p];
            if (Array.isArray(pt) && pt[0] === 'xy') {
              pts.push([round4(parseFloat(pt[1])), round4(parseFloat(pt[2]))]);
            }
          }
          if (pts.length >= 3) polygons.push(pts);
        }
        if (polygons.length > 0) {
          layersPresent.add(layer);
          zones.push({
            id: `zone_${zones.length}`,
            net,
            layer,
            polygons,
          });
        }
      } else if (tag === 'footprint') {
        const fpName = String(node[1] || '');
        const at = findChild(node, 'at');
        const fx = at ? parseFloat(at[1]) : 0;
        const fy = at ? parseFloat(at[2]) : 0;
        const fang = at && at.length > 3 ? parseFloat(at[3]) : 0;

        let ref = '';
        let value = '';
        for (const prop of findChildren(node, 'property')) {
          if (prop[1] === 'Reference') ref = String(prop[2] || '');
          else if (prop[1] === 'Value') value = String(prop[2] || '');
        }
        // Fallback for KiCad 6/7 fp_text reference/value
        if (!ref || !value) {
          for (const ft of findChildren(node, 'fp_text')) {
            if (ft[1] === 'reference' && !ref) ref = String(ft[2] || '');
            else if (ft[1] === 'value' && !value) value = String(ft[2] || '');
          }
        }

        const symName = refToSym[ref] || '';
        const pinNameTable = symPins[symName] || {};

        const graphics = [];
        for (const fl of findChildren(node, 'fp_line')) {
          const lyr = findChild(fl, 'layer');
          const lyrName = lyr ? String(lyr[1] || '') : '';
          if (lyrName !== 'F.SilkS' && lyrName !== 'F.Fab') continue;
          const st = findChild(fl, 'start');
          const en = findChild(fl, 'end');
          if (st && en) {
            const p1 = transformPoint(fx, fy, fang, parseFloat(st[1]), parseFloat(st[2]));
            const p2 = transformPoint(fx, fy, fang, parseFloat(en[1]), parseFloat(en[2]));
            graphics.push({ type: 'line', layer: lyrName, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
          }
        }
        for (const fr of findChildren(node, 'fp_rect')) {
          const lyr = findChild(fr, 'layer');
          const lyrName = lyr ? String(lyr[1] || '') : '';
          if (lyrName !== 'F.SilkS' && lyrName !== 'F.Fab') continue;
          const st = findChild(fr, 'start');
          const en = findChild(fr, 'end');
          if (st && en) {
            const x1 = parseFloat(st[1]);
            const y1 = parseFloat(st[2]);
            const x2 = parseFloat(en[1]);
            const y2 = parseFloat(en[2]);
            const corners = [
              transformPoint(fx, fy, fang, x1, y1),
              transformPoint(fx, fy, fang, x2, y1),
              transformPoint(fx, fy, fang, x2, y2),
              transformPoint(fx, fy, fang, x1, y2),
            ];
            graphics.push({ type: 'poly', layer: lyrName, pts: corners.map((c) => [c.x, c.y]) });
          }
        }
        for (const fc of findChildren(node, 'fp_circle')) {
          const lyr = findChild(fc, 'layer');
          const lyrName = lyr ? String(lyr[1] || '') : '';
          if (lyrName !== 'F.SilkS' && lyrName !== 'F.Fab') continue;
          const ctr = findChild(fc, 'center');
          const en = findChild(fc, 'end');
          if (ctr && en) {
            const c = transformPoint(fx, fy, fang, parseFloat(ctr[1]), parseFloat(ctr[2]));
            const e = transformPoint(fx, fy, fang, parseFloat(en[1]), parseFloat(en[2]));
            graphics.push({
              type: 'circle',
              layer: lyrName,
              cx: c.x,
              cy: c.y,
              r: round4(Math.hypot(e.x - c.x, e.y - c.y)),
            });
          }
        }

        const pads = [];
        for (const pd of findChildren(node, 'pad')) {
          const num = String(pd[1] || '');
          const padType = String(pd[2] || 'thru_hole');
          const shape = String(pd[3] || 'circle');
          const pat = findChild(pd, 'at');
          const psz = findChild(pd, 'size');
          const pdr = findChild(pd, 'drill');
          const pnet = findChild(pd, 'net');
          const lx = pat ? parseFloat(pat[1]) : 0;
          const ly = pat ? parseFloat(pat[2]) : 0;
          const pangle = pat && pat.length > 3 ? parseFloat(pat[3]) : fang;
          const pos = transformPoint(fx, fy, fang, lx, ly);
          const rawNet = pnet ? String(pnet[pnet.length - 1] || '') : '';
          const net = cleanNetName(rawNet);
          const pinName = pinNameTable[num] || '';
          pads.push({
            id: `${ref}_p${num}_${pads.length}`,
            ref,
            num,
            pinName,
            type: padType,
            shape,
            x: pos.x,
            y: pos.y,
            w: psz ? parseFloat(psz[1]) : 1.7,
            h: psz ? parseFloat(psz[2]) : 1.7,
            angle: pangle,
            drill: pdr ? parseFloat(pdr[1]) : 0,
            net,
          });
        }

        const fpObj = {
          ref,
          value,
          footprint: fpName,
          symbol: symName,
          x: fx,
          y: fy,
          angle: fang,
          graphics,
          pads,
          role: 'part',
        };
        fpObj.role = classifyComponentRole(fpObj);
        footprints.push(fpObj);
      }
    }

    // Compute board bounding box from Edge.Cuts (fallback to footprints/segments)
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const expandBox = (x, y) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };
    if (edgeLines.length > 0) {
      for (const l of edgeLines) {
        expandBox(l.x1, l.y1);
        expandBox(l.x2, l.y2);
      }
    } else {
      for (const s of segments) {
        expandBox(s.x1, s.y1);
        expandBox(s.x2, s.y2);
      }
      for (const fp of footprints) {
        expandBox(fp.x, fp.y);
      }
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 100;
      maxY = 80;
    }

    // Order Edge.Cuts into a clean closed polygon for board silhouette
    const boardPolygon = orderEdgePolygon(edgeLines);

    // Build Union-Find across KiCad sub-nets bridged by 0R jumpers
    const allSubNets = new Set();
    for (const s of segments) if (!isUnconnectedNet(s.net)) allSubNets.add(s.net);
    for (const v of vias) if (!isUnconnectedNet(v.net)) allSubNets.add(v.net);
    for (const z of zones) if (!isUnconnectedNet(z.net)) allSubNets.add(z.net);
    for (const fp of footprints) {
      for (const pd of fp.pads) {
        if (!isUnconnectedNet(pd.net)) allSubNets.add(pd.net);
      }
    }

    const parent = new Map();
    const find = (x) => {
      if (!parent.has(x)) parent.set(x, x);
      let r = x;
      while (parent.get(r) !== r) r = parent.get(r);
      let cur = x;
      while (cur !== r) {
        const nxt = parent.get(cur);
        parent.set(cur, r);
        cur = nxt;
      }
      return r;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    for (const net of allSubNets) find(net);

    const jumpers = [];
    for (const fp of footprints) {
      if (fp.role !== 'jumper' || fp.pads.length < 2) continue;
      const p1 = fp.pads[0];
      const p2 = fp.pads[1];
      const n1 = p1.net;
      const n2 = p2.net;
      if (!isUnconnectedNet(n1) && !isUnconnectedNet(n2)) {
        union(n1, n2);
      }
      jumpers.push({
        id: `jmp_${fp.ref}`,
        ref: fp.ref,
        value: fp.value,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        net1: n1,
        net2: n2,
        length: round4(Math.hypot(p2.x - p1.x, p2.y - p1.y)),
      });
    }

    // Group sub-nets by stitched path root
    const groupMap = new Map();
    for (const net of allSubNets) {
      const root = find(net);
      if (!groupMap.has(root)) groupMap.set(root, []);
      groupMap.get(root).push(net);
    }

    const fpByRef = new Map(footprints.map((f) => [f.ref, f]));
    const boardHasMcu = footprints.some((f) => f.role === 'mcu');

    // Build stitched paths with full subpaths & directional flow graph
    const subNetToPathId = {};
    const paths = [];

    for (const [, subNetList] of groupMap.entries()) {
      subNetList.sort();
      const canonicalName = pickCanonicalName(subNetList);
      const pathId = `path_${canonicalName.replace(/[^A-Za-z0-9_+-]/g, '_')}`;
      const meta = classifyPath(canonicalName, subNetList);
      const subNetSet = new Set(subNetList);

      for (const sn of subNetList) subNetToPathId[sn] = pathId;

      const pathSegs = segments.filter((s) => subNetSet.has(s.net));
      const pathVias = vias.filter((v) => subNetSet.has(v.net));
      const pathZones = zones.filter((z) => subNetSet.has(z.net));
      const pathJumpers = jumpers.filter((j) => subNetSet.has(j.net1) || subNetSet.has(j.net2));
      const pathPads = [];
      for (const fp of footprints) {
        for (const pd of fp.pads) {
          if (subNetSet.has(pd.net)) {
            pathPads.push({ ...pd, fpRole: fp.role, fpValue: fp.value });
          }
        }
      }

      // Compute sources and sinks
      const sources = [];
      const sinks = [];
      const passives = [];
      for (const pd of pathPads) {
        const fp = fpByRef.get(pd.ref);
        if (!fp || fp.role === 'jumper' || fp.role === 'mounting') continue;
        const pinDesc = {
          ref: pd.ref,
          value: fp.value,
          role: fp.role,
          pin: pd.num,
          pinName: pd.pinName || `Pin ${pd.num}`,
          subNet: pd.net,
          x: pd.x,
          y: pd.y,
        };
        if (fp.role === 'capacitor' || fp.role === 'resistor') {
          passives.push(pinDesc);
        } else if (isSourcePad(pd, fp, meta.category, boardHasMcu)) {
          sources.push(pinDesc);
        } else if (isSinkPad(pd, fp, meta.category, boardHasMcu)) {
          sinks.push(pinDesc);
        } else {
          sinks.push(pinDesc);
        }
      }

      // Build copper + jumper + via undirected graph to orient current flow from sources -> sinks
      const adj = new Map();
      const addEdge = (k1, k2, edgeObj) => {
        if (!adj.has(k1)) adj.set(k1, []);
        if (!adj.has(k2)) adj.set(k2, []);
        adj.get(k1).push({ to: k2, edge: edgeObj });
        adj.get(k2).push({ to: k1, edge: edgeObj });
      };

      for (const seg of pathSegs) {
        const k1 = snapKey(seg.x1, seg.y1);
        const k2 = snapKey(seg.x2, seg.y2);
        addEdge(k1, k2, { kind: 'segment', obj: seg, k1, k2 });
      }
      for (const jmp of pathJumpers) {
        const k1 = snapKey(jmp.x1, jmp.y1);
        const k2 = snapKey(jmp.x2, jmp.y2);
        addEdge(k1, k2, { kind: 'jumper', obj: jmp, k1, k2 });
      }
      // Also bridge nearby pads/segments in same subNet if slightly off grid (<= 0.45mm) or via copper zone
      if (pathZones.length > 0 && pathPads.length > 1) {
        // Connect pads on a poured zone to nearest segment endpoints or directly to sink for flow hint
        const zoneHub = `zone_hub_${pathId}`;
        for (const pd of pathPads) {
          addEdge(snapKey(pd.x, pd.y), zoneHub, { kind: 'zone_link', obj: null, k1: snapKey(pd.x, pd.y), k2: zoneHub });
        }
      }

      // BFS from source nodes to assign flow direction on every segment and jumper
      const dist = new Map();
      const queue = [];
      const seedPads = sources.length > 0 ? sources : sinks.slice(0, 1);
      for (const sp of seedPads) {
        const k = snapKey(sp.x, sp.y);
        if (!dist.has(k)) {
          dist.set(k, 0);
          queue.push(k);
        }
      }
      // If a pad didn't land on an exact segment endpoint, snap to nearest node within 0.6mm
      if (queue.length > 0) {
        const nodeCoords = new Map();
        for (const seg of pathSegs) {
          nodeCoords.set(snapKey(seg.x1, seg.y1), [seg.x1, seg.y1]);
          nodeCoords.set(snapKey(seg.x2, seg.y2), [seg.x2, seg.y2]);
        }
        for (const jmp of pathJumpers) {
          nodeCoords.set(snapKey(jmp.x1, jmp.y1), [jmp.x1, jmp.y1]);
          nodeCoords.set(snapKey(jmp.x2, jmp.y2), [jmp.x2, jmp.y2]);
        }
        for (const sp of seedPads) {
          const sk = snapKey(sp.x, sp.y);
          if (!adj.has(sk)) {
            let bestK = null;
            let bestD = 0.6;
            for (const [nk, [nx, ny]] of nodeCoords.entries()) {
              const d = Math.hypot(nx - sp.x, ny - sp.y);
              if (d < bestD) {
                bestD = d;
                bestK = nk;
              }
            }
            if (bestK && !dist.has(bestK)) {
              dist.set(bestK, 0);
              queue.push(bestK);
            }
          }
        }
      }

      let qi = 0;
      while (qi < queue.length) {
        const u = queue[qi++];
        const du = dist.get(u);
        const nbrs = adj.get(u) || [];
        for (const { to } of nbrs) {
          if (!dist.has(to)) {
            dist.set(to, du + 1);
            queue.push(to);
          }
        }
      }

      // Set flow orientation on segments & jumpers
      for (const seg of pathSegs) {
        const k1 = snapKey(seg.x1, seg.y1);
        const k2 = snapKey(seg.x2, seg.y2);
        const d1 = dist.has(k1) ? dist.get(k1) : 9999;
        const d2 = dist.has(k2) ? dist.get(k2) : 9999;
        seg.flowForward = d1 <= d2;
        seg.pathId = pathId;
        seg.hopDepth = Math.min(d1, d2);
      }
      for (const jmp of pathJumpers) {
        const k1 = snapKey(jmp.x1, jmp.y1);
        const k2 = snapKey(jmp.x2, jmp.y2);
        const d1 = dist.has(k1) ? dist.get(k1) : 9999;
        const d2 = dist.has(k2) ? dist.get(k2) : 9999;
        jmp.flowForward = d1 <= d2;
        jmp.pathId = pathId;
      }
      for (const via of pathVias) via.pathId = pathId;
      for (const zone of pathZones) zone.pathId = pathId;

      // Build individual subpath summaries (each KiCad net inside this stitched path)
      const subPaths = subNetList.map((sn) => {
        const snSegs = pathSegs.filter((s) => s.net === sn);
        const snVias = pathVias.filter((v) => v.net === sn);
        const snZones = pathZones.filter((z) => z.net === sn);
        const snPads = pathPads.filter((p) => p.net === sn && p.fpRole !== 'mounting');
        const snJumpers = pathJumpers
          .filter((j) => j.net1 === sn || j.net2 === sn)
          .map((j) => ({
            ref: j.ref,
            otherNet: j.net1 === sn ? j.net2 : j.net1,
          }));
        const widths = snSegs.map((s) => s.width);
        const minWidth = widths.length ? Math.min(...widths) : 0;
        const maxWidth = widths.length ? Math.max(...widths) : 0;
        const totalLength = round4(snSegs.reduce((acc, s) => acc + s.length, 0));
        const layers = Array.from(new Set([...snSegs.map((s) => s.layer), ...snZones.map((z) => z.layer)]));
        const minHop = snSegs.length ? Math.min(...snSegs.map((s) => s.hopDepth)) : 9999;

        return {
          name: sn,
          pathId,
          segmentCount: snSegs.length,
          viaCount: snVias.length,
          hasZone: snZones.length > 0,
          layers,
          minWidth: round4(minWidth),
          maxWidth: round4(maxWidth),
          totalLength,
          ampacityA: minWidth > 0 ? ipc2221Ampacity(minWidth, 1.0, 10.0) : snZones.length > 0 ? 5.0 : 0,
          jumpers: snJumpers,
          hopOrder: minHop,
          pins: snPads
            .filter((p) => p.fpRole !== 'jumper')
            .map((p) => ({
              ref: p.ref,
              value: p.fpValue,
              role: p.fpRole,
              pin: p.num,
              pinName: p.pinName || `Pin ${p.num}`,
              x: p.x,
              y: p.y,
            })),
        };
      });

      subPaths.sort((a, b) => a.hopOrder - b.hopOrder || a.name.localeCompare(b.name));

      const allWidths = pathSegs.map((s) => s.width);
      const minWidth = allWidths.length ? Math.min(...allWidths) : 0;
      const maxWidth = allWidths.length ? Math.max(...allWidths) : 0;
      const totalLength = round4(pathSegs.reduce((acc, s) => acc + s.length, 0));
      const layers = Array.from(new Set([...pathSegs.map((s) => s.layer), ...pathZones.map((z) => z.layer)]));

      // Build human-readable summary of where current goes
      const fmtPinList = (list) => {
        const seen = new Set();
        const out = [];
        for (const item of list) {
          const label = `${item.ref}.${item.pin}${item.pinName && item.pinName !== `Pin ${item.pin}` ? ` (${item.pinName})` : ''}`;
          if (!seen.has(label)) {
            seen.add(label);
            out.push(label);
          }
        }
        return out;
      };

      const sourceLabels = fmtPinList(sources);
      const sinkLabels = fmtPinList(sinks);
      const jumperRefs = pathJumpers.map((j) => j.ref).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

      let flowSummary = '';
      if (meta.category === 'motor_coil') {
        flowSummary = `${sourceLabels.join(', ') || 'Driver'} ⇄ ${sinkLabels.join(', ') || 'Motor'} (chopped coil current)`;
      } else if (meta.category === 'gnd') {
        flowSummary = `Return from ${sourceLabels.length} active pins & ${passives.length} caps → ${sinkLabels.join(', ') || 'GND return'}`;
      } else if (sourceLabels.length && sinkLabels.length) {
        const viaTxt = jumperRefs.length ? ` via ${jumperRefs.join(', ')}` : '';
        flowSummary = `${sourceLabels.join(', ')}${viaTxt} → ${sinkLabels.join(', ')}`;
      } else if (sourceLabels.length) {
        flowSummary = `From ${sourceLabels.join(', ')}`;
      } else if (sinkLabels.length) {
        flowSummary = `Connects ${sinkLabels.join(', ')}`;
      } else {
        flowSummary = `${subPaths.length} copper subpath${subPaths.length === 1 ? '' : 's'}`;
      }

      paths.push({
        id: pathId,
        name: canonicalName,
        ...meta,
        bidirectional: meta.category === 'motor_coil',
        subPaths,
        subNetNames: subNetList,
        jumpers: jumperRefs,
        viaCount: pathVias.length,
        hasZone: pathZones.length > 0,
        layers,
        segmentCount: pathSegs.length,
        minWidth: round4(minWidth),
        maxWidth: round4(maxWidth),
        totalLength,
        ampacityA: minWidth > 0 ? ipc2221Ampacity(minWidth, 1.0, 10.0) : pathZones.length > 0 ? 5.0 : 0,
        sources,
        sinks,
        passives,
        flowSummary,
      });
    }

    paths.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, undefined, { numeric: true }));

    // Annotate pads with their pathId
    for (const fp of footprints) {
      for (const pd of fp.pads) {
        pd.pathId = subNetToPathId[pd.net] || null;
      }
    }

    return {
      bounds: {
        minX: round4(minX),
        minY: round4(minY),
        maxX: round4(maxX),
        maxY: round4(maxY),
        width: round4(maxX - minX),
        height: round4(maxY - minY),
      },
      layers: Array.from(layersPresent).sort(),
      edgeLines,
      boardPolygon,
      boardTexts,
      footprints,
      segments,
      vias,
      zones,
      jumpers,
      paths,
      stats: {
        pathCount: paths.length,
        subPathCount: allSubNets.size,
        segmentCount: segments.length,
        jumperCount: jumpers.length,
        viaCount: vias.length,
        componentCount: footprints.filter((f) => f.role !== 'mounting' && f.role !== 'jumper').length,
      },
    };
  }

  function orderEdgePolygon(edgeLines) {
    if (!edgeLines.length) return [];
    const remaining = edgeLines.map((l) => ({ ...l }));
    const poly = [[remaining[0].x1, remaining[0].y1], [remaining[0].x2, remaining[0].y2]];
    remaining.shift();
    while (remaining.length > 0) {
      const last = poly[poly.length - 1];
      let bestIdx = -1;
      let bestDist = Infinity;
      let reverse = false;
      for (let i = 0; i < remaining.length; i++) {
        const l = remaining[i];
        const d1 = Math.hypot(l.x1 - last[0], l.y1 - last[1]);
        const d2 = Math.hypot(l.x2 - last[0], l.y2 - last[1]);
        if (d1 < bestDist) {
          bestDist = d1;
          bestIdx = i;
          reverse = false;
        }
        if (d2 < bestDist) {
          bestDist = d2;
          bestIdx = i;
          reverse = true;
        }
      }
      if (bestIdx === -1 || bestDist > 1.0) break;
      const seg = remaining.splice(bestIdx, 1)[0];
      poly.push(reverse ? [seg.x1, seg.y1] : [seg.x2, seg.y2]);
    }
    return poly;
  }

  return {
    parseSexp,
    parseBoard,
    parseSymbolPins,
    parseSchematicRefToSym,
    ipc2221Ampacity,
  };
});
