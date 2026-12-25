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

function isRankedQueueMatch(m, targetQueue = null) {
  if (!m || typeof m !== 'object') return false;
  const target = targetQueue ? String(targetQueue).toUpperCase() : null;
  const qid = Number(m.queueId || 0);
  if (qid > 0) {
    if (target === 'SOLO') return qid === 420;
    if (target === 'FLEX') return qid === 440;
    return qid === 420 || qid === 440;
  }
  const cat = String(m.queueCategory || '').toUpperCase();
  const label = String(m.queueLabel || '').toLowerCase();
  const gm = String(m.gameMode || '').toUpperCase();
  if (
    label.includes('clash') ||
    label.includes('aram') ||
    label.includes('normal') ||
    label.includes('quickplay') ||
    label.includes('arena') ||
    label.includes('urf') ||
    label.includes('custom') ||
    gm === 'ARAM' ||
    gm === 'CHERRY' ||
    gm === 'URF'
  ) {
    return false;
  }
  if (target === 'SOLO') return cat === 'SOLO';
  if (target === 'FLEX') return cat === 'FLEX';
  return cat === 'SOLO' || cat === 'FLEX';
}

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
    (m) => m && Number(m.gameCreation || 0) >= cutoff && isRankedQueueMatch(m, queue)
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
    if (!m || !isRankedQueueMatch(m) || !m.stackSummary || !m.championName) continue;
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
    if (!isRankedQueueMatch(m)) continue;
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

function scoreToGrade(score) {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  if (s >= 92) return 'S+';
  if (s >= 84) return 'S';
  if (s >= 76) return 'A+';
  if (s >= 68) return 'A';
  if (s >= 60) return 'B+';
  if (s >= 52) return 'B';
  if (s >= 44) return 'C+';
  if (s >= 34) return 'C';
  return 'D';
}

function scoreToElo(score) {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  if (s >= 86) return 'Master+';
  if (s >= 74) return 'Diamond';
  if (s >= 63) return 'Emerald';
  if (s >= 53) return 'Platinum';
  if (s >= 43) return 'Gold';
  if (s >= 33) return 'Silver';
  if (s >= 22) return 'Bronze';
  return 'Iron';
}

function scaleScore(value, low, high) {
  if (!Number.isFinite(value) || high === low) return 50;
  return Math.max(5, Math.min(100, Math.round(((value - low) / (high - low)) * 100)));
}

function avgFloat(arr) {
  if (!arr.length) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function findMyPlayerInScoreboard(match) {
  const sb = match?.scoreboard;
  if (!sb) return { me: null, opp: null, myTeam: [], enemyTeam: [] };
  const blue = Array.isArray(sb.BLUE) ? sb.BLUE : [];
  const red = Array.isArray(sb.RED) ? sb.RED : [];
  let me = blue.find((p) => p && p.isMe);
  let myTeam = blue;
  let enemyTeam = red;
  if (!me) {
    me = red.find((p) => p && p.isMe);
    myTeam = red;
    enemyTeam = blue;
  }
  if (!me) return { me: null, opp: null, myTeam: [], enemyTeam: [] };
  const opp =
    enemyTeam.find((p) => p && p.role && me.role && p.role === me.role && me.role !== 'OTHER') ||
    null;
  return { me, opp, myTeam, enemyTeam };
}

function computePlaystyleRadarAndBenchmarks(matches = []) {
  const list = Array.isArray(matches) ? matches.filter(Boolean) : [];
  const pool = list.filter((m) => isRankedQueueMatch(m)).slice(0, 30);
  if (pool.length === 0) {
    return { sampleSize: 0, primaryRole: 'UNKNOWN', overallScore: 0, overallGrade: '—', overallElo: '—', categories: [], badges: [] };
  }

  const roleCounts = {};
  for (const m of pool) {
    const r = String(m.role || 'OTHER').toUpperCase();
    if (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(r)) {
      roleCounts[r] = (roleCounts[r] || 0) + 1;
    }
  }
  const primaryRole = Object.entries(roleCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'MIDDLE';
  const isSupport = primaryRole === 'UTILITY';

  const csPerMinArr = [];
  const gpmArr = [];
  const dpmArr = [];
  const kpArr = [];
  const kaPerMinArr = [];
  const deathsArr = [];
  const kdaArr = [];
  const visPerMinArr = [];
  const pinksArr = [];
  const objDmgPerMinArr = [];
  const gd15Arr = [];
  let wins = 0;

  for (const m of pool) {
    if (m.win) wins++;
    const mins = Math.max(5, (Number(m.gameDuration) || 1200) / 60);
    const { me } = findMyPlayerInScoreboard(m);
    const kills = Number(m.kills ?? me?.kills ?? 0);
    const deaths = Number(m.deaths ?? me?.deaths ?? 0);
    const assists = Number(m.assists ?? me?.assists ?? 0);
    const cs = Number(m.cs ?? me?.cs ?? 0);
    const gold = Number(m.goldEarned ?? me?.gold ?? 0);
    const dmg = Number(m.damageDealt ?? me?.dmg ?? 0);
    const vs = Number(m.visionScore ?? me?.visionScore ?? 0);
    const pinks = Number(m.details?.controlWards ?? me?.controlWards ?? 0);
    const kp = Number(m.details?.kp ?? me?.kp ?? 0);
    const objDmg = Number(m.details?.damageToObjectives ?? me?.dmgToObjectives ?? 0) + Number(m.details?.damageToTurrets ?? me?.dmgToTurrets ?? 0);

    csPerMinArr.push(Number.isFinite(Number(m.csPerMin)) ? Number(m.csPerMin) : cs / mins);
    gpmArr.push(gold / mins);
    dpmArr.push(dmg / mins);
    if (kp > 0) kpArr.push(kp);
    kaPerMinArr.push((kills + assists) / mins);
    deathsArr.push(deaths);
    kdaArr.push((kills + assists) / Math.max(1, deaths));
    visPerMinArr.push(vs / mins);
    pinksArr.push(pinks);
    if (objDmg > 0) objDmgPerMinArr.push(objDmg / mins);
    if (Number.isFinite(m.laneDiffs?.gd15)) gd15Arr.push(m.laneDiffs.gd15);
  }

  const avgCsMin = avgFloat(csPerMinArr);
  const avgGpm = avgFloat(gpmArr);
  const avgDpm = avgFloat(dpmArr);
  const avgKp = kpArr.length ? avgFloat(kpArr) : 48;
  const avgKaMin = avgFloat(kaPerMinArr);
  const avgDeaths = avgFloat(deathsArr);
  const avgKda = avgFloat(kdaArr);
  const avgVisMin = avgFloat(visPerMinArr);
  const avgPinks = avgFloat(pinksArr);
  const avgObjMin = objDmgPerMinArr.length ? avgFloat(objDmgPerMinArr) : 0;
  const avgGd15 = gd15Arr.length ? avgFloat(gd15Arr) : null;
  const winrate = Math.round((wins / pool.length) * 100);

  // Calibrated 0–100 scores (Support judged on income & vision/KP rather than raw CS/min)
  const farmingScore = isSupport
    ? Math.round(scaleScore(avgGpm, 240, 410) * 0.7 + scaleScore(avgKp, 35, 78) * 0.3)
    : scaleScore(avgCsMin, 3.6, 8.8);

  const combatScore = isSupport
    ? Math.round(scaleScore(avgKp, 35, 78) * 0.55 + scaleScore(avgKaMin, 0.25, 0.85) * 0.25 + scaleScore(avgDpm, 220, 720) * 0.2)
    : Math.round(scaleScore(avgDpm, 380, 1080) * 0.55 + scaleScore(avgKp, 28, 72) * 0.25 + scaleScore(avgKaMin, 0.2, 0.75) * 0.2);

  const survScore = Math.round(scaleScore(10 - avgDeaths, 1.5, 7.6) * 0.6 + scaleScore(avgKda, 1.3, 5.2) * 0.4);

  const visionScoreVal = isSupport
    ? Math.round(scaleScore(avgVisMin, 1.1, 3.2) * 0.7 + scaleScore(avgPinks, 0.2, 4.5) * 0.3)
    : Math.round(scaleScore(avgVisMin, 0.4, 1.55) * 0.72 + scaleScore(avgPinks, 0, 2.6) * 0.28);

  const objScore = objDmgPerMinArr.length > 0
    ? scaleScore(avgObjMin, isSupport ? 60 : 180, isSupport ? 480 : 1150)
    : Math.round(Math.min(100, Math.max(25, (winrate * 0.7 + survScore * 0.3))));

  const ecoBase = isSupport ? scaleScore(avgGpm, 240, 420) : scaleScore(avgGpm, 310, 520);
  const econScore = avgGd15 !== null
    ? Math.round(ecoBase * 0.6 + scaleScore(avgGd15, -1100, 1200) * 0.4)
    : ecoBase;

  const categories = [
    {
      key: 'farming',
      label: isSupport ? 'Income Pace' : 'Farming',
      score: farmingScore,
      grade: scoreToGrade(farmingScore),
      elo: scoreToElo(farmingScore),
      raw: isSupport ? `${Math.round(avgGpm)} G/m` : `${avgCsMin.toFixed(1)} CS/m`
    },
    {
      key: 'combat',
      label: 'Combat',
      score: combatScore,
      grade: scoreToGrade(combatScore),
      elo: scoreToElo(combatScore),
      raw: `${Math.round(avgDpm)} DPM • ${Math.round(avgKp)}% KP`
    },
    {
      key: 'survivability',
      label: 'Survival',
      score: survScore,
      grade: scoreToGrade(survScore),
      elo: scoreToElo(survScore),
      raw: `${avgDeaths.toFixed(1)} D/g • ${avgKda.toFixed(2)} KDA`
    },
    {
      key: 'vision',
      label: 'Vision',
      score: visionScoreVal,
      grade: scoreToGrade(visionScoreVal),
      elo: scoreToElo(visionScoreVal),
      raw: `${avgVisMin.toFixed(2)} VS/m • ${avgPinks.toFixed(1)} Pink`
    },
    {
      key: 'objectives',
      label: 'Objectives',
      score: objScore,
      grade: scoreToGrade(objScore),
      elo: scoreToElo(objScore),
      raw: avgObjMin > 0 ? `${Math.round(avgObjMin)} Dmg/m` : 'Reload details'
    },
    {
      key: 'economy',
      label: 'Economy',
      score: econScore,
      grade: scoreToGrade(econScore),
      elo: scoreToElo(econScore),
      raw: avgGd15 !== null ? `${Math.round(avgGpm)} G/m • ${avgGd15 >= 0 ? '+' : ''}${Math.round(avgGd15)} GD@15` : `${Math.round(avgGpm)} G/m`
    }
  ];

  const overallScore = Math.round(categories.reduce((s, c) => s + c.score, 0) / categories.length);

  // Automatic Strengths & Weaknesses Badges (zero AI key needed)
  const badges = [];
  if ((isSupport && avgVisMin >= 2.1) || (!isSupport && avgVisMin >= 1.1)) {
    badges.push({ type: 'good', label: '👁️ Vision King', detail: `${avgVisMin.toFixed(2)} Vision/min` });
  }
  if (!isSupport && avgCsMin >= 7.2) {
    badges.push({ type: 'good', label: '🌾 CS Machine', detail: `${avgCsMin.toFixed(1)} CS/min` });
  }
  if (avgDeaths <= 3.6) {
    badges.push({ type: 'good', label: '🛡️ Safe Carry', detail: `Only ${avgDeaths.toFixed(1)} deaths/game` });
  }
  if (avgKp >= 62) {
    badges.push({ type: 'good', label: '🤝 Teamfight Anchor', detail: `${Math.round(avgKp)}% Kill Participation` });
  }
  if (objScore >= 72 && avgObjMin > 0) {
    badges.push({ type: 'good', label: '🐉 Objective Controller', detail: `${Math.round(avgObjMin)} Obj/Turret dmg/m` });
  }
  if (avgGd15 !== null && avgGd15 >= 400) {
    badges.push({ type: 'good', label: '⚔️ Strong Early Laner', detail: `+${Math.round(avgGd15)} GD@15 avg` });
  }
  if (avgDeaths >= 6.5) {
    badges.push({ type: 'bad', label: '💀 High Death Risk', detail: `${avgDeaths.toFixed(1)} deaths/game avg` });
  }
  if (avgPinks < 0.5) {
    badges.push({ type: 'warn', label: '💗 Low Control Wards', detail: `${avgPinks.toFixed(1)} Pink Wards/game` });
  }
  if (!isSupport && avgCsMin < 5.2) {
    badges.push({ type: 'bad', label: '📉 Low CS Pace', detail: `${avgCsMin.toFixed(1)} CS/min avg` });
  }
  if (avgGd15 !== null && avgGd15 <= -400) {
    badges.push({ type: 'bad', label: '⚠️ Weak Early Lane', detail: `${Math.round(avgGd15)} GD@15 avg` });
  }
  if (kpArr.length > 0 && avgKp < 38) {
    badges.push({ type: 'warn', label: '🔇 Low KP', detail: `${Math.round(avgKp)}% Kill Participation` });
  }

  return {
    sampleSize: pool.length,
    primaryRole,
    overallScore,
    overallGrade: scoreToGrade(overallScore),
    overallElo: scoreToElo(overallScore),
    winrate,
    categories,
    badges
  };
}

function computeMatchupHistory(matches = []) {
  const opps = new Map();
  let analyzed = 0;

  for (const m of Array.isArray(matches) ? matches : []) {
    if (!isRankedQueueMatch(m)) continue;
    const { me, enemyTeam } = findMyPlayerInScoreboard(m);
    if (!me || enemyTeam.length === 0) continue;
    analyzed++;
    const win = Boolean(m.win);

    for (const e of enemyTeam) {
      if (!e || !e.championName) continue;
      const key = String(e.championName).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!opps.has(key)) {
        opps.set(key, {
          championName: e.championName,
          championIcon: e.championIcon || '',
          games: 0,
          wins: 0,
          losses: 0,
          laneGames: 0,
          laneWins: 0
        });
      }
      const b = opps.get(key);
      b.games++;
      if (win) b.wins++;
      else b.losses++;
      if (me.role && e.role && me.role === e.role && me.role !== 'OTHER') {
        b.laneGames++;
        if (win) b.laneWins++;
      }
    }
  }

  const all = Array.from(opps.values())
    .map((o) => ({
      ...o,
      winrate: Math.round((o.wins / Math.max(1, o.games)) * 100),
      laneWinrate: o.laneGames > 0 ? Math.round((o.laneWins / o.laneGames) * 100) : null
    }))
    .sort((a, b) => b.games - a.games || a.championName.localeCompare(b.championName));

  const qualified = all.filter((o) => o.games >= 2);
  const toughest = [...qualified]
    .sort((a, b) => a.winrate - b.winrate || b.losses - a.losses)
    .slice(0, 6);
  const best = [...qualified]
    .sort((a, b) => b.winrate - a.winrate || b.wins - a.wins)
    .slice(0, 6);

  return {
    totalMatchesAnalyzed: analyzed,
    toughest,
    best,
    all
  };
}

function computeTiltAndSessionAnalysis(matches = []) {
  const sorted = (Array.isArray(matches) ? matches : [])
    .filter((m) => m && Number(m.gameCreation) > 0 && isRankedQueueMatch(m))
    .sort((a, b) => Number(a.gameCreation) - Number(b.gameCreation));

  if (sorted.length === 0) {
    return { totalGames: 0, sessionCount: 0, byGameNum: [], afterLoss: null, byTimeOfDay: [], verdict: null };
  }

  const SESSION_GAP_MS = 2 * 3600 * 1000;
  const INSTANT_REQUEUE_MS = 15 * 60 * 1000;

  const gameBuckets = {
    1: { label: 'Game 1', games: 0, wins: 0 },
    2: { label: 'Game 2', games: 0, wins: 0 },
    3: { label: 'Game 3', games: 0, wins: 0 },
    4: { label: 'Game 4', games: 0, wins: 0 },
    5: { label: 'Game 5+', games: 0, wins: 0 }
  };

  const timeBuckets = [
    { key: 'morning', label: 'Morning (06–12)', games: 0, wins: 0 },
    { key: 'afternoon', label: 'Afternoon (12–18)', games: 0, wins: 0 },
    { key: 'evening', label: 'Evening (18–24)', games: 0, wins: 0 },
    { key: 'night', label: 'Late Night (00–06)', games: 0, wins: 0 }
  ];

  const instantAfterLoss = { games: 0, wins: 0 };
  const breakAfterLoss = { games: 0, wins: 0 };

  let sessionCount = 0;
  let sessionGameIdx = 0;
  let prevEndTs = 0;
  let prevWin = null;

  for (const m of sorted) {
    const startTs = Number(m.gameCreation);
    const durMs = Math.max(0, (Number(m.gameDuration) || 1500) * 1000);
    const gap = prevEndTs > 0 ? startTs - prevEndTs : Infinity;

    if (gap > SESSION_GAP_MS) {
      sessionCount++;
      sessionGameIdx = 1;
    } else {
      sessionGameIdx++;
      if (prevWin === false) {
        if (gap <= INSTANT_REQUEUE_MS) {
          instantAfterLoss.games++;
          if (m.win) instantAfterLoss.wins++;
        } else {
          breakAfterLoss.games++;
          if (m.win) breakAfterLoss.wins++;
        }
      }
    }

    const gKey = Math.min(5, sessionGameIdx);
    gameBuckets[gKey].games++;
    if (m.win) gameBuckets[gKey].wins++;

    const hr = new Date(startTs).getHours();
    const tb = hr >= 6 && hr < 12 ? timeBuckets[0] : hr >= 12 && hr < 18 ? timeBuckets[1] : hr >= 18 ? timeBuckets[2] : timeBuckets[3];
    tb.games++;
    if (m.win) tb.wins++;

    prevEndTs = startTs + durMs;
    prevWin = Boolean(m.win);
  }

  const fmtBucket = (b) => ({
    ...b,
    losses: b.games - b.wins,
    winrate: b.games > 0 ? Math.round((b.wins / b.games) * 100) : 0
  });

  const byGameNum = Object.values(gameBuckets).map(fmtBucket);
  const byTimeOfDay = timeBuckets.map(fmtBucket);
  const afterLoss = {
    instant: { ...instantAfterLoss, losses: instantAfterLoss.games - instantAfterLoss.wins, winrate: instantAfterLoss.games > 0 ? Math.round((instantAfterLoss.wins / instantAfterLoss.games) * 100) : 0 },
    afterBreak: { ...breakAfterLoss, losses: breakAfterLoss.games - breakAfterLoss.wins, winrate: breakAfterLoss.games > 0 ? Math.round((breakAfterLoss.wins / breakAfterLoss.games) * 100) : 0 }
  };

  let verdict = {
    severity: 'good',
    title: 'Steady Session Performance',
    detail: 'No major tilt or fatigue drop-off detected across your saved sessions.'
  };
  if (afterLoss.instant.games >= 3 && afterLoss.afterBreak.games >= 2 && afterLoss.instant.winrate + 12 <= afterLoss.afterBreak.winrate) {
    verdict = {
      severity: 'bad',
      title: 'Instant-Requeue Tilt Detected',
      detail: `After a loss, instant requeues win ${afterLoss.instant.winrate}% vs ${afterLoss.afterBreak.winrate}% after a 15m+ break.`
    };
  } else if (byGameNum[0].games >= 3 && (byGameNum[3].games + byGameNum[4].games) >= 3) {
    const lateGames = byGameNum[3].games + byGameNum[4].games;
    const lateWins = byGameNum[3].wins + byGameNum[4].wins;
    const lateWr = Math.round((lateWins / lateGames) * 100);
    if (lateWr + 12 <= byGameNum[0].winrate) {
      verdict = {
        severity: 'warn',
        title: 'Fatigue Drop After Game 3',
        detail: `Game 1 averages ${byGameNum[0].winrate}% WR, dropping to ${lateWr}% WR in Games 4+. Consider shorter blocks.`
      };
    }
  }

  return {
    totalGames: sorted.length,
    sessionCount,
    byGameNum,
    afterLoss,
    byTimeOfDay,
    verdict
  };
}

function classifyMapZone(x, y) {
  const nx = Math.max(0, Math.min(1, Number(x) / 15000));
  const ny = Math.max(0, Math.min(1, Number(y) / 15000));
  if (nx < 0.24 && ny < 0.24) return 'Blue Base';
  if (nx > 0.76 && ny > 0.76) return 'Red Base';
  if (Math.abs((nx + ny) - 1) < 0.13) return 'River';
  if (Math.abs(nx - ny) < 0.1) return 'Mid Lane';
  if (nx < 0.19 || ny > 0.81) return 'Top Lane';
  if (ny < 0.19 || nx > 0.81) return 'Bot Lane';
  return nx + ny < 1 ? 'Blue Jungle' : 'Red Jungle';
}

function computeAggregateCombatHeatmap(matches = []) {
  const events = [];
  const deathZones = {};
  let matchesWithMapData = 0;
  let totalKills = 0;
  let totalDeaths = 0;
  let earlyDeaths = 0;

  for (const m of Array.isArray(matches) ? matches : []) {
    if (!isRankedQueueMatch(m)) continue;
    const list = Array.isArray(m?.combatEvents) ? m.combatEvents : [];
    if (list.length === 0) continue;
    matchesWithMapData++;
    for (const ev of list) {
      if (!ev || !Number.isFinite(ev.x) || !Number.isFinite(ev.y)) continue;
      const min = Number(ev.minute) || 0;
      const phase = min < 14 ? 'early' : min < 25 ? 'mid' : 'late';
      const zone = classifyMapZone(ev.x, ev.y);
      events.push({ x: ev.x, y: ev.y, minute: min, type: ev.type, phase, zone, gameId: m.gameId });
      if (ev.type === 'kill') totalKills++;
      if (ev.type === 'death') {
        totalDeaths++;
        if (phase === 'early') earlyDeaths++;
        deathZones[zone] = (deathZones[zone] || 0) + 1;
      }
    }
  }

  const zones = Object.entries(deathZones)
    .map(([zone, count]) => ({ zone, count, pct: totalDeaths > 0 ? Math.round((count / totalDeaths) * 100) : 0 }))
    .sort((a, b) => b.count - a.count);

  return {
    matchesWithMapData,
    totalKills,
    totalDeaths,
    earlyDeaths,
    topDeathZone: zones[0]?.zone || null,
    zones,
    events
  };
}

function computeHeadToHeadAndGoldSwing(match) {
  if (!match) return { laneDiffs: null, teamGoldSeries: [], maxLead: 0, maxDeficit: 0, swingAlert: null, h2hRows: [], me: null, opp: null };
  const frames = Array.isArray(match.minuteFrames) ? match.minuteFrames : [];
  const nearestFrame = (targetMin, maxDelta) => {
    if (!frames.length) return null;
    const f = frames.reduce((best, cur) => (Math.abs(cur.minute - targetMin) < Math.abs(best.minute - targetMin) ? cur : best), frames[0]);
    return f && Math.abs(f.minute - targetMin) <= maxDelta ? f : null;
  };
  const f10 = nearestFrame(10, 2);
  const f15 = nearestFrame(15, 2);
  const laneDiffs = match.laneDiffs || {
    csd10: Number.isFinite(f10?.csDiff) ? f10.csDiff : null,
    gd10: Number.isFinite(f10?.goldDiff) ? f10.goldDiff : null,
    csd15: Number.isFinite(f15?.csDiff) ? f15.csDiff : null,
    gd15: Number.isFinite(f15?.goldDiff) ? f15.goldDiff : null,
    xpd15: Number.isFinite(f15?.xpDiff) ? f15.xpDiff : null
  };

  const teamGoldSeries = frames
    .filter((f) => Number.isFinite(f.teamGoldDiff))
    .map((f) => ({ minute: f.minute, diff: Math.round(f.teamGoldDiff) }));

  let maxLead = 0;
  let maxLeadMin = 0;
  let maxDeficit = 0;
  let maxDeficitMin = 0;
  for (const pt of teamGoldSeries) {
    if (pt.diff > maxLead) { maxLead = pt.diff; maxLeadMin = pt.minute; }
    if (pt.diff < maxDeficit) { maxDeficit = pt.diff; maxDeficitMin = pt.minute; }
  }

  let swingAlert = null;
  if (!match.win && maxLead >= 2000) {
    swingAlert = { type: 'throw', label: `Lead Lost: +${(maxLead / 1000).toFixed(1)}k @${maxLeadMin}m` };
  } else if (match.win && maxDeficit <= -2000) {
    swingAlert = { type: 'comeback', label: `Comeback from ${(maxDeficit / 1000).toFixed(1)}k @${maxDeficitMin}m` };
  }

  const { me, opp } = findMyPlayerInScoreboard(match);
  const h2hRows = [];
  if (me && opp) {
    h2hRows.push(
      { label: 'Gold', me: Number(me.gold) || 0, opp: Number(opp.gold) || 0, fmt: 'k' },
      { label: 'CS', me: Number(me.cs) || 0, opp: Number(opp.cs) || 0, fmt: 'int' },
      { label: 'Damage', me: Number(me.dmg) || 0, opp: Number(opp.dmg) || 0, fmt: 'k' },
      { label: 'Vision', me: Number(me.visionScore) || 0, opp: Number(opp.visionScore) || 0, fmt: 'int' },
      { label: 'KP%', me: Number(me.kp) || 0, opp: Number(opp.kp) || 0, fmt: 'pct' },
      { label: 'Obj/Turret', me: (Number(me.dmgToObjectives) || 0) + (Number(me.dmgToTurrets) || 0), opp: (Number(opp.dmgToObjectives) || 0) + (Number(opp.dmgToTurrets) || 0), fmt: 'k' },
      { label: 'Level', me: Number(me.champLevel) || 1, opp: Number(opp.champLevel) || 1, fmt: 'int' }
    );
  }

  return { laneDiffs, teamGoldSeries, maxLead, maxDeficit, swingAlert, h2hRows, me, opp };
}

module.exports = {
  isRankedQueueMatch,
  computeRankScore,
  appendLpSnapshot,
  computeSessionStats,
  computeStackBenchmarks,
  computeDuoSynergy,
  computePlaystyleRadarAndBenchmarks,
  computeMatchupHistory,
  computeTiltAndSessionAnalysis,
  computeAggregateCombatHeatmap,
  computeHeadToHeadAndGoldSwing,
  classifyMapZone
};
