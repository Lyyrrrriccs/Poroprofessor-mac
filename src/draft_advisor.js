/**
 * PoroMac Champ Select Draft Advisor
 * Recommends Top 3 Counter Picks & Top 3 Synergy Picks dynamically from all
 * champions currently picked, hovered, or banned in the lobby.
 * Zero external dependencies.
 */

const VALID_ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

function normKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeRole(role) {
  const r = String(role || 'MIDDLE').toUpperCase().trim();
  if (r === 'TOP') return 'TOP';
  if (r === 'JUNGLE' || r === 'JGL' || r === 'JG') return 'JUNGLE';
  if (r === 'MIDDLE' || r === 'MID') return 'MIDDLE';
  if (r === 'BOTTOM' || r === 'BOT' || r === 'ADC') return 'BOTTOM';
  if (r === 'UTILITY' || r === 'SUPPORT' || r === 'SUPP' || r === 'SUP') return 'UTILITY';
  return 'MIDDLE';
}

// Comprehensive 68-champion draft pool across all 5 roles
const DRAFT_ROSTER = [
  // ======================== TOP ========================
  {
    id: 'Ornn', name: 'Ornn', roles: ['TOP'], dmg: 'MIXED', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'cc', 'wombo', 'anti_ad'],
    counters: ['Renekton', 'Jax', 'Riven', 'Jayce'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Jinx', 'Smolder', 'KaiSa'],
    counterReason: 'Skaliert sicher mit Team-Upgrades & gewinnt kurze Brittle-Trades.',
    synergyReason: 'Langstrecken-Knockup-Engage + kostenlose Masterwork-Items für Carries.'
  },
  {
    id: 'Malphite', name: 'Malphite', roles: ['TOP'], dmg: 'AP', blindSafe: false,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'cc', 'wombo', 'anti_ad'],
    counters: ['Jax', 'Tryndamere', 'Jayce', 'Quinn', 'Fiora', 'Irelia', 'Teemo', 'Vayne'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Samira', 'Jinx', 'Smolder'],
    counterReason: 'Stackt Rüstung & schaltet AD-Autoattack-Carries mit R sofort aus.',
    synergyReason: 'Einer der stärksten Wombo-Combo-Knockups im gesamten Spiel.'
  },
  {
    id: 'Gwen', name: 'Gwen', roles: ['TOP'], dmg: 'AP', blindSafe: false,
    tags: ['bruiser', 'anti_tank', 'mobile'],
    counters: ['Sion', 'Ornn', 'Chogath', 'Malphite', 'KSante', 'DrMundo', 'TahmKench', 'Mordekaiser'],
    synergies: ['JarvanIV', 'Sejuani', 'Nautilus', 'Leona', 'Yuumi'],
    counterReason: 'Schmilzt Tanks mit prozentualem True-Damage-Q und immuner W-Kuppel.',
    synergyReason: 'Bringt starken AP-Schaden in AD-lastige Teams und räumt Frontlines ab.'
  },
  {
    id: 'Vayne', name: 'Vayne', roles: ['TOP', 'BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['hypercarry', 'anti_tank', 'mobile', 'peel'],
    counters: ['Sion', 'Ornn', 'Chogath', 'Garen', 'Darius', 'Mordekaiser', 'DrMundo', 'Sett', 'Nasus'],
    synergies: ['Lulu', 'Milio', 'Braum', 'Thresh', 'Nami', 'Sejuani'],
    counterReason: 'True-Damage-W (Silberbolzen) zerreißt langsame Tanks & Juggernauts.',
    synergyReason: 'Skaliert mit Peel/Enchantern zum unaufhaltsamen Late-Game-Carry.'
  },
  {
    id: 'Mordekaiser', name: 'Mordekaiser', roles: ['TOP'], dmg: 'AP', blindSafe: true,
    tags: ['bruiser', 'frontline', 'anti_tank', 'cc'],
    counters: ['Sion', 'Ornn', 'Malphite', 'Chogath', 'KSante', 'Illaoi', 'Nasus', 'Poppy'],
    synergies: ['Yuumi', 'Lulu', 'Sejuani', 'JarvanIV', 'Amumu'],
    counterReason: 'Stiehlt Tank-Stats im Death Realm (R) und isoliert Carries/Frontline.',
    synergyReason: 'Starker AP-Bruiser für AD-lastige Teams & objektive Kontrolle.'
  },
  {
    id: 'Darius', name: 'Darius', roles: ['TOP'], dmg: 'AD', blindSafe: false,
    tags: ['bruiser', 'frontline', 'anti_ad'],
    counters: ['Nasus', 'Sion', 'Garen', 'Irelia', 'KSante', 'Yasuo', 'Yone', 'Camille', 'Sett'],
    synergies: ['Sejuani', 'JarvanIV', 'Lulu', 'Karma', 'Zilean'],
    counterReason: 'Zwingt Melee-Gegner aus dem Farm & dominiert lange All-In-Trades.',
    synergyReason: 'Glänzt mit Speed-Buffs/Engage, um schnell 5-Stack-Resets zu erreichen.'
  },
  {
    id: 'Renekton', name: 'Renekton', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'anti_dash', 'cc'],
    counters: ['Yasuo', 'Yone', 'Riven', 'Irelia', 'Jax', 'Camille', 'Akali', 'Ambessa'],
    synergies: ['Nidalee', 'Elise', 'Taliyah', 'LeeSin', 'Sejuani', 'Ahri'],
    counterReason: 'Point-and-Click-Stun & Schildbruch stoppen mobile Fighter zuverlässig.',
    synergyReason: 'Perfekter Topside-Dive-Setup für aggressive Early-Game-Jungler.'
  },
  {
    id: 'Jax', name: 'Jax', roles: ['TOP', 'JUNGLE'], dmg: 'MIXED', blindSafe: false,
    tags: ['bruiser', 'anti_ad', 'mobile', 'cc'],
    counters: ['Tryndamere', 'Yasuo', 'Yone', 'Irelia', 'Fiora', 'Camille', 'Nasus', 'MasterYi'],
    synergies: ['Lulu', 'Orianna', 'Sejuani', 'Ahri', 'Thresh'],
    counterReason: 'Counter Strike (E) blockt Autoattacks & kontert AA-Fighter im Duell.',
    synergyReason: 'Starker Side-Lane-Druck mit starkem Leap-Follow-up zu Ball/Shields.'
  },
  {
    id: 'Fiora', name: 'Fiora', roles: ['TOP'], dmg: 'AD', blindSafe: false,
    tags: ['bruiser', 'anti_tank', 'mobile'],
    counters: ['Ornn', 'Sion', 'Chogath', 'Mordekaiser', 'Aatrox', 'KSante', 'Camille', 'Kled'],
    synergies: ['Sejuani', 'Gragas', 'TwistedFate', 'Galio', 'Ezreal'],
    counterReason: 'True-Damage-Vitals + Riposte (W) kontern vorhersehbare CC & Tanks.',
    synergyReason: 'Unaufhaltsamer Split-Push mit defensiven Waveclear-Teammates.'
  },
  {
    id: 'Sion', name: 'Sion', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'cc', 'stack'],
    counters: ['Jayce', 'Kennen', 'Teemo', 'Malphite'],
    synergies: ['Yasuo', 'Jinx', 'Smolder', 'Senna', 'KogMaw', 'Azir'],
    counterReason: 'Enorme HP-Skalierung (W) absorbiert Poke-Lanes & hält die Sideline.',
    synergyReason: 'Massive Frontline-Wand zum Schutz von Hypercarries & Stack-Champs.'
  },
  {
    id: 'KSante', name: "K'Sante", roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['tank', 'frontline', 'peel', 'knockup', 'cc', 'anti_ad'],
    counters: ['Jayce', 'Aatrox', 'Riven', 'Renekton', 'Quinn'],
    synergies: ['Yasuo', 'Orianna', 'KaiSa', 'Aphelios', 'Jinx', 'Smolder'],
    counterReason: 'Flexibler Tank mit enormer Zähigkeit und All-Out-Isolation gegen Carries.',
    synergyReason: 'Starker Peel & Knockup-Setup für Backline-Carries und Yasuo.'
  },
  {
    id: 'Camille', name: 'Camille', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'mobile', 'cc', 'engage'],
    counters: ['Garen', 'Chogath', 'Yone', 'Yasuo', 'Kayle', 'Gangplank'],
    synergies: ['Galio', 'TwistedFate', 'Orianna', 'Nocturne', 'Sejuani'],
    counterReason: 'Hextech Ultimatum sperrt mobile/squishy Ziele sicher für Picks ein.',
    synergyReason: 'Tödliche Combo mit globalen Follow-ups (Galio/TF/Nocturne).'
  },
  {
    id: 'Aatrox', name: 'Aatrox', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'knockup', 'healer', 'cc'],
    counters: ['Sion', 'Chogath', 'Darius', 'Sett', 'Vladimir', 'Gnar'],
    synergies: ['Yasuo', 'Orianna', 'JarvanIV', 'Yuumi', 'Karma'],
    counterReason: 'Starker Mid-Game-Drain-Tank mit mehrfachen Knockup-Interrupts.',
    synergyReason: 'Dreifacher Q-Knockup speist Yasuo-Ults & dominiert Chokepoints.'
  },
  {
    id: 'Nasus', name: 'Nasus', roles: ['TOP'], dmg: 'AD', blindSafe: false,
    tags: ['bruiser', 'frontline', 'stack', 'anti_ad'],
    counters: ['Tryndamere', 'Yasuo', 'Kayle', 'Fiora', 'Irelia'],
    synergies: ['Yuumi', 'Lulu', 'Zilean', 'Sejuani', 'Amumu'],
    counterReason: 'Wither (W) legt Attack-Speed-Carries lahm; Q skaliert ins Unendliche.',
    synergyReason: 'Speed-Buffs/Shields machen den geslowten Raidboss unaufhaltbar.'
  },
  {
    id: 'Chogath', name: "Cho'Gath", roles: ['TOP', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'knockup', 'cc', 'stack', 'anti_ap'],
    counters: ['Akali', 'Katarina', 'Yasuo', 'Renekton', 'Jax'],
    synergies: ['Yasuo', 'Orianna', 'Jinx', 'Smolder', 'Senna', 'KaiSa'],
    counterReason: 'Silence (W) + Feast-Execute stoppen Assassinen & sichern Objectives.',
    synergyReason: 'Riesige AP-Frontline mit Objektiv-Sicherheit & Knockup.'
  },

  // ======================== JUNGLE ========================
  {
    id: 'Sejuani', name: 'Sejuani', roles: ['JUNGLE'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'cc', 'peel'],
    counters: ['MasterYi', 'KhaZix', 'Talon', 'Zed', 'LeeSin'],
    synergies: ['Yasuo', 'Yone', 'Irelia', 'Jax', 'Renekton', 'Camille', 'Smolder', 'Jinx'],
    counterReason: 'Ketten-CC & Tankiness stoppen Assassinen & schützen eigene Carries.',
    synergyReason: 'Melee-Verbündete stacken ihren E-Stun blitzschnell für Picks.'
  },
  {
    id: 'JarvanIV', name: 'Jarvan IV', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'engage', 'knockup', 'cc', 'wombo'],
    counters: ['Karthus', 'Kindred', 'Fiddlesticks', 'Nidalee', 'Graves'],
    synergies: ['Orianna', 'Yasuo', 'MissFortune', 'Rumble', 'Galio', 'Lux', 'Brand', 'AurelionSol'],
    counterReason: 'E-Q + Cataclysm sperrt immobile Carries ohne Dash im Käfig ein.',
    synergyReason: 'Einer der besten Teamfight-Setups für Orianna/MF/Yasuo-Kombos.'
  },
  {
    id: 'Amumu', name: 'Amumu', roles: ['JUNGLE', 'UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'cc', 'wombo', 'anti_ad'],
    counters: ['Zed', 'Yasuo', 'Samira', 'Viego', 'MasterYi', 'Jinx'],
    synergies: ['MissFortune', 'Orianna', 'Brand', 'Swain', 'Katarina', 'Lux', 'AurelionSol'],
    counterReason: 'Doppel-Q + riesige AoE-Stun-Ult friert komplette Engage/Assassin-Comps ein.',
    synergyReason: 'Verstärkt AP-Team-Schaden (Passive) und eröffnet perfekte AoE-Ults.'
  },
  {
    id: 'Poppy', name: 'Poppy', roles: ['JUNGLE', 'TOP', 'UTILITY'], dmg: 'AD', blindSafe: false,
    tags: ['tank', 'frontline', 'anti_dash', 'peel', 'cc'],
    counters: ['LeeSin', 'Kayn', 'Belveth', 'Riven', 'Irelia', 'Camille', 'Yasuo', 'Yone', 'Zac', 'Akali', 'LeBlanc', 'Rengar', 'KhaZix'],
    synergies: ['Smolder', 'Jinx', 'KogMaw', 'Senna', 'Orianna', 'Syndra'],
    counterReason: 'Steadfast Presence (W) stoppt jeden Dash sofort und dreht Fights.',
    synergyReason: 'Weltklasse-Disengage & Peel für fragile Scaling-Carries.'
  },
  {
    id: 'Rammus', name: 'Rammus', roles: ['JUNGLE'], dmg: 'AP', blindSafe: false,
    tags: ['tank', 'frontline', 'engage', 'cc', 'anti_ad'],
    counters: ['MasterYi', 'Belveth', 'Viego', 'Yasuo', 'Yone', 'Tryndamere', 'Graves', 'Kindred', 'Jinx', 'Draven'],
    synergies: ['Orianna', 'Ahri', 'Lux', 'Smolder', 'Senna'],
    counterReason: 'Reflektiert Autoattack-Schaden & erzwingt Taunt gegen AD-Hypercarries.',
    synergyReason: 'Zuverlässiger Pick-Engage für Burst-Mages & Scaling-ADCs.'
  },
  {
    id: 'LeeSin', name: 'Lee Sin', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'mobile', 'engage', 'knockup'],
    counters: ['Kindred', 'Karthus', 'Viego', 'Evelynn', 'Lillia', 'Kayn'],
    synergies: ['Yasuo', 'Renekton', 'LeBlanc', 'Ahri', 'Syndra', 'Lissandra'],
    counterReason: 'Starke Early-Invades & Dragon’s Rage-Kick gegen schwache Early-Jungler.',
    synergyReason: 'Ult-Kick dient direkt als Yasuo-Setup & sichert frühes Snowball-Tempo.'
  },
  {
    id: 'Viego', name: 'Viego', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'mobile', 'anti_tank'],
    counters: ['Graves', 'Sejuani', 'Amumu', 'Kayn', 'Karthus'],
    synergies: ['Nautilus', 'Leona', 'Ahri', 'Galio', 'Lissandra', 'Renekton'],
    counterReason: 'Hoher Sustained-DPS + %HP-Passive & unberechenbare Possession-Resets.',
    synergyReason: 'Braucht nur einen schnellen Pick durch CC-Teammates für den Fight-Reset.'
  },
  {
    id: 'Diana', name: 'Diana', roles: ['JUNGLE', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['assassin', 'engage', 'knockup', 'wombo', 'mobile'],
    counters: ['Katarina', 'Akali', 'Karthus', 'Ekko', 'Nocturne'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Amumu', 'Galio', 'Leona'],
    counterReason: 'Schneller Jungle-Clear & explosiver Teamfight-Pull.',
    synergyReason: 'Eines der stärksten Yasuo/Orianna-Combo-Setups im Spiel.'
  },
  {
    id: 'Wukong', name: 'Wukong', roles: ['JUNGLE', 'TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'engage', 'knockup', 'wombo', 'anti_ad'],
    counters: ['Viego', 'LeeSin', 'KhaZix', 'Riven', 'Jayce'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Ahri', 'Lulu'],
    counterReason: 'Hohe Rüstungspassive & Doppel-Knockup-Ult dominieren AD-Skirmishes.',
    synergyReason: 'Zwei AoE-Knockups in Folge perfekt für Yasuo & AoE-Mages.'
  },
  {
    id: 'Lillia', name: 'Lillia', roles: ['JUNGLE'], dmg: 'AP', blindSafe: false,
    tags: ['mobile', 'anti_tank', 'wombo', 'cc'],
    counters: ['Sion', 'Ornn', 'Chogath', 'Sejuani', 'Zac', 'Maokai', 'Rammus', 'DrMundo'],
    synergies: ['Yasuo', 'MissFortune', 'Jhin', 'Ornn', 'Malphite', 'Swain'],
    counterReason: 'True-Damage-Q & extreme Laufschnelligkeit kiten jeden Tank zu Tode.',
    synergyReason: 'Schlaf-Ult (R) bereitet kostenlose Teamfight-Wombos vor.'
  },
  {
    id: 'Vi', name: 'Vi', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'engage', 'knockup', 'anti_dash', 'cc'],
    counters: ['Zeri', 'Kalista', 'Ezreal', 'Vayne', 'Ahri', 'Katarina', 'Akali', 'MasterYi'],
    synergies: ['Ahri', 'Syndra', 'Yasuo', 'KaiSa', 'Galio', 'Viktor'],
    counterReason: 'Unaufhaltsame Point-and-Click-Ult sperrt mobile Hypercarries sicher fest.',
    synergyReason: 'Garantiert Burst-Mages & Kai’Sa einen freien Lock-On-Kill.'
  },
  {
    id: 'Nocturne', name: 'Nocturne', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['assassin', 'engage', 'spellshield'],
    counters: ['Jhin', 'MissFortune', 'Lux', 'Xerath', 'VelKoz', 'Karthus', 'Ashe', 'Caitlyn'],
    synergies: ['Orianna', 'Shen', 'Galio', 'TwistedFate', 'KaiSa', 'Neeko'],
    counterReason: 'Paranoia-Dive schaltet immobile Poke-Mages & ADCs isoliert aus.',
    synergyReason: 'Globale Paranoia + Orianna-Ball / Galio-Ult / Shen-Ult.'
  },
  {
    id: 'Graves', name: 'Graves', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'anti_ad', 'mobile'],
    counters: ['Kindred', 'Kayn', 'LeeSin', 'Rengar', 'Viego', 'Belveth'],
    synergies: ['Nautilus', 'Leona', 'TwistedFate', 'Lissandra', 'Renekton'],
    counterReason: 'Stackt Rüstung (E) und kontert Melee-AD-Jungler durch Invades.',
    synergyReason: 'Follow-up auf harte Lane-CC sichert schnelles Snowballing.'
  },

  // ======================== MIDDLE ========================
  {
    id: 'Vex', name: 'Vex', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['anti_dash', 'cc', 'engage', 'burst'],
    counters: ['Yasuo', 'Yone', 'Akali', 'Irelia', 'Katarina', 'Ahri', 'LeBlanc', 'Zed', 'Kalista', 'Sylas', 'Qiyana'],
    synergies: ['JarvanIV', 'Vi', 'Nocturne', 'Sejuani', 'Nautilus'],
    counterReason: 'Gloom-Passive bestraft jeden gegnerischen Dash mit Fear & Bonus-DMG.',
    synergyReason: 'Schneller Reset-Follow-up in aggressive Dive-Skirmishes.'
  },
  {
    id: 'Lissandra', name: 'Lissandra', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['anti_dash', 'cc', 'engage', 'peel', 'wombo'],
    counters: ['Yasuo', 'Yone', 'Akali', 'Zed', 'Fizz', 'Katarina', 'LeBlanc', 'Talon', 'Sylas'],
    synergies: ['Viego', 'Graves', 'LeeSin', 'JarvanIV', 'KaiSa', 'Jinx', 'MissFortune'],
    counterReason: 'Point-and-Click-Ult + Root (W) legen Assassinen komplett still.',
    synergyReason: 'Perfekter Engage/Lockdown für Jungler-Ganks & Teamfight-Resets.'
  },
  {
    id: 'Galio', name: 'Galio', roles: ['MIDDLE', 'UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'anti_ap', 'cc', 'peel', 'knockup', 'engage'],
    counters: ['Akali', 'Fizz', 'Katarina', 'LeBlanc', 'Sylas', 'Ahri', 'Diana', 'Ekko', 'Evelynn'],
    synergies: ['Camille', 'JarvanIV', 'Vi', 'Nocturne', 'Yasuo', 'KaiSa', 'Jinx'],
    counterReason: 'Magieschild + AoE-Taunt ersticken AP-Assassinen & AP-Comps.',
    synergyReason: 'Hero’s Entrance (R) dreht jeden Diver-Engage in ein Wombo.'
  },
  {
    id: 'Orianna', name: 'Orianna', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['wombo', 'peel', 'poke', 'cc'],
    counters: ['Syndra', 'Viktor', 'Ryze', 'Cassiopeia', 'Annie', 'Malzahar'],
    synergies: ['Malphite', 'JarvanIV', 'Diana', 'Wukong', 'Nocturne', 'Vi', 'Rengar', 'Zac', 'Camille'],
    counterReason: 'Sichere Blind-Pick-Lane mit starker Kontrolle & konstantem Teamfight-DPS.',
    synergyReason: 'Shockwave auf tauchenden Engage-Junglern gewinnt Teamfights sofort.'
  },
  {
    id: 'Malzahar', name: 'Malzahar', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['anti_dash', 'cc', 'spellshield', 'anti_tank'],
    counters: ['Zed', 'Yasuo', 'Akali', 'Fizz', 'Katarina', 'LeBlanc', 'Qiyana', 'Sylas', 'Vladimir'],
    synergies: ['Vi', 'JarvanIV', 'LeeSin', 'MissFortune', 'Caitlyn', 'Viego'],
    counterReason: 'Unterdrückung (R) erzwingt QSS und neutralisiert den gefährlichsten Carry.',
    synergyReason: 'Sicherer Waveclear & punktgenaues Gank-Setup für jeden Jungler.'
  },
  {
    id: 'Sylas', name: 'Sylas', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['bruiser', 'mobile', 'healer', 'cc'],
    counters: ['Malphite', 'Swain', 'Amumu', 'Chogath', 'Ornn', 'TwistedFate', 'Alistar', 'Ashe'],
    synergies: ['Sejuani', 'JarvanIV', 'Renekton', 'Nautilus', 'Leona'],
    counterReason: 'Stiehlt spielentscheidende Gegner-Ults (Malphite/Swain/Alistar) mit AP-Skalierung.',
    synergyReason: 'Gewinnt frühe Skirmishes mit hartem CC-Follow-up.'
  },
  {
    id: 'Yasuo', name: 'Yasuo', roles: ['MIDDLE', 'BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['mobile', 'hypercarry', 'wombo', 'knockup'],
    counters: ['Lux', 'Zoe', 'Ahri', 'Veigar', 'Syndra', 'Orianna', 'VelKoz', 'Xerath', 'AurelionSol'],
    synergies: ['Malphite', 'Diana', 'JarvanIV', 'Wukong', 'Alistar', 'Nautilus', 'Ornn', 'Gragas', 'Yone', 'Aatrox', 'LeeSin'],
    counterReason: 'Wind Wall (W) löscht gegnerische Skillshot-Ults & Projektile aus.',
    synergyReason: 'Verwandelt jeden Team-Knockup sofort in Last Breath (R).'
  },
  {
    id: 'Yone', name: 'Yone', roles: ['MIDDLE', 'TOP'], dmg: 'MIXED', blindSafe: false,
    tags: ['mobile', 'hypercarry', 'knockup', 'engage', 'wombo'],
    counters: ['Veigar', 'Lux', 'AurelionSol', 'Azir', 'Xerath', 'Viktor', 'Syndra'],
    synergies: ['Ornn', 'Malphite', 'Lillia', 'Sejuani', 'Orianna', 'MissFortune'],
    counterReason: 'E-Snapback + hoher Mixed-DPS strafen immobile Scaling-Mages.',
    synergyReason: 'Starker AoE-Knockup-Teamfight & konstante Side-Lane-Bedrohung.'
  },
  {
    id: 'Ahri', name: 'Ahri', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['mobile', 'cc', 'engage'],
    counters: ['VelKoz', 'Xerath', 'Syndra', 'TwistedFate', 'Viktor', 'Ziggs'],
    synergies: ['Vi', 'JarvanIV', 'LeeSin', 'Sejuani', 'Nocturne', 'Nautilus'],
    counterReason: 'Sichere Blind-Pick-Lane mit starker Mobilität & Pick-Potenzial.',
    synergyReason: 'Charm + Spirit Rush folgen mühelos auf Dive-Jungler.'
  },
  {
    id: 'Syndra', name: 'Syndra', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['poke', 'cc', 'stack', 'disengage'],
    counters: ['Azir', 'Viktor', 'Orianna', 'AurelionSol', 'Malzahar', 'TwistedFate'],
    synergies: ['LeeSin', 'JarvanIV', 'Vi', 'Sejuani', 'Nautilus', 'Leona'],
    counterReason: 'Hoher Lane-Druck + E-Stun-Disengage & 100-Splinter-Execute.',
    synergyReason: 'Starkes Pick-Setup durch Scatter the Weak über lange Distanz.'
  },
  {
    id: 'Viktor', name: 'Viktor', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['poke', 'stack', 'anti_tank', 'disengage'],
    counters: ['Azir', 'Ryze', 'Malzahar', 'Cassiopeia', 'Vex', 'Annie'],
    synergies: ['Ornn', 'Sejuani', 'JarvanIV', 'Nautilus', 'Braum', 'Sion'],
    counterReason: 'Beherrscht Kontrollzonen & skaliert mit E-Upgrade extrem sicher.',
    synergyReason: 'Mit stabiler Frontline fast unangreifbarer Late-Game-Control-Mage.'
  },
  {
    id: 'AurelionSol', name: 'Aurelion Sol', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['stack', 'anti_tank', 'wombo', 'poke'],
    counters: ['Malzahar', 'Ornn', 'Sion', 'Chogath', 'Galio', 'Viktor'],
    synergies: ['Amumu', 'JarvanIV', 'Ornn', 'Sejuani', 'Nautilus', 'Maokai'],
    counterReason: 'Zerreißt langsame Frontlines mit %Max-HP-Q und Stardust-Skalierung.',
    synergyReason: 'Harte Team-CC hält Gegner perfekt im E+R-Stardust-Zentrum.'
  },
  {
    id: 'Cassiopeia', name: 'Cassiopeia', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['anti_dash', 'anti_tank', 'hypercarry', 'cc'],
    counters: ['Yasuo', 'Yone', 'Irelia', 'Sylas', 'Katarina', 'Ryze', 'Sion', 'Chogath'],
    synergies: ['Amumu', 'Sejuani', 'Ornn', 'Sion', 'Lulu', 'Braum'],
    counterReason: 'Miasma (W) verbietet Dashes/Flash komplett & schmilzt Tanks mit E-Spam.',
    synergyReason: 'Hoher AP-DPS ergänzt AD-lastige Frontline-Comps ideal.'
  },
  {
    id: 'TwistedFate', name: 'Twisted Fate', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['cc', 'anti_dash', 'engage'],
    counters: ['Akali', 'Talon', 'Evelynn', 'Twitch', 'Rengar', 'Vayne'],
    synergies: ['Camille', 'Nocturne', 'Shen', 'JarvanIV', 'Pantheon', 'TahmKench'],
    counterReason: 'Deckt Unsichtbarkeit mit R auf & setzt garantierten Gold-Card-Stun.',
    synergyReason: 'Globale Destiny-Ult macht jede Side-Lane sofort zu einem 2v1.'
  },
  {
    id: 'Veigar', name: 'Veigar', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['stack', 'anti_dash', 'cc', 'wombo'],
    counters: ['Yasuo', 'Yone', 'Ahri', 'Azir', 'Ryze', 'Vex', 'Sylas'],
    synergies: ['JarvanIV', 'Amumu', 'Ornn', 'Sejuani', 'Sion', 'Braum'],
    counterReason: 'Event Horizon (E) sperrt mobile Gegner im Fight sicher ein.',
    synergyReason: 'Kombiniert extrem stark mit Jarvan/Amumu/Ornn-Engages.'
  },

  // ======================== BOTTOM ========================
  {
    id: 'Samira', name: 'Samira', roles: ['BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['hypercarry', 'mobile', 'wombo'],
    counters: ['Jinx', 'Smolder', 'Ezreal', 'KogMaw', 'Zeri', 'Yuumi', 'Sona', 'Soraka'],
    synergies: ['Nautilus', 'Leona', 'Rell', 'Alistar', 'Thresh', 'Blitzcrank', 'Amumu'],
    counterReason: 'Wind-Wall-W blockt Projektile & snowballed gegen fragile Scaling-Lanes.',
    synergyReason: 'Verlängert jeden All-In-CC-Engage sofort in eine Inferno-Ult (R).'
  },
  {
    id: 'KaiSa', name: "Kai'Sa", roles: ['BOTTOM'], dmg: 'MIXED', blindSafe: true,
    tags: ['hypercarry', 'mobile', 'anti_tank'],
    counters: ['Ezreal', 'Jinx', 'Sivir', 'Aphelios', 'Sion', 'Chogath'],
    synergies: ['Nautilus', 'Leona', 'Rell', 'Alistar', 'Thresh', 'Vi', 'Ornn', 'Malphite', 'Galio'],
    counterReason: 'Hoher Mixed-DPS & Assassinen-Dive auf isolierte Ziele.',
    synergyReason: 'Jeder Ally-CC stackt Plasma für sofortiges R-Follow-up.'
  },
  {
    id: 'Jinx', name: 'Jinx', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['hypercarry', 'anti_tank', 'poke'],
    counters: ['Sion', 'Ornn', 'Braum', 'Sivir', 'Aphelios', 'Xayah'],
    synergies: ['Lulu', 'Milio', 'Thresh', 'Braum', 'Nautilus', 'Ornn', 'Sion'],
    counterReason: 'Gewinnt spätes Teamfighting über Raketen-Reichweite & Get-Excited-Resets.',
    synergyReason: 'Einmal gepeelt oder mit Knockup eröffnet, räumt sie komplette Fights ab.'
  },
  {
    id: 'Caitlyn', name: 'Caitlyn', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['poke', 'disengage'],
    counters: ['Smolder', 'Vayne', 'KaiSa', 'Jinx', 'KogMaw', 'Zeri', 'Ezreal', 'Aphelios'],
    synergies: ['Lux', 'Morgana', 'Karma', 'Zyra', 'Bard', 'Nautilus'],
    counterReason: '650 Reichweite bestraft Short-Range- & Scaling-ADCs schon ab Level 1.',
    synergyReason: 'Jeder Root/Stun (Lux/Morgana) garantiert eine tödliche Headshot-Falle.'
  },
  {
    id: 'Xayah', name: 'Xayah', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['hypercarry', 'disengage', 'anti_dash', 'cc'],
    counters: ['KaiSa', 'Samira', 'Nautilus', 'Leona', 'Zed', 'Nocturne', 'Vi', 'Rengar', 'Rakan'],
    synergies: ['Rakan', 'Braum', 'Nautilus', 'Thresh', 'Milio', 'Lulu'],
    counterReason: 'Featherstorm (R) weicht Dive-Engages & Assassinen mühelos aus.',
    synergyReason: 'Unschlagbares Duo mit Rakan; sehr starker Self-Peel gegen Dive.'
  },
  {
    id: 'Ezreal', name: 'Ezreal', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['poke', 'mobile', 'disengage'],
    counters: ['Blitzcrank', 'Nautilus', 'Leona', 'Thresh', 'Ashe', 'Caitlyn', 'Pyke'],
    synergies: ['Karma', 'Bard', 'Yuumi', 'Braum', 'Lux', 'Nami'],
    counterReason: 'Arcane Shift (E) bricht Hooks & ermöglicht sicheres Farmen in Druck-Lanes.',
    synergyReason: 'Lässt Support frei roamen und dominiert Mid-Game-Poke-Fights.'
  },
  {
    id: 'Sivir', name: 'Sivir', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['spellshield', 'poke', 'disengage', 'hypercarry'],
    counters: ['Blitzcrank', 'Nautilus', 'Thresh', 'Pyke', 'Ashe', 'Jhin', 'Morgana', 'Caitlyn', 'Lux'],
    synergies: ['Yuumi', 'Lulu', 'Milio', 'Karma', 'Darius', 'Volibear', 'Sion'],
    counterReason: 'Spell Shield (E) schluckt Hooks/CC; endloser Waveclear neutralisiert Siege.',
    synergyReason: 'On The Hunt (R) gibt Juggernauts & Bruisern den perfekten Engage-Sprint.'
  },
  {
    id: 'MissFortune', name: 'Miss Fortune', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['wombo', 'poke'],
    counters: ['Jhin', 'Draven', 'Aphelios', 'Sivir', 'Ashe', 'Seraphine'],
    synergies: ['Amumu', 'JarvanIV', 'Malphite', 'Leona', 'Rell', 'Nautilus', 'Maokai', 'Orianna'],
    counterReason: 'Hoher Lane-Poke + spielentscheidende Bullet-Time-Ult in Engstellen.',
    synergyReason: 'Brutale Wombo-Combo mit jedem AoE-Stun oder Käfig.'
  },
  {
    id: 'Ashe', name: 'Ashe', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['cc', 'engage', 'poke', 'disengage'],
    counters: ['Draven', 'Lucian', 'Kalista', 'Vayne', 'Darius', 'Udyr'],
    synergies: ['Seraphine', 'Milio', 'Braum', 'Zyra', 'MissFortune', 'Nautilus'],
    counterReason: 'Permanenter Slow kitet Bruiser & Arrow (R) erzwingt picks über die Map.',
    synergyReason: 'Zuverlässige Lane-Priorität & weltweites Engage-Setup.'
  },
  {
    id: 'Draven', name: 'Draven', roles: ['BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['stack', 'hypercarry'],
    counters: ['Smolder', 'Vayne', 'Ezreal', 'KaiSa', 'Jinx', 'Sivir', 'Zeri', 'KogMaw'],
    synergies: ['Nautilus', 'Leona', 'Thresh', 'Blitzcrank', 'Pyke', 'Janna', 'Renata'],
    counterReason: 'Erdrückender Early-DMG gewinnt fast jede All-In-Botlane vor Minute 10.',
    synergyReason: 'Braucht frühen Engage/Hook für schnellen Adoration-Cash-In.'
  },
  {
    id: 'KogMaw', name: "Kog'Maw", roles: ['BOTTOM'], dmg: 'MIXED', blindSafe: false,
    tags: ['hypercarry', 'anti_tank'],
    counters: ['Sion', 'Ornn', 'Chogath', 'DrMundo', 'KSante', 'Malphite', 'Rammus'],
    synergies: ['Lulu', 'Milio', 'Braum', 'Janna', 'TahmKench', 'Zilean'],
    counterReason: 'Höchster Tank-Schredder-DPS im gesamten Spiel (Mixed %Max-HP-W).',
    synergyReason: 'Mit Lulu/Milio praktisch unaufhaltsame Protect-the-Carry-Wincondition.'
  },
  {
    id: 'Smolder', name: 'Smolder', roles: ['BOTTOM', 'MIDDLE'], dmg: 'MIXED', blindSafe: true,
    tags: ['stack', 'anti_tank', 'hypercarry', 'poke'],
    counters: ['Sion', 'Ornn', 'Chogath', 'DrMundo', 'Malphite', 'Sejuani'],
    synergies: ['Lulu', 'Milio', 'Braum', 'Nautilus', 'Ornn', 'Sion', 'Sejuani'],
    counterReason: '225 Stacks (True-Damage-Burn + Execute) schmelzen jede Tank-Frontline.',
    synergyReason: 'Liebt stabile Frontlines & Peel, um sicher 125/225 Stacks zu erreichen.'
  },
  {
    id: 'Varus', name: 'Varus', roles: ['BOTTOM'], dmg: 'MIXED', blindSafe: true,
    tags: ['poke', 'cc', 'anti_tank', 'engage'],
    counters: ['Draven', 'Lucian', 'Vayne', 'Sion', 'Ornn', 'Chogath', 'TahmKench'],
    synergies: ['Nautilus', 'Leona', 'Karma', 'Braum', 'Ashe', 'Lux'],
    counterReason: 'Flexibler On-Hit/Poke-Pick mit starkem Chain-of-Corruption-Lockdown.',
    synergyReason: 'Dominante Lane-Dominanz und verlässlicher Fight-Start.'
  },
  {
    id: 'Jhin', name: 'Jhin', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['poke', 'cc'],
    counters: ['Vayne', 'Ezreal', 'Smolder', 'Caitlyn', 'Ashe'],
    synergies: ['Nautilus', 'Leona', 'Xerath', 'Zyra', 'Morgana', 'Karma', 'Bard'],
    counterReason: 'Gutes Burst-Trading & langfristige Pick-W (Deadly Flourish).',
    synergyReason: 'Verwandelt jeden Poke-Treffer eines Verbündeten sofort in einen Root.'
  },

  // ======================== UTILITY (SUPPORT) ========================
  {
    id: 'Morgana', name: 'Morgana', roles: ['UTILITY'], dmg: 'AP', blindSafe: false,
    tags: ['spellshield', 'disengage', 'cc', 'anti_dash'],
    counters: ['Blitzcrank', 'Nautilus', 'Leona', 'Thresh', 'Alistar', 'Pyke', 'Amumu', 'Rell', 'Vi'],
    synergies: ['Caitlyn', 'Jhin', 'MissFortune', 'Varus', 'Ezreal'],
    counterReason: 'Black Shield (E) negiert Hooks & All-In-CC komplett.',
    synergyReason: '3-Sekunden-Bindung garantiert Caitlyn-Fallen & Jhin-W.'
  },
  {
    id: 'Braum', name: 'Braum', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'peel', 'disengage', 'cc', 'anti_ad'],
    counters: ['Nautilus', 'Leona', 'Blitzcrank', 'Ornn', 'MissFortune', 'Samira', 'Ezreal', 'Lucian', 'Caitlyn'],
    synergies: ['Lucian', 'Jinx', 'Smolder', 'KogMaw', 'Vayne', 'Xayah', 'Ashe', 'Kalista'],
    counterReason: 'Unbreakable (E) fängt Projektile & Ults ab und kontert All-In-Supports.',
    synergyReason: 'Concussive Blows + starker Peel für Hypercarries & Stack-ADCs.'
  },
  {
    id: 'Lulu', name: 'Lulu', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'peel', 'disengage', 'anti_dash', 'healer'],
    counters: ['Zed', 'Akali', 'Katarina', 'Kayn', 'Rengar', 'Viego', 'MasterYi', 'Yasuo', 'Yone', 'Leona', 'Samira'],
    synergies: ['KogMaw', 'Jinx', 'Vayne', 'Smolder', 'Twitch', 'KaiSa', 'Zeri', 'Xayah'],
    counterReason: 'Polymorph (W) + Wild Growth (R) schalten jeden Assassinen/Diver aus.',
    synergyReason: 'Beste Enchanter-Synergie im Spiel für Hypercarries & Stack-ADCs.'
  },
  {
    id: 'Milio', name: 'Milio', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'peel', 'disengage', 'healer'],
    counters: ['Ashe', 'Leona', 'Sejuani', 'Amumu', 'Morgana', 'Lissandra', 'Malzahar', 'Nautilus', 'Varus'],
    synergies: ['Jinx', 'KogMaw', 'Smolder', 'Caitlyn', 'Vayne', 'Lucian', 'Xayah'],
    counterReason: 'Breath of Life (R) cleant komplettes Team-CC & erhöht Carry-Reichweite.',
    synergyReason: 'Extra Reichweite + Cleanse machen Hypercarries unantastbar.'
  },
  {
    id: 'Janna', name: 'Janna', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'peel', 'disengage', 'anti_dash', 'knockup'],
    counters: ['Leona', 'Rell', 'Alistar', 'Zac', 'JarvanIV', 'LeeSin', 'Rengar', 'Camille', 'Kennen'],
    synergies: ['Draven', 'Jinx', 'Smolder', 'KogMaw', 'Vayne', 'Yasuo'],
    counterReason: 'Tornado (Q) + Monsoon (R) unterbrechen fast jeden Engage/Jump sofort.',
    synergyReason: 'AD-Schild stärkt Draven/Carries & Disengage schützt vor All-In.'
  },
  {
    id: 'Nautilus', name: 'Nautilus', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'hook', 'cc', 'anti_dash'],
    counters: ['Vayne', 'Kalista', 'Zeri', 'Katarina', 'Akali', 'Samira', 'Sona', 'Soraka', 'Yuumi'],
    synergies: ['Samira', 'KaiSa', 'Draven', 'Jhin', 'MissFortune', 'Smolder', 'Yasuo', 'Jinx'],
    counterReason: 'Mehr CC als fast jeder andere Champ — R stoppt mobile Ziele garantiert.',
    synergyReason: 'Traum-Partner für Samira, Kai’Sa, Draven und Yasuo.'
  },
  {
    id: 'Leona', name: 'Leona', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'cc', 'anti_ad'],
    counters: ['Sona', 'Soraka', 'Yuumi', 'Senna', 'Jinx', 'KogMaw', 'Smolder', 'Caitlyn'],
    synergies: ['Samira', 'KaiSa', 'MissFortune', 'Draven', 'Jhin', 'Yasuo', 'Diana'],
    counterReason: 'Starker Level-2/3-All-In zerreißt fragile Enchanter-Botlanes.',
    synergyReason: 'Unaufhörliche CC-Kette für All-In-ADCs und Wombo-Ults.'
  },
  {
    id: 'Thresh', name: 'Thresh', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'hook', 'peel', 'disengage', 'stack'],
    counters: ['Leona', 'Alistar', 'Rell', 'Zac', 'JarvanIV', 'LeeSin'],
    synergies: ['Jinx', 'Aphelios', 'Draven', 'Samira', 'KaiSa', 'Vayne', 'Senna'],
    counterReason: 'Flay (E) unterbricht Engage-Dashes & Laterne rettet gefangene Carries.',
    synergyReason: 'Perfekter Hybrid aus Pick-Engage & Save-Lantern für immobile ADCs.'
  },
  {
    id: 'Rakan', name: 'Rakan', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['engage', 'knockup', 'mobile', 'cc', 'wombo'],
    counters: ['Ashe', 'Jinx', 'Lux', 'Xerath', 'VelKoz', 'Zyra', 'Soraka'],
    synergies: ['Xayah', 'Yasuo', 'KaiSa', 'Samira', 'MissFortune', 'Orianna', 'Diana'],
    counterReason: 'Unberechenbare R+W-Reichweite fängt fragile Backlines sofort ab.',
    synergyReason: ' legendäres Duo mit Xayah & starker Engage für Yasuo/Kai’Sa.'
  },
  {
    id: 'Alistar', name: 'Alistar', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'peel', 'cc'],
    counters: ['Blitzcrank', 'Pyke', 'Nautilus', 'Leona', 'Thresh'],
    synergies: ['Yasuo', 'Samira', 'KaiSa', 'Jhin', 'MissFortune', 'Vayne'],
    counterReason: 'Steckt Hooks gern ein (R-Cleanse) & schleudert Engager mit W weg.',
    synergyReason: 'Freier AoE-Knockup für Yasuo, Samira und Kai’Sa.'
  },
  {
    id: 'Nami', name: 'Nami', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'healer', 'peel', 'poke', 'knockup', 'cc'],
    counters: ['Draven', 'Caitlyn', 'Zyra', 'Sona', 'Brand'],
    synergies: ['Lucian', 'Smolder', 'Jhin', 'Ezreal', 'Yasuo', 'MissFortune'],
    counterReason: 'Starker Lane-Sustain & Poke-Trades mit gutem Teamfight-Tidal-Wave.',
    synergyReason: 'E-Slow/DMG + Bubble ergänzen aggressive Burst-ADCs perfekt.'
  },
  {
    id: 'Renata', name: 'Renata Glasc', roles: ['UTILITY'], dmg: 'AP', blindSafe: false,
    tags: ['enchanter', 'peel', 'disengage', 'anti_ad', 'wombo'],
    counters: ['Belveth', 'MasterYi', 'Jinx', 'Yasuo', 'Yone', 'Samira', 'Viego', 'Draven', 'Tryndamere', 'Leona'],
    synergies: ['Kalista', 'Draven', 'Jinx', 'Samira', 'KogMaw'],
    counterReason: 'Hostile Takeover (R) lässt gegnerische AD-Carries das eigene Team töten.',
    synergyReason: 'Bailout (W) verwandelt All-In-Carries in unsterbliche Reset-Maschinen.'
  },
  {
    id: 'Karma', name: 'Karma', roles: ['UTILITY', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'poke', 'peel', 'disengage'],
    counters: ['Thresh', 'Braum', 'Yuumi', 'Sona', 'Soraka', 'Nautilus'],
    synergies: ['Ezreal', 'Caitlyn', 'Jhin', 'Varus', 'Darius', 'Sion', 'Aatrox'],
    counterReason: 'Sichere Blind-Pick-Lane mit starkem Level-1-Poke & Team-Speed-Schild.',
    synergyReason: 'Stärkt Poke-Botlanes & beschleunigt Melee-Bruiser in den Kampf.'
  },
  {
    id: 'Lux', name: 'Lux', roles: ['UTILITY', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['poke', 'cc', 'wombo'],
    counters: ['Brand', 'Zyra', 'Janna', 'Braum', 'Vex', 'Sona'],
    synergies: ['Caitlyn', 'Jhin', 'Ezreal', 'MissFortune', 'JarvanIV', 'Amumu'],
    counterReason: 'Hohe Reichweite gewinnt Poke-Lanes & sichert Objective-Vision.',
    synergyReason: 'Q-Root-Setup für Caitlyn-Fallen, Jhin-W & Jarvan-Combos.'
  }
];

const BY_KEY = new Map();
for (const c of DRAFT_ROSTER) {
  BY_KEY.set(normKey(c.id), c);
  BY_KEY.set(normKey(c.name), c);
}

function getChampionIconUrl(id, version = '16.22.1') {
  return `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${id}.png`;
}

function clampPct(score, maxRef = 60) {
  const norm = 65 + Math.round((Math.min(Math.max(0, score), maxRef) / Math.max(1, maxRef)) * 34);
  return Math.max(65, Math.min(99, norm));
}

function recommendDraftPicks({
  myRole = 'MIDDLE',
  allyChamps = [],
  enemyChamps = [],
  bannedChamps = [],
  ddragonVersion = '16.22.1'
} = {}) {
  const role = normalizeRole(myRole);
  const cleanAllies = (Array.isArray(allyChamps) ? allyChamps : []).filter(Boolean);
  const cleanEnemies = (Array.isArray(enemyChamps) ? enemyChamps : []).filter(Boolean);
  const cleanBans = (Array.isArray(bannedChamps) ? bannedChamps : []).filter(Boolean);

  const excludedKeys = new Set([
    ...cleanAllies.map(normKey),
    ...cleanEnemies.map(normKey),
    ...cleanBans.map(normKey)
  ]);

  const candidates = DRAFT_ROSTER.filter(
    (c) => c.roles.includes(role) && !excludedKeys.has(normKey(c.id)) && !excludedKeys.has(normKey(c.name))
  );

  const enemyKeys = cleanEnemies.map(normKey);
  const allyKeys = cleanAllies.map(normKey);
  const enemyObjs = enemyKeys.map((k) => BY_KEY.get(k)).filter(Boolean);
  const allyObjs = allyKeys.map((k) => BY_KEY.get(k)).filter(Boolean);

  // Enemy composition trait counts
  const enemyMobileCount = enemyObjs.filter((c) => c.tags.includes('mobile') || c.tags.includes('assassin')).length;
  const enemyTankCount = enemyObjs.filter((c) => c.tags.includes('tank')).length;
  const enemyAdCount = enemyObjs.filter((c) => c.dmg === 'AD').length;
  const enemyApCount = enemyObjs.filter((c) => c.dmg === 'AP').length;
  const enemyHasHookOrEngage = enemyObjs.some((c) => c.tags.includes('hook') || c.tags.includes('engage'));

  // Ally composition trait counts
  const allyAdCount = allyObjs.filter((c) => c.dmg === 'AD').length;
  const allyApCount = allyObjs.filter((c) => c.dmg === 'AP').length;
  const allyFrontlineCount = allyObjs.filter((c) => c.tags.includes('tank') || c.tags.includes('frontline')).length;
  const allyHasHyperOrStack = allyObjs.some((c) => c.tags.includes('hypercarry') || c.tags.includes('stack'));
  const allyHasKnockup = allyObjs.some((c) => c.tags.includes('knockup'));
  const allyHasYasuo = allyKeys.includes('yasuo');
  const allyHasEngage = allyObjs.some((c) => c.tags.includes('engage'));

  // Team balance warnings
  const teamWarnings = [];
  if (allyAdCount >= 2 && allyApCount === 0) {
    teamWarnings.push('⚠️ Bisher nur AD im Team — AP-Pick stark');
  } else if (allyApCount >= 2 && allyAdCount === 0) {
    teamWarnings.push('⚠️ Bisher nur AP im Team — AD-Pick stark');
  }
  if (cleanAllies.length >= 2 && allyFrontlineCount === 0) {
    teamWarnings.push('🛡️ Frontline / Engage fehlt im Team');
  }

  const modeCounter = cleanEnemies.length === 0 ? 'blind' : 'counter';
  const modeSynergy = cleanAllies.length === 0 ? 'blind' : 'synergy';

  // ---- COUNTER SCORING ----
  const counterScored = candidates.map((cand) => {
    let score = 0;
    const matchedEnemies = [];
    const traitNotes = [];

    if (modeCounter === 'blind') {
      if (cand.blindSafe) score += 25;
      score += cand.tags.includes('cc') ? 6 : 0;
      score += cand.tags.includes('disengage') || cand.tags.includes('mobile') ? 4 : 0;
    } else {
      const candCounterKeys = cand.counters.map(normKey);
      for (const eName of cleanEnemies) {
        if (candCounterKeys.includes(normKey(eName))) {
          score += 34;
          matchedEnemies.push(eName);
        }
      }
      if (enemyMobileCount >= 2 && (cand.tags.includes('anti_dash') || cand.tags.includes('cc'))) {
        score += 18;
        traitNotes.push('Stoppt Mobilität');
      }
      if (enemyTankCount >= 2 && cand.tags.includes('anti_tank')) {
        score += 20;
        traitNotes.push('Anti-Tank DPS');
      }
      if (enemyAdCount >= 2 && (cand.tags.includes('anti_ad') || cand.tags.includes('tank'))) {
        score += 16;
        traitNotes.push('Stark vs AD-Team');
      }
      if (enemyApCount >= 2 && cand.tags.includes('anti_ap')) {
        score += 16;
        traitNotes.push('Stark vs AP-Team');
      }
      if (enemyHasHookOrEngage && (cand.tags.includes('disengage') || cand.tags.includes('spellshield'))) {
        score += 18;
        traitNotes.push('Kontert Hooks/Engage');
      }
      if (cand.blindSafe) score += 3;
    }

    const badge = modeCounter === 'blind'
      ? 'Blind-Pick'
      : (matchedEnemies.length > 0 ? `vs ${matchedEnemies.slice(0, 2).join(', ')}` : (traitNotes[0] || 'Comp-Counter'));

    return {
      id: cand.id,
      name: cand.name,
      icon: getChampionIconUrl(cand.id, ddragonVersion),
      dmg: cand.dmg,
      score,
      matchPct: clampPct(score, modeCounter === 'blind' ? 36 : 58),
      badge,
      matchedEnemies,
      reason: modeCounter === 'blind'
        ? 'Sicherer Blind-Pick mit guter Lane-Stabilität.'
        : (matchedEnemies.length > 0 ? cand.counterReason : (traitNotes.length ? `${traitNotes.join(' • ')} — ${cand.counterReason}` : cand.counterReason))
    };
  });

  counterScored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  // ---- SYNERGY SCORING ----
  const synergyScored = candidates.map((cand) => {
    let score = 0;
    const matchedAllies = [];
    const traitNotes = [];

    if (modeSynergy === 'blind') {
      if (cand.blindSafe) score += 22;
      score += cand.tags.includes('cc') ? 6 : 0;
      score += cand.tags.includes('frontline') || cand.tags.includes('peel') ? 5 : 0;
    } else {
      const candSynKeys = cand.synergies.map(normKey);
      const candKey = normKey(cand.id);
      for (const aName of cleanAllies) {
        const aKey = normKey(aName);
        const aObj = BY_KEY.get(aKey);
        const symmetric = aObj && aObj.synergies.map(normKey).includes(candKey);
        if (candSynKeys.includes(aKey) || symmetric) {
          score += 32;
          matchedAllies.push(aName);
        }
      }
      if (allyAdCount >= 2 && allyApCount === 0 && cand.dmg === 'AP') {
        score += 18;
        traitNotes.push('AP-Balance');
      }
      if (allyApCount >= 2 && allyAdCount === 0 && cand.dmg === 'AD') {
        score += 16;
        traitNotes.push('AD-Balance');
      }
      if (cleanAllies.length >= 2 && allyFrontlineCount === 0 && (cand.tags.includes('tank') || cand.tags.includes('frontline') || cand.tags.includes('engage'))) {
        score += 15;
        traitNotes.push('Frontline/Engage');
      }
      if (allyHasHyperOrStack && (cand.tags.includes('peel') || cand.tags.includes('enchanter') || cand.tags.includes('frontline'))) {
        score += 16;
        traitNotes.push('Peel für Carry');
      }
      if (allyHasKnockup && (candKey === 'yasuo' || cand.tags.includes('wombo'))) {
        score += 16;
        traitNotes.push('Knockup-Wombo');
      }
      if (allyHasYasuo && cand.tags.includes('knockup')) {
        score += 24;
        traitNotes.push('Yasuo-Setup');
      }
      if (allyHasEngage && (cand.tags.includes('wombo') || cand.tags.includes('assassin') || cand.tags.includes('hypercarry'))) {
        score += 14;
        traitNotes.push('Engage-Follow-up');
      }
      if (cand.blindSafe) score += 2;
    }

    const badge = modeSynergy === 'blind'
      ? 'Flex-Pick'
      : (matchedAllies.length > 0 ? `mit ${matchedAllies.slice(0, 2).join(', ')}` : (traitNotes[0] || 'Team-Fit'));

    return {
      id: cand.id,
      name: cand.name,
      icon: getChampionIconUrl(cand.id, ddragonVersion),
      dmg: cand.dmg,
      score,
      matchPct: clampPct(score, modeSynergy === 'blind' ? 33 : 56),
      badge,
      matchedAllies,
      reason: modeSynergy === 'blind'
        ? 'Flexibler Pick, der zu fast jeder Team-Comp passt.'
        : (matchedAllies.length > 0 ? cand.synergyReason : (traitNotes.length ? `${traitNotes.join(' • ')} — ${cand.synergyReason}` : cand.synergyReason))
    };
  });

  synergyScored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  return {
    role,
    allyChamps: cleanAllies,
    enemyChamps: cleanEnemies,
    bannedChamps: cleanBans,
    modeCounter,
    modeSynergy,
    teamWarnings,
    topCounters: counterScored.slice(0, 3),
    topSynergies: synergyScored.slice(0, 3)
  };
}

function recommendDraftPicksForAllRoles({ allyChamps = [], enemyChamps = [], bannedChamps = [], ddragonVersion = '16.22.1' } = {}) {
  const out = {};
  for (const r of VALID_ROLES) {
    out[r] = recommendDraftPicks({ myRole: r, allyChamps, enemyChamps, bannedChamps, ddragonVersion });
  }
  return out;
}

module.exports = {
  VALID_ROLES,
  DRAFT_ROSTER,
  normalizeRole,
  recommendDraftPicks,
  recommendDraftPicksForAllRoles
};
