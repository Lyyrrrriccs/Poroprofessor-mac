# ❄️ PoroMac Overlay & 2nd Screen Companion (v0.3.0)

Ein natives, **100 % Riot-konformes League of Legends Dashboard & Overlay für macOS & Windows** — optimiert für den **2. Bildschirm**, ohne Overwolf, ohne Memory-Reading und komplett ohne externen Riot API-Key live nutzbar.

🌐 **GitHub Page & Feature-Tour:** [lyyrrrriccs.github.io/Poroprofessor-mac](https://lyyrrrriccs.github.io/Poroprofessor-mac/)  
⬇️ **Releases (macOS & Windows):** [Letztes Release herunterladen](https://github.com/Lyyrrrriccs/Poroprofessor-mac/releases/latest)

![PoroMac 2. Bildschirm Live Companion](docs/screenshots/second-screen-ingame.png)

## ✨ Highlights

### 🛡️ Lobby & Champ Select (automatisch auf dem 2. Bildschirm)
- **Team Scouting:** Ranks, LP, Winrate-Balken, KDA & Tags (*OTP*, *Hot Streak*, *Cold Streak*, *Vision King*).
- **Draft Advisor:** Top 3 Counter- & Top 3 Synergy-Picks inkl. Rollen-Switch (`Auto / Top / Jungle / Mid / ADC / Support`), Bans & Team-Warnungen.
- **1-Klick Import:** Runenseite & Summoner Spells direkt in den League Client schreiben.
- **On-Demand AI Coach:** *AI Picks & Synergy* & *Counter-Runen* (Gemini, OpenAI oder lokales Ollama) — inkl. direktem AI-Runen-Import.

![PoroMac Lobby & Champ Select](docs/screenshots/second-screen-lobby.png)

### ⚡ Live In-Game Companion & Clickpad
- **Summoner Spell Tracking:** TAB-Klick Apple Vision OCR **+** separates, frei skalierbares **In-Game Clickpad** mit nativem Swift-Refocus (`poromac-focus-lol`) gegen versehentliches Raustabben unter macOS Borderless.
- **Riot-sicheres Auto-Copy:** Kopiert aktive Cooldowns mit In-Game-Timestamp automatisch in die Zwischenablage (`Enter → ⌘V → Enter`).
- **Live Macro Coach:** Contest vs. Cross-Map Trade (inkl. Jungler-Respawns), **Turret-Plates (`14:00`)**, **Dragon Soul-Point / Elder**, sowie **Gegner Power-Spikes** (Lv. 6 Ults, Core-Items, Zhonya's, GA, QSS, Anti-Heal).
- **Season-2026-Wave-Timer & Roam-Fenster:** `0:30` Spawn mit `MinionsSpawning`-Kalibrierung, Mid (24s) vs. Side (32s), Live-`moveSpeed`, permanenter **Homeguard / Homeguard+** ab 14:00 und rollenspezifische Roam-/Deep-Ward-Fenster.
- **Objective Ward-Base Notifier:** 90s Vorwarnung vor Dragon / Voidgrubs / Herald / Baron inkl. Gold-/Control-Ward-Check, 3 Top-Spots & optionalem Signalton.
- **Smart In-Game Build Advisor:** Direkt unter den Summoner-Timern (AD/AP-Split, Threat-Badges, 6+1 Inventar, Recall-Gold-Check & nächste Items/Komponenten).
- **OLED Burn-in Schutz:** Automatisches Pixel-Shift ausschließlich für die In-Game-Overlays (Clickpad & HUD-Widgets).

### 👁️ Post-Game, Ward-Analyse & Accounts Hub
- **Interaktive Ward-Placement-Analyse:** Jeder Ward auf der Summoner's-Rift-Minimap mit Score, Feedback & Vektor-Pfeil zum *★ Besseren Spot* (optionales Match-V5-Timeline-Upgrade).
- **Multi-Account-Archiv:** Solo/Duo & Flex getrennt, Filter nach Season/Jahr/Monat/Rolle, Rollenverteilung (%), LP-Verlauf, Stack-Pace-Benchmarks, Duo-Synergie & CSV/JSON-Backup.
- **Native `.rofl` Replays** & **On-Demand Ranked AI Coach** (strikt Solo/Duo & Flex).

![PoroMac Ward-Placement-Analyse](docs/screenshots/accounts-hub-wards.png)

## ⌨️ Standard-Hotkeys

| Hotkey | Aktion |
| --- | --- |
| `⌘ + ⇧ + 2` | 2. Bildschirm Dashboard öffnen / schließen |
| `⌘ + ⇧ + S` | In-Game Summoner Clickpad ein / aus |
| `⌘ + ⇧ + P` | Accounts & Stats Hub öffnen |
| `⌘ + ⇧ + O` | Monitor-1-Overlay manuell ein / aus |
| `⌘ + ⇧ + L` | Click-Through sperren / entsperren |
| `⌘ + ⇧ + M` | Overlay auf nächsten Monitor schieben |

## 🚀 Entwicklung & Build

```bash
npm install
npm test
npm start
npm run build:mac   # baut dist/PoroMac.app inkl. Swift OCR & Refocus Helper
```

## 🛡️ Sicherheit & Riot-Konformität
PoroMac liest ausschließlich Riots offizielle lokale Schnittstellen (**LCU API** & **Live Client Data API Port 2999** — exakt derselbe Fog-of-War-Stand wie das In-Game-Scoreboard). Kein Memory-Reading, keine DLL-Injection, kein automatisches Senden von Chat-Nachrichten oder Tastatureingaben.
