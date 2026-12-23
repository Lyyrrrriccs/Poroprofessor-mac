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
  BLUE_TRINKET: { label: 'Farsight Alteration (Blue)', short: 'Farsight', icon: '🔵' }
};

/**
 * Curated High-Elo Summoner's Rift ward spots (game-world coords 0..15000).
 * teamSide: 'BOTH' | 'BLUE' | 'RED' indicates which team's defensive side the spot sits on.
 */
const WARD_SPOTS = [
  // River & Objective Pits
  {
    id: 'bot_river_bush',
    name: 'Bot River Brush',
    x: 10580,
    y: 4450,
    zone: 'Bot River',
    teamSide: 'BOTH',
    roles: ['BOTTOM', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Standard bot gank & Drake vision. Covers the river entrance early.'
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
    tip: 'Ideal for Control Wards on Blue Side (or deep dive check for Red Side).'
  },
  {
    id: 'dragon_pit',
    name: 'Dragon Pit Entrance',
    x: 9850,
    y: 4450,
    zone: 'Dragon Pit',
    teamSide: 'BOTH',
    roles: ['UTILITY', 'JUNGLE', 'MIDDLE', 'BOTTOM'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Spots Dragon starts and enemy setups directly inside the pit.'
  },
  {
    id: 'bot_pixel_bush',
    name: 'Bot Pixel Brush',
    x: 8450,
    y: 6250,
    zone: 'River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'High-value pixel brush against mid roams, jungle pathing, and Drake rotations.'
  },
  {
    id: 'bot_lane_bush',
    name: 'Bot Lane Brush',
    x: 12950,
    y: 2750,
    zone: 'Bot Lane',
    teamSide: 'BOTH',
    roles: ['BOTTOM', 'UTILITY'],
    phases: ['early'],
    controlFriendly: false,
    objective: null,
    tip: 'Useful against lane ganks or engage supports camping brush.'
  },
  {
    id: 'top_river_bush',
    name: 'Top River Brush',
    x: 4350,
    y: 10550,
    zone: 'Top River',
    teamSide: 'BOTH',
    roles: ['TOP', 'JUNGLE', 'MIDDLE'],
    phases: ['early', 'mid'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Covers top ganks, Voidgrubs/Herald, and Baron approaches.'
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
    tip: 'Key spot for top Control Wards and spotting tower dives.'
  },
  {
    id: 'baron_pit',
    name: 'Baron/Herald Pit Entrance',
    x: 5050,
    y: 10450,
    zone: 'Baron Pit',
    teamSide: 'BOTH',
    roles: ['UTILITY', 'JUNGLE', 'TOP', 'MIDDLE'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Essential ahead of Voidgrubs, Herald, and Baron Nashor.'
  },
  {
    id: 'top_pixel_bush',
    name: 'Top Pixel Brush',
    x: 6500,
    y: 8650,
    zone: 'River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'UTILITY', 'JUNGLE', 'TOP'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'High-value pixel brush for jungle tracking and river control.'
  },
  {
    id: 'top_lane_bush',
    name: 'Top Lane Brush',
    x: 2050,
    y: 12250,
    zone: 'Top Lane',
    teamSide: 'BOTH',
    roles: ['TOP'],
    phases: ['early'],
    controlFriendly: false,
    objective: null,
    tip: 'Helps spot lane ganks and brush cheese in the top matchup.'
  },
  // Mid River / Banana Bushes
  {
    id: 'mid_top_river_bush',
    name: 'Mid Top River Brush',
    x: 6200,
    y: 8150,
    zone: 'Mid River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Protects mid from topside ganks and catches Baron rotations early.'
  },
  {
    id: 'mid_bot_river_bush',
    name: 'Mid Bot River Brush',
    x: 8650,
    y: 6750,
    zone: 'Mid River',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Reliably covers mid ganks from bot river and Drake paths.'
  },
  {
    id: 'mid_center',
    name: 'Mid Lane Center',
    x: 7450,
    y: 7450,
    zone: 'Mid Lane',
    teamSide: 'BOTH',
    roles: ['MIDDLE', 'UTILITY'],
    phases: ['mid', 'late'],
    controlFriendly: false,
    objective: null,
    tip: 'Shows wave push & which side the enemy mid laner rotates toward.'
  },
  // Blue-Side Jungle Spots
  {
    id: 'blue_raptor_entrance',
    name: 'Blue Raptor Entrance',
    x: 7050,
    y: 5400,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'DRAGON',
    tip: 'Top-tier deep vision: spots the jungler at Raptors, Red, and mid ganks.'
  },
  {
    id: 'blue_mid_raptor_bush',
    name: 'Blue Mid/Raptor Brush',
    x: 6550,
    y: 4700,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Safe Control Ward brush between mid and Blue-side Red Buff.'
  },
  {
    id: 'blue_red_bush',
    name: 'Blue Red/Krugs Brush',
    x: 7800,
    y: 4000,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['JUNGLE', 'UTILITY', 'BOTTOM'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Covers Red Buff access and flanks before Dragon fights.'
  },
  {
    id: 'blue_gromp_crossroad',
    name: 'Blue Buff / Gromp Crossroads',
    x: 3800,
    y: 7900,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['TOP', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'BARON',
    tip: 'Spots invades and topside jungler rotations very early.'
  },
  {
    id: 'blue_wolves_crossroad',
    name: 'Blue Wolves Crossroads',
    x: 4350,
    y: 6450,
    zone: 'Blue Jungle',
    teamSide: 'BLUE',
    roles: ['JUNGLE', 'UTILITY', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: false,
    objective: null,
    tip: 'Important defensive/invade crossroads in Blue-side top jungle.'
  },
  {
    id: 'blue_dragon_ramp',
    name: 'Blue Dragon Ramp',
    x: 9450,
    y: 5550,
    zone: 'Dragon Approach (Blue)',
    teamSide: 'BLUE',
    roles: ['UTILITY', 'JUNGLE', 'MIDDLE', 'BOTTOM'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Controls the short path between mid/Blue jungle and Dragon Pit.'
  },
  {
    id: 'blue_baron_ramp',
    name: 'Blue Baron Ramp',
    x: 3950,
    y: 9750,
    zone: 'Baron Approach (Blue)',
    teamSide: 'BLUE',
    roles: ['UTILITY', 'JUNGLE', 'TOP', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Prevents flanks & pick traps at the Blue-side entrance to Baron.'
  },
  // Red-Side Jungle Spots
  {
    id: 'red_raptor_entrance',
    name: 'Red Raptor Entrance',
    x: 7850,
    y: 9550,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'BARON',
    tip: 'Strong mid/jungle vision: tracks enemy Raptors & topside pathing.'
  },
  {
    id: 'red_mid_raptor_bush',
    name: 'Red Mid/Raptor Brush',
    x: 8350,
    y: 10200,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['MIDDLE', 'JUNGLE', 'UTILITY'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Defensive Control Ward brush securing Red-side mid transition.'
  },
  {
    id: 'red_red_bush',
    name: 'Red Red/Krugs Brush',
    x: 7100,
    y: 10950,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['JUNGLE', 'UTILITY', 'TOP'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Reliably covers Red Buff and Baron flanks from Red jungle.'
  },
  {
    id: 'red_gromp_crossroad',
    name: 'Red Blue-Buff / Gromp Crossroads',
    x: 11050,
    y: 7050,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['BOTTOM', 'UTILITY', 'JUNGLE'],
    phases: ['early', 'mid', 'late'],
    controlFriendly: false,
    objective: 'DRAGON',
    tip: 'Deep vision for Blue-side bot/supp: tracks the enemy jungler early.'
  },
  {
    id: 'red_wolves_crossroad',
    name: 'Red Wolves Crossroads',
    x: 10550,
    y: 8550,
    zone: 'Red Jungle',
    teamSide: 'RED',
    roles: ['JUNGLE', 'UTILITY', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: false,
    objective: null,
    tip: 'Covers rotations between mid, Red-side Blue Buff, and botside.'
  },
  {
    id: 'red_dragon_ramp',
    name: 'Red Dragon Ramp',
    x: 10950,
    y: 5150,
    zone: 'Dragon Approach (Red)',
    teamSide: 'RED',
    roles: ['UTILITY', 'JUNGLE', 'MIDDLE', 'BOTTOM'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'DRAGON',
    tip: 'Secures the Red-side ramp to Dragon Pit against picks & steals.'
  },
  {
    id: 'red_baron_ramp',
    name: 'Red Baron Ramp',
    x: 5450,
    y: 9350,
    zone: 'Baron Approach (Red)',
    teamSide: 'RED',
    roles: ['UTILITY', 'JUNGLE', 'TOP', 'MIDDLE'],
    phases: ['mid', 'late'],
    controlFriendly: true,
    objective: 'BARON',
    tip: 'Core Baron ramp vision for mid/late game fights.'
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
  if (dist(pos, ownFountain) < 3400) return 'Own Base';
  const enemyFountain = getFountain(Number(myTeamId) === 200 ? 100 : 200);
  if (dist(pos, enemyFountain) < 3400) return 'Enemy Base';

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
  return isBlueSide === ownIsBlue ? 'Own Jungle' : 'Enemy Jungle';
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
      positives.push(`Strong standard spot (${nearestSpot.spot.name})`);
      tags.push('Strong Spot');
    } else if (nearestSpot && nearestSpot.dist <= 1350) {
      score += 4;
    } else {
      score -= 10;
      issues.push('Exposed / unusual ward spot with weaker sightlines');
    }

    if (wardType === 'CONTROL_WARD' && nearestControlFriendly && nearestControlFriendly.dist <= 750) {
      score += 8;
      positives.push('Control Ward hard to clear in brush/choke');
      tags.push('Defensive Pink');
    }

    if (upcomingObj && dist(pos, upcomingObj.pit) <= 2800) {
      score += 12;
      positives.push(`Good objective vision before ${upcomingObj.label} (${formatMMSS(upcomingObj.timeSec)})`);
      tags.push(`${upcomingObj.label} Vision`);
    }

    if (nearbyFight) {
      score += 6;
      positives.push('Vision covered a fight shortly afterward');
      tags.push('Fight Vision');
    }

    if (inOwnBase) {
      score -= 34;
      issues.push('Ward placed in own base (little value in early/mid game)');
      tags.push('Base Ward');
    }
    if (duplicateNear) {
      score -= 22;
      issues.push(`Overlaps with ward #${prevWard.index} (${formatMMSS(prevWard.timeSec)}) in the same area`);
      tags.push('Overlapping');
    }
    if (upcomingObjectiveMissed) {
      score -= 20;
      issues.push(`${upcomingObj.label} fell at ${formatMMSS(upcomingObj.timeSec)} — too far from the pit`);
      tags.push(`${upcomingObj.label} Missed`);
    }
    if (diedShortlyAfter) {
      score -= 24;
      issues.push('Died shortly after warding (facecheck risk)');
      tags.push('Facecheck Death');
    }
    if (exposedControlWard) {
      score -= 16;
      issues.push('Control Ward too exposed and easy to clear');
      tags.push('Exposed Pink');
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

    // Build concrete English reason & tip
    let reason = '';
    let tip = '';
    if (rating === 'optimal') {
      reason = positives[0] || `Solid ward spot (${zoneName}).`;
      tip = nearGoodSpot
        ? nearestSpot.spot.tip
        : 'Timing and placement fit the game state well.';
    } else if (issues.length > 0) {
      reason = issues[0];
      if (betterSpotObj) {
        if (upcomingObjectiveMissed) {
          tip = `60–90s before ${upcomingObj.label}, prefer warding "${betterSpotObj.name}". ${betterSpotObj.tip}`;
        } else if (duplicateNear) {
          tip = `Spread your second ward over to "${betterSpotObj.name}" to open more map control.`;
        } else if (diedShortlyAfter) {
          tip = `Safer option without facechecking: "${betterSpotObj.name}" (or wait for team backup).`;
        } else if (inOwnBase) {
          tip = `Save the ward for river/jungle entrances like "${betterSpotObj.name}".`;
        } else if (exposedControlWard) {
          tip = `Tuck your Control Ward deeper into "${betterSpotObj.name}" so it stays up longer.`;
        } else {
          tip = `Better spot nearby: "${betterSpotObj.name}". ${betterSpotObj.tip}`;
        }
      } else {
        tip = 'Place your next ward tighter to jungle crossroads or objective entrances.';
      }
    } else {
      reason = `Decent, though "${betterSpotObj?.name || 'River/Choke'}" would have given more information.`;
      tip = betterSpotObj?.tip || 'Aim wards specifically at chokes and active objectives.';
    }

    if (rating !== 'optimal' && tags.length === 0) {
      tags.push(rating === 'ok' ? 'Optimizable' : 'Improvable');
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
    takeaways.push('No wards placed found in timeline.');
  } else {
    const facechecks = wards.filter((w) => w.tags.includes('Facecheck Death')).length;
    const missedObjs = wards.filter((w) => w.tags.some((t) => t.endsWith('Missed'))).length;
    const dupes = wards.filter((w) => w.tags.includes('Overlapping')).length;
    const baseWards = wards.filter((w) => w.tags.includes('Base Ward')).length;
    const openPinks = wards.filter((w) => w.tags.includes('Exposed Pink')).length;

    if (optimalCount / totalWards >= 0.6) {
      takeaways.push(`Strong placement: ${optimalCount} of ${totalWards} wards were on top-tier spots.`);
    }
    if (missedObjs > 0) {
      takeaways.push(`${missedObjs}× warded too far from Dragon/Baron/Herald ahead of spawn.`);
    }
    if (facechecks > 0) {
      takeaways.push(`${facechecks}× died shortly after warding — wait for team backup more often.`);
    }
    if (dupes > 0) {
      takeaways.push(`${dupes}× warded nearly the same spot back-to-back.`);
    }
    if (openPinks > 0) {
      takeaways.push(`${openPinks}× placed a Control Ward too openly instead of defensively in brush/chokes.`);
    }
    if (baseWards > 0) {
      takeaways.push(`${baseWards}× wasted a ward in own base.`);
    }
    if (controlWards === 0 && (durationSec || 0) >= 900) {
      takeaways.push('Zero Control Wards placed — 1–2 pinks per recall lock down objectives.');
    }
    if (takeaways.length === 0) {
      takeaways.push(`Average ward quality: ${avgScore}/100 (${optimalCount} optimal, ${okCount} OK, ${suboptimalCount} improvable).`);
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
