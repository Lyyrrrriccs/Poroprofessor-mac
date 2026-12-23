const SHOTS = [
  {
    src: 'screenshots/second-screen-ingame.png',
    alt: 'PoroMac 2. Bildschirm Live Companion — In-Game Ansicht',
    badge: 'LIVE IN-GAME',
    title: '2. Bildschirm Live Companion',
    desc: 'Alle spielentscheidenden Informationen auf einem ruhigen, OLED-freundlichen Dashboard auf deinem zweiten Monitor — in unter einer halben Sekunde erfassbar.',
    bullets: [
      'Objective Ward-Base Notifier mit Gold-/Control-Ward-Check & 3 Top-Spots',
      'Season-2026-Wave-Timer inkl. Homeguard-Rückweg & Roam-Fenster',
      'Live Macro Coach (Contest vs. Trade, Plates, Soul-Point, Spikes) + Leashless Jungle Gank-Timer',
      '5 riesige Gegner Summoner Spell Cards mit TAB-Klick Sync & Auto-Copy'
    ]
  },
  {
    src: 'screenshots/second-screen-build.png',
    alt: 'PoroMac Smart In-Game Build Advisor & Epic Objectives',
    badge: 'BUILD & OBJECTIVES',
    title: 'Smart Build Advisor & Live Objectives',
    desc: 'Direkt unter den gegnerischen Summoner Spells zeigt der Lolalytics Core-First Build Advisor live den gegnerischen Schadenssplit, Bedrohungen, dein Inventar und die besten nächsten Käufe.',
    bullets: [
      'Lolalytics Core-First Builds (Offline-Cache für 170+ Champs) + optionaler Item-Editor-Override',
      'Live AD/AP-Schadensverteilung inkl. Fed-Threat- & erst nach Core-Spikes priorisierten Situational-Items',
      '6+1 Inventar-Anzeige inklusive Trinket-Slot & sofortiger Kauf-Check für Voll-Items/Komponenten',
      'Epic Objectives (Dragon / Voidgrubs / Herald / Baron) + Leashless Jungle Gank- & Buff-Timer'
    ]
  },
  {
    src: 'screenshots/second-screen-lobby.png',
    alt: 'PoroMac Lobby & Champ Select Scouting, Draft Advisor und 1-Klick Runen',
    badge: 'LOBBY & CHAMP SELECT',
    title: 'Lobby Scouting, Draft Advisor & AI Coach',
    desc: 'Während der Champ Select erscheinen alle Lobby-Tools direkt auf dem 2. Bildschirm — sobald das Match startet, verschwinden sie automatisch.',
    bullets: [
      'Team-Scouting mit Rank, LP, Winrate-Balken, KDA & Porofessor-Tags',
      'Draft Advisor: Top 3 Counter- & Top 3 Synergy-Picks mit Rollen-Switch',
      '1-Klick Import für Runenseite, Summoner Spells & Ban-Empfehlungen',
      'Automatischer AI Draft Coach — startet in der Lobby ohne Klick (Gemini / OpenAI / Ollama)'
    ]
  },
  {
    src: 'screenshots/summoner-clickpad.png',
    alt: 'PoroMac schwebendes In-Game Summoner Clickpad',
    badge: 'IN-GAME CLICKPAD',
    title: 'Kompaktes, skalierbares Summoner Clickpad',
    desc: 'Frei positionierbar und größenverstellbar über deinem Spiel — ein Klick startet den Countdown synchron auf dem Clickpad und dem 2. Bildschirm.',
    bullets: [
      'Nativer Swift-Refocus-Helper verhindert versehentliches Raustabben',
      'Vollflächiger Klick-Schutz gegen Danebenklicks auf Namen oder Rahmen',
      'Frei skalierbar (− / + Buttons oder Ecke ziehen) mit OLED Pixel-Shift',
      'Synchronisiert sofort mit TAB-Klick OCR & 2. Bildschirm'
    ]
  },
  {
    src: 'screenshots/accounts-hub-wards.png',
    alt: 'PoroMac Interaktive Ward-Placement-Analyse auf der Summoner’s-Rift-Minimap',
    badge: 'WARD-ANALYSE',
    title: 'Interaktive Ward-Placement-Analyse',
    desc: 'Prüfe nach jedem Spiel jeden einzelnen deiner Wards direkt auf der Summoner’s-Rift-Minimap — inklusive Bewertung, Grund und Pfeil zum besseren Spot.',
    bullets: [
      'Bewertet jeden Ward (Optimal / OK / Verbesserbar) mit Gesamtscore',
      'Vektor-Pfeil & ★ Besserer Spot bei verfehlten Objective- oder Pink-Wards',
      'Filter nach Verbesserbar, Control Wards, Early / Mid / Late Game',
      'Optionales Match-V5-Timeline-Upgrade für 100 % exakte Koordinaten'
    ]
  },
  {
    src: 'screenshots/accounts-hub-overview.png',
    alt: 'PoroMac Accounts Hub mit Solo/Duo, Flex, Rollenverteilung und LP-Verlauf',
    badge: 'ACCOUNTS & ANALYTICS',
    title: 'Accounts Hub & Langzeit-Archiv',
    desc: 'Verwalte beliebig viele Accounts dauerhaft lokal — getrennt nach Ranked Solo/Duo & Flex mit Rollenverteilung, LP-Kurve und Stack-Benchmarks.',
    bullets: [
      'Automatischer Sync beim App-Start & dauerhaftes Offline-Match-Archiv',
      'Rollenverteilung (%) & Filter nach Season, Jahr, Monat und Champion',
      'LP-Verlauf, Session-Delta, Stack-Pace-Benchmarks & Duo-Synergie',
      'CSV- & JSON-Backup sowie Ranked-only Einzelspiel- & Karriere-AI-Analyse'
    ]
  }
];

let activeShotIdx = 0;

// Showcase tabs
const tabs = Array.from(document.querySelectorAll('.stab'));
const scImg = document.getElementById('showcaseImg');
const scBadge = document.getElementById('showcaseBadge');
const scTitle = document.getElementById('showcaseTitle');
const scDesc = document.getElementById('showcaseDesc');
const scBullets = document.getElementById('showcaseBullets');

function selectShot(idx) {
  const safe = ((idx % SHOTS.length) + SHOTS.length) % SHOTS.length;
  activeShotIdx = safe;
  const s = SHOTS[safe];
  if (scImg) {
    scImg.src = s.src;
    scImg.alt = s.alt;
    scImg.dataset.index = String(safe);
  }
  if (scBadge) scBadge.textContent = s.badge;
  if (scTitle) scTitle.textContent = s.title;
  if (scDesc) scDesc.textContent = s.desc;
  if (scBullets) {
    scBullets.innerHTML = s.bullets.map((b) => `<li>${b}</li>`).join('');
  }
  tabs.forEach((t, i) => {
    const isAct = i === safe;
    t.classList.toggle('active', isAct);
    t.setAttribute('aria-selected', isAct ? 'true' : 'false');
  });
}

tabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectShot(Number(btn.dataset.shot) || 0);
  });
});

// Lightbox
const lightbox = document.getElementById('lightbox');
const lbImg = document.getElementById('lbImg');
const lbCaption = document.getElementById('lbCaption');

function openLightbox(idx) {
  const safe = ((idx % SHOTS.length) + SHOTS.length) % SHOTS.length;
  activeShotIdx = safe;
  const s = SHOTS[safe];
  if (lbImg) {
    lbImg.src = s.src;
    lbImg.alt = s.alt;
  }
  if (lbCaption) lbCaption.textContent = `${s.title} — ${s.desc}`;
  lightbox?.classList.remove('hidden');
}

function closeLightbox() {
  lightbox?.classList.add('hidden');
}

document.querySelectorAll('.zoomable').forEach((img) => {
  img.addEventListener('click', () => {
    openLightbox(Number(img.dataset.index) || activeShotIdx);
  });
});

document.getElementById('lbClose')?.addEventListener('click', closeLightbox);
document.getElementById('lbPrev')?.addEventListener('click', () => openLightbox(activeShotIdx - 1));
document.getElementById('lbNext')?.addEventListener('click', () => openLightbox(activeShotIdx + 1));

lightbox?.addEventListener('click', (e) => {
  if (e.target === lightbox) closeLightbox();
});

document.addEventListener('keydown', (e) => {
  if (!lightbox || lightbox.classList.contains('hidden')) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') openLightbox(activeShotIdx - 1);
  else if (e.key === 'ArrowRight') openLightbox(activeShotIdx + 1);
});

// Copy code snippets
document.querySelectorAll('.copy-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const target = document.getElementById(btn.dataset.copy);
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.textContent.trim());
      const orig = btn.textContent;
      btn.textContent = '✓ Kopiert';
      setTimeout(() => { btn.textContent = orig; }, 1600);
    } catch (_e) {
      btn.textContent = 'Fehler';
    }
  });
});

// Subtle scroll reveal
const reveals = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08 }
  );
  reveals.forEach((el) => io.observe(el));
} else {
  reveals.forEach((el) => el.classList.add('visible'));
}
