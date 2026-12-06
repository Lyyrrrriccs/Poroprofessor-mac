const topbar = document.getElementById('topbar');
const jungleWidget = document.getElementById('jungleWidget');
const statusBadge = document.getElementById('statusBadge');
const lockStatus = document.getElementById('lockStatus');
const viewWaiting = document.getElementById('viewWaiting');
const viewChampSelect = document.getElementById('viewChampSelect');
const viewInGame = document.getElementById('viewInGame');
const viewPostGame = document.getElementById('viewPostGame');

const btnPostGame = document.getElementById('btnPostGame');
const btnDemoChamp = document.getElementById('btnDemoChamp');
const btnDemoGame = document.getElementById('btnDemoGame');
const btnDemoPost = document.getElementById('btnDemoPost');
const btnLiveMode = document.getElementById('btnLiveMode');
const btnQuit = document.getElementById('btnQuit');
const btnClosePostGame = document.getElementById('btnClosePostGame');

let currentPostGameState = null;
let currentReplaySpeed = 1.0;

// Interactive Jungle Camp Timers State (stores target expiration timestamp in ms)
const campTimers = {};
const epicManualOverrides = {};

// Smart Click-Through: Only capture clicks when the mouse is over the Top Control Bar or Jungle Camp Buttons!
function enableInteractiveHover(el) {
  if (!el) return;
  el.addEventListener('mouseenter', () => {
    window.poromac.setIgnoreMouseEvents(false);
  });
  el.addEventListener('mouseleave', () => {
    window.poromac.setIgnoreMouseEvents(true);
  });
}

enableInteractiveHover(topbar);
enableInteractiveHover(jungleWidget);
enableInteractiveHover(viewPostGame);

// Setup click handlers for Jungle Camp buttons
document.querySelectorAll('.camp-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const campKey = btn.dataset.camp;
    const cooldownSec = parseInt(btn.dataset.cd, 10) || 300;
    const now = Date.now();

    // If already running and clicked again within 2s -> reset to ALIVE, else restart timer
    if (campTimers[campKey] && campTimers[campKey] > now) {
      delete campTimers[campKey];
    } else {
      campTimers[campKey] = now + cooldownSec * 1000;
    }
    updateJungleCampUI();
  });
});

// Allow clicking Epic Objective boxes (Drake, Pit, Baron) to manually start/reset their timer if killed out of vision
document.getElementById('dragonBox')?.addEventListener('click', () => {
  toggleManualEpicTimer('dragon', 300);
});
document.getElementById('pitBox')?.addEventListener('click', () => {
  toggleManualEpicTimer('topPit', 240);
});
document.getElementById('baronBox')?.addEventListener('click', () => {
  toggleManualEpicTimer('baron', 360);
});

function toggleManualEpicTimer(key, cdSec) {
  const now = Date.now();
  if (epicManualOverrides[key] && epicManualOverrides[key] > now) {
    delete epicManualOverrides[key];
  } else {
    epicManualOverrides[key] = now + cdSec * 1000;
  }
}

function updateJungleCampUI() {
  const now = Date.now();
  document.querySelectorAll('.camp-btn').forEach((btn) => {
    const campKey = btn.dataset.camp;
    const timerEl = document.getElementById(`timer_${campKey}`);
    if (!timerEl) return;

    const target = campTimers[campKey];
    if (!target || target <= now) {
      delete campTimers[campKey];
      timerEl.textContent = 'ALIVE';
      timerEl.className = 'camp-time';
      btn.classList.remove('active-timer', 'spawning-soon');
    } else {
      const remSec = Math.ceil((target - now) / 1000);
      timerEl.textContent = formatSeconds(remSec);
      if (remSec <= 15) {
        timerEl.className = 'camp-time imminent';
        btn.classList.add('spawning-soon');
        btn.classList.remove('active-timer');
      } else {
        timerEl.className = 'camp-time counting';
        btn.classList.add('active-timer');
        btn.classList.remove('spawning-soon');
      }
    }
  });
}

// Tick local camp countdowns every second
setInterval(updateJungleCampUI, 1000);

btnPostGame?.addEventListener('click', () => {
  window.poromac.openPostGame(true);
});

btnClosePostGame?.addEventListener('click', () => {
  window.poromac.openPostGame(false);
  window.poromac.setDemoMode(null);
});

btnDemoChamp.addEventListener('click', () => {
  // Seed demo camp timers so user immediately sees Jungle Tracking in action
  const now = Date.now();
  campTimers.allyBlue = now + 82 * 1000;
  campTimers.enemyRed = now + 14 * 1000;
  campTimers.topScuttle = now + 45 * 1000;
  window.poromac.setDemoMode('champSelect');
});

btnDemoGame.addEventListener('click', () => {
  const now = Date.now();
  campTimers.allyBlue = now + 112 * 1000;
  campTimers.enemyBlue = now + 48 * 1000;
  campTimers.enemyRed = now + 12 * 1000;
  campTimers.topScuttle = now + 64 * 1000;
  campTimers.enemyRaptors = now + 29 * 1000;
  updateJungleCampUI();
  window.poromac.setDemoMode('inGame');
});

btnDemoPost?.addEventListener('click', () => {
  window.poromac.setDemoMode('postGame');
});

btnLiveMode.addEventListener('click', () => {
  window.poromac.openPostGame(false);
  window.poromac.setDemoMode(null);
});

btnQuit.addEventListener('click', () => {
  window.poromac.quitApp();
});

// Post-Game Replay Action Buttons
function showReplayFeedback(msg) {
  const el = document.getElementById('pgReplayFeedback');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

document.getElementById('btnReplayDownload')?.addEventListener('click', async () => {
  if (!currentPostGameState) return;
  if (currentPostGameState.isDemo) {
    showReplayFeedback('Demo-Modus: Im Live-Modus lädt dieser Button das echte Riot .rofl Replay direkt über LCU.');
    return;
  }
  showReplayFeedback('Starte .rofl Replay-Download über den League Client...');
  const res = await window.poromac.downloadReplay(currentPostGameState.gameId);
  if (res.ok) {
    showReplayFeedback(`Replay-Status: ${res.status?.label || 'Wird geladen...'}`);
  } else {
    showReplayFeedback(`Download-Fehler: ${res.error}`);
  }
});

document.getElementById('btnReplayWatch')?.addEventListener('click', async () => {
  if (!currentPostGameState) return;
  if (currentPostGameState.isDemo) {
    showReplayFeedback('Demo-Modus: Im Live-Modus startet dies direkt den League Replay-Player für dieses Match.');
    return;
  }
  showReplayFeedback('Starte League of Legends Replay-Client...');
  const res = await window.poromac.watchReplay(currentPostGameState.gameId);
  if (res.ok) {
    showReplayFeedback('Replay wird gestartet! Klicke gleich auf einen Key Moment, um direkt dorthin zu springen.');
  } else {
    showReplayFeedback(`Replay konnte nicht gestartet werden: ${res.error}`);
  }
});

document.getElementById('btnPbBack')?.addEventListener('click', async () => {
  const cur = currentPostGameState?.replayPlayback?.time || 0;
  const res = await window.poromac.controlReplay({ time: Math.max(0, cur - 10) });
  if (!res.ok) showReplayFeedback(res.error);
});

document.getElementById('btnPbFwd')?.addEventListener('click', async () => {
  const cur = currentPostGameState?.replayPlayback?.time || 0;
  const res = await window.poromac.controlReplay({ time: cur + 10 });
  if (!res.ok) showReplayFeedback(res.error);
});

document.getElementById('btnPbPlayPause')?.addEventListener('click', async () => {
  const paused = Boolean(currentPostGameState?.replayPlayback?.paused);
  const res = await window.poromac.controlReplay({ paused: !paused });
  if (!res.ok) showReplayFeedback(res.error);
});

document.getElementById('btnPbSpeed')?.addEventListener('click', async () => {
  const speeds = [0.5, 1.0, 2.0, 4.0];
  const nextIdx = (speeds.indexOf(currentReplaySpeed) + 1) % speeds.length;
  currentReplaySpeed = speeds[nextIdx];
  const res = await window.poromac.controlReplay({ speed: currentReplaySpeed });
  if (res.ok) {
    document.getElementById('btnPbSpeed').textContent = `${currentReplaySpeed}x`;
  } else {
    showReplayFeedback(res.error);
  }
});

function formatSeconds(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateActiveButtons(demoMode, forcePostGameView) {
  btnPostGame?.classList.toggle('active', Boolean(forcePostGameView) && !demoMode);
  btnDemoChamp.classList.toggle('active', demoMode === 'champSelect');
  btnDemoGame.classList.toggle('active', demoMode === 'inGame');
  btnDemoPost?.classList.toggle('active', demoMode === 'postGame');
  btnLiveMode.classList.toggle('active', !demoMode && !forcePostGameView);
}

function renderChampSelect(data) {
  document.getElementById('champTimer').textContent = `${data.timer || 0}s`;
  const container = document.getElementById('teamCardsContainer');

  const cardsHtml = (data.myTeam || [])
    .map((p) => {
      const wrClass = p.winrate >= 55 ? 'high' : p.winrate <= 47 ? 'low' : '';
      const totalGames = (p.wins || 0) + (p.losses || 0);
      const tagsHtml = (p.tags || [])
        .map((t) => `<span class="poro-tag ${t.type || 'neutral'}">${t.label}</span>`)
        .join('');

      return `
        <div class="player-card">
          <div class="card-top">
            <div class="card-top-left">
              <img class="champ-avatar" src="${p.champion?.icon || ''}" alt="${p.champion?.name || ''}" />
              <div class="player-ident">
                <div class="role-badge">${p.position || 'FLEX'} • ${p.champion?.name || 'Selecting...'}</div>
                <div class="summoner-name" title="${p.summonerName}">${p.summonerName}</div>
              </div>
            </div>
            <div style="text-align: right; flex-shrink: 0;">
              <div class="rank-title">${p.rank || 'Unranked'}</div>
              <div class="rank-lp">${p.lp || 0} LP</div>
            </div>
          </div>

          <div class="winrate-box">
            <div class="wr-header">
              <span>WR (${totalGames}G): <strong class="wr-percent ${wrClass}">${p.winrate}%</strong></span>
              <span>KDA: <strong>${p.recentKda}</strong> (${p.kdaRatio})</span>
            </div>
            <div class="wr-bar-bg">
              <div class="wr-bar-fill" style="width: ${Math.min(100, Math.max(10, p.winrate))}%"></div>
            </div>
          </div>

          <div class="tags-list">
            ${tagsHtml}
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = cardsHtml;
}

function renderEpicTimerElement(el, objData, overrideKey) {
  if (!el || !objData) return;
  const now = Date.now();
  if (epicManualOverrides[overrideKey] && epicManualOverrides[overrideKey] > now) {
    const rem = Math.ceil((epicManualOverrides[overrideKey] - now) / 1000);
    el.textContent = formatSeconds(rem);
    el.className = 'obj-timer respawning';
    return;
  }

  if (objData.status === 'ALIVE') {
    el.textContent = 'ALIVE';
    el.className = 'obj-timer';
  } else if (objData.status === 'SLAIN' || objData.status === 'DESPAWNED') {
    el.textContent = objData.status;
    el.className = 'obj-timer slain';
  } else {
    el.textContent = formatSeconds(objData.remainingSec);
    el.className = 'obj-timer respawning';
  }
}

function renderInGame(data) {
  const me = data.activePlayer || {};
  document.getElementById('hudChampName').textContent = me.championName || 'Summoner';
  document.getElementById('hudLevel').textContent = `Lv. ${me.level || 1}`;
  document.getElementById('hudGameClock').textContent = formatSeconds(data.gameTime || 0);

  document.getElementById('hudKda').textContent = `${me.kills || 0} / ${me.deaths || 0} / ${me.assists || 0}`;
  document.getElementById('hudKdaRatio').textContent = `${me.kdaRatio || 0} KDA`;

  document.getElementById('hudCs').textContent = `${me.creepScore || 0} (${me.csPerMin || 0}/m)`;
  let csPace = 'Solid Pace';
  if (me.csPerMin >= 8.0) csPace = 'Challenger Pace 🔥';
  else if (me.csPerMin >= 7.0) csPace = 'Diamond Pace ⚡';
  else if (me.csPerMin < 5.0) csPace = 'Focus Farm 🌱';
  document.getElementById('hudCsRating').textContent = csPace;

  document.getElementById('hudGold').textContent = `${(me.currentGold || 0).toLocaleString()} G`;
  document.getElementById('hudWardScore').textContent = `Vision Score: ${me.wardScore || 0}`;

  // Epic Objective Timers (Drake, Voidgrubs/Herald, Baron)
  renderEpicTimerElement(document.getElementById('dragonTimer'), data.objectives?.dragon, 'dragon');
  renderEpicTimerElement(document.getElementById('baronTimer'), data.objectives?.baron, 'baron');

  const topPit = data.objectives?.topPit;
  if (topPit) {
    document.getElementById('pitIcon').textContent = topPit.icon || '🐛';
    document.getElementById('pitName').textContent = topPit.name || 'Voidgrubs';
    renderEpicTimerElement(document.getElementById('pitTimer'), topPit, 'topPit');
  }

  updateJungleCampUI();

  // Live Teams Table (with live item inventories for allies & enemies!)
  const renderTeamRows = (players, isChaos) =>
    (players || [])
      .map((p) => {
        const miniItemsHtml = (p.inventorySlots || p.items || [])
          .slice(0, 6)
          .map((item) =>
            item
              ? `<img class="lp-mini-item" src="${item.icon}" alt="${item.name}" title="${item.name}" />`
              : `<span class="lp-mini-empty"></span>`
          )
          .join('');

        return `
      <div class="live-player-row ${isChaos ? 'chaos' : ''} ${p.isDead ? 'dead' : ''}">
        <div class="lp-left">
          <div class="lp-champ">${p.championName} <span class="lp-meta">Lv.${p.level}</span></div>
          <div class="lp-items-row">${miniItemsHtml}</div>
        </div>
        <div class="lp-stats">
          ${
            p.isDead
              ? `<span class="dead-badge">💀 ${p.respawnTimer}s</span>`
              : `<div>${p.kills}/${p.deaths}/${p.assists}</div><div class="lp-meta">${p.cs} CS</div>`
          }
        </div>
      </div>
    `;
      })
      .join('');

  document.getElementById('orderTeamCol').innerHTML = renderTeamRows(data.teams?.ORDER, false);
  document.getElementById('chaosTeamCol').innerHTML = renderTeamRows(data.teams?.CHAOS, true);

  if (data.buildAnalysis) {
    renderBuildAdvisor(data.buildAnalysis);
  }
}

function renderBuildAdvisor(build) {
  const archEl = document.getElementById('buildArchetypeBadge');
  if (archEl) archEl.textContent = build.archetype || 'CORE';

  // 1. Enemy Damage Split & Threat Alerts
  const threat = build.threatAnalysis || { adPercent: 50, apPercent: 50, alerts: [] };
  const adLabel = document.getElementById('enemyAdLabel');
  const apLabel = document.getElementById('enemyApLabel');
  const adBar = document.getElementById('enemyAdBar');
  const apBar = document.getElementById('enemyApBar');

  if (adLabel) adLabel.textContent = `Gegner AD: ${threat.adPercent}%`;
  if (apLabel) apLabel.textContent = `AP: ${threat.apPercent}%`;
  if (adBar) adBar.style.width = `${threat.adPercent}%`;
  if (apBar) apBar.style.width = `${threat.apPercent}%`;

  const alertsRow = document.getElementById('threatAlertsRow');
  if (alertsRow) {
    alertsRow.innerHTML = (threat.alerts || [])
      .map(
        (a) =>
          `<span class="threat-badge ${a.type || 'warning'}" title="${a.detail || ''}">⚠️ ${a.label}</span>`
      )
      .join('');
  }

  // 2. Current Owned Items (6 Main Slots + 1 Trinket Slot)
  const ownedContainer = document.getElementById('ownedItemsContainer');
  if (ownedContainer) {
    const slots = [];
    const invSlots = build.inventorySlots || build.currentItems || [];
    for (let i = 0; i < 6; i++) {
      const item = invSlots[i];
      if (item) {
        const countBadge = item.count > 1 ? `<span class="slot-count">${item.count}</span>` : '';
        slots.push(`
          <div class="owned-slot filled" title="${item.name} (${item.cost || 0} G)">
            <img src="${item.icon}" alt="${item.name}" />
            ${countBadge}
          </div>
        `);
      } else {
        slots.push(`<div class="owned-slot empty" title="Leerer Slot ${i + 1}"></div>`);
      }
    }

    // Add Trinket Slot (Slot 7)
    const trinket = build.trinketSlot;
    if (trinket) {
      slots.push(`
        <div class="owned-slot trinket filled" title="Trinket: ${trinket.name}">
          <img src="${trinket.icon}" alt="${trinket.name}" />
        </div>
      `);
    } else {
      slots.push(`<div class="owned-slot trinket empty" title="Kein Trinket"></div>`);
    }

    ownedContainer.innerHTML = slots.join('');
  }

  // 3. Immediate Recall / Gold Buy Window Banner
  const banner = document.getElementById('recallAdviceBanner');
  const headline = document.getElementById('recallHeadline');
  const subtext = document.getElementById('recallSubtext');
  const advice = build.recallAdvice || {};

  if (banner && headline && subtext) {
    banner.className = `recall-banner ${(advice.status || 'FARM').toLowerCase()}`;
    headline.textContent = advice.headline || '';
    subtext.textContent = advice.subtext || '';
  }

  // 4. Recommended Next Items Cards
  const nextContainer = document.getElementById('nextItemsContainer');
  if (nextContainer) {
    nextContainer.innerHTML = (build.nextItems || [])
      .map((item, idx) => {
        let goldBadgeHtml = '';
        if (item.canAffordFull) {
          goldBadgeHtml = `<span class="buy-tag ready">JETZT KAUFBAR (${item.remainingCost} G)</span>`;
        } else if (item.nextComponentBuy && item.nextComponentBuy.canAfford) {
          goldBadgeHtml = `<span class="buy-tag comp">Teil-Item: ${item.nextComponentBuy.name} (${item.nextComponentBuy.cost} G)</span>`;
        } else {
          goldBadgeHtml = `<span class="buy-tag missing">Noch ${item.goldNeeded} G (${item.remainingCost} G)</span>`;
        }

        const ownedCompHint =
          item.ownedComponents && item.ownedComponents.length > 0
            ? `<div class="rec-comp-owned">✓ Im Inventar: ${item.ownedComponents.join(', ')}</div>`
            : '';

        return `
          <div class="rec-item-card ${idx === 0 ? 'primary-rec' : ''} ${item.canAffordFull ? 'affordable' : ''}">
            <div class="rec-item-left">
              <img class="rec-item-icon" src="${item.icon}" alt="${item.name}" />
              <div class="rec-item-info">
                <div class="rec-item-top">
                  <span class="rec-cat-tag">${item.category}</span>
                  ${goldBadgeHtml}
                </div>
                <div class="rec-item-name">${item.name}</div>
                <div class="rec-item-reason">${item.reason}</div>
                ${ownedCompHint}
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }
}

function renderPostGame(data) {
  currentPostGameState = data;
  const me = data.me || {};

  // Header
  const outcomeEl = document.getElementById('pgOutcomeBadge');
  outcomeEl.textContent = data.win ? 'VICTORY' : 'DEFEAT';
  outcomeEl.className = data.win ? '' : 'defeat';
  document.getElementById('pgGrade').textContent = data.grade || 'B';
  document.getElementById('pgDuration').textContent = formatSeconds(data.gameDuration || 0);
  document.getElementById('pgMatchMeta').textContent = `${me.champion?.name || 'Champion'} • ${me.kills || 0}/${me.deaths || 0}/${me.assists || 0} • ${me.csPerMin || 0} CS/m`;

  // Recent Matches Strip
  const recentEl = document.getElementById('pgRecentMatches');
  if (recentEl) {
    recentEl.innerHTML = (data.recentMatches || [])
      .map(
        (m) => `
      <button class="pg-match-chip ${m.win ? '' : 'loss'} ${m.gameId === data.gameId ? 'active' : ''}" data-gameid="${m.gameId}">
        <img src="${m.champion?.icon || ''}" alt="${m.champion?.name || ''}" />
        <div>
          <div style="font-weight:800;">${m.win ? 'W' : 'L'} ${m.kills}/${m.deaths}/${m.assists}</div>
          <div style="font-size:9px;color:#94a3b8;">${m.champion?.name || ''}</div>
        </div>
      </button>
    `
      )
      .join('');

    recentEl.querySelectorAll('.pg-match-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const gid = Number(chip.dataset.gameid);
        if (data.isDemo) {
          showReplayFeedback('Demo-Modus: Im Live-Modus wechselt dies zwischen deinen letzten 8 Spielen.');
          return;
        }
        window.poromac.selectPostGameMatch(gid);
      });
    });
  }

  // Replay Status & Live Playback Bar
  const statusEl = document.getElementById('pgReplayStatus');
  if (statusEl) {
    statusEl.textContent = data.replayStatus?.label || 'Bereit zum Abrufen';
  }

  const pbBar = document.getElementById('pgPlaybackBar');
  const pb = data.replayPlayback || {};
  if (pbBar) {
    if (pb.active) {
      pbBar.classList.remove('hidden');
      document.getElementById('pgPlaybackTime').textContent = `${formatSeconds(pb.time || 0)} / ${formatSeconds(pb.length || data.gameDuration || 0)}`;
      document.getElementById('btnPbPlayPause').textContent = pb.paused ? '▶ Play' : '⏸ Pause';
      currentReplaySpeed = pb.speed || 1.0;
      document.getElementById('btnPbSpeed').textContent = `${currentReplaySpeed}x`;
    } else {
      pbBar.classList.add('hidden');
    }
  }

  // Personal Stats Grid
  document.getElementById('pgKda').textContent = `${me.kills || 0}/${me.deaths || 0}/${me.assists || 0}`;
  document.getElementById('pgKdaRatio').textContent = `${me.kdaRatio || 0} KDA`;
  document.getElementById('pgDmg').textContent = `${((me.damageDealt || 0) / 1000).toFixed(1)}k`;
  document.getElementById('pgDmgShare').textContent = `${me.dmgShare || 0}% Team`;
  document.getElementById('pgCs').textContent = `${me.cs || 0} CS`;
  document.getElementById('pgGold').textContent = `${((me.goldEarned || 0) / 1000).toFixed(1)}k G`;
  document.getElementById('pgKp').textContent = `${me.kp || 0}% KP`;
  document.getElementById('pgVision').textContent = `VS: ${me.visionScore || 0}`;

  // Coaching Insights
  const insightsEl = document.getElementById('pgInsightsList');
  if (insightsEl) {
    insightsEl.innerHTML = (data.insights || [])
      .map(
        (ins) => `
      <div class="pg-insight-row ${ins.type || 'neutral'}">
        <div>
          <strong>${ins.label}</strong>
          <span>${ins.detail}</span>
        </div>
      </div>
    `
      )
      .join('');
  }

  // Key Moments Timeline (Click -> Jump in Replay!)
  const timelineEl = document.getElementById('pgTimelineList');
  if (timelineEl) {
    const moments = data.keyMoments || [];
    if (moments.length === 0) {
      timelineEl.innerHTML = '<div style="font-size:10px;color:#94a3b8;padding:4px;">Keine Timeline-Events verfügbar.</div>';
    } else {
      timelineEl.innerHTML = moments
        .map(
          (m) => `
        <button class="pg-moment-btn ${m.type}" data-jump="${m.jumpSec}">
          <div class="pg-moment-left">
            <span class="pg-moment-time">${formatSeconds(m.timeSec)}</span>
            <div style="min-width:0;">
              <div class="pg-moment-title">${m.icon} ${m.title}</div>
              <div class="pg-moment-detail">${m.detail}</div>
            </div>
          </div>
          <span class="pg-jump-tag">▶ Jump</span>
        </button>
      `
        )
        .join('');

      timelineEl.querySelectorAll('.pg-moment-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const targetSec = Number(btn.dataset.jump || 0);
          if (data.isDemo) {
            showReplayFeedback(`Demo-Modus: Im laufenden League Replay würde PoroMac jetzt zu ${formatSeconds(targetSec)} springen!`);
            return;
          }
          const res = await window.poromac.controlReplay({ time: targetSec, paused: false });
          if (res.ok) {
            showReplayFeedback(`Im Replay zu ${formatSeconds(targetSec)} gesprungen!`);
          } else {
            showReplayFeedback(res.error);
          }
        });
      });
    }
  }

  // Scoreboard
  const sbEl = document.getElementById('pgScoreboard');
  if (sbEl) {
    const allPlayers = [...(data.teams?.BLUE || []), ...(data.teams?.RED || [])];
    const maxDmg = Math.max(1, ...allPlayers.map((p) => p.damageDealt || 0));

    sbEl.innerHTML = allPlayers
      .map((p) => {
        const isRed = p.teamId === 200;
        const dmgPct = Math.round(((p.damageDealt || 0) / maxDmg) * 100);
        const itemsHtml = (p.items || [])
          .slice(0, 6)
          .map((it) => `<img class="lp-mini-item" src="${it.icon}" alt="" />`)
          .join('');
        return `
        <div class="pg-sb-row ${isRed ? 'red' : ''} ${p.isMe ? 'me' : ''}">
          <div class="pg-sb-left">
            <img class="pg-sb-champ" src="${p.champion?.icon || ''}" alt="${p.champion?.name || ''}" />
            <div style="min-width:0;">
              <div class="pg-sb-name">${p.champion?.name || ''} <span class="lp-meta">${p.kills}/${p.deaths}/${p.assists}</span></div>
              <div class="lp-items-row">${itemsHtml}</div>
            </div>
          </div>
          <div class="pg-sb-dmg-bar-wrap">
            <span class="lp-meta">${((p.damageDealt || 0) / 1000).toFixed(1)}k DMG</span>
            <div class="pg-sb-dmg-bar"><div class="pg-sb-dmg-fill" style="width:${dmgPct}%"></div></div>
          </div>
        </div>
      `;
      })
      .join('');
  }
}

window.poromac.onOverlayModeChanged((mode) => {
  lockStatus.textContent = mode.isClickThrough ? 'AN (Gesperrt)' : 'AUS';
  lockStatus.style.color = mode.isClickThrough ? '#34d399' : '#f0f4f8';
});

window.poromac.onLeagueStateUpdate((state) => {
  updateActiveButtons(state.demoMode, state.forcePostGameView);
  lockStatus.textContent = state.isClickThrough ? 'AN (Gesperrt)' : 'AUS';

  if (state.demoMode) {
    const labels = {
      champSelect: 'DEMO: CHAMP SELECT',
      inGame: 'DEMO: IN-GAME',
      postGame: 'DEMO: POST-GAME'
    };
    statusBadge.textContent = labels[state.demoMode] || 'DEMO';
    statusBadge.className = 'status-badge demo';
  } else if (state.connected) {
    statusBadge.textContent = `Verbunden (${state.phase})`;
    statusBadge.className = 'status-badge connected';
  } else {
    statusBadge.textContent = 'Warte auf LoL Client...';
    statusBadge.className = 'status-badge';
  }

  if (state.phase === 'ChampSelect') {
    viewWaiting.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewChampSelect.classList.remove('hidden');
    renderChampSelect(state);
  } else if (state.phase === 'InProgress') {
    viewWaiting.classList.add('hidden');
    viewChampSelect.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewInGame.classList.remove('hidden');
    renderInGame(state);
  } else if (state.phase === 'PostGame') {
    viewWaiting.classList.add('hidden');
    viewChampSelect.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewPostGame.classList.remove('hidden');
    renderPostGame(state);
  } else {
    viewChampSelect.classList.add('hidden');
    viewInGame.classList.add('hidden');
    viewPostGame.classList.add('hidden');
    viewWaiting.classList.remove('hidden');

    const titleEl = document.getElementById('waitingTitle');
    const subEl = document.getElementById('waitingSub');
    if (state.phase === 'PostGameError') {
      titleEl.textContent = 'Post-Game Analyse nicht verfügbar';
      subEl.innerHTML = `${state.errorMessage || 'Starte zuerst den League Client auf deinem Mac'} – oder teste das Feature sofort über <strong>Demo: Post-Game</strong> oben!`;
    } else if (state.connected) {
      titleEl.textContent = `League Client erkannt (${state.summoner || 'Bereit'})`;
      subEl.innerHTML = `Aktuelle Phase: <strong>${state.phase}</strong>. Sobald du in die Champion-Auswahl, ins Match oder ins Post-Game gehst, schaltet das Overlay automatisch um!`;
    } else {
      titleEl.textContent = 'Warte auf League of Legends...';
      subEl.innerHTML = 'Starte League of Legends oder klicke oben auf <strong>Demo: Champ</strong>, <strong>Demo: In-Game</strong> bzw. <strong>Demo: Post-Game</strong>!';
    }
  }
});
