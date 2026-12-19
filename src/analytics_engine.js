/**
 * PoroMac Long-Term Analytics Engine
 * Computes LP progression scores, session summaries, stack-champion benchmarks, and duo synergy.
 */

const TIER_BASE = {
  IRON: 0,
  BRONZE: 400,
  SILVER: 800,
  GOLD: 1200,
  PLATINUM: 1600,
  EMERALD: 2000,
  DIAMOND: 2400,
  MASTER: 2800,
  GRANDMASTER: 3200,
  CHALLENGER: 3600
};

const DIV_OFFSET = {
  IV: 0,
  III: 100,
  II: 200,
  I: 300
};

function computeRankScore(tier, division, lp = 0) {
  const t = String(tier || 'UNRANKED').toUpperCase();
  if (!(t in TIER_BASE)) return 0;
  const base = TIER_BASE[t];
  const cleanLp = Math.max(0, Number(lp) || 0);
  if (t === 'MASTER' || t === 'GRANDMASTER' || t === 'CHALLENGER') {
    return base + cleanLp;
  }
  const d = String(division || 'IV').toUpperCase();
  return base + (DIV_OFFSET[d] ?? 0) + cleanLp;
}

function appendLpSnapshot(history = [], entry = {}) {
  const list = Array.isArray(history) ? [...history] : [];
  if (!entry || !entry.queue) return list;

  const queue = String(entry.queue).toUpperCase();
  const tier = String(entry.tier || 'UNRANKED').toUpperCase();
  const division = String(entry.division || '').toUpperCase();
  const lp = Math.max(0, Number(entry.lp) || 0);
  const wins = Math.max(0, Number(entry.wins) || 0);
  const losses = Math.max(0, Number(entry.losses) || 0);
  const score = computeRankScore(tier, division, lp);
  const rankText = entry.rankText || (tier === 'UNRANKED' ? 'Unranked' : `${tier} ${division}`.trim());

  const prevForQueue = [...list].reverse().find((s) => s && s.queue === queue);
  if (
    prevForQueue &&
    prevForQueue.tier === tier &&
    prevForQueue.division === division &&
    prevForQueue.lp === lp &&
    prevForQueue.wins === wins &&
    prevForQueue.losses === losses
  ) {
    return list;
  }

  list.push({
    ts: Number(entry.ts) || Date.now(),
    queue,
    tier,
    division,
    rankText,
    lp,
    wins,
    losses,
    score
  });

  return list.length > 500 ? list.slice(-500) : list;
}

function computeSessionStats(matches = [], lpHistory = [], windowHours = 12, queue = 'SOLO') {
  const cutoff = Date.now() - Math.max(1, Number(windowHours) || 12) * 3600 * 1000;
  const recentMatches = (Array.isArray(matches) ? matches : []).filter(
    (m) => m && Number(m.gameCreation || 0) >= cutoff
  );
  const games = recentMatches.length;
  const wins = recentMatches.filter((m) => m.win).length;
  const losses = games - wins;
  const winrate = games > 0 ? Math.round((wins / games) * 100) : 0;

  const qHistory = (Array.isArray(lpHistory) ? lpHistory : [])
    .filter((s) => s && s.queue === String(queue || 'SOLO').toUpperCase())
    .sort((a, b) => a.ts - b.ts);

  const sessionPoints = qHistory.filter((s) => s.ts >= cutoff);
  const baseline = [...qHistory].reverse().find((s) => s.ts < cutoff) || sessionPoints[0] || null;
  const latest = qHistory.length > 0 ? qHistory[qHistory.length - 1] : null;
  const lpDelta = baseline && latest ? Math.round(latest.score - baseline.score) : 0;

  return {
    windowHours,
    games,
    wins,
    losses,
    winrate,
    lpDelta,
    startRank: baseline?.rankText || null,
    currentRank: latest?.rankText || null
  };
}

function extractStackAt(match, key) {
  const sum = match?.stackSummary;
  if (!sum) return null;
  if (key === 'end') {
    const v = sum.checkpoints?.end?.stacks;
    return Number.isFinite(v) ? v : null;
  }
  const direct = sum.checkpoints?.[String(key)]?.stacks;
  if (Number.isFinite(direct)) return direct;
  const pts = Array.isArray(sum.points) ? sum.points : [];
  const t = Number(key);
  if (!Number.isFinite(t) || pts.length === 0) return null;
  const exact = pts.find((p) => p.minute === t);
  if (exact && Number.isFinite(exact.stacks)) return exact.stacks;
  return null;
}

function avg(arr) {
  if (!arr.length) return null;
  return Math.round(arr.reduce((s, v) => s + v, 0) / arr.length);
}

function computeStackBenchmarks(matches = []) {
  const groups = new Map();
  for (const m of Array.isArray(matches) ? matches : []) {
    if (!m || !m.stackSummary || !m.championName) continue;
    const key = String(m.championName).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!groups.has(key)) {
      groups.set(key, {
        championName: m.championName,
        championIcon: m.championIcon || '',
        passiveName: m.stackSummary.champion?.passiveName || 'Stacks',
        unit: m.stackSummary.champion?.unit || 'Stacks',
        icon: m.stackSummary.champion?.icon || '🔥',
        matches: []
      });
    }
    groups.get(key).matches.push(m);
  }

  const out = [];
  for (const g of groups.values()) {
    // Oldest -> newest for series & trend calculation
    const sorted = [...g.matches].sort((a, b) => (a.gameCreation || 0) - (b.gameCreation || 0));
    const games = sorted.length;
    const wins = sorted.filter((m) => m.win).length;

    const v10 = sorted.map((m) => extractStackAt(m, 10)).filter(Number.isFinite);
    const v15 = sorted.map((m) => extractStackAt(m, 15)).filter(Number.isFinite);
    const v20 = sorted.map((m) => extractStackAt(m, 20)).filter(Number.isFinite);
    const vEnd = sorted.map((m) => extractStackAt(m, 'end')).filter(Number.isFinite);

    // Trend compares average of newest half vs older half at @15m (or end)
    const trendArr = v15.length >= 2 ? v15 : vEnd;
    let trendDelta = 0;
    if (trendArr.length >= 2) {
      const mid = Math.floor(trendArr.length / 2);
      const olderAvg = avg(trendArr.slice(0, mid));
      const newerAvg = avg(trendArr.slice(mid));
      if (olderAvg !== null && newerAvg !== null) {
        trendDelta = newerAvg - olderAvg;
      }
    }

    const recentSeries = sorted.slice(-12).map((m) => ({
      gameId: m.gameId,
      value: extractStackAt(m, 15) ?? extractStackAt(m, 'end') ?? 0,
      win: Boolean(m.win),
      ts: m.gameCreation || 0
    }));

    out.push({
      championName: g.championName,
      championIcon: g.championIcon,
      passiveName: g.passiveName,
      unit: g.unit,
      icon: g.icon,
      games,
      wins,
      winrate: Math.round((wins / Math.max(1, games)) * 100),
      avgAt10: avg(v10),
      avgAt15: avg(v15),
      avgAt20: avg(v20),
      avgEnd: avg(vEnd),
      bestAt15: v15.length ? Math.max(...v15) : null,
      bestEnd: vEnd.length ? Math.max(...vEnd) : null,
      trendDelta,
      recentSeries
    });
  }

  return out.sort((a, b) => b.games - a.games || b.winrate - a.winrate);
}

function normPlayerName(name) {
  return String(name || '').trim().toLowerCase();
}

function computeDuoSynergy(matches = [], myRiotId = '') {
  const myNorm = normPlayerName(myRiotId);
  const myBase = myNorm.split('#')[0];
  const teammates = new Map();

  for (const m of Array.isArray(matches) ? matches : []) {
    const sb = m?.scoreboard;
    if (!sb) continue;
    const blue = Array.isArray(sb.BLUE) ? sb.BLUE : [];
    const red = Array.isArray(sb.RED) ? sb.RED : [];

    let myTeam = null;
    let mePlayer = blue.find((p) => p && (p.isMe || (myNorm && normPlayerName(p.name) === myNorm)));
    if (mePlayer) {
      myTeam = blue;
    } else {
      mePlayer = red.find((p) => p && (p.isMe || (myNorm && normPlayerName(p.name) === myNorm)));
      if (mePlayer) myTeam = red;
    }
    if (!myTeam) continue;

    for (const p of myTeam) {
      if (!p || p.isMe || !p.name) continue;
      const pNorm = normPlayerName(p.name);
      if (pNorm === myNorm || (myBase && pNorm.split('#')[0] === myBase && pNorm === normPlayerName(mePlayer.name))) {
        continue;
      }
      if (!teammates.has(pNorm)) {
        teammates.set(pNorm, {
          name: p.name,
          games: 0,
          wins: 0,
          losses: 0,
          kills: 0,
          deaths: 0,
          assists: 0,
          lastPlayed: 0
        });
      }
      const b = teammates.get(pNorm);
      b.games++;
      if (m.win) b.wins++;
      else b.losses++;
      b.kills += Number(p.kills) || 0;
      b.deaths += Number(p.deaths) || 0;
      b.assists += Number(p.assists) || 0;
      if ((m.gameCreation || 0) > b.lastPlayed) b.lastPlayed = m.gameCreation || 0;
    }
  }

  return Array.from(teammates.values())
    .filter((t) => t.games >= 2)
    .map((t) => ({
      name: t.name,
      games: t.games,
      wins: t.wins,
      losses: t.losses,
      winrate: Math.round((t.wins / Math.max(1, t.games)) * 100),
      avgKda: Number(((t.kills + t.assists) / Math.max(1, t.deaths)).toFixed(2)),
      lastPlayed: t.lastPlayed
    }))
    .sort((a, b) => b.games - a.games || b.winrate - a.winrate);
}

module.exports = {
  computeRankScore,
  appendLpSnapshot,
  computeSessionStats,
  computeStackBenchmarks,
  computeDuoSynergy
};
