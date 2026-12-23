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
  const SWITCH_RADIUS = 24;
  const ACTIVE_DURATION_MS = 300;
  const DEFAULT_SWITCH_COUNT = 6;
  const APPROACH_DURATION_MS = 400;
  const BASE_WINDOW_MS = 500;
  const WINDOW_SHRINK_PER_LEVEL_MS = 60;
  const MIN_WINDOW_MS = 120;
  const EMP_MIN_INTERVAL_MS = 18000;
  const EMP_MAX_INTERVAL_MS = 26000;
  const EMP_FLASH_MS = 200;
  const EMP_LOCK_MS = 6000;
  const TIDE_INTERVAL_MS = 12000;
  const TIDE_WARNING_MS = 1000;
  const TIDE_DURATION_MS = 5000;
  const POLARITY_FLIP_PULSES = 8;
  const JAM_DURATION_MS = 4000;
  const CASCADE_DELAY_MS = 400;
  const MAX_LEVEL = 5;
  const PARTICLE_COUNT = 5;
  const PARTICLE_LIFETIME_S = 0.6;

  const SWITCH_COLORS = {
    idle: '#1e293b',
    active: '#38bdf8',
    locked: '#475569',
    jammed: '#ef4444'
  };

  let state = STATES.BOOT;
  let currentLevel = 1;
  let levelData = null;
  let lastFrameTime = performance.now();
  let accumulator = 0;
  let audioCtx = null;
  let isMuted = false;
  let shakeRemaining = 0;

  function drawBackground() {
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#0b1220');
    grad.addColorStop(0.55, '#09192b');
    grad.addColorStop(1, '#062033');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function getGridDims(count) {
    const cols = Math.min(count, Math.ceil(Math.sqrt(count)));
    const rows = Math.ceil(count / cols);
    return { cols: cols, rows: rows };
  }

  function getSiltCount(level, switchCount) {
    return Math.min(Math.max(0, switchCount - 1), level);
  }

  function applySilt(switches, count, excludeId) {
    const candidates = [];
    for (let i = 0; i < switches.length; i++) {
      if (switches[i].id !== excludeId) {
        candidates.push(switches[i]);
      }
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = tmp;
    }
    const toSilt = Math.min(count, candidates.length);
    for (let i = 0; i < toSilt; i++) {
      candidates[i].silted = true;
    }
  }

  function clearAdjacentSilt(switches, switchId) {
    const count = switches.length;
    if (count === 0) {
      return;
    }
    const cols = getGridDims(count).cols;
    const colA = switchId % cols;
    const rowA = Math.floor(switchId / cols);

    for (let i = 0; i < count; i++) {
      if (!switches[i].silted) {
        continue;
      }
      const colB = i % cols;
      const rowB = Math.floor(i / cols);
      if (Math.abs(colA - colB) + Math.abs(rowA - rowB) === 1) {
        switches[i].silted = false;
      }
    }
  }

  function createSwitches(count) {
    const switches = [];
    for (let i = 0; i < count; i++) {
      switches.push({
        id: i,
        x: 0,
        y: 0,
        radius: SWITCH_RADIUS,
        state: 'idle',
        color: SWITCH_COLORS.idle,
        lastPulse: 0,
        lockUntil: 0,
        jamUntil: 0,
        polarity: i % 2 === 0 ? 1 : -1,
        silted: false,
        submerged: false
      });
    }
    layoutSwitches(switches);
    return switches;
  }

  function layoutSwitches(switches) {
    const count = switches.length;
    if (count === 0) {
      return;
    }
    const cols = Math.min(count, Math.ceil(Math.sqrt(count)));
    const rows = Math.ceil(count / cols);
    const spacing = SWITCH_RADIUS * 4;
    const totalWidth = (cols - 1) * spacing;
    const totalHeight = (rows - 1) * spacing;
    const startX = canvas.width / 2 - totalWidth / 2;
    const startY = canvas.height / 2 - totalHeight / 2;

    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      switches[i].x = startX + col * spacing;
      switches[i].y = startY + row * spacing;
    }
  }

  function drawSwitches() {
    if (!levelData || !levelData.switches) {
      return;
    }
    const switches = levelData.switches;
    for (let i = 0; i < switches.length; i++) {
      const s = switches[i];
      const fillColor = SWITCH_COLORS[s.state] || SWITCH_COLORS.idle;

      // Ring glow when active (scales with active timer)
      if (s.state === 'active') {
        const glowFactor = Math.max(
          0,
          1 - (performance.now() - s.lastPulse) / ACTIVE_DURATION_MS
        );
        if (glowFactor > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.radius + 6, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(56, 189, 248, ' + (0.8 * glowFactor).toFixed(3) + ')';
          ctx.lineWidth = 1 + 4 * glowFactor;
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 18 * glowFactor;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Filled circle
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = s.state === 'locked' ? '#64748b' : '#94a3b8';
      ctx.stroke();

      // Crosshatch when jammed
      if (s.state === 'jammed') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx.clip();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
        ctx.lineWidth = 2;
        const step = 8;
        for (let offset = -s.radius * 2; offset <= s.radius * 2; offset += step) {
          ctx.beginPath();
          ctx.moveTo(s.x + offset - s.radius, s.y - s.radius);
          ctx.lineTo(s.x + offset + s.radius, s.y + s.radius);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(s.x + offset + s.radius, s.y - s.radius);
          ctx.lineTo(s.x + offset - s.radius, s.y + s.radius);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Semi-transparent brown stipple overlay when silted
      if (s.silted) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = 'rgba(120, 53, 15, 0.55)';
        ctx.fillRect(s.x - s.radius, s.y - s.radius, s.radius * 2, s.radius * 2);
        ctx.fillStyle = 'rgba(146, 64, 14, 0.85)';
        for (let angle = 0; angle < Math.PI * 2; angle += 0.65) {
          for (let r = 4; r < s.radius - 2; r += 7) {
            const dx = Math.cos(angle + r * 0.2) * r;
            const dy = Math.sin(angle + r * 0.2) * r;
            ctx.fillRect(s.x + dx - 1, s.y + dy - 1, 2, 2);
          }
        }
        ctx.restore();
      }

      // Switch label
      ctx.fillStyle = s.state === 'active' ? '#0b1220' : '#e2e8f0';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = levelData.polarityEnabled
        ? String(s.id + 1) + (s.polarity > 0 ? '+' : '-')
        : String(s.id + 1);
      ctx.fillText(label, s.x, s.y);
    }
  }

  function randomEmpInterval(range) {
    const min = range ? range[0] : EMP_MIN_INTERVAL_MS;
    const max = range ? range[1] : EMP_MAX_INTERVAL_MS;
    return min + Math.random() * (max - min);
  }

  function getAudioContext() {
    if (isMuted) {
      return null;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        return null;
      }
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function playPulseBeep() {
    try {
      const ctxAudio = getAudioContext();
      if (!ctxAudio) {
        return;
      }
      const now = ctxAudio.currentTime;
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.08);
    } catch (e) {
      // Ignore audio errors
    }
  }

  function playEmpTone() {
    try {
      const ctxAudio = getAudioContext();
      if (!ctxAudio) {
        return;
      }
      const now = ctxAudio.currentTime;
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, now);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(now);
      osc.stop(now + 0.4);
    } catch (e) {
      // Ignore audio errors
    }
  }

  function playWinArpeggio() {
    try {
      const ctxAudio = getAudioContext();
      if (!ctxAudio) {
        return;
      }
      const notes = [523.25, 659.25, 783.99, 1046.5];
      const baseTime = ctxAudio.currentTime;
      for (let i = 0; i < notes.length; i++) {
        const start = baseTime + i * 0.09;
        const osc = ctxAudio.createOscillator();
        const gain = ctxAudio.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(notes[i], start);
        gain.gain.setValueAtTime(0.12, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
        osc.connect(gain);
        gain.connect(ctxAudio.destination);
        osc.start(start);
        osc.stop(start + 0.18);
      }
    } catch (e) {
      // Ignore audio errors
    }
  }

  function playLoseNoise() {
    try {
      const ctxAudio = getAudioContext();
      if (!ctxAudio) {
        return;
      }
      const duration = 0.35;
      const bufferSize = Math.floor(ctxAudio.sampleRate * duration);
      const buffer = ctxAudio.createBuffer(1, bufferSize, ctxAudio.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const source = ctxAudio.createBufferSource();
      source.buffer = buffer;
      const gain = ctxAudio.createGain();
      const now = ctxAudio.currentTime;
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      source.connect(gain);
      gain.connect(ctxAudio.destination);
      source.start(now);
    } catch (e) {
      // Ignore audio errors
    }
  }

  function getWindowDurationMs(level) {
    return Math.max(MIN_WINDOW_MS, BASE_WINDOW_MS - (level - 1) * WINDOW_SHRINK_PER_LEVEL_MS);
  }

  function drawEffects() {
    if (!levelData) {
      return;
    }
    const now = performance.now();
    if (levelData.tideEnabled && (levelData.tideState === 'warning' || levelData.tideState === 'high')) {
      const dims = getGridDims(levelData.switches.length);
      const spacing = SWITCH_RADIUS * 4;
      const totalHeight = (dims.rows - 1) * spacing;
      const bottomRowY = canvas.height / 2 + totalHeight / 2;
      const waterTop = bottomRowY - SWITCH_RADIUS * 1.5;

      ctx.save();
      if (levelData.tideState === 'warning') {
        ctx.fillStyle = 'rgba(14, 165, 233, 0.16)';
        ctx.fillRect(0, waterTop, canvas.width, canvas.height - waterTop);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, waterTop);
        ctx.lineTo(canvas.width, waterTop);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(14, 165, 233, 0.35)';
        ctx.fillRect(0, waterTop, canvas.width, canvas.height - waterTop);
      }
      ctx.restore();
    }

    if (now < levelData.empFlashUntil) {
      ctx.save();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }

    if (levelData.particles && levelData.particles.length > 0) {
      for (let i = 0; i < levelData.particles.length; i++) {
        const p = levelData.particles[i];
        const alpha = Math.max(0, 1 - p.life / p.maxLife);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#0f0';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    if (!levelData.targetSequence || levelData.sequenceIndex >= levelData.targetSequence.length) {
      return;
    }

    const targetId = levelData.targetSequence[levelData.sequenceIndex];
    const targetSwitch = levelData.switches[targetId];
    if (!targetSwitch) {
      return;
    }

    const stepElapsed = performance.now() - levelData.stepStartTime;
    const ringRadius = targetSwitch.radius + 10;

    if (stepElapsed < APPROACH_DURATION_MS) {
      const progress = Math.max(0, Math.min(1, stepElapsed / APPROACH_DURATION_MS));
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        targetSwitch.x,
        targetSwitch.y,
        ringRadius,
        -Math.PI / 2,
        -Math.PI / 2 + progress * Math.PI * 2
      );
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    } else if (stepElapsed <= APPROACH_DURATION_MS + levelData.windowDurationMs) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(targetSwitch.x, targetSwitch.y, ringRadius, 0, Math.PI * 2);
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 4;
      ctx.shadowColor = '#4ade80';
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.restore();
    }
  }

  const LEVEL_TUNING = {
    1: {
      name: 'Calm delta',
      switchCount: 4,
      sequenceLength: 6,
      sequence: [0, 1, 2, 3, 1, 0],
      windowMs: 500,
      empIntervalMs: null,
      siltCount: 0,
      tidePeriodMs: null,
      polarityPeriod: null,
      cascadeEnabled: false,
      guidedHints: true,
      targetSequencesToWin: 3,
      maxMisses: 5
    },
    2: {
      name: 'Sector 2',
      switchCount: 6,
      sequenceLength: 5,
      windowMs: 440,
      empIntervalMs: [18000, 26000],
      siltCount: 2,
      tidePeriodMs: null,
      polarityPeriod: null,
      cascadeEnabled: false,
      guidedHints: false,
      targetSequencesToWin: 5,
      maxMisses: 5
    },
    3: {
      name: 'Sector 3',
      switchCount: 7,
      sequenceLength: 6,
      windowMs: 380,
      empIntervalMs: [16000, 23000],
      siltCount: 2,
      tidePeriodMs: 12000,
      polarityPeriod: null,
      cascadeEnabled: false,
      guidedHints: false,
      targetSequencesToWin: 5,
      maxMisses: 5
    },
    4: {
      name: 'Sector 4',
      switchCount: 6,
      sequenceLength: 7,
      windowMs: 320,
      empIntervalMs: [14000, 20000],
      siltCount: 2,
      tidePeriodMs: 11000,
      polarityPeriod: 8,
      cascadeEnabled: false,
      guidedHints: false,
      targetSequencesToWin: 6,
      maxMisses: 5
    },
    5: {
      name: 'Sector 5',
      switchCount: 8,
      sequenceLength: 8,
      windowMs: 260,
      empIntervalMs: [12000, 18000],
      siltCount: 2,
      tidePeriodMs: 10000,
      polarityPeriod: 6,
      cascadeEnabled: true,
      guidedHints: false,
      targetSequencesToWin: 8,
      maxMisses: 5
    }
  };

  function getLevelConfig(level) {
    const tuning = LEVEL_TUNING[level] || LEVEL_TUNING[MAX_LEVEL];
    return {
      name: tuning.name,
      switchCount: tuning.switchCount,
      sequence: tuning.sequence
        ? tuning.sequence.slice()
        : createTargetSequence(tuning.sequenceLength, tuning.switchCount),
      windowMs: tuning.windowMs,
      guidedHints: tuning.guidedHints,
      empEnabled: tuning.empIntervalMs !== null,
      empIntervalMs: tuning.empIntervalMs,
      siltCount: tuning.siltCount,
      tideEnabled: tuning.tidePeriodMs !== null,
      tidePeriodMs: tuning.tidePeriodMs || TIDE_INTERVAL_MS,
      polarityEnabled: tuning.polarityPeriod !== null,
      polarityPeriod: tuning.polarityPeriod || POLARITY_FLIP_PULSES,
      cascadeEnabled: tuning.cascadeEnabled,
      targetSequencesToWin: tuning.targetSequencesToWin,
      maxMisses: tuning.maxMisses
    };
  }

  function createTargetSequence(length, switchCount) {
    const sequence = [];
    for (let i = 0; i < length; i++) {
      sequence.push(i % switchCount);
    }
    return sequence;
  }

  function drawHud() {
    if (!levelData) {
      return;
    }
    const now = performance.now();
    const empText = levelData.empEnabled
      ? Math.max(0, (levelData.nextEmpTime - now) / 1000).toFixed(1) + 's'
      : 'OFF';

    const effects = [];
    if (levelData.tideEnabled) {
      effects.push('TIDE');
    }
    if (levelData.polarityEnabled) {
      effects.push('POLARITY');
    }
    if (levelData.siltCount > 0) {
      effects.push('SILT');
    }
    const effectsText = effects.length > 0 ? effects.join(' ') : 'NONE';

    ctx.fillStyle = '#0f0';
    ctx.font = '15px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      levelData.levelName +
      '  |  Sequence ' + levelData.completedSequences + '/' + levelData.targetSequencesToWin +
      '  |  Score: ' + levelData.score +
      '  |  EMP: ' + empText,
      16,
      16
    );

    let line2 = 'Effects: ' + effectsText;
    if (levelData.polarityEnabled) {
      line2 += '  |  Polarity: ' + (levelData.currentPolarity > 0 ? '+' : '-');
    } else if (levelData.guidedHints && levelData.sequenceIndex < levelData.targetSequence.length) {
      const nextId = levelData.targetSequence[levelData.sequenceIndex];
      line2 += '  |  Hint: Pulse switch ' + (nextId + 1);
    }
    ctx.fillText(line2, 16, 38);
  }

  function drawOverlay(title, titleColor, message, hints) {
    drawBackground();
    drawSwitches();
    drawEffects();
    drawHud();

    ctx.save();
    ctx.fillStyle = 'rgba(11, 18, 32, 0.82)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const finalScore = levelData ? levelData.score : 0;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = titleColor;
    ctx.font = 'bold 32px monospace';
    ctx.fillText(title, cx, cy - 48);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '18px monospace';
    ctx.fillText(message, cx, cy - 8);

    ctx.fillStyle = '#0f0';
    ctx.font = '18px monospace';
    ctx.fillText('Final Score: ' + finalScore, cx, cy + 28);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '15px monospace';
    ctx.fillText(hints, cx, cy + 68);
    ctx.restore();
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
        const now = performance.now();
        shakeRemaining = 0;
        const config = getLevelConfig(currentLevel);
        const switches = createSwitches(config.switchCount);
        if (config.siltCount > 0) {
          applySilt(switches, config.siltCount, config.sequence[0]);
        }

        levelData = {
          level: currentLevel,
          levelName: config.name,
          guidedHints: config.guidedHints,
          empEnabled: config.empEnabled,
          empIntervalMs: config.empIntervalMs,
          siltCount: config.siltCount,
          tideEnabled: config.tideEnabled,
          tidePeriodMs: config.tidePeriodMs,
          polarityEnabled: Boolean(config.polarityEnabled),
          polarityPeriod: config.polarityPeriod,
          cascadeEnabled: Boolean(config.cascadeEnabled),
          cascadeUntil: 0,
          cascadeSourceId: null,
          currentPolarity: 1,
          polarityPulseCount: 0,
          tideState: 'low',
          nextTideTime: now + config.tidePeriodMs,
          tidePhaseEnd: 0,
          elapsed: 0,
          score: 0,
          misses: 0,
          maxMisses: config.maxMisses,
          completedSequences: 0,
          targetSequencesToWin: config.targetSequencesToWin,
          sequenceIndex: 0,
          targetSequence: config.sequence,
          windowDurationMs: config.windowMs,
          stepStartTime: now,
          nextEmpTime: now + randomEmpInterval(config.empIntervalMs),
          empFlashUntil: 0,
          lastUsedSwitchId: null,
          particles: [],
          pulses: [],
          switches: switches
        };
      },
      update: function (dt) {
        levelData.elapsed += dt;
        const now = performance.now();
        for (let i = levelData.particles.length - 1; i >= 0; i--) {
          const p = levelData.particles[i];
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life += dt;
          if (p.life >= p.maxLife) {
            levelData.particles.splice(i, 1);
          }
        }
        const switches = levelData.switches;
        for (let i = 0; i < switches.length; i++) {
          const s = switches[i];
          if (s.state === 'active' && now - s.lastPulse >= ACTIVE_DURATION_MS) {
            s.state = 'idle';
            s.color = SWITCH_COLORS.idle;
          } else if (s.state === 'locked' && now >= s.lockUntil) {
            s.state = 'idle';
            s.color = SWITCH_COLORS.idle;
          } else if (s.state === 'jammed' && now >= s.jamUntil) {
            s.state = 'idle';
            s.color = SWITCH_COLORS.idle;
          }
        }

        if (levelData.empEnabled && now >= levelData.nextEmpTime) {
          levelData.empFlashUntil = now + EMP_FLASH_MS;
          shakeRemaining = 0.2;
          playEmpTone();

          let target =
            levelData.lastUsedSwitchId !== null
              ? switches[levelData.lastUsedSwitchId]
              : null;

          if (!target || target.state !== 'idle') {
            target = null;
            for (let i = 0; i < switches.length; i++) {
              if (switches[i].state === 'idle') {
                target = switches[i];
                break;
              }
            }
          }

          if (target) {
            target.state = 'locked';
            target.color = SWITCH_COLORS.locked;
            target.lockUntil = now + EMP_LOCK_MS;
          }

          levelData.nextEmpTime = now + randomEmpInterval(levelData.empIntervalMs);
        }

        if (levelData.tideEnabled) {
          if (levelData.tideState === 'low' && now >= levelData.nextTideTime) {
            levelData.tideState = 'warning';
            levelData.tidePhaseEnd = now + TIDE_WARNING_MS;
          } else if (levelData.tideState === 'warning' && now >= levelData.tidePhaseEnd) {
            levelData.tideState = 'high';
            levelData.tidePhaseEnd = now + TIDE_DURATION_MS;
            const dims = getGridDims(switches.length);
            for (let i = 0; i < switches.length; i++) {
              if (Math.floor(i / dims.cols) === dims.rows - 1) {
                switches[i].submerged = true;
              }
            }
          } else if (levelData.tideState === 'high' && now >= levelData.tidePhaseEnd) {
            levelData.tideState = 'low';
            levelData.nextTideTime = now + levelData.tidePeriodMs;
            for (let i = 0; i < switches.length; i++) {
              switches[i].submerged = false;
            }
          }
        }

        if (levelData.cascadeEnabled && levelData.cascadeSourceId !== null && now >= levelData.cascadeUntil) {
          const cols = getGridDims(switches.length).cols;
          const srcId = levelData.cascadeSourceId;
          const colA = srcId % cols;
          const rowA = Math.floor(srcId / cols);
          for (let i = 0; i < switches.length; i++) {
            const colB = i % cols;
            const rowB = Math.floor(i / cols);
            if (Math.abs(colA - colB) + Math.abs(rowA - rowB) === 1 && switches[i].state === 'idle') {
              switches[i].state = 'active';
              switches[i].color = SWITCH_COLORS.active;
              switches[i].lastPulse = now;
            }
          }
          levelData.cascadeSourceId = null;
        }

        if (now - levelData.stepStartTime > APPROACH_DURATION_MS + levelData.windowDurationMs) {
          levelData.sequenceIndex = 0;
          levelData.misses += 1;
          levelData.score = Math.max(0, levelData.score - 50);
          levelData.stepStartTime = now;
          if (levelData.misses >= levelData.maxMisses) {
            setState(STATES.LOSE);
          }
        }
      },
      draw: function () {
        drawBackground();
        drawSwitches();
        drawEffects();
        drawHud();
      }
    },
    win: {
      enter: function () {
        playWinArpeggio();
      },
      update: function () {},
      draw: function () {
        const isFinalWin = currentLevel >= MAX_LEVEL;
        const title = isFinalWin ? 'HYDRA CLEARED' : 'SECTOR CLEARED';
        const message = isFinalWin
          ? 'All sectors stabilized.'
          : 'Sequence target reached.';
        const hints = isFinalWin ? 'R restart' : 'R restart  |  N next level';
        drawOverlay(title, '#4ade80', message, hints);
      }
    },
    lose: {
      enter: function () {
        playLoseNoise();
      },
      update: function () {},
      draw: function () {
        drawOverlay(
          'SYSTEM FAILURE',
          '#f87171',
          'Too many missed pulses.',
          'R restart'
        );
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

    if (e.key === 'm' || e.key === 'M') {
      isMuted = !isMuted;
      return;
    }

    if (state === STATES.BOOT && (e.code === 'Space' || e.key === ' ')) {
      e.preventDefault();
      setState(STATES.PLAY);
      return;
    }

    if (
      (state === STATES.PLAY || state === STATES.WIN || state === STATES.LOSE) &&
      (e.key === 'r' || e.key === 'R')
    ) {
      setState(STATES.PLAY);
      return;
    }

    if (state === STATES.WIN && (e.key === 'n' || e.key === 'N') && currentLevel < MAX_LEVEL) {
      currentLevel += 1;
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
    if (state !== STATES.PLAY || !levelData || !levelData.switches.length) {
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const switches = levelData.switches;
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

  function recordMiss(time) {
    shakeRemaining = 0.2;
    levelData.sequenceIndex = 0;
    levelData.misses += 1;
    levelData.score = Math.max(0, levelData.score - 50);
    levelData.stepStartTime = time;
    if (levelData.misses >= levelData.maxMisses) {
      setState(STATES.LOSE);
    }
  }

  // Game loop registration
  setPulseCallback(function (event) {
    if (!levelData || state !== STATES.PLAY) {
      return;
    }
    levelData.pulses.push(event);
    if (levelData.cascadeEnabled && event.time < levelData.cascadeUntil) {
      recordMiss(event.time);
      return;
    }
    const target = levelData.switches[event.switchId];
    if (
      !target ||
      target.silted ||
      target.submerged ||
      target.state === 'locked' ||
      target.state === 'jammed'
    ) {
      recordMiss(event.time);
      return;
    }

    if (levelData.polarityEnabled) {
      levelData.polarityPulseCount += 1;
      const wrongPolarity = target.polarity !== levelData.currentPolarity;
      if (levelData.polarityPulseCount % levelData.polarityPeriod === 0) {
        levelData.currentPolarity *= -1;
      }
      if (wrongPolarity) {
        target.state = 'jammed';
        target.color = SWITCH_COLORS.jammed;
        target.jamUntil = event.time + JAM_DURATION_MS;
        recordMiss(event.time);
        return;
      }
    }

    if (target.state === 'idle') {
      target.state = 'active';
      target.color = SWITCH_COLORS.active;
      target.lastPulse = event.time;
      levelData.lastUsedSwitchId = event.switchId;
      playPulseBeep();
    }

    const stepElapsed = event.time - levelData.stepStartTime;
    const inWindow =
      stepElapsed >= APPROACH_DURATION_MS &&
      stepElapsed <= APPROACH_DURATION_MS + levelData.windowDurationMs;

    const expectedId = levelData.targetSequence[levelData.sequenceIndex];
    if (inWindow && event.switchId === expectedId) {
      clearAdjacentSilt(levelData.switches, event.switchId);
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const angle = (Math.PI * 2 * i) / PARTICLE_COUNT;
        const speed = 60 + Math.random() * 40;
        levelData.particles.push({
          x: target.x,
          y: target.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: PARTICLE_LIFETIME_S
        });
      }
      if (levelData.cascadeEnabled) {
        levelData.cascadeUntil = event.time + CASCADE_DELAY_MS;
        levelData.cascadeSourceId = event.switchId;
      }
      levelData.sequenceIndex += 1;
      levelData.score += 100;
      levelData.stepStartTime = event.time;
      if (levelData.sequenceIndex >= levelData.targetSequence.length) {
        levelData.completedSequences += 1;
        levelData.sequenceIndex = 0;
        if (levelData.completedSequences >= levelData.targetSequencesToWin) {
          setState(STATES.WIN);
        }
      }
    } else {
      recordMiss(event.time);
    }
  });

  function gameLoop(now) {
    const rawDt = (now - lastFrameTime) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DT);
    lastFrameTime = now;

    accumulator += dt;
    while (accumulator >= FIXED_DT) {
      STATE_HANDLERS[state].update(FIXED_DT);
      if (shakeRemaining > 0) {
        shakeRemaining = Math.max(0, shakeRemaining - FIXED_DT);
      }
      accumulator -= FIXED_DT;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (shakeRemaining > 0) {
      ctx.save();
      ctx.translate((Math.random() * 2 - 1) * 2, (Math.random() * 2 - 1) * 2);
      STATE_HANDLERS[state].draw();
      ctx.restore();
    } else {
      STATE_HANDLERS[state].draw();
    }

    requestAnimationFrame(gameLoop);
  }

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    if (levelData && levelData.switches) {
      layoutSwitches(levelData.switches);
    }
  }

  window.addEventListener('resize', resize);
  window.addEventListener('keydown', handleKeyDown);
  canvas.addEventListener('mousedown', handleMouseDown);
  resize();
  setState(STATES.BOOT);
  requestAnimationFrame(gameLoop);
})();
