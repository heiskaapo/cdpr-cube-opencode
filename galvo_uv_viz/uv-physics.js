(() => {
  'use strict';

  // =========================================================================
  // 1. CANVAS & DOM SETUP
  // =========================================================================
  const cavityCanvas = document.getElementById('cavityCanvas');
  const cctx = cavityCanvas.getContext('2d');
  const ablationCanvas = document.getElementById('ablationCanvas');
  const actx = ablationCanvas.getContext('2d');

  const cavityHeading = document.getElementById('cavityHeading');
  const cavityReadout = document.getElementById('cavityReadout');
  const cavityCaption = document.getElementById('cavityCaption');

  const ablationHeading = document.getElementById('ablationHeading');
  const ablationReadout = document.getElementById('ablationReadout');
  const ablationCaption = document.getElementById('ablationCaption');

  const floatingTip = document.getElementById('floatingTip');

  let CW = 0, CH = 0, AW = 0, AH = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    const cr = cavityCanvas.parentElement.getBoundingClientRect();
    CW = Math.max(300, Math.floor(cr.width));
    CH = Math.max(160, Math.floor(cr.height));
    cavityCanvas.width = Math.round(CW * DPR);
    cavityCanvas.height = Math.round(CH * DPR);
    cctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    const ar = ablationCanvas.parentElement.getBoundingClientRect();
    AW = Math.max(300, Math.floor(ar.width));
    AH = Math.max(180, Math.floor(ar.height));
    ablationCanvas.width = Math.round(AW * DPR);
    ablationCanvas.height = Math.round(AH * DPR);
    actx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // =========================================================================
  // 2. PHYSICS HELPERS (Wavelength <-> Photon Energy <-> Color)
  // =========================================================================
  // E (eV) = 1239.84 / lambda (nm)
  function photonEnergyEv(nm) {
    return 1239.84 / nm;
  }

  function wavelengthStyle(nm) {
    if (nm <= 385) return { core: '#f3e8ff', glow: '#a855f7', rgba: 'rgba(168,85,247,', name: '355 nm UV (Cold)' };
    if (nm <= 480) return { core: '#dbeafe', glow: '#3b82f6', rgba: 'rgba(59,130,246,', name: '450 nm Blue Diode' };
    if (nm <= 580) return { core: '#dcfce7', glow: '#22c55e', rgba: 'rgba(34,197,94,',  name: '532 nm Green SHG' };
    if (nm <= 760) return { core: '#fee2e2', glow: '#f97316', rgba: 'rgba(249,115,22,', name: 'Near-Red' };
    return { core: '#ffedd5', glow: '#ef4444', rgba: 'rgba(239,68,68,', name: '1064 nm IR (Thermal)' };
  }

  // Approximate copper optical absorption fraction vs wavelength
  function copperAbsorption(nm) {
    if (nm <= 400) return 0.58;        // Strong UV absorption (~58%!)
    if (nm <= 550) return 0.36;        // Moderate green absorption
    if (nm <= 700) return 0.12;
    return 0.04;                       // Copper is a 96% mirror at 1064 nm IR!
  }

  // =========================================================================
  // 3. STATE FOR BOTH INTERACTIVE STAGES
  // =========================================================================
  const cav = {
    time: 0,
    qSwitchGain: 1.0,        // 0.15 (weak CW) -> 1.0 (sharp nanosecond Q-switched pulse!)
    thgDetuneDeg: 0.0,       // -12°..+12° phase-matching tilt on THG LBO crystal!
    hoveredStage: null,
    dragTarget: null,        // 'qswitch' | 'thg'
    lastY: 0,
    photons: []
  };

  const STAGE_DESCRIPTIONS = {
    pump: {
      title: '808 nm Semiconductor Pump Diode',
      caption: '<strong>Stage 1 — Optical Pumping:</strong> There is no practical high-power direct 355 nm laser diode, so the machine starts with an efficient <strong>808 nm AlGaAs diode bar</strong> pumping photons into the gain crystal.'
    },
    ndyvo4: {
      title: 'Nd:YVO₄ Gain Crystal (1064 nm Fundamental IR)',
      caption: '<strong>Stage 2 — Lasing at 1064 nm (ω):</strong> Neodymium ions (Nd³⁺) absorb 808 nm pump light and emit coherent near-infrared light at <strong>1064 nm (1.16 eV)</strong> oscillating inside the optical resonator.'
    },
    qswitch: {
      title: 'Acousto-Optic Q-Switch (Drag Vertically to Test!)',
      caption: '<strong>Stage 3 — Nanosecond Pulse Compression:</strong> Drag the <strong>Q-Switch</strong> gate! Nonlinear harmonic conversion scales with peak intensity squared/cubed (<em>I₃ω ∝ Iω³</em>). Q-switching compresses energy into <strong>~15 ns pulses</strong> with kilowatts of peak power—without it, UV conversion collapses.'
    },
    shg: {
      title: 'SHG LBO Crystal — Second Harmonic Generation (ω + ω → 2ω)',
      caption: '<strong>Stage 4 — Frequency Doubling (532 nm Green):</strong> Under intense pulsed electric fields inside a nonlinear Lithium Triborate (<strong>LBO</strong>) crystal, pairs of 1064 nm IR photons combine coherently into single <strong>532 nm green photons (2.33 eV)</strong>.'
    },
    thg: {
      title: 'THG LBO Crystal — Third Harmonic Generation (Drag to Tilt Phase Match!)',
      caption: '<strong>Stage 5 — Sum-Frequency Tripling (355 nm UV):</strong> Drag the <strong>THG crystal</strong> to tilt it! When crystal angle &amp; temperature are phase-matched, one 1064 nm (ω) + one 532 nm (2ω) photon fuse into one <strong>355 nm UV photon (3.49 eV)</strong>. Tilt it off-angle and destructive interference kills UV output.'
    },
    dichroic: {
      title: 'Dichroic Harmonic Separator & Beam Dump',
      caption: '<strong>Stage 6 — Spectral Filtering:</strong> Frequency conversion is never 100% efficient, so leftover 1064 nm IR and 532 nm green travel alongside the UV. A <strong>dichroic mirror</strong> reflects pure <strong>355 nm UV</strong> out to the galvos while dumping unconverted IR/green safely into an internal heat sink.'
    }
  };

  // Bottom Stage: Atomic / Molecular Lattice Simulation!
  const GRID_COLS = 54;
  const GRID_ROWS = 14;
  const CU_ROWS = 5;        // Top 5 rows = Copper atoms; bottom 9 rows = FR-2 phenolic polymer nodes!

  const abl = {
    wavelengthNm: 355,       // Draggable across 355 nm (UV) <-> 1064 nm (IR)!
    beamNormX: 0.50,         // 0.16..0.84 normalized X across lattice
    autoSweep: true,
    dragTarget: null,        // 'spectrum' | 'beam'
    atoms: [],
    ejected: [],             // Vaporized atoms / intact cold plume vs hot splatter droplets
    photons: [],             // Falling laser photons hitting lattice
    resetTimer: 0
  };

  function initLattice() {
    abl.atoms = [];
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        abl.atoms.push({
          c, r,
          isCopper: r < CU_ROWS,
          alive: true,
          energy: 0,         // absorbed bond-breaking energy (0..1)
          temp: 0,           // local lattice temperature / vibration (0..1)
          charred: 0,        // 0..1 FR-2 carbonization (only under hot thermal IR!)
          melted: 0,         // 0..1 copper recast burr deformation
          phase: Math.random() * Math.PI * 2
        });
      }
    }
    abl.ejected = [];
  }
  initLattice();

  // =========================================================================
  // 4. STAGE 01: DPSS 355 nm UV CAVITY SIMULATION & RENDERING
  // =========================================================================
  function getCavityLayout() {
    const midY = CH * 0.49;
    const padL = 34, padR = 46;
    const span = CW - padL - padR;
    return {
      midY,
      pump:     { x: padL + span * 0.05, w: Math.min(78, span * 0.095), h: 52 },
      ndyvo4:   { x: padL + span * 0.21, w: Math.min(82, span * 0.10),  h: 48 },
      qswitch:  { x: padL + span * 0.37, w: Math.min(54, span * 0.068), h: 64 },
      shg:      { x: padL + span * 0.53, w: Math.min(68, span * 0.082), h: 50 },
      thg:      { x: padL + span * 0.69, w: Math.min(68, span * 0.082), h: 50 },
      dichroic: { x: padL + span * 0.85, w: 36, h: 64 },
      exitX: CW - 18
    };
  }

  function computeHarmonicEfficiencies() {
    // Phase-matching sinc^2 curve for THG LBO crystal angle detuning!
    const rad = cav.thgDetuneDeg * 0.42;
    const sinc = Math.abs(rad) < 1e-4 ? 1 : Math.sin(rad) / rad;
    const phaseMatch = Math.max(0.02, sinc * sinc);

    // Peak intensity scales sharply with Q-Switch compression (CW = ~0.08 peak vs Q-switched = 1.0)
    const peakI = Math.pow(cav.qSwitchGain, 1.8);
    const shgEff = Math.min(0.68, 0.68 * peakI * peakI);               // I_2w ∝ I_w^2
    const thgEff = Math.min(0.45, 0.45 * peakI * peakI * peakI * phaseMatch); // I_3w ∝ I_w^3 * sinc^2
    const uvPowerW = 5.0 * (thgEff / 0.45);
    return { peakI, shgEff, thgEff, phaseMatch, uvPowerW };
  }

  function drawSineWave(ctx, x0, x1, y, amp, wavelengthPx, phase, color, glowColor, alpha) {
    if (alpha <= 0.02 || x1 <= x0) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    // Glow pass
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += 2.5) {
      const wy = y + Math.sin((x - x0) / wavelengthPx * Math.PI * 2 - phase) * amp;
      if (x === x0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
    }
    ctx.stroke();
    // Crisp core wave
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  function drawCavity(dt) {
    cav.time += dt;
    const L = getCavityLayout();
    const { peakI, shgEff, thgEff, phaseMatch, uvPowerW } = computeHarmonicEfficiencies();

    cctx.clearRect(0, 0, CW, CH);

    // Subtle optical bench grid
    cctx.fillStyle = '#060911';
    cctx.fillRect(0, 0, CW, CH);
    cctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    cctx.lineWidth = 1;
    for (let x = 24; x < CW; x += 28) { cctx.beginPath(); cctx.moveTo(x, 0); cctx.lineTo(x, CH); cctx.stroke(); }
    for (let y = 20; y < CH; y += 28) { cctx.beginPath(); cctx.moveTo(0, y); cctx.lineTo(CW, y); cctx.stroke(); }

    // Optical axis centerline
    cctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    cctx.setLineDash([4, 4]);
    cctx.beginPath();
    cctx.moveTo(20, L.midY);
    cctx.lineTo(CW - 20, L.midY);
    cctx.stroke();
    cctx.setLineDash([]);

    // Animated pulse envelope when Q-Switched!
    const pulseTrain = 0.55 + 0.45 * Math.pow(Math.max(0, Math.sin(cav.time * 5.2)), 4);
    const env = cav.qSwitchGain > 0.35 ? (0.35 + 0.65 * pulseTrain) : 1.0;

    // 1. 808 nm Pump Beam (Pump -> Nd:YVO4)
    drawSineWave(cctx, L.pump.x + L.pump.w * 0.5, L.ndyvo4.x - L.ndyvo4.w * 0.5, L.midY,
      5, 34, cav.time * 7, '#fca5a5', 'rgba(220,38,38,0.45)', 0.85);

    // 2. 1064 nm Fundamental IR Wave (Nd:YVO4 -> Q-Switch -> SHG)
    const irAmp = 5 + peakI * 7 * env;
    drawSineWave(cctx, L.ndyvo4.x + L.ndyvo4.w * 0.5, L.qswitch.x - L.qswitch.w * 0.5, L.midY,
      7, 42, cav.time * 8, '#fdba74', 'rgba(249,115,22,0.42)', 0.85);
    drawSineWave(cctx, L.qswitch.x + L.qswitch.w * 0.5, L.shg.x - L.shg.w * 0.5, L.midY,
      irAmp, 42, cav.time * 8.5, '#fdba74', 'rgba(249,115,22,0.48)', 0.92);

    // 3. SHG -> THG: Remaining 1064 nm IR + newly doubled 532 nm Green (2× tighter wavelength!)
    drawSineWave(cctx, L.shg.x + L.shg.w * 0.5, L.thg.x - L.thg.w * 0.5, L.midY + 8,
      irAmp * 0.65, 42, cav.time * 8.5, '#fdba74', 'rgba(249,115,22,0.32)', 0.58);
    drawSineWave(cctx, L.shg.x + L.shg.w * 0.5, L.thg.x - L.thg.w * 0.5, L.midY - 6,
      (4 + 9 * shgEff) * env, 21, cav.time * 12, '#86efac', 'rgba(34,197,94,0.52)', Math.max(0.12, shgEff * 1.35));

    // 4. THG -> Dichroic: 1064 nm + 532 nm + brand-new 355 nm UV (3× tighter wavelength!)
    drawSineWave(cctx, L.thg.x + L.thg.w * 0.5, L.dichroic.x, L.midY + 12,
      irAmp * 0.45, 42, cav.time * 8.5, '#fdba74', 'rgba(249,115,22,0.24)', 0.4);
    drawSineWave(cctx, L.thg.x + L.thg.w * 0.5, L.dichroic.x, L.midY + 4,
      (3 + 6 * shgEff) * env, 21, cav.time * 12, '#86efac', 'rgba(34,197,94,0.3)', Math.max(0.1, shgEff * 0.7));
    drawSineWave(cctx, L.thg.x + L.thg.w * 0.5, L.dichroic.x, L.midY - 9,
      (3 + 11 * (thgEff / 0.45)) * env, 14, cav.time * 16, '#f5d0fe', 'rgba(168,85,247,0.7)', Math.max(0.08, (thgEff / 0.45) * 1.05));

    // 5. Dichroic Output: Pure 355 nm UV reflects cleanly right (exit) while residual IR + Green drop down into Beam Dump!
    drawSineWave(cctx, L.dichroic.x, L.exitX, L.midY,
      (3 + 11 * (thgEff / 0.45)) * env, 14, cav.time * 16, '#ffffff', 'rgba(168,85,247,0.85)', Math.max(0.08, (thgEff / 0.45) * 1.1));

    // Residual IR + Green deflected downward into Beam Dump below dichroic mirror
    const dumpY = CH - 24;
    cctx.save();
    cctx.strokeStyle = 'rgba(249, 115, 22, 0.45)';
    cctx.lineWidth = 2.2;
    cctx.beginPath(); cctx.moveTo(L.dichroic.x - 2, L.midY + 4); cctx.lineTo(L.dichroic.x - 2, dumpY - 12); cctx.stroke();
    cctx.strokeStyle = `rgba(34, 197, 94, ${Math.max(0.1, shgEff * 0.7)})`;
    cctx.beginPath(); cctx.moveTo(L.dichroic.x + 3, L.midY + 4); cctx.lineTo(L.dichroic.x + 3, dumpY - 12); cctx.stroke();
    // Finned aluminum Beam Dump heat sink
    cctx.fillStyle = '#1e293b';
    cctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    cctx.lineWidth = 1;
    cctx.beginPath(); cctx.roundRect(L.dichroic.x - 26, dumpY - 12, 52, 18, 4); cctx.fill(); cctx.stroke();
    cctx.fillStyle = '#94a3b8';
    cctx.font = '600 9px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('IR+532 Dump', L.dichroic.x, dumpY);
    cctx.restore();

    // Draw the 6 optical stages cleanly on top of the beams
    drawCrystalBox(L.pump, L.midY, '808 nm', 'Pump Diode', '#dc2626', 'rgba(127,29,29,0.55)', cav.hoveredStage === 'pump');
    drawCrystalBox(L.ndyvo4, L.midY, 'Nd:YVO₄', '1064 nm (ω)', '#f97316', 'rgba(124,45,18,0.52)', cav.hoveredStage === 'ndyvo4');

    // Interactive Q-Switch stage (vertical draggable gate!)
    drawQSwitch(L.qswitch, L.midY, cav.hoveredStage === 'qswitch' || cav.dragTarget === 'qswitch');

    drawCrystalBox(L.shg, L.midY, 'LBO (SHG)', 'ω+ω → 532 nm', '#22c55e', 'rgba(20,83,45,0.52)', cav.hoveredStage === 'shg');

    // Interactive THG Crystal (draggable tilt angle for phase matching!)
    drawTiltedCrystal(L.thg, L.midY, cav.thgDetuneDeg, phaseMatch, cav.hoveredStage === 'thg' || cav.dragTarget === 'thg');

    // Dichroic Mirror (angled 45° glass plate)
    drawDichroic(L.dichroic, L.midY, cav.hoveredStage === 'dichroic');

    // Photon fusion callout badges cleanly above beam gaps
    cctx.save();
    cctx.font = '600 9.5px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    drawSmallBadge(cctx, (L.ndyvo4.x + L.qswitch.x) * 0.5, 22, '1.16 eV · IR', '#fdba74');
    drawSmallBadge(cctx, (L.shg.x + L.thg.x) * 0.5, 22, '2.33 eV · 2ω Green', '#86efac');
    drawSmallBadge(cctx, (L.thg.x + L.dichroic.x) * 0.5, 22, `3.49 eV · 3ω UV (${Math.round(phaseMatch * 100)}% match)`, '#e9d5ff');
    drawSmallBadge(cctx, (L.dichroic.x + L.exitX) * 0.5 - 6, L.midY - 30, `${uvPowerW.toFixed(1)} W UV Out →`, uvPowerW > 2.5 ? '#d8b4fe' : '#f87171');
    cctx.restore();

    // Update Cavity HUD readout & caption
    const modeLabel = cav.qSwitchGain > 0.7 ? 'Q-Switched (15 ns)' : (cav.qSwitchGain > 0.35 ? 'Weak Pulses' : 'Near-CW (Low Peak)');
    cavityReadout.innerHTML = `
      <span class="pill-metric cyan">Q-Switch: <strong>${modeLabel}</strong></span>
      <span class="pill-metric green">Phase Match: <strong>${Math.round(phaseMatch * 100)}%</strong> (${cav.thgDetuneDeg >= 0 ? '+' : ''}${cav.thgDetuneDeg.toFixed(1)}°)</span>
      <span class="pill-metric ${uvPowerW > 2.5 ? 'uv' : 'danger'}">355 nm Out: <strong>${uvPowerW.toFixed(2)} W</strong></span>
    `;

    const activeStage = cav.dragTarget || cav.hoveredStage;
    if (activeStage && STAGE_DESCRIPTIONS[activeStage]) {
      cavityHeading.textContent = STAGE_DESCRIPTIONS[activeStage].title;
      cavityCaption.innerHTML = STAGE_DESCRIPTIONS[activeStage].caption;
    } else {
      cavityHeading.textContent = 'DPSS Frequency-Tripled Resonator (808 → 1064 → 532 → 355 nm)';
      cavityCaption.innerHTML = 'Because high-power 355 nm laser diodes don’t exist at low cost, the F2 Ultra UV pumps an <strong>Nd:YVO₄</strong> IR laser (1064 nm), compresses it into nanosecond pulses via a <strong>Q-Switch</strong>, doubles it to <strong>532 nm green</strong>, and sums <em>1064 + 532 → 355 nm UV</em> inside two nonlinear <strong>LBO crystals</strong>. <em>Try dragging the Q-Switch or tilting the THG crystal!</em>';
    }
  }

  function drawSmallBadge(ctx, x, y, text, color) {
    ctx.save();
    ctx.textAlign = 'center';
    const w = ctx.measureText(text).width + 16;
    const clampedX = Math.max(12 + w * 0.5, Math.min(ctx.canvas.width / DPR - 12 - w * 0.5, x));
    ctx.fillStyle = 'rgba(7, 11, 19, 0.92)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(clampedX - w * 0.5, y - 9.5, w, 19, 9.5);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(text, clampedX, y + 3.5);
    ctx.restore();
  }

  function drawCrystalBox(box, midY, title, sub, strokeCol, fillCol, hot) {
    cctx.save();
    cctx.fillStyle = fillCol;
    cctx.strokeStyle = hot ? '#ffffff' : strokeCol;
    cctx.lineWidth = hot ? 2.2 : 1.5;
    cctx.beginPath();
    cctx.roundRect(box.x - box.w * 0.5, midY - box.h * 0.5, box.w, box.h, 8);
    cctx.fill(); cctx.stroke();

    cctx.fillStyle = '#f8fafc';
    cctx.font = '650 10.5px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText(title, box.x, midY - 2);
    cctx.fillStyle = '#cbd5e1';
    cctx.font = '500 9px Inter, system-ui, sans-serif';
    cctx.fillText(sub, box.x, midY + 12);
    cctx.restore();
  }

  function drawQSwitch(box, midY, hot) {
    cctx.save();
    // Outer acousto-optic housing
    cctx.fillStyle = 'rgba(14, 116, 144, 0.22)';
    cctx.strokeStyle = hot ? '#7dd3fc' : 'rgba(56, 189, 248, 0.65)';
    cctx.lineWidth = hot ? 2.2 : 1.5;
    cctx.beginPath();
    cctx.roundRect(box.x - box.w * 0.5, midY - box.h * 0.5, box.w, box.h, 8);
    cctx.fill(); cctx.stroke();

    // Vertical draggable gate indicator showing pulse compression (0..1)
    const barH = (box.h - 14) * cav.qSwitchGain;
    cctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    cctx.fillRect(box.x - box.w * 0.5 + 5, midY + box.h * 0.5 - 7 - barH, box.w - 10, barH);

    // Draggable handle line
    const handleY = midY + box.h * 0.5 - 7 - barH;
    cctx.fillStyle = '#38bdf8';
    cctx.fillRect(box.x - box.w * 0.5 + 3, handleY - 2, box.w - 6, 4);

    cctx.fillStyle = '#f0f9ff';
    cctx.font = '650 10px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('Q-Switch', box.x, midY - box.h * 0.5 - 8);
    cctx.fillStyle = '#7dd3fc';
    cctx.font = '600 9px Inter, system-ui, sans-serif';
    cctx.fillText('⇅ Drag', box.x, midY + box.h * 0.5 + 14);
    cctx.restore();
  }

  function drawTiltedCrystal(box, midY, detuneDeg, matchFrac, hot) {
    cctx.save();
    cctx.translate(box.x, midY);
    cctx.rotate(detuneDeg * Math.PI / 180 * 1.4);

    cctx.fillStyle = matchFrac > 0.6 ? 'rgba(107, 33, 168, 0.52)' : 'rgba(71, 85, 105, 0.45)';
    cctx.strokeStyle = hot ? '#ffffff' : (matchFrac > 0.6 ? '#c084fc' : '#f87171');
    cctx.lineWidth = hot ? 2.2 : 1.6;
    cctx.beginPath();
    cctx.roundRect(-box.w * 0.5, -box.h * 0.5, box.w, box.h, 8);
    cctx.fill(); cctx.stroke();

    cctx.fillStyle = '#f8fafc';
    cctx.font = '650 10.5px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('LBO (THG)', 0, -2);
    cctx.fillStyle = '#e9d5ff';
    cctx.font = '500 9px Inter, system-ui, sans-serif';
    cctx.fillText('ω+2ω → 355', 0, 12);
    cctx.restore();

    cctx.save();
    cctx.fillStyle = hot ? '#f5d0fe' : '#c084fc';
    cctx.font = '600 9px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('⟳ Drag to tilt', box.x, midY + box.h * 0.5 + 15);
    cctx.restore();
  }

  function drawDichroic(box, midY, hot) {
    cctx.save();
    cctx.translate(box.x, midY);
    cctx.rotate(-Math.PI * 0.25);
    cctx.fillStyle = 'rgba(186, 230, 253, 0.28)';
    cctx.strokeStyle = hot ? '#ffffff' : '#7dd3fc';
    cctx.lineWidth = hot ? 2.4 : 1.8;
    cctx.beginPath();
    cctx.roundRect(-5, -28, 10, 56, 3);
    cctx.fill(); cctx.stroke();
    cctx.restore();

    cctx.save();
    cctx.fillStyle = '#bae6fd';
    cctx.font = '600 9.5px Inter, system-ui, sans-serif';
    cctx.textAlign = 'center';
    cctx.fillText('Dichroic', box.x, midY - 32);
    cctx.restore();
  }

  // =========================================================================
  // 5. STAGE 02: ATOMIC & MOLECULAR "COLD ABLATION" SIMULATOR
  // =========================================================================
  function getAblationLayout() {
    // Spectrum drag bar cleanly docked along the top strip of the lower canvas
    const specX = 48;
    const specW = AW - 96;
    const specY = 26;
    const latticeTop = 96;
    const latticeBot = AH - 16;
    const latticeL = 36;
    const latticeR = AW - 36;
    const cellW = (latticeR - latticeL) / GRID_COLS;
    const cellH = (latticeBot - latticeTop) / GRID_ROWS;
    return { specX, specW, specY, latticeTop, latticeBot, latticeL, latticeR, cellW, cellH };
  }

  function nmToSpecX(nm, L) {
    // Left = 1064 nm IR (Hot Thermal) -> Right = 355 nm UV (Cold Photochemical)
    const t = (1064 - nm) / (1064 - 355);
    return L.specX + Math.max(0, Math.min(1, t)) * L.specW;
  }

  function specXToNm(x, L) {
    const t = Math.max(0, Math.min(1, (x - L.specX) / L.specW));
    return 1064 - t * (1064 - 355);
  }

  function updateAblation(dt) {
    const L = getAblationLayout();
    const nm = abl.wavelengthNm;
    const eV = photonEnergyEv(nm);
    // Cold photochemical ratio: 0 at 1064 nm IR (1.16 eV), ramps cleanly to 1.0 at 355 nm UV (3.49 eV)!
    const coldRatio = Math.max(0, Math.min(1, (eV - 1.5) / (3.49 - 1.5)));
    const hotRatio = 1 - coldRatio;

    // Gentle auto-sweep across the center moat unless user is dragging the beam
    if (abl.autoSweep && abl.dragTarget !== 'beam') {
      abl.beamNormX = 0.50 + Math.sin(cav.time * 1.15) * 0.16;
    }

    // Periodically regenerate the lattice softly once deeply etched so the demo never goes empty
    const aliveCu = abl.atoms.filter(a => a.isCopper && a.alive).length;
    if (aliveCu < GRID_COLS * CU_ROWS * 0.45 && abl.dragTarget !== 'beam') {
      abl.resetTimer += dt;
      if (abl.resetTimer > 2.2) {
        initLattice();
        abl.resetTimer = 0;
      }
    }

    const beamX = L.latticeL + abl.beamNormX * (L.latticeR - L.latticeL);
    const beamCol = abl.beamNormX * GRID_COLS;

    // Spawn incoming animated laser photons falling toward the lattice
    if (abl.photons.length < 28) {
      const spread = (1.2 + hotRatio * 2.4) * L.cellW;
      abl.photons.push({
        x: beamX + (Math.random() - 0.5) * spread,
        y: L.specY + 26,
        vy: 240 + Math.random() * 110,
        eV
      });
    }

    // Find topmost alive atom at each column near the beam
    for (let i = abl.photons.length - 1; i >= 0; i--) {
      const ph = abl.photons[i];
      ph.y += ph.vy * dt;
      const col = Math.floor((ph.x - L.latticeL) / L.cellW);
      if (col >= 0 && col < GRID_COLS) {
        // Find first alive atom in this column
        let hitAtom = null;
        for (let r = 0; r < GRID_ROWS; r++) {
          const a = abl.atoms[r * GRID_COLS + col];
          if (a.alive) {
            const ay = L.latticeTop + (r + 0.5) * L.cellH;
            if (ph.y >= ay - 4) { hitAtom = a; break; }
          }
        }
        if (hitAtom) {
          if (coldRatio > 0.65) {
            // COLD PHOTOCHEMICAL ABLATION:
            // Photon energy (3.49 eV) breaks atomic/chemical bonds directly!
            // Copper ablates cleanly; stop mostly at FR-2 interface (like FR2 Traces preset)
            if (hitAtom.isCopper) {
              hitAtom.energy += 0.55;
              hitAtom.temp = Math.min(1, hitAtom.temp + 0.14); // minimal residual heat
              if (hitAtom.energy >= 1.0) {
                hitAtom.alive = false;
                spawnEjected(hitAtom, L, true);
              }
            } else {
              // At FR-2 surface, cold UV barely warms a single top layer without charring!
              hitAtom.temp = Math.min(0.28, hitAtom.temp + 0.08);
            }
          } else {
            // HOT PHOTOTHERMAL HEATING (IR / Long Wavelength):
            // Photon energy (1.16 eV) CANNOT break bonds directly -> dumps heat into lattice vibrations!
            hitAtom.temp = Math.min(1.0, hitAtom.temp + 0.42 + hotRatio * 0.35);
            if (hitAtom.temp > 0.88 && Math.random() < 0.32) {
              hitAtom.alive = false;
              spawnEjected(hitAtom, L, false);
            }
          }
          abl.photons.splice(i, 1);
          continue;
        }
      }
      if (ph.y > L.latticeBot) abl.photons.splice(i, 1);
    }

    // 2D Thermal Heat Diffusion across the atomic lattice!
    // Under UV (cold), energy leaves with ejected vapor before diffusing; under IR (hot), heat spreads wide!
    const diffRate = (0.2 + hotRatio * 3.8) * dt;
    const coolRate = (1.6 - hotRatio * 0.95) * dt;
    const nextTemp = new Float32Array(abl.atoms.length);

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const idx = r * GRID_COLS + c;
        const a = abl.atoms[idx];
        let sum = 0, cnt = 0;
        const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [dc, dr] of dirs) {
          const nc = c + dc, nr = r + dr;
          if (nc >= 0 && nc < GRID_COLS && nr >= 0 && nr < GRID_ROWS) {
            const nb = abl.atoms[nr * GRID_COLS + nc];
            if (nb.alive) { sum += nb.temp; cnt++; }
          }
        }
        const avg = cnt > 0 ? sum / cnt : 0;
        let t = a.temp + (avg - a.temp) * Math.min(0.8, diffRate) - a.temp * coolRate;
        // Under hot IR, beam directly heats nearby neighborhood even while reflecting off shiny copper
        const colDist = Math.abs(c - beamCol);
        if (hotRatio > 0.35 && colDist < 5.5 && a.alive) {
          t += hotRatio * Math.max(0, 1 - colDist / 5.5) * 0.55 * dt;
        }
        nextTemp[idx] = Math.max(0, Math.min(1, t));
      }
    }

    for (let i = 0; i < abl.atoms.length; i++) {
      const a = abl.atoms[i];
      a.temp = nextTemp[i];
      if (!a.isCopper && a.temp > 0.42) {
        // Hot FR-2 phenolic resin carbonizes/chars permanently!
        a.charred = Math.min(1, a.charred + (a.temp - 0.42) * dt * 1.4);
      }
      if (a.isCopper && a.temp > 0.55) {
        // Hot melted copper swells into rough burrs!
        a.melted = Math.min(1, a.melted + (a.temp - 0.55) * dt * 1.2);
      }
    }

    // Update ejected vapor / molten splatter particles
    for (let i = abl.ejected.length - 1; i >= 0; i--) {
      const e = abl.ejected[i];
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (!e.cold) e.vy += 240 * dt; // hot molten droplets droop & re-deposit as burrs!
      e.life -= e.decay * dt;
      if (e.life <= 0) abl.ejected.splice(i, 1);
    }
  }

  function spawnEjected(atom, L, isCold) {
    if (abl.ejected.length > 90) return;
    const x = L.latticeL + (atom.c + 0.5) * L.cellW;
    const y = L.latticeTop + (atom.r + 0.5) * L.cellH;
    abl.ejected.push({
      x, y,
      vx: isCold ? (Math.random() - 0.5) * 28 + 18 : (Math.random() - 0.5) * 95,
      vy: isCold ? -(85 + Math.random() * 75) : -(40 + Math.random() * 55),
      r: isCold ? 2.1 : 3.4,
      cold: isCold,
      life: 1.0,
      decay: isCold ? 1.5 : 1.1
    });
  }

  function drawAblation() {
    const L = getAblationLayout();
    const nm = abl.wavelengthNm;
    const eV = photonEnergyEv(nm);
    const style = wavelengthStyle(nm);
    const coldRatio = Math.max(0, Math.min(1, (eV - 1.5) / (3.49 - 1.5)));
    const absPct = Math.round(copperAbsorption(nm) * 100);

    actx.clearRect(0, 0, AW, AH);
    actx.fillStyle = '#060911';
    actx.fillRect(0, 0, AW, AH);

    // -----------------------------------------------------------------------
    // A. DRAGGABLE ELECTROMAGNETIC SPECTRUM BAR (1064 nm IR <-> 355 nm UV)
    // -----------------------------------------------------------------------
    const specGrad = actx.createLinearGradient(L.specX, 0, L.specX + L.specW, 0);
    specGrad.addColorStop(0.00, '#991b1b'); // 1064 nm IR
    specGrad.addColorStop(0.28, '#ea580c'); // ~860 nm
    specGrad.addColorStop(0.75, '#22c55e'); // 532 nm Green
    specGrad.addColorStop(0.87, '#3b82f6'); // 450 nm Blue
    specGrad.addColorStop(1.00, '#a855f7'); // 355 nm UV
    actx.fillStyle = specGrad;
    actx.beginPath();
    actx.roundRect(L.specX, L.specY - 5, L.specW, 10, 5);
    actx.fill();

    // Benchmark ticks along the spectrum
    const ticks = [
      { nm: 1064, label: '1064 nm IR · 1.16 eV (Hot Thermal)' },
      { nm: 532,  label: '532 nm Green · 2.33 eV' },
      { nm: 355,  label: '355 nm UV · 3.49 eV (Cold Ablation)' }
    ];
    actx.font = '600 9.5px Inter, system-ui, sans-serif';
    for (const tk of ticks) {
      const tx = nmToSpecX(tk.nm, L);
      actx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      actx.lineWidth = 1.2;
      actx.beginPath(); actx.moveTo(tx, L.specY - 8); actx.lineTo(tx, L.specY + 8); actx.stroke();
      actx.fillStyle = Math.abs(nm - tk.nm) < 40 ? '#ffffff' : 'rgba(203, 213, 225, 0.72)';
      actx.textAlign = tk.nm === 1064 ? 'left' : (tk.nm === 355 ? 'right' : 'center');
      actx.fillText(tk.label, tx, L.specY + 21);
    }

    // Draggable glowing Spectrum Thumb
    const thumbX = nmToSpecX(nm, L);
    actx.save();
    actx.fillStyle = style.glow;
    actx.shadowColor = style.glow;
    actx.shadowBlur = 14;
    actx.beginPath();
    actx.arc(thumbX, L.specY, 9, 0, Math.PI * 2);
    actx.fill();
    actx.fillStyle = '#ffffff';
    actx.beginPath();
    actx.arc(thumbX, L.specY, 3.8, 0, Math.PI * 2);
    actx.fill();
    actx.restore();

    // Bond-Energy Comparison Mini-Gauge (Left side above lattice)
    const beamX = L.latticeL + abl.beamNormX * (L.latticeR - L.latticeL);

    // -----------------------------------------------------------------------
    // B. INCOMING LASER BEAM CONE & PHOTON PACKETS
    // -----------------------------------------------------------------------
    const coneHalfTop = 18 + (1 - coldRatio) * 16;
    const coneHalfBot = 8 + (1 - coldRatio) * 20;
    const bg = actx.createLinearGradient(beamX, L.specY + 24, beamX, L.latticeTop + CU_ROWS * L.cellH);
    bg.addColorStop(0, style.rgba + '0.08)');
    bg.addColorStop(0.7, style.rgba + '0.32)');
    bg.addColorStop(1, style.rgba + '0.58)');
    actx.fillStyle = bg;
    actx.beginPath();
    actx.moveTo(beamX - coneHalfTop, L.specY + 26);
    actx.lineTo(beamX + coneHalfTop, L.specY + 26);
    actx.lineTo(beamX + coneHalfBot, L.latticeTop + CU_ROWS * L.cellH);
    actx.lineTo(beamX - coneHalfBot, L.latticeTop + CU_ROWS * L.cellH);
    actx.closePath();
    actx.fill();

    // Falling photon wavelets
    for (const ph of abl.photons) {
      actx.fillStyle = style.core;
      actx.beginPath();
      actx.arc(ph.x, ph.y, coldRatio > 0.6 ? 2.1 : 2.8, 0, Math.PI * 2);
      actx.fill();
    }

    // -----------------------------------------------------------------------
    // C. ATOMIC & MOLECULAR LATTICE (35 µm Copper + Adhesive + FR-2 Phenolic)
    // -----------------------------------------------------------------------
    // Subtle layer background labels on far left/right
    const cuBotY = L.latticeTop + CU_ROWS * L.cellH;
    actx.fillStyle = 'rgba(224, 134, 84, 0.06)';
    actx.fillRect(L.latticeL - 6, L.latticeTop - 4, L.latticeR - L.latticeL + 12, cuBotY - L.latticeTop + 4);
    actx.fillStyle = 'rgba(124, 92, 62, 0.09)';
    actx.fillRect(L.latticeL - 6, cuBotY, L.latticeR - L.latticeL + 12, L.latticeBot - cuBotY + 4);

    // Draw adhesive bond line between Copper and FR-2
    actx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    actx.setLineDash([4, 4]);
    actx.beginPath();
    actx.moveTo(L.latticeL - 6, cuBotY);
    actx.lineTo(L.latticeR + 6, cuBotY);
    actx.stroke();
    actx.setLineDash([]);

    // Draw covalent chemical bond lines between alive FR-2 nodes (so user SEES bonds!)
    actx.lineWidth = 1;
    for (let r = CU_ROWS; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS - 1; c++) {
        const a = abl.atoms[r * GRID_COLS + c];
        const b = abl.atoms[r * GRID_COLS + c + 1];
        if (a.alive && b.alive) {
          const ax = L.latticeL + (c + 0.5) * L.cellW;
          const ay = L.latticeTop + (r + 0.5) * L.cellH;
          const heat = Math.max(a.temp, b.temp);
          actx.strokeStyle = heat > 0.35
            ? `rgba(251, 146, 60, ${0.22 + heat * 0.5})`
            : 'rgba(180, 145, 110, 0.22)';
          actx.beginPath();
          actx.moveTo(ax, ay);
          actx.lineTo(ax + L.cellW, ay);
          actx.stroke();
        }
      }
    }

    // Draw every individual atom / molecular node with live thermal vibration!
    const atomR = Math.min(L.cellW, L.cellH) * 0.34;
    for (const a of abl.atoms) {
      if (!a.alive) continue;
      const vibAmp = a.temp * 3.4;
      const vx = Math.sin(cav.time * 38 + a.phase) * vibAmp;
      const vy = Math.cos(cav.time * 41 + a.phase * 1.3) * vibAmp;
      const cx = L.latticeL + (a.c + 0.5) * L.cellW + vx;
      const cy = L.latticeTop + (a.r + 0.5) * L.cellH + vy;

      if (a.isCopper) {
        // Metallic copper -> glowing white-orange when thermally overheated!
        if (a.temp > 0.22) {
          const g = Math.round(135 + a.temp * 95);
          const bl = Math.round(80 - a.temp * 50);
          actx.fillStyle = `rgb(248, ${g}, ${Math.max(25, bl)})`;
        } else {
          actx.fillStyle = '#e08654';
        }
        actx.beginPath();
        actx.arc(cx, cy, atomR * (1 + a.melted * 0.35), 0, Math.PI * 2);
        actx.fill();
      } else {
        // FR-2 phenolic polymer node: warm amber-brown when cool -> glows orange when hot -> turns charcoal black when charred!
        if (a.charred > 0.25) {
          const shade = Math.round(52 * (1 - a.charred * 0.72));
          actx.fillStyle = `rgb(${shade + Math.round(a.temp * 140)}, ${shade + Math.round(a.temp * 40)}, ${shade})`;
        } else if (a.temp > 0.22) {
          actx.fillStyle = `rgb(${Math.round(130 + a.temp * 120)}, ${Math.round(92 + a.temp * 45)}, 55)`;
        } else {
          actx.fillStyle = '#7c5c3e';
        }
        actx.beginPath();
        actx.arc(cx, cy, atomR * 0.88, 0, Math.PI * 2);
        actx.fill();
      }
    }

    // Ejected particles: crisp upward purple vapor (Cold UV) vs messy heavy glowing molten droplets (Hot IR)
    for (const e of abl.ejected) {
      actx.fillStyle = e.cold
        ? `rgba(216, 180, 254, ${e.life * 0.85})`
        : `rgba(251, 146, 60, ${e.life * 0.95})`;
      actx.beginPath();
      actx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      actx.fill();
    }

    // Clean corner tags positioned in clear space (never clipped or buried in atoms!)
    actx.save();
    actx.font = '600 9.5px Inter, system-ui, sans-serif';
    drawSmallBadge(actx, L.latticeL + 78, L.latticeTop - 16, '35 µm Copper Foil (Cu)', '#fed7aa');
    drawSmallBadge(actx, L.latticeL + 132, cuBotY + 14, 'FR-2 Phenolic Paper (C-C / C-O bonds ~3.5 eV)', '#cbd5e1');
    drawSmallBadge(actx, L.latticeR - 108, L.latticeTop - 16,
      coldRatio > 0.65 ? '✓ Cold Vapor Plume · Minimal HAZ' : '⚠ Wide Heat Diffusion · Burrs & Char',
      coldRatio > 0.65 ? '#4ade80' : '#fb923c'
    );
    actx.restore();

    // Update Ablation HUD Readout & Dynamic Explanation
    const isCold = coldRatio > 0.65;
    ablationReadout.innerHTML = `
      <span class="pill-metric ${isCold ? 'uv' : 'hot'}">Wavelength: <strong>${Math.round(nm)} nm</strong></span>
      <span class="pill-metric ${isCold ? 'uv' : 'hot'}">Photon Energy: <strong>${eV.toFixed(2)} eV</strong> (Bond ~3.5 eV)</span>
      <span class="pill-metric ${isCold ? 'green' : 'danger'}">Cu Absorption: <strong>${absPct}%</strong> · <strong>${isCold ? 'COLD ABLATION' : 'HOT THERMAL'}</strong></span>
    `;

    if (isCold) {
      ablationHeading.textContent = `355 nm "Cold Ablation" — Direct Bond Breaking (${eV.toFixed(2)} eV Photons)`;
      ablationCaption.innerHTML = '<strong>Why it’s called "cold" (it isn’t freezing!):</strong> The vaporized plume is briefly hot, but each <strong>3.49 eV UV photon</strong> snaps atomic/chemical bonds directly and ejects copper cleanly in nanoseconds <em>before heat can diffuse sideways</em>. The surrounding PCB stays cool—leaving crisp copper walls, intact adhesive, and zero black conductive FR-2 char. <em>Drag the wavelength left toward 1064 nm to compare!</em>';
    } else if (coldRatio > 0.25) {
      ablationHeading.textContent = `${Math.round(nm)} nm Mixed Regime — Partial Heating (${eV.toFixed(2)} eV Photons)`;
      ablationCaption.innerHTML = 'At intermediate wavelengths (<strong>532 nm green / 450 nm blue</strong>), single photons carry less energy than FR-2 covalent bonds (~3.5 eV), so more laser energy converts into lattice vibration (heat), widening the Heat-Affected Zone (HAZ).';
    } else {
      ablationHeading.textContent = `${Math.round(nm)} nm "Hot" Thermal Processing — Melting & Charring (${eV.toFixed(2)} eV Photons)`;
      ablationCaption.innerHTML = '<strong>Thermal IR contrast:</strong> A <strong>1064 nm IR photon (1.16 eV)</strong> has only 1/3 the energy needed to break polymer bonds and reflects ~96% off copper. Energy dumps into atomic vibration—spreading a wide orange <strong>Heat-Affected Zone</strong> that melts messy copper burrs, lifts pad adhesive, and chars FR-2 into black conductive carbon! <em>Double-click lattice to refresh copper.</em>';
    }
  }

  // =========================================================================
  // 6. DIRECT MOUSE EXPLORATION (ZERO BUTTONS!)
  // =========================================================================
  function hitTestCavity(mx, my) {
    const L = getCavityLayout();
    const keys = ['pump', 'ndyvo4', 'qswitch', 'shg', 'thg', 'dichroic'];
    for (const k of keys) {
      const b = L[k];
      if (Math.abs(mx - b.x) <= b.w * 0.65 && Math.abs(my - L.midY) <= b.h * 0.72) {
        return k;
      }
    }
    return null;
  }

  function showTip(clientX, clientY, title, sub) {
    floatingTip.innerHTML = `${title}<span>${sub}</span>`;
    floatingTip.style.left = Math.min(window.innerWidth - 260, clientX + 12) + 'px';
    floatingTip.style.top = Math.max(24, clientY) + 'px';
    floatingTip.classList.add('visible');
  }
  function hideTip() {
    floatingTip.classList.remove('visible');
  }

  // Cavity pointer interactions
  cavityCanvas.addEventListener('pointerdown', (e) => {
    const r = cavityCanvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const hit = hitTestCavity(mx, my);
    if (hit === 'qswitch' || hit === 'thg') {
      cavityCanvas.setPointerCapture(e.pointerId);
      cav.dragTarget = hit;
      cav.lastY = my;
      hideTip();
    }
  });
  cavityCanvas.addEventListener('pointermove', (e) => {
    const r = cavityCanvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    if (cav.dragTarget === 'qswitch') {
      const dy = my - cav.lastY;
      cav.lastY = my;
      cav.qSwitchGain = Math.max(0.12, Math.min(1.0, cav.qSwitchGain - dy * 0.014));
      cavityCanvas.style.cursor = 'ns-resize';
      return;
    }
    if (cav.dragTarget === 'thg') {
      const dy = my - cav.lastY;
      cav.lastY = my;
      cav.thgDetuneDeg = Math.max(-12, Math.min(12, cav.thgDetuneDeg + dy * 0.16));
      cavityCanvas.style.cursor = 'ns-resize';
      return;
    }
    const hit = hitTestCavity(mx, my);
    cav.hoveredStage = hit;
    if (hit === 'qswitch') {
      cavityCanvas.style.cursor = 'ns-resize';
      showTip(e.clientX, e.clientY, 'Q-Switch Pulse Gate', 'Drag up/down (CW ↔ 15 ns)');
    } else if (hit === 'thg') {
      cavityCanvas.style.cursor = 'ns-resize';
      showTip(e.clientX, e.clientY, 'THG LBO Crystal', 'Drag to test phase matching');
    } else if (hit) {
      cavityCanvas.style.cursor = 'pointer';
      showTip(e.clientX, e.clientY, STAGE_DESCRIPTIONS[hit].title, 'Inspecting');
    } else {
      cavityCanvas.style.cursor = 'default';
      hideTip();
    }
  });
  cavityCanvas.addEventListener('pointerup', () => {
    cav.dragTarget = null;
  });
  cavityCanvas.addEventListener('pointerleave', () => {
    if (!cav.dragTarget) { cav.hoveredStage = null; hideTip(); }
  });
  cavityCanvas.addEventListener('dblclick', () => {
    cav.qSwitchGain = 1.0;
    cav.thgDetuneDeg = 0.0;
  });

  // Ablation canvas pointer interactions (drag spectrum OR drag beam across lattice!)
  ablationCanvas.addEventListener('pointerdown', (e) => {
    const r = ablationCanvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const L = getAblationLayout();
    ablationCanvas.setPointerCapture(e.pointerId);
    hideTip();
    if (my <= L.specY + 32) {
      abl.dragTarget = 'spectrum';
      abl.wavelengthNm = specXToNm(mx, L);
      // Refresh lattice cleanly when jumping between Hot IR and Cold UV so contrast is crisp!
      initLattice();
    } else {
      abl.dragTarget = 'beam';
      abl.autoSweep = false;
      abl.beamNormX = Math.max(0.08, Math.min(0.92, (mx - L.latticeL) / (L.latticeR - L.latticeL)));
    }
  });
  ablationCanvas.addEventListener('pointermove', (e) => {
    const r = ablationCanvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const L = getAblationLayout();
    if (abl.dragTarget === 'spectrum') {
      abl.wavelengthNm = specXToNm(mx, L);
      ablationCanvas.style.cursor = 'ew-resize';
      return;
    }
    if (abl.dragTarget === 'beam') {
      abl.beamNormX = Math.max(0.08, Math.min(0.92, (mx - L.latticeL) / (L.latticeR - L.latticeL)));
      ablationCanvas.style.cursor = 'ew-resize';
      return;
    }
    if (my <= L.specY + 32) {
      ablationCanvas.style.cursor = 'ew-resize';
      showTip(e.clientX, e.clientY, 'Wavelength Spectrum', 'Drag 1064 nm IR ↔ 355 nm UV');
    } else if (my >= L.latticeTop - 16) {
      ablationCanvas.style.cursor = 'ew-resize';
      showTip(e.clientX, e.clientY, 'Laser Beam & Atomic Lattice', 'Drag to aim · Double-click to reset');
    } else {
      ablationCanvas.style.cursor = 'default';
      hideTip();
    }
  });
  ablationCanvas.addEventListener('pointerup', () => {
    abl.dragTarget = null;
  });
  ablationCanvas.addEventListener('pointerleave', () => {
    if (!abl.dragTarget) hideTip();
  });
  ablationCanvas.addEventListener('dblclick', () => {
    initLattice();
    abl.autoSweep = true;
  });

  // =========================================================================
  // 7. MAIN ANIMATION LOOP
  // =========================================================================
  let lastTs = performance.now();
  function frame(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    drawCavity(dt);
    updateAblation(dt);
    drawAblation();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
