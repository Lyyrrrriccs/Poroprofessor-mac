/**
 * PoroMac Live Macro Coach
 * Pure JS (zero external dependencies), 100% Riot-compliant (Port 2999 read-only data).
 *
 * Provides:
 * 1. Contest vs. Cross-Map Trade decisions + Turret Plates (14:00) + Dragon Soul-Point
 * 2. Enemy Power-Spike Notifier (Level 6 Ult spikes & completed core/tactical items)
 * 3. Roam & Deep-Ward tempo windows (tailored for Support & Mid, tied to Wave-Timer)
 */

const PLATES_FALL_SEC = 840; // 14:00
const PLATES_URGENT_SEC = 690; // 11:30

// Season 2026 No-Leash Jungle Clear Profiles
const EARLY_GANK_JUNGLERS = new Set([
  'shaco', 'elise', 'leesin', 'jarvaniv', 'xinzhao', 'nunu', 'nunuwillump',
  'reksai', 'kindred', 'twitch', 'nidalee', 'pantheon', 'sylas', 'talon',
  'poppy', 'belveth', 'graves', 'rengar', 'khazix'
]);

const FAST_CLEAR_JUNGLERS = new Set([
  'lillia', 'karthus', 'zyra', 'brand', 'shyvana', 'fiddlesticks', 'udyr',
  'diana', 'hecarim', 'nocturne', 'viego', 'kayn', 'ivern', 'morgana',
  'zed', 'masteryi', 'evelynn', 'rumble', 'gwen'
]);

const LV6_GANK_JUNGLERS = new Set([
  'nocturne', 'evelynn', 'vi', 'fiddlesticks', 'amumu', 'hecarim', 'briar',
  'malphite', 'diana', 'skarner', 'rengar', 'warwick', 'sejuani', 'zac',
  'jarvaniv', 'wukong', 'shyvana', 'karthus'
]);

const HIGH_IMPACT_ULT_CHAMPS = new Set([
  'nocturne', 'shen', 'karthus', 'twistedfate', 'pantheon', 'galio',
  'malphite', 'amumu', 'nautilus', 'leona', 'pyke', 'evelynn', 'vi',
  'zed', 'ahri', 'orianna', 'ashe', 'blitzcrank', 'rell', 'rakan',
  'hecarim', 'fiddlesticks', 'diana', 'jarvaniv', 'syndra', 'lux',
  'mordekaiser', 'kassadin', 'kayle', 'vex', 'briar', 'alistar',
  'braum', 'bard', 'seraphine', 'sona', 'lissandra', 'neeko',
  'wukong', 'kennen', 'rumble', 'skarner', 'sejuani', 'warwick',
  'yone', 'akali', 'fizz', 'talon', 'rengar', 'khazix'
]);

const TACTICAL_ITEMS = {
  3157: { tag: 'STASIS', icon: '⏳', label: "Zhonya's", severity: 'danger' },
  3026: { tag: 'REVIVE', icon: '🪽', label: 'GA', severity: 'danger' },
  3140: { tag: 'CLEANSE', icon: '💎', label: 'QSS', severity: 'warn' },
  3139: { tag: 'CLEANSE', icon: '💎', label: 'Mercurial', severity: 'warn' },
  3102: { tag: 'SHIELD', icon: '🛡️', label: "Banshee's", severity: 'warn' },
  3814: { tag: 'SHIELD', icon: '🛡️', label: 'Edge of Night', severity: 'warn' },
  3041: { tag: 'SNOWBALL', icon: '📖', label: "Mejai's", severity: 'danger' },
  3123: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' },
  3916: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' },
  3076: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' },
  3033: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' },
  3165: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' },
  3075: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' },
  6609: { tag: 'ANTI_HEAL', icon: '🩸', label: 'Anti-Heal', severity: 'warn' }
};

const EXCLUDED_CORE_IDS = new Set([
  // Boots
  1001, 3006, 3009, 3020, 3047, 3111, 3158,
  3170, 3171, 3172, 3173, 3174, 3175, 3176,
  // Trinkets
  3340, 3363, 3364,
  // Consumables / Wards
  2003, 2031, 2055, 2138, 2139, 2140
]);

const ROLE_SHORT = {
  TOP: 'TOP',
  JUNGLE: 'JGL',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP'
};

const SEVERITY_RANK = {
  danger: 0,
  warn: 1,
  info: 2,
  neutral: 3
};

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function normChampKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isExcludedItemId(id) {
  if (!id || id <= 0) return true;
  if (EXCLUDED_CORE_IDS.has(id)) return true;
  if (id >= 3850 && id <= 3877) return true; // Support quest items
  return false;
}

function isCompletedCoreItem(item) {
  if (!item) return false;
  const id = Number(item.id || item.itemID || 0);
  if (isExcludedItemId(id)) return false;
  const cost = Number(item.cost ?? item.price ?? 0);
  return cost >= 2200 || item.type === 'core';
}

function computePlatesAndSoul({ gameTime = 0, myTeamKey = 'ORDER', objectives = {} } = {}) {
  const gt = Math.max(0, Number(gameTime) || 0);
  const allyKey = myTeamKey === 'CHAOS' ? 'CHAOS' : 'ORDER';
  const enemyKey = allyKey === 'ORDER' ? 'CHAOS' : 'ORDER';

  const activePlates = gt < PLATES_FALL_SEC;
  const remainingSec = activePlates ? Math.ceil(PLATES_FALL_SEC - gt) : 0;
  const urgent = activePlates && gt >= PLATES_URGENT_SEC;
  const plates = {
    active: activePlates,
    remainingSec,
    urgent,
    label: activePlates ? `🏰 Plates ${fmtMMSS(remainingSec)}` : null
  };

  const dk = objectives?.dragonKills || { ORDER: 0, CHAOS: 0 };
  const myDragons = Number(dk[allyKey]) || 0;
  const enemyDragons = Number(dk[enemyKey]) || 0;

  let state = 'NORMAL';
  let badge = null;
  let severity = 'neutral';

  if (myDragons >= 4 || enemyDragons >= 4) {
    state = 'ELDER';
    badge = '🔥 ELDER DRAGON';
    severity = 'danger';
  } else if (myDragons === 3 && enemyDragons === 3) {
    state = 'BOTH_SOUL_POINT';
    badge = '🔥 DOUBLE SOUL POINT (3-3)';
    severity = 'danger';
  } else if (myDragons === 3) {
    state = 'MY_SOUL_POINT';
    badge = '🐉 YOUR SOUL POINT';
    severity = 'good';
  } else if (enemyDragons === 3) {
    state = 'ENEMY_SOUL_POINT';
    badge = '🚨 ENEMY SOUL POINT';
    severity = 'danger';
  }

  const soulStatus = {
    myDragons,
    enemyDragons,
    state,
    badge,
    severity
  };

  return { plates, soulStatus };
}

function getDragonDisplayName(soulStatus) {
  if (!soulStatus) return 'Dragon';
  if (soulStatus.state === 'ELDER') return 'Elder Dragon';
  if (String(soulStatus.state).includes('SOUL_POINT')) return 'Soul-Dragon';
  return 'Dragon';
}

function selectTargetObjective({ objectives = {}, soulStatus } = {}) {
  const candidates = [];
  const addCandidate = (key, label, priority, raw) => {
    if (!raw) return;
    const status = String(raw.status || '').toUpperCase();
    if (status === 'SLAIN' || status === 'DESPAWNED' || !status) return;
    const remainingSec = Math.max(0, Math.ceil(Number(raw.remainingSec) || 0));
    candidates.push({ key, label, priority, status, remainingSec });
  };

  addCandidate('baron', 'Baron', 1, objectives.baron);
  addCandidate('dragon', getDragonDisplayName(soulStatus), 2, objectives.dragon);
  addCandidate('topPit', objectives.topPit?.name || 'Voidgrubs', 3, objectives.topPit);

  const alive = candidates.filter((c) => c.status === 'ALIVE').sort((a, b) => a.priority - b.priority);
  const soon = candidates
    .filter((c) => c.status === 'RESPAWNING' && c.remainingSec <= 90)
    .sort((a, b) => a.remainingSec - b.remainingSec || a.priority - b.priority);
  const allUpcoming = candidates
    .filter((c) => c.status === 'RESPAWNING')
    .sort((a, b) => a.remainingSec - b.remainingSec || a.priority - b.priority);

  return {
    targetObj: alive[0] || soon[0] || null,
    nextUpcoming: allUpcoming[0] || null
  };
}

function getCrossMapTarget(targetKey, gameTime) {
  if (targetKey === 'dragon') {
    return gameTime < PLATES_FALL_SEC
      ? 'Top Tower / Plates / Voidgrubs'
      : 'Top Tower / Enemy Top Jungle / Baron Setup';
  }
  return 'Bot Tower / Dragon / Enemy Bot Jungle';
}

function computeObjectiveDecision({
  gameTime = 0,
  myTeamKey = 'ORDER',
  allies = [],
  enemies = [],
  objectives = {},
  plates = null,
  soulStatus = null
} = {}) {
  const gt = Math.max(0, Number(gameTime) || 0);
  const resolved = (!plates || !soulStatus)
    ? computePlatesAndSoul({ gameTime: gt, myTeamKey, objectives })
    : { plates, soulStatus };
  const pInfo = resolved.plates;
  const sInfo = resolved.soulStatus;

  const alliesList = Array.isArray(allies) ? allies : [];
  const enemiesList = Array.isArray(enemies) ? enemies : [];
  const alliesAlive = alliesList.length ? alliesList.filter((p) => !p.isDead).length : 5;
  const enemiesAlive = enemiesList.length ? enemiesList.filter((p) => !p.isDead).length : 5;

  const allyJgl = alliesList.find((p) => String(p.position || '').toUpperCase() === 'JUNGLE') || null;
  const enemyJgl = enemiesList.find((p) => String(p.position || '').toUpperCase() === 'JUNGLE') || null;
  const allyJglDead = Boolean(allyJgl && allyJgl.isDead);
  const allyJglRespawn = allyJglDead ? Math.ceil(Number(allyJgl.respawnTimer) || 0) : 0;
  const enemyJglDead = Boolean(enemyJgl && enemyJgl.isDead);
  const enemyJglRespawn = enemyJglDead ? Math.ceil(Number(enemyJgl.respawnTimer) || 0) : 0;

  const diff = alliesAlive - enemiesAlive;
  const { targetObj, nextUpcoming } = selectTargetObjective({ objectives, soulStatus: sInfo });
  const objLabel = targetObj ? targetObj.label : null;
  const crossMapTarget = getCrossMapTarget(targetObj ? targetObj.key : 'dragon', gt);
  const objActiveOrSoon = Boolean(targetObj && (targetObj.status === 'ALIVE' || targetObj.remainingSec <= 45));

  let action = 'EVEN';
  let severity = 'even';
  let title = '';
  let detail = '';

  // FORCE checks
  if (enemyJglDead && enemyJglRespawn >= 10 && diff >= 0 && (targetObj || gt >= 270)) {
    action = 'FORCE';
    severity = 'force';
    title = `✅ FREE ${objLabel || 'OBJECTIVE'} — Enemy JGL dead (${enemyJglRespawn}s)`;
    detail = targetObj
      ? `${alliesAlive}v${enemiesAlive} with no enemy Smite — set up now & secure ${objLabel}!`
      : `${alliesAlive}v${enemiesAlive} with no enemy Smite — invade enemy jungle or force objective/tower!`;
  } else if (diff >= 2) {
    action = 'FORCE';
    severity = 'force';
    title = `✅ ${alliesAlive}v${enemiesAlive} NUMBERS ADVANTAGE — FORCE ${objLabel || 'Objective / Tower'}!`;
    detail = objLabel
      ? `Clear numbers advantage — crash waves & force ${objLabel} before enemies respawn.`
      : 'Clear numbers advantage — force a tower, plates, or enemy jungle now!';
  } else if (diff === 1 && !allyJglDead && objActiveOrSoon) {
    action = 'FORCE';
    severity = 'force';
    title = `✅ ${alliesAlive}v${enemiesAlive} ADVANTAGE — control ${objLabel}`;
    detail = targetObj.status === 'ALIVE'
      ? `${objLabel} is live — zone the pit, dominate vision & wait for the turn.`
      : `${objLabel} spawns in ${fmtMMSS(targetObj.remainingSec)} — lock down pit & entrances.`;
  }
  // TRADE checks
  else if (diff <= -2) {
    action = 'TRADE';
    severity = 'trade';
    title = `🔄 ${alliesAlive}v${enemiesAlive} OUTNUMBERED — DO NOT contest!`;
    detail = `Trade cross-map: ${crossMapTarget}.`;
  } else if (allyJglDead && allyJglRespawn >= 12 && diff <= 0 && objActiveOrSoon) {
    action = 'TRADE';
    severity = 'trade';
    title = `🔄 Ally JGL dead (${allyJglRespawn}s) — trade cross-map!`;
    detail = `Don't flip a 50/50 without Smite → ${crossMapTarget}.`;
  } else if (diff === -1 && objActiveOrSoon) {
    if (sInfo.state === 'ENEMY_SOUL_POINT' || sInfo.state === 'ELDER') {
      action = 'TRADE';
      severity = 'trade';
      title = `⚠️ ${alliesAlive}v${enemiesAlive} — Careful (Enemy Soul/Elder!)`;
      detail = 'Avoid a hard 4v5 engage — play for poke, a catch, or a Smite steal.';
    } else {
      action = 'TRADE';
      severity = 'trade';
      title = `🔄 ${alliesAlive}v${enemiesAlive} Down One — trade cross-map!`;
      detail = `Give up ${objLabel} & pressure the opposite side: ${crossMapTarget}.`;
    }
  }
  // EVEN checks
  else {
    action = 'EVEN';
    severity = 'even';
    if (targetObj) {
      title = `⚖️ ${alliesAlive}v${enemiesAlive} at ${objLabel}`;
      detail = targetObj.status === 'ALIVE'
        ? `${objLabel} live — push mid wave & ward, only fight with prio or a pick.`
        : `${objLabel} in ${fmtMMSS(targetObj.remainingSec)} — secure mid prio & deep wards first.`;
    } else if (pInfo.urgent) {
      title = `🏰 Turret plates fall in ${fmtMMSS(pInfo.remainingSec)}`;
      detail = 'Crash waves before 14:00 & grab the last plates!';
    } else {
      title = `⚖️ ${alliesAlive}v${enemiesAlive} — hold tempo & wave prio`;
      detail = nextUpcoming
        ? `Next Objective: ${nextUpcoming.label} in ${fmtMMSS(nextUpcoming.remainingSec)}.`
        : 'Farm cleanly, maintain vision & look for picks.';
    }
  }

  return {
    action,
    severity,
    title,
    detail,
    alliesAlive,
    enemiesAlive,
    allyJglDead,
    enemyJglDead,
    targetObjective: objLabel,
    crossMapTarget
  };
}

function computeEnemySpikes({ gameTime = 0, allies = [], enemies = [], activePlayer = null } = {}) {
  const gt = Math.max(0, Number(gameTime) || 0);
  const myPos = String(activePlayer?.position || '').toUpperCase();
  const myLevel = Number(activePlayer?.level) || 1;

  let myItems = Array.isArray(activePlayer?.items) ? activePlayer.items : null;
  if (!myItems) {
    const meAlly = (Array.isArray(allies) ? allies : []).find(
      (p) =>
        (activePlayer?.championName && p.championName === activePlayer.championName) ||
        (myPos && myPos !== 'NONE' && String(p.position || '').toUpperCase() === myPos)
    );
    myItems = Array.isArray(meAlly?.items) ? meAlly.items : [];
  }
  const myCompletedCount = myItems.filter(isCompletedCoreItem).length;

  const lv6Spikes = [];
  const itemSpikes = [];
  const enemyList = Array.isArray(enemies) ? enemies : [];

  for (const enemy of enemyList) {
    if (!enemy) continue;
    const champ = enemy.championName || 'Enemy';
    const ePos = String(enemy.position || '').toUpperCase();
    const roleTag = ROLE_SHORT[ePos] || '';
    const isLaneOpp = Boolean(myPos && myPos !== 'NONE' && ePos === myPos);
    const eLevel = Number(enemy.level) || 1;

    // Level 6 Ult Spike detection (relevant up to 18:00 or while player is < Lv.6)
    if ((gt <= 1080 || myLevel < 6) && eLevel >= 6 && (eLevel <= 7 || myLevel < 6)) {
      const isHighImpactUlt = HIGH_IMPACT_ULT_CHAMPS.has(normChampKey(champ));
      const isLevelAdvantage = eLevel >= 6 && myLevel < 6;
      const severity = (isLevelAdvantage || isHighImpactUlt) ? 'danger' : 'warn';
      const label = isLevelAdvantage
        ? `⚠️ ${champ} Lv.${eLevel} (you Lv.${myLevel})`
        : isHighImpactUlt
          ? `⚠️ ${champ} Lv.${eLevel} Ult`
          : `${champ} Lv.${eLevel}`;
      lv6Spikes.push({
        key: `lv6_${champ}`,
        type: 'LV6',
        championName: champ,
        role: ePos,
        roleTag,
        level: eLevel,
        isLaneOpp,
        isHighImpactUlt,
        isLevelAdvantage,
        label,
        severity
      });
    }

    // Tactical & Completed Core Items
    const eItems = Array.isArray(enemy.items) ? enemy.items : [];
    const seenAntiHeal = new Set();
    const emittedTacticalNames = new Set();
    const completedItems = [];

    for (const item of eItems) {
      if (!item) continue;
      const id = Number(item.id || item.itemID || 0);
      if (isCompletedCoreItem(item)) {
        completedItems.push(item);
      }
      const tac = TACTICAL_ITEMS[id];
      if (tac) {
        if (tac.tag === 'ANTI_HEAL') {
          if (seenAntiHeal.has(champ)) continue;
          seenAntiHeal.add(champ);
        }
        if (item.name) emittedTacticalNames.add(String(item.name).toLowerCase());
        emittedTacticalNames.add(tac.label.toLowerCase());
        itemSpikes.push({
          key: `tac_${champ}_${tac.tag}_${id}`,
          type: 'TACTICAL',
          tag: tac.tag,
          championName: champ,
          role: ePos,
          roleTag,
          isLaneOpp,
          itemId: id,
          label: `${tac.icon} ${champ}: ${tac.label}`,
          severity: tac.severity
        });
      }
    }

    if (completedItems.length >= 1) {
      const itemDiff = completedItems.length - myCompletedCount;
      const latestItem = completedItems[completedItems.length - 1];
      const latestName = latestItem?.name || 'Core Item';
      const lowerLatest = String(latestName).toLowerCase();
      const dupWithSingleTactical = completedItems.length === 1 && (
        emittedTacticalNames.has(lowerLatest) ||
        Array.from(emittedTacticalNames).some((t) => t.length >= 3 && lowerLatest.includes(t))
      );

      if (!dupWithSingleTactical || itemDiff > 0) {
        const prefix = itemDiff > 0 ? '⚔️ ' : '🧩 ';
        const diffSuffix = itemDiff > 0 ? ` (+${itemDiff} Item)` : '';
        itemSpikes.push({
          key: `core_${champ}_${completedItems.length}`,
          type: 'CORE',
          championName: champ,
          role: ePos,
          roleTag,
          isLaneOpp,
          completedCount: completedItems.length,
          itemDiff,
          latestItemName: latestName,
          label: `${prefix}${champ}: ${completedItems.length} Item${completedItems.length > 1 ? 's' : ''}${diffSuffix} (${latestName})`,
          severity: itemDiff > 0 ? 'danger' : 'info'
        });
      }
    }
  }

  const sortSpikes = (a, b) => {
    const sDiff = (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3);
    if (sDiff !== 0) return sDiff;
    if (a.isLaneOpp !== b.isLaneOpp) return a.isLaneOpp ? -1 : 1;
    return String(a.championName).localeCompare(String(b.championName));
  };

  const alerts = [...lv6Spikes, ...itemSpikes].sort(sortSpikes).slice(0, 8);

  return {
    myCompletedCount,
    lv6Spikes: lv6Spikes.sort(sortSpikes),
    itemSpikes: itemSpikes.sort(sortSpikes),
    alerts
  };
}

function getRoamTip(pos, state, windowSec) {
  if (state === 'STAY') {
    if (pos === 'UTILITY') return 'Cannon wave active — stay with ADC (dive/engage risk)!';
    if (pos === 'MIDDLE') return 'Cannon wave active — secure cannon & crash first!';
    return 'Cannon wave active — clear it first, then rotate.';
  }
  if (state === 'OPEN') {
    if (pos === 'UTILITY') return 'Roam mid, deep ward pixel brush or enemy jungle!';
    if (pos === 'MIDDLE') return 'Deep ward river/raptors or roam bot/top!';
    if (pos === 'BOTTOM') return 'Recall or drop a quick river/drake ward.';
    if (pos === 'TOP') return 'Ward enemy jungle/grubs or hover mid.';
    return 'Use your tempo: set up objective or invade an enemy camp.';
  }
  if (state === 'SHORT') {
    if (pos === 'UTILITY') return 'Quick ward on river/tri-brush or enemy buff.';
    if (pos === 'MIDDLE') return 'Drop a raptor ward or hover a side lane.';
    return 'Brief tempo window for a river ward or jungle assist.';
  }
  // RETURN
  if (pos === 'UTILITY') return `Return bot in ${windowSec}s — don't leave ADC 1v2!`;
  if (pos === 'MIDDLE') return `Return mid in ${windowSec}s — or you'll lose wave/XP!`;
  return `Return to lane in ${windowSec}s — wave is about to hit tower.`;
}

function computeRoamWindow({ gameTime = 0, position = 'MIDDLE', waveTimer = null, objectives = null, isDead = false } = {}) {
  const gt = Math.max(0, Number(gameTime) || 0);
  if (!waveTimer || gt < 150 || gt >= 1560) {
    return null;
  }

  if (isDead) {
    return {
      state: 'DEAD',
      severity: 'neutral',
      badge: '💀 Dead',
      windowSec: 0,
      tip: 'On respawn, rebuild vision & wave tempo first.'
    };
  }

  const pos = String(position || 'MIDDLE').toUpperCase();
  const nextLaneSec = Math.max(0, Math.round(Number(waveTimer.nextLaneInSec) || 0));
  const nextCannonSec = Math.max(0, Number(waveTimer.nextCannonArriveInSec) || 0);

  if (waveTimer.recallPhase === 'HOLD_CANNON') {
    return {
      state: 'STAY',
      severity: 'danger',
      badge: '🔴 DO NOT ROAM (Cannon)',
      windowSec: 0,
      tip: getRoamTip(pos, 'STAY', 0)
    };
  }

  if (waveTimer.recallPhase === 'RECALL_NOW') {
    const windowSec = Math.max(18, Math.min(38, (nextCannonSec || 24) + 6));
    return {
      state: 'OPEN',
      severity: 'good',
      badge: `🏃 ROAM / DEEP WARD (~${windowSec}s)`,
      windowSec,
      tip: getRoamTip(pos, 'OPEN', windowSec)
    };
  }

  if (nextLaneSec >= 16) {
    return {
      state: 'SHORT',
      severity: 'info',
      badge: `👁️ SHORT WINDOW (~${nextLaneSec}s)`,
      windowSec: nextLaneSec,
      tip: getRoamTip(pos, 'SHORT', nextLaneSec)
    };
  }

  return {
    state: 'RETURN',
    severity: 'warn',
    badge: `↩️ RETURN IN ${nextLaneSec}s`,
    windowSec: nextLaneSec,
    tip: getRoamTip(pos, 'RETURN', nextLaneSec)
  };
}

function computeJungleGankTimer({ gameTime = 0, enemies = [], activePlayer = null } = {}) {
  const gt = Math.max(0, Number(gameTime) || 0);
  const enemyList = Array.isArray(enemies) ? enemies : [];
  const enemyJgl =
    enemyList.find((p) => p && String(p.position || '').toUpperCase() === 'JUNGLE') ||
    enemyList.find(
      (p) =>
        p &&
        Array.isArray(p.summonerSpells) &&
        p.summonerSpells.some((sp) => String(sp?.name || '').toLowerCase().includes('smite'))
    ) ||
    null;

  if (!enemyJgl) return null;

  const champ = enemyJgl.championName || 'Enemy JGL';
  const champKey = normChampKey(champ);
  const level = Number(enemyJgl.level) || 1;
  const cs = Number(enemyJgl.cs || 0);
  const camps = Math.floor(cs / 4);
  const isDead = Boolean(enemyJgl.isDead);
  const respawnSec = isDead ? Math.max(0, Math.ceil(Number(enemyJgl.respawnTimer) || 0)) : 0;

  let profileKey = 'STANDARD';
  let profileLabel = 'Standard Clear';
  let wardAtSec = 140; // 2:20 (camps 0:55, Scuttle 2:55)
  let gankStartSec = 165; // 2:45
  let gankPeakEndSec = 200; // 3:20
  if (EARLY_GANK_JUNGLERS.has(champKey)) {
    profileKey = 'EARLY';
    profileLabel = 'Early Ganker (Lv.2–3)';
    wardAtSec = 100; // 1:40
    gankStartSec = 115; // 1:55
    gankPeakEndSec = 180; // 3:00
  } else if (FAST_CLEAR_JUNGLERS.has(champKey)) {
    profileKey = 'FAST';
    profileLabel = 'Fast Full Clear';
    wardAtSec = 135; // 2:15
    gankStartSec = 155; // 2:35
    gankPeakEndSec = 195; // 3:15
  }

  let csRead = '';
  if (cs >= 28 && gt <= 235) {
    csRead = `${cs} CS (Full Clear + Scuttle) → likely to Recall soon!`;
  } else if (cs >= 24 && gt <= 220) {
    csRead = `${cs} CS (6 Camps / Full Clear) → 2:55 Scuttle / gank window!`;
  } else if (cs >= 12 && cs < 20 && gt <= 180) {
    csRead = `${cs} CS (~${camps} camps) → 3-Camp Gank! Opposite side still up.`;
  } else if (cs > 0) {
    csRead = `${cs} CS (~${camps} camps)`;
  }

  // Priority 1: Enemy JGL is dead -> guaranteed safe window at ANY game time!
  if (isDead) {
    const safeSec = respawnSec + 22;
    return {
      championName: champ,
      level,
      cs,
      camps,
      csRead,
      isDead: true,
      respawnSec,
      profileKey,
      profileLabel,
      state: 'DEAD_SAFE',
      severity: 'safe',
      countdownSec: safeSec,
      badge: `🟢 JGL DEAD — SAFE (~${fmtMMSS(safeSec)})`,
      title: `${champ} dead (${respawnSec}s respawn + ~22s walk)`,
      detail: 'Zero gank threat — safe to push, trade, or drop deep wards!'
    };
  }

  // Hide alive Jungle Gank-Timer after 16:00 to keep late-game Macro Panel clean
  if (gt > 960) return null;

  let state = 'MID_TRACK';
  let severity = 'info';
  let countdownSec = 0;
  let wardInSec = 0;
  let badge = '';
  let title = '';
  let detail = '';

  if (gt < wardAtSec) {
    state = 'PRE_CLEAR';
    severity = 'safe';
    countdownSec = Math.max(0, Math.ceil(gankStartSec - gt));
    wardInSec = Math.max(0, Math.ceil(wardAtSec - gt));
    badge = `🟢 ${champ} CLEARING (${profileLabel})`;
    title = `Ward in ${fmtMMSS(wardInSec)} • 1st gank window ~${fmtMMSS(gankStartSec)}`;
    detail = csRead || 'Solo clear (no leash in Season 2026) — play for prio, ward by timer.';
  } else if (gt < gankStartSec) {
    state = 'WARD_NOW';
    severity = 'warn';
    countdownSec = Math.max(0, Math.ceil(gankStartSec - gt));
    badge = `🟡 WARD NOW — Gank in ~${fmtMMSS(countdownSec)}`;
    title = `${champ} (${profileLabel}) approaching 1st gank window`;
    detail = csRead || 'Ward river/tri-brush deeply now & manage your wave cleanly.';
  } else if (gt <= gankPeakEndSec) {
    state = 'GANK_DANGER_1';
    severity = 'danger';
    countdownSec = Math.max(0, Math.ceil(gankPeakEndSec - gt));
    badge = `🚨 GANK DANGER #1 (${fmtMMSS(countdownSec)})`;
    title = `${champ} (${profileLabel}) — Scuttle (2:55) / 1st gank window active!`;
    detail = csRead || 'Watch river & flank angles — avoid overextending blindly.';
  } else if (gt < 230) {
    state = 'RESET_WINDOW';
    severity = 'info';
    countdownSec = Math.max(0, Math.ceil(230 - gt));
    badge = `🔵 RESET / 2ND CLEAR (~${fmtMMSS(countdownSec)})`;
    title = `${champ} likely recalling / starting 2nd clear`;
    detail = csRead || 'Good window to Recall, shove wave, or establish vision.';
  } else if (gt <= 295) {
    state = 'GANK_DANGER_2';
    severity = 'warn';
    countdownSec = Math.max(0, Math.ceil(295 - gt));
    badge = `🟡 2ND GANK WAVE (${fmtMMSS(countdownSec)})`;
    title = `${champ} — 2nd clear finish / gank window active`;
    detail = csRead || 'Fresh clear wrapping up — watch side lanes & mid hovers.';
  } else if (level >= 6 && level <= 8 && LV6_GANK_JUNGLERS.has(champKey)) {
    state = 'LV6_SPIKE';
    severity = 'danger';
    badge = `🚨 ${champ.toUpperCase()} LV.${level} ULT GANK!`;
    title = `${champ} hit ult spike — high gank/dive threat!`;
    detail = csRead || 'Respect defensive wards & Flash timers — don’t stay low under tower.';
  } else {
    state = 'MID_TRACK';
    severity = 'info';
    badge = `🌲 JGL TRACK: ${champ} (Lv.${level})`;
    title = csRead || 'Enemy jungler active — watch minimap sightings';
    detail = 'Click "Spotted: Top / Mid / Bot" whenever they show on the map.';
  }

  return {
    championName: champ,
    level,
    cs,
    camps,
    csRead,
    isDead: false,
    respawnSec: 0,
    profileKey,
    profileLabel,
    state,
    severity,
    countdownSec,
    wardInSec,
    badge,
    title,
    detail
  };
}

function computeLiveMacroState({
  gameTime = 0,
  gameMode = 'CLASSIC',
  myTeamKey = 'ORDER',
  teams = {},
  activePlayer = null,
  objectives = {},
  waveTimer = null,
  events = []
} = {}) {
  const mode = String(gameMode || 'CLASSIC').toUpperCase();
  if (mode === 'ARAM' || mode === 'CHERRY' || mode === 'ARENA') {
    return null;
  }

  const allyKey = myTeamKey === 'CHAOS' ? 'CHAOS' : 'ORDER';
  const enemyKey = allyKey === 'ORDER' ? 'CHAOS' : 'ORDER';
  const allies = Array.isArray(teams?.[allyKey]) ? teams[allyKey] : [];
  const enemies = Array.isArray(teams?.[enemyKey]) ? teams[enemyKey] : [];

  const { plates, soulStatus } = computePlatesAndSoul({ gameTime, myTeamKey: allyKey, objectives });
  const objectiveCall = computeObjectiveDecision({
    gameTime,
    myTeamKey: allyKey,
    allies,
    enemies,
    objectives,
    plates,
    soulStatus
  });
  const enemySpikes = computeEnemySpikes({ gameTime, allies, enemies, activePlayer });
  const roamWindow = computeRoamWindow({
    gameTime,
    position: activePlayer?.position || 'MIDDLE',
    waveTimer,
    objectives,
    isDead: Boolean(activePlayer?.isDead)
  });
  const jungleGank = computeJungleGankTimer({
    gameTime,
    enemies,
    activePlayer
  });

  return {
    objectiveCall,
    plates,
    soulStatus,
    enemySpikes,
    roamWindow,
    jungleGank
  };
}

module.exports = {
  computeLiveMacroState,
  computePlatesAndSoul,
  computeObjectiveDecision,
  computeEnemySpikes,
  computeRoamWindow,
  computeJungleGankTimer,
  HIGH_IMPACT_ULT_CHAMPS,
  TACTICAL_ITEMS,
  PLATES_FALL_SEC
};
