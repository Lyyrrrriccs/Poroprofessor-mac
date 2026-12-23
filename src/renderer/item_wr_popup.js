/* PoroMac — Separate Champion Item-WR & Rune-WR Companion Window */

const ELO_LABELS = {
  all: 'Alle Ränge',
  iron: 'Eisen',
  bronze: 'Bronze',
  silver: 'Silber',
  gold: 'Gold',
  gold_plus: 'Gold+',
  platinum: 'Platin',
  platinum_plus: 'Platin+',
  emerald: 'Emerald',
  emerald_plus: 'Emerald+',
  diamond: 'Diamant',
  diamond_plus: 'Diamant+',
  master_plus: 'Master+'
};

const REGION_LABELS = {
  all: 'Alle',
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

const SHARD_META = {
  5008: { name: 'Adaptive Kraft', icon: 'perk-images/StatMods/StatModsAdaptiveForceIcon.png' },
  5005: { name: 'Angriffstempo', icon: 'perk-images/StatMods/StatModsAttackSpeedIcon.png' },
  5007: { name: 'Fähigkeitstempo', icon: 'perk-images/StatMods/StatModsCDRScalingIcon.png' },
  5010: { name: 'Lauftempo', icon: 'perk-images/StatMods/StatModsMovementSpeedIcon.png' },
  5001: { name: 'Leben (skalierend)', icon: 'perk-images/StatMods/StatModsHealthScalingIcon.png' },
  5011: { name: 'Leben (flach)', icon: 'perk-images/StatMods/StatModsHealthPlusIcon.png' },
  5013: { name: 'Zähigkeit & Slow-Res.', icon: 'perk-images/StatMods/StatModsTenacityIcon.png' }
};

let pState = {
  ddragonVersion: '16.24.1',
  champions: [],
  itemCatalog: {},
  runeMetaById: {},
  eloTier: 'emerald_plus',
  region: 'all',
  championName: 'Wukong',
  championMeta: null,
  build: null,
  tab: 'items',
  reqId: 0
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrCls(wr) {
  const n = Number(wr);
  if (!Number.isFinite(n)) return 'wr-mid';
  if (n >= 55) return 'wr-god';
  if (n >= 52) return 'wr-high';
  if (n >= 50) return 'wr-good';
  if (n >= 48) return 'wr-mid';
  return 'wr-low';
}

function fmtNum(n) {
  const v = Number(n) || 0;
  if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`;
  return String(v);
}

function itemIcon(id) {
  return `https://ddragon.leagueoflegends.com/cdn/${pState.ddragonVersion}/img/item/${id}.png`;
}

function itemName(id) {
  const m = pState.itemCatalog[String(id)];
  return m?.nameDe || m?.name || `Item #${id}`;
}

function runeIcon(relPath) {
  return relPath ? `https://ddragon.leagueoflegends.com/cdn/img/${relPath}` : '';
}

function indexRuneTrees(trees) {
  const map = {};
  for (const [idStr, meta] of Object.entries(SHARD_META)) {
    map[idStr] = { id: Number(idStr), name: meta.name, icon: meta.icon, tree: 'Shard', slotIdx: -1 };
  }
  for (const tree of Array.isArray(trees) ? trees : []) {
    (tree.slots || []).forEach((slot, sIdx) => {
      for (const r of slot.runes || []) {
        map[String(r.id)] = { id: r.id, name: r.name, icon: r.icon, tree: tree.name, slotIdx: sIdx };
      }
    });
  }
  pState.runeMetaById = map;
}

function updateHeader() {
  const e = ELO_LABELS[pState.eloTier] || pState.eloTier;
  const r = pState.region && pState.region !== 'all' ? ` • ${REGION_LABELS[pState.region] || pState.region.toUpperCase()}` : '';
  document.getElementById('popFilterPill').textContent = `${e}${r}`;
  document.getElementById('popChampIcon').src = pState.championMeta?.icon || '';
  const sel = document.getElementById('popChampSelect');
  if (sel && sel.value !== pState.championName && pState.championName) {
    sel.value = pState.championName;
  }
  const b = pState.build;
  const sum = document.getElementById('popSummary');
  if (sum) {
    sum.innerHTML = b
      ? `Patch <strong>${esc(b.patch || '—')}</strong> • ${esc((b.lane || '').toUpperCase())} • Tier <strong>${esc(b.tier || '—')}</strong> • <strong class="${wrCls(b.winrate)}">${b.winrate !== null ? `${b.winrate}% WR` : '—'}</strong> • ${fmtNum(b.games)} Spiele`
      : 'Lade Daten...';
  }
}

function renderItemRow(it) {
  return `
    <div class="pop-row">
      <img src="${esc(itemIcon(it.id))}" alt="${esc(itemName(it.id))}" loading="lazy" />
      <div class="pr-mid">
        <span class="pr-name">${esc(itemName(it.id))}</span>
        <span class="pr-sub">${fmtNum(it.n)} Spiele${it.time ? ` • Ø ${it.time}m` : ''}</span>
      </div>
      <div class="pr-right">
        <div class="pr-wr ${wrCls(it.wr)}">${it.wr !== null ? `${Number(it.wr).toFixed(2)}%` : '—'}</div>
        <div class="pr-pr">PR ${it.pr !== null ? `${Number(it.pr).toFixed(1)}%` : '—'}</div>
      </div>
      <button type="button" class="pr-add" data-add-item="${it.id}" title="In den Item-Editor übernehmen">+</button>
    </div>
  `;
}

function renderItemsView() {
  const el = document.getElementById('popItemsView');
  if (!el) return;
  const b = pState.build;
  if (!b?.itemStats) {
    el.innerHTML = '<div class="pop-empty">Keine Item-WR Daten vorhanden.</div>';
    return;
  }

  let html = '';
  const coreBlock = (title, core) => {
    if (!core?.ids?.length) return '';
    return `
      <div class="pop-core-card">
        <div class="pop-core-head">
          <span>${esc(title)}</span>
          <span class="${wrCls(core.wr)}">${core.wr !== null ? `${core.wr}% WR` : ''} (${fmtNum(core.n)})</span>
        </div>
        <div class="pop-core-icons">
          ${core.ids.map((id) => `<img src="${esc(itemIcon(id))}" title="${esc(itemName(id))}" />`).join('')}
        </div>
      </div>
    `;
  };
  html += coreBlock('🏆 Most Common Core', b.mostCommonCore);
  html += coreBlock('⚡ Highest Winrate Core', b.highestWinCore);

  const sections = [
    ['boots', '🥾 Schuhe'],
    ['item1', '1️⃣ 1. Item'],
    ['item2', '2️⃣ 2. Item'],
    ['item3', '3️⃣ 3. Item'],
    ['item4', '4️⃣ 4. Item'],
    ['item5', '5️⃣ 5. Item'],
    ['winning', '🏆 Höchste WR Items']
  ];
  for (const [k, label] of sections) {
    const arr = Array.isArray(b.itemStats[k]) ? b.itemStats[k] : [];
    if (!arr.length) continue;
    html += `
      <div>
        <div class="pop-section-title">${esc(label)}</div>
        <div class="pop-list">${arr.map(renderItemRow).join('')}</div>
      </div>
    `;
  }
  el.innerHTML = html;
  el.querySelectorAll('[data-add-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-add-item'));
      window.poromac.addItemFromWrPopup?.(id);
    });
  });
}

function renderRunesView() {
  const el = document.getElementById('popRunesView');
  if (!el) return;
  const rs = pState.build?.runeStats;
  if (!rs) {
    el.innerHTML = '<div class="pop-empty">Keine Runen-WR Daten vorhanden.</div>';
    return;
  }

  const keystones = [];
  const minors = [];
  const shards = [];
  for (const [idStr, st] of Object.entries(rs)) {
    const meta = pState.runeMetaById[idStr];
    if (!meta) continue;
    const row = { id: Number(idStr), meta, ...st };
    if (meta.tree === 'Shard') shards.push(row);
    else if (meta.slotIdx === 0) keystones.push(row);
    else minors.push(row);
  }
  const byPr = (a, b) => (b.pr || 0) - (a.pr || 0);
  const byWr = (a, b) => (b.wr || 0) - (a.wr || 0);
  keystones.sort(byPr);
  minors.sort(byWr);
  shards.sort(byPr);

  const rowHtml = (r) => `
    <div class="pop-row rune-row">
      <img src="${esc(runeIcon(r.meta.icon))}" alt="${esc(r.meta.name)}" loading="lazy" />
      <div class="pr-mid">
        <span class="pr-name">${esc(r.meta.name)}</span>
        <span class="pr-sub">${esc(r.meta.tree)} • ${fmtNum(r.n)} Spiele</span>
      </div>
      <div class="pr-right">
        <div class="pr-wr ${wrCls(r.wr)}">${r.wr !== null ? `${r.wr}%` : '—'}</div>
        <div class="pr-pr">PR ${r.pr !== null ? `${r.pr}%` : '—'}</div>
      </div>
    </div>
  `;

  el.innerHTML = `
    <div>
      <div class="pop-section-title">★ Keystones (nach Pickrate)</div>
      <div class="pop-list">${keystones.slice(0, 8).map(rowHtml).join('')}</div>
    </div>
    <div>
      <div class="pop-section-title">⚡ Beste Runen (nach Winrate)</div>
      <div class="pop-list">${minors.filter((m) => m.n >= 200).slice(0, 12).map(rowHtml).join('')}</div>
    </div>
    <div>
      <div class="pop-section-title">💎 Stat-Shards</div>
      <div class="pop-list">${shards.map(rowHtml).join('')}</div>
    </div>
  `;
}

function applyTab() {
  document.querySelectorAll('#popTabs .pop-tab').forEach((t) => {
    t.classList.toggle('active', t.getAttribute('data-tab') === pState.tab);
  });
  document.getElementById('popItemsView')?.classList.toggle('hidden', pState.tab !== 'items');
  document.getElementById('popRunesView')?.classList.toggle('hidden', pState.tab !== 'runes');
}

async function loadChampion(name, forceRefresh = false) {
  if (!name) return;
  pState.championName = name;
  const reqId = ++pState.reqId;
  const res = await window.poromac.getMetaChampion({
    championName: name,
    position: '',
    forceRefresh,
    eloTier: pState.eloTier,
    region: pState.region
  });
  if (reqId !== pState.reqId) return;
  if (res?.ddragonVersion) pState.ddragonVersion = res.ddragonVersion;
  if (res?.ok && res.build) {
    pState.build = res.build;
    pState.championMeta = res.champion;
    updateHeader();
    renderItemsView();
    renderRunesView();
  }
}

async function init() {
  const overview = await window.poromac.getMetaOverview({});
  if (overview) {
    pState.ddragonVersion = overview.ddragonVersion || pState.ddragonVersion;
    pState.champions = Array.isArray(overview.champions) ? overview.champions : [];
    pState.itemCatalog = overview.itemCatalog || {};
    pState.eloTier = overview.eloTier || pState.eloTier;
    pState.region = overview.region || pState.region;
    indexRuneTrees(overview.runeTrees);
    const sel = document.getElementById('popChampSelect');
    if (sel) {
      const sorted = [...pState.champions].sort((a, b) => a.name.localeCompare(b.name));
      sel.innerHTML = sorted.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
    }
  }
  applyTab();
  await loadChampion(pState.championName || pState.champions[0]?.name || 'Wukong');
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('#popTabs .pop-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      pState.tab = btn.getAttribute('data-tab') || 'items';
      applyTab();
    });
  });

  document.getElementById('popChampSelect')?.addEventListener('change', (e) => {
    loadChampion(e.target.value);
  });

  document.getElementById('popRefreshBtn')?.addEventListener('click', () => {
    loadChampion(pState.championName, true);
  });

  window.poromac.onWrPopupSync?.((payload) => {
    if (!payload) return;
    let shouldReload = false;
    if (payload.eloTier && payload.eloTier !== pState.eloTier) {
      pState.eloTier = payload.eloTier;
      shouldReload = true;
    }
    if (payload.region && payload.region !== pState.region) {
      pState.region = payload.region;
      shouldReload = true;
    }
    if (payload.tab && (payload.tab === 'items' || payload.tab === 'runes')) {
      pState.tab = payload.tab;
      applyTab();
    }
    if (payload.championName && payload.championName !== pState.championName) {
      pState.championName = payload.championName;
      shouldReload = true;
    }
    if (shouldReload) {
      loadChampion(pState.championName);
    } else {
      updateHeader();
    }
  });

  init();
});
