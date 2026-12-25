/* PoroMac — Lolalytics-style Champion & Item Winrate Explorer */

const TIER_RANK = {
  'S+': 100, S: 92, 'S-': 85,
  'A+': 78, A: 72, 'A-': 66,
  'B+': 58, B: 52, 'B-': 46,
  'C+': 38, C: 32, 'C-': 26,
  'D+': 18, D: 12, 'D-': 6
};

const LANE_LABELS = {
  top: 'Top',
  jungle: 'Jungle',
  middle: 'Mid',
  bottom: 'Bot',
  support: 'Support'
};

const ELO_LABELS = {
  all: 'All Ranks',
  iron: 'Iron',
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  gold_plus: 'Gold+',
  platinum: 'Platinum',
  platinum_plus: 'Platinum+',
  emerald: 'Emerald',
  emerald_plus: 'Emerald+',
  diamond: 'Diamond',
  diamond_plus: 'Diamond+',
  master_plus: 'Master+'
};

const REGION_LABELS = {
  all: 'All Servers',
  euw: 'EUW',
  eune: 'EUNE',
  na: 'NA',
  kr: 'KR',
  br: 'BR',
  lan: 'LAN',
  las: 'LAS',
  oce: 'OCE',
  jp: 'JP',
  tr: 'TR',
  ru: 'RU',
  vn: 'VN',
  tw: 'TW'
};

function getFilterLabel(elo = state.eloTier, reg = state.region) {
  const e = ELO_LABELS[elo] || 'Emerald+';
  return reg && reg !== 'all' ? `${e} • ${REGION_LABELS[reg] || reg.toUpperCase()}` : e;
}

function getScopeKey(elo = state.eloTier, reg = state.region) {
  return reg && reg !== 'all' ? `${elo}__${reg}` : elo;
}

const LANE_TO_POS = {
  '': '',
  top: 'TOP',
  jungle: 'JUNGLE',
  middle: 'MIDDLE',
  bottom: 'BOTTOM',
  support: 'UTILITY'
};

const SPELL_ICONS = {
  1: 'SummonerBoost',
  3: 'SummonerExhaust',
  4: 'SummonerFlash',
  6: 'SummonerHaste',
  7: 'SummonerHeal',
  11: 'SummonerSmite',
  12: 'SummonerTeleport',
  14: 'SummonerDot',
  21: 'SummonerBarrier',
  32: 'SummonerSnowball'
};

let state = {
  ddragonVersion: '16.24.1',
  champions: [],
  championById: {},
  itemCatalog: {},
  syncStatus: null,
  eloTier: 'emerald_plus',
  region: 'all',
  search: '',
  laneFilter: 'all',
  sortBy: 'wr',
  selectedChampName: null,
  selectedLanePos: '',
  currentBuild: null,
  currentChampMeta: null,
  itemTab: 'slots',
  counterLane: '',
  counterMode: 'split',
  counterSearch: '',
  detailReqId: 0,
  overviewReqId: 0,
  lastSidebarStreamRefreshAt: 0,
  lastAppliedSyncFinishedAt: 0
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getItemName(id) {
  const meta = state.itemCatalog[String(id)];
  return meta?.name || `Item #${id}`;
}

function getItemCost(id) {
  const meta = state.itemCatalog[String(id)];
  return Number.isFinite(Number(meta?.cost)) && Number(meta.cost) > 0 ? `${meta.cost}g` : '';
}

function getItemIconUrl(id) {
  return `https://ddragon.leagueoflegends.com/cdn/${state.ddragonVersion}/img/item/${id}.png`;
}

function getSpellIconUrl(spellId) {
  const key = SPELL_ICONS[Number(spellId)];
  return key ? `https://ddragon.leagueoflegends.com/cdn/${state.ddragonVersion}/img/spell/${key}.png` : '';
}

function getChampionSlugLocal(name) {
  const cleaned = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (cleaned === 'monkeyking') return 'wukong';
  if (cleaned === 'nunuwillump') return 'nunu';
  if (cleaned === 'renataglasc') return 'renata';
  return cleaned;
}

function wrClass(wr) {
  const n = Number(wr);
  if (!Number.isFinite(n)) return 'wr-mid';
  if (n >= 55) return 'wr-god';
  if (n >= 52) return 'wr-high';
  if (n >= 50) return 'wr-good';
  if (n >= 48) return 'wr-mid';
  return 'wr-low';
}

function tierClass(tier) {
  const t = String(tier || '').toUpperCase();
  if (t.startsWith('S')) return 'tier-s';
  if (t.startsWith('A')) return 'tier-a';
  if (t.startsWith('B')) return 'tier-b';
  if (t.startsWith('C')) return 'tier-c';
  if (t.startsWith('D')) return 'tier-d';
  return '';
}

function fmtNum(n) {
  const v = Number(n) || 0;
  if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`;
  return String(v);
}

function fmtPct(v, digits = 1) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return `${Number(v).toFixed(digits)}%`;
}

function fmtAge(ts) {
  const t = Number(ts) || 0;
  if (!t) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - t) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  return `${diffH}h ago`;
}

function updateSyncBadge(status) {
  if (!status) return;
  state.syncStatus = status;
  const pill = document.getElementById('metaSyncPill');
  const btn = document.getElementById('btnMetaRefreshAll');
  if (!pill) return;

  const activeReg = state.region || 'all';
  const statusLbl = getFilterLabel(status.eloTier || state.eloTier, status.region || 'all');
  const viewLbl = getFilterLabel(state.eloTier, activeReg);
  if (status.running) {
    pill.textContent = `🔄 Sync ${statusLbl} ${status.completed}/${status.total}`;
    pill.className = 'meta-pill sync running';
    pill.title = 'Syncing stats from Lolalytics...';
    if (btn) btn.disabled = true;
  } else {
    const count = state.champions.filter((c) => c.winrate !== null).length || status.cachedCount || 0;
    const scope = getScopeKey(state.eloTier, activeReg);
    const lastTs = Number(status.lastSyncByElo?.[scope]) || (activeReg === 'all' && state.eloTier === 'emerald_plus' ? Number(status.lastFullSyncAt) || 0 : 0);
    const ageTxt = fmtAge(lastTs);
    pill.textContent = `💾 ${count} Champs (${viewLbl})${ageTxt ? ` • ${ageTxt}` : ''}`;
    pill.className = 'meta-pill sync ok';
    const timeStr = lastTs ? new Date(lastTs).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '—';
    pill.title = `Cached locally • Auto-syncs on launch & every 12h (Last sync: ${timeStr})`;
    if (btn) btn.disabled = false;
  }
}

function updatePatchBadge() {
  const patchEl = document.getElementById('metaPatchPill');
  if (!patchEl) return;
  const p =
    state.currentBuild?.patch ||
    state.champions.find((c) => c.patch)?.patch ||
    '—';
  patchEl.textContent = p && p !== '—' ? `Patch ${p}` : 'Patch —';
}

function getFilteredChampions() {
  const q = state.search.trim().toLowerCase();
  const lane = state.laneFilter;
  let list = state.champions.filter((c) => {
    if (q && !c.name.toLowerCase().includes(q) && !c.slug.includes(q)) return false;
    if (lane !== 'all') {
      const mainMatch = String(c.lane || '').toLowerCase() === lane;
      const rateMatch = Number(c.laneRates?.[lane] || 0) >= 12;
      if (!mainMatch && !rateMatch) return false;
    }
    return true;
  });

  const sortBy = state.sortBy;
  list.sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name);
    if (sortBy === 'tier') {
      const diff = (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0);
      if (diff !== 0) return diff;
      return (b.winrate ?? -1) - (a.winrate ?? -1);
    }
    if (sortBy === 'games') return (b.games || 0) - (a.games || 0);
    if (sortBy === 'pr') return (b.pickrate ?? -1) - (a.pickrate ?? -1);
    // Default: winrate desc
    return (b.winrate ?? -1) - (a.winrate ?? -1);
  });

  return list;
}

function renderChampionList() {
  const container = document.getElementById('metaChampList');
  const countEl = document.getElementById('metaChampCount');
  if (!container) return;

  const list = getFilteredChampions();
  if (countEl) countEl.textContent = `${list.length} Champions`;

  const html = list
    .map((c) => {
      const active = state.selectedChampName && c.name.toLowerCase() === state.selectedChampName.toLowerCase();
      const laneLabel = LANE_LABELS[String(c.lane || '').toLowerCase()] || '—';
      const wrTxt = c.winrate !== null ? `${Number(c.winrate).toFixed(1)}%` : '—';
      return `
        <button type="button" class="meta-champ-row${active ? ' active' : ''}" data-champ="${escapeHtml(c.name)}">
          <img src="${escapeHtml(c.icon)}" alt="${escapeHtml(c.name)}" loading="lazy" />
          <div class="mcr-mid">
            <span class="mcr-name">${escapeHtml(c.name)}</span>
            <span class="mcr-sub">
              <span>${escapeHtml(laneLabel)}</span>
              ${c.pickrate !== null ? `<span>PR ${Number(c.pickrate).toFixed(1)}%</span>` : ''}
            </span>
          </div>
          <span class="meta-tier-badge ${tierClass(c.tier)}">${escapeHtml(c.tier || '—')}</span>
          <div>
            <div class="mcr-wr ${wrClass(c.winrate)}">${escapeHtml(wrTxt)}</div>
            <div class="mcr-games">${c.games ? fmtNum(c.games) : '—'}</div>
          </div>
        </button>
      `;
    })
    .join('');

  if (container._lastHtml === html) return;
  const prevScroll = container.scrollTop;
  container._lastHtml = html;
  container.innerHTML = html;
  container.scrollTop = prevScroll;

  container.querySelectorAll('.meta-champ-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-champ');
      if (name) selectChampion(name, '');
    });
  });
}

function renderCoreRow(elItems, elStats, core) {
  if (!elItems || !elStats) return;
  if (!core || !Array.isArray(core.ids) || core.ids.length === 0) {
    elStats.textContent = 'No data';
    elItems.innerHTML = '<span class="meta-hint">Not enough games for this lane.</span>';
    return;
  }

  elStats.innerHTML = `<span class="${wrClass(core.wr)}">${fmtPct(core.wr, 2)} WR</span> • ${fmtNum(core.n)} games`;
  elItems.innerHTML = core.ids
    .map(
      (id, idx) => `
        ${idx > 0 ? '<span class="core-arrow">→</span>' : ''}
        <div class="core-item-chip" title="${escapeHtml(getItemName(id))}${getItemCost(id) ? ` (${getItemCost(id)})` : ''}">
          <img src="${escapeHtml(getItemIconUrl(id))}" alt="${escapeHtml(getItemName(id))}" />
          <span>${escapeHtml(getItemName(id))}</span>
        </div>
      `
    )
    .join('');
}

function renderItemStatCard(it) {
  const name = getItemName(it.id);
  const cost = getItemCost(it.id);
  return `
    <div class="item-wr-card" title="${escapeHtml(name)}${cost ? ` • ${cost}` : ''}">
      <img src="${escapeHtml(getItemIconUrl(it.id))}" alt="${escapeHtml(name)}" loading="lazy" />
      <div class="iwc-body">
        <div class="iwc-name">${escapeHtml(name)}</div>
        <div class="iwc-wr-row">
          <span class="iwc-wr ${wrClass(it.wr)}">${fmtPct(it.wr, 2)}</span>
          <span class="iwc-pr">PR ${fmtPct(it.pr, 1)}</span>
        </div>
        <div class="iwc-sub">
          <span>${fmtNum(it.n)} games</span>
          <span>${it.time ? `Avg ${it.time}m` : cost}</span>
        </div>
      </div>
    </div>
  `;
}

function renderSlotsView(itemStats) {
  const container = document.getElementById('metaSlotsView');
  if (!container) return;

  if (!itemStats) {
    container.innerHTML = '<div class="meta-hint">No detailed slot winrates available. Click “🔄 Reload” above.</div>';
    return;
  }

  const slotDefs = [
    { key: 'boots', label: '🥾 Boots' },
    { key: 'item1', label: '1️⃣ 1st Item' },
    { key: 'item2', label: '2️⃣ 2nd Item' },
    { key: 'item3', label: '3️⃣ 3rd Item' },
    { key: 'item4', label: '4️⃣ 4th Item' },
    { key: 'item5', label: '5️⃣ 5th Item' },
    { key: 'start', label: '🌱 Starter Items' }
  ];

  const html = slotDefs
    .map(({ key, label }) => {
      const list = Array.isArray(itemStats[key]) ? itemStats[key] : [];
      if (!list.length) return '';
      return `
        <div class="slot-group">
          <div class="slot-label">${escapeHtml(label)}</div>
          <div class="slot-items-grid">
            ${list.map(renderItemStatCard).join('')}
          </div>
        </div>
      `;
    })
    .filter(Boolean)
    .join('');

  container.innerHTML = html || '<div class="meta-hint">No slot data available.</div>';
}

function renderPopularTable(title, list) {
  if (!Array.isArray(list) || !list.length) {
    return `<div><div class="pop-col-title">${escapeHtml(title)}</div><div class="meta-hint">No data</div></div>`;
  }
  const rows = list
    .map(
      (it) => `
        <tr>
          <td>
            <div class="pop-item-cell">
              <img src="${escapeHtml(getItemIconUrl(it.id))}" alt="${escapeHtml(getItemName(it.id))}" loading="lazy" />
              <div class="pop-item-meta">
                <strong>${escapeHtml(getItemName(it.id))}</strong>
                <small>${escapeHtml(getItemCost(it.id))}${it.time ? ` • Avg ${it.time}m` : ''}</small>
              </div>
            </div>
          </td>
          <td class="num"><strong class="${wrClass(it.wr)}">${fmtPct(it.wr, 2)}</strong></td>
          <td class="num">${fmtPct(it.pr, 1)}</td>
          <td class="num">${fmtNum(it.n)}</td>
        </tr>
      `
    )
    .join('');
  return `
    <div>
      <div class="pop-col-title">${escapeHtml(title)}</div>
      <table class="pop-table">
        <thead>
          <tr><th>Item</th><th class="num">WR</th><th class="num">PR</th><th class="num">Games</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function renderPopularView(itemStats) {
  const container = document.getElementById('metaPopularView');
  if (!container) return;
  if (!itemStats) {
    container.innerHTML = '<div class="meta-hint">No item overview available.</div>';
    return;
  }
  container.innerHTML =
    renderPopularTable('🔥 Most Popular Items', itemStats.popular) +
    renderPopularTable('🏆 Highest Winrate Items', itemStats.winning);
}

function renderRunes(runes) {
  const body = document.getElementById('metaRuneBody');
  const wrEl = document.getElementById('runeWrBadge');
  const btn = document.getElementById('btnImportRunes');
  const fb = document.getElementById('metaRuneFeedback');
  if (fb) fb.classList.add('hidden');
  if (!body) return;

  if (!runes || !Array.isArray(runes.selectedPerkIds) || runes.selectedPerkIds.length !== 9) {
    if (wrEl) wrEl.textContent = '—';
    if (btn) btn.disabled = true;
    body.innerHTML = '<span class="meta-hint">No rune data available.</span>';
    return;
  }

  if (wrEl) wrEl.textContent = runes.winrate !== null ? `${runes.winrate}% WR` : '';
  if (btn) btn.disabled = false;

  const names = Array.isArray(runes.perkNames) ? runes.perkNames : runes.selectedPerkIds.map(String);
  const pri = names.slice(0, 4);
  const sec = names.slice(4, 6);
  const shards = names.slice(6, 9);

  body.innerHTML = `
    <div class="rune-keystone">★ ${escapeHtml(runes.keystoneName || pri[0])}</div>
    <div class="meta-hint">${escapeHtml(runes.summary || '')}</div>
    <div class="rune-row">${pri.map((n) => `<span class="rune-pill">${escapeHtml(n)}</span>`).join('')}</div>
    <div class="rune-row">${sec.map((n) => `<span class="rune-pill sec">${escapeHtml(n)}</span>`).join('')}</div>
    <div class="rune-row">${shards.map((n) => `<span class="rune-pill shard">${escapeHtml(n)}</span>`).join('')}</div>
  `;
}

function renderCounterCard(entry, showPr = false) {
  const c = state.championById[entry.id] || state.championById[String(entry.id)];
  if (!c) return '';
  const hasDelta = entry.d2 !== null && entry.d2 !== undefined && Number.isFinite(Number(entry.d2));
  const deltaNum = hasDelta ? Number(entry.d2) : 0;
  const deltaCls = deltaNum < 0 ? 'neg' : 'pos';
  const deltaTxt = hasDelta ? `Δ ${deltaNum >= 0 ? '+' : ''}${deltaNum.toFixed(1)}%` : '';
  return `
    <button type="button" class="mu-card" data-champ="${escapeHtml(c.name)}" title="Switch to ${escapeHtml(c.name)}">
      <img src="${escapeHtml(c.icon)}" alt="${escapeHtml(c.name)}" loading="lazy" />
      <div class="mu-card-body">
        <div class="mu-card-top">
          <span class="mu-card-name">${escapeHtml(c.name)}</span>
          ${deltaTxt ? `<span class="mu-delta ${deltaCls}">${escapeHtml(deltaTxt)}</span>` : ''}
        </div>
        <div class="mu-card-sub">
          <strong class="${wrClass(entry.wr)}">${entry.wr !== null && entry.wr !== undefined ? fmtPct(entry.wr, 1) : '—'}</strong>
          <span>${showPr && entry.pr !== null ? `PR ${fmtPct(entry.pr, 1)} • ` : ''}${entry.n ? fmtNum(entry.n) : '—'}</span>
        </div>
      </div>
    </button>
  `;
}

function bindCounterCardClicks(container) {
  container?.querySelectorAll('.mu-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-champ');
      if (name) selectChampion(name, '');
    });
  });
}

function renderCountersSection() {
  const b = state.currentBuild;
  const weakEl = document.getElementById('countersWeakList');
  const strongEl = document.getElementById('countersStrongList');
  const commonEl = document.getElementById('counterCommonView');
  const splitView = document.getElementById('counterSplitView');
  if (!weakEl || !strongEl || !commonEl || !splitView || !b) return;

  const ms = b.matchupStats;
  const laneKey = state.counterLane && ms?.byLane?.[state.counterLane]
    ? state.counterLane
    : (ms?.defaultLane || String(b.lane || 'middle').toLowerCase());
  state.counterLane = laneKey;

  document.querySelectorAll('#counterLaneTabs .meta-mini-tab').forEach((btn) => {
    const ln = btn.getAttribute('data-clane');
    btn.classList.toggle('active', ln === laneKey);
    btn.disabled = Boolean(ms?.byLane) && !ms.byLane[ln];
  });

  document.querySelectorAll('#counterModeTabs .meta-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-cmode') === state.counterMode);
  });

  const q = state.counterSearch.trim().toLowerCase();
  const filterBySearch = (arr) => {
    if (!q) return arr;
    return arr.filter((entry) => {
      const c = state.championById[entry.id] || state.championById[String(entry.id)];
      return c && c.name.toLowerCase().includes(q);
    });
  };

  if (ms?.byLane?.[laneKey]) {
    const data = ms.byLane[laneKey];
    if (state.counterMode === 'common') {
      splitView.classList.add('hidden');
      commonEl.classList.remove('hidden');
      const list = filterBySearch(data.common || []);
      commonEl.innerHTML = list.map((e) => renderCounterCard(e, true)).filter(Boolean).join('')
        || '<span class="meta-hint">No matchups found for this filter.</span>';
      bindCounterCardClicks(commonEl);
    } else {
      commonEl.classList.add('hidden');
      splitView.classList.remove('hidden');
      const weak = filterBySearch(data.weak || []);
      const strong = filterBySearch(data.strong || []);
      weakEl.innerHTML = weak.map((e) => renderCounterCard(e, false)).filter(Boolean).join('')
        || '<span class="meta-hint">No counter data for this filter.</span>';
      strongEl.innerHTML = strong.map((e) => renderCounterCard(e, false)).filter(Boolean).join('')
        || '<span class="meta-hint">No matchup data for this filter.</span>';
      bindCounterCardClicks(weakEl);
      bindCounterCardClicks(strongEl);
    }
    return;
  }

  // Fallback to header.counters IDs when offline before upgrade
  commonEl.classList.add('hidden');
  splitView.classList.remove('hidden');
  const weakFallback = filterBySearch((b.counters?.weak || []).map((id) => ({ id, wr: null, d2: null, pr: null, n: 0 })));
  const strongFallback = filterBySearch((b.counters?.strong || []).map((id) => ({ id, wr: null, d2: null, pr: null, n: 0 })));
  weakEl.innerHTML = weakFallback.map((e) => renderCounterCard(e, false)).filter(Boolean).join('')
    || '<span class="meta-hint">No counter data available — click “🔄 Reload” above.</span>';
  strongEl.innerHTML = strongFallback.map((e) => renderCounterCard(e, false)).filter(Boolean).join('')
    || '<span class="meta-hint">No matchup data available.</span>';
  bindCounterCardClicks(weakEl);
  bindCounterCardClicks(strongEl);
}

function renderDetail() {
  const empty = document.getElementById('metaEmptyState');
  const content = document.getElementById('metaContent');
  const b = state.currentBuild;
  const c = state.currentChampMeta;

  if (!b || !c) {
    empty?.classList.remove('hidden');
    content?.classList.add('hidden');
    return;
  }

  empty?.classList.add('hidden');
  content?.classList.remove('hidden');
  updatePatchBadge();

  document.getElementById('heroChampIcon').src = c.icon || '';
  document.getElementById('heroChampName').textContent = c.name || b.championName;

  const tierEl = document.getElementById('heroTierBadge');
  tierEl.textContent = b.tier || '—';
  tierEl.className = `meta-tier-badge ${tierClass(b.tier)}`;

  const rankEl = document.getElementById('heroRankPill');
  const laneTxt = LANE_LABELS[String(b.lane || '').toLowerCase()] || 'All';
  const filterTxt = getFilterLabel(b.eloTier || state.eloTier, b.region || state.region);
  rankEl.textContent = b.rank && b.rankTotal
    ? `#${b.rank} / ${b.rankTotal} ${laneTxt} • ${filterTxt}`
    : `${laneTxt} • ${filterTxt} • Patch ${b.patch || '—'}`;

  document.getElementById('heroSkillOrder').textContent = `Skill: ${b.skillOrder || '—'}`;
  const spellsEl = document.getElementById('heroSpells');
  spellsEl.innerHTML = (b.spells || [])
    .map((sid) => {
      const url = getSpellIconUrl(sid);
      return url ? `<img src="${escapeHtml(url)}" alt="Spell ${sid}" />` : '';
    })
    .join('');

  // Damage Split
  const dmgWrap = document.getElementById('heroDmgWrap');
  if (b.damageSplit) {
    dmgWrap.classList.remove('hidden');
    document.getElementById('dmgPhysBar').style.width = `${b.damageSplit.physical}%`;
    document.getElementById('dmgMagBar').style.width = `${b.damageSplit.magic}%`;
    document.getElementById('dmgTrueBar').style.width = `${b.damageSplit.true}%`;
    document.getElementById('dmgLabels').textContent =
      `AD ${b.damageSplit.physical}% • AP ${b.damageSplit.magic}% • True ${b.damageSplit.true}%`;
  } else {
    dmgWrap.classList.add('hidden');
  }

  // KPIs
  const wrEl = document.getElementById('kpiWr');
  wrEl.textContent = b.winrate !== null ? `${Number(b.winrate).toFixed(1)}%` : '—';
  wrEl.className = wrClass(b.winrate);
  document.getElementById('kpiPr').textContent = b.pickrate !== null ? `${Number(b.pickrate).toFixed(1)}%` : '—';
  document.getElementById('kpiBr').textContent = b.banrate !== null ? `${Number(b.banrate).toFixed(1)}%` : '—';
  document.getElementById('kpiGames').textContent = b.games ? fmtNum(b.games) : '—';

  // Lane Switcher
  const sw = document.getElementById('heroLaneSwitcher');
  const activeLane = String(b.lane || '').toLowerCase();
  const lanes = ['top', 'jungle', 'middle', 'bottom', 'support'];
  sw.innerHTML = lanes
    .map((ln) => {
      const rate = b.laneRates?.[ln];
      const isAct = activeLane === ln;
      return `
        <button type="button" class="lane-btn${isAct ? ' active' : ''}" data-pos="${LANE_TO_POS[ln]}">
          ${escapeHtml(LANE_LABELS[ln])}${rate ? `<small>${rate}%</small>` : ''}
        </button>
      `;
    })
    .join('');
  sw.querySelectorAll('.lane-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pos = btn.getAttribute('data-pos') || '';
      selectChampion(c.name, pos);
    });
  });

  // Core builds
  renderCoreRow(
    document.getElementById('mostCommonItems'),
    document.getElementById('mostCommonStats'),
    b.mostCommonCore || (b.coreIds?.length ? { ids: [b.bootsId, ...b.coreIds.slice(0, 2)].filter(Boolean), wr: b.winrate, n: b.games } : null)
  );
  renderCoreRow(
    document.getElementById('highestWinItems'),
    document.getElementById('highestWinStats'),
    b.highestWinCore
  );

  // Item winrates
  renderSlotsView(b.itemStats);
  renderPopularView(b.itemStats);
  applyItemTab();

  // Runes & Counters
  renderRunes(b.runes);
  state.counterLane = b.matchupStats?.defaultLane || String(b.lane || '').toLowerCase();
  renderCountersSection();

  // Keep Item/Rune Editor WR badges & separate WR popup live when Elo/Region/Champion changes
  if (editorState.view === 'editor') {
    renderEditorAll();
  } else if (editorState.view === 'runes') {
    renderRuneEditorAll();
  }
  if (!editorState.userClosedWrPopup && (editorState.view === 'editor' || editorState.view === 'runes')) {
    window.poromac.syncItemWrWindow?.({
      championName: c.name,
      eloTier: state.eloTier,
      region: state.region
    });
  }
}

function applyItemTab() {
  const slots = document.getElementById('metaSlotsView');
  const pop = document.getElementById('metaPopularView');
  document.querySelectorAll('#metaItemViewTabs .meta-tab').forEach((t) => {
    t.classList.toggle('active', t.getAttribute('data-tab') === state.itemTab);
  });
  if (state.itemTab === 'popular') {
    slots?.classList.add('hidden');
    pop?.classList.remove('hidden');
  } else {
    slots?.classList.remove('hidden');
    pop?.classList.add('hidden');
  }
}

async function selectChampion(championName, position = '', { forceRefresh = false } = {}) {
  state.selectedChampName = championName;
  state.selectedLanePos = position;
  renderChampionList();

  const reqId = ++state.detailReqId;
  const loader = document.getElementById('metaDetailLoading');
  const filterLabel = getFilterLabel(state.eloTier, state.region);
  if (loader) {
    loader.textContent = `⏳ Loading ${championName} (${filterLabel}) from Lolalytics...`;
    loader.classList.remove('hidden');
  }

  try {
    const res = await window.poromac.getMetaChampion({
      championName,
      position,
      forceRefresh,
      eloTier: state.eloTier,
      region: state.region
    });
    if (reqId !== state.detailReqId) return;
    if (res?.ddragonVersion) state.ddragonVersion = res.ddragonVersion;
    if (res?.ok && res.build) {
      state.currentBuild = res.build;
      state.currentChampMeta = res.champion;
      // Keep sidebar row fresh when we upgraded or switched Elo/Region for a champion
      const idx = state.champions.findIndex((c) => c.name.toLowerCase() === String(res.champion?.name || championName).toLowerCase());
      if (idx >= 0) {
        const b = res.build;
        const matchesFilter = (!b.eloTier || b.eloTier === state.eloTier) && ((!b.region || b.region === 'all' ? 'all' : b.region) === state.region);
        const shouldUpdateRow = (!position && matchesFilter) || state.champions[idx].winrate === null;
        if (shouldUpdateRow) {
          state.champions[idx] = {
            ...state.champions[idx],
            patch: b.patch || state.champions[idx].patch,
            lane: b.lane || state.champions[idx].lane,
            tier: b.tier || state.champions[idx].tier,
            winrate: b.winrate ?? state.champions[idx].winrate,
            pickrate: b.pickrate ?? state.champions[idx].pickrate,
            banrate: b.banrate ?? state.champions[idx].banrate,
            games: b.games || state.champions[idx].games,
            laneRates: b.laneRates || state.champions[idx].laneRates,
            hasItemStats: Boolean(b.itemStats),
            hasMatchupStats: Boolean(b.matchupStats)
          };
          renderChampionList();
        }
      }
      renderDetail();
    } else if (!state.currentBuild) {
      renderDetail();
    }
  } finally {
    if (reqId === state.detailReqId) {
      loader?.classList.add('hidden');
    }
  }
}

async function loadOverview(initialChamp = null, { reloadDetail = true, eloTier = undefined, region = undefined } = {}) {
  const reqId = ++state.overviewReqId;
  const requestedElo = eloTier || state.eloTier;
  const requestedReg = region || state.region;
  const data = await window.poromac.getMetaOverview({ eloTier: requestedElo, region: requestedReg });
  if (!data || reqId !== state.overviewReqId) return;
  if (data.eloTier && data.eloTier !== state.eloTier) return;
  if (data.region && data.region !== state.region) return;
  applyOverviewPayload(data);

  if (reloadDetail) {
    const target =
      initialChamp ||
      state.selectedChampName ||
      state.champions.find((c) => c.name.toLowerCase() === 'wukong')?.name ||
      getFilteredChampions()[0]?.name ||
      null;

    if (target) {
      await selectChampion(target, state.selectedLanePos || '');
    }
  }
}

function applyOverviewPayload(data) {
  if (!data) return;
  if (data.eloTier) state.eloTier = data.eloTier;
  if (data.region) state.region = data.region;
  const eloSelect = document.getElementById('metaEloSelect');
  if (eloSelect && eloSelect.value !== state.eloTier) {
    eloSelect.value = state.eloTier;
  }
  const regionSelect = document.getElementById('metaRegionSelect');
  if (regionSelect && regionSelect.value !== state.region) {
    regionSelect.value = state.region;
  }
  state.ddragonVersion = data.ddragonVersion || state.ddragonVersion;
  state.champions = Array.isArray(data.champions) ? data.champions : [];
  state.championById = data.championById || {};
  state.itemCatalog = data.itemCatalog || {};
  if (Array.isArray(data.runeTrees) && data.runeTrees.length > 0) {
    state.runeTrees = data.runeTrees;
    indexRuneTreesForEditor(data.runeTrees);
  }
  updateSyncBadge(data.syncStatus);
  updatePatchBadge();
  renderChampionList();
}

function wireEvents() {
  document.getElementById('metaSearchInput')?.addEventListener('input', (e) => {
    state.search = e.target.value || '';
    renderChampionList();
  });

  document.querySelectorAll('#metaLaneChips .meta-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#metaLaneChips .meta-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.laneFilter = btn.getAttribute('data-lane') || 'all';
      renderChampionList();
    });
  });

  document.getElementById('metaSortSelect')?.addEventListener('change', (e) => {
    state.sortBy = e.target.value || 'wr';
    renderChampionList();
  });

  document.querySelectorAll('#metaItemViewTabs .meta-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.itemTab = btn.getAttribute('data-tab') || 'slots';
      applyItemTab();
    });
  });

  document.querySelectorAll('#counterLaneTabs .meta-mini-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      state.counterLane = btn.getAttribute('data-clane') || '';
      renderCountersSection();
    });
  });

  document.querySelectorAll('#counterModeTabs .meta-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.counterMode = btn.getAttribute('data-cmode') || 'split';
      renderCountersSection();
    });
  });

  document.getElementById('counterSearchInput')?.addEventListener('input', (e) => {
    state.counterSearch = e.target.value || '';
    renderCountersSection();
  });

  const handleFilterChange = async (nextElo, nextRegion) => {
    state.eloTier = nextElo;
    state.region = nextRegion;
    state.lastSidebarStreamRefreshAt = 0;

    const loader = document.getElementById('metaDetailLoading');
    const filterLabel = getFilterLabel(nextElo, nextRegion);
    if (loader) {
      loader.textContent = `⏳ Loading ${state.selectedChampName || 'Champion'} (${filterLabel}) from Lolalytics...`;
      loader.classList.remove('hidden');
    }

    const detailPromise = state.selectedChampName
      ? selectChampion(state.selectedChampName, state.selectedLanePos || '', { forceRefresh: false })
      : Promise.resolve();

    const overviewPromise = (async () => {
      try {
        const overview = await window.poromac.setMetaFilter({ eloTier: nextElo, region: nextRegion });
        if (overview && state.eloTier === nextElo && state.region === nextRegion) {
          applyOverviewPayload(overview);
        }
      } catch (_err) {
        // Keep UI responsive even if saving filter or overview refresh fails
      }
    })();

    await Promise.all([detailPromise, overviewPromise]);
  };

  document.getElementById('metaEloSelect')?.addEventListener('change', (e) => {
    handleFilterChange(e.target.value || 'emerald_plus', state.region);
  });

  document.getElementById('metaRegionSelect')?.addEventListener('change', (e) => {
    handleFilterChange(state.eloTier, e.target.value || 'all');
  });

  document.getElementById('btnMetaRefreshAll')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnMetaRefreshAll');
    if (btn) btn.disabled = true;
    await window.poromac.refreshMetaAll({ eloTier: state.eloTier, region: state.region });
    await loadOverview(state.selectedChampName, { eloTier: state.eloTier, region: state.region });
  });

  document.getElementById('btnHeroRefreshChamp')?.addEventListener('click', () => {
    if (!state.selectedChampName) return;
    selectChampion(state.selectedChampName, state.selectedLanePos, { forceRefresh: true });
  });

  document.getElementById('btnHeroOpenExternal')?.addEventListener('click', () => {
    if (!state.currentChampMeta?.name) return;
    const slug = getChampionSlugLocal(state.currentChampMeta.name);
    const lane = String(state.currentBuild?.lane || '').toLowerCase();
    const params = [];
    if (lane) params.push(`lane=${lane}`);
    if (state.eloTier && state.eloTier !== 'emerald_plus') params.push(`tier=${state.eloTier}`);
    if (state.region && state.region !== 'all') params.push(`region=${state.region}`);
    const url = `https://lolalytics.com/lol/${slug}/build/${params.length ? `?${params.join('&')}` : ''}`;
    window.poromac.openExternal?.(url);
  });

  document.getElementById('btnImportRunes')?.addEventListener('click', async () => {
    const page = state.currentBuild?.runes?.runePage;
    const fb = document.getElementById('metaRuneFeedback');
    if (!page || !fb) return;
    fb.classList.remove('hidden', 'ok', 'err');
    try {
      const res = await window.poromac.importRunes(page);
      if (res?.ok) {
        fb.textContent = `✅ Imported rune page “${page.name}” into your League Client!`;
        fb.classList.add('ok');
      } else {
        fb.textContent = `⚠️ Import failed: ${res?.error || 'League Client not ready'}`;
        fb.classList.add('err');
      }
    } catch (err) {
      fb.textContent = `⚠️ Import failed: ${err.message}`;
      fb.classList.add('err');
    }
  });

  window.poromac.onLolalyticsSyncProgress?.((status) => {
    updateSyncBadge(status);
    const statusReg = status?.region || 'all';
    if (status?.eloTier === state.eloTier && statusReg === state.region) {
      if (status.running && Date.now() - state.lastSidebarStreamRefreshAt >= 1200) {
        state.lastSidebarStreamRefreshAt = Date.now();
        loadOverview(state.selectedChampName, { reloadDetail: false, eloTier: state.eloTier, region: state.region });
      }
      if (!status.running && Number(status.finishedAt) > state.lastAppliedSyncFinishedAt) {
        state.lastAppliedSyncFinishedAt = Number(status.finishedAt);
        loadOverview(state.selectedChampName, { reloadDetail: false, eloTier: state.eloTier, region: state.region });
      }
    }
  });

  window.poromac.onMetaSelectChampion?.((champName) => {
    if (champName) selectChampion(champName, '');
  });

  window.poromac.onMetaSwitchView?.((viewName) => {
    switchMetaView(['editor', 'runes', 'clears'].includes(viewName) ? viewName : 'meta');
  });

  window.poromac.onWrPopupClosed?.(() => {
    editorState.userClosedWrPopup = true;
  });

  window.poromac.onMetaAddItemFromPopup?.((itemId) => {
    const id = Number(itemId);
    if (!id) return;
    if (editorState.view !== 'editor') {
      switchMetaView('editor');
    }
    addItemToActiveBlock(id);
    selectInspectorItem(id);
    showEdFeedback(`➕ Added ${getEditorItemDisplayName(id)} from the WR window!`, 'ok');
  });

  document.getElementById('btnOpenWrPopup')?.addEventListener('click', () => {
    editorState.userClosedWrPopup = false;
    window.poromac.openItemWrWindow?.({
      championName: state.currentChampMeta?.name || state.selectedChampName || 'Wukong',
      eloTier: state.eloTier,
      region: state.region,
      tab: editorState.view === 'runes' ? 'runes' : 'items'
    });
  });

  wireEditorEvents();
  wireRuneEditorEvents();
  wireJungleClearsEvents();
}

// --- Item Editor (Shop Browser, Descriptions, Drag & Drop, Live Champ Item-WR, Custom Sets & LCU Export) ---
let itemDragPayload = null;
const editorState = {
  view: 'meta',
  userClosedWrPopup: false,
  search: '',
  cat: 'all',
  sortBy: 'wr',
  onlyWithWr: false,
  selectedItemId: null,
  activeBlockIdx: 0,
  savedSets: [],
  currentSet: {
    id: null,
    title: 'New Item Set',
    championName: '',
    championId: null,
    lane: '',
    useInBuildAdvisor: false,
    blocks: [
      { title: 'Starter Items', items: [] },
      { title: 'Core Build', items: [] },
      { title: 'Situational', items: [] }
    ]
  }
};

function switchMetaView(viewName = 'meta') {
  editorState.view = ['editor', 'runes', 'clears'].includes(viewName) ? viewName : 'meta';
  const metaView = document.getElementById('metaExplorerView');
  const edView = document.getElementById('metaEditorView');
  const reView = document.getElementById('metaRuneEditorView');
  const jcView = document.getElementById('jungleClearsView');
  document.querySelectorAll('#metaViewTabs .meta-vtab').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-view') === editorState.view);
  });

  metaView?.classList.toggle('hidden', editorState.view !== 'meta');
  edView?.classList.toggle('hidden', editorState.view !== 'editor');
  reView?.classList.toggle('hidden', editorState.view !== 'runes');
  jcView?.classList.toggle('hidden', editorState.view !== 'clears');

  if (editorState.view === 'clears') {
    loadJungleClears({ forceRefresh: false });
    return;
  }

  if (editorState.view === 'editor' || editorState.view === 'runes') {
    if (!editorState.userClosedWrPopup) {
      window.poromac.openItemWrWindow?.({
        championName: state.currentChampMeta?.name || state.selectedChampName || 'Wukong',
        eloTier: state.eloTier,
        region: state.region,
        tab: editorState.view === 'runes' ? 'runes' : 'items'
      });
    }
  }

  if (editorState.view === 'editor') {
    if (!editorState.currentSet.championName && state.currentChampMeta?.name) {
      editorState.currentSet.championName = state.currentChampMeta.name;
      editorState.currentSet.championId = state.currentChampMeta.cid || null;
    }
    syncEditorChampDropdown();
    loadCustomItemSets().then(() => {
      renderEditorAll();
      if (!editorState.selectedItemId) {
        const firstCore = state.currentBuild?.coreIds?.[0] || 3078;
        if (state.itemCatalog[String(firstCore)]) {
          selectInspectorItem(firstCore);
        }
      }
    });
  } else if (editorState.view === 'runes') {
    if (!runeEditorState.currentPage.championName && state.currentChampMeta?.name) {
      runeEditorState.currentPage.championName = state.currentChampMeta.name;
      runeEditorState.currentPage.championId = state.currentChampMeta.cid || null;
    }
    syncRuneChampDropdown();
    loadCustomRunePages().then(() => {
      renderRuneEditorAll();
    });
  }
}

function getItemWrMapForCurrentChamp() {
  const map = new Map();
  const isStats = state.currentBuild?.itemStats;
  if (!isStats) return map;

  const mergeSlot = (list, slotLabel) => {
    for (const row of Array.isArray(list) ? list : []) {
      const id = Number(row?.id);
      if (!id) continue;
      const cur = map.get(id) || { id, wr: null, pr: null, n: 0, time: null, slots: [] };
      if (slotLabel === 'ALL') {
        cur.wr = row.wr ?? cur.wr;
        cur.pr = row.pr ?? cur.pr;
        cur.n = Math.max(cur.n, Number(row.n) || 0);
        cur.time = row.time ?? cur.time;
      } else {
        if (cur.wr === null && row.wr !== null) cur.wr = row.wr;
        if (cur.pr === null && row.pr !== null) cur.pr = row.pr;
        if (!cur.n && row.n) cur.n = Number(row.n) || 0;
        if (!cur.time && row.time) cur.time = row.time;
        cur.slots.push({ label: slotLabel, wr: row.wr, pr: row.pr, n: row.n });
      }
      map.set(id, cur);
    }
  };

  mergeSlot(isStats.allItems, 'ALL');
  mergeSlot(isStats.popular, 'Popular');
  mergeSlot(isStats.winning, 'Top WR');
  mergeSlot(isStats.boots, 'Boots');
  mergeSlot(isStats.start, 'Starter');
  mergeSlot(isStats.item1, '1st Item');
  mergeSlot(isStats.item2, '2nd Item');
  mergeSlot(isStats.item3, '3rd Item');
  mergeSlot(isStats.item4, '4th Item');
  mergeSlot(isStats.item5, '5th Item');
  return map;
}

function formatItemDescription(rawDesc) {
  if (!rawDesc) return '<span class="meta-hint">No description available (load online via Data Dragon).</span>';
  // 1. Escape ALL HTML first so remote Data Dragon text can never inject scripts/markup
  let safe = escapeHtml(String(rawDesc));
  // 2. Restore ONLY safe, known Data Dragon formatting tags as styled spans
  const tagMap = [
    ['mainText', 'span', 'dd-main'],
    ['stats', 'div', 'dd-stats'],
    ['attention', 'span', 'dd-att'],
    ['passive', 'span', 'dd-passive'],
    ['active', 'span', 'dd-active'],
    ['physicalDamage', 'span', 'dd-phys'],
    ['magicDamage', 'span', 'dd-mag'],
    ['trueDamage', 'span', 'dd-true'],
    ['healing', 'span', 'dd-heal'],
    ['shield', 'span', 'dd-heal'],
    ['speed', 'span', 'dd-speed'],
    ['status', 'span', 'dd-status'],
    ['rules', 'div', 'dd-rules'],
    ['keywordMajor', 'span', 'dd-att'],
    ['keywordStealth', 'span', 'dd-status'],
    ['scaleAD', 'span', 'dd-phys'],
    ['scaleAP', 'span', 'dd-mag'],
    ['scaleHealth', 'span', 'dd-heal'],
    ['scaleArmor', 'span', 'dd-att'],
    ['scaleMR', 'span', 'dd-speed'],
    ['rarityMythic', 'span', 'dd-att'],
    ['rarityLegendary', 'span', 'dd-passive']
  ];
  for (const [ddTag, htmlTag, cls] of tagMap) {
    const openRe = new RegExp(`&lt;${ddTag}&gt;`, 'gi');
    const closeRe = new RegExp(`&lt;\\/${ddTag}&gt;`, 'gi');
    safe = safe.replace(openRe, `<${htmlTag} class="${cls}">`).replace(closeRe, `</${htmlTag}>`);
  }
  safe = safe
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    .replace(/&lt;li&gt;/gi, '<br>• ')
    .replace(/&lt;\/li&gt;/gi, '')
    .replace(/&lt;\/?[^&;]+&gt;/gi, '')
    .replace(/&amp;nbsp;/gi, ' ');
  return safe;
}

function getEditorItemDisplayName(id) {
  const m = state.itemCatalog[String(id)];
  return m?.name || m?.nameDe || `Item #${id}`;
}

function itemMatchesCategory(meta, cat) {
  if (cat === 'all') return true;
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  if (cat === 'ad') return tags.includes('Damage') || tags.includes('ArmorPenetration') || tags.includes('LifeSteal');
  if (cat === 'ap') return tags.includes('SpellDamage') || tags.includes('MagicPenetration');
  if (cat === 'tank') return tags.includes('Health') || tags.includes('Armor') || tags.includes('SpellBlock') || tags.includes('HealthRegen');
  if (cat === 'crit') return tags.includes('AttackSpeed') || tags.includes('CriticalStrike') || tags.includes('OnHit');
  if (cat === 'boots') return tags.includes('Boots');
  if (cat === 'support') return tags.includes('GoldPer') || tags.includes('Aura') || (Number(meta.id) >= 3850 && Number(meta.id) <= 3877) || tags.includes('Vision');
  if (cat === 'start') return tags.includes('Lane') || tags.includes('Jungle') || tags.includes('Consumable') || (Number(meta.cost) > 0 && Number(meta.cost) <= 500);
  return true;
}

function getFilteredShopItems() {
  const q = editorState.search.trim().toLowerCase();
  const cat = editorState.cat;
  const wrMap = getItemWrMapForCurrentChamp();
  const list = [];

  for (const [idStr, meta] of Object.entries(state.itemCatalog || {})) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || id <= 0 || !meta) continue;
    if (meta.srMap === false || meta.purchasable === false || meta.inStore === false) continue;
    if (meta.requiredChampion || meta.requiredAlly) continue;
    if (id >= 7000 && id < 7100) continue; // Hide Ornn masterwork duplicates

    const entry = { ...meta, id, wrInfo: wrMap.get(id) || null };
    if (editorState.onlyWithWr && !entry.wrInfo) continue;
    if (!itemMatchesCategory(entry, cat)) continue;

    if (q) {
      const hay = `${entry.nameDe || ''} ${entry.name || ''} ${entry.plaintext || ''} ${(entry.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    list.push(entry);
  }

  const sortBy = editorState.sortBy;
  list.sort((a, b) => {
    if (sortBy === 'name') return getEditorItemDisplayName(a.id).localeCompare(getEditorItemDisplayName(b.id));
    if (sortBy === 'cost') return (b.cost || 0) - (a.cost || 0);
    if (sortBy === 'pr') {
      const diff = (b.wrInfo?.pr ?? -1) - (a.wrInfo?.pr ?? -1);
      if (diff !== 0) return diff;
      return (b.cost || 0) - (a.cost || 0);
    }
    // Default: Champ WR desc (items with WR first)
    const aHas = a.wrInfo && a.wrInfo.wr !== null ? 1 : 0;
    const bHas = b.wrInfo && b.wrInfo.wr !== null ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    if (aHas && bHas && a.wrInfo.wr !== b.wrInfo.wr) return b.wrInfo.wr - a.wrInfo.wr;
    return (b.cost || 0) - (a.cost || 0);
  });

  return list;
}

function renderEditorBrowser() {
  const listEl = document.getElementById('edItemList');
  const metaEl = document.getElementById('edBrowserMeta');
  if (!listEl) return;

  const items = getFilteredShopItems();
  const champTxt = state.currentChampMeta?.name
    ? `${state.currentChampMeta.name} (${getFilterLabel()})`
    : 'No champion selected';
  if (metaEl) metaEl.textContent = `${items.length} items • WR for ${champTxt}`;

  listEl.innerHTML = items
    .map((it) => {
      const nameDe = getEditorItemDisplayName(it.id);
      const sub = it.plaintext || '';
      const active = Number(editorState.selectedItemId) === Number(it.id);
      const wrTxt = it.wrInfo?.wr !== null && it.wrInfo?.wr !== undefined ? fmtPct(it.wrInfo.wr, 1) : '';
      return `
        <div class="ed-item-row${active ? ' active' : ''}" draggable="true" data-item-id="${it.id}" title="${escapeHtml(nameDe)} — Drag &amp; drop or double-click">
          <img src="${escapeHtml(getItemIconUrl(it.id))}" alt="${escapeHtml(nameDe)}" loading="lazy" />
          <div class="eir-mid">
            <span class="eir-name">${escapeHtml(nameDe)}</span>
            <span class="eir-sub">${escapeHtml(sub)}</span>
          </div>
          <div class="eir-right">
            ${wrTxt ? `<div class="eir-wr ${wrClass(it.wrInfo.wr)}">${escapeHtml(wrTxt)}</div>` : ''}
            <div class="eir-cost">${it.cost || 0}g</div>
          </div>
          <button type="button" class="eir-add-btn" data-add-id="${it.id}" title="Add to active block">+</button>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.ed-item-row').forEach((row) => {
    const id = Number(row.getAttribute('data-item-id'));
    row.addEventListener('click', (e) => {
      if (e.target.closest('.eir-add-btn')) return;
      selectInspectorItem(id);
    });
    row.addEventListener('dblclick', (e) => {
      if (e.target.closest('.eir-add-btn')) return;
      addItemToActiveBlock(id);
    });
    row.addEventListener('dragstart', (e) => {
      itemDragPayload = { source: 'shop', itemId: id };
      row.classList.add('dragging');
      try {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', JSON.stringify(itemDragPayload));
      } catch (_err) {}
    });
    row.addEventListener('dragend', () => {
      itemDragPayload = null;
      row.classList.remove('dragging');
      document.querySelectorAll('.drop-target, .drop-before').forEach((el) => el.classList.remove('drop-target', 'drop-before'));
    });
  });

  listEl.querySelectorAll('.eir-add-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = Number(btn.getAttribute('data-add-id'));
      addItemToActiveBlock(id);
      selectInspectorItem(id);
    });
  });
}

function selectInspectorItem(itemId) {
  editorState.selectedItemId = Number(itemId) || null;
  renderEditorInspector();
  renderEditorBrowser();
}

function renderEditorInspector() {
  const empty = document.getElementById('edInspEmpty');
  const body = document.getElementById('edInspBody');
  const id = editorState.selectedItemId;
  const meta = id ? state.itemCatalog[String(id)] : null;
  if (!id || !meta) {
    empty?.classList.remove('hidden');
    body?.classList.add('hidden');
    return;
  }

  empty?.classList.add('hidden');
  body?.classList.remove('hidden');

  const nameDe = getEditorItemDisplayName(id);
  document.getElementById('edInspIcon').src = getItemIconUrl(id);
  document.getElementById('edInspNameDe').textContent = nameDe;
  document.getElementById('edInspNameEn').textContent = `ID #${id}`;
  const combineTxt = meta.baseCost > 0 && meta.baseCost !== meta.cost ? ` (Combine: ${meta.baseCost}g)` : '';
  document.getElementById('edInspGold').textContent = `${meta.cost || 0} Gold${combineTxt}`;

  const plainEl = document.getElementById('edInspPlaintext');
  if (meta.plaintext) {
    plainEl.textContent = meta.plaintext;
    plainEl.classList.remove('hidden');
  } else {
    plainEl.classList.add('hidden');
  }

  // Live Champion Item WR
  const wrMap = getItemWrMapForCurrentChamp();
  const wrInfo = wrMap.get(Number(id));
  const wrTitle = document.getElementById('edInspWrTitle');
  const wrBody = document.getElementById('edInspWrBody');
  const champName = state.currentChampMeta?.name || 'Champion';
  wrTitle.textContent = `📊 ${champName} WR (${getFilterLabel()})`;

  if (wrInfo) {
    const slotBadges = wrInfo.slots
      .filter((s) => s && s.wr !== null)
      .map((s) => `<span class="ed-slot-badge">${escapeHtml(s.label)}: <strong class="${wrClass(s.wr)}">${fmtPct(s.wr, 1)}</strong></span>`)
      .join('');
    wrBody.innerHTML = `
      <div class="ed-wr-kpis">
        <div class="ed-wr-box"><span>WINRATE</span><strong class="${wrClass(wrInfo.wr)}">${fmtPct(wrInfo.wr, 2)}</strong></div>
        <div class="ed-wr-box"><span>PICKRATE</span><strong>${fmtPct(wrInfo.pr, 1)}</strong></div>
        <div class="ed-wr-box"><span>GAMES</span><strong>${fmtNum(wrInfo.n)}</strong></div>
      </div>
      ${wrInfo.time ? `<div class="meta-hint">Avg completion: ${wrInfo.time}m</div>` : ''}
      ${slotBadges ? `<div class="ed-slot-badges">${slotBadges}</div>` : ''}
    `;
  } else {
    wrBody.innerHTML = `<span class="meta-hint">No current WR data for this item on ${escapeHtml(champName)} (${escapeHtml(getFilterLabel())}).</span>`;
  }

  // Formatted description
  document.getElementById('edInspDesc').innerHTML = formatItemDescription(meta.description);

  // Recipe (from) & Upgrades (into)
  const renderTreeSection = (secId, listId, ids) => {
    const sec = document.getElementById(secId);
    const listEl = document.getElementById(listId);
    const valid = (Array.isArray(ids) ? ids : []).filter((cid) => state.itemCatalog[String(cid)]);
    if (!valid.length) {
      sec?.classList.add('hidden');
      return;
    }
    sec?.classList.remove('hidden');
    listEl.innerHTML = valid
      .slice(0, 12)
      .map((cid) => `
        <button type="button" class="ed-tree-chip" data-tree-id="${cid}">
          <img src="${escapeHtml(getItemIconUrl(cid))}" alt="${escapeHtml(getEditorItemDisplayName(cid))}" />
          <span>${escapeHtml(getEditorItemDisplayName(cid))}</span>
        </button>
      `)
      .join('');
    listEl.querySelectorAll('.ed-tree-chip').forEach((btn) => {
      btn.addEventListener('click', () => selectInspectorItem(Number(btn.getAttribute('data-tree-id'))));
    });
  };

  renderTreeSection('edInspFromSec', 'edInspFromList', meta.components);
  renderTreeSection('edInspIntoSec', 'edInspIntoList', meta.into);
}

function addItemToActiveBlock(itemId) {
  const id = Number(itemId);
  if (!id) return;
  if (!editorState.currentSet.blocks.length) {
    editorState.currentSet.blocks.push({ title: 'Core Build', items: [] });
  }
  const idx = Math.min(Math.max(0, editorState.activeBlockIdx), editorState.currentSet.blocks.length - 1);
  editorState.currentSet.blocks[idx].items.push(id);
  renderEditorBlocks();
}

function showEdFeedback(msg, type = 'ok') {
  const el = document.getElementById('edFeedback');
  if (!el) return;
  el.textContent = msg;
  el.className = `ed-feedback ${type}`;
}

function syncEditorChampDropdown() {
  const sel = document.getElementById('edSetChampSelect');
  if (!sel) return;
  const sorted = [...state.champions].sort((a, b) => a.name.localeCompare(b.name));
  sel.innerHTML = `<option value="">All Champions</option>` +
    sorted.map((c) => `<option value="${escapeHtml(c.name)}" data-cid="${c.cid || ''}">${escapeHtml(c.name)}</option>`).join('');
  sel.value = editorState.currentSet.championName || '';
}

function syncSavedSetsDropdown() {
  const sel = document.getElementById('edSavedSetsSelect');
  if (!sel) return;
  sel.innerHTML = `<option value="">— New unsaved set —</option>` +
    editorState.savedSets
      .map((s) => `<option value="${escapeHtml(s.id)}">${s.useInBuildAdvisor ? '🛡️ ' : ''}${escapeHtml(s.title)}${s.championName ? ` (${escapeHtml(s.championName)})` : ''}</option>`)
      .join('');
  sel.value = editorState.currentSet.id || '';
}

function renderEditorBlocks() {
  const listEl = document.getElementById('edBlocksList');
  const sumEl = document.getElementById('edSummaryBar');
  const titleEl = document.getElementById('edSetTitle');
  const advEl = document.getElementById('edUseInAdvisor');
  const champEl = document.getElementById('edSetChampSelect');
  const delBtn = document.getElementById('btnEdDeleteSet');
  if (!listEl) return;

  if (titleEl && document.activeElement !== titleEl) titleEl.value = editorState.currentSet.title || '';
  if (advEl) advEl.checked = Boolean(editorState.currentSet.useInBuildAdvisor);
  if (champEl && champEl.value !== (editorState.currentSet.championName || '')) champEl.value = editorState.currentSet.championName || '';
  if (delBtn) delBtn.disabled = !editorState.currentSet.id;

  const wrMap = getItemWrMapForCurrentChamp();
  let totalItems = 0;
  let coreGold = 0;
  const coreWrs = [];

  listEl.innerHTML = editorState.currentSet.blocks
    .map((blk, bIdx) => {
      const isAct = bIdx === editorState.activeBlockIdx;
      const items = Array.isArray(blk.items) ? blk.items : [];
      totalItems += items.length;
      if (/core|kern/i.test(blk.title || '') || (editorState.currentSet.blocks.length === 1)) {
        for (const id of items) {
          coreGold += Number(state.itemCatalog[String(id)]?.cost) || 0;
          const wi = wrMap.get(Number(id));
          if (wi && wi.wr !== null) coreWrs.push(Number(wi.wr));
        }
      }

      const itemsHtml = items.length
        ? items
            .map((id, iIdx) => {
              const name = getEditorItemDisplayName(id);
              const cost = Number(state.itemCatalog[String(id)]?.cost) || 0;
              const wi = wrMap.get(Number(id));
              const wrTxt = wi && wi.wr !== null ? fmtPct(wi.wr, 1) : '';
              return `
                <div class="ed-pill-item" draggable="true" data-inspect-id="${id}" data-drag-block="${bIdx}" data-drag-idx="${iIdx}" title="${escapeHtml(name)} — Drag to reorder">
                  <img src="${escapeHtml(getItemIconUrl(id))}" alt="${escapeHtml(name)}" />
                  <div class="epi-meta">
                    <span class="epi-name">${escapeHtml(name)}</span>
                    <span class="epi-sub">${cost}g${wrTxt ? ` • <strong class="${wrClass(wi.wr)}">${wrTxt}</strong>` : ''}</span>
                  </div>
                  <div class="epi-controls">
                    ${iIdx > 0 ? `<button type="button" class="epi-btn" data-move-item="${bIdx}:${iIdx}:-1" title="Move left">◀</button>` : ''}
                    ${iIdx < items.length - 1 ? `<button type="button" class="epi-btn" data-move-item="${bIdx}:${iIdx}:1" title="Move right">▶</button>` : ''}
                    <button type="button" class="epi-btn del" data-del-item="${bIdx}:${iIdx}" title="Remove">×</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : '<span class="ed-block-empty">Empty — click “+” or double-click an item on the left to add</span>';

      return `
        <div class="ed-block-card${isAct ? ' active' : ''}" data-block-idx="${bIdx}">
          <div class="ed-block-head">
            <input type="text" class="ed-block-title-input" data-block-title="${bIdx}" value="${escapeHtml(blk.title)}" maxlength="50" />
            <div class="ed-block-btns">
              ${bIdx > 0 ? `<button type="button" class="ed-mini-btn" data-move-block="${bIdx}:-1" title="Move block up">↑</button>` : ''}
              ${bIdx < editorState.currentSet.blocks.length - 1 ? `<button type="button" class="ed-mini-btn" data-move-block="${bIdx}:1" title="Move block down">↓</button>` : ''}
              ${editorState.currentSet.blocks.length > 1 ? `<button type="button" class="ed-mini-btn" data-del-block="${bIdx}" title="Delete block">✕</button>` : ''}
            </div>
          </div>
          <div class="ed-block-items">${itemsHtml}</div>
        </div>
      `;
    })
    .join('');

  if (sumEl) {
    const avgWr = coreWrs.length ? (coreWrs.reduce((a, b) => a + b, 0) / coreWrs.length).toFixed(1) : null;
    sumEl.innerHTML = `
      <span>🧩 <strong>${totalItems}</strong> items</span>
      <span>💰 Core Gold: <strong>${coreGold}g</strong></span>
      <span>📊 Avg Core WR: <strong class="${avgWr ? wrClass(avgWr) : ''}">${avgWr ? `${avgWr}%` : '—'}</strong></span>
      <span>🎯 Active Block: <strong>${escapeHtml(editorState.currentSet.blocks[editorState.activeBlockIdx]?.title || '—')}</strong></span>
    `;
  }

  listEl.querySelectorAll('.ed-block-card').forEach((card) => {
    const targetBlockIdx = Number(card.getAttribute('data-block-idx')) || 0;
    card.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('.ed-pill-item')) return;
      editorState.activeBlockIdx = targetBlockIdx;
      renderEditorBlocks();
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      try {
        e.dataTransfer.dropEffect = itemDragPayload?.source === 'block' ? 'move' : 'copy';
      } catch (_err) {}
      card.classList.add('drop-target');
    });
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget)) {
        card.classList.remove('drop-target');
      }
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drop-target');
      let payload = itemDragPayload;
      if (!payload) {
        try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (_err) { payload = null; }
      }
      if (!payload || !payload.itemId) return;
      const targetItems = editorState.currentSet.blocks[targetBlockIdx]?.items;
      if (!Array.isArray(targetItems)) return;
      if (payload.source === 'block') {
        const srcArr = editorState.currentSet.blocks[payload.blockIdx]?.items;
        if (!Array.isArray(srcArr)) return;
        const [moved] = srcArr.splice(payload.itemIdx, 1);
        if (moved) targetItems.push(moved);
      } else {
        targetItems.push(Number(payload.itemId));
      }
      editorState.activeBlockIdx = targetBlockIdx;
      itemDragPayload = null;
      renderEditorBlocks();
    });
  });

  listEl.querySelectorAll('.ed-block-title-input').forEach((inp) => {
    const bIdx = Number(inp.getAttribute('data-block-title'));
    inp.addEventListener('focus', () => {
      editorState.activeBlockIdx = bIdx;
    });
    inp.addEventListener('input', () => {
      if (editorState.currentSet.blocks[bIdx]) {
        editorState.currentSet.blocks[bIdx].title = inp.value;
      }
    });
  });

  listEl.querySelectorAll('[data-move-block]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const [idxStr, dirStr] = btn.getAttribute('data-move-block').split(':');
      const i = Number(idxStr);
      const j = i + Number(dirStr);
      const arr = editorState.currentSet.blocks;
      if (j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      editorState.activeBlockIdx = j;
      renderEditorBlocks();
    });
  });

  listEl.querySelectorAll('[data-del-block]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.getAttribute('data-del-block'));
      editorState.currentSet.blocks.splice(idx, 1);
      editorState.activeBlockIdx = Math.max(0, Math.min(editorState.activeBlockIdx, editorState.currentSet.blocks.length - 1));
      renderEditorBlocks();
    });
  });

  listEl.querySelectorAll('[data-inspect-id]').forEach((pill) => {
    const pBlockIdx = Number(pill.getAttribute('data-drag-block'));
    const pItemIdx = Number(pill.getAttribute('data-drag-idx'));
    const pItemId = Number(pill.getAttribute('data-inspect-id'));
    pill.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      selectInspectorItem(pItemId);
    });
    pill.addEventListener('dragstart', (e) => {
      itemDragPayload = { source: 'block', blockIdx: pBlockIdx, itemIdx: pItemIdx, itemId: pItemId };
      pill.classList.add('dragging');
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', JSON.stringify(itemDragPayload));
      } catch (_err) {}
    });
    pill.addEventListener('dragend', () => {
      itemDragPayload = null;
      pill.classList.remove('dragging');
      document.querySelectorAll('.drop-target, .drop-before').forEach((el) => el.classList.remove('drop-target', 'drop-before'));
    });
    pill.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pill.classList.add('drop-before');
    });
    pill.addEventListener('dragleave', () => {
      pill.classList.remove('drop-before');
    });
    pill.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pill.classList.remove('drop-before');
      let payload = itemDragPayload;
      if (!payload) {
        try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (_err) { payload = null; }
      }
      if (!payload || !payload.itemId) return;
      const targetArr = editorState.currentSet.blocks[pBlockIdx]?.items;
      if (!Array.isArray(targetArr)) return;
      if (payload.source === 'block') {
        const srcArr = editorState.currentSet.blocks[payload.blockIdx]?.items;
        if (!Array.isArray(srcArr)) return;
        const [moved] = srcArr.splice(payload.itemIdx, 1);
        if (!moved) return;
        let insertAt = pItemIdx;
        if (payload.blockIdx === pBlockIdx && payload.itemIdx < pItemIdx) {
          insertAt = Math.max(0, pItemIdx - 1);
        }
        targetArr.splice(insertAt, 0, moved);
      } else {
        targetArr.splice(pItemIdx, 0, Number(payload.itemId));
      }
      editorState.activeBlockIdx = pBlockIdx;
      itemDragPayload = null;
      renderEditorBlocks();
    });
  });

  listEl.querySelectorAll('[data-move-item]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const [bStr, iStr, dStr] = btn.getAttribute('data-move-item').split(':');
      const b = Number(bStr);
      const i = Number(iStr);
      const j = i + Number(dStr);
      const items = editorState.currentSet.blocks[b]?.items;
      if (!items || j < 0 || j >= items.length) return;
      [items[i], items[j]] = [items[j], items[i]];
      renderEditorBlocks();
    });
  });

  listEl.querySelectorAll('[data-del-item]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const [bStr, iStr] = btn.getAttribute('data-del-item').split(':');
      editorState.currentSet.blocks[Number(bStr)]?.items.splice(Number(iStr), 1);
      renderEditorBlocks();
    });
  });
}

function renderEditorAll() {
  syncSavedSetsDropdown();
  renderEditorBrowser();
  renderEditorBlocks();
  renderEditorInspector();
}

async function loadCustomItemSets() {
  try {
    const res = await window.poromac.getCustomItemSets?.();
    if (res?.ok && Array.isArray(res.sets)) {
      editorState.savedSets = res.sets;
    }
  } catch (_e) {}
}

function fillEditorFromLolalytics() {
  const b = state.currentBuild;
  const c = state.currentChampMeta;
  if (!b || !c) {
    showEdFeedback('Please load a champion in “Meta & WR” first.', 'err');
    return;
  }
  const boots = (b.itemStats?.boots || []).map((x) => x.id).slice(0, 3);
  if (!boots.length && b.bootsId) boots.push(b.bootsId);
  const start = Array.isArray(b.startIds) && b.startIds.length ? [...b.startIds] : (b.itemStats?.start || []).map((x) => x.id).slice(0, 3);
  const core = Array.isArray(b.coreIds) ? b.coreIds.slice(0, 4) : [];
  const sit = [
    ...(Array.isArray(b.situationalIds) ? b.situationalIds : []),
    ...((b.itemStats?.item4 || []).map((x) => x.id)),
    ...((b.itemStats?.item5 || []).map((x) => x.id))
  ].filter((id, idx, arr) => id && !core.includes(id) && !boots.includes(id) && arr.indexOf(id) === idx).slice(0, 5);

  editorState.currentSet = {
    id: editorState.currentSet.id || null,
    title: `${c.name} ${LANE_LABELS[String(b.lane || '').toLowerCase()] || ''} (${getFilterLabel()})`.trim(),
    championName: c.name,
    championId: c.cid || null,
    lane: b.lane || '',
    useInBuildAdvisor: editorState.currentSet.useInBuildAdvisor,
    blocks: [
      { title: 'Starter Items', items: start },
      { title: 'Boots', items: boots },
      { title: 'Core Build', items: core },
      { title: 'Situational', items: sit }
    ].filter((blk) => blk.items.length > 0)
  };
  editorState.activeBlockIdx = Math.min(2, editorState.currentSet.blocks.length - 1);
  renderEditorAll();
  showEdFeedback(`⚡ Loaded build for ${c.name} (${getFilterLabel()})!`, 'ok');
}

function wireEditorEvents() {
  document.querySelectorAll('#metaViewTabs .meta-vtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchMetaView(btn.getAttribute('data-view') || 'meta');
    });
  });

  document.getElementById('btnHeroOpenEditor')?.addEventListener('click', () => {
    if (state.currentChampMeta?.name) {
      editorState.currentSet.championName = state.currentChampMeta.name;
      editorState.currentSet.championId = state.currentChampMeta.cid || null;
    }
    switchMetaView('editor');
  });

  document.getElementById('edItemSearch')?.addEventListener('input', (e) => {
    editorState.search = e.target.value || '';
    renderEditorBrowser();
  });

  document.querySelectorAll('#edCatChips .meta-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#edCatChips .meta-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      editorState.cat = btn.getAttribute('data-cat') || 'all';
      renderEditorBrowser();
    });
  });

  document.getElementById('edOnlyWithWr')?.addEventListener('change', (e) => {
    editorState.onlyWithWr = Boolean(e.target.checked);
    renderEditorBrowser();
  });

  document.getElementById('edItemSort')?.addEventListener('change', (e) => {
    editorState.sortBy = e.target.value || 'wr';
    renderEditorBrowser();
  });

  document.getElementById('btnEdInspAdd')?.addEventListener('click', () => {
    if (editorState.selectedItemId) addItemToActiveBlock(editorState.selectedItemId);
  });

  document.getElementById('btnEdAddBlock')?.addEventListener('click', () => {
    editorState.currentSet.blocks.push({ title: `Block ${editorState.currentSet.blocks.length + 1}`, items: [] });
    editorState.activeBlockIdx = editorState.currentSet.blocks.length - 1;
    renderEditorBlocks();
  });

  document.getElementById('edSetTitle')?.addEventListener('input', (e) => {
    editorState.currentSet.title = e.target.value || '';
  });

  document.getElementById('edUseInAdvisor')?.addEventListener('change', (e) => {
    editorState.currentSet.useInBuildAdvisor = Boolean(e.target.checked);
  });

  document.getElementById('edSetChampSelect')?.addEventListener('change', async (e) => {
    const name = e.target.value || '';
    const found = state.champions.find((c) => c.name === name);
    editorState.currentSet.championName = name;
    editorState.currentSet.championId = found?.cid || null;
    if (name && (!state.currentChampMeta || state.currentChampMeta.name !== name)) {
      await selectChampion(name, '');
    }
    renderEditorAll();
  });

  document.getElementById('edSavedSetsSelect')?.addEventListener('change', async (e) => {
    const id = e.target.value;
    if (!id) return;
    const found = editorState.savedSets.find((s) => s.id === id);
    if (!found) return;
    editorState.currentSet = JSON.parse(JSON.stringify(found));
    editorState.activeBlockIdx = 0;
    if (found.championName && state.currentChampMeta?.name !== found.championName) {
      await selectChampion(found.championName, '');
    }
    renderEditorAll();
    showEdFeedback(`Loaded: “${found.title}”`, 'ok');
  });

  document.getElementById('btnEdNewSet')?.addEventListener('click', () => {
    editorState.currentSet = {
      id: null,
      title: state.currentChampMeta?.name ? `${state.currentChampMeta.name} Custom Build` : 'New Item Set',
      championName: state.currentChampMeta?.name || '',
      championId: state.currentChampMeta?.cid || null,
      lane: state.currentBuild?.lane || '',
      useInBuildAdvisor: false,
      blocks: [
        { title: 'Starter Items', items: [] },
        { title: 'Core Build', items: [] },
        { title: 'Situational', items: [] }
      ]
    };
    editorState.activeBlockIdx = 1;
    renderEditorAll();
    document.getElementById('edFeedback')?.classList.add('hidden');
  });

  document.getElementById('btnEdFillLolalytics')?.addEventListener('click', fillEditorFromLolalytics);

  document.getElementById('btnEdSaveSet')?.addEventListener('click', async () => {
    try {
      const res = await window.poromac.saveCustomItemSet(editorState.currentSet);
      if (res?.ok && res.set) {
        editorState.currentSet = res.set;
        editorState.savedSets = Array.isArray(res.sets) ? res.sets : editorState.savedSets;
        syncSavedSetsDropdown();
        renderEditorBlocks();
        showEdFeedback(`💾 Saved: “${res.set.title}”${res.set.useInBuildAdvisor ? ' (active in Build Advisor!)' : ''}`, 'ok');
      } else {
        showEdFeedback(`⚠️ Error: ${res?.error || 'Could not save'}`, 'err');
      }
    } catch (err) {
      showEdFeedback(`⚠️ Error: ${err.message}`, 'err');
    }
  });

  document.getElementById('btnEdDeleteSet')?.addEventListener('click', async () => {
    if (!editorState.currentSet.id) return;
    try {
      const res = await window.poromac.deleteCustomItemSet(editorState.currentSet.id);
      if (res?.ok) {
        editorState.savedSets = Array.isArray(res.sets) ? res.sets : [];
        editorState.currentSet.id = null;
        syncSavedSetsDropdown();
        renderEditorBlocks();
        showEdFeedback('🗑️ Item set deleted.', 'ok');
      }
    } catch (err) {
      showEdFeedback(`⚠️ Error: ${err.message}`, 'err');
    }
  });

  document.getElementById('btnEdExportLcu')?.addEventListener('click', async () => {
    try {
      const res = await window.poromac.exportItemSetToLcu(editorState.currentSet);
      if (res?.ok) {
        showEdFeedback(`📤 Exported to your League Client: “${res.title}”`, 'ok');
      } else {
        showEdFeedback(`⚠️ Export failed: ${res?.error || 'League Client not connected'}`, 'err');
      }
    } catch (err) {
      showEdFeedback(`⚠️ Export failed: ${err.message}`, 'err');
    }
  });
}

// --- Rune Editor (Data Dragon descriptions, live Lolalytics per-rune WR/PR, Saved Pages & LCU Import) ---
const SHARD_ROWS = [
  [
    { id: 5008, name: 'Adaptive Force', desc: '+5.4 Attack Damage or +9 Ability Power (adaptive).', icon: 'perk-images/StatMods/StatModsAdaptiveForceIcon.png' },
    { id: 5005, name: 'Attack Speed', desc: '+10% bonus Attack Speed.', icon: 'perk-images/StatMods/StatModsAttackSpeedIcon.png' },
    { id: 5007, name: 'Ability Haste', desc: '+8 Ability Haste.', icon: 'perk-images/StatMods/StatModsCDRScalingIcon.png' }
  ],
  [
    { id: 5008, name: 'Adaptive Force', desc: '+5.4 Attack Damage or +9 Ability Power (adaptive).', icon: 'perk-images/StatMods/StatModsAdaptiveForceIcon.png' },
    { id: 5010, name: 'Move Speed', desc: '+2% bonus Move Speed.', icon: 'perk-images/StatMods/StatModsMovementSpeedIcon.png' },
    { id: 5001, name: 'Health Scaling', desc: '+10–180 Health (based on level).', icon: 'perk-images/StatMods/StatModsHealthScalingIcon.png' }
  ],
  [
    { id: 5011, name: 'Health Flat', desc: '+65 Health.', icon: 'perk-images/StatMods/StatModsHealthPlusIcon.png' },
    { id: 5013, name: 'Tenacity & Slow Resist', desc: '+10% Tenacity and Slow Resist.', icon: 'perk-images/StatMods/StatModsTenacityIcon.png' },
    { id: 5001, name: 'Health Scaling', desc: '+10–180 Health (based on level).', icon: 'perk-images/StatMods/StatModsHealthScalingIcon.png' }
  ]
];

const runeEditorState = {
  runeById: {},
  treeById: {},
  savedPages: [],
  selectedRuneId: 8010,
  currentPage: {
    id: null,
    title: 'New Rune Page',
    championName: '',
    championId: null,
    primaryStyleId: 8000,
    subStyleId: 8300,
    pri: [8010, 9111, 9104, 8299],
    sec: [
      { row: 1, id: 8304 },
      { row: 3, id: 8347 }
    ],
    shards: [5005, 5008, 5011]
  }
};

function getRuneIconUrl(relPath) {
  return relPath ? `https://ddragon.leagueoflegends.com/cdn/img/${relPath}` : '';
}

function indexRuneTreesForEditor(trees) {
  const rMap = {};
  const tMap = {};
  for (const row of SHARD_ROWS) {
    for (const s of row) {
      rMap[String(s.id)] = { id: s.id, name: s.name, icon: s.icon, longDesc: s.desc, shortDesc: s.desc, treeName: 'Stat Shard', isShard: true };
    }
  }
  for (const tree of Array.isArray(trees) ? trees : []) {
    tMap[String(tree.id)] = tree;
    (tree.slots || []).forEach((slot, sIdx) => {
      for (const r of slot.runes || []) {
        rMap[String(r.id)] = { ...r, treeId: tree.id, treeName: tree.name, slotIdx: sIdx, isShard: false };
      }
    });
  }
  runeEditorState.runeById = rMap;
  runeEditorState.treeById = tMap;
}

function formatRuneDescription(rawHtml) {
  if (!rawHtml) return '<span class="meta-hint">No description available.</span>';
  let safe = escapeHtml(String(rawHtml));
  safe = safe
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    .replace(/&lt;b&gt;/gi, '<strong class="dd-att">').replace(/&lt;\/b&gt;/gi, '</strong>')
    .replace(/&lt;attention&gt;/gi, '<strong class="dd-att">').replace(/&lt;\/attention&gt;/gi, '</strong>')
    .replace(/&lt;rules&gt;/gi, '<div class="dd-rules">').replace(/&lt;\/rules&gt;/gi, '</div>')
    .replace(/&lt;\/?lol-uikit-tooltipped-keyword[^&]*&gt;/gi, '')
    .replace(/&lt;\/?[a-zA-Z0-9_-]+(?:\s[^&]*)?&gt;/gi, '')
    .replace(/&amp;nbsp;/gi, ' ');
  return safe;
}

function getSelectedRunePerkIds() {
  const cp = runeEditorState.currentPage;
  return [
    ...cp.pri.slice(0, 4),
    ...cp.sec.slice(0, 2).map((s) => s.id),
    ...cp.shards.slice(0, 3)
  ].map(Number);
}

function showReFeedback(msg, type = 'ok') {
  const el = document.getElementById('reFeedback');
  if (!el) return;
  el.textContent = msg;
  el.className = `ed-feedback ${type}`;
}

function syncRuneChampDropdown() {
  const sel = document.getElementById('reChampSelect');
  if (!sel) return;
  const sorted = [...state.champions].sort((a, b) => a.name.localeCompare(b.name));
  sel.innerHTML = `<option value="">All Champions</option>` +
    sorted.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
  sel.value = runeEditorState.currentPage.championName || '';
}

function syncSavedRunePagesDropdown() {
  const sel = document.getElementById('reSavedPagesSelect');
  if (!sel) return;
  sel.innerHTML = `<option value="">— New unsaved rune page —</option>` +
    runeEditorState.savedPages
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)}${p.championName ? ` (${escapeHtml(p.championName)})` : ''}</option>`)
      .join('');
  sel.value = runeEditorState.currentPage.id || '';
}

function renderRuneInspector() {
  const empty = document.getElementById('reInspEmpty');
  const body = document.getElementById('reInspBody');
  const r = runeEditorState.runeById[String(runeEditorState.selectedRuneId)];
  if (!r) {
    empty?.classList.remove('hidden');
    body?.classList.add('hidden');
    return;
  }
  empty?.classList.add('hidden');
  body?.classList.remove('hidden');

  document.getElementById('reInspIcon').src = getRuneIconUrl(r.icon);
  document.getElementById('reInspName').textContent = r.name;
  document.getElementById('reInspTree').textContent = r.treeName || '';

  const champName = state.currentChampMeta?.name || 'Champion';
  document.getElementById('reInspWrTitle').textContent = `📊 ${champName} WR (${getFilterLabel()})`;
  const st = state.currentBuild?.runeStats?.[String(r.id)];
  const wrBody = document.getElementById('reInspWrBody');
  if (st) {
    const secHtml = st.secN > 0
      ? `<div class="meta-hint">As secondary rune: <strong class="${wrClass(st.secWr)}">${st.secWr}% WR</strong> • PR ${st.secPr}% (${fmtNum(st.secN)})</div>`
      : '';
    wrBody.innerHTML = `
      <div class="ed-wr-kpis">
        <div class="ed-wr-box"><span>WINRATE</span><strong class="${wrClass(st.wr)}">${st.wr !== null ? `${st.wr}%` : '—'}</strong></div>
        <div class="ed-wr-box"><span>PICKRATE</span><strong>${st.pr !== null ? `${st.pr}%` : '—'}</strong></div>
        <div class="ed-wr-box"><span>GAMES</span><strong>${fmtNum(st.n)}</strong></div>
      </div>
      ${secHtml}
    `;
  } else {
    wrBody.innerHTML = `<span class="meta-hint">No WR data for this rune on ${escapeHtml(champName)}.</span>`;
  }
  document.getElementById('reInspDesc').innerHTML = formatRuneDescription(r.longDesc || r.shortDesc);
}

function renderRuneEditorAll() {
  syncSavedRunePagesDropdown();
  const cp = runeEditorState.currentPage;
  const titleEl = document.getElementById('rePageTitle');
  const champEl = document.getElementById('reChampSelect');
  const delBtn = document.getElementById('btnReDeletePage');
  if (titleEl && document.activeElement !== titleEl) titleEl.value = cp.title || '';
  if (champEl && champEl.value !== (cp.championName || '')) champEl.value = cp.championName || '';
  if (delBtn) delBtn.disabled = !cp.id;

  const trees = Array.isArray(state.runeTrees) ? state.runeTrees : [];
  if (!trees.length) {
    document.getElementById('rePrimarySlots').innerHTML = '<div class="meta-hint">Loading rune data from Data Dragon...</div>';
    document.getElementById('reSecondarySlots').innerHTML = '';
    return;
  }

  const rs = state.currentBuild?.runeStats || {};
  const styleOrder = [8000, 8100, 8200, 8400, 8300];
  const orderedTrees = styleOrder.map((id) => runeEditorState.treeById[String(id)]).filter(Boolean);

  if (!runeEditorState.treeById[String(cp.primaryStyleId)]) {
    cp.primaryStyleId = orderedTrees[0].id;
  }
  if (!runeEditorState.treeById[String(cp.subStyleId)] || cp.subStyleId === cp.primaryStyleId) {
    cp.subStyleId = orderedTrees.find((t) => t.id !== cp.primaryStyleId)?.id || 8300;
  }

  const priTree = runeEditorState.treeById[String(cp.primaryStyleId)];
  const secTree = runeEditorState.treeById[String(cp.subStyleId)];
  document.getElementById('rePrimaryLabel').textContent = priTree?.name || '';
  document.getElementById('reSecondaryLabel').textContent = secTree?.name || '';

  // Primary Style Buttons
  const priStylesEl = document.getElementById('rePrimaryStyles');
  priStylesEl.innerHTML = orderedTrees
    .map((t) => `
      <button type="button" class="re-style-btn${t.id === cp.primaryStyleId ? ' active' : ''}" data-pri-style="${t.id}">
        <img src="${escapeHtml(getRuneIconUrl(t.icon))}" alt="${escapeHtml(t.name)}" />
        <span>${escapeHtml(t.name)}</span>
      </button>
    `)
    .join('');
  priStylesEl.querySelectorAll('[data-pri-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextId = Number(btn.getAttribute('data-pri-style'));
      if (nextId === cp.primaryStyleId) return;
      cp.primaryStyleId = nextId;
      const t = runeEditorState.treeById[String(nextId)];
      cp.pri = (t?.slots || []).map((s) => s.runes?.[0]?.id || 0);
      if (cp.subStyleId === nextId) {
        const alt = orderedTrees.find((x) => x.id !== nextId);
        cp.subStyleId = alt?.id || 8300;
        cp.sec = [
          { row: 1, id: alt?.slots?.[1]?.runes?.[0]?.id || 0 },
          { row: 2, id: alt?.slots?.[2]?.runes?.[0]?.id || 0 }
        ];
      }
      renderRuneEditorAll();
    });
  });

  // Secondary Style Buttons
  const secStylesEl = document.getElementById('reSecondaryStyles');
  secStylesEl.innerHTML = orderedTrees
    .filter((t) => t.id !== cp.primaryStyleId)
    .map((t) => `
      <button type="button" class="re-style-btn${t.id === cp.subStyleId ? ' active' : ''}" data-sec-style="${t.id}">
        <img src="${escapeHtml(getRuneIconUrl(t.icon))}" alt="${escapeHtml(t.name)}" />
        <span>${escapeHtml(t.name)}</span>
      </button>
    `)
    .join('');
  secStylesEl.querySelectorAll('[data-sec-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextId = Number(btn.getAttribute('data-sec-style'));
      if (nextId === cp.subStyleId) return;
      cp.subStyleId = nextId;
      const t = runeEditorState.treeById[String(nextId)];
      cp.sec = [
        { row: 1, id: t?.slots?.[1]?.runes?.[0]?.id || 0 },
        { row: 2, id: t?.slots?.[2]?.runes?.[0]?.id || 0 }
      ];
      renderRuneEditorAll();
    });
  });

  // Primary Slots (Keystone + 3 minor rows)
  const priSlotsEl = document.getElementById('rePrimarySlots');
  priSlotsEl.innerHTML = (priTree?.slots || [])
    .map((slot, sIdx) => `
      <div class="re-slot-row">
        ${(slot.runes || []).map((r) => {
          const sel = Number(cp.pri[sIdx]) === Number(r.id);
          const st = rs[String(r.id)];
          return `
            <button type="button" class="re-rune-btn${sIdx === 0 ? ' keystone' : ''}${sel ? ' selected' : ''}" data-pri-slot="${sIdx}" data-rune-id="${r.id}" title="${escapeHtml(r.name)}">
              <img src="${escapeHtml(getRuneIconUrl(r.icon))}" alt="${escapeHtml(r.name)}" />
              <span class="re-rname">${escapeHtml(r.name)}</span>
              ${st?.wr !== null && st?.wr !== undefined ? `<span class="re-rwr ${wrClass(st.wr)}">${st.wr}%</span>` : ''}
              ${st?.pr !== null && st?.pr !== undefined ? `<span class="re-rpr">PR ${st.pr}%</span>` : ''}
            </button>
          `;
        }).join('')}
      </div>
    `)
    .join('');
  priSlotsEl.querySelectorAll('[data-pri-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sIdx = Number(btn.getAttribute('data-pri-slot'));
      const rId = Number(btn.getAttribute('data-rune-id'));
      cp.pri[sIdx] = rId;
      runeEditorState.selectedRuneId = rId;
      renderRuneEditorAll();
    });
  });

  // Secondary Slots (rows 1..3, max 2 from 2 different rows)
  const secSlotsEl = document.getElementById('reSecondarySlots');
  const secSelectedIds = new Set(cp.sec.map((s) => Number(s.id)));
  secSlotsEl.innerHTML = (secTree?.slots || []).slice(1, 4)
    .map((slot, idx) => {
      const rowNum = idx + 1;
      return `
        <div class="re-slot-row">
          ${(slot.runes || []).map((r) => {
            const sel = secSelectedIds.has(Number(r.id));
            const st = rs[String(r.id)];
            const wrVal = st?.secN > 0 ? st.secWr : st?.wr;
            const prVal = st?.secN > 0 ? st.secPr : st?.pr;
            return `
              <button type="button" class="re-rune-btn${sel ? ' selected' : ''}" data-sec-row="${rowNum}" data-rune-id="${r.id}" title="${escapeHtml(r.name)}">
                <img src="${escapeHtml(getRuneIconUrl(r.icon))}" alt="${escapeHtml(r.name)}" />
                <span class="re-rname">${escapeHtml(r.name)}</span>
                ${wrVal !== null && wrVal !== undefined ? `<span class="re-rwr ${wrClass(wrVal)}">${wrVal}%</span>` : ''}
                ${prVal !== null && prVal !== undefined ? `<span class="re-rpr">PR ${prVal}%</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      `;
    })
    .join('');
  secSlotsEl.querySelectorAll('[data-sec-row]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rowNum = Number(btn.getAttribute('data-sec-row'));
      const rId = Number(btn.getAttribute('data-rune-id'));
      const existingRowIdx = cp.sec.findIndex((s) => s.row === rowNum);
      if (existingRowIdx >= 0) {
        cp.sec[existingRowIdx].id = rId;
      } else {
        cp.sec.push({ row: rowNum, id: rId });
        if (cp.sec.length > 2) cp.sec.shift();
      }
      runeEditorState.selectedRuneId = rId;
      renderRuneEditorAll();
    });
  });

  // Shards Grid (3 rows x 3)
  const shardsEl = document.getElementById('reShardsGrid');
  shardsEl.innerHTML = SHARD_ROWS
    .map((row, rIdx) => `
      <div class="re-slot-row">
        ${row.map((s) => {
          const sel = Number(cp.shards[rIdx]) === Number(s.id);
          const st = rs[String(s.id)];
          return `
            <button type="button" class="re-rune-btn shard${sel ? ' selected' : ''}" data-shard-row="${rIdx}" data-rune-id="${s.id}" title="${escapeHtml(s.name)}">
              <img src="${escapeHtml(getRuneIconUrl(s.icon))}" alt="${escapeHtml(s.name)}" />
              <span class="re-rname">${escapeHtml(s.name)}</span>
              ${st?.wr !== null && st?.wr !== undefined ? `<span class="re-rwr ${wrClass(st.wr)}">${st.wr}%</span>` : ''}
            </button>
          `;
        }).join('')}
      </div>
    `)
    .join('');
  shardsEl.querySelectorAll('[data-shard-row]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rIdx = Number(btn.getAttribute('data-shard-row'));
      const rId = Number(btn.getAttribute('data-rune-id'));
      cp.shards[rIdx] = rId;
      runeEditorState.selectedRuneId = rId;
      renderRuneEditorAll();
    });
  });

  renderRuneInspector();
}

async function loadCustomRunePages() {
  try {
    const res = await window.poromac.getCustomRunePages?.();
    if (res?.ok && Array.isArray(res.pages)) {
      runeEditorState.savedPages = res.pages;
    }
  } catch (_e) {}
}

function applyPerksToRuneEditor(primaryStyleId, subStyleId, selectedPerkIds) {
  if (!Array.isArray(selectedPerkIds) || selectedPerkIds.length < 9) return;
  const sec = selectedPerkIds.slice(4, 6).map((id) => {
    const meta = runeEditorState.runeById[String(id)];
    return { row: meta?.slotIdx || 1, id: Number(id) };
  });
  runeEditorState.currentPage.primaryStyleId = Number(primaryStyleId);
  runeEditorState.currentPage.subStyleId = Number(subStyleId);
  runeEditorState.currentPage.pri = selectedPerkIds.slice(0, 4).map(Number);
  runeEditorState.currentPage.sec = sec;
  runeEditorState.currentPage.shards = selectedPerkIds.slice(6, 9).map(Number);
  runeEditorState.selectedRuneId = Number(selectedPerkIds[0]);
}

function wireRuneEditorEvents() {
  document.getElementById('rePageTitle')?.addEventListener('input', (e) => {
    runeEditorState.currentPage.title = e.target.value || '';
  });

  document.getElementById('reChampSelect')?.addEventListener('change', async (e) => {
    const name = e.target.value || '';
    const found = state.champions.find((c) => c.name === name);
    runeEditorState.currentPage.championName = name;
    runeEditorState.currentPage.championId = found?.cid || null;
    if (name && (!state.currentChampMeta || state.currentChampMeta.name !== name)) {
      await selectChampion(name, '');
    }
    renderRuneEditorAll();
  });

  document.getElementById('reSavedPagesSelect')?.addEventListener('change', async (e) => {
    const id = e.target.value;
    if (!id) return;
    const found = runeEditorState.savedPages.find((p) => p.id === id);
    if (!found) return;
    runeEditorState.currentPage.id = found.id;
    runeEditorState.currentPage.title = found.title;
    runeEditorState.currentPage.championName = found.championName || '';
    runeEditorState.currentPage.championId = found.championId || null;
    applyPerksToRuneEditor(found.primaryStyleId, found.subStyleId, found.selectedPerkIds);
    if (found.championName && state.currentChampMeta?.name !== found.championName) {
      await selectChampion(found.championName, '');
    }
    renderRuneEditorAll();
    showReFeedback(`Loaded: “${found.title}”`, 'ok');
  });

  document.getElementById('btnReNewPage')?.addEventListener('click', () => {
    runeEditorState.currentPage.id = null;
    runeEditorState.currentPage.title = state.currentChampMeta?.name
      ? `${state.currentChampMeta.name} Custom Runes`
      : 'New Rune Page';
    renderRuneEditorAll();
    document.getElementById('reFeedback')?.classList.add('hidden');
  });

  document.getElementById('btnReFillLolalytics')?.addEventListener('click', () => {
    const r = state.currentBuild?.runes;
    const c = state.currentChampMeta;
    if (!r || !Array.isArray(r.selectedPerkIds) || r.selectedPerkIds.length !== 9) {
      showReFeedback('No Lolalytics runes loaded for this champion.', 'err');
      return;
    }
    runeEditorState.currentPage.title = `${c?.name || 'Champ'} (${getFilterLabel()})`.slice(0, 40);
    runeEditorState.currentPage.championName = c?.name || '';
    runeEditorState.currentPage.championId = c?.cid || null;
    applyPerksToRuneEditor(r.primaryStyleId, r.subStyleId, r.selectedPerkIds);
    renderRuneEditorAll();
    showReFeedback(`⚡ Loaded Lolalytics runes for ${c?.name || 'champion'}!`, 'ok');
  });

  document.getElementById('btnReSavePage')?.addEventListener('click', async () => {
    const cp = runeEditorState.currentPage;
    try {
      const res = await window.poromac.saveCustomRunePage({
        id: cp.id,
        title: cp.title,
        championName: cp.championName,
        championId: cp.championId,
        primaryStyleId: cp.primaryStyleId,
        subStyleId: cp.subStyleId,
        selectedPerkIds: getSelectedRunePerkIds()
      });
      if (res?.ok && res.page) {
        runeEditorState.currentPage.id = res.page.id;
        runeEditorState.savedPages = Array.isArray(res.pages) ? res.pages : runeEditorState.savedPages;
        syncSavedRunePagesDropdown();
        renderRuneEditorAll();
        showReFeedback(`💾 Rune page saved: “${res.page.title}”`, 'ok');
      } else {
        showReFeedback(`⚠️ Error: ${res?.error || 'Could not save'}`, 'err');
      }
    } catch (err) {
      showReFeedback(`⚠️ Error: ${err.message}`, 'err');
    }
  });

  document.getElementById('btnReDeletePage')?.addEventListener('click', async () => {
    if (!runeEditorState.currentPage.id) return;
    try {
      const res = await window.poromac.deleteCustomRunePage(runeEditorState.currentPage.id);
      if (res?.ok) {
        runeEditorState.savedPages = Array.isArray(res.pages) ? res.pages : [];
        runeEditorState.currentPage.id = null;
        syncSavedRunePagesDropdown();
        renderRuneEditorAll();
        showReFeedback('🗑️ Rune page deleted.', 'ok');
      }
    } catch (err) {
      showReFeedback(`⚠️ Error: ${err.message}`, 'err');
    }
  });

  document.getElementById('btnReExportLcu')?.addEventListener('click', async () => {
    const cp = runeEditorState.currentPage;
    const page = {
      name: `PoroMac: ${cp.title || 'Custom Runes'}`.slice(0, 25),
      primaryStyleId: Number(cp.primaryStyleId),
      subStyleId: Number(cp.subStyleId),
      selectedPerkIds: getSelectedRunePerkIds(),
      current: true
    };
    try {
      const res = await window.poromac.importRunes(page);
      if (res?.ok) {
        showReFeedback(`📤 Imported into your League Client: “${page.name}”`, 'ok');
      } else {
        showReFeedback(`⚠️ Import failed: ${res?.error || 'League Client not connected'}`, 'err');
      }
    } catch (err) {
      showReFeedback(`⚠️ Import failed: ${err.message}`, 'err');
    }
  });
}

// --- Jungle Clears Explorer (Zen'Kih Spreadsheet + YouTube Links) ---
const jcState = {
  loaded: false,
  loading: false,
  entries: [],
  seasonLabel: 'S16/2026',
  sheetUrl: 'https://docs.google.com/spreadsheets/d/1jE8bnlnIJnmWv9pnVW9veMKRXJNaaJf5tneQB3xUkbI/edit',
  clearspeedsUrl: 'https://clearspeeds.gg/',
  updatedAt: 0,
  uniqueChampions: 0,
  syncError: '',
  search: '',
  cat: 'all',
  startCamp: 'all',
  smites: 'all',
  sortBy: 'time'
};

async function loadJungleClears({ forceRefresh = false } = {}) {
  if (jcState.loading) return;
  if (!forceRefresh && jcState.loaded && jcState.entries.length > 0) {
    renderJungleClears();
    return;
  }
  jcState.loading = true;
  const statsEl = document.getElementById('jcStatsStrip');
  const refreshBtn = document.getElementById('btnJcRefresh');
  if (statsEl) statsEl.textContent = forceRefresh ? 'Syncing Zen’Kih spreadsheet...' : 'Loading cached jungle clears...';
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    const res = await window.poromac.getJungleClears?.({ forceRefresh });
    if (res && Array.isArray(res.entries)) {
      jcState.entries = res.entries;
      jcState.seasonLabel = res.seasonLabel || jcState.seasonLabel;
      jcState.sheetUrl = res.sheetUrl || jcState.sheetUrl;
      jcState.clearspeedsUrl = res.clearspeedsUrl || jcState.clearspeedsUrl;
      jcState.updatedAt = res.updatedAt || 0;
      jcState.uniqueChampions = res.uniqueChampions || 0;
      jcState.syncError = res.syncError || '';
      jcState.loaded = true;
    }
  } catch (err) {
    jcState.syncError = err?.message || 'Failed to load jungle clears.';
  } finally {
    jcState.loading = false;
    if (refreshBtn) refreshBtn.disabled = false;
    renderJungleClears();
  }
}

function getFilteredJungleClears() {
  const q = jcState.search.trim().toLowerCase();
  const list = jcState.entries.filter((e) => {
    if (jcState.cat !== 'all' && e.category !== jcState.cat) return false;
    if (jcState.cat === 'all' && e.category === 'outdated') return false;
    if (jcState.startCamp !== 'all' && String(e.startCamp || '').toLowerCase() !== jcState.startCamp.toLowerCase()) return false;
    if (jcState.smites !== 'all' && String(e.smites) !== String(jcState.smites)) return false;
    if (q) {
      const hay = `${e.champion} ${e.path} ${e.player} ${e.notes} ${e.patch}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (jcState.sortBy === 'name') {
    list.sort((a, b) => a.champion.localeCompare(b.champion) || a.timeSec - b.timeSec);
  } else if (jcState.sortBy === 'patch') {
    list.sort((a, b) => String(b.patch || '').localeCompare(String(a.patch || ''), undefined, { numeric: true }) || a.timeSec - b.timeSec);
  } else {
    list.sort((a, b) => a.timeSec - b.timeSec || a.champion.localeCompare(b.champion));
  }
  return list;
}

function formatCacheAgeShort(ts) {
  if (!ts) return 'Not synced yet';
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'Just synced';
  if (mins < 60) return `Synced ${mins}m ago`;
  return `Synced ${Math.round(mins / 60)}h ago`;
}

function renderJungleClears() {
  const listEl = document.getElementById('jcList');
  const statsEl = document.getElementById('jcStatsStrip');
  if (!listEl) return;

  const filtered = getFilteredJungleClears();
  if (statsEl) {
    const fastest = filtered[0]?.time || '—';
    const errTxt = jcState.syncError ? ` • ⚠️ ${jcState.syncError}` : '';
    statsEl.textContent = `Zen’Kih ${jcState.seasonLabel} • ${filtered.length} clears (${jcState.uniqueChampions} champions) • Fastest shown: ${fastest} • ${formatCacheAgeShort(jcState.updatedAt)}${errTxt}`;
  }

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="jc-empty">${jcState.loading ? 'Loading Zen’Kih jungle clears...' : 'No matching jungle clears found.'}</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((e) => {
      const tCls = e.timeSec <= 165 ? 'fast' : e.timeSec <= 175 ? 'mid' : 'std';
      const catLbl = e.category === 'offmeta' ? 'Off-Meta' : e.category === 'nonmeta' ? 'Non-Meta' : e.category === 'outdated' ? 'Outdated' : 'Meta';
      const recallPill = e.hasRecall ? '<span class="jc-pill recall">Recall</span>' : '';
      const ytBtn = e.videoUrl
        ? `<button type="button" class="jc-yt-btn" data-yt="${escapeHtml(e.videoUrl)}" title="Open YouTube clear demonstration">▶ YouTube</button>`
        : '<span class="jc-no-vid">No video</span>';
      return `
        <div class="jc-row">
          <button type="button" class="jc-champ-btn" data-jump-champ="${escapeHtml(e.champion)}" title="Open ${escapeHtml(e.champion)} in Meta &amp; WR">
            ${e.icon ? `<img src="${escapeHtml(e.icon)}" alt="${escapeHtml(e.champion)}" loading="lazy" />` : '<span class="jc-champ-fallback">🌲</span>'}
            <div class="jc-champ-meta">
              <strong>${escapeHtml(e.champion)}</strong>
              <span><span class="jc-cat ${escapeHtml(e.category)}">${catLbl}</span>${e.patch ? ` • ${escapeHtml(e.patch)}` : ''}</span>
            </div>
          </button>
          <div class="jc-time-col">
            <span class="jc-time ${tCls}">${escapeHtml(e.time)}</span>
            <span class="jc-smite">${e.camps}C • ${e.smites} Smite${e.smites > 1 ? 's' : ''}</span>
          </div>
          <div class="jc-path-col">
            <div class="jc-path">${escapeHtml(e.path || '—')} ${recallPill}</div>
            <div class="jc-sub">${e.player ? `by ${escapeHtml(e.player)}` : ''}${e.notes ? `${e.player ? ' • ' : ''}${escapeHtml(e.notes)}` : ''}</div>
          </div>
          <div class="jc-yt-col">${ytBtn}</div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.jc-yt-btn[data-yt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-yt');
      if (url) window.poromac.openExternal?.(url);
    });
  });

  listEl.querySelectorAll('.jc-champ-btn[data-jump-champ]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const champ = btn.getAttribute('data-jump-champ');
      if (champ) {
        switchMetaView('meta');
        selectChampion(champ, 'JUNGLE');
      }
    });
  });
}

function wireJungleClearsEvents() {
  document.getElementById('jcSearchInput')?.addEventListener('input', (e) => {
    jcState.search = e.target.value || '';
    renderJungleClears();
  });

  document.querySelectorAll('#jcCatChips .meta-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#jcCatChips .meta-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      jcState.cat = btn.getAttribute('data-cat') || 'all';
      renderJungleClears();
    });
  });

  document.getElementById('jcStartSelect')?.addEventListener('change', (e) => {
    jcState.startCamp = e.target.value || 'all';
    renderJungleClears();
  });

  document.getElementById('jcSmiteSelect')?.addEventListener('change', (e) => {
    jcState.smites = e.target.value || 'all';
    renderJungleClears();
  });

  document.getElementById('jcSortSelect')?.addEventListener('change', (e) => {
    jcState.sortBy = e.target.value || 'time';
    renderJungleClears();
  });

  document.getElementById('btnJcRefresh')?.addEventListener('click', () => {
    loadJungleClears({ forceRefresh: true });
  });

  document.getElementById('btnJcOpenSheet')?.addEventListener('click', () => {
    window.poromac.openExternal?.(jcState.sheetUrl);
  });

  document.getElementById('btnJcOpenClearspeeds')?.addEventListener('click', () => {
    window.poromac.openExternal?.(jcState.clearspeedsUrl);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  wireEvents();
  loadOverview();
});
