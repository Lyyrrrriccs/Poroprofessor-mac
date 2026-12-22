const ROLE_LABELS = {
  TOP: 'TOP',
  JUNGLE: 'JGL',
  MIDDLE: 'MID',
  BOTTOM: 'ADC',
  UTILITY: 'SUP',
  NONE: '—'
};

const BASE_W = 268;
const BASE_H = 278;
const MIN_W = 195;
const MAX_W = 480;
const MIN_H = 190;
const MAX_H = 480;

let latestState = null;
let syncedTimers = {};
let oledEnabled = true;
let oledStep = 0;
let padInteracting = false;

// Full-surface click shield: any miss-click on gaps/labels/borders never steals focus from League
document.addEventListener('mousedown', (e) => {
  if (!padInteracting) e.preventDefault();
});
document.addEventListener('mouseup', () => {
  if (!padInteracting) window.poromac.refocusGameIfInGame?.();
});
document.addEventListener('dblclick', (e) => {
  e.preventDefault();
  window.poromac.refocusGameIfInGame?.();
});
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.poromac.refocusGameIfInGame?.();
});

const OLED_ORBIT = [
  [0, 0], [2, -1], [4, 0], [3, 2], [1, 3], [-1, 3],
  [-3, 2], [-4, 0], [-2, -2], [0, -3], [2, -2], [1, -1]
];

function applyPadScale(width) {
  const scale = Math.max(0.75, Math.min(1.65, width / BASE_W));
  document.documentElement.style.setProperty('--pad-scale', scale.toFixed(2));
  const pill = document.getElementById('padSizePill');
  if (pill) pill.textContent = `${Math.round(scale * 100)}%`;
}

function fmtShort(sec) {
  if (sec >= 60) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  return `${sec}`;
}

function updateOledShift() {
  const shell = document.getElementById('padShell');
  if (!oledEnabled || (shell && shell.classList.contains('interacting'))) {
    document.documentElement.style.setProperty('--oled-x', '0px');
    document.documentElement.style.setProperty('--oled-y', '0px');
    return;
  }
  const [x, y] = OLED_ORBIT[oledStep % OLED_ORBIT.length];
  oledStep++;
  document.documentElement.style.setProperty('--oled-x', `${x}px`);
  document.documentElement.style.setProperty('--oled-y', `${y}px`);
}
setInterval(updateOledShift, 60000);

function getEnemies(state) {
  if (!state || !state.teams) return [];
  const enemyKey = state.myTeamKey === 'CHAOS' ? 'ORDER' : 'CHAOS';
  return Array.isArray(state.teams[enemyKey]) ? state.teams[enemyKey] : [];
}

function updateCountdowns() {
  const now = Date.now();
  document.querySelectorAll('.pad-spell-btn').forEach((btn) => {
    const key = btn.dataset.key;
    const ov = btn.querySelector('.pad-cd-ov');
    const t = syncedTimers[key];
    if (t && t.expiresAt > now) {
      const rem = Math.max(0, Math.ceil((t.expiresAt - now) / 1000));
      btn.classList.add('on-cd');
      btn.classList.toggle('soon', rem <= 30);
      if (ov) ov.textContent = fmtShort(rem);
    } else {
      btn.classList.remove('on-cd', 'soon');
      if (ov) ov.textContent = '';
    }
  });
}

function renderPad() {
  const listEl = document.getElementById('padList');
  if (!listEl) return;

  const enemies = latestState?.phase === 'InProgress' ? getEnemies(latestState) : [];
  if (enemies.length === 0) {
    listEl.innerHTML = `
      <div class="pad-waiting">
        <strong>Bereit für In-Game</strong>
        <span>Platziere &amp; skaliere dieses Fenster frei.<br/>Ein Klick auf einen Spell startet sofort den Timer auf dem <b>2. Bildschirm</b>.</span>
      </div>
    `;
    return;
  }

  listEl.innerHTML = enemies
    .map((p) => {
      const roleKey = String(p.position || 'NONE').toUpperCase();
      const roleLbl = ROLE_LABELS[roleKey] || '—';
      const spells = (p.summonerSpells || []).slice(0, 2);
      const btnsHtml = spells
        .map((sp) => {
          const key = `${p.championName}_${sp.name}`;
          return `<button type="button" tabindex="-1" class="pad-spell-btn"
            data-key="${key}"
            data-champ="${p.championName}"
            data-role="${roleKey}"
            data-spell="${sp.name}"
            data-icon="${sp.icon || ''}"
            data-cd="${sp.effectiveCdSec || sp.baseCooldown || 300}"
            title="${p.championName} ${sp.name} (${sp.effectiveCdSec || 300}s CD) — Klick startet Timer auf 2. Bildschirm">
            <img src="${sp.icon || ''}" alt="${sp.name}" />
            <span class="pad-cd-ov"></span>
          </button>`;
        })
        .join('');

      return `<div class="pad-row ${p.isDead ? 'dead' : ''}">
        <div class="pad-meta">
          <span class="pad-role">${roleLbl}</span>
          <span class="pad-champ">${p.championName || 'Gegner'}</span>
        </div>
        <div class="pad-spells">${btnsHtml}</div>
      </div>`;
    })
    .join('');

  // Zero-focus-steal press on mousedown so clicking never tabs out of League!
  listEl.querySelectorAll('.pad-spell-btn').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      window.poromac.toggleSpellTimer({
        key: btn.dataset.key,
        championName: btn.dataset.champ,
        role: btn.dataset.role,
        spellName: btn.dataset.spell,
        icon: btn.dataset.icon,
        durationSec: Number(btn.dataset.cd) || 300,
        source: 'manual'
      });
      window.poromac.refocusGameIfInGame?.();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  });

  updateCountdowns();
}

// Drag window by header without stealing focus
const shell = document.getElementById('padShell');
const header = document.getElementById('padDragHeader');
if (header && shell) {
  let dragging = false;
  let startScreenX = 0;
  let startScreenY = 0;
  let origBounds = null;
  let lastBounds = null;

  header.addEventListener('mousedown', async (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    origBounds = await window.poromac.getSummonerPadBounds();
    if (!origBounds) return;
    dragging = true;
    padInteracting = true;
    shell.classList.add('interacting');
    startScreenX = e.screenX;
    startScreenY = e.screenY;
    lastBounds = { ...origBounds };
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging || !origBounds) return;
    lastBounds = {
      ...origBounds,
      x: Math.round(origBounds.x + (e.screenX - startScreenX)),
      y: Math.round(origBounds.y + (e.screenY - startScreenY))
    };
    window.poromac.setSummonerPadBounds({ ...lastBounds, save: false });
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    padInteracting = false;
    shell.classList.remove('interacting');
    if (lastBounds) {
      window.poromac.setSummonerPadBounds({ ...lastBounds, save: true });
    }
    window.poromac.refocusGameIfInGame?.();
  });
}

// Resize window by bottom-right corner grip
const grip = document.getElementById('padResizeGrip');
if (grip && shell) {
  let resizing = false;
  let rStartX = 0;
  let rStartY = 0;
  let origBounds = null;
  let lastBounds = null;

  grip.addEventListener('mousedown', async (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    origBounds = await window.poromac.getSummonerPadBounds();
    if (!origBounds) return;
    resizing = true;
    padInteracting = true;
    shell.classList.add('interacting');
    rStartX = e.screenX;
    rStartY = e.screenY;
    lastBounds = { ...origBounds };
  });

  window.addEventListener('mousemove', (e) => {
    if (!resizing || !origBounds) return;
    const nw = Math.max(MIN_W, Math.min(MAX_W, Math.round(origBounds.width + (e.screenX - rStartX))));
    const nh = Math.max(MIN_H, Math.min(MAX_H, Math.round(origBounds.height + (e.screenY - rStartY))));
    lastBounds = { ...origBounds, width: nw, height: nh };
    applyPadScale(nw);
    window.poromac.setSummonerPadBounds({ ...lastBounds, save: false });
  });

  window.addEventListener('mouseup', () => {
    if (!resizing) return;
    resizing = false;
    padInteracting = false;
    shell.classList.remove('interacting');
    if (lastBounds) {
      window.poromac.setSummonerPadBounds({ ...lastBounds, save: true });
    }
    window.poromac.refocusGameIfInGame?.();
  });
}

// Quick − / + size buttons (zero focus steal)
async function stepPadSize(deltaFactor) {
  const cur = await window.poromac.getSummonerPadBounds();
  if (!cur) return;
  const nw = Math.max(MIN_W, Math.min(MAX_W, Math.round(cur.width + BASE_W * deltaFactor)));
  const nh = Math.max(MIN_H, Math.min(MAX_H, Math.round(cur.height + BASE_H * deltaFactor)));
  applyPadScale(nw);
  window.poromac.setSummonerPadBounds({ x: cur.x, y: cur.y, width: nw, height: nh, save: true });
  window.poromac.refocusGameIfInGame?.();
}

function bindHeaderBtn(id, fn) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    fn();
  });
  el.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
}

bindHeaderBtn('padSizeDown', () => stepPadSize(-0.12));
bindHeaderBtn('padSizeUp', () => stepPadSize(0.12));
bindHeaderBtn('padCloseBtn', () => window.poromac.closeSummonerPad());

// Subscriptions
window.poromac.onLeagueStateUpdate((state) => {
  latestState = state;
  renderPad();
});

window.poromac.onSummonerTimersSync((timers) => {
  syncedTimers = timers && typeof timers === 'object' ? timers : {};
  updateCountdowns();
});

window.poromac.onSettingsUpdated((settings) => {
  if (typeof settings?.hud?.oledPixelShift === 'boolean') {
    oledEnabled = settings.hud.oledPixelShift;
    updateOledShift();
  }
});

// Initial bootstrap
window.addEventListener('resize', () => applyPadScale(window.innerWidth));
applyPadScale(window.innerWidth || BASE_W);
window.poromac.getSpellTimers().then((t) => {
  if (t && typeof t === 'object') {
    syncedTimers = t;
    updateCountdowns();
  }
}).catch(() => {});
window.poromac.getSettings().then((s) => {
  if (typeof s?.hud?.oledPixelShift === 'boolean') {
    oledEnabled = s.hud.oledPixelShift;
  }
}).catch(() => {});

setInterval(updateCountdowns, 500);
