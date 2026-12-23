(function () {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const STATES = {
    BOOT: 'boot',
    PLAY: 'play',
    WIN: 'win',
    LOSE: 'lose'
  };

  const DEBOUNCE_MS = 100;
  const FIXED_DT = 1 / 60;
  const MAX_FRAME_DT = 0.1;

  let state = STATES.BOOT;
  let currentLevel = 1;
  let levelData = null;
  let lastFrameTime = performance.now();
  let accumulator = 0;

  function drawBackground() {
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function drawSwitches() {
    const switches = getSwitchPositions();
    for (let i = 0; i < switches.length; i++) {
      const s = switches[i];
      ctx.beginPath();
      ctx.arc(s.x, s.y, 28, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#38bdf8';
      ctx.stroke();

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(s.id + 1), s.x, s.y);
    }
  }

  function drawEffects() {
    // Placeholder for pulse/effect rendering
  }

  function drawHud() {
    if (!levelData) {
      return;
    }
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Level ' + levelData.level, 16, 16);
  }

  const STATE_HANDLERS = {
    boot: {
      enter: function () {
        levelData = null;
      },
      update: function () {},
      draw: function () {
        drawBackground();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Press SPACE to Start', canvas.width / 2, canvas.height / 2);
      }
    },
    play: {
      enter: function () {
        levelData = {
          level: currentLevel,
          elapsed: 0,
          pulses: []
        };
      },
      update: function (dt) {
        levelData.elapsed += dt;
      },
      draw: function () {
        drawBackground();
        drawSwitches();
        drawEffects();
        drawHud();
      }
    },
    win: {
      enter: function () {},
      update: function () {},
      draw: function () {
        drawBackground();

        ctx.fillStyle = '#4ade80';
        ctx.font = '24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('You Win! Press R to Restart', canvas.width / 2, canvas.height / 2);
      }
    },
    lose: {
      enter: function () {},
      update: function () {},
      draw: function () {
        drawBackground();

        ctx.fillStyle = '#f87171';
        ctx.font = '24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Game Over! Press R to Restart', canvas.width / 2, canvas.height / 2);
      }
    }
  };

  function setState(nextState) {
    if (!STATE_HANDLERS[nextState]) {
      return;
    }
    state = nextState;
    STATE_HANDLERS[state].enter();
  }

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

    if (state === STATES.BOOT && (e.code === 'Space' || e.key === ' ')) {
      e.preventDefault();
      setState(STATES.PLAY);
      return;
    }

    if ((state === STATES.WIN || state === STATES.LOSE) && (e.key === 'r' || e.key === 'R')) {
      setState(STATES.PLAY);
      return;
    }

    if (state !== STATES.PLAY) {
      return;
    }

    const switchId = KEY_TO_SWITCH[e.key];
    if (switchId !== undefined) {
      emitPulse(switchId);
    }
  }

  function handleMouseDown(e) {
    if (state !== STATES.PLAY) {
      return;
    }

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
    if (levelData) {
      levelData.pulses.push(event);
    }
    console.log('Pulse:', event);
  });

  function gameLoop(now) {
    const rawDt = (now - lastFrameTime) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DT);
    lastFrameTime = now;

    accumulator += dt;
    while (accumulator >= FIXED_DT) {
      STATE_HANDLERS[state].update(FIXED_DT);
      accumulator -= FIXED_DT;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    STATE_HANDLERS[state].draw();

    requestAnimationFrame(gameLoop);
  }

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  window.addEventListener('resize', resize);
  window.addEventListener('keydown', handleKeyDown);
  canvas.addEventListener('mousedown', handleMouseDown);
  resize();
  setState(STATES.BOOT);
  requestAnimationFrame(gameLoop);
})();
