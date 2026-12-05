'use strict';

(() => {
  const moderationRange = document.getElementById('moderationRange');
  const boronRange = document.getElementById('boronRange');
  const moderationValue = document.getElementById('moderationValue');
  const boronValue = document.getElementById('boronValue');
  const fastPreset = document.getElementById('fastPreset');
  const thermalPreset = document.getElementById('thermalPreset');
  const statePill = document.getElementById('statePill');
  const stateLabel = document.getElementById('stateLabel');
  const kValue = document.getElementById('kValue');
  const kCaption = document.getElementById('kCaption');
  const meterMarker = document.getElementById('meterMarker');
  const sliderExplainer = document.getElementById('sliderExplainer');
  const chartFootnote = document.getElementById('chartFootnote');
  const energyFill = document.getElementById('energyFill');
  const energyMarker = document.getElementById('energyMarker');
  const neutronDot = document.getElementById('neutronDot');
  const energyCaption = document.getElementById('energyCaption');
  const coldStartButton = document.getElementById('coldStartButton');
  const warmStartButton = document.getElementById('warmStartButton');
  const startupIcon = document.getElementById('startupIcon');
  const startupStateTitle = document.getElementById('startupStateTitle');
  const startupStateText = document.getElementById('startupStateText');
  const warmNote = document.getElementById('warmNote');

  function setPreset(mode) {
    const isFast = mode === 'fast';
    moderationRange.value = isFast ? '0' : '76';
    boronRange.value = '0';
    fastPreset.classList.toggle('selected', isFast);
    thermalPreset.classList.toggle('selected', !isFast);
    fastPreset.setAttribute('aria-pressed', String(isFast));
    thermalPreset.setAttribute('aria-pressed', String(!isFast));
    updateModel();
  }

  function clearPresetSelection() {
    fastPreset.classList.remove('selected');
    thermalPreset.classList.remove('selected');
    fastPreset.setAttribute('aria-pressed', 'false');
    thermalPreset.setAttribute('aria-pressed', 'false');
  }

  function classify(k) {
    if (k < 0.99) return 'subcritical';
    if (k > 1.01) return 'growing';
    return 'critical';
  }

  function updateGenerations(k, status) {
    const start = 100;
    const chartMax = 250;
    for (let generation = 0; generation <= 5; generation += 1) {
      const count = start * (k ** generation);
      const bar = document.getElementById(`bar${generation}`);
      const value = document.getElementById(`count${generation}`);
      bar.style.width = `${Math.max(0.6, Math.min(100, (count / chartMax) * 100))}%`;
      bar.style.background = status === 'subcritical'
        ? 'linear-gradient(90deg, #3989a6, #65b5c8)'
        : status === 'growing'
          ? 'linear-gradient(90deg, #d2934e, #e36e76)'
          : 'linear-gradient(90deg, #3c9fb3, #74d9bd)';
      value.textContent = count >= 10 ? Math.round(count).toLocaleString() : count.toFixed(1);
    }
  }

  function updateModel() {
    const moderation = Number(moderationRange.value);
    const boron = Number(boronRange.value);

    // Deliberately invented coefficients: this maps the controls to an intuitive
    // subcritical/critical/growing trend, not to a real reactor or fuel design.
    const k = 0.58 + (0.5526315789473684 * moderation / 100) - (0.40 * boron / 100);
    const status = classify(k);

    moderationValue.value = `${moderation}%`;
    moderationValue.textContent = `${moderation}%`;
    boronValue.value = `${boron}%`;
    boronValue.textContent = `${boron}%`;
    kValue.textContent = k.toFixed(2);
    statePill.classList.remove('subcritical', 'growing');

    if (status === 'subcritical') {
      statePill.classList.add('subcritical');
      stateLabel.textContent = 'Subcritical · fades';
      kCaption.textContent = 'Fewer neutrons continue to the next generation';
      chartFootnote.textContent = 'Below k = 1, the illustrative neutron population shrinks from one generation to the next.';
    } else if (status === 'growing') {
      statePill.classList.add('growing');
      stateLabel.textContent = 'Above critical · grows';
      kCaption.textContent = 'More neutrons continue to the next generation';
      chartFootnote.textContent = 'Above k = 1, the toy model population grows. This is a teaching illustration, not a safe operating target.';
    } else {
      stateLabel.textContent = 'Critical · steady';
      kCaption.textContent = 'About one next-generation neutron per neutron now';
      chartFootnote.textContent = 'At k ≈ 1, each generation sustains about the same neutron population. This does not tell you the reactor\'s actual power.';
    }

    // Center the conceptual marker at k = 1; the meter is not a calibrated scale.
    const meterPosition = Math.max(3, Math.min(97, 50 + ((k - 1) * 70)));
    meterMarker.style.left = `${meterPosition}%`;
    updateGenerations(k, status);

    energyFill.style.width = `${moderation}%`;
    energyMarker.style.left = `${moderation}%`;
    const neutronX = 202 + (moderation / 100) * 365;
    neutronDot.setAttribute('cx', neutronX.toFixed(1));
    neutronDot.setAttribute('fill', moderation < 50 ? '#f6ad55' : '#63d2e7');
    energyMarker.style.background = moderation < 50 ? 'var(--orange)' : 'var(--cyan)';

    if (moderation < 20) {
      energyCaption.textContent = 'With little moderation, many neutrons remain fast; this thermal-reactor example is subcritical in the fast-only case.';
    } else if (moderation < 65) {
      energyCaption.textContent = 'More moderator collisions lower neutron energy. The effect on a real core depends on its complete design.';
    } else {
      energyCaption.textContent = 'Moderator collisions slow the neutron; they do not slow the U-235 nucleus.';
    }

    if (boron > 0) {
      sliderExplainer.textContent = `Boron-10 captures some neutrons before they can cause another fission. At this conceptual setting, k_eff is ${k.toFixed(2)}; the chain trends ${status === 'subcritical' ? 'downward' : status === 'growing' ? 'upward' : 'roughly steady'}.`;
    } else if (moderation < 20) {
      sliderExplainer.textContent = 'In this thermal-reactor example, the fast-only neutron balance is below one: too few neutrons cause a next-generation fission, so the chain fades.';
    } else {
      sliderExplainer.textContent = 'In this simplified example, moderation improves the chance that a neutron will cause another U-235 fission. Boron captures some neutrons, pushing the chain toward subcritical.';
    }
  }

  function setStartupMode(mode) {
    const isWarm = mode === 'warm';
    coldStartButton.classList.toggle('active', !isWarm);
    warmStartButton.classList.toggle('active', isWarm);
    coldStartButton.setAttribute('aria-pressed', String(!isWarm));
    warmStartButton.setAttribute('aria-pressed', String(isWarm));

    if (isWarm) {
      startupIcon.textContent = '◌';
      startupStateTitle.textContent = 'Some systems may already be warm';
      startupStateText.textContent = 'After a recent shutdown, a reactor can be subcritical while its primary coolant is still hot. The turbine/steam side may also retain warmth, depending on the plant and shutdown condition. Criticality still does not mean the generator is producing power.';
      warmNote.textContent = '“Warm” and “hot” describe plant conditions, not whether the reactor is critical. Actual startup sequences are plant-specific.';
    } else {
      startupIcon.textContent = '❄';
      startupStateTitle.textContent = 'Starting from a cooler plant';
      startupStateText.textContent = 'At first criticality, the chain reaction may be self-sustaining at very low power. The primary system and turbine are not necessarily at operating temperature. Heat-up and turbine warm-up happen as startup proceeds, following plant-specific limits.';
      warmNote.textContent = 'A cold start begins from a cooler condition, but the exact heat-up path varies by plant.';
    }
  }

  moderationRange.addEventListener('input', () => {
    clearPresetSelection();
    updateModel();
  });
  boronRange.addEventListener('input', () => {
    clearPresetSelection();
    updateModel();
  });
  fastPreset.addEventListener('click', () => setPreset('fast'));
  thermalPreset.addEventListener('click', () => setPreset('thermal'));
  coldStartButton.addEventListener('click', () => setStartupMode('cold'));
  warmStartButton.addEventListener('click', () => setStartupMode('warm'));

  updateModel();
})();
