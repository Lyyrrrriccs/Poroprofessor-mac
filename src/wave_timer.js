/**
 * PoroMac Minion Wave & Optimal Recall Timer
 * Pure JS (zero external dependencies).
 *
 * Implements Season 2026 (Patch 26.1+) Summoner's Rift wave timing rules with
 * automatic self-calibration from Riot's `MinionsSpawning` live event.
 */

const DEFAULT_FIRST_SPAWN_SEC = 30;
const TRAVEL_TIME_SEC = {
  mid: 24,
  side: 32
};

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function resolveLaneKey(laneOverride, position) {
  if (laneOverride === 'mid' || laneOverride === 'side') {
    return laneOverride;
  }
  const pos = String(position || 'MIDDLE').toUpperCase();
  if (pos === 'TOP' || pos === 'BOTTOM' || pos === 'UTILITY') {
    return 'side';
  }
  return 'mid';
}

function detectFirstSpawnSec(events = []) {
  if (Array.isArray(events)) {
    const ev = events.find((e) => e && e.EventName === 'MinionsSpawning');
    if (ev && Number.isFinite(Number(ev.EventTime))) {
      const t = Math.round(Number(ev.EventTime));
      if (t >= 15 && t <= 90) return t;
    }
  }
  return DEFAULT_FIRST_SPAWN_SEC;
}

function getWaveIntervalSec(spawnSec) {
  if (spawnSec < 840) return 30;
  if (spawnSec < 1800) return 25;
  return 20;
}

function generateWaves(upToSec = 240, firstSpawnSec = DEFAULT_FIRST_SPAWN_SEC, travelSec = 24) {
  const waves = [];
  let t = firstSpawnSec;
  let waveNum = 1;
  let midCannonCounter = 0;

  while (t <= upToSec) {
    const intervalSec = getWaveIntervalSec(t);
    let isCannon = false;
    if (t < 840) {
      isCannon = waveNum % 3 === 0;
    } else if (t < 1500) {
      // Every 2nd wave from 14:00 to 24:59, starting with the first wave >= 14:00
      isCannon = midCannonCounter % 2 === 0;
      midCannonCounter++;
    } else {
      isCannon = true;
    }

    waves.push({
      waveNum,
      spawnSec: t,
      arriveSec: t + travelSec,
      isCannon,
      intervalSec
    });

    t += intervalSec;
    waveNum++;
  }

  return waves;
}

function computeWaveTimer({
  gameTime = 0,
  gameMode = 'CLASSIC',
  events = [],
  lane = null,
  position = 'MIDDLE',
  currentGold = 0,
  isDead = false
} = {}) {
  const mode = String(gameMode || 'CLASSIC').toUpperCase();
  if (mode === 'ARAM' || mode === 'CHERRY' || mode === 'ARENA') {
    return null;
  }

  const gt = Math.max(0, Number(gameTime) || 0);
  const resolvedLane = resolveLaneKey(lane, position);
  const travelSec = TRAVEL_TIME_SEC[resolvedLane];
  const firstSpawnSec = detectFirstSpawnSec(events);
  const waves = generateWaves(gt + 180, firstSpawnSec, travelSec);

  let currentInLane = null;
  let walkingWave = null;
  let nextSpawnWave = null;
  let nextLaneWave = null;
  let nextCannonWave = null;

  for (const w of waves) {
    if (w.arriveSec <= gt) {
      currentInLane = w;
    }
    if (!walkingWave && w.spawnSec <= gt && w.arriveSec > gt) {
      walkingWave = w;
    }
    if (!nextSpawnWave && w.spawnSec > gt) {
      nextSpawnWave = w;
    }
    if (!nextLaneWave && w.arriveSec > gt) {
      nextLaneWave = w;
    }
    if (!nextCannonWave && w.isCannon && w.arriveSec > gt) {
      nextCannonWave = w;
    }
  }

  const nextLaneIdx = nextLaneWave ? waves.findIndex((w) => w.waveNum === nextLaneWave.waveNum) : -1;
  const waveAfterNext = nextLaneIdx >= 0 ? waves[nextLaneIdx + 1] || null : null;

  const nextSpawnInSec = nextSpawnWave ? Math.max(0, Math.ceil(nextSpawnWave.spawnSec - gt)) : 0;
  const nextLaneInSec = nextLaneWave ? Math.max(0, Math.ceil(nextLaneWave.arriveSec - gt)) : 0;
  const nextCannonArriveInSec = nextCannonWave ? Math.max(0, Math.ceil(nextCannonWave.arriveSec - gt)) : 0;
  const intervalSec = nextSpawnWave ? nextSpawnWave.intervalSec : getWaveIntervalSec(gt);
  const nextLaneProgressPct = Math.round(
    Math.max(0, Math.min(100, ((intervalSec - Math.min(intervalSec, nextLaneInSec)) / Math.max(1, intervalSec)) * 100))
  );

  // Recall Phase Logic
  let recallPhase = 'NORMAL';
  let recallBadge = '⚪ NORMALE WAVE';
  let recallSeverity = 'neutral';
  const goldVal = Math.floor(Number(currentGold) || 0);
  const goldHint = goldVal >= 800 ? ` • 💰 ${goldVal}g bereit!` : '';

  if (gt < firstSpawnSec) {
    recallPhase = 'PRE_SPAWN';
    recallBadge = '⏱️ VOR DEM SPAWN';
    recallSeverity = 'info';
    var recallTip = `Erste Wave spawnt in ${Math.max(0, Math.ceil(firstSpawnSec - gt))}s (Ankunft in der Lane: ${formatMMSS(firstSpawnSec + travelSec)}).`;
  } else if (isDead) {
    recallPhase = 'NORMAL';
    recallBadge = '💀 TOT / RESPAWN';
    recallSeverity = 'neutral';
    var recallTip = nextCannonWave
      ? `Nächste Cannon-Wave erreicht die Lane in ${formatMMSS(nextCannonArriveInSec)}.`
      : 'Nutze die Zeit für deinen Item- & Ward-Kauf.';
  } else if (nextLaneWave && nextLaneWave.isCannon && nextLaneInSec >= 6 && nextLaneInSec <= 32) {
    recallPhase = 'RECALL_NOW';
    recallBadge = '🟢 OPTIMALER RECALL';
    recallSeverity = 'good';
    var recallTip = `Cannon-Wave kommt in ${nextLaneInSec}s — aktuelle Wave crashen & sofort basen (0 CS Verlust)!${goldHint}`;
  } else if (
    waveAfterNext &&
    waveAfterNext.isCannon &&
    !(currentInLane && currentInLane.isCannon) &&
    waveAfterNext.arriveSec - gt >= 20 &&
    waveAfterNext.arriveSec - gt <= 55
  ) {
    recallPhase = 'PUSH_NOW';
    recallBadge = '🟡 JETZT FAST-PUSHEN';
    recallSeverity = 'warn';
    var recallTip = `Nächste Wave nach dieser ist eine Cannon (in ${formatMMSS(waveAfterNext.arriveSec - gt)}) — jetzt unter den Turm pushen, dann Recallen!`;
  } else if (
    currentInLane &&
    currentInLane.isCannon &&
    gt - currentInLane.arriveSec <= 22 &&
    !(nextLaneWave && nextLaneWave.isCannon)
  ) {
    recallPhase = 'HOLD_CANNON';
    recallBadge = '🔴 NICHT RECALLEN';
    recallSeverity = 'danger';
    var recallTip = 'Cannon-Wave ist aktiv in der Lane — erst Cannon sichern & crashen, sonst verlierst du massiv Gold/XP!';
  } else {
    recallPhase = 'NORMAL';
    recallBadge = '⚪ NORMALE WAVE';
    recallSeverity = 'neutral';
    var recallTip = nextCannonWave
      ? `Nächstes optimales Cannon-Recall-Fenster in ${formatMMSS(nextCannonArriveInSec)}.`
      : 'Wave sauber kontrollieren und vor dem nächsten Objective basen.';
  }

  // 4-wave visual cycle strip starting at currentInLane (or nextSpawnWave before first arrival)
  const startWaveNum = currentInLane ? currentInLane.waveNum : (nextSpawnWave ? nextSpawnWave.waveNum : 1);
  const startIdx = Math.max(0, waves.findIndex((w) => w.waveNum === startWaveNum));
  const upcomingWaves = waves.slice(startIdx, startIdx + 4).map((w) => {
    let state = 'next';
    if (w.arriveSec <= gt) state = 'in-lane';
    else if (w.spawnSec <= gt) state = 'walking';
    return {
      waveNum: w.waveNum,
      spawnSec: w.spawnSec,
      arriveSec: w.arriveSec,
      isCannon: w.isCannon,
      state
    };
  });

  return {
    lane: resolvedLane,
    travelSec,
    firstSpawnSec,
    intervalSec,
    nextSpawnSec: nextSpawnWave ? nextSpawnWave.spawnSec : 0,
    nextSpawnInSec,
    nextLaneInSec,
    nextLaneIsCannon: Boolean(nextLaneWave && nextLaneWave.isCannon),
    nextLaneProgressPct,
    nextCannonWaveNum: nextCannonWave ? nextCannonWave.waveNum : null,
    nextCannonSpawnSec: nextCannonWave ? nextCannonWave.spawnSec : null,
    nextCannonArriveInSec,
    recallPhase,
    recallBadge,
    recallSeverity,
    recallTip,
    upcomingWaves
  };
}

module.exports = {
  computeWaveTimer,
  generateWaves,
  DEFAULT_FIRST_SPAWN_SEC,
  TRAVEL_TIME_SEC
};
