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
  search: '',
  laneFilter: 'all',
  sortBy: 'wr',
  selectedChampName: null,
  selectedLanePos: '',
  currentBuild: null,
  currentChampMeta: null,
  itemTab: 'slots',
  detailReqId: 0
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

function updateSyncBadge(status) {
  if (!status) return;
  state.syncStatus = status;
  const pill = document.getElementById('metaSyncPill');
  const btn = document.getElementById('btnMetaRefreshAll');
  if (!pill) return;

  if (status.running) {
    pill.textContent = `🔄 Sync ${status.completed}/${status.total}`;
    pill.className = 'meta-pill sync running';
    if (btn) btn.disabled = true;
  } else {
    const count = status.cachedCount || state.champions.filter((c) => c.winrate !== null).length;
    pill.textContent = `💾 ${count} Champs gespeichert`;
    pill.className = 'meta-pill sync ok';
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

  container.innerHTML = list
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
    elStats.textContent = 'Keine Daten';
    elItems.innerHTML = '<span class="meta-hint">Nicht genügend Spiele für diese Lane.</span>';
    return;
  }

  elStats.innerHTML = `<span class="${wrClass(core.wr)}">${fmtPct(core.wr, 2)} WR</span> • ${fmtNum(core.n)} Spiele`;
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
          <span>${fmtNum(it.n)} Spiele</span>
          <span>${it.time ? `Ø ${it.time}m` : cost}</span>
        </div>
      </div>
    </div>
  `;
}

function renderSlotsView(itemStats) {
  const container = document.getElementById('metaSlotsView');
  if (!container) return;

  if (!itemStats) {
    container.innerHTML = '<div class="meta-hint">Keine detaillierten Slot-Winrates verfügbar. Klicke oben auf „🔄 Neu laden“.</div>';
    return;
  }

  const slotDefs = [
    { key: 'boots', label: '🥾 Schuhe' },
    { key: 'item1', label: '1️⃣ 1. Item' },
    { key: 'item2', label: '2️⃣ 2. Item' },
    { key: 'item3', label: '3️⃣ 3. Item' },
    { key: 'item4', label: '4️⃣ 4. Item' },
    { key: 'item5', label: '5️⃣ 5. Item' },
    { key: 'start', label: '🌱 Start-Items' }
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

  container.innerHTML = html || '<div class="meta-hint">Keine Slot-Daten vorhanden.</div>';
}

function renderPopularTable(title, list) {
  if (!Array.isArray(list) || !list.length) {
    return `<div><div class="pop-col-title">${escapeHtml(title)}</div><div class="meta-hint">Keine Daten</div></div>`;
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
                <small>${escapeHtml(getItemCost(it.id))}${it.time ? ` • Ø ${it.time}m` : ''}</small>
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
          <tr><th>Item</th><th class="num">WR</th><th class="num">PR</th><th class="num">Spiele</th></tr>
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
    container.innerHTML = '<div class="meta-hint">Keine Item-Übersicht verfügbar.</div>';
    return;
  }
  container.innerHTML =
    renderPopularTable('🔥 Beliebteste Items', itemStats.popular) +
    renderPopularTable('🏆 Höchste Winrate Items', itemStats.winning);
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
    body.innerHTML = '<span class="meta-hint">Keine Runen-Daten vorhanden.</span>';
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

function renderMatchupList(elId, cids) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!Array.isArray(cids) || !cids.length) {
    el.innerHTML = '<span class="meta-hint">Keine Matchup-Daten</span>';
    return;
  }
  el.innerHTML = cids
    .map((cid) => {
      const c = state.championById[cid] || state.championById[String(cid)];
      if (!c) return '';
      return `
        <button type="button" class="mu-chip" data-champ="${escapeHtml(c.name)}">
          <img src="${escapeHtml(c.icon)}" alt="${escapeHtml(c.name)}" />
          <span>${escapeHtml(c.name)}</span>
        </button>
      `;
    })
    .filter(Boolean)
    .join('') || '<span class="meta-hint">Keine Matchup-Daten</span>';

  el.querySelectorAll('.mu-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-champ');
      if (name) selectChampion(name, '');
    });
  });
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
  rankEl.textContent = b.rank && b.rankTotal
    ? `#${b.rank} / ${b.rankTotal} ${laneTxt}`
    : `${laneTxt} • Patch ${b.patch || '—'}`;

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

  // Runes & Matchups
  renderRunes(b.runes);
  renderMatchupList('matchupsStrong', b.counters?.strong);
  renderMatchupList('matchupsWeak', b.counters?.weak);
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
  loader?.classList.remove('hidden');

  try {
    const res = await window.poromac.getMetaChampion({ championName, position, forceRefresh });
    if (reqId !== state.detailReqId) return;
    if (res?.ddragonVersion) state.ddragonVersion = res.ddragonVersion;
    if (res?.ok && res.build) {
      state.currentBuild = res.build;
      state.currentChampMeta = res.champion;
      // Keep sidebar row fresh when we upgraded a champion
      const idx = state.champions.findIndex((c) => c.name.toLowerCase() === String(res.champion?.name || championName).toLowerCase());
      if (idx >= 0 && !position) {
        const b = res.build;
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
          hasItemStats: Boolean(b.itemStats)
        };
        renderChampionList();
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

async function loadOverview(initialChamp = null) {
  const data = await window.poromac.getMetaOverview();
  if (!data) return;
  state.ddragonVersion = data.ddragonVersion || state.ddragonVersion;
  state.champions = Array.isArray(data.champions) ? data.champions : [];
  state.championById = data.championById || {};
  state.itemCatalog = data.itemCatalog || {};
  updateSyncBadge(data.syncStatus);
  updatePatchBadge();
  renderChampionList();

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

  document.getElementById('btnMetaRefreshAll')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnMetaRefreshAll');
    if (btn) btn.disabled = true;
    await window.poromac.refreshMetaAll();
    await loadOverview(state.selectedChampName);
  });

  document.getElementById('btnHeroRefreshChamp')?.addEventListener('click', () => {
    if (!state.selectedChampName) return;
    selectChampion(state.selectedChampName, state.selectedLanePos, { forceRefresh: true });
  });

  document.getElementById('btnHeroOpenExternal')?.addEventListener('click', () => {
    if (!state.currentChampMeta?.name) return;
    const slug = getChampionSlugLocal(state.currentChampMeta.name);
    const lane = String(state.currentBuild?.lane || '').toLowerCase();
    const url = `https://lolalytics.com/lol/${slug}/build/${lane ? `?lane=${lane}` : ''}`;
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
        fb.textContent = `✅ Runen-Seite „${page.name}“ in deinen League Client importiert!`;
        fb.classList.add('ok');
      } else {
        fb.textContent = `⚠️ Import fehlgeschlagen: ${res?.error || 'League Client nicht bereit'}`;
        fb.classList.add('err');
      }
    } catch (err) {
      fb.textContent = `⚠️ Import fehlgeschlagen: ${err.message}`;
      fb.classList.add('err');
    }
  });

  window.poromac.onLolalyticsSyncProgress?.((status) => {
    const wasRunning = Boolean(state.syncStatus?.running);
    updateSyncBadge(status);
    if (wasRunning && !status.running) {
      loadOverview(state.selectedChampName);
    }
  });

  window.poromac.onMetaSelectChampion?.((champName) => {
    if (champName) selectChampion(champName, '');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  wireEvents();
  loadOverview();
});
