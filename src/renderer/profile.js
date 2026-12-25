const ROLE_INFO = {
  TOP: { label: 'Top', icon: '🛡️', color: '#f97316' },
  JUNGLE: { label: 'Jungle', icon: '🌿', color: '#22c55e' },
  MIDDLE: { label: 'Mid', icon: '⚡', color: '#38bdf8' },
  BOTTOM: { label: 'ADC', icon: '🏹', color: '#ef4444' },
  UTILITY: { label: 'Support', icon: '💎', color: '#a855f7' },
  ARAM: { label: 'ARAM', icon: '❄️', color: '#0ac8b9' },
  OTHER: { label: 'Other', icon: '🎮', color: '#94a3b8' }
};

let appState = { accounts: [], selectedAccountId: null, archiveCounts: {}, uiPrefs: {} };
let currentProfile = null;
const mhFilters = { queue: 'ALL', season: 'ALL', year: 'ALL', month: 'ALL', role: 'ALL', search: '', stackOnly: false, stackMinute: 'end' };
let activeDetailMatch = null;
let activeDetailMinute = 15;
let activeChartMetric = 'stacks';
let draftManualStacks = {};
let autoSaveTimer = null;
let uiPrefsTimer = null;
let activeLpQueue = 'SOLO';
let latestReleaseUrl = '';
const expandedMatchIds = new Set();
const activeMatchTabByGameId = {};
const activeTeamSubTabByGameId = {};
const drawerMinuteByGameId = {};
const drawerChartMetricByGameId = {};
const drawerNoteTimers = {};
const drawerStackTimers = {};
const drawerDraftStacks = {};
const autoHydratedOnce = new Set();
const singleMatchAiCache = {}; // { [gameId]: { loading, ok, provider, model, text, error } }
const selectedWardIndexByGameId = {};
const wardFilterByGameId = {};
const wardOnlyActiveByGameId = {};
const wardAutoHydrated = new Set();

function isRankedSoloOrFlex(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const qid = Number(obj.queueId || 0);
  if (qid > 0) {
    return qid === 420 || qid === 440;
  }
  const cat = String(obj.queueCategory || '').toUpperCase();
  const label = String(obj.queueLabel || '').toLowerCase();
  if (label.includes('clash')) return false;
  return cat === 'SOLO' || cat === 'FLEX';
}

function formatNumDE(n) {
  return (Number(n) || 0).toLocaleString('en-US');
}

function formatDurationDE(sec) {
  const m = Math.floor((sec || 0) / 60);
  const s = Math.floor((sec || 0) % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function getDDragonVersionFromIcon(url) {
  const match = String(url || '').match(/cdn\/([^/]+)\/img\//);
  return match ? match[1] : '16.22.1';
}

function renderMiniRuneIcons(runes) {
  const rd = window.POROMAC_RUNE_DATA;
  if (!rd || !runes) {
    return '<span class="opgg-rune-empty"></span><span class="opgg-rune-empty"></span>';
  }
  const keyIcon = rd.getRuneIcon(runes.perks?.[0]);
  const subIcon = rd.getTreeIcon(runes.subStyleId);
  return `
    ${keyIcon ? `<img class="opgg-mini-rune key" src="${keyIcon}" alt="" />` : '<span class="opgg-rune-empty"></span>'}
    ${subIcon ? `<img class="opgg-mini-rune sub" src="${subIcon}" alt="" />` : '<span class="opgg-rune-empty"></span>'}
  `;
}

function renderMiniSpellIcons(spells) {
  const list = Array.isArray(spells) ? spells.slice(0, 2) : [];
  if (!list.length) {
    return '<span class="opgg-spell-empty"></span><span class="opgg-spell-empty"></span>';
  }
  return Array.from({ length: 2 }, (_, i) => {
    const sp = list[i];
    return sp?.icon
      ? `<img class="opgg-mini-spell" src="${sp.icon}" alt="${escapeHtml(sp.name || '')}" title="${escapeHtml(sp.name || '')}" />`
      : '<span class="opgg-spell-empty"></span>';
  }).join('');
}

function renderSevenItems(items = [], trinket = null, cls = 'opgg-item') {
  const main = Array.from({ length: 6 }, (_, i) => {
    const it = items?.[i];
    return it?.icon
      ? `<img class="${cls}" src="${it.icon}" alt="" />`
      : `<span class="${cls}-empty"></span>`;
  }).join('');
  const tk = trinket?.icon
    ? `<img class="${cls} trinket" src="${trinket.icon}" alt="" />`
    : `<span class="${cls}-empty trinket"></span>`;
  return main + tk;
}

function getMultiKillLabel(m) {
  const det = m.details || m;
  const maxMulti = Number(det.largestMultiKill || m.largestMultiKill || 0);
  if (maxMulti >= 5 || det.pentaKills > 0) return 'Penta Kill';
  if (maxMulti === 4 || det.quadraKills > 0) return 'Quadra Kill';
  if (maxMulti === 3 || det.tripleKills > 0) return 'Triple Kill';
  if (maxMulti === 2 || det.doubleKills > 0) return 'Double Kill';
  return '';
}

function getPerformanceBadge(m) {
  const det = m.details || m;
  const spree = Number(det.largestKillingSpree || m.largestKillingSpree || 0);
  if (spree >= 5 || (m.kdaRatio >= 6 && m.win)) return 'Unstoppable';
  if (det.firstBloodKill) return 'First Blood';
  if (m.kdaRatio >= 4 && m.win) return 'Dominating';
  return '';
}

function renderOpggOverviewTab(m) {
  const sb = m.scoreboard;
  if (!sb || (!sb.BLUE?.length && !sb.RED?.length)) {
    return '<div class="opgg-loading-box">Loading 10-player scoreboard &amp; match analysis… (or click <strong>↻ Reload</strong> under <strong>Misc</strong>)</div>';
  }
  const blue = sb.BLUE || [];
  const red = sb.RED || [];
  const blueTeam = sb.teams?.[100] || { teamId: 100, win: Boolean(blue[0]?.win), totalKills: blue.reduce((s, p) => s + (p.kills || 0), 0), totalGold: blue.reduce((s, p) => s + (p.gold || 0), 0), barons: 0, dragons: 0, heralds: 0, voidgrubs: 0, towers: 0, inhibitors: 0 };
  const redTeam = sb.teams?.[200] || { teamId: 200, win: Boolean(red[0]?.win), totalKills: red.reduce((s, p) => s + (p.kills || 0), 0), totalGold: red.reduce((s, p) => s + (p.gold || 0), 0), barons: 0, dragons: 0, heralds: 0, voidgrubs: 0, towers: 0, inhibitors: 0 };

  const winnerFirst = blueTeam.win ? [ { players: blue, team: blueTeam, label: 'Blue Team' }, { players: red, team: redTeam, label: 'Red Team' } ]
    : [ { players: red, team: redTeam, label: 'Red Team' }, { players: blue, team: blueTeam, label: 'Blue Team' } ];

  const allP = [...blue, ...red];
  const maxDmg = Math.max(1, ...allP.map((p) => p.dmg || 0));
  const maxTaken = Math.max(1, ...allP.map((p) => p.dmgTaken || 0));

  const renderTeamTable = (group) => {
    const isWin = Boolean(group.team.win);
    const title = `${isWin ? 'Victory' : 'Defeat'} (${group.label})`;
    return `
      <table class="opgg-sb-table ${isWin ? 'win' : 'loss'}">
        <thead>
          <tr>
            <th style="text-align:left;"><span class="opgg-sb-title ${isWin ? 'win' : 'loss'}">${title}</span></th>
            <th>OP Score</th>
            <th>KDA</th>
            <th>Damage</th>
            <th>Wards</th>
            <th>CS</th>
            <th>Items</th>
          </tr>
        </thead>
        <tbody>
          ${group.players.map((p) => {
            const kdaCls = p.kdaRatio >= 4 ? 'high' : (p.kdaRatio >= 3 ? 'good' : (p.kdaRatio < 1.5 ? 'low' : ''));
            const tagCls = p.opTag === 'MVP' ? 'mvp' : (p.opTag === 'ACE' ? 'ace' : '');
            const dmgPct = Math.round(((p.dmg || 0) / maxDmg) * 100);
            const tknPct = Math.round(((p.dmgTaken || 0) / maxTaken) * 100);
            return `
              <tr class="${p.isMe ? 'me-row' : ''}">
                <td>
                  <div class="opgg-sb-player">
                    <div class="opgg-sb-champ-wrap">
                      <img class="opgg-sb-champ" src="${p.championIcon || ''}" alt="${escapeHtml(p.championName)}" />
                      <span class="opgg-sb-lv">${p.champLevel || 1}</span>
                    </div>
                    <div class="opgg-sb-icons-col">${renderMiniSpellIcons(p.spells)}</div>
                    <div class="opgg-sb-icons-col">${renderMiniRuneIcons(p.runes)}</div>
                    <div class="opgg-sb-name-wrap">
                      <strong>${escapeHtml(p.name)}</strong>
                      <small>${escapeHtml(p.championName)}</small>
                    </div>
                  </div>
                </td>
                <td class="opgg-center">
                  <div class="opgg-score-cell">
                    <strong>${Number(p.opScore || 5.0).toFixed(1)}</strong>
                    <span class="opgg-rank-pill ${tagCls}">${escapeHtml(p.opTag || `${p.opRank || '-'}.`)}</span>
                  </div>
                </td>
                <td class="opgg-center">
                  <div class="opgg-kda-cell">
                    <span>${p.kills}/${p.deaths}/${p.assists} (${p.kp || 0}%)</span>
                    <strong class="${kdaCls}">${Number(p.kdaRatio || 0).toFixed(2)}:1</strong>
                  </div>
                </td>
                <td>
                  <div class="opgg-dmg-dual">
                    <div>
                      <small>${formatNumDE(p.dmg)}</small>
                      <div class="opgg-hbar"><div class="fill-dealt" style="width:${dmgPct}%"></div></div>
                    </div>
                    <div>
                      <small>${formatNumDE(p.dmgTaken)}</small>
                      <div class="opgg-hbar"><div class="fill-taken" style="width:${tknPct}%"></div></div>
                    </div>
                  </div>
                </td>
                <td class="opgg-center">
                  <div class="opgg-wards-cell">
                    <strong>${p.controlWards || 0}</strong>
                    <small>${p.wardsPlaced || 0} / ${p.wardsKilled || 0}</small>
                  </div>
                </td>
                <td class="opgg-center">
                  <div class="opgg-cs-cell">
                    <strong>${p.cs || 0}</strong>
                    <small>${p.csPerMin || 0}/m</small>
                  </div>
                </td>
                <td>
                  <div class="opgg-sb-items">${renderSevenItems(p.items, p.trinket, 'opgg-sb-item')}</div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  };

  const leftT = winnerFirst[0].team;
  const rightT = winnerFirst[1].team;
  const totalK = Math.max(1, (leftT.totalKills || 0) + (rightT.totalKills || 0));
  const totalG = Math.max(1, (leftT.totalGold || 0) + (rightT.totalGold || 0));
  const leftKPct = ((leftT.totalKills || 0) / totalK) * 100;
  const leftGPct = ((leftT.totalGold || 0) / totalG) * 100;

  const objStrip = (t) => `
    <div class="opgg-obj-icons">
      <span title="Baron Nashor">👾 ${t.barons || 0}</span>
      <span title="Dragons">🐉 ${t.dragons || 0}</span>
      <span title="Voidgrubs">🐛 ${t.voidgrubs || 0}</span>
      <span title="Rift Herald">👁 ${t.heralds || 0}</span>
      <span title="Turrets">♜ ${t.towers || 0}</span>
      <span title="Inhibitors">◆ ${t.inhibitors || 0}</span>
    </div>
  `;

  return `
    <div class="opgg-overview-wrap">
      ${renderTeamTable(winnerFirst[0])}
      <div class="opgg-obj-bar">
        ${objStrip(leftT)}
        <div class="opgg-totals-bars">
          <div class="opgg-total-row">
            <span>${leftT.totalKills || 0}</span>
            <div class="opgg-split-bar"><div class="win" style="width:${leftKPct.toFixed(1)}%"></div><span class="bar-label">Total Kills</span></div>
            <span>${rightT.totalKills || 0}</span>
          </div>
          <div class="opgg-total-row">
            <span>${formatNumDE(leftT.totalGold)}</span>
            <div class="opgg-split-bar"><div class="win" style="width:${leftGPct.toFixed(1)}%"></div><span class="bar-label">Total Gold</span></div>
            <span>${formatNumDE(rightT.totalGold)}</span>
          </div>
        </div>
        ${objStrip(rightT)}
      </div>
      ${renderTeamTable(winnerFirst[1])}
    </div>
  `;
}

function renderOpggOpScoreTab(m) {
  const sb = m.scoreboard;
  if (!sb || (!sb.BLUE?.length && !sb.RED?.length)) {
    return '<div class="opgg-loading-box">No OP Scores loaded yet.</div>';
  }
  const all = [...(sb.BLUE || []), ...(sb.RED || [])].sort(
    (a, b) => (a.opRank || 99) - (b.opRank || 99) || (b.opScore || 0) - (a.opScore || 0)
  );
  const mins = Math.max(1, (m.gameDuration || 1) / 60);
  return `
    <div class="opgg-op-list">
      ${all.map((p) => {
        const tagCls = p.opTag === 'MVP' ? 'mvp' : (p.opTag === 'ACE' ? 'ace' : '');
        const pct = Math.max(5, Math.min(100, ((p.opScore || 0) / 10) * 100));
        return `
          <div class="opgg-op-row ${p.isMe ? 'me-row' : ''} ${p.win ? 'win' : 'loss'}">
            <span class="opgg-rank-pill ${tagCls}" style="min-width:44px;text-align:center;">${escapeHtml(p.opTag || `${p.opRank}.`)}</span>
            <img src="${p.championIcon || ''}" class="opgg-sb-champ" alt="" />
            <div style="min-width:140px;">
              <strong style="font-size:12px;color:#f1f5f9;">${escapeHtml(p.name)}</strong>
              <div style="font-size:10px;color:#94a3b8;">${escapeHtml(p.championName)} • ${p.win ? 'Victory' : 'Defeat'}</div>
            </div>
            <div class="opgg-op-bar-wrap">
              <strong style="color:#fde68a;width:32px;">${Number(p.opScore || 0).toFixed(1)}</strong>
              <div class="opgg-hbar" style="height:8px;flex:1;"><div style="height:100%;width:${pct}%;background:${p.win ? '#5383e8' : '#e84057'};border-radius:4px;"></div></div>
            </div>
            <div class="opgg-op-metrics">
              <span>${p.kills}/${p.deaths}/${p.assists} (${p.kp || 0}%)</span>
              <span>${Math.round((p.dmg || 0) / mins)} DPM</span>
              <span>${p.csPerMin || 0} CS/m</span>
              <span>VS ${p.visionScore || 0}</span>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderDonutMetricCard(title, winPlayers, losePlayers, getter) {
  const winVals = winPlayers.map((p) => Number(getter(p)) || 0);
  const loseVals = losePlayers.map((p) => Number(getter(p)) || 0);
  const winTotal = winVals.reduce((s, v) => s + v, 0);
  const loseTotal = loseVals.reduce((s, v) => s + v, 0);
  const sum = Math.max(1, winTotal + loseTotal);
  const maxOne = Math.max(1, ...winVals, ...loseVals);

  const r = 34;
  const circ = 2 * Math.PI * r;
  const winDash = (winTotal / sum) * circ;
  const loseDash = circ - winDash;

  const winBars = winPlayers.map((p, i) => {
    const val = winVals[i];
    const pct = Math.round((val / maxOne) * 100);
    return `
      <div class="ta-player-row left">
        <img src="${p.championIcon || ''}" alt="" />
        <div class="ta-bar-track"><div class="ta-bar-fill win" style="width:${pct}%"><span>${formatNumDE(val)}</span></div></div>
      </div>
    `;
  }).join('');

  const loseBars = losePlayers.map((p, i) => {
    const val = loseVals[i];
    const pct = Math.round((val / maxOne) * 100);
    return `
      <div class="ta-player-row right">
        <div class="ta-bar-track"><div class="ta-bar-fill loss" style="width:${pct}%"><span>${formatNumDE(val)}</span></div></div>
        <img src="${p.championIcon || ''}" alt="" />
      </div>
    `;
  }).join('');

  return `
    <div class="ta-donut-card">
      <div class="ta-card-title">${title}</div>
      <div class="ta-card-body">
        <div class="ta-col">${winBars}</div>
        <div class="ta-donut-wrap">
          <svg viewBox="0 0 90 90" width="90" height="90">
            <circle cx="45" cy="45" r="${r}" fill="none" stroke="#e84057" stroke-width="11" />
            <circle cx="45" cy="45" r="${r}" fill="none" stroke="#5383e8" stroke-width="11"
              stroke-dasharray="${winDash.toFixed(1)} ${loseDash.toFixed(1)}"
              transform="rotate(-90 45 45)" />
          </svg>
          <div class="ta-donut-center">
            <span class="win">${formatNumDE(winTotal)}</span>
            <span class="loss">${formatNumDE(loseTotal)}</span>
          </div>
        </div>
        <div class="ta-col">${loseBars}</div>
      </div>
    </div>
  `;
}

let hmTypeFilter = 'death';
let hmPhaseFilter = 'all';
let matchupSearchQuery = '';

function renderMatchH2HAndMapSection(m) {
  const sb = m?.scoreboard;
  const blue = Array.isArray(sb?.BLUE) ? sb.BLUE : [];
  const red = Array.isArray(sb?.RED) ? sb.RED : [];
  let me = blue.find((p) => p && p.isMe);
  let enemyTeam = red;
  if (!me) {
    me = red.find((p) => p && p.isMe);
    enemyTeam = blue;
  }
  const opp = me ? enemyTeam.find((p) => p && p.role && me.role && p.role === me.role && me.role !== 'OTHER') : null;

  const fmtVal = (v, kind) => {
    if (kind === 'k') return `${(Number(v || 0) / 1000).toFixed(1)}k`;
    if (kind === 'pct') return `${Math.round(Number(v || 0))}%`;
    return String(Math.round(Number(v || 0)));
  };

  let h2hHtml = '<div class="opgg-loading-box">No Head-to-Head lane opponent data yet — click <strong>↻ Reload</strong> under <strong>Misc</strong>.</div>';
  if (me && opp) {
    const rows = [
      { label: 'Gold', me: Number(me.gold) || 0, opp: Number(opp.gold) || 0, fmt: 'k' },
      { label: 'CS', me: Number(me.cs) || 0, opp: Number(opp.cs) || 0, fmt: 'int' },
      { label: 'Damage', me: Number(me.dmg) || 0, opp: Number(opp.dmg) || 0, fmt: 'k' },
      { label: 'Vision', me: Number(me.visionScore) || 0, opp: Number(opp.visionScore) || 0, fmt: 'int' },
      { label: 'KP%', me: Number(me.kp) || 0, opp: Number(opp.kp) || 0, fmt: 'pct' },
      { label: 'Obj/Turret', me: (Number(me.dmgToObjectives) || 0) + (Number(me.dmgToTurrets) || 0), opp: (Number(opp.dmgToObjectives) || 0) + (Number(opp.dmgToTurrets) || 0), fmt: 'k' },
      { label: 'Level', me: Number(me.champLevel) || 1, opp: Number(opp.champLevel) || 1, fmt: 'int' }
    ];
    h2hHtml = `
      <div class="h2h-card">
        <div class="h2h-head">
          <div class="h2h-side me"><img src="${escapeHtml(me.championIcon || '')}" alt="" /><span>${escapeHtml(me.championName || 'You')}</span></div>
          <span class="h2h-vs">VS</span>
          <div class="h2h-side opp"><span>${escapeHtml(opp.championName || 'Opponent')}</span><img src="${escapeHtml(opp.championIcon || '')}" alt="" /></div>
        </div>
        <div class="h2h-rows">
          ${rows.map((r) => {
            const total = Math.max(1, r.me + r.opp);
            const mePct = Math.round((r.me / total) * 100);
            const oppPct = 100 - mePct;
            const winCls = r.me > r.opp ? 'lead' : (r.me < r.opp ? 'trail' : '');
            return `
              <div class="h2h-row">
                <span class="h2h-val me ${winCls}">${fmtVal(r.me, r.fmt)}</span>
                <div class="h2h-bar-wrap">
                  <div class="h2h-lbl">${r.label}</div>
                  <div class="h2h-bar"><div class="h2h-fill me" style="width:${mePct}%"></div><div class="h2h-fill opp" style="width:${oppPct}%"></div></div>
                </div>
                <span class="h2h-val opp ${r.opp > r.me ? 'lead' : ''}">${fmtVal(r.opp, r.fmt)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  const events = Array.isArray(m?.combatEvents) ? m.combatEvents : [];
  const mapUrl = m?.wardAnalysis?.mapUrl || 'https://ddragon.leagueoflegends.com/cdn/15.22.1/img/map/map11.png';
  let mapHtml = '';
  if (events.length === 0) {
    mapHtml = '<div class="opgg-loading-box">No Kill/Death coordinates saved yet — click <strong>↻ Reload</strong> under <strong>Misc</strong>.</div>';
  } else {
    const pins = events
      .filter((e) => e.type === 'kill' || e.type === 'death')
      .map((e) => {
        const left = Math.max(2, Math.min(98, (Number(e.x) / 15000) * 100)).toFixed(1);
        const top = Math.max(2, Math.min(98, (1 - Number(e.y) / 15000) * 100)).toFixed(1);
        const title = `${e.type === 'death' ? '💀 Death' : '⚔️ Kill'} @${e.minute}m`;
        return `<span class="hm-dot ${e.type}" style="left:${left}%;top:${top}%;" title="${title}"></span>`;
      })
      .join('');
    const kills = events.filter((e) => e.type === 'kill').length;
    const deaths = events.filter((e) => e.type === 'death').length;
    mapHtml = `
      <div class="h2h-map-card">
        <div class="h2h-map-stage">
          <img src="${escapeHtml(mapUrl)}" alt="Summoner's Rift" />
          ${pins}
        </div>
        <div class="hm-legend">
          <span><i class="hm-key kill"></i> Kills (${kills})</span>
          <span><i class="hm-key death"></i> Deaths (${deaths})</span>
        </div>
      </div>
    `;
  }

  return `<div class="h2h-grid">${h2hHtml}${mapHtml}</div>`;
}

function renderOpggTeamAnalysisTab(m) {
  const gid = String(m.gameId);
  const sub = activeTeamSubTabByGameId[gid] || 'analysis';
  const sb = m.scoreboard;

  let bodyHtml = '';
  if (sub === 'timeline') {
    bodyHtml = renderInlineTimelineSection(m);
  } else if (sub === 'h2h') {
    bodyHtml = renderMatchH2HAndMapSection(m);
  } else if (!sb || (!sb.BLUE?.length && !sb.RED?.length)) {
    bodyHtml = '<div class="opgg-loading-box">No team analysis available yet — click <strong>↻ Reload</strong> under <strong>Misc</strong>.</div>';
  } else {
    const blue = sb.BLUE || [];
    const red = sb.RED || [];
    const winP = Boolean(blue[0]?.win) ? blue : red;
    const loseP = Boolean(blue[0]?.win) ? red : blue;
    bodyHtml = `
      <div class="ta-legend">
        <span><i class="dot win"></i> Winning Team</span>
        <span><i class="dot loss"></i> Losing Team</span>
      </div>
      <div class="opgg-team-grid">
        ${renderDonutMetricCard('Champion Kills', winP, loseP, (p) => p.kills)}
        ${renderDonutMetricCard('Gold', winP, loseP, (p) => p.gold)}
        ${renderDonutMetricCard('Damage', winP, loseP, (p) => p.dmg)}
        ${renderDonutMetricCard('Wards', winP, loseP, (p) => p.wardsPlaced)}
        ${renderDonutMetricCard('Damage Taken', winP, loseP, (p) => p.dmgTaken)}
        ${renderDonutMetricCard('CS', winP, loseP, (p) => p.cs)}
      </div>
    `;
  }

  return `
    <div class="ta-subtabs" data-gid="${gid}">
      <button type="button" class="ta-subtab ${sub === 'analysis' ? 'active' : ''}" data-tasub="analysis">Match Analysis</button>
      <button type="button" class="ta-subtab ${sub === 'timeline' ? 'active' : ''}" data-tasub="timeline">Timeline &amp; Gold Diff${m.stackSummary ? ' / Stacks' : ''}</button>
      <button type="button" class="ta-subtab ${sub === 'h2h' ? 'active' : ''}" data-tasub="h2h">🥊 Lane H2H &amp; Map</button>
    </div>
    ${bodyHtml}
  `;
}

function renderInlineTimelineSection(m) {
  const gid = String(m.gameId);
  const maxMin = Math.max(1, Math.floor((m.gameDuration || 60) / 60));
  const curMin = drawerMinuteByGameId[gid] ?? (maxMin >= 15 ? 15 : maxMin);
  const metric = drawerChartMetricByGameId[gid] || (m.stackSummary ? 'stacks' : 'gold');
  const frame = getFrameAtMinute(m, curMin);
  const stInfo = m.stackSummary ? getStackAtMinuteFromMatch(m, curMin) : null;
  const meta = m.stackSummary?.champion || null;

  let series = [];
  let lineColor = '#f59e0b';
  let milestones = [];
  if (metric === 'stacks' && m.stackSummary) {
    series = (m.stackSummary.points || []).map((p) => ({ x: p.minute, y: p.stacks, source: p.source }));
    milestones = m.stackSummary.champion?.milestones || [];
  } else if (Array.isArray(m.minuteFrames) && m.minuteFrames.length > 0) {
    series = m.minuteFrames.map((f) => ({ x: f.minute, y: f[metric] || 0, source: 'timeline' }));
    lineColor = metric === 'gold' ? '#eab308' : (metric === 'cs' ? '#22c55e' : '#38bdf8');
  }

  let chartSvg = '<div style="padding:20px;text-align:center;color:#94a3b8;font-size:12px;">No minute-by-minute timeline data available yet.</div>';
  if (series.length >= 2) {
    const W = 880, H = 175, padL = 44, padR = 16, padT = 14, padB = 24;
    const maxX = Math.max(1, series[series.length - 1].x);
    const maxY = Math.max(10, ...series.map((p) => p.y), ...(metric === 'stacks' ? milestones : []));
    const sx = (x) => padL + (x / maxX) * (W - padL - padR);
    const sy = (y) => padT + (1 - y / maxY) * (H - padT - padB);
    const pathD = series.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
    const areaD = `${pathD} L${sx(series[series.length - 1].x).toFixed(1)},${H - padB} L${sx(series[0].x).toFixed(1)},${H - padB} Z`;
    const curX = curMin === 'end' ? sx(maxX) : sx(Math.min(maxX, Number(curMin) || 0));
    const msLines = milestones.map((ms) => `<line x1="${padL}" y1="${sy(ms)}" x2="${W - padR}" y2="${sy(ms)}" stroke="rgba(250,204,21,0.35)" stroke-dasharray="4 4" /><text x="${W - padR - 4}" y="${sy(ms) - 3}" fill="#fde68a" font-size="9" text-anchor="end">${ms}</text>`).join('');
    const manualDots = series.filter((p) => p.source === 'manual').map((p) => `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="4" fill="#34d399" stroke="#0f172a" stroke-width="1.5" />`).join('');
    chartSvg = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
        <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="rgba(255,255,255,0.12)" />
        ${msLines}
        <line x1="${curX}" y1="${padT}" x2="${curX}" y2="${H - padB}" stroke="rgba(10,200,185,0.55)" stroke-dasharray="3 3" />
        <path d="${areaD}" fill="${lineColor}" fill-opacity="0.16" />
        <path d="${pathD}" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        ${manualDots}
        <text x="${padL - 6}" y="${padT + 8}" fill="#94a3b8" font-size="9" text-anchor="end">${maxY}</text>
        <text x="${padL}" y="${H - 7}" fill="#94a3b8" font-size="9">0m</text>
        <text x="${W - padR}" y="${H - 7}" fill="#94a3b8" font-size="9" text-anchor="end">${maxX}m</text>
      </svg>
    `;
  }

  const draft = drawerDraftStacks[gid] || m.manualStacks || {};
  const stackEditor = meta ? `
    <div class="opgg-inline-stack-editor" data-gid="${gid}">
      <div class="md-editor-head">
        <div class="panel-label" style="margin:0;">${meta.icon} EXACT ${escapeHtml(meta.passiveName.toUpperCase())} VALUES (AUTO-SAVE)</div>
        <span class="md-source-legend" id="inlineStackHint_${gid}">${Object.keys(draft).length > 0 ? `✅ ${Object.keys(draft).length} checkpoint(s) saved` : 'Timeline estimate (~)'}</span>
      </div>
      <div class="md-stack-inputs-grid">
        ${['5', '10', '15', '20', '25', '30', 'end'].map((cp) => `
          <label><span>${cp === 'end' ? 'End' : `@${cp}m`}</span><input type="number" min="0" max="9999" data-igid="${gid}" data-icp="${cp}" value="${draft[cp] !== undefined ? draft[cp] : ''}" placeholder="—" /></label>
        `).join('')}
      </div>
    </div>
  ` : '';

  // @10 / @15 Lane-Diff chips & Team Gold Advantage Graph
  const ld = m.laneDiffs || {};
  const fmtDiff = (v, suffix = '') => {
    if (!Number.isFinite(v)) return '—';
    const r = Math.round(v);
    return `${r >= 0 ? '+' : ''}${r}${suffix}`;
  };
  const diffCls = (v) => (!Number.isFinite(v) ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const laneDiffBar = (Number.isFinite(ld.csd10) || Number.isFinite(ld.gd15) || Number.isFinite(ld.csd15)) ? `
    <div class="ld-chip-row">
      <span class="ld-chip ${diffCls(ld.csd10)}">CSD@10 <strong>${fmtDiff(ld.csd10)}</strong></span>
      <span class="ld-chip ${diffCls(ld.gd10)}">GD@10 <strong>${fmtDiff(ld.gd10, 'g')}</strong></span>
      <span class="ld-chip ${diffCls(ld.csd15)}">CSD@15 <strong>${fmtDiff(ld.csd15)}</strong></span>
      <span class="ld-chip ${diffCls(ld.gd15)}">GD@15 <strong>${fmtDiff(ld.gd15, 'g')}</strong></span>
      <span class="ld-chip ${diffCls(ld.xpd15)}">XPD@15 <strong>${fmtDiff(ld.xpd15)}</strong></span>
    </div>
  ` : '';

  const tgdPts = Array.isArray(m.minuteFrames)
    ? m.minuteFrames.filter((f) => Number.isFinite(f.teamGoldDiff)).map((f) => ({ m: f.minute, d: f.teamGoldDiff }))
    : [];
  let goldDiffCard = '';
  if (tgdPts.length >= 2) {
    const GW = 880, GH = 140, gpL = 48, gpR = 16, gpT = 14, gpB = 22;
    const maxM = Math.max(1, tgdPts[tgdPts.length - 1].m);
    const maxAbs = Math.max(1500, ...tgdPts.map((p) => Math.abs(p.d)));
    const gx = (x) => gpL + (x / maxM) * (GW - gpL - gpR);
    const gy = (y) => gpT + (0.5 - (y / (2 * maxAbs))) * (GH - gpT - gpB);
    const zeroY = gy(0);
    const linePath = tgdPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${gx(p.m).toFixed(1)},${gy(p.d).toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${gx(tgdPts[tgdPts.length - 1].m).toFixed(1)},${zeroY.toFixed(1)} L${gx(tgdPts[0].m).toFixed(1)},${zeroY.toFixed(1)} Z`;
    let maxLead = 0, maxLeadMin = 0, maxDef = 0, maxDefMin = 0;
    for (const p of tgdPts) {
      if (p.d > maxLead) { maxLead = p.d; maxLeadMin = p.m; }
      if (p.d < maxDef) { maxDef = p.d; maxDefMin = p.m; }
    }
    let swingBadge = '';
    if (!m.win && maxLead >= 2000) swingBadge = `<span class="swing-badge throw">⚠️ Lead Lost: +${(maxLead / 1000).toFixed(1)}k @${maxLeadMin}m</span>`;
    else if (m.win && maxDef <= -2000) swingBadge = `<span class="swing-badge comeback">🔥 Comeback from ${(maxDef / 1000).toFixed(1)}k @${maxDefMin}m</span>`;

    const gradId = `tgdGrad_${gid.replace(/[^a-zA-Z0-9]/g, '')}`;
    goldDiffCard = `
      <div class="gold-diff-card">
        <div class="gd-head">
          <span>⚖️ Team Gold Advantage</span>
          <div class="gd-meta">Peak: <strong class="pos">+${(maxLead / 1000).toFixed(1)}k</strong> • Low: <strong class="neg">${(maxDef / 1000).toFixed(1)}k</strong> ${swingBadge}</div>
        </div>
        <svg viewBox="0 0 ${GW} ${GH}" style="width:100%;height:auto;display:block;">
          <defs>
            <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.4" />
              <stop offset="50%" stop-color="#38bdf8" stop-opacity="0.06" />
              <stop offset="50%" stop-color="#f87171" stop-opacity="0.06" />
              <stop offset="100%" stop-color="#f87171" stop-opacity="0.4" />
            </linearGradient>
          </defs>
          <line x1="${gpL}" y1="${zeroY.toFixed(1)}" x2="${GW - gpR}" y2="${zeroY.toFixed(1)}" stroke="rgba(255,255,255,0.22)" stroke-dasharray="4 3" />
          <path d="${areaPath}" fill="url(#${gradId})" />
          <path d="${linePath}" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-linejoin="round" />
          <text x="${gpL - 6}" y="${gpT + 8}" fill="#7dd3fc" font-size="9" text-anchor="end">+${(maxAbs / 1000).toFixed(1)}k</text>
          <text x="${gpL - 6}" y="${zeroY + 3}" fill="#94a3b8" font-size="9" text-anchor="end">0</text>
          <text x="${gpL - 6}" y="${GH - gpB}" fill="#fca5a5" font-size="9" text-anchor="end">-${(maxAbs / 1000).toFixed(1)}k</text>
          <text x="${gpL}" y="${GH - 6}" fill="#94a3b8" font-size="9">0m</text>
          <text x="${GW - gpR}" y="${GH - 6}" fill="#94a3b8" font-size="9" text-anchor="end">${maxM}m</text>
        </svg>
      </div>
    `;
  }

  return `
    ${laneDiffBar}
    <div class="opgg-tl-toolbar" data-gid="${gid}">
      <div class="chip-row">
        ${['5', '10', '15', '20', '25', '30', 'end'].map((mv) => `
          <button type="button" class="chip inline-min-chip ${String(curMin) === mv ? 'active' : ''}" data-gid="${gid}" data-min="${mv}">${mv === 'end' ? 'End' : `@${mv}m`}</button>
        `).join('')}
      </div>
      <div class="chip-row">
        ${m.stackSummary ? `<button type="button" class="chip inline-metric-chip ${metric === 'stacks' ? 'active' : ''}" data-gid="${gid}" data-metric="stacks">🔥 Stacks</button>` : ''}
        <button type="button" class="chip inline-metric-chip ${metric === 'gold' ? 'active' : ''}" data-gid="${gid}" data-metric="gold">💰 Gold</button>
        <button type="button" class="chip inline-metric-chip ${metric === 'cs' ? 'active' : ''}" data-gid="${gid}" data-metric="cs">🌾 CS</button>
        <button type="button" class="chip inline-metric-chip ${metric === 'level' ? 'active' : ''}" data-gid="${gid}" data-metric="level">⭐ Level</button>
      </div>
    </div>
    <div class="md-snapshot-grid" style="margin-bottom:10px;">
      ${meta && stInfo ? `<div class="md-kpi-card" style="border-color:rgba(245,158,11,0.5);"><span>${meta.icon} ${escapeHtml(meta.passiveName)}</span><strong style="color:#fde68a;">${stInfo.source === 'estimated' ? '~' : ''}${stInfo.stacks}</strong><small>${stInfo.source === 'manual' ? '✅ Exact' : (stInfo.source === 'live' ? '📡 Live API' : '~ Estimated')}</small></div>` : ''}
      ${frame ? `<div class="md-kpi-card"><span>🌾 CS @${frame.minute}m</span><strong>${frame.cs}</strong><small>${Number.isFinite(frame.csDiff) ? `${frame.csDiff >= 0 ? '+' : ''}${frame.csDiff} vs Lane` : '—'}</small></div>
        <div class="md-kpi-card"><span>💰 GOLD @${frame.minute}m</span><strong>${(frame.gold / 1000).toFixed(1)}k</strong><small>${Number.isFinite(frame.goldDiff) ? `${frame.goldDiff >= 0 ? '+' : ''}${Math.round(frame.goldDiff)}g` : '—'}</small></div>
        <div class="md-kpi-card"><span>⭐ LEVEL &amp; KDA</span><strong>Lv. ${frame.level || 1}</strong><small>${frame.kills || 0}/${frame.deaths || 0}/${frame.assists || 0}</small></div>` : ''}
    </div>
    <div class="md-chart-wrap" style="margin-bottom:10px;">${chartSvg}</div>
    ${goldDiffCard}
    ${stackEditor}
  `;
}

function renderOpggBuildTab(m) {
  // 1. Item-Builds grouped by minute (collapsing duplicates with count badge)
  const bo = Array.isArray(m.buildOrder) ? m.buildOrder : [];
  let buildHtml = '<div class="opgg-loading-box">No item timeline saved — click <strong>↻ Reload</strong> under <strong>Misc</strong>.</div>';
  if (bo.length > 0) {
    const groups = [];
    for (const it of bo) {
      const min = Number(it.minute) || 0;
      let grp = groups.length > 0 && groups[groups.length - 1].minute === min ? groups[groups.length - 1] : null;
      if (!grp) {
        grp = { minute: min, items: [] };
        groups.push(grp);
      }
      const existing = grp.items.find((x) => Number(x.itemId) === Number(it.itemId));
      if (existing) existing.count++;
      else grp.items.push({ itemId: it.itemId, icon: it.icon, count: 1 });
    }
    buildHtml = `
      <div class="opgg-build-flow">
        ${groups.map((g, gi) => `
          ${gi > 0 ? '<span class="opgg-build-arrow">›</span>' : ''}
          <div class="opgg-build-group">
            <div class="opgg-build-items-row">
              ${g.items.map((it) => `
                <div class="opgg-build-item">
                  <img src="${it.icon}" alt="" />
                  ${it.count > 1 ? `<span class="opgg-item-cnt">${it.count}</span>` : ''}
                </div>
              `).join('')}
            </div>
            <div class="opgg-build-min">${g.minute}m</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  // 2. Skill-Reihenfolge (Q > W > E priority + 1..18 grid)
  const sk = m.skillOrder;
  let skillHtml = '<div style="font-size:11.5px;color:#94a3b8;">No skill order available in timeline.</div>';
  if (sk && Array.isArray(sk.levels) && sk.levels.length > 0) {
    const prio = Array.isArray(sk.priority) ? sk.priority : ['Q', 'W', 'E'];
    skillHtml = `
      <div class="opgg-skill-prio">
        ${prio.map((l, i) => `${i > 0 ? '<span class="opgg-build-arrow">›</span>' : ''}<div class="opgg-skill-prio-box ${l}">${l}</div>`).join('')}
      </div>
      <div class="opgg-skill-grid">
        ${sk.levels.slice(0, 18).map((l, idx) => `
          <div class="opgg-skill-cell ${l}" title="Level ${idx + 1}: ${l}">${l}</div>
        `).join('')}
      </div>
    `;
  }

  // 3. Visual 3-Column Rune & Shard Matrix
  const rd = window.POROMAC_RUNE_DATA;
  const rData = m.runes;
  let runeHtml = '<div style="font-size:11.5px;color:#94a3b8;">No rune data saved for this match.</div>';
  if (rd && rData && rData.primaryStyleId) {
    const activePerks = new Set((rData.perks || []).map(Number));
    const pTree = rd.getTree(rData.primaryStyleId);
    const sTree = rd.getTree(rData.subStyleId);
    const statPerks = Array.isArray(rData.statPerks) ? rData.statPerks.map(Number) : [0, 0, 0];

    const renderTreeCol = (tree, isSecondary) => {
      if (!tree) return '';
      const rows = isSecondary ? tree.rows.slice(1) : tree.rows;
      return `
        <div class="opgg-rune-col">
          <div class="opgg-rune-tree-head"><img src="${tree.icon}" alt="" /></div>
          ${rows.map((row, ri) => `
            <div class="opgg-rune-row ${!isSecondary && ri === 0 ? 'keystone-row' : ''}">
              ${row.map((r) => `
                <div class="opgg-rune-node ${activePerks.has(r.id) ? 'active' : ''}" style="${activePerks.has(r.id) ? `border-color:${tree.color};` : ''}" title="${escapeHtml(r.name)}">
                  <img src="${r.icon}" alt="${escapeHtml(r.name)}" />
                </div>
              `).join('')}
            </div>
          `).join('')}
          <div class="opgg-rune-tree-name">${escapeHtml(tree.name)}</div>
        </div>
      `;
    };

    const shardCol = `
      <div class="opgg-rune-col shards-col">
        <div class="opgg-rune-tree-head" style="height:26px;"></div>
        ${rd.SHARD_ROWS.map((row, ri) => `
          <div class="opgg-rune-row shard-row">
            ${row.map((sh) => `
              <div class="opgg-shard-node ${statPerks[ri] === sh.id ? 'active' : ''}" title="${escapeHtml(sh.name)}">${sh.icon}</div>
            `).join('')}
          </div>
        `).join('')}
        <div class="opgg-rune-tree-name">Shards</div>
      </div>
    `;

    runeHtml = `<div class="opgg-rune-matrix">${renderTreeCol(pTree, false)}${renderTreeCol(sTree, true)}${shardCol}</div>`;
  }

  return `
    <div class="opgg-build-section">
      <div class="opgg-section-head">Item Builds</div>
      <div class="opgg-section-box">${buildHtml}</div>
    </div>
    <div class="opgg-build-section">
      <div class="opgg-section-head">Skill Order</div>
      <div class="opgg-section-box">${skillHtml}</div>
    </div>
    <div class="opgg-build-section">
      <div class="opgg-section-head">Runes</div>
      <div class="opgg-section-box">${runeHtml}</div>
    </div>
  `;
}

function renderOpggMiscTab(m) {
  const det = m.details || m;
  const kv = (l, v) => `<div class="md-kv-row"><span>${l}</span><strong>${v}</strong></div>`;
  const insights = Array.isArray(det.insights) ? det.insights : [];
  return `
    <div class="md-two-col">
      <div class="md-section">
        <div class="panel-label">COMBAT &amp; SURVIVAL</div>
        <div class="md-kv-list">
          ${kv('Damage Taken', formatNumDE(det.totalDamageTaken ?? m.totalDamageTaken))}
          ${kv('Self-Mitigated Damage', formatNumDE(det.damageSelfMitigated ?? m.damageSelfMitigated))}
          ${kv('Total Healing', formatNumDE(det.totalHeal ?? m.totalHeal))}
          ${kv('Ally Shielding', formatNumDE(det.totalDamageShieldedOnTeammates ?? m.totalDamageShieldedOnTeammates))}
          ${kv('Largest Critical Strike', formatNumDE(det.largestCriticalStrike ?? m.largestCriticalStrike))}
          ${kv('CC Time', `${det.timeCCingOthers ?? m.timeCCingOthers ?? 0}s`)}
          ${kv('Time Spent Dead', formatDuration(det.totalTimeSpentDead ?? m.totalTimeSpentDead ?? 0))}
        </div>
      </div>
      <div class="md-section">
        <div class="panel-label">OBJECTIVES &amp; VISION</div>
        <div class="md-kv-list">
          ${kv('Turret Damage', formatNumDE(det.damageDealtToTurrets ?? m.damageDealtToTurrets))}
          ${kv('Objective Damage', formatNumDE(det.damageDealtToObjectives ?? m.damageDealtToObjectives))}
          ${kv('Turrets Destroyed', det.turretKills ?? m.turretKills ?? 0)}
          ${kv('Inhibitors Destroyed', det.inhibitorKills ?? m.inhibitorKills ?? 0)}
          ${kv('Wards Placed / Destroyed', `${det.wardsPlaced ?? m.wardsPlaced ?? 0} / ${det.wardsKilled ?? m.wardsKilled ?? 0}`)}
          ${kv('Control Wards Bought', det.visionWardsBoughtInGame ?? m.visionWardsBoughtInGame ?? 0)}
          ${kv('Double / Triple / Quadra / Penta', `${det.doubleKills ?? 0} / ${det.tripleKills ?? 0} / ${det.quadraKills ?? 0} / ${det.pentaKills ?? 0}`)}
        </div>
      </div>
    </div>
    ${insights.length ? `<div class="md-section" style="margin-top:10px;"><div class="panel-label">COACHING INSIGHTS</div><div class="md-insights-list">${insights.map((ins) => `<div class="md-insight-card ${ins.type || ''}"><strong>${escapeHtml(ins.label)}</strong><div style="color:#cbd5e1;margin-top:3px;">${escapeHtml(ins.detail)}</div></div>`).join('')}</div></div>` : ''}
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
      <button type="button" class="btn ghost inline-refresh-btn" data-gid="${m.gameId}">↻ Reload Timeline &amp; Details</button>
      <button type="button" class="btn secondary inline-replay-btn" data-gid="${m.gameId}">▶ Launch 3D Replay</button>
    </div>
  `;
}

function renderOpggAiTab(m) {
  const gid = String(m.gameId);
  const state = singleMatchAiCache[gid];

  if (!state) {
    return `
      <div class="opgg-ai-box">
        <div class="opgg-ai-intro">
          <div>
            <strong>🤖 Single-Game AI Coaching (${escapeHtml(m.championName || 'Champion')})</strong>
            <div style="font-size:11px;color:#94a3b8;margin-top:2px;">Analyzes this exact match: ✅ What went well &amp; ❌ what went wrong.</div>
          </div>
          <button type="button" class="btn ai-btn opgg-run-ai-btn" data-gid="${gid}">✨ Analyze Match</button>
        </div>
      </div>
    `;
  }

  if (state.loading) {
    return `
      <div class="opgg-ai-box">
        <div class="ai-hub-result-head"><span>🤖 AI ANALYZING YOUR ${escapeHtml(m.championName || '')} MATCH...</span></div>
        <div style="font-size:12px;color:#94a3b8;">Loading match details &amp; generating strengths/mistakes breakdown...</div>
      </div>
    `;
  }

  if (!state.ok) {
    return `
      <div class="opgg-ai-box">
        <div class="ai-hub-result-head">
          <span>⚠️ AI ANALYSIS ERROR</span>
          <button type="button" class="btn ai-btn opgg-run-ai-btn" data-gid="${gid}" style="padding:4px 10px;font-size:11px;">↻ Retry</button>
        </div>
        <div class="ai-hub-result-err">${formatHubAiMarkdown(state.error || 'Unknown error')}</div>
      </div>
    `;
  }

  return `
    <div class="opgg-ai-box">
      <div class="ai-hub-result-head">
        <span>✨ AI SINGLE-GAME COACH (${escapeHtml(state.provider || 'AI')} • ${escapeHtml(state.model || '')})</span>
        <button type="button" class="btn ghost opgg-run-ai-btn" data-gid="${gid}" style="padding:3px 9px;font-size:10px;">↻ Re-analyze</button>
      </div>
      <div class="opgg-ai-body">${formatHubAiMarkdown(state.text)}</div>
    </div>
  `;
}

async function runSingleMatchAiAnalysis(gameId) {
  const gid = String(gameId);
  if (!currentProfile) return;
  let matchObj = (currentProfile.matches || []).find((x) => String(x.gameId) === gid);
  if (!matchObj || !isRankedSoloOrFlex(matchObj)) return;

  expandedMatchIds.add(gid);
  activeMatchTabByGameId[gid] = 'ai';
  singleMatchAiCache[gid] = { loading: true };
  renderMatchHistory();

  // Ensure deep match details (scoreboard, KP, wards, lanePhase) are hydrated first if missing
  if (!matchObj.detailsFetchedAt && appState.selectedAccountId) {
    try {
      const detRes = await window.poromac.getMatchDetails({
        accountId: appState.selectedAccountId,
        gameId: Number(gid),
        forceRefresh: false
      });
      if (detRes?.ok && detRes.match) {
        const idx = (currentProfile.matches || []).findIndex((x) => String(x.gameId) === gid);
        if (idx >= 0) {
          currentProfile.matches[idx] = { ...currentProfile.matches[idx], ...detRes.match };
          matchObj = currentProfile.matches[idx];
        }
      }
    } catch (e) {
      // Proceed with available match stats
    }
  }

  let res;
  try {
    res = await window.poromac.runAiAnalysis({
      type: 'singleMatch',
      payload: { match: matchObj }
    });
  } catch (err) {
    res = { ok: false, error: err?.message || 'AI connection error.' };
  }

  singleMatchAiCache[gid] = {
    loading: false,
    ok: Boolean(res?.ok),
    provider: res?.provider,
    model: res?.model,
    text: res?.text,
    error: res?.error
  };
  renderMatchHistory();
}

function getFilteredWardsForMatch(wards, filterKey) {
  if (!Array.isArray(wards)) return [];
  switch (filterKey) {
    case 'improvable':
      return wards.filter((w) => w.rating !== 'optimal');
    case 'control':
      return wards.filter((w) => w.wardType === 'CONTROL_WARD');
    case 'early':
    case 'mid':
    case 'late':
      return wards.filter((w) => w.phase === filterKey);
    default:
      return wards;
  }
}

function renderOpggWardsTab(m) {
  const gid = String(m.gameId);
  if (m.queueCategory === 'ARAM' || Number(m.queueId) === 450) {
    return `<div class="ward-empty-box">❄️ Summoner's Rift ward analysis is unavailable in ARAM.</div>`;
  }

  const wa = m.wardAnalysis;
  if (!wa) {
    const loading = wardAutoHydrated.has(gid) && !m.wardAnalysis;
    return `
      <div class="ward-empty-box">
        <div>
          <strong>${loading ? '⏳ Loading match timeline & analyzing every ward...' : '👁️ Ward placement analysis not loaded yet'}</strong>
          <div style="font-size:11px;color:#94a3b8;margin-top:4px;">Evaluates every ward you placed on Summoner's Rift and marks better spots directly on the minimap.</div>
        </div>
        <button type="button" class="btn ghost ward-reload-btn" data-gid="${gid}">🔄 Load Timeline &amp; Wards</button>
      </div>
    `;
  }

  const allWards = Array.isArray(wa.wards) ? wa.wards : [];
  const sum = wa.summary || {
    totalWards: allWards.length,
    controlWards: 0,
    optimalCount: 0,
    okCount: 0,
    suboptimalCount: 0,
    avgScore: 0,
    grade: '—',
    takeaways: []
  };

  if (allWards.length === 0) {
    const reason = wa.missingWardEventsReason;
    const placedStat = m.wardsPlaced || wa.wardsPlacedStat || 0;
    if (reason === 'lcu_stripped_needs_riot_key') {
      return `
        <div class="ward-empty-box">
          <div>
            <strong>🔑 Riot API key required for individual ward positions</strong>
            <div style="font-size:11.5px;color:#cbd5e1;margin-top:4px;">
              You placed <strong>${placedStat} wards</strong> this game (Vision Score ${m.visionScore || 0}) — unfortunately, the local League Client (LCU) does not include individual <code>WARD_PLACED</code> events in its timeline.
            </div>
            <div style="font-size:11px;color:#94a3b8;margin-top:4px;">
              Add a free key from <strong>developer.riotgames.com</strong> under <strong>🔑 Riot API Key</strong> on the left and click <strong>🔄 Load Timeline &amp; Wards</strong> — every ward will then be scored on the minimap with <strong>★ Better Spot</strong> markers.
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn secondary ward-open-riot-key-btn">🔑 Add Riot API Key</button>
            <button type="button" class="btn ghost ward-reload-btn" data-gid="${gid}">🔄 Load Timeline &amp; Wards</button>
          </div>
        </div>
      `;
    }
    if (reason === 'riot_key_invalid') {
      return `
        <div class="ward-empty-box">
          <div>
            <strong>⚠️ Riot API key expired or invalid</strong>
            <div style="font-size:11.5px;color:#cbd5e1;margin-top:4px;">
              Riot dev API keys expire after 24 hours. Please enter a new key to load all <strong>${placedStat} wards</strong> from the Match-V5 timeline.
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn secondary ward-open-riot-key-btn">🔑 Enter New Riot API Key</button>
            <button type="button" class="btn ghost ward-reload-btn" data-gid="${gid}">↻ Retry</button>
          </div>
        </div>
      `;
    }
    if (reason === 'riot_rate_limited') {
      return `
        <div class="ward-empty-box">
          <div>
            <strong>⏳ Riot API rate limit hit — wait briefly &amp; retry</strong>
            <div style="font-size:11.5px;color:#cbd5e1;margin-top:4px;">
              Riot caps free development keys to a few requests per second / 2 minutes. Wait a moment and reload the <strong>${placedStat} wards</strong> from the Match-V5 timeline.
            </div>
          </div>
          <button type="button" class="btn secondary ward-reload-btn" data-gid="${gid}">🔄 Load Timeline &amp; Wards</button>
        </div>
      `;
    }
    return `
      <div class="ward-empty-box">
        <div>
          <strong>👁️ No placed wards found in timeline</strong>
          <div style="font-size:11px;color:#94a3b8;margin-top:4px;">Either no wards were placed this match or the match timeline contains no <code>WARD_PLACED</code> events.</div>
        </div>
        <button type="button" class="btn ghost ward-reload-btn" data-gid="${gid}">↻ Reload</button>
      </div>
    `;
  }

  const filterKey = wardFilterByGameId[gid] || 'all';
  const filtered = getFilteredWardsForMatch(allWards, filterKey);
  const onlyActive = Boolean(wardOnlyActiveByGameId[gid]);
  const rawSelIdx = Number(selectedWardIndexByGameId[gid] || 0);
  const safeSelIdx = filtered.length > 0 ? Math.max(0, Math.min(filtered.length - 1, rawSelIdx)) : 0;
  selectedWardIndexByGameId[gid] = safeSelIdx;
  const activeWard = filtered[safeSelIdx] || null;
  const mapUrl = wa.mapUrl || `https://ddragon.leagueoflegends.com/cdn/${getDDragonVersionFromIcon(m.championIcon)}/img/map/map11.png`;

  const gradeClass =
    sum.grade === 'S' || sum.grade === 'A'
      ? 'good'
      : sum.grade === 'B'
      ? 'ok'
      : 'bad';

  const sourceHint =
    wa.positionSourceSummary === 'exact'
      ? '📍 Exact Riot coordinates'
      : wa.positionSourceSummary === 'mixed'
      ? '📍 Partially exact, partially reconstructed from timeline'
      : '📍 Positions reconstructed from match timeline (with recall/death guards)';

  const markerId = `wardArrow_${gid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const target = activeWard?.betterSpot || null;
  const ax = activeWard ? activeWard.normX * 100 : 0;
  const ay = activeWard ? activeWard.normY * 100 : 0;
  const tx = target ? target.normX * 100 : 0;
  const ty = target ? target.normY * 100 : 0;

  const arrowSvg =
    activeWard && target
      ? `
      <svg class="ward-arrow-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <marker id="${markerId}" markerWidth="5" markerHeight="5" refX="3.6" refY="2.5" orient="auto">
            <polygon points="0 0, 5 2.5, 0 5" fill="#fbbf24" />
          </marker>
        </defs>
        <line x1="${ax.toFixed(2)}" y1="${ay.toFixed(2)}" x2="${tx.toFixed(2)}" y2="${ty.toFixed(2)}"
              stroke="rgba(10, 14, 24, 0.85)" stroke-width="1.9" stroke-linecap="round" />
        <line x1="${ax.toFixed(2)}" y1="${ay.toFixed(2)}" x2="${tx.toFixed(2)}" y2="${ty.toFixed(2)}"
              stroke="#fbbf24" stroke-width="1.1" stroke-dasharray="2.4 1.6" stroke-linecap="round"
              marker-end="url(#${markerId})" />
      </svg>
      <div class="ward-target-pin" style="left:${tx.toFixed(2)}%;top:${ty.toFixed(2)}%;" title="Better Spot: ${escapeHtml(target.name)}">
        <span>★</span>
        <div class="ward-target-label ${ty < 18 ? 'below' : ''} ${tx > 72 ? 'align-right' : tx < 28 ? 'align-left' : ''}">★ ${escapeHtml(target.name)}</div>
      </div>
    `
      : '';

  const pinsToRender = onlyActive && activeWard ? [activeWard] : filtered;
  const pinsHtml = pinsToRender
    .map((w) => {
      const isSelected = activeWard && w.index === activeWard.index;
      const typeCls = w.wardType === 'CONTROL_WARD' ? 'pink' : w.wardType === 'BLUE_TRINKET' ? 'blue' : '';
      return `<button type="button" class="ward-pin ${w.rating} ${typeCls} ${isSelected ? 'active' : ''}" data-gid="${gid}" data-windex="${w.index}" style="left:${(w.normX * 100).toFixed(2)}%;top:${(w.normY * 100).toFixed(2)}%;" title="#${w.index} (${w.timeLabel}) ${escapeHtml(w.zoneName)} • ${w.score}/100">${w.index}</button>`;
    })
    .join('');

  const takeawaysHtml = (sum.takeaways || [])
    .map((t) => `<span class="ward-takeaway">${escapeHtml(t)}</span>`)
    .join('');

  const filterDef = [
    ['all', `All (${allWards.length})`],
    ['improvable', `🔴 Improvable (${allWards.filter((w) => w.rating !== 'optimal').length})`],
    ['control', `🩷 Control (${sum.controlWards})`],
    ['early', 'Early'],
    ['mid', 'Mid'],
    ['late', 'Late']
  ];

  const filtersHtml = filterDef
    .map(
      ([key, label]) =>
        `<button type="button" class="ward-filter-chip ${filterKey === key ? 'active' : ''}" data-gid="${gid}" data-wfilter="${key}">${label}</button>`
    )
    .join('');

  const detailCardHtml = activeWard
    ? `
      <div class="ward-stepper">
        <button type="button" class="ward-step-btn" data-gid="${gid}" data-wstep="-1" ${safeSelIdx <= 0 ? 'disabled' : ''}>◀ Prev</button>
        <span class="ward-step-label">Ward <strong>#${activeWard.index}</strong> (${safeSelIdx + 1}/${filtered.length}) • ${activeWard.timeLabel}</span>
        <button type="button" class="ward-step-btn" data-gid="${gid}" data-wstep="1" ${safeSelIdx >= filtered.length - 1 ? 'disabled' : ''}>Next ▶</button>
      </div>
      <div class="ward-detail-card ${activeWard.rating}">
        <div class="ward-detail-head">
          <div class="ward-detail-title">${activeWard.wardIcon} <strong>${escapeHtml(activeWard.wardLabel)}</strong> <span class="ward-phase-pill">${escapeHtml(activeWard.phaseLabel)}</span></div>
          <span class="ward-score-pill ${activeWard.rating}">${activeWard.score}/100</span>
        </div>
        <div class="ward-spots-grid">
          <div class="ward-spot-box yours">
            <span class="ward-spot-k">Your Spot</span>
            <strong>${escapeHtml(activeWard.zoneName)}</strong>
          </div>
          <div class="ward-spot-box ${target ? 'better' : 'optimal'}">
            <span class="ward-spot-k">${target ? 'Better Spot' : 'Rating'}</span>
            <strong>${target ? `★ ${escapeHtml(target.name)}` : '✅ Optimal placement'}</strong>
          </div>
        </div>
        <div class="ward-detail-text">
          <div><span class="ward-k">Analysis:</span> ${escapeHtml(activeWard.reason)}</div>
          <div style="margin-top:4px;"><span class="ward-k">Tip:</span> ${escapeHtml(activeWard.tip)}</div>
        </div>
        ${activeWard.tags?.length ? `<div class="ward-tags">${activeWard.tags.map((t) => `<span class="ward-tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
      </div>
    `
    : `<div class="ward-empty-filter">No wards match this filter.</div>`;

  const listHtml = filtered
    .map((w, i) => {
      const isSelected = activeWard && w.index === activeWard.index;
      return `
        <button type="button" class="ward-row ${w.rating} ${isSelected ? 'active' : ''}" data-gid="${gid}" data-wfidx="${i}">
          <span class="ward-row-idx">#${w.index}</span>
          <span class="ward-row-time">${w.timeLabel}</span>
          <span class="ward-row-icon">${w.wardIcon}</span>
          <span class="ward-row-main">
            <span class="ward-row-zone">${escapeHtml(w.zoneName)}</span>
            ${w.betterSpot ? `<span class="ward-row-better">→ ★ ${escapeHtml(w.betterSpot.name)}</span>` : `<span class="ward-row-opt">✅ Top Spot</span>`}
          </span>
          <span class="ward-row-score ${w.rating}">${w.score}</span>
        </button>
      `;
    })
    .join('');

  return `
    <div class="ward-tab-wrap">
      <div class="ward-summary-bar">
        <div class="ward-summary-left">
          <div class="ward-grade-pill ${gradeClass}">
            <span class="g">${escapeHtml(sum.grade)}</span>
            <span class="s">${sum.avgScore}/100</span>
          </div>
          <div class="ward-counts">
            <span class="wc opt">✅ ${sum.optimalCount} Optimal</span>
            <span class="wc ok">🟡 ${sum.okCount} OK</span>
            <span class="wc bad">🔴 ${sum.suboptimalCount} Improvable</span>
            <span class="wc pink">🩷 ${sum.controlWards} Control</span>
          </div>
        </div>
        <button type="button" class="btn ghost ward-reload-btn" data-gid="${gid}" style="padding:4px 9px;font-size:10.5px;">↻ Recalculate</button>
      </div>
      ${takeawaysHtml ? `<div class="ward-takeaways">${takeawaysHtml}</div>` : ''}
      <div class="ward-filters-row">
        <div class="ward-filters">${filtersHtml}</div>
        <button type="button" class="ward-filter-chip ${onlyActive ? 'active' : ''}" data-gid="${gid}" data-wonlyactive="1">
          ${onlyActive ? 'Pins: Active only' : 'Pins: All'}
        </button>
      </div>
      <div class="ward-layout">
        <div class="ward-map-col">
          <div class="ward-map-stage">
            <img src="${mapUrl}" alt="Summoner's Rift" class="ward-map-img" />
            ${arrowSvg}
            ${pinsHtml}
          </div>
          <div class="ward-legend">
            <span><i class="dot opt"></i>Optimal</span>
            <span><i class="dot ok"></i>OK</span>
            <span><i class="dot bad"></i>Improvable</span>
            <span><i class="dot target"></i>★ Better Spot</span>
          </div>
          <div class="ward-source-note">${sourceHint}</div>
        </div>
        <div class="ward-info-col">
          ${detailCardHtml}
          <div class="ward-list">${listHtml || '<div class="ward-empty-filter">No wards in this filter.</div>'}</div>
        </div>
      </div>
    </div>
  `;
}

function renderOpggDrawer(m) {
  const gid = String(m.gameId);
  const canAi = isRankedSoloOrFlex(m);
  const canWards = m.queueCategory !== 'ARAM' && Number(m.queueId) !== 450;
  let tab = activeMatchTabByGameId[gid] || 'overview';
  if (!canAi && tab === 'ai') {
    tab = 'overview';
    activeMatchTabByGameId[gid] = 'overview';
  }
  if (!canWards && tab === 'wards') {
    tab = 'overview';
    activeMatchTabByGameId[gid] = 'overview';
  }
  let contentHtml = '';
  if (tab === 'overview') contentHtml = renderOpggOverviewTab(m);
  else if (tab === 'opscore') contentHtml = renderOpggOpScoreTab(m);
  else if (tab === 'team') contentHtml = renderOpggTeamAnalysisTab(m);
  else if (tab === 'build') contentHtml = renderOpggBuildTab(m);
  else if (tab === 'wards' && canWards) contentHtml = renderOpggWardsTab(m);
  else if (tab === 'ai' && canAi) contentHtml = renderOpggAiTab(m);
  else contentHtml = renderOpggMiscTab(m);

  const wardCount = m.wardAnalysis?.summary?.totalWards;
  const wardTabLabel = wardCount > 0 ? `👁️ Wards (${wardCount})` : '👁️ Wards';

  return `
    <div class="opgg-drawer" data-gid="${gid}">
      <div class="opgg-tabs">
        <button type="button" class="opgg-tab ${tab === 'overview' ? 'active' : ''}" data-gid="${gid}" data-tab="overview">Overview</button>
        <button type="button" class="opgg-tab ${tab === 'opscore' ? 'active' : ''}" data-gid="${gid}" data-tab="opscore">OP Score</button>
        <button type="button" class="opgg-tab ${tab === 'team' ? 'active' : ''}" data-gid="${gid}" data-tab="team">Team Analysis</button>
        <button type="button" class="opgg-tab ${tab === 'build' ? 'active' : ''}" data-gid="${gid}" data-tab="build">Build</button>
        ${canWards ? `<button type="button" class="opgg-tab opgg-tab-wards ${tab === 'wards' ? 'active' : ''}" data-gid="${gid}" data-tab="wards">${wardTabLabel}</button>` : ''}
        <button type="button" class="opgg-tab ${tab === 'misc' ? 'active' : ''}" data-gid="${gid}" data-tab="misc">Misc</button>
        ${canAi ? `<button type="button" class="opgg-tab opgg-tab-ai ${tab === 'ai' ? 'active' : ''}" data-gid="${gid}" data-tab="ai">✨ AI Analysis</button>` : ''}
      </div>
      <div class="opgg-note-bar">
        <span class="opgg-note-ico">📝</span>
        <input type="text" class="opgg-note-input" data-gid="${gid}" maxlength="300" value="${escapeHtml(m.matchNote || '')}" placeholder="Write a note for this match..." />
        <button type="button" class="opgg-note-btn" data-gid="${gid}">Save Note</button>
      </div>
      <div class="opgg-drawer-body">${contentHtml}</div>
    </div>
  `;
}

async function hydrateMatchInline(gameId, forceRefresh = false) {
  const res = await window.poromac.getMatchDetails({
    accountId: appState.selectedAccountId,
    gameId: Number(gameId),
    forceRefresh
  });
  if (res?.ok && res.match) {
    updateMatchInProfile(res.match);
    renderMatchHistory();
  }
}

async function saveInlineNote(gameId, noteText) {
  const match = (currentProfile?.matches || []).find((x) => String(x.gameId) === String(gameId));
  if (!match || !appState.selectedAccountId) return;
  const res = await window.poromac.saveMatchStacks({
    accountId: appState.selectedAccountId,
    gameId: match.gameId,
    manualStacks: drawerDraftStacks[String(gameId)] || match.manualStacks || {},
    matchNote: String(noteText || '')
  });
  if (res?.ok && res.match) {
    updateMatchInProfile(res.match);
  }
}

async function saveInlineStacks(gameId) {
  const gid = String(gameId);
  const match = (currentProfile?.matches || []).find((x) => String(x.gameId) === gid);
  if (!match || !appState.selectedAccountId) return;
  const noteInput = document.querySelector(`.opgg-note-input[data-gid="${gid}"]`);
  const res = await window.poromac.saveMatchStacks({
    accountId: appState.selectedAccountId,
    gameId: match.gameId,
    manualStacks: drawerDraftStacks[gid] || match.manualStacks || {},
    matchNote: noteInput ? noteInput.value : (match.matchNote || '')
  });
  if (res?.ok && res.match) {
    updateMatchInProfile(res.match);
    const hint = document.getElementById(`inlineStackHint_${gid}`);
    if (hint) hint.textContent = '✅ Auto-saved';
    if (!document.activeElement?.dataset?.icp) {
      renderMatchHistory();
    }
  }
}

function applyUiPrefs(prefs = {}) {
  if (!prefs || typeof prefs !== 'object') return;
  if (typeof prefs.queue === 'string' && prefs.queue) mhFilters.queue = prefs.queue;
  if (typeof prefs.role === 'string' && prefs.role) mhFilters.role = prefs.role;
  if (typeof prefs.stackOnly === 'boolean') mhFilters.stackOnly = prefs.stackOnly;
  if (prefs.stackMinute !== undefined && prefs.stackMinute !== null) {
    mhFilters.stackMinute = String(prefs.stackMinute);
  }
  if (typeof prefs.activeChartMetric === 'string' && prefs.activeChartMetric) {
    activeChartMetric = prefs.activeChartMetric;
  }

  document.querySelectorAll('#mhQueueFilters .chip').forEach((b) => {
    b.classList.toggle('active', b.dataset.q === mhFilters.queue);
  });
  const roleSel = document.getElementById('mhRoleFilter');
  if (roleSel && Array.from(roleSel.options).some((o) => o.value === mhFilters.role)) {
    roleSel.value = mhFilters.role;
  } else if (roleSel) {
    mhFilters.role = 'ALL';
    roleSel.value = 'ALL';
  }
  const stackBtn = document.getElementById('btnStackChampsOnly');
  if (stackBtn) stackBtn.classList.toggle('active', Boolean(mhFilters.stackOnly));
  const stackTimeSel = document.getElementById('mhStackTimeFilter');
  if (stackTimeSel && Array.from(stackTimeSel.options).some((o) => o.value === String(mhFilters.stackMinute))) {
    stackTimeSel.value = String(mhFilters.stackMinute);
  } else if (stackTimeSel) {
    mhFilters.stackMinute = 'end';
    stackTimeSel.value = 'end';
  }
  document.querySelectorAll('#mdChartMetricChips .chip').forEach((ch) => {
    ch.classList.toggle('active', ch.dataset.metric === activeChartMetric);
  });
}

function scheduleUiPrefsSave() {
  clearTimeout(uiPrefsTimer);
  uiPrefsTimer = setTimeout(() => {
    if (!window.poromac?.saveUiPrefs) return;
    window.poromac.saveUiPrefs({
      queue: mhFilters.queue,
      role: mhFilters.role,
      stackOnly: Boolean(mhFilters.stackOnly),
      stackMinute: String(mhFilters.stackMinute),
      activeChartMetric
    }).catch(() => {});
  }, 300);
}

function scheduleAutoSave() {
  const hint = document.getElementById('mdStackSourceHint');
  if (hint) hint.textContent = '⏳ Auto-saving…';
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    persistStacksAndNote({ silent: true });
  }, 450);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStackAtMinuteFromMatch(m, minKey = 'end') {
  const sum = m?.stackSummary;
  if (!sum) return null;
  if (minKey === 'end') return sum.checkpoints?.end || null;
  if (sum.checkpoints && sum.checkpoints[String(minKey)]) {
    return { minute: Number(minKey), ...sum.checkpoints[String(minKey)] };
  }
  const pts = Array.isArray(sum.points) ? sum.points : [];
  if (!pts.length) return null;
  const t = Number(minKey);
  if (!Number.isFinite(t)) return sum.checkpoints?.end || null;
  const exact = pts.find((p) => p.minute === t);
  if (exact) return exact;
  if (t <= pts[0].minute) return pts[0];
  if (t >= pts[pts.length - 1].minute) return pts[pts.length - 1];
  let prev = pts[0];
  let next = pts[pts.length - 1];
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i].minute <= t && pts[i + 1].minute >= t) { prev = pts[i]; next = pts[i + 1]; break; }
  }
  const ratio = (t - prev.minute) / Math.max(1, next.minute - prev.minute);
  return {
    minute: t,
    stacks: Math.round(prev.stacks + (next.stacks - prev.stacks) * ratio),
    source: prev.source === 'manual' && next.source === 'manual' ? 'manual' : (prev.source === 'live' || next.source === 'live' ? 'live' : 'estimated')
  };
}

const MONTH_NAMES = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

function showSidebarMsg(msg) {
  const el = document.getElementById('sidebarMsg');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 5000);
}

function formatDuration(sec) {
  const m = Math.floor((sec || 0) / 60);
  const s = Math.floor((sec || 0) % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function timeAgo(ms) {
  if (!ms) return '';
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 60) return `${Math.max(1, diffMin)}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.floor(diffH / 24)}d ago`;
}

function renderAccountsList() {
  const container = document.getElementById('accountsList');
  if (!container) return;

  if (!appState.accounts || appState.accounts.length === 0) {
    container.innerHTML =
      '<div style="font-size:11px;color:#64748b;padding:8px 4px;">No accounts saved yet.</div>';
    return;
  }

  container.innerHTML = appState.accounts
    .map((acc) => {
      const archived = appState.archiveCounts?.[acc.id] || 0;
      const archTag = archived > 0 ? ` • ${archived}G archive` : '';
      return `
    <div class="account-item ${acc.id === appState.selectedAccountId ? 'active' : ''}" data-id="${acc.id}">
      <div class="acc-left">
        <img class="acc-avatar" src="${acc.profileIcon || 'https://ddragon.leagueoflegends.com/cdn/16.22.1/img/profileicon/29.png'}" alt="" />
        <div style="min-width:0;">
          <div class="acc-name">${acc.riotId}</div>
          <div class="acc-meta">${acc.label || 'Main'} • ${acc.region}${acc.rankText ? ` • ${acc.rankText}` : ''}${archTag}</div>
        </div>
      </div>
      <button class="acc-del" data-del="${acc.id}" title="Remove account">✕</button>
    </div>
  `;
    })
    .join('');

  container.querySelectorAll('.account-item').forEach((item) => {
    item.addEventListener('click', async (e) => {
      if (e.target.closest('.acc-del')) return;
      const id = item.dataset.id;
      const res = await window.poromac.selectAccount(id);
      if (res.ok) {
        appState = res.state;
        renderAccountsList();
        await loadProfileForSelected(false);
      }
    });
  });

  container.querySelectorAll('.acc-del').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.del;
      const res = await window.poromac.removeAccount(id);
      if (res.ok) {
        appState = res.state;
        renderAccountsList();
        if (appState.selectedAccountId) {
          await loadProfileForSelected(false);
        } else {
          currentProfile = null;
          document.getElementById('profileDashboard').classList.add('hidden');
          document.getElementById('emptyState').classList.remove('hidden');
        }
      }
    });
  });
}

async function loadProfileForSelected() {
  const sourcePill = document.getElementById('sourcePill');
  const warnEl = document.getElementById('profileWarning');
  warnEl.classList.add('hidden');

  if (!appState.selectedAccountId) {
    document.getElementById('profileDashboard').classList.add('hidden');
    document.getElementById('emptyState').classList.remove('hidden');
    return;
  }

  sourcePill.textContent = 'Loading live stats from League API...';

  const res = await window.poromac.fetchAccountProfile({
    accountId: appState.selectedAccountId
  });

  if (res.state) {
    appState = res.state;
    renderAccountsList();
  }

  if (!res.ok) {
    sourcePill.textContent = 'Offline / Not Found';
    showSidebarMsg(res.error || 'Could not load account data.');
    warnEl.textContent = `${res.error} — Launch League of Legends or add a Riot API key on the left.`;
    warnEl.classList.remove('hidden');
    return;
  }

  if (res.warning) {
    warnEl.textContent = res.warning;
    warnEl.classList.remove('hidden');
  }

  currentProfile = res.profile;
  renderDashboard(currentProfile);
}

function renderDashboard(profile) {
  document.getElementById('emptyState').classList.add('hidden');
  document.getElementById('profileDashboard').classList.remove('hidden');
  document.getElementById('sourcePill').textContent = profile.source || 'Connected';

  // Hero
  document.getElementById('heroAvatar').src = profile.profileIcon || '';
  document.getElementById('heroLevel').textContent = `Lv. ${profile.summonerLevel || 1}`;
  document.getElementById('heroRiotId').textContent = profile.riotId || 'Summoner';
  document.getElementById('heroRegion').textContent = profile.region || 'EUW1';
  document.getElementById('heroLabel').textContent = profile.label || 'Main';

  document.getElementById('heroTags').innerHTML = (profile.tags || [])
    .map((t) => `<span class="tag-pill ${t.type || ''}">${t.label}</span>`)
    .join('');

  const sum = profile.summary || {};
  const wrEl = document.getElementById('heroWr');
  wrEl.textContent = `${sum.winrate || 0}%`;
  wrEl.className = `big-wr ${(sum.winrate || 0) < 50 ? 'low' : ''}`;
  document.getElementById('heroWl').textContent = `${sum.wins || 0}W / ${sum.losses || 0}L (${sum.totalGames || 0} games)`;

  // Ranked Solo & Flex
  const solo = profile.soloQueue || {};
  document.getElementById('soloRank').textContent = solo.rankText || 'UNRANKED';
  document.getElementById('soloLp').textContent = `${solo.lp || 0} LP • ${solo.wins || 0}W / ${solo.losses || 0}L`;
  document.getElementById('soloWr').textContent = solo.wins + solo.losses > 0 ? `${solo.winrate}%` : '—';
  document.getElementById('soloBar').style.width = `${solo.winrate || 0}%`;

  const flex = profile.flexQueue || {};
  document.getElementById('flexRank').textContent = flex.rankText || 'UNRANKED';
  document.getElementById('flexLp').textContent = `${flex.lp || 0} LP • ${flex.wins || 0}W / ${flex.losses || 0}L`;
  document.getElementById('flexWr').textContent = flex.wins + flex.losses > 0 ? `${flex.winrate}%` : '—';
  document.getElementById('flexBar').style.width = `${flex.winrate || 0}%`;

  // Averages
  document.getElementById('avgKdaRatio').textContent = `${sum.avgKdaRatio || 0} KDA`;
  document.getElementById('avgKdaSplit').textContent = sum.avgKda || '0 / 0 / 0';
  document.getElementById('avgCsMin').textContent = `${sum.avgCsPerMin || 0}`;
  document.getElementById('avgVision').textContent = `${sum.avgVision || 0}`;

  // Role Distribution %
  const roles = profile.roleDistribution || [];
  document.getElementById('profileRoleBar').innerHTML = roles
    .map((r) => {
      const meta = ROLE_INFO[r.role] || ROLE_INFO.OTHER;
      return `<div style="width:${r.pct}%;background:${meta.color};height:100%;" title="${meta.label}: ${r.pct}%"></div>`;
    })
    .join('');

  document.getElementById('profileRoleLegend').innerHTML = roles
    .map((r) => {
      const meta = ROLE_INFO[r.role] || ROLE_INFO.OTHER;
      return `
        <div class="role-legend-item" style="border-left-color:${meta.color};">
          <span>${meta.icon} ${meta.label}</span>
          <strong style="color:${meta.color};">${r.pct}% <small style="color:#94a3b8;font-weight:500;">(${r.count})</small></strong>
        </div>
      `;
    })
    .join('');

  // Top Champions
  const champsEl = document.getElementById('topChampsGrid');
  champsEl.innerHTML = (profile.topChampions || [])
    .map(
      (c) => `
    <div class="champ-stat-card" data-champ="${c.name}" title="Click to filter match history by ${c.name}">
      <img src="${c.icon || ''}" alt="${c.name}" />
      <div style="min-width:0;">
        <div class="cs-name">${c.name}</div>
        <div class="cs-meta"><strong style="color:${c.winrate >= 55 ? '#34d399' : c.winrate <= 45 ? '#f87171' : '#f1f5f9'}">${c.winrate}%</strong> • ${c.games}G</div>
        <div class="cs-meta">${c.kdaRatio} KDA • ${c.csPerMin}/m</div>
      </div>
    </div>
  `
    )
    .join('');

  champsEl.querySelectorAll('.champ-stat-card').forEach((card) => {
    card.addEventListener('click', () => {
      const name = card.dataset.champ;
      const input = document.getElementById('mhSearchInput');
      mhFilters.search = mhFilters.search === name ? '' : name;
      if (input) input.value = mhFilters.search;
      renderMatchHistory();
    });
  });

  populateSeasonAndYearFilters(profile.matches || []);
  renderLongTermAnalytics(profile);
  renderMatchHistory();
}

function renderLongTermAnalytics(profile) {
  renderPlaystyleRadar(profile);
  renderMatchupStats(profile);
  renderTiltAnalysis(profile);
  renderCombatHeatmap(profile);
  renderLpAnalytics(profile);
  renderStackBenchmarks(profile);
  renderDuoSynergy(profile);
}

function renderPlaystyleRadar(profile) {
  const el = document.getElementById('radarContent');
  if (!el) return;
  const r = profile?.playstyleRadar;
  if (!r || !Array.isArray(r.categories) || r.categories.length === 0) {
    el.innerHTML = '<div style="padding:18px;text-align:center;font-size:12px;color:#94a3b8;">Sync at least 1 Ranked Solo/Duo or Flex match to generate your Playstyle Radar &amp; Elo Benchmarks (Normals &amp; ARAMs excluded).</div>';
    return;
  }

  const cats = r.categories;
  const N = cats.length;
  const cx = 150, cy = 140, maxR = 92;
  const ptAt = (idx, pct) => {
    const ang = (-Math.PI / 2) + (idx * 2 * Math.PI) / N;
    const rad = (Math.max(0, Math.min(100, pct)) / 100) * maxR;
    return [cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad];
  };
  const rings = [25, 50, 75, 100]
    .map((pct) => {
      const pts = cats.map((_, i) => ptAt(i, pct).map((n) => n.toFixed(1)).join(',')).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="1" />`;
    })
    .join('');
  const spokes = cats
    .map((_, i) => {
      const [x, y] = ptAt(i, 100);
      return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.1)" stroke-width="1" />`;
    })
    .join('');
  const dataPts = cats.map((c, i) => ptAt(i, c.score).map((n) => n.toFixed(1)).join(',')).join(' ');
  const dots = cats
    .map((c, i) => {
      const [x, y] = ptAt(i, c.score);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#38bdf8" stroke="#0f172a" stroke-width="1.5" />`;
    })
    .join('');
  const labels = cats
    .map((c, i) => {
      const [x, y] = ptAt(i, 124);
      return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" fill="#e2e8f0" font-size="10.5" font-weight="800" text-anchor="middle">${escapeHtml(c.label)}</text>`;
    })
    .join('');

  const gradeCls = (g) => (String(g).startsWith('S') ? 's' : String(g).startsWith('A') ? 'a' : String(g).startsWith('B') ? 'b' : 'c');
  const badgesHtml = (r.badges || []).length
    ? r.badges.map((b) => `<span class="radar-badge ${escapeHtml(b.type)}" title="${escapeHtml(b.detail)}">${escapeHtml(b.label)} <small>${escapeHtml(b.detail)}</small></span>`).join('')
    : '<span class="radar-badge neutral">Play more matches to unlock automatic strengths &amp; weaknesses badges.</span>';

  const catsHtml = cats
    .map((c) => `
      <div class="radar-cat-card">
        <div class="rc-top">
          <strong>${escapeHtml(c.label)}</strong>
          <span class="rc-grade ${gradeCls(c.grade)}">${escapeHtml(c.grade)}</span>
        </div>
        <div class="rc-bar"><div class="rc-fill ${gradeCls(c.grade)}" style="width:${c.score}%"></div></div>
        <div class="rc-sub">
          <span class="rc-elo">≈ ${escapeHtml(c.elo)}</span>
          <span class="rc-raw">${escapeHtml(c.raw)}</span>
        </div>
      </div>
    `)
    .join('');

  el.innerHTML = `
    <div class="radar-badges">${badgesHtml}</div>
    <div class="radar-grid">
      <div class="radar-svg-wrap">
        <svg viewBox="0 0 300 280" style="width:100%;max-width:300px;height:auto;display:block;margin:0 auto;">
          ${rings}
          ${spokes}
          <polygon points="${dataPts}" fill="rgba(56,189,248,0.24)" stroke="#38bdf8" stroke-width="2.2" />
          ${dots}
          ${labels}
          <text x="${cx}" y="${cy - 4}" fill="#ffffff" font-size="22" font-weight="900" text-anchor="middle">${escapeHtml(r.overallGrade)}</text>
          <text x="${cx}" y="${cy + 14}" fill="#fbbf24" font-size="11" font-weight="800" text-anchor="middle">≈ ${escapeHtml(r.overallElo)}</text>
        </svg>
        <div class="radar-foot">Based on last ${r.sampleSize} Ranked games • Role calibration: <strong>${escapeHtml(r.primaryRole)}</strong></div>
      </div>
      <div class="radar-cats">${catsHtml}</div>
    </div>
  `;
}

function renderMatchupStats(profile) {
  const el = document.getElementById('matchupsContent');
  if (!el) return;
  const ms = profile?.matchupStats;
  if (!ms || !ms.totalMatchesAnalyzed) {
    el.innerHTML = '<div style="padding:18px;text-align:center;font-size:12px;color:#94a3b8;">Expand/reload Ranked match details to populate your personal matchup &amp; ban statistics (Normals &amp; ARAMs excluded).</div>';
    return;
  }

  const renderChip = (o, kind) => `
    <button type="button" class="mu-row ${kind}" data-muchamp="${escapeHtml(o.championName)}" title="Filter match history">
      <img src="${escapeHtml(o.championIcon || '')}" alt="" />
      <div class="mu-mid">
        <strong>${escapeHtml(o.championName)}</strong>
        <small>${o.wins}W / ${o.losses}L (${o.games}G)${o.laneGames > 0 ? ` • Lane: ${o.laneWinrate}%` : ''}</small>
      </div>
      <span class="mu-wr ${o.winrate >= 55 ? 'pos' : (o.winrate <= 45 ? 'neg' : '')}">${o.winrate}%</span>
    </button>
  `;

  const q = matchupSearchQuery.trim().toLowerCase();
  const filteredAll = (ms.all || []).filter((o) => !q || String(o.championName || '').toLowerCase().includes(q)).slice(0, 18);

  el.innerHTML = `
    <div class="mu-grid">
      <div class="mu-col">
        <div class="mu-title bad">🚫 Personal Ban Candidates (Toughest)</div>
        ${(ms.toughest || []).length ? ms.toughest.map((o) => renderChip(o, 'bad')).join('') : '<div class="mu-empty">Need ≥2 games vs the same champion.</div>'}
      </div>
      <div class="mu-col">
        <div class="mu-title good">✅ Best Personal Matchups</div>
        ${(ms.best || []).length ? ms.best.map((o) => renderChip(o, 'good')).join('') : '<div class="mu-empty">Need ≥2 games vs the same champion.</div>'}
      </div>
    </div>
    <div class="mu-all-head">
      <span>All Enemies Faced (${ms.totalMatchesAnalyzed} Ranked matches analyzed)</span>
      <input type="text" id="muSearchInput" class="search-input" style="max-width:200px;" placeholder="Filter enemy..." value="${escapeHtml(matchupSearchQuery)}" />
    </div>
    <div class="mu-all-grid">${filteredAll.map((o) => renderChip(o, '')).join('')}</div>
  `;

  document.getElementById('muSearchInput')?.addEventListener('input', (e) => {
    matchupSearchQuery = e.target.value || '';
    renderMatchupStats(currentProfile);
  });

  el.querySelectorAll('.mu-row[data-muchamp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.muchamp;
      if (!name) return;
      mhFilters.search = mhFilters.search === name ? '' : name;
      const inp = document.getElementById('mhSearchInput');
      if (inp) inp.value = mhFilters.search;
      renderMatchHistory();
    });
  });
}

function renderTiltAnalysis(profile) {
  const el = document.getElementById('tiltContent');
  if (!el) return;
  const t = profile?.tiltAnalysis;
  if (!t || !t.totalGames) {
    el.innerHTML = '<div style="padding:18px;text-align:center;font-size:12px;color:#94a3b8;">Not enough archived Ranked matches for session &amp; tilt analysis yet (Normals &amp; ARAMs excluded).</div>';
    return;
  }

  const v = t.verdict || { severity: 'good', title: 'Steady', detail: '' };
  const wrCls = (wr, g) => (!g ? '' : wr >= 55 ? 'pos' : wr <= 45 ? 'neg' : '');

  el.innerHTML = `
    <div class="tilt-verdict ${escapeHtml(v.severity)}">
      <strong>${v.severity === 'bad' ? '🚨' : v.severity === 'warn' ? '⚠️' : '✅'} ${escapeHtml(v.title)}</strong>
      <span>${escapeHtml(v.detail)} • ${t.sessionCount} Ranked sessions (${t.totalGames} games)</span>
    </div>
    <div class="tilt-grid">
      <div class="tilt-card">
        <div class="tilt-card-title">Winrate by Game # in Session</div>
        <div class="tilt-bars">
          ${(t.byGameNum || []).map((b) => `
            <div class="tilt-bar-row">
              <span class="tb-lbl">${escapeHtml(b.label)}</span>
              <div class="tb-track"><div class="tb-fill ${wrCls(b.winrate, b.games)}" style="width:${b.games ? b.winrate : 0}%"></div></div>
              <span class="tb-val ${wrCls(b.winrate, b.games)}">${b.games ? `${b.winrate}% (${b.games}G)` : '—'}</span>
            </div>
          `).join('')}
        </div>
      </div>
      <div class="tilt-card">
        <div class="tilt-card-title">After-Loss Requeue vs Break</div>
        <div class="tilt-compare">
          <div class="tc-box">
            <span>⚡ Instant (≤15m)</span>
            <strong class="${wrCls(t.afterLoss?.instant?.winrate, t.afterLoss?.instant?.games)}">${t.afterLoss?.instant?.games ? `${t.afterLoss.instant.winrate}%` : '—'}</strong>
            <small>${t.afterLoss?.instant?.wins || 0}W / ${t.afterLoss?.instant?.losses || 0}L</small>
          </div>
          <div class="tc-box">
            <span>☕ Break (&gt;15m)</span>
            <strong class="${wrCls(t.afterLoss?.afterBreak?.winrate, t.afterLoss?.afterBreak?.games)}">${t.afterLoss?.afterBreak?.games ? `${t.afterLoss.afterBreak.winrate}%` : '—'}</strong>
            <small>${t.afterLoss?.afterBreak?.wins || 0}W / ${t.afterLoss?.afterBreak?.losses || 0}L</small>
          </div>
        </div>
        <div class="tilt-card-title" style="margin-top:12px;">Winrate by Time of Day</div>
        <div class="tilt-bars">
          ${(t.byTimeOfDay || []).map((b) => `
            <div class="tilt-bar-row">
              <span class="tb-lbl">${escapeHtml(b.label)}</span>
              <div class="tb-track"><div class="tb-fill ${wrCls(b.winrate, b.games)}" style="width:${b.games ? b.winrate : 0}%"></div></div>
              <span class="tb-val ${wrCls(b.winrate, b.games)}">${b.games ? `${b.winrate}% (${b.games}G)` : '—'}</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderCombatHeatmap(profile) {
  const el = document.getElementById('heatmapContent');
  if (!el) return;
  const hm = profile?.combatHeatmap;
  if (!hm || !hm.matchesWithMapData || !(hm.events || []).length) {
    el.innerHTML = '<div style="padding:18px;text-align:center;font-size:12px;color:#94a3b8;">No Kill/Death coordinates from Ranked matches saved yet. Open/reload Ranked matches to hydrate their timelines (Normals &amp; ARAMs excluded).</div>';
    return;
  }

  const filtered = (hm.events || []).filter((e) => {
    if (hmTypeFilter !== 'all' && e.type !== hmTypeFilter) return false;
    if (hmPhaseFilter !== 'all' && e.phase !== hmPhaseFilter) return false;
    return true;
  });

  const pinsHtml = filtered
    .map((e) => {
      const left = Math.max(2, Math.min(98, (Number(e.x) / 15000) * 100)).toFixed(1);
      const top = Math.max(2, Math.min(98, (1 - Number(e.y) / 15000) * 100)).toFixed(1);
      const title = `${e.type === 'death' ? '💀 Death' : e.type === 'kill' ? '⚔️ Kill' : '🤝 Assist'} @${e.minute}m (${e.zone})`;
      return `<span class="hm-dot ${e.type}" style="left:${left}%;top:${top}%;" title="${escapeHtml(title)}"></span>`;
    })
    .join('');

  const mapUrl = (profile.matches || []).find((x) => x?.wardAnalysis?.mapUrl)?.wardAnalysis?.mapUrl
    || 'https://ddragon.leagueoflegends.com/cdn/15.22.1/img/map/map11.png';

  const earlyPct = hm.totalDeaths > 0 ? Math.round((hm.earlyDeaths / hm.totalDeaths) * 100) : 0;

  el.innerHTML = `
    <div class="hm-toolbar">
      <div class="chip-row" id="hmTypeChips">
        <button type="button" class="chip ${hmTypeFilter === 'death' ? 'active' : ''}" data-hmtype="death">💀 Deaths (${hm.totalDeaths})</button>
        <button type="button" class="chip ${hmTypeFilter === 'kill' ? 'active' : ''}" data-hmtype="kill">⚔️ Kills (${hm.totalKills})</button>
        <button type="button" class="chip ${hmTypeFilter === 'all' ? 'active' : ''}" data-hmtype="all">All (${(hm.events || []).length})</button>
      </div>
      <div class="chip-row" id="hmPhaseChips">
        <button type="button" class="chip ${hmPhaseFilter === 'all' ? 'active' : ''}" data-hmphase="all">All Phases</button>
        <button type="button" class="chip ${hmPhaseFilter === 'early' ? 'active' : ''}" data-hmphase="early">Early (0–14m)</button>
        <button type="button" class="chip ${hmPhaseFilter === 'mid' ? 'active' : ''}" data-hmphase="mid">Mid (14–25m)</button>
        <button type="button" class="chip ${hmPhaseFilter === 'late' ? 'active' : ''}" data-hmphase="late">Late (25m+)</button>
      </div>
    </div>
    <div class="hm-layout">
      <div class="hm-stage">
        <img src="${escapeHtml(mapUrl)}" alt="Summoner's Rift Heatmap" />
        ${pinsHtml}
      </div>
      <div class="hm-side">
        <div class="hm-kpi-row">
          <div class="hm-kpi"><span>Matches Mapped</span><strong>${hm.matchesWithMapData}</strong></div>
          <div class="hm-kpi"><span>Top Death Zone</span><strong style="color:#fca5a5;">${escapeHtml(hm.topDeathZone || '—')}</strong></div>
          <div class="hm-kpi"><span>Early Deaths (&lt;14m)</span><strong>${hm.earlyDeaths} (${earlyPct}%)</strong></div>
        </div>
        <div class="tilt-card-title" style="margin-top:8px;">Death Hotspots by Zone</div>
        <div class="tilt-bars">
          ${(hm.zones || []).map((z) => `
            <div class="tilt-bar-row">
              <span class="tb-lbl">${escapeHtml(z.zone)}</span>
              <div class="tb-track"><div class="tb-fill neg" style="width:${z.pct}%"></div></div>
              <span class="tb-val neg">${z.count} (${z.pct}%)</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  el.querySelectorAll('[data-hmtype]').forEach((btn) => {
    btn.addEventListener('click', () => {
      hmTypeFilter = btn.dataset.hmtype;
      renderCombatHeatmap(currentProfile);
    });
  });
  el.querySelectorAll('[data-hmphase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      hmPhaseFilter = btn.dataset.hmphase;
      renderCombatHeatmap(currentProfile);
    });
  });
}

function renderLpAnalytics(profile) {
  const pillsEl = document.getElementById('lpSessionPills');
  const chartEl = document.getElementById('lpChartWrap');
  if (!pillsEl || !chartEl) return;

  const session = profile?.sessionStats?.[activeLpQueue] || { games: 0, wins: 0, losses: 0, winrate: 0, lpDelta: 0 };
  const lpSign = session.lpDelta > 0 ? '+' : '';
  const lpCls = session.lpDelta > 0 ? 'pos' : (session.lpDelta < 0 ? 'neg' : '');
  pillsEl.innerHTML = `
    <span class="session-pill ${lpCls}">Today (12h): ${lpSign}${session.lpDelta} LP</span>
    <span class="session-pill">${session.games}G (${session.wins}W / ${session.losses}L • ${session.winrate}%)</span>
    ${session.currentRank ? `<span class="session-pill">Current: ${escapeHtml(session.currentRank)}</span>` : ''}
  `;

  const pts = (Array.isArray(profile?.lpHistory) ? profile.lpHistory : [])
    .filter((s) => s && s.queue === activeLpQueue)
    .sort((a, b) => a.ts - b.ts);

  if (pts.length < 2) {
    const singleHint = pts.length === 1
      ? `First LP snapshot saved (${escapeHtml(pts[0].rankText)} • ${pts[0].lp} LP). The graph will appear after the next sync.`
      : 'No LP snapshots saved for this queue yet — they are recorded automatically on each sync.';
    chartEl.innerHTML = `<div style="padding:20px;text-align:center;font-size:11.5px;color:#94a3b8;">${singleHint}</div>`;
    return;
  }

  const W = 860, H = 150, padL = 56, padR = 16, padT = 16, padB = 24;
  const minS = Math.min(...pts.map((p) => p.score));
  const maxS = Math.max(...pts.map((p) => p.score));
  const spanS = Math.max(20, maxS - minS);
  const sx = (i) => padL + (i / Math.max(1, pts.length - 1)) * (W - padL - padR);
  const sy = (sc) => padT + (1 - (sc - minS) / spanS) * (H - padT - padB);

  const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(p.score).toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${sx(pts.length - 1).toFixed(1)},${H - padB} L${sx(0).toFixed(1)},${H - padB} Z`;
  const dots = pts.map((p, i) =>
    `<circle cx="${sx(i).toFixed(1)}" cy="${sy(p.score).toFixed(1)}" r="3.5" fill="#0ac8b9"><title>${escapeHtml(p.rankText)} • ${p.lp} LP (${formatDateShort(p.ts)})</title></circle>`
  ).join('');

  chartEl.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
      <defs>
        <linearGradient id="lpGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0ac8b9" stop-opacity="0.32" />
          <stop offset="100%" stop-color="#0ac8b9" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#lpGrad)" />
      <path d="${lineD}" fill="none" stroke="#0ac8b9" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
      <text x="${padL - 6}" y="${padT + 8}" fill="#94a3b8" font-size="9" text-anchor="end">${maxS}</text>
      <text x="${padL - 6}" y="${H - padB}" fill="#94a3b8" font-size="9" text-anchor="end">${minS}</text>
      <text x="${padL}" y="${H - 7}" fill="#94a3b8" font-size="9">${formatDateShort(pts[0].ts)}</text>
      <text x="${W - padR}" y="${H - 7}" fill="#94a3b8" font-size="9" text-anchor="end">${formatDateShort(pts[pts.length - 1].ts)}</text>
    </svg>
  `;
}

function renderStackBenchmarks(profile) {
  const el = document.getElementById('stackBenchmarksGrid');
  if (!el) return;
  const list = Array.isArray(profile?.stackBenchmarks) ? profile.stackBenchmarks : [];
  if (list.length === 0) {
    el.innerHTML = '<div style="font-size:12px;color:#94a3b8;padding:12px;">No Ranked stack champion matches found in the archive yet (Normals &amp; ARAMs excluded).</div>';
    return;
  }

  el.innerHTML = list.map((b) => {
    const trendCls = b.trendDelta > 0 ? 'up' : (b.trendDelta < 0 ? 'down' : '');
    const trendTxt = b.trendDelta > 0 ? `↗ +${b.trendDelta}` : (b.trendDelta < 0 ? `↘ ${b.trendDelta}` : '→ ±0');
    const series = Array.isArray(b.recentSeries) ? b.recentSeries : [];
    let sparkSvg = '';
    if (series.length >= 2) {
      const mx = Math.max(1, ...series.map((s) => s.value));
      const d = series.map((s, i) => {
        const x = (i / (series.length - 1)) * 220;
        const y = 32 - (s.value / mx) * 28;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      sparkSvg = `<svg viewBox="0 0 220 36" style="width:100%;height:34px;display:block;"><path d="${d}" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/></svg>`;
    }
    return `
      <div class="bench-card" data-bchamp="${escapeHtml(b.championName)}" title="Click to filter match history by ${escapeHtml(b.championName)}">
        <div class="bench-top">
          <img src="${b.championIcon || ''}" alt="${escapeHtml(b.championName)}" />
          <div style="min-width:0;">
            <strong style="font-size:13px;color:#f8fafc;">${b.icon} ${escapeHtml(b.championName)}</strong>
            <div style="font-size:10px;color:#94a3b8;">${b.games}G • ${b.winrate}% WR • ${escapeHtml(b.passiveName)}</div>
          </div>
          <span class="bench-trend ${trendCls}">${trendTxt}</span>
        </div>
        <div class="bench-stats-row">
          <div class="bench-stat"><span>AVG @10m</span><strong>${b.avgAt10 ?? '—'}</strong></div>
          <div class="bench-stat"><span>AVG @15m</span><strong>${b.avgAt15 ?? '—'}</strong></div>
          <div class="bench-stat"><span>AVG @20m</span><strong>${b.avgAt20 ?? '—'}</strong></div>
          <div class="bench-stat"><span>BEST</span><strong>${b.bestEnd ?? b.bestAt15 ?? '—'}</strong></div>
        </div>
        ${sparkSvg}
      </div>
    `;
  }).join('');

  el.querySelectorAll('.bench-card').forEach((card) => {
    card.addEventListener('click', () => {
      const champ = card.dataset.bchamp;
      mhFilters.search = mhFilters.search === champ ? '' : champ;
      const inp = document.getElementById('mhSearchInput');
      if (inp) inp.value = mhFilters.search;
      renderMatchHistory();
    });
  });
}

function renderDuoSynergy(profile) {
  const el = document.getElementById('duoSynergyList');
  if (!el) return;
  const duos = Array.isArray(profile?.duoSynergy) ? profile.duoSynergy : [];
  if (duos.length === 0) {
    el.innerHTML = '<div style="font-size:12px;color:#94a3b8;padding:12px;">No Ranked duo/teammate overlaps yet (requires at least 2 shared Ranked Solo/Duo or Flex matches with saved scoreboards).</div>';
    return;
  }

  el.innerHTML = duos.map((d) => `
    <div class="duo-card">
      <div class="duo-top">
        <strong>${escapeHtml(d.name)}</strong>
        <strong style="color:${d.winrate >= 55 ? '#34d399' : (d.winrate <= 45 ? '#f87171' : '#f1f5f9')}">${d.winrate}% WR</strong>
      </div>
      <div class="duo-meta">${d.games} games (${d.wins}W / ${d.losses}L) • AVG ${d.avgKda} KDA</div>
      <div class="progress-bg" style="margin-top:6px;"><div class="progress-fill" style="width:${d.winrate}%"></div></div>
    </div>
  `).join('');
}

function applySettingsToModal(settings) {
  if (!settings) return;
  const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
  setChk('setAutoAccept', settings.autoAcceptQueue);
  setChk('setAutoOpenPostGame', settings.autoOpenPostGame !== false);
  setChk('setAutoImportRunes', settings.autoImportRunes);
  setChk('setLaunchAtLogin', settings.launchAtLogin);
  setChk('setAutoPingOcr', settings.hud?.autoPingOcr !== false);
  setChk('setOledPixelShift', settings.hud?.oledPixelShift !== false);

  const hk = settings.hotkeys || {};
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setVal('hkToggleOverlay', hk.toggleOverlay);
  setVal('hkOpenHub', hk.openHub);
  setVal('hkClickThrough', hk.toggleClickThrough);
  setVal('hkNextMonitor', hk.nextMonitor);
}

function showSettingsStatus(msg, isErr = false) {
  const el = document.getElementById('settingsStatusLine');
  if (!el) return;
  el.textContent = msg;
  el.style.color = isErr ? '#f87171' : '#34d399';
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 4500);
}

async function openSettingsModal() {
  const modal = document.getElementById('settingsModal');
  if (!modal) return;
  if (window.poromac?.getSettings) {
    const settings = await window.poromac.getSettings();
    applySettingsToModal(settings);
  }
  modal.classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settingsModal')?.classList.add('hidden');
}

function populateSeasonAndYearFilters(matches) {
  const seasons = new Set();
  const years = new Set();
  for (const m of matches) {
    if (m.season) seasons.add(m.season);
    if (m.year) years.add(String(m.year));
    else if (m.gameCreation) years.add(String(new Date(m.gameCreation).getFullYear()));
  }

  const seasonSel = document.getElementById('mhSeasonFilter');
  if (seasonSel) {
    const sortedSeasons = Array.from(seasons).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    seasonSel.innerHTML =
      `<option value="ALL">All Seasons</option>` +
      sortedSeasons.map((s) => `<option value="${s}">${s}</option>`).join('');
    seasonSel.value = sortedSeasons.includes(mhFilters.season) ? mhFilters.season : 'ALL';
    mhFilters.season = seasonSel.value;
  }

  const yearSel = document.getElementById('mhYearFilter');
  if (yearSel) {
    const sortedYears = Array.from(years).sort((a, b) => Number(b) - Number(a));
    yearSel.innerHTML =
      `<option value="ALL">All Years</option>` +
      sortedYears.map((y) => `<option value="${y}">${y}</option>`).join('');
    yearSel.value = sortedYears.includes(mhFilters.year) ? mhFilters.year : 'ALL';
    mhFilters.year = yearSel.value;
  }
}

function formatDateShort(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${MONTH_NAMES[d.getMonth() + 1] || ''} ${String(d.getDate()).padStart(2, '0')}, ${d.getFullYear()}`;
}

function renderMatchHistory() {
  const listEl = document.getElementById('matchHistoryList');
  const summaryEl = document.getElementById('mhFilteredSummary');
  if (!listEl || !currentProfile) return;

  const matches = (currentProfile.matches || []).filter((m) => {
    const mDate = new Date(m.gameCreation || Date.now());
    const mYear = String(m.year || mDate.getFullYear());
    const mMonth = String(m.month || mDate.getMonth() + 1);
    const mSeason = m.season || `Season ${Math.max(1, Number(mYear) - 2010)}`;

    if (mhFilters.queue !== 'ALL' && m.queueCategory !== mhFilters.queue) return false;
    if (mhFilters.season !== 'ALL' && mSeason !== mhFilters.season) return false;
    if (mhFilters.year !== 'ALL' && mYear !== mhFilters.year) return false;
    if (mhFilters.month !== 'ALL' && mMonth !== mhFilters.month) return false;
    if (mhFilters.role !== 'ALL' && m.role !== mhFilters.role) return false;
    if (mhFilters.stackOnly && !m.isStackChampion && !m.stackSummary) return false;
    if (mhFilters.search && !m.championName.toLowerCase().includes(mhFilters.search.toLowerCase())) return false;
    return true;
  });

  if (summaryEl) {
    const total = matches.length;
    if (total === 0) {
      summaryEl.textContent = '0 games match these filters';
    } else {
      const wins = matches.filter((m) => m.win).length;
      const wr = Math.round((wins / total) * 100);
      const k = matches.reduce((s, m) => s + (m.kills || 0), 0);
      const d = matches.reduce((s, m) => s + (m.deaths || 0), 0);
      const a = matches.reduce((s, m) => s + (m.assists || 0), 0);
      const kda = ((k + a) / Math.max(1, d)).toFixed(2);
      const avgCs = (matches.reduce((s, m) => s + (m.csPerMin || 0), 0) / total).toFixed(1);
      const stackVals = matches
        .filter((m) => m.stackSummary)
        .map((m) => getStackAtMinuteFromMatch(m, mhFilters.stackMinute)?.stacks)
        .filter((v) => Number.isFinite(v));
      const stackAvgTxt = stackVals.length > 0
        ? ` • AVG ${Math.round(stackVals.reduce((s, v) => s + v, 0) / stackVals.length)} stacks (${mhFilters.stackMinute === 'end' ? 'End' : `@${mhFilters.stackMinute}m`})`
        : '';
      summaryEl.textContent = `${total} games filtered • ${wr}% WR (${wins}W/${total - wins}L) • ${kda} KDA • ${avgCs} CS/m${stackAvgTxt}`;
    }
  }

  if (matches.length === 0) {
    listEl.innerHTML = '<div style="text-align:center;padding:24px;color:#94a3b8;font-size:12px;">No games found for these filters.</div>';
    return;
  }

  listEl.innerHTML = matches
    .map((m) => {
      const gid = String(m.gameId);
      const isExpanded = expandedMatchIds.has(gid);
      const rMeta = ROLE_INFO[m.role] || ROLE_INFO.OTHER;
      const qLabel =
        m.queueCategory === 'SOLO'
          ? 'Ranked Solo/Duo'
          : m.queueCategory === 'FLEX'
          ? 'Ranked Flex 5v5'
          : (m.queueLabel || m.queueCategory || 'Normal');

      const multiBadge = getMultiKillLabel(m);
      const perfBadge = getPerformanceBadge(m);
      const opTag = m.opTag || (m.opRank ? `${m.opRank}.` : '');
      const opCls = opTag === 'MVP' ? 'mvp' : (opTag === 'ACE' ? 'ace' : '');
      const kpVal = m.details?.kp ?? (m.scoreboard ? [...(m.scoreboard.BLUE || []), ...(m.scoreboard.RED || [])].find((p) => p.isMe)?.kp : null);
      const laneP = m.lanePhase || { me: 50, opp: 50 };

      let stackPillHtml = '';
      if (m.stackSummary) {
        const stInfo = getStackAtMinuteFromMatch(m, mhFilters.stackMinute);
        if (stInfo && Number.isFinite(stInfo.stacks)) {
          const timeLbl = mhFilters.stackMinute === 'end' ? 'End' : `@${mhFilters.stackMinute}m`;
          const prefix = stInfo.source === 'manual' ? '' : (stInfo.source === 'live' ? '' : '~');
          const cls = stInfo.source === 'manual' ? 'exact' : (stInfo.source === 'live' ? 'live' : '');
          const icon = m.stackSummary.champion?.icon || '🔥';
          stackPillHtml = `<span class="stack-pill ${cls}">${icon} ${timeLbl}: ${prefix}${stInfo.stacks}</span>`;
        }
      }

      // 2x5 mini roster
      const blueR = m.scoreboard?.BLUE || [];
      const redR = m.scoreboard?.RED || [];
      const rosterCol = (arr) => arr.slice(0, 5).map((p) => `
        <div class="opgg-mini-player ${p.isMe ? 'me' : ''}">
          <img src="${p.championIcon || ''}" alt="" />
          <span>${escapeHtml(String(p.name || p.championName || '').split('#')[0])}</span>
        </div>
      `).join('');
      const rosterHtml = (blueR.length || redR.length)
        ? `<div class="opgg-roster"><div class="opgg-roster-col">${rosterCol(blueR)}</div><div class="opgg-roster-col">${rosterCol(redR)}</div></div>`
        : `<div class="opgg-roster-placeholder">${rMeta.icon} ${rMeta.label} • ${escapeHtml(m.season || '')}</div>`;

      return `
      <div class="opgg-match-card ${m.win ? 'opgg-win' : 'opgg-loss'} ${isExpanded ? 'expanded' : ''}" data-gid="${gid}">
        <div class="opgg-card-header" data-gid="${gid}">
          <div class="opgg-col-meta">
            <div class="opgg-queue ${m.win ? 'win' : 'loss'}">${escapeHtml(qLabel)}</div>
            <div class="opgg-timeago">${timeAgo(m.gameCreation)}</div>
            <div class="opgg-divider"></div>
            <div class="opgg-result">${m.win ? 'Victory' : 'Defeat'}</div>
            <div class="opgg-dur">${formatDurationDE(m.gameDuration)}</div>
          </div>

          <div class="opgg-col-build">
            <div class="opgg-champ-top">
              <div class="opgg-champ-circle">
                <img src="${m.championIcon || ''}" alt="${escapeHtml(m.championName)}" />
                <span class="opgg-champ-lv">${m.champLevel || 1}</span>
              </div>
              <div class="opgg-spells-col">${renderMiniSpellIcons(m.spells)}</div>
              <div class="opgg-runes-col">${renderMiniRuneIcons(m.runes)}</div>
              <div class="opgg-kda-block">
                <div class="opgg-kda-nums">${m.kills} / <span class="d">${m.deaths}</span> / ${m.assists}</div>
                <div class="opgg-kda-ratio">${Number(m.kdaRatio || 0).toFixed(2)}:1 KDA</div>
              </div>
            </div>
            <div class="opgg-items-row">
              ${renderSevenItems(m.items, m.trinket, 'opgg-item')}
              ${multiBadge ? `<span class="opgg-pill multi">${multiBadge}</span>` : ''}
              ${opTag ? `<span class="opgg-rank-pill ${opCls}">${escapeHtml(opTag)}</span>` : ''}
              ${perfBadge ? `<span class="opgg-pill perf">${perfBadge}</span>` : ''}
              ${stackPillHtml}
            </div>
          </div>

          <div class="opgg-col-stats">
            <div class="opgg-lane-line">Lane Phase <span class="lp-me">${laneP.me}</span> : <span class="lp-opp">${laneP.opp}</span></div>
            <div>P/Kill ${kpVal !== null && kpVal !== undefined ? `${kpVal}%` : '—'}</div>
            <div>CS ${m.cs} (${m.csPerMin})</div>
            <div style="display:flex;gap:4px;margin-top:2px;">
              <button type="button" class="mr-replay-btn opgg-replay-sm" data-gid="${gid}">▶ Replay</button>
              ${isRankedSoloOrFlex(m) ? `<button type="button" class="opgg-ai-quick-btn" data-gid="${gid}" title="Run single-game AI analysis (Pros &amp; Cons)">✨ AI</button>` : ''}
            </div>
          </div>

          <div class="opgg-col-roster">${rosterHtml}</div>

          <button type="button" class="opgg-expand-btn" data-gid="${gid}" title="${isExpanded ? 'Collapse' : 'Expand details'}">
            ${isExpanded ? '⌃' : '⌄'}
          </button>
        </div>
        ${isExpanded ? renderOpggDrawer(m) : ''}
      </div>
    `;
    })
    .join('');

  // Toggle inline expand/collapse
  listEl.querySelectorAll('.opgg-card-header').forEach((hdr) => {
    hdr.addEventListener('click', (e) => {
      if (e.target.closest('.mr-replay-btn') || e.target.closest('.opgg-ai-quick-btn')) return;
      const gid = hdr.dataset.gid;
      if (expandedMatchIds.has(gid)) {
        expandedMatchIds.delete(gid);
        renderMatchHistory();
      } else {
        expandedMatchIds.add(gid);
        const matchObj = (currentProfile.matches || []).find((x) => String(x.gameId) === gid);
        renderMatchHistory();
        const needsDeep =
          matchObj &&
          (!matchObj.detailsFetchedAt ||
            (!matchObj.scoreboard?.teams && !autoHydratedOnce.has(gid)) ||
            (!matchObj.skillOrder && !autoHydratedOnce.has(gid)));
        if (needsDeep) {
          autoHydratedOnce.add(gid);
          hydrateMatchInline(gid, Boolean(matchObj.detailsFetchedAt));
        }
      }
    });
  });

  // Tab switches (including 👁️ Wards & ✨ AI Analyse)
  listEl.querySelectorAll('.opgg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gid = btn.dataset.gid;
      const nextTab = btn.dataset.tab;
      activeMatchTabByGameId[gid] = nextTab;
      if (nextTab === 'wards') {
        const matchObj = (currentProfile.matches || []).find((x) => String(x.gameId) === gid);
        const missingReason = matchObj?.wardAnalysis?.missingWardEventsReason;
        const canAutoUpgradeWithKey = Boolean(missingReason && appState.hasRiotApiKey);
        if (matchObj && (!matchObj.wardAnalysis || canAutoUpgradeWithKey) && !wardAutoHydrated.has(gid)) {
          wardAutoHydrated.add(gid);
          renderMatchHistory();
          hydrateMatchInline(gid, true);
          return;
        }
      }
      renderMatchHistory();
    });
  });

  // Ward Placement Analysis controls
  listEl.querySelectorAll('.ward-open-riot-key-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const details = document.getElementById('riotApiKeyDetails');
      const input = document.getElementById('inputRiotApiKey');
      if (details) {
        details.open = true;
        details.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (input) setTimeout(() => input.focus(), 120);
    });
  });

  listEl.querySelectorAll('.ward-reload-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.gid;
      if (!gid) return;
      wardAutoHydrated.add(gid);
      hydrateMatchInline(gid, true);
    });
  });

  listEl.querySelectorAll('.ward-filter-chip').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.gid;
      if (!gid) return;
      if (btn.dataset.wonlyactive) {
        wardOnlyActiveByGameId[gid] = !wardOnlyActiveByGameId[gid];
      } else if (btn.dataset.wfilter) {
        wardFilterByGameId[gid] = btn.dataset.wfilter;
        selectedWardIndexByGameId[gid] = 0;
      }
      renderMatchHistory();
    });
  });

  listEl.querySelectorAll('.ward-step-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.gid;
      const delta = Number(btn.dataset.wstep) || 0;
      if (!gid || !delta) return;
      selectedWardIndexByGameId[gid] = Math.max(0, Number(selectedWardIndexByGameId[gid] || 0) + delta);
      renderMatchHistory();
    });
  });

  listEl.querySelectorAll('.ward-row').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.gid;
      if (!gid) return;
      selectedWardIndexByGameId[gid] = Number(btn.dataset.wfidx) || 0;
      renderMatchHistory();
    });
  });

  listEl.querySelectorAll('.ward-pin').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.gid;
      const wIdx = Number(btn.dataset.windex);
      if (!gid || !wIdx) return;
      const matchObj = (currentProfile.matches || []).find((x) => String(x.gameId) === gid);
      const filtered = getFilteredWardsForMatch(matchObj?.wardAnalysis?.wards || [], wardFilterByGameId[gid] || 'all');
      const pos = filtered.findIndex((w) => w.index === wIdx);
      if (pos >= 0) {
        selectedWardIndexByGameId[gid] = pos;
        renderMatchHistory();
      }
    });
  });

  // Quick ✨ AI button on match header + Run AI button inside AI tab
  listEl.querySelectorAll('.opgg-ai-quick-btn, .opgg-run-ai-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.gid;
      if (gid) runSingleMatchAiAnalysis(gid);
    });
  });

  // Team-Analyse sub-tabs
  listEl.querySelectorAll('.ta-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gid = btn.parentElement?.dataset?.gid;
      if (!gid) return;
      activeTeamSubTabByGameId[gid] = btn.dataset.tasub;
      renderMatchHistory();
    });
  });

  // Inline timeline minute & metric chips
  listEl.querySelectorAll('.inline-min-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      drawerMinuteByGameId[btn.dataset.gid] = btn.dataset.min;
      renderMatchHistory();
    });
  });
  listEl.querySelectorAll('.inline-metric-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      drawerChartMetricByGameId[btn.dataset.gid] = btn.dataset.metric;
      renderMatchHistory();
    });
  });

  // Inline note auto-save & button
  listEl.querySelectorAll('.opgg-note-input').forEach((inp) => {
    inp.addEventListener('input', () => {
      const gid = inp.dataset.gid;
      clearTimeout(drawerNoteTimers[gid]);
      drawerNoteTimers[gid] = setTimeout(() => saveInlineNote(gid, inp.value), 450);
    });
  });
  listEl.querySelectorAll('.opgg-note-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const gid = btn.dataset.gid;
      clearTimeout(drawerNoteTimers[gid]);
      const inp = listEl.querySelector(`.opgg-note-input[data-gid="${gid}"]`);
      if (inp) {
        await saveInlineNote(gid, inp.value);
        btn.textContent = '✅ Saved';
        setTimeout(() => { btn.textContent = 'Save Note'; }, 1600);
      }
    });
  });

  // Inline Stack Editor auto-save
  listEl.querySelectorAll('input[data-icp]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const gid = inp.dataset.igid;
      const cp = inp.dataset.icp;
      if (!drawerDraftStacks[gid]) {
        const matchObj = (currentProfile.matches || []).find((x) => String(x.gameId) === gid);
        drawerDraftStacks[gid] = { ...(matchObj?.manualStacks || {}) };
      }
      if (inp.value === '') delete drawerDraftStacks[gid][cp];
      else drawerDraftStacks[gid][cp] = Math.max(0, Math.round(Number(inp.value)));
      const hint = document.getElementById(`inlineStackHint_${gid}`);
      if (hint) hint.textContent = '⏳ Auto-saving…';
      clearTimeout(drawerStackTimers[gid]);
      drawerStackTimers[gid] = setTimeout(() => saveInlineStacks(gid), 500);
    });
  });

  // Inline Misc tab Refresh & Replay buttons
  listEl.querySelectorAll('.inline-refresh-btn').forEach((btn) => {
    btn.addEventListener('click', () => hydrateMatchInline(btn.dataset.gid, true));
  });
  listEl.querySelectorAll('.mr-replay-btn, .inline-replay-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const gid = Number(btn.dataset.gid);
      const res = await window.poromac.watchReplay({ gameId: gid });
      if (!res.ok) {
        showSidebarMsg(`Could not launch replay: ${res.error}`);
      } else {
        showSidebarMsg('Launching 3D Replay!');
      }
    });
  });
}

// =========================================================================
// MATCH DEEP ANALYTICS & STACK-TRACKER MODAL
// =========================================================================

function updateMatchInProfile(updatedMatch) {
  if (!updatedMatch || !currentProfile || !Array.isArray(currentProfile.matches)) return;
  const idx = currentProfile.matches.findIndex((m) => String(m.gameId) === String(updatedMatch.gameId));
  if (idx >= 0) {
    currentProfile.matches[idx] = { ...currentProfile.matches[idx], ...updatedMatch };
  }
}

function getFrameAtMinute(match, targetMin) {
  const frames = Array.isArray(match?.minuteFrames) ? match.minuteFrames : [];
  if (frames.length === 0) return null;
  if (targetMin === 'end') return frames[frames.length - 1];
  const t = Number(targetMin);
  let best = frames[0];
  let bestDiff = Math.abs((best.minute || 0) - t);
  for (const f of frames) {
    const d = Math.abs((f.minute || 0) - t);
    if (d < bestDiff) { best = f; bestDiff = d; }
  }
  return best;
}

async function openMatchDetailModal(gameId, forceRefresh = false) {
  const modal = document.getElementById('matchDetailModal');
  if (!modal || !currentProfile) return;
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
    await persistStacksAndNote({ silent: true });
  }
  const localSummary = (currentProfile.matches || []).find((m) => String(m.gameId) === String(gameId));
  if (!localSummary) return;

  activeDetailMatch = localSummary;
  draftManualStacks = { ...(localSummary.manualStacks || {}) };
  const maxMin = Math.max(1, Math.floor((localSummary.gameDuration || 60) / 60));
  activeDetailMinute = maxMin >= 15 ? 15 : maxMin;

  modal.classList.remove('hidden');
  renderMatchDetailModal();

  const banner = document.getElementById('mdStatusBanner');
  if (banner) {
    banner.textContent = forceRefresh ? 'Loading timeline & full match details via LCU/API...' : 'Loading saved details & timeline...';
    banner.classList.remove('hidden');
  }

  try {
    const res = await window.poromac.getMatchDetails({
      accountId: appState.selectedAccountId,
      gameId: localSummary.gameId,
      forceRefresh
    });
    if (res?.ok && res.match) {
      activeDetailMatch = res.match;
      draftManualStacks = { ...(res.match.manualStacks || {}) };
      updateMatchInProfile(res.match);
      renderMatchHistory();
      renderMatchDetailModal();
      if (banner) {
        if (res.warning) {
          banner.textContent = res.warning;
          banner.classList.remove('hidden');
        } else {
          banner.classList.add('hidden');
        }
      }
    } else if (banner) {
      banner.textContent = res?.error || 'Could not load match details.';
      banner.classList.remove('hidden');
    }
  } catch (err) {
    if (banner) {
      banner.textContent = `Error: ${err.message}`;
      banner.classList.remove('hidden');
    }
  }
}

function closeMatchDetailModal() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
    persistStacksAndNote({ silent: true });
  }
  document.getElementById('matchDetailModal')?.classList.add('hidden');
}

function renderMatchDetailModal() {
  const m = activeDetailMatch;
  if (!m) return;
  const det = m.details || m;
  const rMeta = ROLE_INFO[m.role] || ROLE_INFO.OTHER;

  document.getElementById('mdChampIcon').src = m.championIcon || '';
  const outPill = document.getElementById('mdOutcomePill');
  outPill.textContent = m.win ? 'VICTORY' : 'DEFEAT';
  outPill.className = `md-outcome-pill ${m.win ? '' : 'loss'}`;
  document.getElementById('mdChampTitle').textContent = m.championName || 'Champion';
  document.getElementById('mdGradePill').textContent = det.grade || (m.win ? 'A' : 'B');
  document.getElementById('mdSubtitle').textContent = `${m.queueLabel || m.queueCategory} • ${m.season || ''} • ${rMeta.icon} ${rMeta.label} • ${formatDuration(m.gameDuration)} • ${formatDateShort(m.gameCreation)}`;

  renderMetricsTab(m, det);
  renderStacksTab(m);
  renderScoreboardTab(m);
  renderBuildTab(m);
}

function renderMetricsTab(m, det) {
  const mins = Math.max(1, (m.gameDuration || 1) / 60);
  const dpm = det.dpm ?? Math.round((m.damageDealt || 0) / mins);
  const gpm = det.gpm ?? Math.round((m.goldEarned || 0) / mins);
  const dmgPerGold = det.dmgPerGold ?? (m.goldEarned > 0 ? ((m.damageDealt || 0) / m.goldEarned).toFixed(2) : '0.00');
  const multiKillMap = { 2: 'Double Kill', 3: 'Triple Kill', 4: 'Quadra Kill', 5: 'Penta Kill' };
  const multiLabel = multiKillMap[det.largestMultiKill] || (det.firstBloodKill ? 'First Blood' : '—');

  document.getElementById('mdKpiGrid').innerHTML = `
    <div class="md-kpi-card"><span>KDA</span><strong>${m.kills}/${m.deaths}/${m.assists}</strong><small>${m.kdaRatio} Ratio${det.kp ? ` • ${det.kp}% KP` : ''}</small></div>
    <div class="md-kpi-card"><span>DAMAGE</span><strong>${((m.damageDealt || 0) / 1000).toFixed(1)}k</strong><small>${dpm} DPM${det.dmgShare ? ` • ${det.dmgShare}% Team` : ''}</small></div>
    <div class="md-kpi-card"><span>GOLD</span><strong>${((m.goldEarned || 0) / 1000).toFixed(1)}k</strong><small>${gpm} GPM • ${dmgPerGold} DMG/G</small></div>
    <div class="md-kpi-card"><span>FARM (CS)</span><strong>${m.cs} CS</strong><small>${m.csPerMin} CS/m (${det.minionCs ?? m.cs} Lane / ${det.jungleCs ?? 0} Jgl)</small></div>
    <div class="md-kpi-card"><span>VISION</span><strong>VS ${m.visionScore || 0}</strong><small>${det.visionPerMin ?? ((m.visionScore || 0) / mins).toFixed(2)}/m • ${det.visionWardsBoughtInGame || 0} Pink</small></div>
    <div class="md-kpi-card"><span>HIGHLIGHT</span><strong style="font-size:15px;">${multiLabel}</strong><small>Spree: ${det.largestKillingSpree || 0}${det.firstBloodKill ? ' • FB' : ''}</small></div>
  `;

  const phys = det.physicalDamageDealtToChampions ?? m.physicalDamageDealtToChampions ?? 0;
  const mag = det.magicDamageDealtToChampions ?? m.magicDamageDealtToChampions ?? 0;
  const tru = det.trueDamageDealtToChampions ?? m.trueDamageDealtToChampions ?? 0;
  const sumDmg = Math.max(1, phys + mag + tru);
  const pPct = Math.round((phys / sumDmg) * 100);
  const mPct = Math.round((mag / sumDmg) * 100);
  const tPct = Math.max(0, 100 - pPct - mPct);

  document.getElementById('mdDmgBar').innerHTML = `
    <div style="width:${pPct}%;background:#f97316;height:100%;"></div>
    <div style="width:${mPct}%;background:#38bdf8;height:100%;"></div>
    <div style="width:${tPct}%;background:#f8fafc;height:100%;"></div>
  `;
  document.getElementById('mdDmgLegend').innerHTML = `
    <span>🟠 Physical: <strong>${phys.toLocaleString('en-US')} (${pPct}%)</strong></span>
    <span>🔵 Magic: <strong>${mag.toLocaleString('en-US')} (${mPct}%)</strong></span>
    <span>⚪ True: <strong>${tru.toLocaleString('en-US')} (${tPct}%)</strong></span>
  `;

  const kvRow = (label, val) => `<div class="md-kv-row"><span>${label}</span><strong>${val}</strong></div>`;
  document.getElementById('mdCombatList').innerHTML = [
    kvRow('Damage Taken', (det.totalDamageTaken ?? m.totalDamageTaken ?? 0).toLocaleString('en-US')),
    kvRow('Self-Mitigated Damage', (det.damageSelfMitigated ?? m.damageSelfMitigated ?? 0).toLocaleString('en-US')),
    kvRow('Total Healing', (det.totalHeal ?? m.totalHeal ?? 0).toLocaleString('en-US')),
    kvRow('Ally Shielding', (det.totalDamageShieldedOnTeammates ?? m.totalDamageShieldedOnTeammates ?? 0).toLocaleString('en-US')),
    kvRow('Largest Critical Strike', (det.largestCriticalStrike ?? m.largestCriticalStrike ?? 0).toLocaleString('en-US')),
    kvRow('CC Time', `${det.timeCCingOthers ?? m.timeCCingOthers ?? 0}s`),
    kvRow('Time Spent Dead', formatDuration(det.totalTimeSpentDead ?? m.totalTimeSpentDead ?? 0))
  ].join('');

  document.getElementById('mdObjList').innerHTML = [
    kvRow('Turret Damage', (det.damageDealtToTurrets ?? m.damageDealtToTurrets ?? 0).toLocaleString('en-US')),
    kvRow('Objective Damage', (det.damageDealtToObjectives ?? m.damageDealtToObjectives ?? 0).toLocaleString('en-US')),
    kvRow('Turrets Destroyed', det.turretKills ?? m.turretKills ?? 0),
    kvRow('Inhibitors Destroyed', det.inhibitorKills ?? m.inhibitorKills ?? 0),
    kvRow('Wards Placed / Destroyed', `${det.wardsPlaced ?? m.wardsPlaced ?? 0} / ${det.wardsKilled ?? m.wardsKilled ?? 0}`),
    kvRow('Control Wards Bought', det.visionWardsBoughtInGame ?? m.visionWardsBoughtInGame ?? 0),
    kvRow('Double / Triple / Quadra / Penta', `${det.doubleKills ?? 0} / ${det.tripleKills ?? 0} / ${det.quadraKills ?? 0} / ${det.pentaKills ?? 0}`)
  ].join('');

  const insBox = document.getElementById('mdInsightsBox');
  const insList = document.getElementById('mdInsightsList');
  const insights = Array.isArray(det.insights) ? det.insights : [];
  if (insights.length > 0) {
    insBox.classList.remove('hidden');
    insList.innerHTML = insights.map((ins) => `
      <div class="md-insight-card ${ins.type || ''}">
        <strong>${escapeHtml(ins.label)}</strong>
        <div style="color:#cbd5e1;margin-top:3px;">${escapeHtml(ins.detail)}</div>
      </div>
    `).join('');
  } else {
    insBox.classList.add('hidden');
  }
}

function renderStacksTab(m) {
  const maxMin = Math.max(1, Math.floor((m.gameDuration || 60) / 60));
  const slider = document.getElementById('mdMinSlider');
  if (slider) {
    slider.max = String(maxMin);
    const val = activeDetailMinute === 'end' ? maxMin : Math.min(maxMin, Math.max(0, Number(activeDetailMinute) || 0));
    slider.value = String(val);
    document.getElementById('mdMinSliderLabel').textContent = activeDetailMinute === 'end' ? `End (${maxMin}:00)` : `${val}:00`;
  }

  document.querySelectorAll('#mdTimeChips .chip').forEach((ch) => {
    ch.classList.toggle('active', String(ch.dataset.min) === String(activeDetailMinute));
  });

  const frame = getFrameAtMinute(m, activeDetailMinute);
  const stInfo = m.stackSummary ? getStackAtMinuteFromMatch(m, activeDetailMinute) : null;
  const meta = m.stackSummary?.champion || null;
  const srcLabel = stInfo?.source === 'manual' ? '✅ Exact (saved)' : (stInfo?.source === 'live' ? '📡 Live API' : '~ Estimated (timeline)');

  const cards = [];
  if (meta && stInfo) {
    const reached = (meta.milestones || []).filter((ms) => stInfo.stacks >= ms);
    const nextMs = (meta.milestones || []).find((ms) => stInfo.stacks < ms);
    cards.push(`
      <div class="md-kpi-card" style="border-color:rgba(245,158,11,0.5);">
        <span>${meta.icon} ${escapeHtml(meta.passiveName)}</span>
        <strong style="color:#fde68a;">${stInfo.source === 'estimated' ? '~' : ''}${stInfo.stacks} ${escapeHtml(meta.unit)}</strong>
        <small>${srcLabel}${nextMs ? ` • next: ${nextMs}` : (reached.length ? ' • Max reached!' : '')}</small>
      </div>
    `);
  } else {
    cards.push(`
      <div class="md-kpi-card">
        <span>STACK CHAMP</span>
        <strong style="font-size:15px;">Not a stack champ</strong>
        <small>Timeline shows Gold/CS/Level</small>
      </div>
    `);
  }

  if (frame) {
    const csDiffTxt = Number.isFinite(frame.csDiff) ? ` (${frame.csDiff >= 0 ? '+' : ''}${frame.csDiff} vs Lane)` : '';
    const gDiffTxt = Number.isFinite(frame.goldDiff) ? ` (${frame.goldDiff >= 0 ? '+' : ''}${Math.round(frame.goldDiff)}g)` : '';
    cards.push(
      `<div class="md-kpi-card"><span>🌾 CS @${frame.minute}m</span><strong>${frame.cs} CS</strong><small>${frame.minionCs || 0} Lane • ${frame.jungleCs || 0} Jgl${csDiffTxt}</small></div>`,
      `<div class="md-kpi-card"><span>💰 GOLD @${frame.minute}m</span><strong>${(frame.gold / 1000).toFixed(1)}k</strong><small>Total Gold${gDiffTxt}</small></div>`,
      `<div class="md-kpi-card"><span>⭐ LEVEL &amp; KDA @${frame.minute}m</span><strong>Lv. ${frame.level || 1}</strong><small>${frame.kills || 0}/${frame.deaths || 0}/${frame.assists || 0}</small></div>`
    );
  } else {
    cards.push(
      `<div class="md-kpi-card"><span>🌾 CS (END)</span><strong>${m.cs} CS</strong><small>${m.csPerMin} CS/m</small></div>`,
      `<div class="md-kpi-card"><span>💰 GOLD (END)</span><strong>${((m.goldEarned || 0) / 1000).toFixed(1)}k</strong><small>Click ↻ Reload above for timeline</small></div>`
    );
  }
  document.getElementById('mdSnapshotGrid').innerHTML = cards.join('');

  // Render SVG Timeline Chart
  renderTimelineSvgChart(m, activeChartMetric);

  // Sync Stack Editor Box
  const editorBox = document.getElementById('mdStackEditorBox');
  if (editorBox) {
    editorBox.classList.toggle('hidden', !meta);
    if (meta) {
      editorBox.querySelectorAll('input[data-cp]').forEach((inp) => {
        if (document.activeElement === inp) return;
        const cp = inp.dataset.cp;
        inp.value = draftManualStacks[cp] !== undefined ? draftManualStacks[cp] : '';
      });
      const hint = document.getElementById('mdStackSourceHint');
      if (hint) {
        const count = Object.keys(draftManualStacks).length;
        hint.textContent = count > 0 ? `✅ ${count} exact checkpoint(s) saved` : 'No manual values saved yet';
      }
    }
  }
}

function renderTimelineSvgChart(m, metric = 'stacks') {
  const wrap = document.getElementById('mdChartWrap');
  if (!wrap) return;

  let effectiveMetric = metric;
  if (metric === 'stacks' && !m.stackSummary) effectiveMetric = 'gold';
  document.querySelectorAll('#mdChartMetricChips .chip').forEach((ch) => {
    ch.classList.toggle('active', ch.dataset.metric === effectiveMetric);
  });

  let series = [];
  let lineColor = '#f59e0b';
  let milestones = [];
  if (effectiveMetric === 'stacks' && m.stackSummary) {
    series = (m.stackSummary.points || []).map((p) => ({ x: p.minute, y: p.stacks, source: p.source }));
    lineColor = '#f59e0b';
    milestones = m.stackSummary.champion?.milestones || [];
  } else if (Array.isArray(m.minuteFrames) && m.minuteFrames.length > 0) {
    series = m.minuteFrames.map((f) => ({ x: f.minute, y: f[effectiveMetric] || 0, source: 'timeline' }));
    lineColor = effectiveMetric === 'gold' ? '#eab308' : (effectiveMetric === 'cs' ? '#22c55e' : '#38bdf8');
  }

  if (series.length < 2) {
    wrap.innerHTML = '<div style="padding:28px;text-align:center;color:#94a3b8;font-size:12px;">No minute-by-minute timeline data available yet.</div>';
    return;
  }

  const W = 900;
  const H = 195;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const maxX = Math.max(1, series[series.length - 1].x);
  const maxY = Math.max(10, ...series.map((p) => p.y), ...(effectiveMetric === 'stacks' ? milestones : []));

  const sx = (x) => padL + (x / maxX) * (W - padL - padR);
  const sy = (y) => padT + (1 - y / maxY) * (H - padT - padB);

  const pathD = series.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  const areaD = `${pathD} L${sx(series[series.length - 1].x).toFixed(1)},${(H - padB).toFixed(1)} L${sx(series[0].x).toFixed(1)},${(H - padB).toFixed(1)} Z`;

  const msLines = milestones.map((ms) => {
    const yy = sy(ms);
    return `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="rgba(250,204,21,0.35)" stroke-dasharray="5 5" />
      <text x="${W - padR - 4}" y="${yy - 3}" fill="#fde68a" font-size="9" text-anchor="end">${ms}</text>`;
  }).join('');

  const curX = activeDetailMinute === 'end' ? sx(maxX) : sx(Math.min(maxX, Number(activeDetailMinute) || 0));
  const manualDots = series.filter((p) => p.source === 'manual').map((p) =>
    `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="4.5" fill="#34d399" stroke="#0f172a" stroke-width="1.5" />`
  ).join('');

  wrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
      <defs>
        <linearGradient id="mdAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.32" />
          <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="rgba(255,255,255,0.12)" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="rgba(255,255,255,0.12)" />
      ${msLines}
      <line x1="${curX}" y1="${padT}" x2="${curX}" y2="${H - padB}" stroke="rgba(10,200,185,0.55)" stroke-dasharray="3 3" />
      <path d="${areaD}" fill="url(#mdAreaGrad)" />
      <path d="${pathD}" fill="none" stroke="${lineColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      ${manualDots}
      <text x="${padL - 6}" y="${padT + 8}" fill="#94a3b8" font-size="9" text-anchor="end">${maxY}</text>
      <text x="${padL - 6}" y="${H - padB}" fill="#94a3b8" font-size="9" text-anchor="end">0</text>
      <text x="${padL}" y="${H - 8}" fill="#94a3b8" font-size="9">0m</text>
      <text x="${W - padR}" y="${H - 8}" fill="#94a3b8" font-size="9" text-anchor="end">${maxX}m</text>
    </svg>
  `;
}

function renderScoreboardTab(m) {
  const wrap = document.getElementById('mdScoreboardWrap');
  if (!wrap) return;
  const sb = m.scoreboard;
  if (!sb || (!sb.BLUE?.length && !sb.RED?.length)) {
    wrap.innerHTML = '<div style="padding:28px;text-align:center;color:#94a3b8;font-size:12px;">No 10-player scoreboard saved — click <strong>↻ Reload</strong> above while League of Legends is running.</div>';
    return;
  }

  const renderTeam = (label, cls, players = []) => `
    <div class="md-sb-team">
      <div class="md-sb-team-title ${cls}">${label}</div>
      <table class="md-sb-table">
        <thead><tr><th>Champion / Player</th><th>KDA</th><th>KP</th><th>DMG</th><th>CS</th><th>Gold</th><th>VS</th><th>Items</th></tr></thead>
        <tbody>
          ${players.map((p) => `
            <tr class="${p.isMe ? 'md-sb-row-me' : ''}">
              <td><div class="md-sb-player"><img src="${p.championIcon || ''}" alt="" /><div><strong>${escapeHtml(p.championName)}</strong><div style="font-size:9.5px;color:#94a3b8;">${escapeHtml(p.name)}</div></div></div></td>
              <td><strong>${p.kills}/${p.deaths}/${p.assists}</strong> <small style="color:#94a3b8;">(${p.kdaRatio})</small></td>
              <td>${p.kp}%</td>
              <td>${((p.dmg || 0) / 1000).toFixed(1)}k <small style="color:#94a3b8;">(${p.dmgShare}%)</small></td>
              <td>${p.cs} <small style="color:#94a3b8;">(${p.csPerMin}/m)</small></td>
              <td>${((p.gold || 0) / 1000).toFixed(1)}k</td>
              <td>${p.visionScore || 0}</td>
              <td><div class="md-sb-items">${(p.items || []).map((it) => `<img src="${it.icon}" alt="" />`).join('')}</div></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  wrap.innerHTML = renderTeam('🔵 BLUE TEAM', 'blue', sb.BLUE) + renderTeam('🔴 RED TEAM', 'red', sb.RED);
}

function renderBuildTab(m) {
  const boEl = document.getElementById('mdBuildOrder');
  if (boEl) {
    const bo = Array.isArray(m.buildOrder) ? m.buildOrder : [];
    if (bo.length === 0) {
      boEl.innerHTML = '<div style="font-size:12px;color:#94a3b8;">No build order timeline saved — click <strong>↻ Reload</strong> above (LCU required).</div>';
    } else {
      boEl.innerHTML = bo.map((it) => `
        <div class="md-bo-item"><img src="${it.icon}" alt="" /><span>${it.minute}m</span></div>
      `).join('');
    }
  }
  const noteEl = document.getElementById('mdMatchNoteInput');
  if (noteEl && document.activeElement !== noteEl) noteEl.value = m.matchNote || '';
}

async function persistStacksAndNote({ silent = false, ...extraPatch } = {}) {
  if (!activeDetailMatch || !appState.selectedAccountId) return;
  const targetGameId = activeDetailMatch.gameId;
  const noteVal = document.getElementById('mdMatchNoteInput')?.value || '';
  const res = await window.poromac.saveMatchStacks({
    accountId: appState.selectedAccountId,
    gameId: targetGameId,
    manualStacks: draftManualStacks,
    matchNote: noteVal,
    ...extraPatch
  });
  if (res?.ok && res.match) {
    updateMatchInProfile(res.match);
    if (activeDetailMatch && String(activeDetailMatch.gameId) === String(targetGameId)) {
      activeDetailMatch = res.match;
      if (!autoSaveTimer) {
        draftManualStacks = { ...(res.match.manualStacks || {}) };
      }
      renderStacksTab(res.match);
      const hint = document.getElementById('mdStackSourceHint');
      if (hint && silent) {
        hint.textContent = '✅ Auto-saved';
      }
    }
    renderMatchHistory();
    if (!silent) {
      showSidebarMsg('✅ Match stats & stacks saved!');
    }
  } else if (!silent) {
    showSidebarMsg(`Save failed: ${res?.error || 'Unknown error'}`);
  } else {
    const hint = document.getElementById('mdStackSourceHint');
    if (hint) hint.textContent = `⚠️ Auto-save error: ${res?.error || 'Unknown'}`;
  }
}

// Event Listeners
document.getElementById('addAccountForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const riotId = document.getElementById('inputRiotId').value;
  const region = document.getElementById('inputRegion').value;
  const label = document.getElementById('inputLabel').value;

  const res = await window.poromac.addAccount({ riotId, region, label });
  if (!res.ok) {
    showSidebarMsg(res.error);
    return;
  }
  document.getElementById('inputRiotId').value = '';
  appState = res.state;
  renderAccountsList();
  await loadProfileForSelected(false);
});

async function handleImportLcu() {
  const res = await window.poromac.importLcuAccount();
  if (!res.ok) {
    showSidebarMsg(res.error);
    return;
  }
  appState = res.state;
  renderAccountsList();
  showSidebarMsg(`Account ${res.account.riotId} imported!`);
  await loadProfileForSelected(false);
}

document.getElementById('btnImportLcu').addEventListener('click', handleImportLcu);
document.getElementById('btnEmptyImport').addEventListener('click', handleImportLcu);
document.getElementById('btnRefreshProfile').addEventListener('click', () => loadProfileForSelected());

document.getElementById('btnSyncAllAccounts')?.addEventListener('click', async () => {
  const pill = document.getElementById('sourcePill');
  pill.textContent = 'Syncing all accounts...';
  const res = await window.poromac.syncAllAccounts();
  if (res.state) {
    appState = res.state;
    renderAccountsList();
  }
  if (res.ok) {
    pill.textContent = `Sync done: ${res.synced}/${res.total} accounts (+${res.newMatchesTotal || 0} new games)`;
    if (appState.selectedAccountId) {
      await loadProfileForSelected(false);
    }
  } else {
    pill.textContent = 'Sync already in progress...';
  }
});

document.getElementById('btnSaveApiKey')?.addEventListener('click', async () => {
  const key = document.getElementById('inputRiotApiKey').value;
  const res = await window.poromac.setRiotApiKey(key);
  if (res.ok) {
    appState.hasRiotApiKey = Boolean(res.hasRiotApiKey);
    wardAutoHydrated.clear();
    showSidebarMsg(res.hasRiotApiKey ? 'Riot API key saved! Starting auto-sync...' : 'Riot API key removed.');
    document.getElementById('inputRiotApiKey').value = '';
  }
});

document.querySelectorAll('#mhQueueFilters .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    mhFilters.queue = btn.dataset.q;
    document.querySelectorAll('#mhQueueFilters .chip').forEach((b) => b.classList.toggle('active', b === btn));
    scheduleUiPrefsSave();
    renderMatchHistory();
  });
});

document.getElementById('mhSeasonFilter')?.addEventListener('change', (e) => {
  mhFilters.season = e.target.value;
  renderMatchHistory();
});

document.getElementById('mhYearFilter')?.addEventListener('change', (e) => {
  mhFilters.year = e.target.value;
  renderMatchHistory();
});

document.getElementById('mhMonthFilter')?.addEventListener('change', (e) => {
  mhFilters.month = e.target.value;
  renderMatchHistory();
});

document.getElementById('mhRoleFilter').addEventListener('change', (e) => {
  mhFilters.role = e.target.value;
  scheduleUiPrefsSave();
  renderMatchHistory();
});

document.getElementById('mhSearchInput').addEventListener('input', (e) => {
  mhFilters.search = e.target.value;
  renderMatchHistory();
});

document.getElementById('btnStackChampsOnly')?.addEventListener('click', (e) => {
  mhFilters.stackOnly = !mhFilters.stackOnly;
  e.currentTarget.classList.toggle('active', mhFilters.stackOnly);
  scheduleUiPrefsSave();
  renderMatchHistory();
});

document.getElementById('mhStackTimeFilter')?.addEventListener('change', (e) => {
  mhFilters.stackMinute = e.target.value;
  scheduleUiPrefsSave();
  renderMatchHistory();
});

// Match Detail Modal Events
document.getElementById('btnMdClose')?.addEventListener('click', closeMatchDetailModal);
document.getElementById('matchDetailModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'matchDetailModal') closeMatchDetailModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMatchDetailModal();
    closeSettingsModal();
  }
});

// Long-Term Analytics Tabs
document.querySelectorAll('#analyticsTabsBar .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.atab;
    document.querySelectorAll('#analyticsTabsBar .chip').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.analytics-tab-panel').forEach((p) => p.classList.toggle('active', p.id === `aPanel_${tab}`));
  });
});
document.querySelectorAll('#lpQueueChips .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeLpQueue = btn.dataset.lpq || 'SOLO';
    document.querySelectorAll('#lpQueueChips .chip').forEach((b) => b.classList.toggle('active', b === btn));
    if (currentProfile) renderLpAnalytics(currentProfile);
  });
});

// Settings, Backup & Updates Modal Events
document.getElementById('btnOpenHubSettings')?.addEventListener('click', openSettingsModal);
document.getElementById('btnSettingsClose')?.addEventListener('click', closeSettingsModal);
document.getElementById('settingsModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'settingsModal') closeSettingsModal();
});
document.getElementById('btnQuickExportCsv')?.addEventListener('click', async () => {
  const res = await window.poromac.exportMatchesCsv?.({ accountId: appState.selectedAccountId });
  if (res?.ok) showSidebarMsg(`CSV exported: ${res.filePath.split('/').pop()}`);
  else if (!res?.canceled) showSidebarMsg(`CSV export failed: ${res?.error || 'Error'}`);
});

[
  ['setAutoAccept', 'autoAcceptQueue'],
  ['setAutoOpenPostGame', 'autoOpenPostGame'],
  ['setAutoImportRunes', 'autoImportRunes'],
  ['setLaunchAtLogin', 'launchAtLogin']
].forEach(([elId, key]) => {
  document.getElementById(elId)?.addEventListener('change', async (e) => {
    const res = await window.poromac.saveSettings?.({ [key]: e.target.checked });
    if (res?.ok) showSettingsStatus('✅ Setting saved.');
  });
});

document.getElementById('setAutoPingOcr')?.addEventListener('change', async (e) => {
  const res = await window.poromac.saveSettings?.({ hud: { autoPingOcr: Boolean(e.target.checked) } });
  if (res?.ok) showSettingsStatus('✅ Auto-Ping Summoner OCR setting saved.');
});

document.getElementById('setOledPixelShift')?.addEventListener('change', async (e) => {
  const res = await window.poromac.saveSettings?.({ hud: { oledPixelShift: Boolean(e.target.checked) } });
  if (res?.ok) showSettingsStatus('✅ OLED Pixel-Shift setting saved.');
});

document.getElementById('btnSaveHotkeys')?.addEventListener('click', async () => {
  const hotkeys = {
    toggleOverlay: document.getElementById('hkToggleOverlay')?.value.trim(),
    openHub: document.getElementById('hkOpenHub')?.value.trim(),
    toggleClickThrough: document.getElementById('hkClickThrough')?.value.trim(),
    nextMonitor: document.getElementById('hkNextMonitor')?.value.trim()
  };
  const res = await window.poromac.saveSettings?.({ hotkeys });
  if (res?.failedHotkeys?.length) {
    showSettingsStatus(`⚠️ Could not register: ${res.failedHotkeys.join(', ')}`, true);
  } else {
    showSettingsStatus('✅ Hotkeys saved & active!');
  }
});

document.getElementById('btnSetResetHud')?.addEventListener('click', async () => {
  const res = await window.poromac.resetHudLayout?.();
  if (res?.ok) showSettingsStatus('✅ HUD positions reset.');
});

document.getElementById('btnExportJson')?.addEventListener('click', async () => {
  const res = await window.poromac.exportArchiveJson?.();
  if (res?.ok) showSettingsStatus(`✅ JSON backup saved: ${res.filePath.split('/').pop()}`);
  else if (!res?.canceled) showSettingsStatus(`❌ Export error: ${res?.error}`, true);
});

document.getElementById('btnImportJson')?.addEventListener('click', async () => {
  const res = await window.poromac.importArchiveJson?.();
  if (res?.ok) {
    if (res.state) {
      appState = res.state;
      renderAccountsList();
    }
    showSettingsStatus(`✅ Imported: +${res.accountsAdded} accounts, ${res.totalMatches} matches in archive.`);
    if (appState.selectedAccountId) loadProfileForSelected();
  } else if (!res?.canceled) {
    showSettingsStatus(`❌ Import error: ${res?.error}`, true);
  }
});

document.getElementById('btnExportCsv')?.addEventListener('click', async () => {
  const res = await window.poromac.exportMatchesCsv?.({ accountId: appState.selectedAccountId });
  if (res?.ok) showSettingsStatus(`✅ CSV saved: ${res.filePath.split('/').pop()}`);
  else if (!res?.canceled) showSettingsStatus(`❌ CSV error: ${res?.error}`, true);
});

document.getElementById('btnCheckUpdates')?.addEventListener('click', async () => {
  const txt = document.getElementById('updateStatusText');
  const openBtn = document.getElementById('btnOpenReleaseUrl');
  if (txt) txt.textContent = 'Checking GitHub Releases...';
  const res = await window.poromac.checkForUpdates?.();
  if (res?.ok) {
    if (res.updateAvailable) {
      latestReleaseUrl = res.releaseUrl || '';
      if (txt) txt.innerHTML = `🚀 New version available: <strong>v${escapeHtml(res.latestVersion)}</strong> (current: v${escapeHtml(res.currentVersion)})`;
      openBtn?.classList.remove('hidden');
    } else {
      if (txt) txt.innerHTML = `✅ You are on the latest version (<strong>v${escapeHtml(res.currentVersion)}</strong>).`;
      openBtn?.classList.add('hidden');
    }
  } else if (txt) {
    txt.textContent = `⚠️ Update check failed: ${res?.error || 'Unknown'}`;
  }
});

document.getElementById('btnOpenReleaseUrl')?.addEventListener('click', () => {
  if (latestReleaseUrl) window.poromac.openExternal?.(latestReleaseUrl);
});

if (window.poromac?.onOpenSettingsModal) {
  window.poromac.onOpenSettingsModal(() => openSettingsModal());
}
if (window.poromac?.onSettingsUpdated) {
  window.poromac.onSettingsUpdated((s) => applySettingsToModal(s));
}
document.getElementById('btnMdRefresh')?.addEventListener('click', () => {
  if (activeDetailMatch) openMatchDetailModal(activeDetailMatch.gameId, true);
});
document.getElementById('btnMdReplay')?.addEventListener('click', async () => {
  if (!activeDetailMatch) return;
  const res = await window.poromac.watchReplay({ gameId: Number(activeDetailMatch.gameId) });
  showSidebarMsg(res.ok ? 'Launching 3D Replay!' : `Replay error: ${res.error}`);
});
document.querySelectorAll('#mdTabsBar .md-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.mdTab;
    document.querySelectorAll('#mdTabsBar .md-tab').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.md-tab-panel').forEach((p) => p.classList.toggle('active', p.id === `mdPanel_${tab}`));
  });
});
document.querySelectorAll('#mdTimeChips .chip').forEach((ch) => {
  ch.addEventListener('click', () => {
    activeDetailMinute = ch.dataset.min;
    if (activeDetailMatch) renderStacksTab(activeDetailMatch);
  });
});
document.getElementById('mdMinSlider')?.addEventListener('input', (e) => {
  activeDetailMinute = Number(e.target.value);
  if (activeDetailMatch) renderStacksTab(activeDetailMatch);
});
document.querySelectorAll('#mdChartMetricChips .chip').forEach((ch) => {
  ch.addEventListener('click', () => {
    activeChartMetric = ch.dataset.metric;
    scheduleUiPrefsSave();
    if (activeDetailMatch) renderTimelineSvgChart(activeDetailMatch, activeChartMetric);
  });
});
document.getElementById('mdStackInputsGrid')?.addEventListener('input', (e) => {
  const cp = e.target?.dataset?.cp;
  if (!cp) return;
  if (e.target.value === '') delete draftManualStacks[cp];
  else draftManualStacks[cp] = Math.max(0, Math.round(Number(e.target.value)));
  scheduleAutoSave();
});
document.getElementById('mdMatchNoteInput')?.addEventListener('input', () => {
  scheduleAutoSave();
});
document.getElementById('btnMdAddCustomCp')?.addEventListener('click', () => {
  const mInp = document.getElementById('mdCustomMin');
  const sInp = document.getElementById('mdCustomStacks');
  const minVal = Math.floor(Number(mInp?.value));
  const stVal = Math.round(Number(sInp?.value));
  if (!Number.isFinite(minVal) || minVal < 0 || minVal > 120 || !Number.isFinite(stVal) || stVal < 0) {
    showSidebarMsg('Please enter a valid minute (0–120) and stack count.');
    return;
  }
  draftManualStacks[String(minVal)] = stVal;
  activeDetailMinute = minVal;
  mInp.value = '';
  sInp.value = '';
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  persistStacksAndNote();
});
document.getElementById('btnMdSaveStacks')?.addEventListener('click', () => {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  persistStacksAndNote();
});
document.getElementById('btnMdSaveNote')?.addEventListener('click', () => {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  persistStacksAndNote();
});

// Listen for background deep-stats hydration updates
if (window.poromac?.onMatchDetailsHydrated) {
  window.poromac.onMatchDetailsHydrated(({ accountId, match, remaining }) => {
    if (!match || accountId !== appState.selectedAccountId) return;
    updateMatchInProfile(match);
    renderMatchHistory();

    const pill = document.getElementById('sourcePill');
    if (pill) {
      pill.textContent = remaining > 0
        ? `Archiving deep stats… (${remaining} remaining)`
        : '✅ All match stats saved';
    }

    const modal = document.getElementById('matchDetailModal');
    if (
      modal &&
      !modal.classList.contains('hidden') &&
      activeDetailMatch &&
      String(activeDetailMatch.gameId) === String(match.gameId)
    ) {
      activeDetailMatch = { ...activeDetailMatch, ...match };
      if (!autoSaveTimer) {
        draftManualStacks = { ...(match.manualStacks || draftManualStacks || {}) };
      }
      renderMatchDetailModal();
    }
  });
}

// Listen for background startup/LCU auto-sync updates
window.poromac.onAccountsSyncUpdate((update) => {
  const pill = document.getElementById('sourcePill');
  if (update.state) {
    appState = update.state;
    renderAccountsList();
  }
  if (update.status === 'syncing') {
    pill.textContent = `Auto-sync (${update.completed}/${update.total} accounts)...`;
  } else if (update.status === 'done') {
    pill.textContent = `Auto-sync done (${update.synced}/${update.total} • +${update.newMatchesTotal || 0} games)`;
    if (appState.selectedAccountId) {
      loadProfileForSelected();
    }
  }
});

// Initial Boot
(async function init() {
  appState = await window.poromac.getAccountsState();
  applyUiPrefs(appState.uiPrefs || {});
  renderAccountsList();
  if (appState.selectedAccountId) {
    await loadProfileForSelected(false);
  }
})();

// =========================================================================
// ON-DEMAND AI COACH SETTINGS & PROFILE TREND ANALYZER
// =========================================================================
const AI_MODEL_DEFAULTS = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-4o-mini',
  ollama: 'llama3.2'
};

function formatHubAiMarkdown(text) {
  const safe = String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function updateAiSettingsFieldsVisibility(provider, publicCfg = null) {
  const keyInput = document.getElementById('inputAiKey');
  const ollamaInput = document.getElementById('inputOllamaUrl');
  const modelInput = document.getElementById('inputAiModel');
  const statusEl = document.getElementById('aiConfigStatus');

  if (provider === 'ollama') {
    keyInput?.classList.add('hidden');
    ollamaInput?.classList.remove('hidden');
    if (modelInput) modelInput.placeholder = 'Model (e.g. llama3.2, mistral, qwen2.5)';
  } else {
    keyInput?.classList.remove('hidden');
    ollamaInput?.classList.add('hidden');
    if (keyInput) {
      const hasKey = provider === 'gemini' ? publicCfg?.hasGeminiKey : publicCfg?.hasOpenaiKey;
      keyInput.placeholder = hasKey
        ? 'API key saved (enter a new one to replace)'
        : provider === 'gemini'
        ? 'Gemini API key (AIza...)'
        : 'OpenAI API key (sk-...)';
    }
    if (modelInput) modelInput.placeholder = `Model (e.g. ${AI_MODEL_DEFAULTS[provider]})`;
  }

  if (statusEl && publicCfg) {
    const ready =
      provider === 'ollama'
        ? `Ollama: ${publicCfg.ollamaUrl}`
        : provider === 'gemini'
        ? publicCfg.hasGeminiKey
          ? '✓ Gemini key saved'
          : '⚠️ No Gemini key saved yet'
        : publicCfg.hasOpenaiKey
        ? '✓ OpenAI key saved'
        : '⚠️ No OpenAI key saved yet';
    statusEl.textContent = ready;
  }
}

let cachedPublicAiCfg = null;

async function initAiSettingsUi() {
  if (!window.poromac?.getAiConfig) return;
  const res = await window.poromac.getAiConfig();
  if (!res?.ok) return;
  cachedPublicAiCfg = res.config;

  const provSel = document.getElementById('selectAiProvider');
  const modelIn = document.getElementById('inputAiModel');
  const ollamaIn = document.getElementById('inputOllamaUrl');

  if (provSel) provSel.value = cachedPublicAiCfg.provider || 'gemini';
  if (modelIn) modelIn.value = cachedPublicAiCfg.model || AI_MODEL_DEFAULTS[cachedPublicAiCfg.provider || 'gemini'];
  if (ollamaIn) ollamaIn.value = cachedPublicAiCfg.ollamaUrl || 'http://127.0.0.1:11434';
  updateAiSettingsFieldsVisibility(cachedPublicAiCfg.provider || 'gemini', cachedPublicAiCfg);
}

document.getElementById('selectAiProvider')?.addEventListener('change', (e) => {
  const provider = e.target.value;
  const modelIn = document.getElementById('inputAiModel');
  if (modelIn) modelIn.value = AI_MODEL_DEFAULTS[provider] || '';
  updateAiSettingsFieldsVisibility(provider, cachedPublicAiCfg);
});

async function saveAiSettingsFromInputs() {
  const provider = document.getElementById('selectAiProvider')?.value || 'gemini';
  const model = document.getElementById('inputAiModel')?.value || AI_MODEL_DEFAULTS[provider];
  const keyVal = document.getElementById('inputAiKey')?.value || '';
  const ollamaUrl = document.getElementById('inputOllamaUrl')?.value || 'http://127.0.0.1:11434';

  const patch = { provider, model, ollamaUrl };
  if (provider === 'gemini' && keyVal.trim()) patch.geminiApiKey = keyVal.trim();
  if (provider === 'openai' && keyVal.trim()) patch.openaiApiKey = keyVal.trim();

  const res = await window.poromac.setAiConfig(patch);
  if (res?.ok) {
    cachedPublicAiCfg = res.config;
    const keyIn = document.getElementById('inputAiKey');
    if (keyIn) keyIn.value = '';
    updateAiSettingsFieldsVisibility(provider, cachedPublicAiCfg);
  }
  return res;
}

document.getElementById('btnSaveAiConfig')?.addEventListener('click', async () => {
  const res = await saveAiSettingsFromInputs();
  if (res?.ok) {
    showSidebarMsg(`AI Coach saved (${res.config.provider.toUpperCase()} • ${res.config.model})`);
  }
});

document.getElementById('btnTestAiConfig')?.addEventListener('click', async () => {
  const statusEl = document.getElementById('aiConfigStatus');
  if (statusEl) statusEl.textContent = '⏳ Saving & testing AI connection...';
  await saveAiSettingsFromInputs();
  const res = await window.poromac.runAiAnalysis({ type: 'ping', payload: {} });
  if (res?.ok) {
    if (statusEl) statusEl.textContent = `✅ Connected (${res.provider} • ${res.model})`;
    showSidebarMsg(`AI Coach ready: ${res.provider} (${res.model})`);
  } else {
    if (statusEl) statusEl.textContent = `❌ ${res?.error || 'Error'}`;
    showSidebarMsg(`AI test failed: ${res?.error || 'Unknown error'}`);
  }
});

document.getElementById('btnHubAiProfile')?.addEventListener('click', async () => {
  if (!currentProfile) return;
  const btn = document.getElementById('btnHubAiProfile');
  const resBox = document.getElementById('hubAiProfileResult');
  if (!btn || !resBox) return;

  // Respect active Match History filters (Season / Year / Month / Queue / Role / Search)
  const filteredMatches = (currentProfile.matches || []).filter((m) => {
    const mDate = new Date(m.gameCreation || Date.now());
    const mYear = String(m.year || mDate.getFullYear());
    const mMonth = String(m.month || mDate.getMonth() + 1);
    const mSeason = m.season || `Season ${Math.max(1, Number(mYear) - 2010)}`;

    if (mhFilters.queue !== 'ALL' && m.queueCategory !== mhFilters.queue) return false;
    if (mhFilters.season !== 'ALL' && mSeason !== mhFilters.season) return false;
    if (mhFilters.year !== 'ALL' && mYear !== mhFilters.year) return false;
    if (mhFilters.month !== 'ALL' && mMonth !== mhFilters.month) return false;
    if (mhFilters.role !== 'ALL' && m.role !== mhFilters.role) return false;
    if (mhFilters.search && !String(m.championName || '').toLowerCase().includes(mhFilters.search.toLowerCase())) return false;
    return true;
  });

  const rankedMatches = filteredMatches.filter(isRankedSoloOrFlex);
  const excludedCount = filteredMatches.length - rankedMatches.length;

  const filterParts = [];
  if (mhFilters.queue !== 'ALL') filterParts.push(mhFilters.queue);
  else filterParts.push('Solo/Flex Ranked only');
  if (mhFilters.season !== 'ALL') filterParts.push(mhFilters.season);
  if (mhFilters.year !== 'ALL') filterParts.push(mhFilters.year);
  if (mhFilters.month !== 'ALL') filterParts.push(`Month ${mhFilters.month}`);
  if (mhFilters.role !== 'ALL') filterParts.push(mhFilters.role);
  if (mhFilters.search) filterParts.push(mhFilters.search);

  if (rankedMatches.length === 0) {
    resBox.classList.remove('hidden');
    resBox.innerHTML = `<div class="ai-hub-result-head"><span>ℹ️ NO RANKED GAMES FOUND</span><button type="button" class="btn ghost" style="padding:2px 8px;font-size:10px;" id="btnCloseHubAi">Hide</button></div><div style="color:#cbd5e1;font-size:12px;">The current filters contain no <strong>Ranked Solo/Duo</strong> or <strong>Ranked Flex</strong> games. Normals, ARAM, Arena &amp; Clash are automatically excluded from AI analysis.</div>`;
    document.getElementById('btnCloseHubAi')?.addEventListener('click', () => {
      resBox.classList.add('hidden');
    });
    return;
  }

  const excludedNote = excludedCount > 0 ? ` • ${excludedCount} non-ranked excluded` : '';

  btn.disabled = true;
  btn.textContent = '⏳ AI analyzing...';
  resBox.classList.remove('hidden');
  resBox.innerHTML = `<div class="ai-hub-result-head"><span>🤖 AI PROFILE COACH ANALYZING ${rankedMatches.length} RANKED GAMES${excludedNote}...</span></div><div style="color:#94a3b8;">Building personalized strengths/weaknesses &amp; climb analysis...</div>`;

  let res;
  try {
    res = await window.poromac.runAiAnalysis({
      type: 'profile',
      payload: {
        riotId: currentProfile.riotId,
        soloRank: currentProfile.soloQueue?.rankText || 'Unranked',
        flexRank: currentProfile.flexQueue?.rankText || 'Unranked',
        filterDesc: filterParts.join(' • '),
        matches: rankedMatches
      }
    });
  } catch (err) {
    res = { ok: false, error: err?.message || 'AI connection error.' };
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Start AI Analysis';
  }

  if (!res?.ok) {
    resBox.innerHTML = `<div class="ai-hub-result-head"><span>⚠️ AI COACH NOT CONFIGURED / ERROR</span></div><div class="ai-hub-result-err">${formatHubAiMarkdown(res?.error || 'Unknown error')}</div>`;
  } else {
    resBox.innerHTML = `<div class="ai-hub-result-head"><span>✨ AI PROFILE COACH (${res.provider} • ${res.model} • ${rankedMatches.length} ranked games${excludedNote})</span><button type="button" class="btn ghost" style="padding:2px 8px;font-size:10px;" id="btnCloseHubAi">Hide</button></div><div>${formatHubAiMarkdown(res.text)}</div>`;
    document.getElementById('btnCloseHubAi')?.addEventListener('click', () => {
      resBox.classList.add('hidden');
    });
  }
});

initAiSettingsUi();
