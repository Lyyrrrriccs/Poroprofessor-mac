/**
 * PoroMac Per-Ward Placement Analyzer
 * Pure JS (zero external dependencies).
 *
 * Evaluates every single ward placed by the player on Summoner's Rift using
 * Riot timeline data (WARD_PLACED events + participantFrames + event anchors)
 * and marks a concrete better ward spot whenever placement can be improved.
 */

const MAP_MAX = 15000;
const FOUNTAIN_BLUE = { x: 400, y: 400 };
const FOUNTAIN_RED = { x: 14400, y: 14400 };
const DRAGON_PIT = { x: 9866, y: 4414 };
const BARON_PIT = { x: 5007, y: 10471 };

const VALID_WARD_TYPES = new Set([
  'YELLOW_TRINKET',
  'SIGHT_WARD',
  'CONTROL_WARD',
  'BLUE_TRINKET'
]);

const WARD_TYPE_META = {
  YELLOW_TRINKET: { label: 'Stealth Ward (Trinket)', short: 'Trinket', icon: '🟡' },
  SIGHT_WARD: { label: 'Support Ward (Stealth)', short: 'Support Ward', icon: '🟢' },
  CONTROL_WARD: { label: 'Control Ward (Pink)', short: 'Control Ward', icon: '🩷' },
  BLUE_TRINKET: { label: 'Farsight Ward (Blau)', short: 'Farsight', icon: '🔵' }
};

/**
 * Curated High-Elo Summoner's Rift ward spots (game-world coords 0..15000).
 * teamSide: 'BOTH' | 'BLUE' | 'RED' indicates which team's defensive side the spot sits on.
 */
const WARD_SPOTS = [
  // River & Objective Pits
  {
    id: 'bot_river_bush',
    name: 'Bot River-Busch',
    x: 10580,
    y: 4450,
    zone: 'Bot River',
    teamSide: 'BOTH',
    roles: ['BOTTOM', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Standard Bot-Gank- & Drake-Vision. Deckt River-Zugang früh ab.'
  },
  {
    id: 'bot_tri_brush',
    name: 'Bot Tri-Brush',
    x: 10450,
    y: 3100,
    zone: 'Bot Jungle',
    teamSide: 'BLUE',
    roles: ['BOTTOM', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Perfekt für Control Wards auf Blue-Side (oder Deep-Dive-Check für Red-Side).'
  },
  {
    id: 'dragon_pit',
    name: 'Dragon-Pit Eingang',
    x: 9850,
    y: 4450,
    zone: 'Dragon Pit',
    teamSide: 'BOTH',
    roles: ['UTILITY', 'JUNGLE', 'MIDDLE', 'BOTTOM'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Zeigt Dragon-Starts und gegnerische Setups direkt im Pit.'
  },
  {
    id: 'bot_pixel_bush',
    name: 'Bot Pixel-Busch',
    x: 8450,
    y: 6250,
    zone: 'River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Starker Pixel-Busch gegen Mid-Roams, Jungle-Pathing und Drake-Rotationen.'
  },
  {
    id: 'bot_lane_bush',
    name: 'Bot Lane-Busch',
    x: 12950,
    y: 2750,
    zone: 'Bot Lane',
    teamSide: 'BOTH',
    roles: ['BOTTOM', 'UTILITY'],
    phases: ['early'],
    controlFriendly: false,
    objective: null,
    tip: 'Nützlich gegen Lane-Ganks oder Engage-Supports im Busch.'
  },
  {
    id: 'top_river_bush',
    name: 'Top River-Busch',
    x: 4350,
    y: 10550,
    zone: 'Top River',
    teamSide: 'BOTH',
    roles: ['TOP', 'JUNGLE', 'MIDDLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Deckt Top-Ganks, Voidgrubs/Herald und Baron-Annäherungen ab.'
  },
  {
    id: 'top_tri_brush',
    name: 'Top Tri-Brush',
    x: 4450,
    y: 11850,
    zone: 'Top Jungle',
    teamSide: 'RED',
    roles: ['TOP', 'JUNGLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Schlüsselsport für Top-Control-Wards und Schutz vor Tower-Dives.'
  },
  {
    id: 'baron_pit',
    name: 'Baron/Herald-Pit Eingang',
    x: 5050,
    y: 10450,
    zone: 'Baron Pit',
    teamSide: 'BOTH',
    roles: ['UTILITY', 'JUNGLE', 'TOP', 'MIDDLE'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Essentiell vor Voidgrubs, Herald und Baron Nashor.'
  },
  {
    id: 'top_pixel_bush',
    name: 'Top Pixel-Busch',
    x: 6500,
    y: 8650,
    zone: 'River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'UTILITY', 'JUNGLE', 'TOP'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Hochwertiger Pixel-Busch für Jungle-Tracking und River-Kontrolle.'
  },
  {
    id: 'top_lane_bush',
    name: 'Top Lane-Busch',
    x: 2050,
    y: 12250,
    zone: 'Top Lane',
    teamSide: 'BOTH',
    roles: ['TOP'],
    phases: ['early'],
    controlFriendly: false,
    objective: null,
    tip: 'Hilft gegen Lane-Ganks und Busch-Tricks im Top-Matchup.'
  },
  // Mid River / Banana Bushes
  {
    id: 'mid_top_river_bush',
    name: 'Mid Top River-Busch',
    x: 6200,
    y: 8150,
    zone: 'Mid River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Sichert Mid gegen Top-Side-Ganks und zeigt Baron-Rotationen früh.'
  },
  {
    id: 'mid_bot_river_bush',
    name: 'Mid Bot River-Busch',
    x: 8650,
    y: 6750,
    zone: 'Mid River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Deckt Mid-Ganks aus dem Bot-River und Drake-Wege zuverlässig ab.'
  },
  {
    id: 'mid_center',
    name: 'Mid Lane Zentrum',
    x: 7450,
    y: 7450,
    zone: 'Mid Lane',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'UTILITY'],
    phases: ['mid', 'late'],
    controlFriendly: false,
    objective: null,
    tip: 'Zeigt Wave-Push & Rotation des gegnerischen Midlaners.'
  },
  // Blue-Side Jungle Spots
  {
    id: 'blue_raptor_entrance',
    name: 'Blue Raptor-Eingang',
    x: 7050,
    y: 5400,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'DRAGON',
    tip: 'Top-Spot für Deep-Vision: zeigt Jungler bei Raptors, Red und Mid-Ganks.'
  },
  {
    id: 'blue_mid_raptor_bush',
    name: 'Blue Mid/Raptor-Busch',
    x: 6550,
    y: 4700,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Sicherer Control-Ward-Busch zwischen Mid und Blue-Red-Buff.'
  },
  {
    id: 'blue_red_bush',
    name: 'Blue Red/Krugs-Busch',
    x: 7800,
    y: 4000,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['JUNGLE', 'UTILITY', 'BOTTOM'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Deckt den Zugang zum Red-Buff und Flanken vor Dragon-Fights ab.'
  },
  {
    id: 'blue_gromp_crossroad',
    name: 'Blue-Buff / Gromp Kreuzung',
    x: 3800,
    y: 7900,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['TOP', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'BARON',
    tip: 'Zeigt Invades und Top-Side-Jungler-Rotationen extrem früh.'
  },
  {
    id: 'blue_wolves_crossroad',
    name: 'Blue Wolves Kreuzung',
    x: 4350,
    y: 6450,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['JUNGLE', 'UTILITY', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: false,
    objective: null,
    tip: 'Wichtige Defensiv-/Invade-Kreuzung im Blue-Side Top-Jungle.'
  },
  {
    id: 'blue_dragon_ramp',
    name: 'Blue Dragon-Ramp',
    x: 9450,
    y: 5550,
    zone: 'Dragon Zugang (Blue)',
    teamSide: 'BLUE',
    roles: ['UTILITY', 'JUNGLE', 'MIDDLE', 'BOTTOM'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Kontrolliert den kurzen Weg zwischen Mid/Blue-Jungle und Dragon Pit.'
  },
  {
    id: 'blue_baron_ramp',
    name: 'Blue Baron-Ramp',
    x: 3950,
    y: 9750,
    zone: 'Baron Zugang (Blue)',
    teamSide: 'BLUE',
    roles: ['UTILITY', 'JUNGLE', 'TOP', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Schützt vor Flanken & Pick-Fallen beim Blue-Side-Zugang zum Baron.'
  },
  // Red-Side Jungle Spots
  {
    id: 'red_raptor_entrance',
    name: 'Red Raptor-Eingang',
    x: 7850,
    y: 9550,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'BARON',
    tip: 'Starke Mid-/Jungle-Vision: fängt gegnerische Raptors & Top-Pathing ab.'
  },
  {
    id: 'red_mid_raptor_bush',
    name: 'Red Mid/Raptor-Busch',
    x: 8350,
    y: 10200,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Defensiver Control-Ward-Busch zum Absichern des Red-Side Mid-Übergangs.'
  },
  {
    id: 'red_red_bush',
    name: 'Red Red/Krugs-Busch',
    x: 7100,
    y: 10950,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['JUNGLE', 'UTILITY', 'TOP'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Deckt Red-Buff und Baron-Flanken aus dem Red-Jungle zuverlässig ab.'
  },
  {
    id: 'red_gromp_crossroad',
    name: 'Red Blue-Buff / Gromp Kreuzung',
    x: 11050,
    y: 7050,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['BOTTOM', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'DRAGON',
    tip: 'Deep-Vision für Blue-Side-Bot/Supp: trackt den gegnerischen Jungler früh.'
  },
  {
    id: 'red_wolves_crossroad',
    name: 'Red Wolves Kreuzung',
    x: 10550,
    y: 8550,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['JUNGLE', 'UTILITY', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: false,
    objective: null,
    tip: 'Deckt Rotationen zwischen Mid, Red-Blue-Buff und Bot-Side ab.'
  },
  {
    id: 'red_dragon_ramp',
    name: 'Red Dragon-Ramp',
    x: 10950,
    y: 5150,
    zone: 'Dragon Zugang (Red)',
    teamSide: 'RED',
    roles: ['UTILITY', 'JUNGLE', 'MIDDLE', 'BOTTOM'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Sichert den Red-Side-Aufgang zum Dragon Pit gegen Picks & Steals.'
  },
  {
    id: 'red_baron_ramp',
    name: 'Red Baron-Ramp',
    x: 5450,
    y: 9350,
    zone: 'Baron Zugang (Red)',
    teamSide: 'RED',
    roles: ['UTILITY', 'JUNGLE', 'TOP', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Zentrale Baron-Ramp-Vision für Mid-/Late-Game-Fights.'
  }
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function dist(a, b) {
  const dx = (a.x || 0) - (b.x || 0);
  const dy = (a.y || 0) - (b.y || 0);
  return Math.hypot(dx, dy);
}

function normX(x) {
  return Number(clamp((Number(x) || 0) / MAP_MAX, 0.02, 0.98).toFixed(4));
}

function normY(y) {
  return Number(clamp(1 - (Number(y) || 0) / MAP_MAX, 0.02, 0.98).toFixed(4));
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function getPhase(timeSec) {
  if (timeSec < 840) return 'early';
  if (timeSec < 1500) return 'mid';
  return 'late';
}

function getPhaseLabel(phase) {
  if (phase === 'early') return 'Early (0–14m)';
  if (phase === 'mid') return 'Mid (14–25m)';
  return 'Late (25m+)';
}

function getFountain(teamId) {
  return Number(teamId) === 200 ? FOUNTAIN_RED : FOUNTAIN_BLUE;
}

function isNearFountain(pos, teamId, radius = 2100) {
  if (!pos) return false;
  return dist(pos, getFountain(teamId)) <= radius;
}

function isValidPos(pos) {
  return (
    pos &&
    Number.isFinite(Number(pos.x)) &&
    Number.isFinite(Number(pos.y)) &&
    (Number(pos.x) > 0 || Number(pos.y) > 0)
  );
}

function resolveZoneName(pos, myTeamId, nearestSpot) {
  if (nearestSpot && nearestSpot.dist < 1150) {
    return nearestSpot.spot.name;
  }
  const ownFountain = getFountain(myTeamId);
  if (dist(pos, ownFountain) < 3400) return 'Eigene Base';
  const enemyFountain = getFountain(Number(myTeamId) === 200 ? 100 : 200);
  if (dist(pos, enemyFountain) < 3400) return 'Gegner-Base';

  const { x, y } = pos;
  // River diagonal runs approximately x + y ≈ 15000
  if (Math.abs(x + y - MAP_MAX) < 1750) {
    if (x < 6000) return 'Top River';
    if (x > 9000) return 'Bot River';
    return 'Mid River';
  }
  // Outer lanes
  if (x < 2600 && y > 6000) return 'Top Lane';
  if (y > 12400 && x < 9000) return 'Top Lane';
  if (x > 12400 && y < 9000) return 'Bot Lane';
  if (y < 2600 && x > 6000) return 'Bot Lane';
  if (Math.abs(x - y) < 1300) return 'Mid Lane';

  const isBlueSide = x + y < MAP_MAX;
  const ownIsBlue = Number(myTeamId) !== 200;
  return isBlueSide === ownIsBlue ? 'Eigener Jungle' : 'Gegner-Jungle';
}

function findNearestSpots(pos, filterFn = null) {
  const arr = [];
  for (const spot of WARD_SPOTS) {
    if (filterFn && !filterFn(spot)) continue;
    arr.push({ spot, dist: dist(pos, spot) });
  }
  arr.sort((a, b) => a.dist - b.dist);
  return arr;
}

/**
 * Reconstructs player position at `timeMs` from sorted anchors, protecting against
 * recall/death fountain discontinuities so a ward placed near an objective before
 * recalling or dying never gets interpolated into mid-lane or base.
 */
function resolveWardPosition(ev, timeMs, anchors, deathTimesMs, myTeamId) {
  if (isValidPos(ev.position)) {
    return {
      x: Math.round(Number(ev.position.x)),
      y: Math.round(Number(ev.position.y)),
      positionSource: 'exact'
    };
  }

  if (!anchors.length) {
    const f = getFountain(myTeamId);
    return { x: f.x, y: f.y, positionSource: 'timeline-estimated' };
  }

  let prev = null;
  let next = null;
  for (const a of anchors) {
    if (a.ts <= timeMs) {
      prev = a;
    } else {
      next = a;
      break;
    }
  }

  if (!prev) {
    return { x: Math.round(next.x), y: Math.round(next.y), positionSource: 'timeline-estimated' };
  }
  if (!next) {
    return { x: Math.round(prev.x), y: Math.round(prev.y), positionSource: 'timeline-estimated' };
  }

  const dt = Math.max(1, next.ts - prev.ts);
  const gapDist = dist(prev, next);
  const hasDeathBetween = deathTimesMs.some((dTs) => dTs >= prev.ts && dTs <= next.ts);
  const nextIsFountain = isNearFountain(next, myTeamId, 2100);
  const prevIsFountain = isNearFountain(prev, myTeamId, 2100);
  const dtToPrev = timeMs - prev.ts;
  const dtToNext = next.ts - timeMs;

  // Discontinuity guard: recall / death / sudden jump (>4200 units across frame gap)
  if (
    hasDeathBetween ||
    gapDist > 4200 ||
    (nextIsFountain && !prevIsFountain) ||
    (prevIsFountain && !nextIsFountain)
  ) {
    if (nextIsFountain && !prevIsFountain) {
      return { x: Math.round(prev.x), y: Math.round(prev.y), positionSource: 'timeline-estimated' };
    }
    if (prevIsFountain && !nextIsFountain) {
      return { x: Math.round(next.x), y: Math.round(next.y), positionSource: 'timeline-estimated' };
    }
    if (hasDeathBetween) {
      const deathTs = deathTimesMs.find((dTs) => dTs >= prev.ts && dTs <= next.ts);
      const chosen = timeMs <= deathTs ? prev : next;
      return { x: Math.round(chosen.x), y: Math.round(chosen.y), positionSource: 'timeline-estimated' };
    }
    const chosen = dtToPrev <= dtToNext ? prev : next;
    return { x: Math.round(chosen.x), y: Math.round(chosen.y), positionSource: 'timeline-estimated' };
  }

  const alpha = clamp((timeMs - prev.ts) / dt, 0, 1);
  return {
    x: Math.round(prev.x + (next.x - prev.x) * alpha),
    y: Math.round(prev.y + (next.y - prev.y) * alpha),
    positionSource: 'timeline-estimated'
  };
}

function getObjectiveLabel(monsterType) {
  if (monsterType === 'BARON_NASHOR') return 'Baron Nashor';
  if (monsterType === 'RIFTHERALD') return 'Rift Herald';
  if (monsterType === 'HORDE') return 'Voidgrubs';
  return 'Dragon';
}

function getObjectiveGroup(monsterType) {
  if (monsterType === 'DRAGON') return 'DRAGON';
  return 'BARON';
}

function getObjectivePit(group) {
  return group === 'DRAGON' ? DRAGON_PIT : BARON_PIT;
}

function formatSpot(spot) {
  if (!spot) return null;
  return {
    id: spot.id,
    name: spot.name,
    x: spot.x,
    y: spot.y,
    normX: normX(spot.x),
    normY: normY(spot.y),
    tip: spot.tip
  };
}

function pickBestSpot(pos, candidates, minDist = 600, maxDist = Infinity) {
  const valid = candidates.filter((c) => {
    const d = dist(pos, c.spot);
    return d >= minDist && d <= maxDist;
  });
  if (!valid.length) return null;
  return valid[0].spot;
}

function pickObjectiveSpot(pos, objGroup, myTeamId) {
  const ownSide = Number(myTeamId) === 200 ? 'RED' : 'BLUE';
  const PREFERRED_IDS =
    objGroup === 'DRAGON'
      ? ownSide === 'BLUE'
        ? ['blue_dragon_ramp', 'dragon_pit', 'bot_pixel_bush', 'bot_river_bush', 'bot_tri_brush']
        : ['red_dragon_ramp', 'dragon_pit', 'bot_river_bush', 'bot_pixel_bush']
      : ownSide === 'BLUE'
      ? ['blue_baron_ramp', 'baron_pit', 'top_pixel_bush', 'top_river_bush']
      : ['red_baron_ramp', 'baron_pit', 'top_river_bush', 'top_pixel_bush', 'top_tri_brush'];

  for (const id of PREFERRED_IDS) {
    const spot = WARD_SPOTS.find((s) => s.id === id);
    if (spot && dist(pos, spot) >= 600) return spot;
  }
  const objSpots = findNearestSpots(pos, (s) => s.objective === objGroup);
  return pickBestSpot(pos, objSpots, 600) || objSpots[0]?.spot || null;
}

function pickRolePhaseUpgradeSpot(pos, role, phase, myTeamId, wardType, minDist = 600) {
  const ownSide = Number(myTeamId) === 200 ? 'RED' : 'BLUE';
  const enemySide = ownSide === 'BLUE' ? 'RED' : 'BLUE';
  const roleUp = String(role || 'OTHER').toUpperCase();
  const isControl = wardType === 'CONTROL_WARD';

  const scored = WARD_SPOTS.map((spot) => {
    const d = dist(pos, spot);
    if (d < minDist) return null;
    let priority = 0;
    if (spot.roles.includes(roleUp)) priority += 35;
    if (spot.phases.includes(phase)) priority += 20;
    if (isControl && spot.controlFriendly) priority += 40;
    if (isControl && !spot.controlFriendly) priority -= 35;
    // Slight preference for own-side defensive spots for Control Wards & enemy Raptor/Buff for mid/supp/jungle
    if (isControl && (spot.teamSide === ownSide || spot.teamSide === 'BOTH')) priority += 18;
    if (!isControl && roleUp === 'MIDDLE' && spot.id === `${enemySide.toLowerCase()}_raptor_entrance`) {
      priority += 32;
    }
    if (phase === 'late' && spot.objective === 'BARON') priority += 18;
    if (phase === 'early' && (roleUp === 'BOTTOM' || roleUp === 'UTILITY') && spot.objective === 'DRAGON') {
      priority += 16;
    }
    // Balance closeness so arrow points to a genuinely relevant spot
    const distPenalty = Math.min(40, d / 260);
    return { spot, dist: d, priority: priority - distPenalty };
  }).filter(Boolean);

  scored.sort((a, b) => b.priority - a.priority);
  return scored[0]?.spot || null;
}

function computeGrade(avgScore) {
  if (avgScore >= 88) return 'S';
  if (avgScore >= 76) return 'A';
  if (avgScore >= 64) return 'B';
  if (avgScore >= 50) return 'C';
  return 'D';
}

const TRAP_CHAMPS = new Set(['teemo', 'jhin', 'shaco', 'nidalee', 'caitlyn']);

function normalizeWardType(rawType, { myRole = 'OTHER', hasSupportItem = false, championName = '' } = {}) {
  const t = String(rawType || '').toUpperCase();
  if (t === 'TEEMO_MUSHROOM') return null;
  if (t === 'VISION_WARD') return 'CONTROL_WARD';
  if (t === 'YELLOW_TRINKET_UPGRADE') return 'YELLOW_TRINKET';
  if (VALID_WARD_TYPES.has(t)) return t;
  if (t === 'UNDEFINED' || t === 'SIGHT_WARD') {
    const roleUp = String(myRole || '').toUpperCase();
    const champKey = String(championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (roleUp === 'UTILITY' || hasSupportItem || !TRAP_CHAMPS.has(champKey)) {
      return 'SIGHT_WARD';
    }
  }
  return null;
}

function analyzeMatchWards({
  timelineData,
  myParticipantId,
  myTeamId = 100,
  myRole = 'OTHER',
  gameMode = 'CLASSIC',
  queueId = 0,
  durationSec = 0,
  ddragonVersion = '16.22.1',
  hasSupportItem = false,
  championName = '',
  wardsPlacedStat = 0,
  timelineSource = 'lcu',
  hasRiotApiKey = false,
  timelineUpgradeError = null
} = {}) {
  const q = Number(queueId) || 0;
  const mode = String(gameMode || '').toUpperCase();
  if (q === 450 || mode === 'ARAM' || mode === 'CHERRY' || q === 1700) {
    return null;
  }
  if (!timelineData || !Array.isArray(timelineData.frames) || timelineData.frames.length === 0) {
    return null;
  }

  const myPid = Number(myParticipantId);
  const teamId = Number(myTeamId) === 200 ? 200 : 100;
  const ownSide = teamId === 200 ? 'RED' : 'BLUE';
  const roleUp = String(myRole || 'OTHER').toUpperCase();

  // 1. Collect sorted player position anchors, deaths, objectives, kills, and player's wards
  const anchors = [];
  const deathTimesMs = [];
  const objectiveEvents = [];
  const killEvents = [];
  const rawWards = [];
  let totalWardEventsAnyPlayer = 0;

  for (const frame of timelineData.frames) {
    const frameTs = Number(frame.timestamp) || 0;
    const pfMap = frame.participantFrames || {};
    const myPf = pfMap[String(myPid)] || pfMap[myPid];
    if (myPf && isValidPos(myPf.position)) {
      anchors.push({
        ts: frameTs,
        x: Number(myPf.position.x),
        y: Number(myPf.position.y),
        source: 'frame'
      });
    }

    for (const ev of frame.events || []) {
      const evTs = Number(ev.timestamp);
      const ts = Number.isFinite(evTs) ? evTs : frameTs;

      if (ev.type === 'CHAMPION_KILL') {
        const involvesMe =
          Number(ev.killerId) === myPid ||
          Number(ev.victimId) === myPid ||
          (Array.isArray(ev.assistingParticipantIds) && ev.assistingParticipantIds.map(Number).includes(myPid));
        if (Number(ev.victimId) === myPid) {
          deathTimesMs.push(ts);
        }
        if (involvesMe && isValidPos(ev.position)) {
          anchors.push({
            ts,
            x: Number(ev.position.x),
            y: Number(ev.position.y),
            source: 'event'
          });
        }
        if (isValidPos(ev.position)) {
          killEvents.push({ timeSec: Math.floor(ts / 1000), x: Number(ev.position.x), y: Number(ev.position.y) });
        }
      } else if (ev.type === 'ELITE_MONSTER_KILL') {
        const involvesMe =
          Number(ev.killerId) === myPid ||
          (Array.isArray(ev.assistingParticipantIds) && ev.assistingParticipantIds.map(Number).includes(myPid));
        if (involvesMe && isValidPos(ev.position)) {
          anchors.push({
            ts,
            x: Number(ev.position.x),
            y: Number(ev.position.y),
            source: 'event'
          });
        }
        const mType = String(ev.monsterType || 'DRAGON').toUpperCase();
        const group = getObjectiveGroup(mType);
        objectiveEvents.push({
          timeSec: Math.floor(ts / 1000),
          monsterType: mType,
          group,
          label: getObjectiveLabel(mType),
          pit: getObjectivePit(group)
        });
      } else if (ev.type === 'BUILDING_KILL') {
        const involvesMe =
          Number(ev.killerId) === myPid ||
          (Array.isArray(ev.assistingParticipantIds) && ev.assistingParticipantIds.map(Number).includes(myPid));
        if (involvesMe && isValidPos(ev.position)) {
          anchors.push({
            ts,
            x: Number(ev.position.x),
            y: Number(ev.position.y),
            source: 'event'
          });
        }
      } else if (ev.type === 'WARD_PLACED') {
        totalWardEventsAnyPlayer++;
        if (Number(ev.creatorId) === myPid) {
          const normalized = normalizeWardType(ev.wardType, { myRole: roleUp, hasSupportItem, championName });
          if (normalized) {
            rawWards.push({ ev, ts, wardType: normalized });
          }
        }
      }
    }
  }

  anchors.sort((a, b) => a.ts - b.ts);
  deathTimesMs.sort((a, b) => a - b);
  rawWards.sort((a, b) => a.ts - b.ts);

  // 2. Analyze every single ward
  const wards = [];
  let exactCount = 0;
  let estimatedCount = 0;
  let controlWards = 0;
  let stealthWards = 0;
  let blueWards = 0;

  for (let idx = 0; idx < rawWards.length; idx++) {
    const { ev, ts, wardType } = rawWards[idx];
    const timeSec = Math.floor(ts / 1000);
    const phase = getPhase(timeSec);
    const pos = resolveWardPosition(ev, ts, anchors, deathTimesMs, teamId);
    if (pos.positionSource === 'exact') exactCount++;
    else estimatedCount++;

    if (wardType === 'CONTROL_WARD') controlWards++;
    else if (wardType === 'BLUE_TRINKET') blueWards++;
    else stealthWards++;

    const nearestAll = findNearestSpots(pos);
    const nearestSpot = nearestAll[0] || null;
    const zoneName = resolveZoneName(pos, teamId, nearestSpot);

    const ownFountain = getFountain(teamId);
    const inOwnBase = dist(pos, ownFountain) < 3400 && timeSec < 1500;
    const nearGoodSpot = Boolean(nearestSpot && nearestSpot.dist <= 750);

    const prevWard = wards.length > 0 ? wards[wards.length - 1] : null;
    const duplicateNear = Boolean(
      prevWard &&
      timeSec - prevWard.timeSec <= 45 &&
      dist(pos, prevWard) < 1250
    );

    // Check upcoming major objective within next 120s
    const upcomingObj = objectiveEvents.find(
      (o) => o.timeSec > timeSec && o.timeSec <= timeSec + 120
    );
    const upcomingObjectiveMissed = Boolean(
      upcomingObj &&
      wardType !== 'BLUE_TRINKET' &&
      dist(pos, upcomingObj.pit) > 3000
    );

    const diedShortlyAfter = deathTimesMs.some(
      (dTs) => dTs >= ts && dTs <= ts + 20000
    );

    const nearbyFight = killEvents.some(
      (k) => k.timeSec >= timeSec && k.timeSec <= timeSec + 90 && dist(pos, k) <= 2800
    );

    const nearestControlFriendly = findNearestSpots(pos, (s) => s.controlFriendly)[0] || null;
    const exposedControlWard = Boolean(
      wardType === 'CONTROL_WARD' && (!nearestControlFriendly || nearestControlFriendly.dist > 750)
    );

    // Score calculation (15..100)
    let score = 66;
    const tags = [];
    const positives = [];
    const issues = [];

    if (nearGoodSpot) {
      score += 18;
      positives.push(`Starker Standard-Spot (${nearestSpot.spot.name})`);
      tags.push('Starker Spot');
    } else if (nearestSpot && nearestSpot.dist <= 1350) {
      score += 4;
    } else {
      score -= 10;
      issues.push('Offener / unüblicher Ward-Spot mit geringerer Sichtlinie');
    }

    if (wardType === 'CONTROL_WARD' && nearestControlFriendly && nearestControlFriendly.dist <= 750) {
      score += 8;
      positives.push('Control Ward schwer zu clearen im Busch/Choke');
      tags.push('Defensiver Pink');
    }

    if (upcomingObj && dist(pos, upcomingObj.pit) <= 2800) {
      score += 12;
      positives.push(`Gute Objective-Vision vor ${upcomingObj.label} (${formatMMSS(upcomingObj.timeSec)})`);
      tags.push(`${upcomingObj.label}-Vision`);
    }

    if (nearbyFight) {
      score += 6;
      positives.push('Vision deckte kurz danach einen Fight ab');
      tags.push('Fight-Vision');
    }

    if (inOwnBase) {
      score -= 34;
      issues.push('Ward in der eigenen Base platziert (im Early/Mid kaum Mehrwert)');
      tags.push('Base-Ward');
    }
    if (duplicateNear) {
      score -= 22;
      issues.push(`Überlappt mit Ward #${prevWard.index} (${formatMMSS(prevWard.timeSec)}) im selben Bereich`);
      tags.push('Doppelt/Überlappend');
    }
    if (upcomingObjectiveMissed) {
      score -= 20;
      issues.push(`${upcomingObj.label} fiel bei ${formatMMSS(upcomingObj.timeSec)} — zu weit vom Pit entfernt`);
      tags.push(`${upcomingObj.label} verpasst`);
    }
    if (diedShortlyAfter) {
      score -= 24;
      issues.push('Kurz nach dem Place gestorben (Facecheck-Risiko)');
      tags.push('Facecheck-Tod');
    }
    if (exposedControlWard) {
      score -= 16;
      issues.push('Control Ward steht zu offen und wird leicht gecleart');
      tags.push('Offener Pink');
    }

    score = Math.round(clamp(score, 15, 100));
    const rating = score >= 80 ? 'optimal' : score >= 58 ? 'ok' : 'suboptimal';

    // Determine better spot whenever rating !== 'optimal'
    let betterSpotObj = null;
    if (rating !== 'optimal') {
      let chosen = null;
      if (upcomingObjectiveMissed) {
        chosen = pickObjectiveSpot(pos, upcomingObj.group, teamId);
      } else if (duplicateNear) {
        const compCandidates = findNearestSpots(pos, (s) => {
          const d = dist(pos, s);
          return d >= 1300 && d <= 4200 && (!prevWard || dist(prevWard, s) >= 1300);
        });
        chosen = compCandidates[0]?.spot || null;
      } else if (diedShortlyAfter) {
        const saferCandidates = findNearestSpots(
          pos,
          (s) => s.teamSide === ownSide && s.controlFriendly
        );
        chosen = pickBestSpot(pos, saferCandidates, 600) || saferCandidates[0]?.spot || null;
      } else if (inOwnBase) {
        chosen = pickRolePhaseUpgradeSpot(pos, roleUp, phase, teamId, wardType, 1200);
      } else if (exposedControlWard) {
        const pinkCandidates = findNearestSpots(pos, (s) => s.controlFriendly);
        chosen = pickBestSpot(pos, pinkCandidates, 600) || pinkCandidates[0]?.spot || null;
      }

      if (!chosen) {
        chosen = pickRolePhaseUpgradeSpot(pos, roleUp, phase, teamId, wardType, 600);
      }
      if (!chosen) {
        chosen = pickBestSpot(pos, nearestAll, 600);
      }
      betterSpotObj = formatSpot(chosen);
    }

    // Build concrete German reason & tip
    let reason = '';
    let tip = '';
    if (rating === 'optimal') {
      reason = positives[0] || `Solider Ward-Spot (${zoneName}).`;
      tip = nearGoodSpot
        ? nearestSpot.spot.tip
        : 'Timing und Position haben gut zum Spielverlauf gepasst.';
    } else if (issues.length > 0) {
      reason = issues[0];
      if (betterSpotObj) {
        if (upcomingObjectiveMissed) {
          tip = `60–90 Sek. vor ${upcomingObj.label} lieber an „${betterSpotObj.name}“ warden. ${betterSpotObj.tip}`;
        } else if (duplicateNear) {
          tip = `Zweite Ward lieber versetzt an „${betterSpotObj.name}“ setzen, um mehr Map zu öffnen.`;
        } else if (diedShortlyAfter) {
          tip = `Sicherere Variante ohne Facecheck: „${betterSpotObj.name}“ (oder kurz mit dem Team warten).`;
        } else if (inOwnBase) {
          tip = `Spare den Ward für River-/Jungle-Eingänge wie „${betterSpotObj.name}“.`;
        } else if (exposedControlWard) {
          tip = `Control Ward tiefer in „${betterSpotObj.name}“ verstecken, damit er länger steht.`;
        } else {
          tip = `Besserer Spot in der Nähe: „${betterSpotObj.name}“. ${betterSpotObj.tip}`;
        }
      } else {
        tip = 'Nächsten Ward enger an Jungle-Kreuzungen oder Objective-Zugängen platzieren.';
      }
    } else {
      reason = `Brauchbar, aber bei „${betterSpotObj?.name || 'River/Choke'}“ hättest du mehr Info bekommen.`;
      tip = betterSpotObj?.tip || 'Richte Wards gezielt auf Chokes und aktive Objectives aus.';
    }

    if (rating !== 'optimal' && tags.length === 0) {
      tags.push(rating === 'ok' ? 'Optimierbar' : 'Verbesserbar');
    }

    const typeMeta = WARD_TYPE_META[wardType] || { label: wardType, short: wardType, icon: '🟡' };

    wards.push({
      index: idx + 1,
      timeSec,
      timeLabel: formatMMSS(timeSec),
      phase,
      phaseLabel: getPhaseLabel(phase),
      wardType,
      wardLabel: typeMeta.label,
      wardShort: typeMeta.short,
      wardIcon: typeMeta.icon,
      x: pos.x,
      y: pos.y,
      normX: normX(pos.x),
      normY: normY(pos.y),
      positionSource: pos.positionSource,
      zoneName,
      score,
      rating,
      reason,
      tip,
      tags,
      betterSpot: betterSpotObj
    });
  }

  const totalWards = wards.length;
  const optimalCount = wards.filter((w) => w.rating === 'optimal').length;
  const okCount = wards.filter((w) => w.rating === 'ok').length;
  const suboptimalCount = wards.filter((w) => w.rating === 'suboptimal').length;
  const avgScore = totalWards > 0
    ? Math.round(wards.reduce((acc, w) => acc + w.score, 0) / totalWards)
    : 0;
  const grade = totalWards > 0 ? computeGrade(avgScore) : '—';

  // Build 2–3 concise takeaways
  const takeaways = [];
  if (totalWards === 0) {
    takeaways.push('Keine platzierten Wards in der Timeline gefunden.');
  } else {
    const facechecks = wards.filter((w) => w.tags.includes('Facecheck-Tod')).length;
    const missedObjs = wards.filter((w) => w.tags.some((t) => t.endsWith('verpasst'))).length;
    const dupes = wards.filter((w) => w.tags.includes('Doppelt/Überlappend')).length;
    const baseWards = wards.filter((w) => w.tags.includes('Base-Ward')).length;
    const openPinks = wards.filter((w) => w.tags.includes('Offener Pink')).length;

    if (optimalCount / totalWards >= 0.6) {
      takeaways.push(`Starkes Placement: ${optimalCount} von ${totalWards} Wards standen auf Top-Spots.`);
    }
    if (missedObjs > 0) {
      takeaways.push(`${missedObjs}× vor Dragon/Baron/Herald zu weit vom Objective entfernt gewardet.`);
    }
    if (facechecks > 0) {
      takeaways.push(`${facechecks}× kurz nach dem Warden gestorben — häufiger auf Team-Backup achten.`);
    }
    if (dupes > 0) {
      takeaways.push(`${dupes}× kurz hintereinander fast den gleichen Spot gewardet.`);
    }
    if (openPinks > 0) {
      takeaways.push(`${openPinks}× Control Ward zu offen platziert statt defensiv in Büschen/Chokes.`);
    }
    if (baseWards > 0) {
      takeaways.push(`${baseWards}× Ward in der eigenen Base verschwendet.`);
    }
    if (controlWards === 0 && (durationSec || 0) >= 900) {
      takeaways.push('Kein einziger Control Ward gesetzt — 1–2 Pinks pro Back sichern Objectives.');
    }
    if (takeaways.length === 0) {
      takeaways.push(`Durchschnittliche Ward-Qualität: ${avgScore}/100 (${optimalCount} optimal, ${okCount} OK, ${suboptimalCount} verbesserbar).`);
    }
  }

  let missingWardEventsReason = null;
  if (totalWards === 0 && totalWardEventsAnyPlayer === 0 && Number(wardsPlacedStat) > 0) {
    if (timelineUpgradeError === 'riot_key_invalid') {
      missingWardEventsReason = 'riot_key_invalid';
    } else if (timelineUpgradeError === 'riot_rate_limited') {
      missingWardEventsReason = 'riot_rate_limited';
    } else if (!hasRiotApiKey) {
      missingWardEventsReason = 'lcu_stripped_needs_riot_key';
    } else {
      missingWardEventsReason = 'timeline_no_ward_events';
    }
  }

  return {
    mapUrl: `https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/map/map11.png`,
    myTeamId: teamId,
    myRole: roleUp,
    timelineSource,
    wardsPlacedStat: Number(wardsPlacedStat) || 0,
    missingWardEventsReason,
    positionSourceSummary:
      estimatedCount === 0 && exactCount > 0
        ? 'exact'
        : exactCount === 0 && estimatedCount > 0
        ? 'timeline-estimated'
        : 'mixed',
    summary: {
      totalWards,
      controlWards,
      stealthWards,
      blueWards,
      optimalCount,
      okCount,
      suboptimalCount,
      avgScore,
      grade,
      takeaways: takeaways.slice(0, 3)
    },
    wards
  };
}

module.exports = {
  analyzeMatchWards,
  WARD_SPOTS,
  MAP_MAX
};
