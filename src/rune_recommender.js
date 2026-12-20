/**
 * PoroMac Rune, Summoner Spell, Skill-Order & Counter/Ban Recommendation Engine
 * Zero external dependencies — valid Riot Season 15/16 Rune Style & Perk IDs.
 */

const SUMMONER_SPELLS = {
  4: { id: 4, key: 'SummonerFlash', name: 'Flash', cooldown: 300 },
  14: { id: 14, key: 'SummonerDot', name: 'Ignite', cooldown: 180 },
  12: { id: 12, key: 'SummonerTeleport', name: 'Teleport', cooldown: 300 },
  21: { id: 21, key: 'SummonerBarrier', name: 'Barrier', cooldown: 180 },
  7: { id: 7, key: 'SummonerHeal', name: 'Heal', cooldown: 240 },
  3: { id: 3, key: 'SummonerExhaust', name: 'Exhaust', cooldown: 210 },
  11: { id: 11, key: 'SummonerSmite', name: 'Smite', cooldown: 90 },
  6: { id: 6, key: 'SummonerHaste', name: 'Ghost', cooldown: 210 },
  1: { id: 1, key: 'SummonerBoost', name: 'Cleanse', cooldown: 210 }
};

const SPELL_BY_KEY = Object.fromEntries(
  Object.values(SUMMONER_SPELLS).map((s) => [s.key.toLowerCase(), s])
);

const SPELL_BY_NAME = Object.fromEntries(
  Object.values(SUMMONER_SPELLS).map((s) => [s.name.toLowerCase(), s])
);

// Riot Rune Tree IDs:
// Precision: 8000 | Domination: 8100 | Sorcery: 8200 | Inspiration: 8300 | Resolve: 8400
// Stat Shards:
// Adaptive Force: 5008 | Attack Speed: 5005 | Ability Haste: 5007
// Move Speed: 5010 | Health Scaling: 5001 | Health Flat: 5011 | Tenacity: 5013

const RUNE_ARCHETYPES = {
  ADC_PTA: {
    primaryStyleId: 8000,
    subStyleId: 8300,
    selectedPerkIds: [8005, 8009, 9103, 8017, 8345, 8304, 5005, 5008, 5001],
    keystoneName: 'Press the Attack',
    summary: 'Precision / Inspiration • Burst & Sustain'
  },
  ADC_LT: {
    primaryStyleId: 8000,
    subStyleId: 8300,
    selectedPerkIds: [8008, 9111, 9104, 8014, 8304, 8345, 5005, 5008, 5001],
    keystoneName: 'Lethal Tempo',
    summary: 'Precision / Inspiration • Hypercarry DPS'
  },
  ADC_FLEET: {
    primaryStyleId: 8000,
    subStyleId: 8300,
    selectedPerkIds: [8021, 8009, 9103, 8017, 8304, 8345, 5005, 5008, 5001],
    keystoneName: 'Fleet Footwork',
    summary: 'Precision / Inspiration • Safe Scaling Lane'
  },
  MAGE_ELEC: {
    primaryStyleId: 8100,
    subStyleId: 8200,
    selectedPerkIds: [8112, 8126, 8140, 8106, 8226, 8210, 5008, 5008, 5001],
    keystoneName: 'Electrocute',
    summary: 'Domination / Sorcery • All-In Burst'
  },
  MAGE_COMET: {
    primaryStyleId: 8200,
    subStyleId: 8300,
    selectedPerkIds: [8229, 8226, 8210, 8237, 8345, 8347, 5008, 5008, 5001],
    keystoneName: 'Arcane Comet',
    summary: 'Sorcery / Inspiration • Poke & Scaling'
  },
  MAGE_FS: {
    primaryStyleId: 8300,
    subStyleId: 8200,
    selectedPerkIds: [8369, 8304, 8345, 8347, 8226, 8210, 5008, 5008, 5001],
    keystoneName: 'First Strike',
    summary: 'Inspiration / Sorcery • Gold Spike Scaling'
  },
  BRUISER_CONQ: {
    primaryStyleId: 8000,
    subStyleId: 8400,
    selectedPerkIds: [8010, 9111, 9104, 8299, 8473, 8451, 5005, 5008, 5001],
    keystoneName: 'Conqueror',
    summary: 'Precision / Resolve • Extended Duels'
  },
  TANK_GRASP: {
    primaryStyleId: 8400,
    subStyleId: 8300,
    selectedPerkIds: [8437, 8446, 8444, 8451, 8345, 8410, 5007, 5001, 5001],
    keystoneName: 'Grasp of the Undying',
    summary: 'Resolve / Inspiration • Lane Sustain & Scaling'
  },
  JGL_CONQ: {
    primaryStyleId: 8000,
    subStyleId: 8300,
    selectedPerkIds: [8010, 9111, 9104, 8014, 8304, 8347, 5005, 5008, 5001],
    keystoneName: 'Conqueror',
    summary: 'Precision / Inspiration • Skirmish & Clear'
  },
  MELEE_LT_RESOLVE: {
    primaryStyleId: 8000,
    subStyleId: 8400,
    selectedPerkIds: [8008, 9101, 9104, 8299, 8444, 8451, 5005, 5008, 5001],
    keystoneName: 'Lethal Tempo',
    summary: 'Precision / Resolve • Attack Speed & Lane Sustain'
  },
  AP_BRUISER_CONQ: {
    primaryStyleId: 8000,
    subStyleId: 8400,
    selectedPerkIds: [8010, 8009, 9104, 8299, 8473, 8451, 5005, 5008, 5001],
    keystoneName: 'Conqueror',
    summary: 'Precision / Resolve • AP Skirmish & Extended Duels'
  },
  ASSASSIN_ELEC: {
    primaryStyleId: 8100,
    subStyleId: 8000,
    selectedPerkIds: [8112, 8143, 8140, 8135, 9111, 8014, 5008, 5008, 5001],
    keystoneName: 'Electrocute',
    summary: 'Domination / Precision • Burst Assassination'
  },
  SUP_AFTERSHOCK: {
    primaryStyleId: 8400,
    subStyleId: 8300,
    selectedPerkIds: [8439, 8463, 8473, 8242, 8345, 8304, 5007, 5011, 5001],
    keystoneName: 'Aftershock',
    summary: 'Resolve / Inspiration • Engage & Peel'
  },
  SUP_AERY: {
    primaryStyleId: 8200,
    subStyleId: 8400,
    selectedPerkIds: [8214, 8226, 8210, 8237, 8473, 8453, 5007, 5008, 5001],
    keystoneName: 'Summon Aery',
    summary: 'Sorcery / Resolve • Poke & Shielding'
  }
};

// 36 Curated Champion Presets (includes all 15 Stack Champions!)
const CHAMPION_PRESETS = {
  smolder: {
    name: 'Smolder',
    rune: { ...RUNE_ARCHETYPES.ADC_FLEET, summary: 'Fleet / Inspiration • Q-Stack Scaling' },
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Caitlyn', 'Draven', 'Lucian'],
    tips: 'Priorisiere 25/125/225 Stacks — Waves vor dem Trade mit Q+W vorbereiten.'
  },
  nasus: {
    name: 'Nasus',
    rune: { ...RUNE_ARCHETYPES.ADC_FLEET, subStyleId: 8400, selectedPerkIds: [8021, 9111, 9105, 8299, 8444, 8242, 5007, 5001, 5001], summary: 'Fleet / Resolve • Safe Q-Stacking' },
    spells: [6, 12],
    skillOrder: 'Q > W > E',
    bans: ['Darius', 'Jax', 'Aatrox'],
    tips: 'Erste 6 Minuten nur sicher Q stacken; Level 6 + Sheen ist dein erster Kill-Spike.'
  },
  veigar: {
    name: 'Veigar',
    rune: RUNE_ARCHETYPES.MAGE_FS,
    spells: [4, 12],
    skillOrder: 'Q > W > E',
    bans: ['Katarina', 'Fizz', 'Zed'],
    tips: 'Letzthitte zwei Minions mit einem Q und trade kurz für gratis Phenomenal Evil AP.'
  },
  aurelionsol: {
    name: 'Aurelion Sol',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Fizz', 'Zed', 'Kassadin'],
    tips: 'Nutze E auf low-HP Waves für schnellen Stardust-Aufbau und roame ab Level 6.'
  },
  senna: {
    name: 'Senna',
    rune: { primaryStyleId: 8000, subStyleId: 8400, selectedPerkIds: [8021, 8009, 9104, 8017, 8473, 8453, 5005, 5008, 5011], keystoneName: 'Fleet Footwork', summary: 'Precision / Resolve • Seelen-Poke & Sustain' },
    spells: [4, 7],
    skillOrder: 'Q > W > E',
    bans: ['Nautilus', 'Blitzcrank', 'Pyke'],
    tips: 'Halte Abstand, poke für Auto+Q Seelen-Procs und vermeide All-In Hook-Lanes.'
  },
  sion: {
    name: 'Sion',
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [4, 12],
    skillOrder: 'Q > W > E',
    bans: ['Darius', 'Fiora', 'Vayne'],
    tips: 'W früh aktivieren, Waves sauber durchfarmen für Bonus-HP und Ult-Sidelines pushen.'
  },
  chogath: {
    name: "Cho'Gath",
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Vayne', 'Fiora', 'Darius'],
    tips: 'Erste 6 Feast-Stacks auf Minions holen, sobald R frei ist, um Tempo aufzubauen.'
  },
  kindred: {
    name: 'Kindred',
    rune: RUNE_ARCHETYPES.ADC_PTA,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Lee Sin', 'Graves', 'Kha\'Zix'],
    tips: 'Tracke den Gegner-Jungler für frühe River-Scuttle-Marks (Ziel: 4 Marks vor 12m).'
  },
  thresh: {
    name: 'Thresh',
    rune: RUNE_ARCHETYPES.SUP_AFTERSHOCK,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Morgana', 'Zyra', 'Braum'],
    tips: 'Sammle Seelen mit Laterne (W) in sicheren Trades und spiele für Level-2-All-In.'
  },
  swain: {
    name: 'Swain',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 6],
    skillOrder: 'Q > E > W',
    bans: ['Sylas', 'Cassiopeia', 'Viktor'],
    tips: 'E-Hits maximieren für Seelen & Max-HP; mit Ult im Teamfight die Backline zonen.'
  },
  bard: {
    name: 'Bard',
    rune: { ...RUNE_ARCHETYPES.SUP_AERY, primaryStyleId: 8100, selectedPerkIds: [8112, 8126, 8140, 8105, 8473, 8242, 5005, 5008, 5001], keystoneName: 'Electrocute', summary: 'Domination / Resolve • Roam & Chimes' },
    spells: [4, 14],
    skillOrder: 'Q > W > E',
    bans: ['Blitzcrank', 'Leona', 'Nautilus'],
    tips: 'Chimes beim Roamen einsammeln (15/35/65 Meilensteine), wenn deine Wave crashed.'
  },
  belveth: {
    name: "Bel'Veth",
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > E > W',
    bans: ['Rammus', 'Jax', 'Poppy'],
    tips: 'Spiele hart um Voidgrubs & Herald — True Form gibt massiven Tower-Snowball.'
  },
  syndra: {
    name: 'Syndra',
    rune: RUNE_ARCHETYPES.MAGE_FS,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Fizz', 'Zed', 'Ekko'],
    tips: 'Erreiche 40 Splinters für Doppel-Q und 100 Splinters für den R-Execute-Spike.'
  },
  viktor: {
    name: 'Viktor',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'E > Q > W',
    bans: ['Kassadin', 'Sylas', 'Zed'],
    tips: 'E-Upgrade (100 Hex Fragments) priorisieren für sofortigen 1-Spell-Waveclear.'
  },
  draven: {
    name: 'Draven',
    rune: RUNE_ARCHETYPES.ADC_PTA,
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Samira', 'Nilah', 'Braum'],
    tips: 'Äxte konsequent fangen und bei hohem Adoration-Stack auf sicheren Cash-In spielen.'
  },
  ahri: {
    name: 'Ahri',
    rune: RUNE_ARCHETYPES.MAGE_ELEC,
    spells: [4, 14],
    skillOrder: 'Q > W > E',
    bans: ['Yasuo', 'Zed', 'Kassadin'],
    tips: 'Mit Ult-Resets nach Picks auf Side-Lanes sneaken und Charms aus dem Fog setzen.'
  },
  lux: {
    name: 'Lux',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 21],
    skillOrder: 'E > Q > W',
    bans: ['Zed', 'Fizz', 'Blitzcrank'],
    tips: 'Wave mit E+R kontrollieren und Q für Counter-Engage aufbewahren.'
  },
  jinx: {
    name: 'Jinx',
    rune: RUNE_ARCHETYPES.ADC_LT,
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Draven', 'Caitlyn', 'Nautilus'],
    tips: 'Überleben bis zum ersten Passive-Reset — Teamfights drehen über Raketen-Range.'
  },
  caitlyn: {
    name: 'Caitlyn',
    rune: RUNE_ARCHETYPES.ADC_FLEET,
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Draven', 'Samira', 'Jhin'],
    tips: 'Lane mit 650 Range dominieren, Platten sichern und Fallen hinter den Tower legen.'
  },
  kaisa: {
    name: "Kai'Sa",
    rune: RUNE_ARCHETYPES.ADC_LT,
    spells: [4, 21],
    skillOrder: 'Q > E > W',
    bans: ['Draven', 'Caitlyn', 'Ashe'],
    tips: 'Q-Upgrade früh anpeilen und Ult geduldig für Backline-Cleanups oder Peel nutzen.'
  },
  ezreal: {
    name: 'Ezreal',
    rune: RUNE_ARCHETYPES.ADC_PTA,
    spells: [4, 21],
    skillOrder: 'Q > E > W',
    bans: ['Draven', 'Vayne', 'Sivir'],
    tips: 'Passive zwischen Qs per Autoattacks oben halten für maximalen Midgame-DPS.'
  },
  yasuo: {
    name: 'Yasuo',
    rune: RUNE_ARCHETYPES.MELEE_LT_RESOLVE,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Renekton', 'Pantheon', 'Vex'],
    tips: 'Wave nahe am eigenen Tower halten und Wind Wall (W) für Key-CC aufsparen.'
  },
  yone: {
    name: 'Yone',
    rune: RUNE_ARCHETYPES.MELEE_LT_RESOLVE,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Renekton', 'Akali', 'Pantheon'],
    tips: 'Berserker\'s Greaves früh rushen; E-Trades mit Q3 vorbereiten und Side-Lanes pushen.'
  },
  gwen: {
    name: 'Gwen',
    rune: RUNE_ARCHETYPES.AP_BRUISER_CONQ,
    spells: [12, 6],
    skillOrder: 'Q > E > W',
    bans: ['Jax', 'Fiora', 'Tryndamere'],
    tips: 'Q immer mit 4 Stacks im Center landen; W für gegnerische Key-Abilities aufsparen.'
  },
  aatrox: {
    name: 'Aatrox',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Irelia', 'Fiora', 'Malphite'],
    tips: 'Q-Sweetspots mit E repositionieren; Level 9 Q-Max ist dein stärkster Midgame-Spike.'
  },
  irelia: {
    name: 'Irelia',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Jax', 'Warwick', 'Sett'],
    tips: 'Passive auf 4 Stacks aufbauen bevor du all-inst; Blade of the Ruined King ist dein Mega-Spike.'
  },
  jax: {
    name: 'Jax',
    rune: RUNE_ARCHETYPES.MELEE_LT_RESOLVE,
    spells: [4, 12],
    skillOrder: 'W > E > Q',
    bans: ['Malphite', 'Gragas', 'Garen'],
    tips: 'Counter Strike (E) gezielt gegen Autoattack-Trades einsetzen; ab 2 Items Side-Lane dominieren.'
  },
  fiora: {
    name: 'Fiora',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Malphite', 'Poppy', 'Jax'],
    tips: 'Vitals mit Q+E proccen und Riposte (W) strikt für Hard-CC oder Burst-Spikes halten.'
  },
  camille: {
    name: 'Camille',
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [12, 14],
    skillOrder: 'Q > E > W',
    bans: ['Jax', 'Renekton', 'Darius'],
    tips: 'Passive-Schild + Grasp für kurze Trades nutzen; ab Trinity Force Side-Lane-Picks forcieren.'
  },
  riven: {
    name: 'Riven',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Renekton', 'Poppy', 'Malphite'],
    tips: 'Fast-Q Combo sauber cancelln und Level-6-All-In-Fenster mit Ignite nutzen.'
  },
  mordekaiser: {
    name: 'Mordekaiser',
    rune: RUNE_ARCHETYPES.AP_BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Fiora', 'Vayne', 'Gangplank'],
    tips: 'Isolierte Qs treffen und im Teamfight den gegnerischen Jungler oder Carry in die Ult isolieren.'
  },
  sett: {
    name: 'Sett',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > W > E',
    bans: ['Vayne', 'Jax', 'Volibear'],
    tips: 'E-Stun direkt vor voll aufgeladenem W-True-Damage-Center einsetzen.'
  },
  renekton: {
    name: 'Renekton',
    rune: { ...RUNE_ARCHETYPES.BRUISER_CONQ, selectedPerkIds: [8005, 9111, 9104, 8299, 8473, 8451, 5005, 5008, 5001], keystoneName: 'Press the Attack', summary: 'Precision / Resolve • Early Burst & Lane Bully' },
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Illaoi', 'Quinn', 'Jax'],
    tips: '50 Fury vor Trades aufbauen; Empowered W bricht gegnerische Schilde sofort.'
  },
  sylas: {
    name: 'Sylas',
    rune: { ...RUNE_ARCHETYPES.AP_BRUISER_CONQ, selectedPerkIds: [8010, 8009, 9105, 8299, 8444, 8451, 5007, 5008, 5001], summary: 'Precision / Resolve • Skirmish & Sustain' },
    spells: [4, 12],
    skillOrder: 'W > E > Q',
    bans: ['Cassiopeia', 'Vex', 'Heimerdinger'],
    tips: 'W-Heal erst bei niedriger HP ziehen; gegnerische Teamfight-Ults für Objectives klauen.'
  },
  katarina: {
    name: 'Katarina',
    rune: RUNE_ARCHETYPES.AP_BRUISER_CONQ,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Diana', 'Vex', 'Kassadin'],
    tips: 'Frühe River-Skirmishes mit deinem Jungler spielen — 1 Reset dreht jeden Fight.'
  },
  nautilus: {
    name: 'Nautilus',
    rune: RUNE_ARCHETYPES.SUP_AFTERSHOCK,
    spells: [4, 14],
    skillOrder: 'Q > W > E',
    bans: ['Morgana', 'Braum', 'Taric'],
    tips: 'Level-2-All-In forcieren; Ult auf immobile Carries ist garantierter Engage.'
  },
  leona: {
    name: 'Leona',
    rune: RUNE_ARCHETYPES.SUP_AFTERSHOCK,
    spells: [4, 14],
    skillOrder: 'W > E > Q',
    bans: ['Morgana', 'Janna', 'Thresh'],
    tips: 'W vor dem E-Engage aktivieren und CC sauber chainen (E → Q → R).'
  },
  lulu: {
    name: 'Lulu',
    rune: RUNE_ARCHETYPES.SUP_AERY,
    spells: [4, 3],
    skillOrder: 'E > W > Q',
    bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
    tips: 'Polymorph (W) strikt für gegnerische Assassins/Diver im Teamfight aufbewahren.'
  },
  karma: {
    name: 'Karma',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
    tips: 'Mantra-Q Level 1 für sofortige Lane-Prio; im Teamfight Mantra-E für komplettes Team-Shielding.'
  },
  nami: {
    name: 'Nami',
    rune: RUNE_ARCHETYPES.SUP_AERY,
    spells: [4, 14],
    skillOrder: 'W > E > Q',
    bans: ['Blitzcrank', 'Nautilus', 'Pyke'],
    tips: 'E auf deinen ADC (oder dich selbst) vor dem Trade für Slow → einfaches Q-Bubble-Followup.'
  },
  zed: {
    name: 'Zed',
    rune: RUNE_ARCHETYPES.ASSASSIN_ELEC,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Malzahar', 'Lissandra', 'Vex'],
    tips: 'Energie managen, mit W-E-Q poken und bei Level 6 den Flash des Gegners pingen.'
  },
  akali: {
    name: 'Akali',
    rune: RUNE_ARCHETYPES.MAGE_ELEC,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Vex', 'Galio', 'Malzahar'],
    tips: 'Bis Level 6 sicher farmen; Shroud (W) für Energie-Reset in langen Trades nutzen.'
  },
  leesin: {
    name: 'Lee Sin',
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Poppy', 'Graves', 'Elise'],
    tips: 'Frühen Tempovorteil über Level-3-Ganks und Insec-Flankes auf Carries nutzen.'
  },
  viego: {
    name: 'Viego',
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Rammus', 'Poppy', 'Nocturne'],
    tips: 'Resets über gegnerische Seelen im Teamfight sind dein größter Carry-Hebel.'
  },
  kayn: {
    name: 'Kayn',
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Poppy', 'Graves', 'Kindred'],
    tips: 'Form früh erzwingen: Rhaast vs Bruiser/Tanks, Shadow Assassin vs Squishies.'
  },
  darius: {
    name: 'Darius',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 6],
    skillOrder: 'Q > E > W',
    bans: ['Vayne', 'Quinn', 'Yorick'],
    tips: 'Mit Ghost+Wave-Freeze den Gegner über die komplette Lane verfolgen.'
  },
  garen: {
    name: 'Garen',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 14],
    skillOrder: 'E > Q > W',
    bans: ['Vayne', 'Camille', 'Kayle'],
    tips: 'Kurze Q+E Trades spielen und mit Passive regenieren; Flash+Q+E+R Execute suchen.'
  },
  volibear: {
    name: 'Volibear',
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [4, 12],
    skillOrder: 'W > E > Q',
    bans: ['Jax', 'Vayne', 'Teemo'],
    tips: 'Tower-Dives mit Ult (Ohmwrecker-Effekt) zusammen mit deinem Jungler erzwingen.'
  },
  kogmaw: {
    name: "Kog'Maw",
    rune: RUNE_ARCHETYPES.ADC_LT,
    spells: [4, 21],
    skillOrder: 'W > Q > E',
    bans: ['Draven', 'Blitzcrank', 'Tristana'],
    tips: 'Positioning ist alles — spiele nur aggressiv, solange dein W aktiv ist.'
  },
  zoe: {
    name: 'Zoe',
    rune: RUNE_ARCHETYPES.MAGE_ELEC,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Yasuo', 'Naafiri', 'Fizz'],
    tips: 'Bubbles über Wände vor Objective-Spawns werfen für Picks vor Drache/Baron.'
  },
  seraphine: {
    name: 'Seraphine',
    rune: RUNE_ARCHETYPES.SUP_AERY,
    spells: [4, 7],
    skillOrder: 'Q > E > W',
    bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
    tips: 'Echo-W in Teamfights für massiven Schild & Heilung; Ult über Verbündete verlängern.'
  },
  gangplank: {
    name: 'Gangplank',
    rune: RUNE_ARCHETYPES.MAGE_FS,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Irelia', 'Akshan', 'Riven'],
    tips: 'Fässer sicher in Büschen/auf Max-Range platzieren; Ult global für Assists nutzen.'
  },
  mel: {
    name: 'Mel',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Zed', 'Fizz', 'Yasuo'],
    tips: 'Reflektionsschild (W) strikt für gegnerische Key-CC oder Execute-Ults aufbewahren.'
  }
};

function normKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getSpellById(id) {
  return SUMMONER_SPELLS[Number(id)] || null;
}

const SPELL_LOCALE_ALIASES = [
  ['teleportupgrade', 12],
  ['unleashed teleport', 12],
  ['entfesselte teleportation', 12],
  ['teleportation', 12],
  ['teleport', 12],
  ['blitz', 4],
  ['flash', 4],
  ['entzund', 14],
  ['ignite', 14],
  ['summonerdot', 14],
  ['erschopf', 3],
  ['exhaust', 3],
  ['barriere', 21],
  ['barrier', 21],
  ['heilen', 7],
  ['heal', 7],
  ['lauter', 1],
  ['cleanse', 1],
  ['summonerboost', 1],
  ['geist', 6],
  ['ghost', 6],
  ['summonerhaste', 6],
  ['zerschmett', 11],
  ['smite', 11],
  ['summonersmite', 11],
  ['avatar', 11]
];

function normalizeSpellLookup(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function getSpellByRawName(raw) {
  if (!raw) return null;
  const s = normalizeSpellLookup(raw);
  if (!s) return null;
  if (SPELL_BY_NAME[s]) return SPELL_BY_NAME[s];
  if (SPELL_BY_KEY[s]) return SPELL_BY_KEY[s];
  for (const sp of Object.values(SUMMONER_SPELLS)) {
    if (s.includes(sp.key.toLowerCase())) return sp;
  }
  for (const [needle, id] of SPELL_LOCALE_ALIASES) {
    if (s.includes(needle)) return SUMMONER_SPELLS[id] || null;
  }
  for (const sp of Object.values(SUMMONER_SPELLS)) {
    if (s.includes(sp.name.toLowerCase())) return sp;
  }
  return null;
}

function getFallbackPresetByRole(championName, role) {
  const r = String(role || 'MIDDLE').toUpperCase();
  if (r === 'BOTTOM') {
    return {
      rune: RUNE_ARCHETYPES.ADC_PTA,
      spells: [4, 21],
      skillOrder: 'Q > W > E',
      bans: ['Draven', 'Caitlyn', 'Nautilus'],
      tips: 'Fokus auf Farm (7.5+ CS/m), Wave-Kontrolle und sichere Positionierung im Fight.'
    };
  }
  if (r === 'JUNGLE') {
    return {
      rune: RUNE_ARCHETYPES.JGL_CONQ,
      spells: [4, 11],
      skillOrder: 'Q > E > W',
      bans: ['Lee Sin', 'Poppy', 'Graves'],
      tips: 'Ersten Clear sauber timen, Scuttle & Voidgrubs priorisieren.'
    };
  }
  if (r === 'TOP') {
    return {
      rune: RUNE_ARCHETYPES.BRUISER_CONQ,
      spells: [4, 12],
      skillOrder: 'Q > E > W',
      bans: ['Darius', 'Vayne', 'Fiora'],
      tips: 'Wave-Management beachten und TP für Objective-Fights offenhalten.'
    };
  }
  if (r === 'UTILITY') {
    return {
      rune: RUNE_ARCHETYPES.SUP_AERY,
      spells: [4, 14],
      skillOrder: 'Q > W > E',
      bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
      tips: 'Vision vor Drake/Baron rechtzeitig aufbauen und mit dem Jungler roamen.'
    };
  }
  return {
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Zed', 'Fizz', 'Yasuo'],
    tips: 'Push-and-Roam Fenster nutzen und Jungle-Vision in der River-Hälfte setzen.'
  };
}

function getChampionBuildPreset(championName, role = 'MIDDLE') {
  const cleanName = String(championName || 'Champion').trim() || 'Champion';
  const key = normKey(cleanName);
  const curated = CHAMPION_PRESETS[key];
  const base = curated || getFallbackPresetByRole(cleanName, role);
  const spell1 = SUMMONER_SPELLS[base.spells[0]] || SUMMONER_SPELLS[4];
  const spell2 = SUMMONER_SPELLS[base.spells[1]] || SUMMONER_SPELLS[12];

  return {
    championName: curated ? curated.name : cleanName,
    role: String(role || 'MIDDLE').toUpperCase(),
    curated: Boolean(curated),
    runePage: {
      name: `PoroMac: ${curated ? curated.name : cleanName}`,
      primaryStyleId: base.rune.primaryStyleId,
      subStyleId: base.rune.subStyleId,
      selectedPerkIds: [...base.rune.selectedPerkIds],
      current: true
    },
    keystoneName: base.rune.keystoneName,
    summary: base.rune.summary,
    spells: [spell1.id, spell2.id],
    spellNames: [spell1.name, spell2.name],
    spellKeys: [spell1.key, spell2.key],
    skillOrder: base.skillOrder,
    bans: [...base.bans],
    tips: base.tips
  };
}

const HEAVY_HEALERS = new Set(['soraka', 'yuumi', 'vladimir', 'aatrox', 'warwick', 'drMundo', 'drmundo', 'sylas', 'swain', 'briar', 'fiora', 'irelia', 'zac', 'nunu']);
const HEAVY_TANKS = new Set(['ornn', 'sion', 'malphite', 'chogath', 'sejuani', 'zac', 'ksante', 'maokai', 'rammus', 'tahmkench', 'mundo', 'drmundo', 'nautilus', 'leona']);
const HARD_CC_CHAMPS = new Set(['nautilus', 'leona', 'morgana', 'lissandra', 'malzahar', 'ashe', 'varus', 'blitzcrank', 'thresh', 'amumu', 'sejuani', 'tf', 'twistedfate']);

function getCounterAndBanAdvice({ myChampName, myRole = 'MIDDLE', enemyTeamChamps = [], userTopChampions = [] } = {}) {
  const preset = getChampionBuildPreset(myChampName, myRole);
  const suggestedBans = [...preset.bans];
  const teamCompNotes = [];
  const laneTips = [preset.tips];

  // Add bans from user's top champion pool if not already listed
  for (const tc of userTopChampions || []) {
    const tcName = typeof tc === 'string' ? tc : tc?.name;
    if (!tcName || normKey(tcName) === normKey(myChampName)) continue;
    const p = CHAMPION_PRESETS[normKey(tcName)];
    if (p) {
      for (const b of p.bans) {
        if (!suggestedBans.includes(b) && suggestedBans.length < 5) {
          suggestedBans.push(b);
        }
      }
    }
  }

  const enemyKeys = (enemyTeamChamps || []).map(normKey).filter(Boolean);
  if (enemyKeys.length > 0) {
    const healers = enemyTeamChamps.filter((c) => HEAVY_HEALERS.has(normKey(c)));
    const tanks = enemyTeamChamps.filter((c) => HEAVY_TANKS.has(normKey(c)));
    const cc = enemyTeamChamps.filter((c) => HARD_CC_CHAMPS.has(normKey(c)));

    if (healers.length >= 1) {
      teamCompNotes.push(`Anti-Heal empfohlen (vs ${healers.slice(0, 2).join(', ')})`);
    }
    if (tanks.length >= 2) {
      teamCompNotes.push(`Frühe % Pen / Anti-Tank einplanen (${tanks.length} Tanks)`);
    }
    if (cc.length >= 2) {
      teamCompNotes.push(`Tenacity / Mercs / Cleanse stark (viel CC: ${cc.slice(0, 2).join(', ')})`);
    }
  }

  return {
    suggestedBans,
    laneTips,
    teamCompNotes
  };
}

module.exports = {
  SUMMONER_SPELLS,
  getSpellById,
  getSpellByRawName,
  getChampionBuildPreset,
  getCounterAndBanAdvice
};
