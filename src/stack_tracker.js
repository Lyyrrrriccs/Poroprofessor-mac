const STACK_CHAMPIONS = {
  smolder: {
    id: 'Smolder',
    name: 'Smolder',
    passiveName: 'Dragon Practice',
    icon: '🐉',
    unit: 'Stacks',
    milestones: [25, 125, 225],
    mode: 'timeline-hybrid'
  },
  nasus: {
    id: 'Nasus',
    name: 'Nasus',
    passiveName: 'Siphoning Strike (Q)',
    icon: '🪓',
    unit: 'Stacks',
    milestones: [150, 300, 500, 750],
    mode: 'timeline-hybrid'
  },
  veigar: {
    id: 'Veigar',
    name: 'Veigar',
    passiveName: 'Phenomenal Evil',
    icon: '🔮',
    unit: 'AP Stacks',
    milestones: [100, 200, 350, 500],
    mode: 'stat-ap'
  },
  aurelionsol: {
    id: 'AurelionSol',
    name: 'Aurelion Sol',
    passiveName: 'Stardust',
    icon: '🌌',
    unit: 'Stardust',
    milestones: [100, 200, 350, 500],
    mode: 'timeline-hybrid'
  },
  senna: {
    id: 'Senna',
    name: 'Senna',
    passiveName: 'Absolution',
    icon: '👻',
    unit: 'Mist',
    milestones: [40, 80, 120, 160],
    mode: 'stat-range'
  },
  sion: {
    id: 'Sion',
    name: 'Sion',
    passiveName: 'Soul Furnace (W)',
    icon: '🛡️',
    unit: 'Bonus HP',
    milestones: [500, 1000, 1500],
    mode: 'timeline-hybrid'
  },
  chogath: {
    id: 'Chogath',
    name: "Cho'Gath",
    passiveName: 'Feast (R)',
    icon: '🦷',
    unit: 'Feast Stacks',
    milestones: [6, 10, 15],
    mode: 'timeline-hybrid'
  },
  kindred: {
    id: 'Kindred',
    name: 'Kindred',
    passiveName: 'Mark of the Kindred',
    icon: '🐺',
    unit: 'Marks',
    milestones: [4, 7, 10],
    mode: 'stat-range'
  },
  thresh: {
    id: 'Thresh',
    name: 'Thresh',
    passiveName: 'Damnation',
    icon: '⛓️',
    unit: 'Souls',
    milestones: [40, 80, 120],
    mode: 'stat-armor'
  },
  swain: {
    id: 'Swain',
    name: 'Swain',
    passiveName: 'Ravenous Flock',
    icon: '🦅',
    unit: 'Souls',
    milestones: [40, 80, 120],
    mode: 'timeline-hybrid'
  },
  bard: {
    id: 'Bard',
    name: 'Bard',
    passiveName: "Traveler's Call",
    icon: '🔔',
    unit: 'Chimes',
    milestones: [15, 35, 65, 100],
    mode: 'timeline-hybrid'
  },
  belveth: {
    id: 'Belveth',
    name: "Bel'Veth",
    passiveName: 'Death in Lavender',
    icon: '🟣',
    unit: 'Stacks',
    milestones: [40, 80, 120],
    mode: 'timeline-hybrid'
  },
  syndra: {
    id: 'Syndra',
    name: 'Syndra',
    passiveName: 'Transcendent',
    icon: '⚡',
    unit: 'Splinters',
    milestones: [40, 60, 80, 100, 120],
    mode: 'timeline-hybrid'
  },
  viktor: {
    id: 'Viktor',
    name: 'Viktor',
    passiveName: 'Glorious Evolution',
    icon: '⚙️',
    unit: 'Hex Fragments',
    milestones: [100, 200, 300],
    mode: 'timeline-hybrid'
  },
  draven: {
    id: 'Draven',
    name: 'Draven',
    passiveName: 'League of Draven',
    icon: '🪓',
    unit: 'Adoration',
    milestones: [100, 250, 400],
    mode: 'timeline-hybrid'
  }
};

const STANDARD_CHECKPOINTS = [5, 10, 15, 20, 25, 30];

const TARGET_PACE_CURVES = {
  Smolder: [
    [0, 0],
    [5, 25],
    [15, 125],
    [23, 225],
    [30, 320]
  ],
  Nasus: [
    [0, 0],
    [10, 150],
    [20, 350],
    [30, 550]
  ],
  Veigar: [
    [0, 0],
    [10, 75],
    [20, 180],
    [30, 310]
  ],
  AurelionSol: [
    [0, 0],
    [10, 80],
    [20, 220],
    [30, 400]
  ],
  Senna: [
    [0, 0],
    [10, 40],
    [20, 85],
    [30, 130]
  ]
};

function getTargetStacksAtMinute(meta, minute) {
  const curve = TARGET_PACE_CURVES[meta.id];
  const m = Math.max(0, Number(minute) || 0);
  if (curve && curve.length >= 2) {
    if (m <= curve[0][0]) return curve[0][1];
    for (let i = 0; i < curve.length - 1; i++) {
      const [m0, v0] = curve[i];
      const [m1, v1] = curve[i + 1];
      if (m <= m1) {
        return Math.round(v0 + ((v1 - v0) * (m - m0)) / Math.max(1, m1 - m0));
      }
    }
    const [mPrev, vPrev] = curve[curve.length - 2];
    const [mLast, vLast] = curve[curve.length - 1];
    const slope = (vLast - vPrev) / Math.max(1, mLast - mPrev);
    return Math.round(vLast + slope * (m - mLast));
  }
  const ms = Array.isArray(meta.milestones) ? meta.milestones : [];
  if (!ms.length) return 0;
  const maxMs = ms[ms.length - 1];
  const refMin = 24;
  return Math.round((maxMs * m) / refMin);
}

function computeLiveStackPace({
  championName,
  gameTimeSec = 0,
  cs = 0,
  kills = 0,
  assists = 0,
  gold = 0,
  championStats = null
} = {}) {
  const meta = getStackChampionMeta(championName);
  if (!meta) return null;

  const minute = Math.max(0.5, (Number(gameTimeSec) || 0) / 60);
  const est = estimateStacksFromMetrics(meta, {
    minute,
    cs,
    kills,
    assists,
    gold,
    championStats
  });
  const currentStacks = est.value;
  const stacksPerMin = Number((currentStacks / minute).toFixed(1));
  const targetAtNow = Math.max(1, getTargetStacksAtMinute(meta, minute));
  const delta = currentStacks - targetAtNow;
  const ratio = delta / targetAtNow;

  let status = 'ON_PACE';
  if (ratio >= 0.1) status = 'AHEAD';
  else if (ratio <= -0.12) status = 'BEHIND';

  const { reachedMilestones, nextMilestone } = getMilestoneStatus(meta, currentStacks);
  let etaMinute = null;
  if (nextMilestone !== null && stacksPerMin > 0.1) {
    etaMinute = Number((minute + (nextMilestone - currentStacks) / stacksPerMin).toFixed(1));
  }

  return {
    champion: meta,
    source: est.source,
    minute: Number(minute.toFixed(1)),
    currentStacks,
    stacksPerMin,
    targetAtNow,
    delta,
    pacePct: Math.min(180, Math.round((currentStacks / targetAtNow) * 100)),
    status,
    reachedMilestones,
    nextMilestone,
    etaMinute
  };
}

function normalizeChampKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getStackChampionMeta(championName) {
  const key = normalizeChampKey(championName);
  return STACK_CHAMPIONS[key] || null;
}

function isStackChampion(championName) {
  return Boolean(getStackChampionMeta(championName));
}

function normalizeManualCheckpoints(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k === 'end' ? 'end' : String(Math.floor(Number(k)));
    if (cleanKey !== 'end' && (!Number.isFinite(Number(cleanKey)) || Number(cleanKey) < 0 || Number(cleanKey) > 120)) {
      continue;
    }
    if (v === '' || v === null || v === undefined) continue;
    const num = Math.max(0, Math.round(Number(v)));
    if (Number.isFinite(num)) {
      out[cleanKey] = num;
    }
  }
  return out;
}

function estimateStacksFromMetrics(meta, { minute = 0, cs = 0, minionCs = null, jungleCs = 0, kills = 0, assists = 0, gold = 0, championStats = null }) {
  const totalCs = Math.max(0, Number(cs) || 0);
  const jCs = Math.max(0, Number(jungleCs) || 0);
  const lCs = minionCs !== null && minionCs !== undefined ? Math.max(0, Number(minionCs) || 0) : Math.max(0, totalCs - jCs);
  const k = Math.max(0, Number(kills) || 0);
  const a = Math.max(0, Number(assists) || 0);
  const m = Math.max(0, Number(minute) || 0);
  const takedowns = k + a;

  // Live API stat-backed extraction when Port 2999 recorded championStats
  if (championStats && typeof championStats === 'object') {
    const ap = Number(championStats.abilityPower) || 0;
    const range = Number(championStats.attackRange) || 0;
    if (meta.id === 'Senna' && range > 600) {
      return { value: Math.max(0, Math.round(((range - 600) / 20) * 20)), source: 'live' };
    }
    if (meta.id === 'Kindred' && range >= 575) {
      const marks = 4 + Math.floor((range - 575) / 25) * 3;
      return { value: Math.max(0, marks), source: 'live' };
    }
    if (meta.id === 'Veigar' && ap > 0) {
      const estItemAp = Math.min(ap, Math.max(0, (Number(gold) || 0) - 900) * 0.032);
      const estStacks = Math.max(0, Math.round(ap - estItemAp));
      if (estStacks > 0) {
        return { value: estStacks, source: 'live' };
      }
    }
  }

  let val = 0;
  switch (meta.id) {
    case 'Smolder':
      val = Math.round(totalCs * 0.72 + takedowns * 6.5);
      break;
    case 'Nasus':
      val = Math.round(totalCs * 3.15 + k * 12);
      break;
    case 'AurelionSol':
      val = Math.round(totalCs * 1.15 + takedowns * 10);
      break;
    case 'Veigar':
      val = Math.round(totalCs * 0.52 + takedowns * 5.5);
      break;
    case 'Senna':
      val = Math.round(m * 3.8 + takedowns * 2.5);
      break;
    case 'Sion':
      val = Math.round(totalCs * 4.5 + takedowns * 15);
      break;
    case 'Chogath':
      val = Math.round(Math.min(18, Math.floor(m / 3.5) + Math.floor(k * 0.7)));
      break;
    case 'Kindred':
      val = Math.round(Math.min(14, takedowns * 0.65 + jCs * 0.04));
      break;
    case 'Thresh':
      val = Math.round(m * 3.2 + takedowns * 2.4);
      break;
    case 'Swain':
      val = Math.round(takedowns * 3.5 + m * 1.4);
      break;
    case 'Bard':
      val = Math.round(m * 2.1 + takedowns * 0.4);
      break;
    case 'Belveth':
      val = Math.round(jCs * 0.35 + takedowns * 2.5 + lCs * 0.06);
      break;
    case 'Syndra':
      val = Math.round(Math.min(120, m * 3.4 + takedowns * 5.0));
      break;
    case 'Viktor':
      val = Math.round(Math.min(300, totalCs * 0.95 + takedowns * 22));
      break;
    case 'Draven':
      val = Math.round(totalCs * 1.4 + k * 25);
      break;
    default:
      val = Math.round(totalCs * 0.6 + takedowns * 4);
      break;
  }

  return { value: Math.max(0, val), source: 'estimated' };
}

function getMilestoneStatus(meta, stacks) {
  const milestones = Array.isArray(meta?.milestones) ? meta.milestones : [];
  const val = Number(stacks) || 0;
  const reachedMilestones = milestones.filter((ms) => val >= ms);
  const nextMilestone = milestones.find((ms) => val < ms) || null;
  return { reachedMilestones, nextMilestone };
}

function interpolateStackAtMinute(points = [], targetMin = 'end') {
  if (!Array.isArray(points) || points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.minute - b.minute);
  if (targetMin === 'end') {
    return sorted[sorted.length - 1];
  }
  const t = Number(targetMin);
  if (!Number.isFinite(t)) return sorted[sorted.length - 1];

  const exact = sorted.find((p) => p.minute === t);
  if (exact) return exact;

  if (t <= sorted[0].minute) {
    return { ...sorted[0], minute: t, stacks: Math.round((sorted[0].stacks * Math.max(0, t)) / Math.max(1, sorted[0].minute)) };
  }
  if (t >= sorted[sorted.length - 1].minute) {
    return sorted[sorted.length - 1];
  }

  let prev = sorted[0];
  let next = sorted[sorted.length - 1];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i].minute <= t && sorted[i + 1].minute >= t) {
      prev = sorted[i];
      next = sorted[i + 1];
      break;
    }
  }
  const span = Math.max(1, next.minute - prev.minute);
  const ratio = (t - prev.minute) / span;
  const stacks = Math.round(prev.stacks + (next.stacks - prev.stacks) * ratio);
  const source = prev.source === 'manual' && next.source === 'manual'
    ? 'manual'
    : (prev.source === 'live' || next.source === 'live' ? 'live' : 'estimated');
  return { minute: t, stacks, source };
}

function computeStackTimeline({
  championName,
  minuteFrames = [],
  liveSnapshots = [],
  manualCheckpoints = {},
  durationSec = 0,
  fallbackStats = null
}) {
  const meta = getStackChampionMeta(championName);
  if (!meta) return null;

  const manual = normalizeManualCheckpoints(manualCheckpoints);
  const maxMin = Math.max(
    1,
    Math.floor((Number(durationSec) || 0) / 60),
    ...minuteFrames.map((f) => Number(f.minute) || 0),
    ...liveSnapshots.map((s) => Number(s.minute) || 0)
  );

  const liveByMin = new Map();
  if (Array.isArray(liveSnapshots)) {
    for (const snap of liveSnapshots) {
      const m = Math.floor(Number(snap?.minute));
      if (Number.isFinite(m) && m >= 0) {
        liveByMin.set(m, snap);
      }
    }
  }

  const pointMap = new Map();

  // Layer 3: Timeline minute frames (estimated) + Layer 2: Live API stat snapshots
  if (Array.isArray(minuteFrames) && minuteFrames.length > 0) {
    for (const frame of minuteFrames) {
      const m = Math.floor(Number(frame.minute) || 0);
      const live = liveByMin.get(m);
      const est = estimateStacksFromMetrics(meta, {
        minute: m,
        cs: frame.cs ?? live?.cs ?? 0,
        minionCs: frame.minionCs,
        jungleCs: frame.jungleCs ?? 0,
        kills: frame.kills ?? live?.kills ?? 0,
        assists: frame.assists ?? live?.assists ?? 0,
        gold: frame.gold ?? live?.gold ?? 0,
        championStats: live?.championStats || frame.championStats || null
      });
      pointMap.set(m, { minute: m, stacks: est.value, source: est.source });
    }
  } else if (fallbackStats) {
    // No timeline yet: linear/curved approximation from end-of-game summary stats
    const endEst = estimateStacksFromMetrics(meta, {
      minute: maxMin,
      cs: fallbackStats.cs || 0,
      minionCs: fallbackStats.minionCs,
      jungleCs: fallbackStats.jungleCs || 0,
      kills: fallbackStats.kills || 0,
      assists: fallbackStats.assists || 0,
      gold: fallbackStats.goldEarned || 0,
      championStats: null
    });
    for (let m = 0; m <= maxMin; m++) {
      const ratio = maxMin > 0 ? Math.pow(m / maxMin, 1.08) : 1;
      pointMap.set(m, { minute: m, stacks: Math.round(endEst.value * ratio), source: 'estimated' });
    }
  }

  // Merge any extra live minutes not present in timeline
  for (const [m, snap] of liveByMin.entries()) {
    if (!pointMap.has(m)) {
      const est = estimateStacksFromMetrics(meta, {
        minute: m,
        cs: snap.cs || 0,
        kills: snap.kills || 0,
        assists: snap.assists || 0,
        gold: snap.gold || 0,
        championStats: snap.championStats || null
      });
      pointMap.set(m, { minute: m, stacks: est.value, source: est.source });
    }
  }

  // Layer 1: Exact user-saved manual checkpoints override everything!
  for (const [key, val] of Object.entries(manual)) {
    const m = key === 'end' ? maxMin : Number(key);
    if (!Number.isFinite(m)) continue;
    pointMap.set(m, { minute: m, stacks: val, source: 'manual' });
  }

  const points = Array.from(pointMap.values()).sort((a, b) => a.minute - b.minute);

  // Build standard checkpoint summary for fast card rendering & filtering
  const checkpoints = {};
  for (const cp of STANDARD_CHECKPOINTS) {
    if (cp <= maxMin || manual[String(cp)] !== undefined) {
      const item = manual[String(cp)] !== undefined
        ? { minute: cp, stacks: manual[String(cp)], source: 'manual' }
        : interpolateStackAtMinute(points, cp);
      if (item) {
        checkpoints[String(cp)] = {
          stacks: item.stacks,
          source: item.source,
          ...getMilestoneStatus(meta, item.stacks)
        };
      }
    }
  }

  const endItem = manual.end !== undefined
    ? { minute: maxMin, stacks: manual.end, source: 'manual' }
    : interpolateStackAtMinute(points, 'end');
  if (endItem) {
    checkpoints.end = {
      minute: endItem.minute,
      stacks: endItem.stacks,
      source: endItem.source,
      ...getMilestoneStatus(meta, endItem.stacks)
    };
  }

  const hasManual = Object.keys(manual).length > 0;
  const hasLive = points.some((p) => p.source === 'live');
  const primarySource = hasManual ? 'manual' : (hasLive ? 'live' : 'estimated');

  return {
    champion: meta,
    maxMin,
    primarySource,
    hasManual,
    hasLive,
    points,
    checkpoints
  };
}

module.exports = {
  STACK_CHAMPIONS,
  STANDARD_CHECKPOINTS,
  getStackChampionMeta,
  isStackChampion,
  normalizeManualCheckpoints,
  interpolateStackAtMinute,
  computeStackTimeline,
  computeLiveStackPace
};
