'use strict';

(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MAX_DOTS = 72;
  const CORE = { x: 500, y: 307, rx: 108, ry: 72 };

  const MODES = {
    subcritical: {
      badge: 'Subcritical · fading',
      rule: 'k_eff < 1',
      description: 'On average, losses to absorption and leakage exceed neutron production. A finite chain shrinks from generation to generation and eventually dies away.',
      caption: 'The neutron population fades as each generation leaves fewer neutrons to continue the chain.',
      interval: 1050,
      initialDots: 30,
      drift: 0.55,
      nextPopulation: (current) => Math.floor(current * 0.68),
    },
    critical: {
      badge: 'Critical · steady',
      rule: 'k_eff = 1',
      description: 'The full chain reaction, including delayed neutrons, is self-sustaining. On average, each generation replaces the last, so the neutron population stays about level.',
      caption: 'The chain is self-sustaining: the dot population stays about level from one generation to the next.',
      interval: 1050,
      initialDots: 30,
      drift: 0.72,
      nextPopulation: (current) => current,
    },
    'prompt-critical': {
      badge: 'Prompt critical · rapid rise',
      rule: 'Prompt neutrons alone sustain the chain',
      description: 'Prompt neutrons alone are sufficient to sustain the chain. This can produce a very rapid rise in neutron population and reactor power; the fast animation is only a visual metaphor.',
      caption: 'Prompt-neutron multiplication rises quickly and is capped on screen so the diagram remains readable.',
      interval: 430,
      initialDots: 30,
      drift: 1.5,
      nextPopulation: (current) => Math.min(MAX_DOTS, Math.ceil(current * 1.5)),
    },
  };

  const coreCard = document.getElementById('coreCard');
  const neutronsLayer = document.getElementById('neutronsLayer');
  const fissionFlashes = document.getElementById('fissionFlashes');
  const modeBadge = document.getElementById('modeBadge');
  const modeRule = document.getElementById('modeRule');
  const modeDescription = document.getElementById('modeDescription');
  const neutronCount = document.getElementById('neutronCount');
  const generationCount = document.getElementById('generationCount');
  const promptWarning = document.getElementById('promptWarning');
  const animationToggle = document.getElementById('animationToggle');
  const coreCaption = document.getElementById('coreCaption');
  const modeButtons = [...document.querySelectorAll('.mode-button')];

  const state = {
    mode: 'critical',
    particles: [],
    generation: 0,
    elapsed: 0,
    lastFrame: 0,
    paused: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  };

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function updateStats() {
    const atPromptCap = state.mode === 'prompt-critical' && state.particles.length >= MAX_DOTS;
    neutronCount.textContent = atPromptCap ? `${MAX_DOTS}+` : String(state.particles.length);
    generationCount.textContent = state.generation.toLocaleString();
  }

  function createParticle() {
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.classList.add('neutron-dot');
    circle.setAttribute('r', randomBetween(3.2, 4.6).toFixed(1));
    neutronsLayer.appendChild(circle);

    const particle = {
      node: circle,
      phase: randomBetween(0, Math.PI * 2),
      radiusX: randomBetween(18, CORE.rx),
      radiusY: randomBetween(14, CORE.ry),
      speed: randomBetween(0.72, 1.25),
    };
    state.particles.push(particle);
    return particle;
  }

  function setPopulation(target) {
    const boundedTarget = Math.max(0, Math.min(MAX_DOTS, target));
    while (state.particles.length > boundedTarget) {
      state.particles.pop().node.remove();
    }
    while (state.particles.length < boundedTarget) {
      createParticle();
    }
    updateStats();
  }

  function placeParticles(deltaSeconds = 0) {
    const mode = MODES[state.mode];
    for (const particle of state.particles) {
      if (deltaSeconds > 0) particle.phase += deltaSeconds * mode.drift * particle.speed;
      const x = CORE.x + Math.cos(particle.phase) * particle.radiusX;
      const y = CORE.y + Math.sin(particle.phase * 1.19) * particle.radiusY;
      particle.node.setAttribute('cx', x.toFixed(1));
      particle.node.setAttribute('cy', y.toFixed(1));
    }
  }

  function flashFission() {
    const flash = document.createElementNS(SVG_NS, 'circle');
    flash.classList.add('fission-flash');
    flash.setAttribute('cx', randomBetween(CORE.x - 78, CORE.x + 78).toFixed(1));
    flash.setAttribute('cy', randomBetween(CORE.y - 48, CORE.y + 48).toFixed(1));
    flash.setAttribute('r', '5');
    fissionFlashes.appendChild(flash);
    window.setTimeout(() => flash.remove(), 720);
  }

  function advanceGeneration() {
    const mode = MODES[state.mode];
    const current = state.particles.length;

    if (state.mode === 'subcritical' && current === 0) return;

    state.generation += 1;
    const next = mode.nextPopulation(current);
    setPopulation(next);
    flashFission();
    if (state.mode === 'prompt-critical' && next > current + 20) flashFission();

    if (state.mode === 'subcritical' && next === 0) {
      coreCaption.textContent = 'The finite seed chain has faded out in this illustration.';
    } else if (state.mode === 'prompt-critical' && next >= MAX_DOTS) {
      coreCaption.textContent = 'The illustrative population has reached its visual cap; real prompt-critical behavior is not represented by these counts or timings.';
    } else {
      coreCaption.textContent = mode.caption;
    }
    updateStats();
  }

  function setMode(modeName) {
    if (!MODES[modeName]) return;
    state.mode = modeName;
    state.generation = 0;
    state.elapsed = 0;

    coreCard.dataset.mode = modeName;
    modeBadge.className = `mode-badge ${modeName}`;
    modeBadge.textContent = MODES[modeName].badge;
    modeRule.textContent = MODES[modeName].rule;
    modeDescription.textContent = MODES[modeName].description;
    coreCaption.textContent = MODES[modeName].caption;
    promptWarning.hidden = modeName !== 'prompt-critical';

    for (const button of modeButtons) {
      const selected = button.dataset.mode === modeName;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }

    setPopulation(MODES[modeName].initialDots);
    placeParticles();
  }

  function setPaused(paused) {
    state.paused = paused;
    animationToggle.textContent = paused ? 'Resume animation' : 'Pause animation';
    animationToggle.setAttribute('aria-pressed', String(paused));
    coreCard.classList.toggle('animation-paused', paused);
  }

  function animationFrame(timestamp) {
    if (!state.lastFrame) state.lastFrame = timestamp;
    const deltaSeconds = Math.min((timestamp - state.lastFrame) / 1000, 0.06);
    state.lastFrame = timestamp;

    if (!state.paused) {
      state.elapsed += deltaSeconds * 1000;
      placeParticles(deltaSeconds);
      const interval = MODES[state.mode].interval;
      if (state.elapsed >= interval) {
        state.elapsed %= interval;
        advanceGeneration();
      }
    }

    window.requestAnimationFrame(animationFrame);
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }
  animationToggle.addEventListener('click', () => setPaused(!state.paused));

  setMode('critical');
  setPaused(state.paused);
  window.requestAnimationFrame(animationFrame);
})();
