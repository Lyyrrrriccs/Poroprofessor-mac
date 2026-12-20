/**
 * PoroMac Objective Ward-Base Notifier
 * Pure JS (zero external dependencies).
 *
 * Calculates when the player should recall ("basen") to refresh wards and buy
 * Control Wards ahead of Dragon, Voidgrubs, Rift Herald, and Baron Nashor.
 */

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const WARD_SPOTS_BY_OBJ = {
  dragon: ['Dragon-Pit Eingang', 'Pixel-Busch (Bot)', 'Gegnerischer Dragon-Ramp'],
  baron: ['Baron/Herald-Pit Eingang', 'Pixel-Busch (Top)', 'Gegnerischer Baron-Ramp'],
  topPit: ['Baron/Herald-Pit Eingang', 'Pixel-Busch (Top)', 'River-Busch (Top)']
};

/**
 * Returns the most actionable objective recall/ward notification for the current
 * live Summoner's Rift game state, or null for ARAM/Arena.
 */
function computeObjectiveWardAlert({
  gameTime = 0,
  gameMode = 'CLASSIC',
  objectives = null,
  activePlayer = null
} = {}) {
  const mode = String(gameMode || 'CLASSIC').toUpperCase();
  if (mode === 'ARAM' || mode === 'CHERRY' || mode === 'ARENA') {
    return null;
  }
  if (!objectives || typeof objectives !== 'object') {
    return null;
  }

  const gt = Math.max(0, Number(gameTime) || 0);
  const candidates = [];

  if (objectives.dragon && typeof objectives.dragon === 'object') {
    const status = String(objectives.dragon.status || '').toUpperCase();
    const rem = Math.max(0, Math.ceil(Number(objectives.dragon.remainingSec) || 0));
    if (status === 'RESPAWNING' || status === 'ALIVE') {
      candidates.push({
        id: 'dragon',
        name: 'Dragon',
        icon: '🐉',
        status,
        remainingSec: status === 'ALIVE' ? 0 : rem,
        spawnAtSec: gt + (status === 'ALIVE' ? 0 : rem),
        wardSpots: WARD_SPOTS_BY_OBJ.dragon
      });
    }
  }

  if (objectives.topPit && typeof objectives.topPit === 'object') {
    const status = String(objectives.topPit.status || '').toUpperCase();
    const rem = Math.max(0, Math.ceil(Number(objectives.topPit.remainingSec) || 0));
    if (status === 'RESPAWNING' || status === 'ALIVE') {
      candidates.push({
        id: 'topPit',
        name: objectives.topPit.name || 'Voidgrubs',
        icon: objectives.topPit.icon || '🐛',
        status,
        remainingSec: status === 'ALIVE' ? 0 : rem,
        spawnAtSec: gt + (status === 'ALIVE' ? 0 : rem),
        wardSpots: WARD_SPOTS_BY_OBJ.topPit
      });
    }
  }

  if (objectives.baron && typeof objectives.baron === 'object') {
    const status = String(objectives.baron.status || '').toUpperCase();
    const rem = Math.max(0, Math.ceil(Number(objectives.baron.remainingSec) || 0));
    if ((gt >= 960 && status === 'RESPAWNING') || status === 'ALIVE') {
      candidates.push({
        id: 'baron',
        name: 'Baron Nashor',
        icon: '👾',
        status,
        remainingSec: status === 'ALIVE' ? 0 : rem,
        spawnAtSec: gt + (status === 'ALIVE' ? 0 : rem),
        wardSpots: WARD_SPOTS_BY_OBJ.baron
      });
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  // Pick the most urgent objective:
  // 1) Any objective spawning in 1..120s (soonest first)
  // 2) Else any ALIVE objective after 4:55 game time
  // 3) Else the soonest future objective (>120s)
  const upcomingSoon = candidates
    .filter((c) => c.status === 'RESPAWNING' && c.remainingSec > 0 && c.remainingSec <= 120)
    .sort((a, b) => a.remainingSec - b.remainingSec);

  const liveNow = candidates.filter((c) => c.status === 'ALIVE');
  const futureAll = candidates
    .filter((c) => c.status === 'RESPAWNING' && c.remainingSec > 120)
    .sort((a, b) => a.remainingSec - b.remainingSec);

  let chosen = null;
  if (upcomingSoon.length > 0) {
    chosen = upcomingSoon[0];
  } else if (liveNow.length > 0 && gt >= 295) {
    chosen = liveNow[0];
  } else if (futureAll.length > 0) {
    chosen = futureAll[0];
  } else if (liveNow.length > 0) {
    chosen = liveNow[0];
  } else {
    chosen = candidates[0];
  }

  const ap = activePlayer && typeof activePlayer === 'object' ? activePlayer : {};
  const isDead = Boolean(ap.isDead);
  const respawnTimer = Math.max(0, Math.ceil(Number(ap.respawnTimer) || 0));
  const hasControlWard = Boolean(ap.hasControlWard);
  const currentGold = Math.floor(Number(ap.currentGold) || 0);
  const rem = chosen.remainingSec;
  const spawnAtSec = Math.round(chosen.spawnAtSec);
  const roundedSpawnBucket = Math.round(spawnAtSec / 10) * 10;

  let phase = 'CALM';
  let severity = 'calm';
  let title = '';
  let detail = '';

  if (chosen.status === 'ALIVE' || rem <= 14) {
    phase = 'CONTEST_NOW';
    severity = 'live';
    title = `⚔️ ${chosen.name} ${chosen.status === 'ALIVE' ? 'LIVE' : 'SPAWNT GLEICH'}`;
    detail = 'Vision um den Pit halten & gegnerische Flanken kontrollieren.';
  } else if (rem <= 59) {
    phase = 'WARD_NOW';
    severity = 'ward';
    title = `👁️ JETZT WARDEN für ${chosen.name}`;
    detail = 'River, Pit-Eingang & gegnerische Jungle-Zugänge abdecken — Sweeper bereit halten!';
  } else if (rem <= 90) {
    phase = 'BASE_NOW';
    severity = 'base';
    title = `🏠 JETZT BASEN für ${chosen.name}`;
    if (isDead) {
      detail = `Nach Respawn (${respawnTimer}s) direkt Richtung ${chosen.name} warden!`;
    } else if (!hasControlWard && currentGold >= 75) {
      detail = `Recall starten → Wards auffüllen & 1–2 Control Wards (75g) kaufen (${currentGold}g frei).`;
    } else if (hasControlWard) {
      detail = 'Recall starten → Support-/Trinket-Wards auffüllen (Control Ward bereits im Inventar).';
    } else {
      detail = 'Recall starten → Wards auffüllen & rechtzeitig zum River laufen.';
    }
  } else if (rem <= 120) {
    phase = 'PREPARE_SOON';
    severity = 'info';
    title = `⏱️ Base vorbereiten für ${chosen.name}`;
    detail = `Wave auspushen — optimales Recall-Fenster startet in ~${rem - 90}s.`;
  } else {
    phase = 'CALM';
    severity = 'calm';
    title = `Nächstes Objective: ${chosen.name}`;
    detail = `Spawn in ${formatMMSS(rem)} • Optimales Base-Fenster bei ${formatMMSS(Math.max(0, spawnAtSec - 90))} Spielzeit.`;
  }

  return {
    objectiveId: chosen.id,
    objectiveName: chosen.name,
    objectiveIcon: chosen.icon,
    status: chosen.status,
    remainingSec: rem,
    spawnAtSec,
    baseAtSec: Math.max(0, spawnAtSec - 90),
    phase,
    severity,
    title,
    detail,
    wardSpots: chosen.wardSpots,
    hasControlWard,
    currentGold,
    isDead,
    alertKey: `${chosen.id}_${roundedSpawnBucket}_${phase}`,
    shouldChime: phase === 'BASE_NOW' || phase === 'WARD_NOW'
  };
}

module.exports = {
  computeObjectiveWardAlert,
  formatMMSS
};
