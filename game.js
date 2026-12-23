(function () {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const DEBOUNCE_MS = 100;

  const KEY_TO_SWITCH = {
    '1': 0,
    '2': 1,
    '3': 2,
    '4': 3,
    ArrowUp: 0,
    w: 0,
    W: 0,
    ArrowRight: 1,
    d: 1,
    D: 1,
    ArrowDown: 2,
    s: 2,
    S: 2,
    ArrowLeft: 3,
    a: 3,
    A: 3
  };

  let lastInputTime = -Infinity;
  let pulseCallback = null;

  function getSwitchPositions() {
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const offset = Math.min(canvas.width, canvas.height) * 0.25;

    return [
      { id: 0, x: cx, y: cy - offset },
      { id: 1, x: cx + offset, y: cy },
      { id: 2, x: cx, y: cy + offset },
      { id: 3, x: cx - offset, y: cy }
    ];
  }

  function emitPulse(switchId) {
    const now = performance.now();
    if (now - lastInputTime < DEBOUNCE_MS) {
      return;
    }
    lastInputTime = now;

    if (typeof pulseCallback === 'function') {
      pulseCallback({ switchId: switchId, time: now });
    }
  }

  function handleKeyDown(e) {
    if (e.repeat) {
      return;
    }
    const switchId = KEY_TO_SWITCH[e.key];
    if (switchId !== undefined) {
      emitPulse(switchId);
    }
  }

  function handleMouseDown(e) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const switches = getSwitchPositions();
    let nearestId = switches[0].id;
    let minDistSq = Infinity;

    for (let i = 0; i < switches.length; i++) {
      const dx = x - switches[i].x;
      const dy = y - switches[i].y;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDistSq) {
        minDistSq = distSq;
        nearestId = switches[i].id;
      }
    }

    emitPulse(nearestId);
  }

  function setPulseCallback(cb) {
    pulseCallback = cb;
  }

  // Game loop registration
  setPulseCallback(function (event) {
    console.log('Pulse:', event);
  });

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  window.addEventListener('resize', resize);
  window.addEventListener('keydown', handleKeyDown);
  canvas.addEventListener('mousedown', handleMouseDown);
  resize();
})();
