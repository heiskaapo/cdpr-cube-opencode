'use strict';

(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    boards: [],
    currentBoardId: null,
    board: null,
    pathById: new Map(),

    // View & interaction state
    flippedBottom: false,
    traceMode: 'full', // 'full' (across jumpers) | 'subpath' (single KiCad net)
    flowAnim: true,
    multiPin: false,
    layers: {
      'B.Cu': true,
      'F.Cu': true,
      jumpers: true,
      zones: true,
      components: true,
      callouts: true,
    },

    // Selection / highlight state
    hovered: null, // { pathId, subNet, kind, detail, x, y }
    pinnedPathIds: new Set(),
    pinnedSubNet: null, // optional single subpath pin
    expandedPathIds: new Set(),
    beaconPin: null, // { x, y, color }

    // Filters
    searchQuery: '',
    categoryFilter: 'all',

    // Pan / Zoom in board mm -> viewport transform
    view: {
      scale: 6,
      tx: 0,
      ty: 0,
    },
  };

  // DOM refs
  const els = {
    boardSubtitle: document.getElementById('boardSubtitle'),
    boardSelect: document.getElementById('boardSelect'),
    reloadBtn: document.getElementById('reloadBtn'),
    fileInput: document.getElementById('fileInput'),
    flipBtn: document.getElementById('flipBtn'),
    flipLabel: document.getElementById('flipLabel'),
    traceModeBtn: document.getElementById('traceModeBtn'),
    traceModeLabel: document.getElementById('traceModeLabel'),
    flowAnimBtn: document.getElementById('flowAnimBtn'),
    multiPinBtn: document.getElementById('multiPinBtn'),
    searchInput: document.getElementById('searchInput'),
    catFilters: document.getElementById('catFilters'),
    pathList: document.getElementById('pathList'),
    canvasStage: document.getElementById('canvasStage'),
    boardSvg: document.getElementById('boardSvg'),
    viewportGroup: document.getElementById('viewportGroup'),
    boardFlipGroup: document.getElementById('boardFlipGroup'),
    layerSubstrate: document.getElementById('layerSubstrate'),
    layerZones: document.getElementById('layerZones'),
    layerBCu: document.getElementById('layerBCu'),
    layerFCu: document.getElementById('layerFCu'),
    layerVias: document.getElementById('layerVias'),
    layerPads: document.getElementById('layerPads'),
    layerJumpers: document.getElementById('layerJumpers'),
    layerComponents: document.getElementById('layerComponents'),
    layerFlowOverlay: document.getElementById('layerFlowOverlay'),
    layerHitTargets: document.getElementById('layerHitTargets'),
    layerBeacons: document.getElementById('layerBeacons'),
    layerCallouts: document.getElementById('layerCallouts'),
    toggleBCu: document.getElementById('toggleBCu'),
    toggleFCu: document.getElementById('toggleFCu'),
    toggleJumpers: document.getElementById('toggleJumpers'),
    toggleZones: document.getElementById('toggleZones'),
    toggleComponents: document.getElementById('toggleComponents'),
    toggleCallouts: document.getElementById('toggleCallouts'),
    pinnedBanner: document.getElementById('pinnedBanner'),
    pinnedText: document.getElementById('pinnedText'),
    clearPinsBtn: document.getElementById('clearPinsBtn'),
    floatingTooltip: document.getElementById('floatingTooltip'),
    statusHint: document.getElementById('statusHint'),
    zoomInBtn: document.getElementById('zoomInBtn'),
    zoomOutBtn: document.getElementById('zoomOutBtn'),
    fitBtn: document.getElementById('fitBtn'),
    dropOverlay: document.getElementById('dropOverlay'),
    inspectorBody: document.getElementById('inspectorBody'),
  };

  // Indexed SVG elements for fast highlight updates without re-rendering full DOM
  let domIndex = {
    segments: [],
    zones: [],
    vias: [],
    pads: [],
    jumpers: [],
    components: [],
  };

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function jumperArcPath(j) {
    const dx = j.x2 - j.x1;
    const dy = j.y2 - j.y1;
    const len = Math.hypot(dx, dy) || 1;
    const lift = Math.min(2.6, Math.max(1.1, len * 0.14));
    const nx = -dy / len;
    const ny = dx / len;
    const cx = (j.x1 + j.x2) / 2 + nx * lift;
    const cy = (j.y1 + j.y2) / 2 + ny * lift;
    return {
      d: `M ${j.x1} ${j.y1} Q ${cx.toFixed(3)} ${cy.toFixed(3)} ${j.x2} ${j.y2}`,
      mx: (j.x1 + 2 * cx + j.x2) / 4,
      my: (j.y1 + 2 * cy + j.y2) / 4,
    };
  }

  // ---- Data Loading ----
  async function loadBoardList() {
    const res = await fetch('/api/boards');
    const data = await res.json();
    state.boards = data.boards || [];
    els.boardSelect.innerHTML = '';
    for (const b of state.boards) {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = b.title;
      els.boardSelect.appendChild(opt);
    }
    if (state.boards.length > 0) {
      await loadBoardById(state.boards[0].id);
    }
  }

  async function loadBoardById(boardId) {
    els.boardSubtitle.textContent = 'Parsing KiCad PCB…';
    const res = await fetch(`/api/board?id=${encodeURIComponent(boardId)}`);
    const data = await res.json();
    if (data.error) {
      els.boardSubtitle.textContent = `Error: ${data.error}`;
      return;
    }
    state.currentBoardId = boardId;
    els.boardSelect.value = boardId;
    applyBoardData(data);
  }

  function applyBoardData(boardData) {
    state.board = boardData;
    state.pathById = new Map(boardData.paths.map((p) => [p.id, p]));
    state.hovered = null;
    state.pinnedPathIds.clear();
    state.pinnedSubNet = null;
    state.expandedPathIds.clear();
    state.beaconPin = null;
    state.traceMode = 'full';
    syncPinnedBanner();
    syncToolbarButtons();

    const dims = `${boardData.bounds.width.toFixed(1)}×${boardData.bounds.height.toFixed(1)} mm`;
    els.boardSubtitle.textContent = `${dims} · ${boardData.stats.pathCount} paths · ${boardData.stats.subPathCount} sub · ${boardData.stats.jumperCount} JMP`;

    // Size userSpaceOnUse glow filters to board bounds so horizontal/vertical lines never clip
    ['glowStrong', 'glowSoft'].forEach((fid) => {
      const f = document.getElementById(fid);
      if (f) {
        f.setAttribute('x', String(boardData.bounds.minX - 25));
        f.setAttribute('y', String(boardData.bounds.minY - 25));
        f.setAttribute('width', String(boardData.bounds.width + 50));
        f.setAttribute('height', String(boardData.bounds.height + 50));
      }
    });

    // Show/hide F.Cu & Jumpers toggles based on board contents
    const hasFCu = boardData.layers.includes('F.Cu');
    const hasBCu = boardData.layers.includes('B.Cu');
    els.toggleFCu.classList.toggle('disabled', !hasFCu);
    els.toggleBCu.classList.toggle('disabled', !hasBCu);
    els.toggleJumpers.classList.toggle('disabled', boardData.jumpers.length === 0);
    els.toggleZones.classList.toggle('disabled', boardData.zones.length === 0);

    renderBoardSvg();
    fitBoardToView();
    renderPathList();
    updateHighlights();
    renderInspector();
  }

  // ---- SVG Rendering ----
  function clearGroup(g) {
    while (g.firstChild) g.removeChild(g.firstChild);
  }

  function renderBoardSvg() {
    const b = state.board;
    if (!b) return;

    [
      els.layerSubstrate,
      els.layerZones,
      els.layerBCu,
      els.layerFCu,
      els.layerVias,
      els.layerPads,
      els.layerJumpers,
      els.layerComponents,
      els.layerFlowOverlay,
      els.layerHitTargets,
      els.layerBeacons,
      els.layerCallouts,
    ].forEach(clearGroup);

    domIndex = {
      segments: [],
      zones: [],
      vias: [],
      pads: [],
      jumpers: [],
      components: [],
    };

    // 1. Substrate & Edge.Cuts
    if (b.boardPolygon && b.boardPolygon.length >= 3) {
      const pts = b.boardPolygon.map((p) => `${p[0]},${p[1]}`).join(' ');
      els.layerSubstrate.appendChild(
        svgEl('polygon', {
          points: pts,
          fill: '#10201d',
          stroke: '#36695d',
          'stroke-width': 0.45,
        })
      );
    } else {
      els.layerSubstrate.appendChild(
        svgEl('rect', {
          x: b.bounds.minX,
          y: b.bounds.minY,
          width: b.bounds.width,
          height: b.bounds.height,
          rx: 1.5,
          fill: '#10201d',
          stroke: '#36695d',
          'stroke-width': 0.45,
        })
      );
    }

    // Mounting holes on substrate
    for (const fp of b.footprints) {
      if (fp.role !== 'mounting') continue;
      for (const pd of fp.pads) {
        const r = Math.max((pd.drill || 3.2) / 2, 1.2);
        els.layerSubstrate.appendChild(
          svgEl('circle', {
            cx: pd.x,
            cy: pd.y,
            r: r + 0.65,
            fill: 'none',
            stroke: '#4f6d66',
            'stroke-width': 0.35,
            'stroke-dasharray': '1.0 0.7',
          })
        );
        els.layerSubstrate.appendChild(
          svgEl('circle', {
            cx: pd.x,
            cy: pd.y,
            r,
            fill: '#090e14',
            stroke: '#2a3d49',
            'stroke-width': 0.25,
          })
        );
      }
    }

    // 2. Ground / Copper Zones
    for (const z of b.zones) {
      const pathObj = state.pathById.get(z.pathId);
      const color = pathObj ? pathObj.color : '#38bdf8';
      const zGroup = svgEl('g', {
        class: 'zone-poly',
        'data-path-id': z.pathId || '',
        'data-subnet': z.net || '',
        'data-layer': z.layer,
      });
      for (const poly of z.polygons) {
        const pts = poly.map((p) => `${p[0]},${p[1]}`).join(' ');
        zGroup.appendChild(
          svgEl('polygon', {
            points: pts,
            fill: color,
            'fill-opacity': 0.11,
            stroke: color,
            'stroke-opacity': 0.28,
            'stroke-width': 0.18,
          })
        );
      }
      els.layerZones.appendChild(zGroup);
      domIndex.zones.push({ el: zGroup, zone: z, color });
    }

    // 3. Copper Traces (B.Cu and F.Cu)
    for (const seg of b.segments) {
      const pathObj = state.pathById.get(seg.pathId);
      const color = pathObj ? pathObj.color : '#94a3b8';
      const targetLayer = seg.layer === 'F.Cu' ? els.layerFCu : els.layerBCu;

      const line = svgEl('line', {
        x1: seg.x1,
        y1: seg.y1,
        x2: seg.x2,
        y2: seg.y2,
        stroke: color,
        'stroke-width': seg.width,
        class: 'trace-seg',
        'data-path-id': seg.pathId || '',
        'data-subnet': seg.net || '',
        'data-layer': seg.layer,
        'stroke-opacity': seg.layer === 'F.Cu' ? 0.92 : 0.88,
      });
      targetLayer.appendChild(line);
      domIndex.segments.push({ el: line, seg, color });

      // Wide touch/hover hit target
      const hit = svgEl('line', {
        x1: seg.x1,
        y1: seg.y1,
        x2: seg.x2,
        y2: seg.y2,
        'stroke-width': Math.max(seg.width + 1.9, 2.5),
        class: 'trace-hit',
      });
      attachHitEvents(hit, {
        pathId: seg.pathId,
        subNet: seg.net,
        kind: 'trace',
        layer: seg.layer,
        width: seg.width,
        length: seg.length,
        detail: `${seg.layer} trace · ${seg.width} mm wide`,
      });
      els.layerHitTargets.appendChild(hit);
    }

    // 4. Vias
    for (const via of b.vias) {
      const pathObj = state.pathById.get(via.pathId);
      const color = pathObj ? pathObj.color : '#cbd5e1';
      const vg = svgEl('g', {
        'data-path-id': via.pathId || '',
        'data-subnet': via.net || '',
      });
      vg.appendChild(
        svgEl('circle', {
          cx: via.x,
          cy: via.y,
          r: via.size / 2,
          fill: color,
          stroke: '#e2e8f0',
          'stroke-width': 0.22,
        })
      );
      vg.appendChild(
        svgEl('circle', {
          cx: via.x,
          cy: via.y,
          r: via.drill / 2,
          fill: '#0b1017',
        })
      );
      els.layerVias.appendChild(vg);
      domIndex.vias.push({ el: vg, via, color });

      const hit = svgEl('circle', {
        cx: via.x,
        cy: via.y,
        r: Math.max(via.size / 2 + 0.9, 1.6),
        class: 'pad-hit',
      });
      attachHitEvents(hit, {
        pathId: via.pathId,
        subNet: via.net,
        kind: 'via',
        detail: `Via F.Cu ↔ B.Cu (${via.size}/${via.drill} mm)`,
      });
      els.layerHitTargets.appendChild(hit);
    }

    // 5. Pads
    for (const fp of b.footprints) {
      if (fp.role === 'mounting') continue;
      for (const pd of fp.pads) {
        const pathObj = state.pathById.get(pd.pathId);
        const color = pathObj ? pathObj.color : '#64748b';
        const isConnected = Boolean(pathObj);

        const pg = svgEl('g', {
          'data-path-id': pd.pathId || '',
          'data-subnet': pd.net || '',
        });

        let padShapeEl;
        if (pd.shape === 'circle') {
          padShapeEl = svgEl('circle', {
            cx: pd.x,
            cy: pd.y,
            r: pd.w / 2,
            fill: isConnected ? color : '#334155',
            stroke: isConnected ? '#f1f5f9' : '#475569',
            'stroke-width': 0.16,
          });
        } else {
          const rx = pd.shape === 'oval' ? Math.min(pd.w, pd.h) / 2 : Math.min(pd.w, pd.h) * 0.25;
          padShapeEl = svgEl('rect', {
            x: pd.x - pd.w / 2,
            y: pd.y - pd.h / 2,
            width: pd.w,
            height: pd.h,
            rx,
            ry: rx,
            fill: isConnected ? color : '#334155',
            stroke: isConnected ? '#f1f5f9' : '#475569',
            'stroke-width': 0.16,
            transform: pd.angle ? `rotate(${-pd.angle} ${pd.x} ${pd.y})` : null,
          });
        }
        pg.appendChild(padShapeEl);

        if (pd.drill > 0) {
          pg.appendChild(
            svgEl('circle', {
              cx: pd.x,
              cy: pd.y,
              r: pd.drill / 2,
              fill: '#0b1017',
            })
          );
        }

        els.layerPads.appendChild(pg);
        domIndex.pads.push({ el: pg, pad: pd, fp, color, isConnected });

        if (isConnected) {
          const hit = svgEl('circle', {
            cx: pd.x,
            cy: pd.y,
            r: Math.max(Math.max(pd.w, pd.h) / 2 + 0.75, 1.55),
            class: 'pad-hit',
          });
          const pinText = pd.pinName && pd.pinName !== `Pin ${pd.num}` ? ` (${pd.pinName})` : '';
          attachHitEvents(hit, {
            pathId: pd.pathId,
            subNet: pd.net,
            kind: 'pad',
            detail: `${fp.ref} pin ${pd.num}${pinText} · ${fp.value || fp.role}`,
          });
          els.layerHitTargets.appendChild(hit);
        }
      }
    }

    // 6. Top-Side Jumpers (JP*)
    for (const j of b.jumpers) {
      const pathObj = state.pathById.get(j.pathId);
      const color = pathObj ? pathObj.color : '#f8fafc';
      const arc = jumperArcPath(j);

      const jg = svgEl('g', {
        'data-path-id': j.pathId || '',
        'data-net1': j.net1 || '',
        'data-net2': j.net2 || '',
      });
      // Outer insulated jacket
      jg.appendChild(
        svgEl('path', {
          d: arc.d,
          class: 'jumper-wire',
          stroke: '#090f17',
          'stroke-width': 1.15,
          'stroke-opacity': 0.88,
        })
      );
      // Inner wire colored by path
      jg.appendChild(
        svgEl('path', {
          d: arc.d,
          class: 'jumper-wire',
          stroke: color,
          'stroke-width': 0.62,
          'stroke-dasharray': '1.2 0.65',
        })
      );
      // Small midpoint label
      const lblGroup = svgEl('g', {
        class: 'counter-flip-text',
        'data-cx': arc.mx,
        'data-cy': arc.my,
      });
      lblGroup.appendChild(
        svgEl('rect', {
          x: arc.mx - 2.3,
          y: arc.my - 1.25,
          width: 4.6,
          height: 2.5,
          rx: 0.7,
          fill: '#0b121c',
          stroke: color,
          'stroke-width': 0.22,
          'fill-opacity': 0.92,
        })
      );
      const t = svgEl('text', {
        x: arc.mx,
        y: arc.my + 0.55,
        'text-anchor': 'middle',
        'font-size': 1.55,
        'font-family': 'JetBrains Mono, Consolas, monospace',
        'font-weight': 700,
        fill: '#f1f5f9',
      });
      t.textContent = j.ref;
      lblGroup.appendChild(t);
      jg.appendChild(lblGroup);

      els.layerJumpers.appendChild(jg);
      domIndex.jumpers.push({ el: jg, jumper: j, arc, color });

      const hit = svgEl('path', {
        d: arc.d,
        'stroke-width': 2.8,
        class: 'trace-hit',
      });
      attachHitEvents(hit, {
        pathId: j.pathId,
        subNet: null,
        jumperRef: j.ref,
        kind: 'jumper',
        detail: `Top wire jumper ${j.ref} (${j.length.toFixed(1)} mm): ${j.net1} ↔ ${j.net2}`,
      });
      els.layerHitTargets.appendChild(hit);
    }

    // 7. Minimalist Component Outlines & Clean Labels
    for (const fp of b.footprints) {
      if (fp.role === 'mounting' || fp.role === 'jumper') continue;
      const cg = svgEl('g', { class: 'comp-group', 'data-ref': fp.ref });
      const pathIdsSet = new Set(fp.pads.map((p) => p.pathId).filter(Boolean));

      for (const g of fp.graphics) {
        if (g.layer !== 'F.SilkS') continue;
        if (g.type === 'line') {
          cg.appendChild(
            svgEl('line', {
              x1: g.x1,
              y1: g.y1,
              x2: g.x2,
              y2: g.y2,
              stroke: '#94a3b8',
              'stroke-width': 0.24,
              'stroke-opacity': 0.52,
            })
          );
        } else if (g.type === 'poly') {
          cg.appendChild(
            svgEl('polygon', {
              points: g.pts.map((p) => `${p[0]},${p[1]}`).join(' '),
              fill: '#1e293b',
              'fill-opacity': 0.12,
              stroke: '#94a3b8',
              'stroke-width': 0.24,
              'stroke-opacity': 0.52,
            })
          );
        } else if (g.type === 'circle') {
          cg.appendChild(
            svgEl('circle', {
              cx: g.cx,
              cy: g.cy,
              r: g.r,
              fill: '#1e293b',
              'fill-opacity': 0.14,
              stroke: '#94a3b8',
              'stroke-width': 0.24,
              'stroke-opacity': 0.52,
            })
          );
        }
      }

      // Compute clean center of pads/graphics for readable label
      let cx = fp.x;
      let cy = fp.y;
      if (fp.pads.length > 0) {
        cx = fp.pads.reduce((a, p) => a + p.x, 0) / fp.pads.length;
        cy = fp.pads.reduce((a, p) => a + p.y, 0) / fp.pads.length;
      }
      const lblG = svgEl('g', {
        class: 'counter-flip-text',
        'data-cx': cx,
        'data-cy': cy,
      });
      const isMajor = fp.role === 'driver' || fp.role === 'mcu' || fp.role === 'power_in' || fp.role === 'idc_bus';
      const fontSize = isMajor ? 2.55 : 1.85;
      const refText = svgEl('text', {
        x: cx,
        y: isMajor ? cy - 0.35 : cy + 0.6,
        'text-anchor': 'middle',
        'font-size': fontSize,
        'font-family': 'Inter, Segoe UI, sans-serif',
        'font-weight': 800,
        fill: isMajor ? '#e2e8f0' : '#cbd5e1',
        'fill-opacity': isMajor ? 0.9 : 0.78,
        stroke: '#0b1017',
        'stroke-width': 0.55,
        'paint-order': 'stroke',
      });
      refText.textContent = fp.ref;
      lblG.appendChild(refText);

      if (isMajor && fp.value) {
        const shortVal = fp.value.replace(/^TMC2208_/, 'TMC ').replace(/^NANO_ESP32_.*/, 'Nano ESP32').replace(/^XIAO_RP2040_/, 'XIAO ');
        const valText = svgEl('text', {
          x: cx,
          y: cy + 2.1,
          'text-anchor': 'middle',
          'font-size': 1.55,
          'font-family': 'JetBrains Mono, Consolas, monospace',
          'font-weight': 600,
          fill: '#94a3b8',
          stroke: '#0b1017',
          'stroke-width': 0.45,
          'paint-order': 'stroke',
        });
        valText.textContent = shortVal;
        lblG.appendChild(valText);
      }

      cg.appendChild(lblG);
      els.layerComponents.appendChild(cg);
      domIndex.components.push({ el: cg, fp, pathIdsSet });
    }

    applyLayerVisibility();
    applyBoardFlipTransform();
  }

  function attachHitEvents(el, info) {
    el.addEventListener('pointerenter', (ev) => {
      if (isDragging) return;
      state.hovered = info;
      updateHighlights();
      renderInspector();
      showTooltip(ev, info);
    });

    el.addEventListener('pointermove', (ev) => {
      if (isDragging) return;
      if (state.hovered === info) {
        positionTooltip(ev);
      }
    });

    el.addEventListener('pointerleave', () => {
      if (state.hovered === info) {
        state.hovered = null;
        hideTooltip();
        updateHighlights();
        renderInspector();
      }
    });

    el.addEventListener('click', (ev) => {
      if (justPanned) return;
      ev.stopPropagation();
      togglePinTarget(info.pathId, state.traceMode === 'subpath' ? info.subNet : null, ev.shiftKey);
    });
  }

  function togglePinTarget(pathId, subNet, shiftHeld) {
    if (!pathId) return;
    const multi = state.multiPin || shiftHeld;
    if (subNet && state.traceMode === 'subpath') {
      if (state.pinnedSubNet === subNet && state.pinnedPathIds.has(pathId)) {
        state.pinnedSubNet = null;
        state.pinnedPathIds.delete(pathId);
      } else {
        if (!multi) state.pinnedPathIds.clear();
        state.pinnedPathIds.add(pathId);
        state.pinnedSubNet = subNet;
      }
    } else {
      state.pinnedSubNet = null;
      if (multi) {
        if (state.pinnedPathIds.has(pathId)) {
          state.pinnedPathIds.delete(pathId);
        } else {
          state.pinnedPathIds.add(pathId);
        }
      } else {
        if (state.pinnedPathIds.size === 1 && state.pinnedPathIds.has(pathId)) {
          state.pinnedPathIds.clear();
        } else {
          state.pinnedPathIds.clear();
          state.pinnedPathIds.add(pathId);
        }
      }
    }
    if (state.pinnedPathIds.has(pathId)) {
      state.expandedPathIds.add(pathId);
    }
    syncPinnedBanner();
    renderPathList();
    updateHighlights();
    renderInspector();
  }

  function clearAllPins() {
    state.pinnedPathIds.clear();
    state.pinnedSubNet = null;
    state.beaconPin = null;
    syncPinnedBanner();
    renderPathList();
    updateHighlights();
    renderInspector();
  }

  function syncPinnedBanner() {
    if (state.pinnedPathIds.size === 0) {
      els.pinnedBanner.classList.add('hidden');
      return;
    }
    const names = Array.from(state.pinnedPathIds)
      .map((id) => state.pathById.get(id)?.name || id)
      .slice(0, 4);
    const extra = state.pinnedPathIds.size > 4 ? ` +${state.pinnedPathIds.size - 4}` : '';
    const subTag = state.pinnedSubNet ? ` [${state.pinnedSubNet}]` : '';
    els.pinnedText.textContent = `Pinned: ${names.join(', ')}${extra}${subTag}`;
    els.pinnedBanner.classList.remove('hidden');
  }

  // ---- Highlighting & Animated Current Flow ----
  function getActiveSelection() {
    const activePathIds = new Set(state.pinnedPathIds);
    let focusSubNet = state.pinnedSubNet;
    if (state.hovered && state.hovered.pathId) {
      activePathIds.add(state.hovered.pathId);
      if (state.hovered.subNet) focusSubNet = state.hovered.subNet;
    }
    return {
      hasActive: activePathIds.size > 0,
      activePathIds,
      focusSubNet,
      subpathOnly: state.traceMode === 'subpath' && Boolean(focusSubNet),
    };
  }

  function updateHighlights() {
    if (!state.board) return;
    const { hasActive, activePathIds, focusSubNet, subpathOnly } = getActiveSelection();

    // Update segments
    for (const item of domIndex.segments) {
      const inPath = activePathIds.has(item.seg.pathId);
      const inSub = focusSubNet && item.seg.net === focusSubNet;
      const isLit = !hasActive || (subpathOnly ? inSub : inPath);
      item.el.classList.toggle('dimmed', hasActive && !isLit);
      if (hasActive && isLit) {
        item.el.setAttribute('filter', inSub ? 'url(#glowStrong)' : 'url(#glowSoft)');
        item.el.setAttribute('stroke-opacity', '1');
      } else {
        item.el.removeAttribute('filter');
        item.el.setAttribute('stroke-opacity', item.seg.layer === 'F.Cu' ? '0.92' : '0.88');
      }
    }

    // Update zones
    for (const item of domIndex.zones) {
      const inPath = activePathIds.has(item.zone.pathId);
      const inSub = focusSubNet && item.zone.net === focusSubNet;
      const isLit = !hasActive || (subpathOnly ? inSub : inPath);
      item.el.classList.toggle('dimmed-zone', hasActive && !isLit);
      const polys = item.el.querySelectorAll('polygon');
      polys.forEach((p) => {
        if (hasActive && isLit) {
          p.setAttribute('fill-opacity', '0.36');
          p.setAttribute('stroke-opacity', '0.9');
          p.setAttribute('stroke-width', '0.34');
        } else {
          p.setAttribute('fill-opacity', '0.11');
          p.setAttribute('stroke-opacity', '0.28');
          p.setAttribute('stroke-width', '0.18');
        }
      });
    }

    // Update vias
    for (const item of domIndex.vias) {
      const inPath = activePathIds.has(item.via.pathId);
      const inSub = focusSubNet && item.via.net === focusSubNet;
      const isLit = !hasActive || (subpathOnly ? inSub : inPath);
      item.el.classList.toggle('dimmed', hasActive && !isLit);
    }

    // Update pads
    for (const item of domIndex.pads) {
      const inPath = activePathIds.has(item.pad.pathId);
      const inSub = focusSubNet && item.pad.net === focusSubNet;
      const isLit = !hasActive || (subpathOnly ? inSub : inPath);
      item.el.classList.toggle('dimmed', hasActive && !isLit);
    }

    // Update jumpers
    for (const item of domIndex.jumpers) {
      const inPath = activePathIds.has(item.jumper.pathId);
      const touchesSub =
        focusSubNet && (item.jumper.net1 === focusSubNet || item.jumper.net2 === focusSubNet);
      const isLit = !hasActive || (subpathOnly ? touchesSub : inPath);
      item.el.classList.toggle('dimmed', hasActive && !isLit);
      if (hasActive && isLit) {
        item.el.setAttribute('filter', 'url(#glowSoft)');
      } else {
        item.el.removeAttribute('filter');
      }
    }

    // Update components
    for (const item of domIndex.components) {
      if (!hasActive) {
        item.el.classList.remove('dimmed-comp');
      } else {
        let touches = false;
        for (const pid of activePathIds) {
          if (item.pathIdsSet.has(pid)) {
            touches = true;
            break;
          }
        }
        item.el.classList.toggle('dimmed-comp', !touches);
      }
    }

    // Render animated current flow overlay + subpath halo
    clearGroup(els.layerFlowOverlay);
    if (hasActive) {
      for (const item of domIndex.segments) {
        const seg = item.seg;
        if (!state.layers[seg.layer]) continue;
        const inPath = activePathIds.has(seg.pathId);
        const inSub = focusSubNet && seg.net === focusSubNet;
        const isLit = subpathOnly ? inSub : inPath;
        if (!isLit) continue;

        // Extra crisp halo when hovering a specific subpath inside a multi-subpath stitched path
        if (inSub && !subpathOnly) {
          const pObj = state.pathById.get(seg.pathId);
          if (pObj && pObj.subPaths.length > 1) {
            els.layerFlowOverlay.appendChild(
              svgEl('line', {
                x1: seg.x1,
                y1: seg.y1,
                x2: seg.x2,
                y2: seg.y2,
                'stroke-width': seg.width + 0.55,
                class: 'subpath-halo',
              })
            );
          }
        }

        if (state.flowAnim && seg.length > 0.4) {
          const pathObj = state.pathById.get(seg.pathId);
          const flowClass = pathObj?.bidirectional
            ? 'flow-dash-bidir'
            : seg.flowForward
              ? 'flow-dash-fwd'
              : 'flow-dash-rev';
          els.layerFlowOverlay.appendChild(
            svgEl('line', {
              x1: seg.x1,
              y1: seg.y1,
              x2: seg.x2,
              y2: seg.y2,
              'stroke-width': Math.max(seg.width * 0.48, 0.34),
              class: flowClass,
            })
          );
        }
      }

      if (state.layers.jumpers && state.flowAnim) {
        for (const item of domIndex.jumpers) {
          const j = item.jumper;
          const inPath = activePathIds.has(j.pathId);
          const touchesSub = focusSubNet && (j.net1 === focusSubNet || j.net2 === focusSubNet);
          if (!(subpathOnly ? touchesSub : inPath)) continue;
          const pathObj = state.pathById.get(j.pathId);
          const flowClass = pathObj?.bidirectional
            ? 'flow-dash-bidir'
            : j.flowForward
              ? 'flow-dash-fwd'
              : 'flow-dash-rev';
          els.layerFlowOverlay.appendChild(
            svgEl('path', {
              d: item.arc.d,
              'stroke-width': 0.44,
              class: flowClass,
            })
          );
        }
      }
    }

    // Render Pin Callouts on active paths
    renderCallouts(hasActive, activePathIds, focusSubNet, subpathOnly);
    renderBeacons();
    syncSidebarActiveCards(activePathIds, focusSubNet);
  }

  function renderCallouts(hasActive, activePathIds, focusSubNet, subpathOnly) {
    clearGroup(els.layerCallouts);
    if (!hasActive || !state.layers.callouts) return;

    // Limit clutter if huge multi-select
    const activePaths = Array.from(activePathIds)
      .map((id) => state.pathById.get(id))
      .filter(Boolean);
    if (activePaths.length > 4) return;

    const placed = [];
    // Seed jumper label centers so pin callouts avoid colliding with jumper pills
    for (const jItem of domIndex.jumpers) {
      if (activePathIds.has(jItem.jumper.pathId)) {
        placed.push({ x: jItem.arc.mx, y: jItem.arc.my, isJumper: true });
      }
    }

    const addBadge = (pin, tagKind, color) => {
      if (subpathOnly && focusSubNet && pin.subNet !== focusSubNet) return;

      const fnTxt = pin.pinName && pin.pinName !== `Pin ${pin.pin}` ? ` ${pin.pinName}` : '';
      const prefix = tagKind === 'src' ? '● ' : '';
      const label = `${prefix}${pin.ref}.${pin.pin}${fnTxt}`;
      const width = Math.max(label.length * 1.15 + 2.2, 7.5);

      const candidates = [
        { x: pin.x, y: pin.y - 2.7 },
        { x: pin.x, y: pin.y + 3.0 },
        { x: pin.x + 4.8, y: pin.y - 2.4 },
        { x: pin.x - 4.8, y: pin.y - 2.4 },
      ];
      let chosen = null;
      for (const c of candidates) {
        const collides = placed.some(
          (prev) => Math.abs(prev.x - c.x) < (prev.isJumper ? 5.2 : 6.2) && Math.abs(prev.y - c.y) < 2.7
        );
        if (!collides) {
          chosen = c;
          break;
        }
      }
      if (!chosen) return;
      placed.push({ x: chosen.x, y: chosen.y, isJumper: false });
      const bx = chosen.x;
      const by = chosen.y;

      const g = svgEl('g', {
        class: 'counter-flip-text',
        'data-cx': bx,
        'data-cy': by,
        'pointer-events': 'none',
      });
      g.appendChild(
        svgEl('rect', {
          x: bx - width / 2,
          y: by - 1.55,
          width,
          height: 2.9,
          rx: 0.9,
          fill: tagKind === 'src' ? '#0f1c2e' : '#0b1017',
          stroke: tagKind === 'src' ? '#ffffff' : color,
          'stroke-width': tagKind === 'src' ? 0.34 : 0.26,
          'fill-opacity': 0.94,
        })
      );
      const txt = svgEl('text', {
        x: bx,
        y: by + 0.52,
        'text-anchor': 'middle',
        'font-size': 1.65,
        'font-family': 'JetBrains Mono, Consolas, monospace',
        'font-weight': 700,
        fill: tagKind === 'src' ? '#ffffff' : '#e2e8f0',
      });
      txt.textContent = label;
      g.appendChild(txt);
      els.layerCallouts.appendChild(g);
    };

    for (const p of activePaths) {
      // Skip spamming 25 badges on GND unless zoomed/single
      if (p.category === 'gnd') {
        for (const s of p.sinks.slice(0, 6)) addBadge(s, 'src', p.color);
        continue;
      }
      for (const s of p.sources.slice(0, 8)) addBadge(s, 'src', p.color);
      for (const d of p.sinks.slice(0, 10)) addBadge(d, 'sink', p.color);
    }

    applyCounterFlipToTexts(els.layerCallouts);
  }

  function renderBeacons() {
    clearGroup(els.layerBeacons);
    if (!state.beaconPin) return;
    const { x, y, color } = state.beaconPin;
    els.layerBeacons.appendChild(
      svgEl('circle', {
        cx: x,
        cy: y,
        r: 2.0,
        class: 'beacon-ring',
        style: `stroke: ${color || '#ffffff'}`,
      })
    );
    els.layerBeacons.appendChild(
      svgEl('circle', {
        cx: x,
        cy: y,
        r: 1.3,
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 0.4,
        'pointer-events': 'none',
      })
    );
  }

  function applyLayerVisibility() {
    els.layerBCu.style.display = state.layers['B.Cu'] ? '' : 'none';
    els.layerFCu.style.display = state.layers['F.Cu'] ? '' : 'none';
    els.layerJumpers.style.display = state.layers.jumpers ? '' : 'none';
    els.layerZones.style.display = state.layers.zones ? '' : 'none';
    els.layerComponents.style.display = state.layers.components ? '' : 'none';
    els.layerCallouts.style.display = state.layers.callouts ? '' : 'none';
  }

  function applyBoardFlipTransform() {
    if (!state.board) return;
    const { minX, maxX } = state.board.bounds;
    const midX = (minX + maxX) / 2;
    if (state.flippedBottom) {
      els.boardFlipGroup.setAttribute('transform', `translate(${midX * 2}, 0) scale(-1, 1)`);
    } else {
      els.boardFlipGroup.removeAttribute('transform');
    }
    applyCounterFlipToTexts(els.boardFlipGroup);
  }

  function applyCounterFlipToTexts(container) {
    const nodes = container.querySelectorAll('.counter-flip-text');
    nodes.forEach((g) => {
      if (state.flippedBottom) {
        const cx = parseFloat(g.getAttribute('data-cx') || '0');
        g.setAttribute('transform', `translate(${cx * 2}, 0) scale(-1, 1)`);
      } else {
        g.removeAttribute('transform');
      }
    });
  }

  // ---- Tooltip ----
  function showTooltip(ev, info) {
    const p = state.pathById.get(info.pathId);
    if (!p) return;
    els.floatingTooltip.style.borderLeftColor = p.color;
    const subTag =
      info.subNet && info.subNet !== p.name ? ` · Subpath: <code>${escapeHtml(info.subNet)}</code>` : '';
    els.floatingTooltip.innerHTML = `
      <div class="tt-head">
        <span>${escapeHtml(p.name)}</span>
        <span style="color:${p.color}">${escapeHtml(p.voltage)}</span>
      </div>
      <div class="tt-sub">${escapeHtml(info.detail || p.categoryLabel)}${subTag}</div>
      <div class="tt-flow">${escapeHtml(p.flowSummary)}</div>
    `;
    els.floatingTooltip.classList.remove('hidden');
    positionTooltip(ev);
  }

  function positionTooltip(ev) {
    const rect = els.canvasStage.getBoundingClientRect();
    let left = ev.clientX - rect.left + 16;
    let top = ev.clientY - rect.top + 16;
    const ttW = 290;
    const ttH = 95;
    if (left + ttW > rect.width - 10) left = ev.clientX - rect.left - ttW - 14;
    if (top + ttH > rect.height - 10) top = ev.clientY - rect.top - ttH - 14;
    els.floatingTooltip.style.left = `${Math.max(8, left)}px`;
    els.floatingTooltip.style.top = `${Math.max(8, top)}px`;
  }

  function hideTooltip() {
    els.floatingTooltip.classList.add('hidden');
  }

  // ---- Left Sidebar: Paths & Subpaths List ----
  function matchesCategory(p, cat) {
    if (cat === 'all') return true;
    if (cat === 'power') return p.category === 'power_vmot' || p.category === 'power_3v3' || p.category === 'power_5v';
    if (cat === 'signal') return p.category.startsWith('signal_');
    return p.category === cat;
  }

  function renderPathList() {
    const b = state.board;
    if (!b) return;
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = b.paths.filter((p) => {
      if (!matchesCategory(p, state.categoryFilter)) return false;
      if (!q) return true;
      const hay = [
        p.name,
        p.categoryLabel,
        p.flowSummary,
        ...p.subNetNames,
        ...p.jumpers,
        ...p.sources.map((s) => `${s.ref} ${s.pinName}`),
        ...p.sinks.map((s) => `${s.ref} ${s.pinName}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    els.pathList.innerHTML = '';
    if (filtered.length === 0) {
      els.pathList.innerHTML = `<div style="padding:18px;text-align:center;color:var(--muted)">No matching paths</div>`;
      return;
    }

    for (const p of filtered) {
      const card = document.createElement('div');
      card.className = 'path-card';
      card.dataset.pathId = p.id;
      card.style.setProperty('--path-color', p.color);
      if (state.pinnedPathIds.has(p.id)) card.classList.add('is-pinned');

      const widthStr =
        p.minWidth > 0
          ? p.minWidth === p.maxWidth
            ? `${p.minWidth}mm`
            : `${p.minWidth}–${p.maxWidth}mm`
          : p.hasZone
            ? 'Pour'
            : '—';

      let subHtml = '';
      if (p.subPaths.length > 1) {
        const pills = p.subPaths
          .map(
            (sp) =>
              `<span class="subpath-pill" data-path-id="${escapeHtml(p.id)}" data-subnet="${escapeHtml(sp.name)}">${escapeHtml(sp.name)}</span>`
          )
          .join('');
        subHtml = `<div class="subpath-pills">${pills}</div>`;
      }

      card.innerHTML = `
        <div class="path-row-top">
          <span class="path-name">${escapeHtml(p.name)}</span>
          <span class="path-badge">${escapeHtml(p.voltage)}</span>
        </div>
        <div class="path-flow-mini" title="${escapeHtml(p.flowSummary)}">${escapeHtml(p.flowSummary)}</div>
        <div class="path-meta-row">
          <span class="meta-tag">${escapeHtml(widthStr)}</span>
          ${p.ampacityA > 0 ? `<span class="meta-tag">~${p.ampacityA}A</span>` : ''}
          ${p.subPaths.length > 1 ? `<span class="meta-tag">${p.subPaths.length} subpaths</span>` : ''}
          ${p.jumpers.length > 0 ? `<span class="meta-tag">${p.jumpers.length} JMP</span>` : ''}
          ${p.viaCount > 0 ? `<span class="meta-tag">${p.viaCount} vias</span>` : ''}
        </div>
        ${subHtml}
      `;

      card.addEventListener('pointerenter', () => {
        state.hovered = { pathId: p.id, subNet: null, kind: 'sidebar' };
        updateHighlights();
        renderInspector();
      });
      card.addEventListener('pointerleave', () => {
        if (state.hovered?.kind === 'sidebar' && state.hovered.pathId === p.id) {
          state.hovered = null;
          updateHighlights();
          renderInspector();
        }
      });
      card.addEventListener('click', (ev) => {
        const subPill = ev.target.closest('.subpath-pill');
        if (subPill) {
          ev.stopPropagation();
          const sn = subPill.dataset.subnet;
          state.traceMode = 'subpath';
          syncToolbarButtons();
          togglePinTarget(p.id, sn, ev.shiftKey);
          return;
        }
        togglePinTarget(p.id, null, ev.shiftKey);
      });

      card.querySelectorAll('.subpath-pill').forEach((pill) => {
        pill.addEventListener('pointerenter', (ev) => {
          ev.stopPropagation();
          state.hovered = {
            pathId: p.id,
            subNet: pill.dataset.subnet,
            kind: 'sidebar_sub',
          };
          updateHighlights();
          renderInspector();
        });
        pill.addEventListener('pointerleave', () => {
          if (state.hovered?.kind === 'sidebar_sub') {
            state.hovered = { pathId: p.id, subNet: null, kind: 'sidebar' };
            updateHighlights();
            renderInspector();
          }
        });
      });

      els.pathList.appendChild(card);
    }
  }

  function syncSidebarActiveCards(activePathIds, focusSubNet) {
    els.pathList.querySelectorAll('.path-card').forEach((card) => {
      const pid = card.dataset.pathId;
      card.classList.toggle('is-active', activePathIds.has(pid));
      card.classList.toggle('is-pinned', state.pinnedPathIds.has(pid));
    });
    els.pathList.querySelectorAll('.subpath-pill').forEach((pill) => {
      pill.classList.toggle('active', Boolean(focusSubNet && pill.dataset.subnet === focusSubNet));
    });
  }

  // ---- Right Sidebar: Current Flow Inspector ----
  function renderInspector() {
    const b = state.board;
    if (!b) return;

    const targetPathId =
      state.hovered?.pathId ||
      (state.pinnedPathIds.size > 0 ? Array.from(state.pinnedPathIds)[state.pinnedPathIds.size - 1] : null);
    const focusSubNet = state.hovered?.subNet || state.pinnedSubNet;

    if (!targetPathId) {
      renderBoardOverview();
      return;
    }

    const p = state.pathById.get(targetPathId);
    if (!p) {
      renderBoardOverview();
      return;
    }

    const widthTxt =
      p.minWidth > 0
        ? p.minWidth === p.maxWidth
          ? `${p.minWidth} mm`
          : `${p.minWidth}–${p.maxWidth} mm`
        : p.hasZone
          ? 'Copper Pour'
          : '—';

    const renderPinChips = (pins) => {
      if (!pins.length) return `<span style="color:var(--muted);font-size:11.5px">None detected</span>`;
      return `<div class="pin-chip-row">${pins
        .map(
          (pin) => `
          <button class="pin-chip" data-x="${pin.x}" data-y="${pin.y}" data-color="${p.color}" title="Locate ${escapeHtml(pin.ref)} pin ${escapeHtml(pin.pin)} on board">
            <strong>${escapeHtml(pin.ref)}</strong>.${escapeHtml(pin.pin)}
            <span class="pin-fn">${escapeHtml(pin.pinName)}</span>
          </button>`
        )
        .join('')}</div>`;
    };

    const bridgeHtml =
      p.jumpers.length > 0 || p.viaCount > 0
        ? `<div class="flow-arrow-sep">↓ ${
            p.jumpers.length ? `Top jumpers: ${escapeHtml(p.jumpers.join(', '))}` : ''
          }${p.jumpers.length && p.viaCount ? ' · ' : ''}${
            p.viaCount ? `${p.viaCount} layer vias (F.Cu ↔ B.Cu)` : ''
          } ↓</div>`
        : `<div class="flow-arrow-sep">${p.bidirectional ? '⇅ Direct copper trace (AC/PWM coil drive) ⇅' : '↓ Direct copper trace ↓'}</div>`;

    const subPathsHtml = p.subPaths
      .map((sp) => {
        const isFocus = focusSubNet === sp.name;
        const jmpTxt = sp.jumpers.length
          ? `Bridges: ${sp.jumpers.map((j) => `${j.ref}→${j.otherNet}`).join(', ')}`
          : '';
        const wStr =
          sp.minWidth > 0
            ? sp.minWidth === sp.maxWidth
              ? `${sp.minWidth} mm`
              : `${sp.minWidth}–${sp.maxWidth} mm`
            : sp.hasZone
              ? 'Zone pour'
              : 'Pad only';
        return `
          <div class="subpath-detail-item ${isFocus ? 'active' : ''}" data-path-id="${escapeHtml(p.id)}" data-subnet="${escapeHtml(sp.name)}">
            <div class="sd-top">
              <span>${escapeHtml(sp.name)}</span>
              <span style="color:${p.color}">${escapeHtml(sp.layers.join('+') || 'Pad')}</span>
            </div>
            <div class="sd-meta">
              <span>Width: ${escapeHtml(wStr)}</span>
              <span>Len: ${sp.totalLength.toFixed(1)} mm</span>
              ${sp.ampacityA > 0 ? `<span>~${sp.ampacityA}A max</span>` : ''}
            </div>
            ${jmpTxt ? `<div class="sd-meta" style="color:#cbd5e1">${escapeHtml(jmpTxt)}</div>` : ''}
          </div>
        `;
      })
      .join('');

    const passivesHtml =
      p.passives.length > 0
        ? `
      <div class="insp-card">
        <div class="section-label">Attached Passives (Caps / Pull-ups)</div>
        ${renderPinChips(p.passives)}
      </div>`
        : '';

    els.inspectorBody.innerHTML = `
      <div class="insp-card insp-hero" style="--path-color:${p.color}">
        <div class="insp-title-row">
          <div class="insp-title">${escapeHtml(p.name)}</div>
          <div class="insp-cat">${escapeHtml(p.categoryLabel)}</div>
        </div>
        <div class="insp-subtitle">${escapeHtml(p.voltage)} · ${escapeHtml(p.currentHint)}</div>
        <div class="stat-grid">
          <div class="stat-box">
            <div class="stat-label">Trace Width</div>
            <div class="stat-val">${escapeHtml(widthTxt)}</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">IPC-2221 (1oz)</div>
            <div class="stat-val">${p.ampacityA > 0 ? `~${p.ampacityA} A` : '—'}</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">Copper Length</div>
            <div class="stat-val">${p.totalLength.toFixed(1)} mm</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">Subpaths / Jumpers</div>
            <div class="stat-val">${p.subPaths.length} sub · ${p.jumpers.length} JMP</div>
          </div>
        </div>
      </div>

      <div class="insp-card">
        <div class="section-label">Where Current Flows</div>
        <div class="flow-block">
          <div>
            <div class="flow-stage-label">${p.category === 'gnd' ? 'RETURN FROM (ACTIVE LOADS)' : 'SOURCE / INPUT'}</div>
            ${renderPinChips(p.sources)}
          </div>
          ${bridgeHtml}
          <div>
            <div class="flow-stage-label">${p.category === 'gnd' ? 'RETURN TO (POWER / BUS GND)' : 'DESTINATIONS / LOADS'}</div>
            ${renderPinChips(p.sinks)}
          </div>
        </div>
      </div>

      <div class="insp-card" style="--path-color:${p.color}">
        <div class="section-label">
          <span>Copper Subpaths (${p.subPaths.length})</span>
          <span style="font-weight:500;text-transform:none">Hover/tap to isolate</span>
        </div>
        <div class="subpath-detail-list">${subPathsHtml}</div>
      </div>

      ${passivesHtml}
    `;

    // Wire pin beacon chips
    els.inspectorBody.querySelectorAll('.pin-chip').forEach((chip) => {
      chip.addEventListener('pointerenter', () => {
        state.beaconPin = {
          x: parseFloat(chip.dataset.x),
          y: parseFloat(chip.dataset.y),
          color: chip.dataset.color,
        };
        renderBeacons();
      });
      chip.addEventListener('pointerleave', () => {
        state.beaconPin = null;
        renderBeacons();
      });
      chip.addEventListener('click', () => {
        state.beaconPin = {
          x: parseFloat(chip.dataset.x),
          y: parseFloat(chip.dataset.y),
          color: chip.dataset.color,
        };
        renderBeacons();
      });
    });

    // Wire subpath isolation cards
    els.inspectorBody.querySelectorAll('.subpath-detail-item').forEach((item) => {
      item.addEventListener('pointerenter', () => {
        state.hovered = {
          pathId: item.dataset.pathId,
          subNet: item.dataset.subnet,
          kind: 'inspector_sub',
        };
        updateHighlights();
      });
      item.addEventListener('pointerleave', () => {
        if (state.hovered?.kind === 'inspector_sub') {
          state.hovered = null;
          updateHighlights();
        }
      });
      item.addEventListener('click', () => {
        state.traceMode = 'subpath';
        syncToolbarButtons();
        togglePinTarget(item.dataset.pathId, item.dataset.subnet, false);
      });
    });
  }

  function renderBoardOverview() {
    const b = state.board;
    if (!b) return;
    const countBy = (fn) => b.paths.filter(fn).length;

    const presets = [
      {
        id: 'vmot',
        label: 'High-Current Motor Power (VMOT)',
        color: '#ff4d4f',
        filter: (p) => p.category === 'power_vmot' || p.category === 'power_5v',
      },
      {
        id: '3v3',
        label: '3.3V Logic Supply Rails',
        color: '#22c55e',
        filter: (p) => p.category === 'power_3v3',
      },
      {
        id: 'coils',
        label: 'All Motor Coil Outputs (1A/1B/2A/2B)',
        color: '#f59e0b',
        filter: (p) => p.category === 'motor_coil',
      },
      {
        id: 'signals',
        label: 'Control Signals (STEP / DIR / EN)',
        color: '#06b6d4',
        filter: (p) => p.category.startsWith('signal_'),
      },
      {
        id: 'gnd',
        label: 'Ground Return Network (GND)',
        color: '#38bdf8',
        filter: (p) => p.category === 'gnd',
      },
      {
        id: 'jumpers',
        label: 'All Jumper-Bridged Paths',
        color: '#c084fc',
        filter: (p) => p.jumpers.length > 0,
      },
    ].filter((pr) => countBy(pr.filter) > 0);

    els.inspectorBody.innerHTML = `
      <div class="insp-card">
        <div class="section-label">Board Overview</div>
        <div style="font-weight:700;font-size:14px">${escapeHtml(b.title || 'Loaded KiCad PCB')}</div>
        <div style="color:var(--muted);font-size:11.5px;margin-top:3px;overflow-wrap:anywhere">${escapeHtml(b.relPath || '')}</div>
        <div class="stat-grid">
          <div class="stat-box">
            <div class="stat-label">Dimensions</div>
            <div class="stat-val">${b.bounds.width.toFixed(1)}×${b.bounds.height.toFixed(1)} mm</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">Copper Layers</div>
            <div class="stat-val">${escapeHtml(b.layers.join(' + '))}</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">Paths / Subpaths</div>
            <div class="stat-val">${b.stats.pathCount} / ${b.stats.subPathCount}</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">Jumpers / Vias</div>
            <div class="stat-val">${b.stats.jumperCount} JMP · ${b.stats.viaCount} via</div>
          </div>
        </div>
      </div>

      <div class="insp-card">
        <div class="section-label">Quick Highlight Current Groups</div>
        <div class="preset-grid">
          ${presets
            .map(
              (pr) => `
            <button class="preset-btn" data-preset="${pr.id}">
              <span class="preset-left">
                <span class="preset-swatch" style="background:${pr.color}"></span>
                <span>${escapeHtml(pr.label)}</span>
              </span>
              <span class="preset-count">${countBy(pr.filter)}</span>
            </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="insp-card">
        <div class="section-label">How to Use</div>
        <div style="color:var(--muted);font-size:12px;line-height:1.55">
          <strong style="color:var(--text)">Hover or touch</strong> any copper trace, pad, via, or jumper wire to light up where current flows.<br/>
          <strong style="color:var(--text)">Tap / Click</strong> to pin a path and inspect every subpath &amp; pin.<br/>
          Switch <strong style="color:var(--text)">Full Path ↔ Single Subpath</strong> to follow across <code>0Ω</code> jumpers or isolate one KiCad net.<br/>
          Use <strong style="color:var(--text)">Top View ↔ Bottom View</strong> to mirror the board for soldering/probing the copper side.
        </div>
      </div>
    `;

    els.inspectorBody.querySelectorAll('.preset-btn').forEach((btn) => {
      const preset = presets.find((x) => x.id === btn.dataset.preset);
      if (!preset) return;
      btn.addEventListener('click', () => {
        state.pinnedPathIds.clear();
        state.pinnedSubNet = null;
        for (const p of b.paths) {
          if (preset.filter(p)) state.pinnedPathIds.add(p.id);
        }
        syncPinnedBanner();
        renderPathList();
        updateHighlights();
        renderInspector();
      });
    });
  }

  // ---- Pan & Zoom (Mouse + Touch Pinch) ----
  let isDragging = false;
  let justPanned = false;
  let activePointers = new Map();
  let panStart = { x: 0, y: 0, tx: 0, ty: 0 };
  let pinchStart = null;

  function applyViewportTransform() {
    els.viewportGroup.setAttribute(
      'transform',
      `translate(${state.view.tx.toFixed(2)}, ${state.view.ty.toFixed(2)}) scale(${state.view.scale.toFixed(4)})`
    );
  }

  function fitBoardToView() {
    if (!state.board) return;
    const rect = els.canvasStage.getBoundingClientRect();
    const pad = 52;
    const availW = Math.max(rect.width - pad * 2, 160);
    const availH = Math.max(rect.height - pad * 2, 160);
    const bw = Math.max(state.board.bounds.width, 10);
    const bh = Math.max(state.board.bounds.height, 10);
    const scale = Math.min(availW / bw, availH / bh);
    const cx = (state.board.bounds.minX + state.board.bounds.maxX) / 2;
    const cy = (state.board.bounds.minY + state.board.bounds.maxY) / 2;
    state.view.scale = scale;
    state.view.tx = rect.width / 2 - cx * scale;
    state.view.ty = rect.height / 2 - cy * scale;
    applyViewportTransform();
  }

  function zoomAt(factor, clientX, clientY) {
    const rect = els.canvasStage.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const nextScale = Math.max(1.5, Math.min(48, state.view.scale * factor));
    const ratio = nextScale / state.view.scale;
    state.view.tx = px - (px - state.view.tx) * ratio;
    state.view.ty = py - (py - state.view.ty) * ratio;
    state.view.scale = nextScale;
    applyViewportTransform();
  }

  els.boardSvg.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.16 : 1 / 1.16;
    zoomAt(factor, ev.clientX, ev.clientY);
  }, { passive: false });

  els.boardSvg.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    justPanned = false;

    if (activePointers.size === 1) {
      panStart = {
        x: ev.clientX,
        y: ev.clientY,
        tx: state.view.tx,
        ty: state.view.ty,
      };
      pinchStart = null;
    } else if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      pinchStart = {
        dist,
        scale: state.view.scale,
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
      };
    }
  });

  window.addEventListener('pointermove', (ev) => {
    if (!activePointers.has(ev.pointerId)) return;
    activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (activePointers.size === 2 && pinchStart) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const factor = dist / pinchStart.dist;
      const desired = Math.max(1.5, Math.min(48, pinchStart.scale * factor));
      zoomAt(desired / state.view.scale, pinchStart.cx, pinchStart.cy);
      justPanned = true;
      return;
    }

    if (activePointers.size === 1) {
      const dx = ev.clientX - panStart.x;
      const dy = ev.clientY - panStart.y;
      if (!isDragging && Math.hypot(dx, dy) > 5) {
        isDragging = true;
        justPanned = true;
        els.boardSvg.classList.add('panning');
        hideTooltip();
      }
      if (isDragging) {
        state.view.tx = panStart.tx + dx;
        state.view.ty = panStart.ty + dy;
        applyViewportTransform();
      }
    }
  });

  const endPointer = (ev) => {
    activePointers.delete(ev.pointerId);
    if (activePointers.size < 2) pinchStart = null;
    if (activePointers.size === 0) {
      if (isDragging) {
        isDragging = false;
        els.boardSvg.classList.remove('panning');
        setTimeout(() => {
          justPanned = false;
        }, 40);
      }
    }
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);

  // Clicking empty board canvas clears pinned paths
  els.boardSvg.addEventListener('click', () => {
    if (justPanned) return;
    if (state.pinnedPathIds.size > 0) {
      clearAllPins();
    }
  });

  // ---- Controls Wiring ----
  function syncToolbarButtons() {
    els.flipBtn.classList.toggle('active', state.flippedBottom);
    els.flipLabel.textContent = state.flippedBottom ? 'Bottom (Mirrored)' : 'Top View';
    els.traceModeBtn.classList.toggle('active', state.traceMode === 'full');
    els.traceModeLabel.textContent = state.traceMode === 'full' ? 'Full Path' : 'Single Subpath';
    els.flowAnimBtn.classList.toggle('active', state.flowAnim);
    els.multiPinBtn.classList.toggle('active', state.multiPin);
  }

  els.boardSelect.addEventListener('change', () => {
    loadBoardById(els.boardSelect.value);
  });

  els.reloadBtn.addEventListener('click', () => {
    if (state.currentBoardId) loadBoardById(state.currentBoardId);
  });

  els.flipBtn.addEventListener('click', () => {
    state.flippedBottom = !state.flippedBottom;
    syncToolbarButtons();
    applyBoardFlipTransform();
  });

  els.traceModeBtn.addEventListener('click', () => {
    state.traceMode = state.traceMode === 'full' ? 'subpath' : 'full';
    if (state.traceMode === 'full') state.pinnedSubNet = null;
    syncToolbarButtons();
    syncPinnedBanner();
    updateHighlights();
    renderInspector();
  });

  els.flowAnimBtn.addEventListener('click', () => {
    state.flowAnim = !state.flowAnim;
    syncToolbarButtons();
    updateHighlights();
  });

  els.multiPinBtn.addEventListener('click', () => {
    state.multiPin = !state.multiPin;
    syncToolbarButtons();
  });

  els.clearPinsBtn.addEventListener('click', clearAllPins);

  document.querySelectorAll('.layer-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const layer = pill.dataset.layer;
      state.layers[layer] = !state.layers[layer];
      pill.classList.toggle('active', state.layers[layer]);
      applyLayerVisibility();
      updateHighlights();
    });
  });

  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    renderPathList();
  });

  els.catFilters.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.cat-chip');
    if (!btn) return;
    state.categoryFilter = btn.dataset.cat;
    els.catFilters.querySelectorAll('.cat-chip').forEach((c) => c.classList.toggle('active', c === btn));
    renderPathList();
  });

  els.zoomInBtn.addEventListener('click', () => {
    const r = els.canvasStage.getBoundingClientRect();
    zoomAt(1.28, r.left + r.width / 2, r.top + r.height / 2);
  });

  els.zoomOutBtn.addEventListener('click', () => {
    const r = els.canvasStage.getBoundingClientRect();
    zoomAt(1 / 1.28, r.left + r.width / 2, r.top + r.height / 2);
  });

  els.fitBtn.addEventListener('click', fitBoardToView);

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') clearAllPins();
  });

  window.addEventListener('resize', () => {
    if (state.board) fitBoardToView();
  });

  // ---- Local .kicad_pcb File Upload & Drag-and-Drop ----
  function loadLocalPcbFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = window.KiCadPathParser.parseBoard(String(reader.result || ''), {});
        applyBoardData({
          id: 'local_file',
          title: file.name,
          subtitle: 'Loaded locally',
          relPath: file.name,
          ...parsed,
        });
      } catch (err) {
        els.boardSubtitle.textContent = `Parse error: ${err.message}`;
      }
    };
    reader.readAsText(file);
  }

  els.fileInput.addEventListener('change', (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (f) loadLocalPcbFile(f);
    els.fileInput.value = '';
  });

  els.canvasStage.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    els.dropOverlay.classList.remove('hidden');
  });
  els.canvasStage.addEventListener('dragleave', (ev) => {
    if (ev.target === els.dropOverlay) els.dropOverlay.classList.add('hidden');
  });
  els.canvasStage.addEventListener('drop', (ev) => {
    ev.preventDefault();
    els.dropOverlay.classList.add('hidden');
    const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (f) loadLocalPcbFile(f);
  });

  // Init
  syncToolbarButtons();
  loadBoardList();
})();
