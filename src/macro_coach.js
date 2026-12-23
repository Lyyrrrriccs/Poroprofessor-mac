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
    badge = '🔥 DOPPEL-SOUL-POINT (3-3)';
    severity = 'danger';
  } else if (myDragons === 3) {
    state = 'MY_SOUL_POINT';
    badge = '🐉 DEIN SOUL-POINT';
    severity = 'good';
  } else if (enemyDragons === 3) {
    state = 'ENEMY_SOUL_POINT';
    badge = '🚨 GEGNER SOUL-POINT';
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
      ? 'Top-Turm / Plates / Voidgrubs'
      : 'Top-Turm / Gegner-Top-Jungle / Baron-Setup';
  }
  return 'Bot-Turm / Dragon / Gegner-Bot-Jungle';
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
    title = `✅ FREE ${objLabel || 'OBJECTIVE'} — Gegner-JGL tot (${enemyJglRespawn}s)`;
    detail = targetObj
      ? `${alliesAlive}v${enemiesAlive} ohne gegnerischen Smite — sofort setupen & ${objLabel} sichern!`
      : `${alliesAlive}v${enemiesAlive} ohne Gegner-Smite — Gegner-Jungle invaden oder Objective/Turm forcen!`;
  } else if (diff >= 2) {
    action = 'FORCE';
    severity = 'force';
    title = `✅ ${alliesAlive}v${enemiesAlive} ÜBERZAHL — ${objLabel || 'Objective / Turm'} FORCEN!`;
    detail = objLabel
      ? `Klare Überzahl — Waves crashen & ${objLabel} erzwingen, bevor Gegner respawnen.`
      : 'Klare Überzahl — jetzt Turm, Plates oder Gegner-Jungle erzwingen!';
  } else if (diff === 1 && !allyJglDead && objActiveOrSoon) {
    action = 'FORCE';
    severity = 'force';
    title = `✅ ${alliesAlive}v${enemiesAlive} VORTEIL — ${objLabel} kontrollieren`;
    detail = targetObj.status === 'ALIVE'
      ? `${objLabel} ist live — Zone aufbauen, Vision dominieren & Turn abwarten.`
      : `${objLabel} spawnt in ${fmtMMSS(targetObj.remainingSec)} — Pit & Zugänge sichern.`;
  }
  // TRADE checks
  else if (diff <= -2) {
    action = 'TRADE';
    severity = 'trade';
    title = `🔄 ${alliesAlive}v${enemiesAlive} UNTERZAHL — NICHT contesten!`;
    detail = `Cross-Map traden: ${crossMapTarget}.`;
  } else if (allyJglDead && allyJglRespawn >= 12 && diff <= 0 && objActiveOrSoon) {
    action = 'TRADE';
    severity = 'trade';
    title = `🔄 Eigener JGL tot (${allyJglRespawn}s) — Cross-Map traden!`;
    detail = `Ohne Smite keinen 50/50 riskieren → ${crossMapTarget}.`;
  } else if (diff === -1 && objActiveOrSoon) {
    if (sInfo.state === 'ENEMY_SOUL_POINT' || sInfo.state === 'ELDER') {
      action = 'TRADE';
      severity = 'trade';
      title = `⚠️ ${alliesAlive}v${enemiesAlive} — Vorsicht (Gegner Soul/Elder!)`;
      detail = 'Keinen harten 4v5-Engage nehmen — nur auf Poke, Catch oder Smite-Steal spielen.';
    } else {
      action = 'TRADE';
      severity = 'trade';
      title = `🔄 ${alliesAlive}v${enemiesAlive} Unterzahl — Cross-Map traden!`;
      detail = `${objLabel} abgeben & stattdessen Druck holen: ${crossMapTarget}.`;
    }
  }
  // EVEN checks
  else {
    action = 'EVEN';
    severity = 'even';
    if (targetObj) {
      title = `⚖️ ${alliesAlive}v${enemiesAlive} bei ${objLabel}`;
      detail = targetObj.status === 'ALIVE'
        ? `${objLabel} live — Mid-Wave pushen & Vision setzen, nur mit Prio/Pick fighten.`
        : `${objLabel} in ${fmtMMSS(targetObj.remainingSec)} — erst Mid-Prio & tiefe Wards sichern.`;
    } else if (pInfo.urgent) {
      title = `🏰 Turret-Plates fallen in ${fmtMMSS(pInfo.remainingSec)}`;
      detail = 'Waves vor 14:00 crashen & letzte Plates sichern!';
    } else {
      title = `⚖️ ${alliesAlive}v${enemiesAlive} — Tempo & Wave-Prio halten`;
      detail = nextUpcoming
        ? `Nächstes Objective: ${nextUpcoming.label} in ${fmtMMSS(nextUpcoming.remainingSec)}.`
        : 'Sauber farmen, Vision pflegen & auf Pick spielen.';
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
    const champ = enemy.championName || 'Gegner';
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
        ? `⚠️ ${champ} Lv.${eLevel} (du Lv.${myLevel})`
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
    if (pos === 'UTILITY') return 'Cannon-Wave aktiv — beim ADC bleiben (Dive-/Engage-Gefahr)!';
    if (pos === 'MIDDLE') return 'Cannon-Wave aktiv — erst Cannon sichern & crashen!';
    return 'Cannon-Wave aktiv — erst sichern, dann rotieren.';
  }
  if (state === 'OPEN') {
    if (pos === 'UTILITY') return 'Mid-Roam, Pixel-Busch oder Gegner-Jungle tief warden!';
    if (pos === 'MIDDLE') return 'River/Raptor tief warden oder Bot/Top-Gank!';
    if (pos === 'BOTTOM') return 'Reset oder kurzen River-/Drake-Ward setzen.';
    if (pos === 'TOP') return 'Gegner-Jungle/Grubs warden oder Mid-Hover.';
    return 'Tempo nutzen: Objective setupen oder Gegner-Camp invaden.';
  }
  if (state === 'SHORT') {
    if (pos === 'UTILITY') return 'River-/Tri-Brush oder Gegner-Buff kurz warden.';
    if (pos === 'MIDDLE') return 'Raptor-Ward setzen oder Seite hovern.';
    return 'Kurzes Tempo für River-Ward oder Jungle-Hilfe.';
  }
  // RETURN
  if (pos === 'UTILITY') return `Zurück auf Bot in ${windowSec}s — ADC nicht 1v2 lassen!`;
  if (pos === 'MIDDLE') return `Zurück auf Mid in ${windowSec}s — sonst verlierst du Wave/XP!`;
  return `Zurück auf Lane in ${windowSec}s — Wave erreicht gleich den Turm.`;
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
      badge: '💀 Tot',
      windowSec: 0,
      tip: 'Nach Respawn erst Vision & Wave-Tempo neu aufbauen.'
    };
  }

  const pos = String(position || 'MIDDLE').toUpperCase();
  const nextLaneSec = Math.max(0, Math.round(Number(waveTimer.nextLaneInSec) || 0));
  const nextCannonSec = Math.max(0, Number(waveTimer.nextCannonArriveInSec) || 0);

  if (waveTimer.recallPhase === 'HOLD_CANNON') {
    return {
      state: 'STAY',
      severity: 'danger',
      badge: '🔴 NICHT ROAMEN (Cannon)',
      windowSec: 0,
      tip: getRoamTip(pos, 'STAY', 0)
    };
  }

  if (waveTimer.recallPhase === 'RECALL_NOW') {
    const windowSec = Math.max(18, Math.min(38, (nextCannonSec || 24) + 6));
    return {
      state: 'OPEN',
      severity: 'good',
      badge: `🏃 ROAM / DEEP-WARD (~${windowSec}s)`,
      windowSec,
      tip: getRoamTip(pos, 'OPEN', windowSec)
    };
  }

  if (nextLaneSec >= 16) {
    return {
      state: 'SHORT',
      severity: 'info',
      badge: `👁️ KURZES FENSTER (~${nextLaneSec}s)`,
      windowSec: nextLaneSec,
      tip: getRoamTip(pos, 'SHORT', nextLaneSec)
    };
  }

  return {
    state: 'RETURN',
    severity: 'warn',
    badge: `↩️ ZURÜCK IN ${nextLaneSec}s`,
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

  const champ = enemyJgl.championName || 'Gegner-JGL';
  const champKey = normChampKey(champ);
  const level = Number(enemyJgl.level) || 1;
  const cs = Number(enemyJgl.cs || 0);
  const camps = Math.floor(cs / 4);
  const isDead = Boolean(enemyJgl.isDead);
  const respawnSec = isDead ? Math.max(0, Math.ceil(Number(enemyJgl.respawnTimer) || 0)) : 0;

  let profileKey = 'STANDARD';
  let profileLabel = 'Standard-Clear';
  let wardAtSec = 175;
  let gankStartSec = 200;
  let gankPeakEndSec = 235;
  if (EARLY_GANK_JUNGLERS.has(champKey)) {
    profileKey = 'EARLY';
    profileLabel = 'Early-Ganker (Lv.2–3)';
    wardAtSec = 135;
    gankStartSec = 150;
    gankPeakEndSec = 215;
  } else if (FAST_CLEAR_JUNGLERS.has(champKey)) {
    profileKey = 'FAST';
    profileLabel = 'Fast Full-Clear';
    wardAtSec = 170;
    gankStartSec = 190;
    gankPeakEndSec = 230;
  }

  let csRead = '';
  if (cs >= 28 && gt <= 270) {
    csRead = `${cs} CS (Full Clear + Scuttle) → geht gleich Recallen!`;
  } else if (cs >= 24 && gt <= 255) {
    csRead = `${cs} CS (6 Camps / Full Clear) → Scuttle / Gank-Fenster!`;
  } else if (cs >= 12 && cs < 20 && gt <= 215) {
    csRead = `${cs} CS (~${camps} Camps) → 3-Camp-Gank! Andere Seite noch up.`;
  } else if (cs > 0) {
    csRead = `${cs} CS (~${camps} Camps)`;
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
      badge: `🟢 JGL TOT — SAFE (~${fmtMMSS(safeSec)})`,
      title: `${champ} tot (${respawnSec}s Respawn + ~22s Weg)`,
      detail: 'Kein Gank-Risiko — sicher pushen, traden oder tief warden!'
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
    badge = `🟢 ${champ} CLEART (${profileLabel})`;
    title = `Ward in ${fmtMMSS(wardInSec)} • 1. Gank-Fenster ab ~${fmtMMSS(gankStartSec)}`;
    detail = csRead || 'Solo-Clear (kein Leash in Season 2026) — Prio spielen, ab Ward-Timer absichern.';
  } else if (gt < gankStartSec) {
    state = 'WARD_NOW';
    severity = 'warn';
    countdownSec = Math.max(0, Math.ceil(gankStartSec - gt));
    badge = `🟡 JETZT WARDEN — Gank in ~${fmtMMSS(countdownSec)}`;
    title = `${champ} (${profileLabel}) nähert sich 1. Gank-Fenster`;
    detail = csRead || 'River-/Tri-Brush jetzt tief warden & wave sauber managen.';
  } else if (gt <= gankPeakEndSec) {
    state = 'GANK_DANGER_1';
    severity = 'danger';
    countdownSec = Math.max(0, Math.ceil(gankPeakEndSec - gt));
    badge = `🚨 GANK-GEFAHR #1 (${fmtMMSS(countdownSec)})`;
    title = `${champ} (${profileLabel}) — Scuttle / 1. Gank-Fenster aktiv!`;
    detail = csRead || 'Achtung auf River/Flanke — nicht blind überextenden.';
  } else if (gt < 265) {
    state = 'RESET_WINDOW';
    severity = 'info';
    countdownSec = Math.max(0, Math.ceil(265 - gt));
    badge = `🔵 RESET / 2. CLEAR (~${fmtMMSS(countdownSec)})`;
    title = `${champ} vermutlich Base / 2. Clear startet`;
    detail = csRead || 'Gutes Fenster für eigenen Reset, Push oder Vision-Aufbau.';
  } else if (gt <= 330) {
    state = 'GANK_DANGER_2';
    severity = 'warn';
    countdownSec = Math.max(0, Math.ceil(330 - gt));
    badge = `🟡 2. GANK-WELLE (${fmtMMSS(countdownSec)})`;
    title = `${champ} — 2. Clear-Ende / Gank-Fenster aktiv`;
    detail = csRead || 'Frischer Clear abgeschlossen — auf Sidelanes & Mid-Hover achten.';
  } else if (level >= 6 && level <= 8 && LV6_GANK_JUNGLERS.has(champKey)) {
    state = 'LV6_SPIKE';
    severity = 'danger';
    badge = `🚨 ${champ.toUpperCase()} LV.${level} ULT-GANK!`;
    title = `${champ} hat Ult-Spike — hohe Gank-/Dive-Gefahr!`;
    detail = csRead || 'Defensive Wards & Flash-Timing beachten, nicht low unter Turm bleiben.';
  } else {
    state = 'MID_TRACK';
    severity = 'info';
    badge = `🌲 JGL-TRACK: ${champ} (Lv.${level})`;
    title = csRead || 'Gegner-Jungler aktiv — auf Minimap-Sichtung achten';
    detail = 'Klicke „Gesehen: Top / Mid / Bot“, sobald er kurz auftaucht.';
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
