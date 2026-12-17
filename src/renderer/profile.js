const ROLE_INFO = {
  TOP: { label: 'Top', icon: '🛡️', color: '#f97316' },
  JUNGLE: { label: 'Jungle', icon: '🌿', color: '#22c55e' },
  MIDDLE: { label: 'Mid', icon: '⚡', color: '#38bdf8' },
  BOTTOM: { label: 'ADC', icon: '🏹', color: '#ef4444' },
  UTILITY: { label: 'Support', icon: '💎', color: '#a855f7' },
  ARAM: { label: 'ARAM', icon: '❄️', color: '#0ac8b9' },
  OTHER: { label: 'Other', icon: '🎮', color: '#94a3b8' }
};

let appState = { accounts: [], selectedAccountId: null };
let currentProfile = null;
const mhFilters = { queue: 'ALL', role: 'ALL', search: '' };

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
  if (diffMin < 60) return `vor ${Math.max(1, diffMin)}m`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `vor ${diffH}h`;
  return `vor ${Math.floor(diffH / 24)}d`;
}

function renderAccountsList() {
  const container = document.getElementById('accountsList');
  if (!container) return;

  if (!appState.accounts || appState.accounts.length === 0) {
    container.innerHTML =
      '<div style="font-size:11px;color:#64748b;padding:8px 4px;">Noch keine Accounts gespeichert.</div>';
    return;
  }

  container.innerHTML = appState.accounts
    .map(
      (acc) => `
    <div class="account-item ${acc.id === appState.selectedAccountId ? 'active' : ''}" data-id="${acc.id}">
      <div class="acc-left">
        <img class="acc-avatar" src="${acc.profileIcon || 'https://ddragon.leagueoflegends.com/cdn/16.22.1/img/profileicon/29.png'}" alt="" />
        <div style="min-width:0;">
          <div class="acc-name">${acc.riotId}</div>
          <div class="acc-meta">${acc.label || 'Main'} • ${acc.region} ${acc.rankText ? `• ${acc.rankText}` : ''}</div>
        </div>
      </div>
      <button class="acc-del" data-del="${acc.id}" title="Account entfernen">✕</button>
    </div>
  `
    )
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

async function loadProfileForSelected(useDemo = false) {
  const sourcePill = document.getElementById('sourcePill');
  const warnEl = document.getElementById('profileWarning');
  warnEl.classList.add('hidden');

  if (!useDemo && !appState.selectedAccountId) {
    document.getElementById('profileDashboard').classList.add('hidden');
    document.getElementById('emptyState').classList.remove('hidden');
    return;
  }

  sourcePill.textContent = useDemo ? 'Lade Demo-Profil...' : 'Lade Live-Stats aus LoL Client...';

  const res = await window.poromac.fetchAccountProfile({
    accountId: appState.selectedAccountId,
    useDemo
  });

  if (res.state) {
    appState = res.state;
    renderAccountsList();
  }

  if (!res.ok) {
    sourcePill.textContent = 'Offline / Nicht gefunden';
    showSidebarMsg(res.error || 'Konnte Account-Daten nicht laden.');
    // Show demo fallback hint in warning banner if dashboard is open
    warnEl.textContent = `${res.error} — Tipp: Starte League of Legends oder klicke links auf "👀 Demo-Profil laden".`;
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
  document.getElementById('sourcePill').textContent = profile.source || 'Verbunden';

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
  document.getElementById('heroWl').textContent = `${sum.wins || 0}W / ${sum.losses || 0}L (${sum.totalGames || 0} Spiele)`;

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
    <div class="champ-stat-card" data-champ="${c.name}" title="Klicken um Match-Historie nach ${c.name} zu filtern">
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

  renderMatchHistory();
}

function renderMatchHistory() {
  const listEl = document.getElementById('matchHistoryList');
  if (!listEl || !currentProfile) return;

  const matches = (currentProfile.matches || []).filter((m) => {
    if (mhFilters.queue !== 'ALL' && m.queueCategory !== mhFilters.queue) return false;
    if (mhFilters.role !== 'ALL' && m.role !== mhFilters.role) return false;
    if (mhFilters.search && !m.championName.toLowerCase().includes(mhFilters.search.toLowerCase())) return false;
    return true;
  });

  if (matches.length === 0) {
    listEl.innerHTML = '<div style="text-align:center;padding:24px;color:#94a3b8;font-size:12px;">Keine Spiele für diese Filter gefunden.</div>';
    return;
  }

  listEl.innerHTML = matches
    .map((m) => {
      const rMeta = ROLE_INFO[m.role] || ROLE_INFO.OTHER;
      const itemsHtml = Array.from({ length: 6 }, (_, i) => {
        const it = m.items?.[i];
        return it ? `<img class="mr-item-icon" src="${it.icon}" alt="" />` : `<span class="mr-item-empty"></span>`;
      }).join('');

      return `
      <div class="match-row ${m.win ? '' : 'loss'}">
        <div class="mr-champ">
          <img src="${m.championIcon || ''}" alt="${m.championName}" />
          <div>
            <div class="mr-outcome">${m.win ? 'VICTORY' : 'DEFEAT'} • ${m.championName}</div>
            <div class="mr-sub">${m.queueCategory} • ${rMeta.icon} ${rMeta.label} • ${formatDuration(m.gameDuration)}</div>
            <div class="mr-sub">${timeAgo(m.gameCreation)}</div>
          </div>
        </div>

        <div class="mr-kda">
          <strong>${m.kills} / ${m.deaths} / ${m.assists}</strong>
          <div class="mr-sub">${m.kdaRatio} KDA</div>
        </div>

        <div class="mr-cs">
          <strong>${m.cs} CS (${m.csPerMin}/m)</strong>
          <div class="mr-sub">${((m.damageDealt || 0) / 1000).toFixed(1)}k DMG • VS ${m.visionScore || 0}</div>
        </div>

        <div class="mr-items">${itemsHtml}</div>

        <button class="mr-replay-btn" data-gid="${m.gameId}" title="3D Replay für dieses Match starten">▶ Replay</button>
      </div>
    `;
    })
    .join('');

  listEl.querySelectorAll('.mr-replay-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const gid = Number(btn.dataset.gid);
      const res = await window.poromac.watchReplay({ gameId: gid });
      if (!res.ok) {
        showSidebarMsg(`Replay konnte nicht gestartet werden: ${res.error}`);
      } else {
        showSidebarMsg('3D Replay wird gestartet!');
      }
    });
  });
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
  showSidebarMsg(`Account ${res.account.riotId} importiert!`);
  await loadProfileForSelected(false);
}

document.getElementById('btnImportLcu').addEventListener('click', handleImportLcu);
document.getElementById('btnEmptyImport').addEventListener('click', handleImportLcu);

document.getElementById('btnDemoProfile').addEventListener('click', () => loadProfileForSelected(true));
document.getElementById('btnEmptyDemo').addEventListener('click', () => loadProfileForSelected(true));
document.getElementById('btnRefreshProfile').addEventListener('click', () => loadProfileForSelected(false));

document.querySelectorAll('#mhQueueFilters .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    mhFilters.queue = btn.dataset.q;
    document.querySelectorAll('#mhQueueFilters .chip').forEach((b) => b.classList.toggle('active', b === btn));
    renderMatchHistory();
  });
});

document.getElementById('mhRoleFilter').addEventListener('change', (e) => {
  mhFilters.role = e.target.value;
  renderMatchHistory();
});

document.getElementById('mhSearchInput').addEventListener('input', (e) => {
  mhFilters.search = e.target.value;
  renderMatchHistory();
});

// Initial Boot
(async function init() {
  appState = await window.poromac.getAccountsState();
  renderAccountsList();
  if (appState.selectedAccountId) {
    await loadProfileForSelected(false);
  }
})();
