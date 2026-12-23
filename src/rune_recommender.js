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
    tips: 'Prioritize 25/125/225 stacks — prep waves with Q+W before trading.'
  },
  nasus: {
    name: 'Nasus',
    rune: { ...RUNE_ARCHETYPES.ADC_FLEET, subStyleId: 8400, selectedPerkIds: [8021, 9111, 9105, 8299, 8444, 8242, 5007, 5001, 5001], summary: 'Fleet / Resolve • Safe Q-Stacking' },
    spells: [6, 12],
    skillOrder: 'Q > W > E',
    bans: ['Darius', 'Jax', 'Aatrox'],
    tips: 'Play safely for Q stacks during the first 6 minutes; Level 6 + Sheen is your first kill spike.'
  },
  veigar: {
    name: 'Veigar',
    rune: RUNE_ARCHETYPES.MAGE_FS,
    spells: [4, 12],
    skillOrder: 'Q > W > E',
    bans: ['Katarina', 'Fizz', 'Zed'],
    tips: 'Last-hit two minions with one Q and take short trades for free Phenomenal Evil AP.'
  },
  aurelionsol: {
    name: 'Aurelion Sol',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Fizz', 'Zed', 'Kassadin'],
    tips: 'Drop E on low-HP waves for fast Stardust stacking and look to roam at Level 6.'
  },
  senna: {
    name: 'Senna',
    rune: { primaryStyleId: 8000, subStyleId: 8400, selectedPerkIds: [8021, 8009, 9104, 8017, 8473, 8453, 5005, 5008, 5011], keystoneName: 'Fleet Footwork', summary: 'Precision / Resolve • Soul Poke & Sustain' },
    spells: [4, 7],
    skillOrder: 'Q > W > E',
    bans: ['Nautilus', 'Blitzcrank', 'Pyke'],
    tips: 'Keep spacing, poke with Auto+Q for soul procs, and avoid hook all-in lanes.'
  },
  sion: {
    name: 'Sion',
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [4, 12],
    skillOrder: 'Q > W > E',
    bans: ['Darius', 'Fiora', 'Vayne'],
    tips: 'Activate W early, clear waves cleanly for bonus HP, and pressure sidelanes with ult.'
  },
  chogath: {
    name: "Cho'Gath",
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Vayne', 'Fiora', 'Darius'],
    tips: 'Grab your first 6 Feast stacks on minions off cooldown to accelerate scaling.'
  },
  kindred: {
    name: 'Kindred',
    rune: RUNE_ARCHETYPES.ADC_PTA,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Lee Sin', 'Graves', 'Kha\'Zix'],
    tips: 'Track the enemy jungler for early river Scuttle marks (goal: 4 marks before 12m).'
  },
  thresh: {
    name: 'Thresh',
    rune: RUNE_ARCHETYPES.SUP_AFTERSHOCK,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Morgana', 'Zyra', 'Braum'],
    tips: 'Collect souls with lantern (W) during safe trades and play for Level 2 all-in.'
  },
  swain: {
    name: 'Swain',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 6],
    skillOrder: 'Q > E > W',
    bans: ['Sylas', 'Cassiopeia', 'Viktor'],
    tips: 'Maximize E hits for souls & max HP; zone the enemy backline with your ult in teamfights.'
  },
  bard: {
    name: 'Bard',
    rune: { ...RUNE_ARCHETYPES.SUP_AERY, primaryStyleId: 8100, selectedPerkIds: [8112, 8126, 8140, 8105, 8473, 8242, 5005, 5008, 5001], keystoneName: 'Electrocute', summary: 'Domination / Resolve • Roam & Chimes' },
    spells: [4, 14],
    skillOrder: 'Q > W > E',
    bans: ['Blitzcrank', 'Leona', 'Nautilus'],
    tips: 'Collect chimes while roaming (15/35/65 milestones) once your wave crashes.'
  },
  belveth: {
    name: "Bel'Veth",
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > E > W',
    bans: ['Rammus', 'Jax', 'Poppy'],
    tips: 'Play heavily around Voidgrubs & Herald — True Form unlocks massive tower snowball.'
  },
  syndra: {
    name: 'Syndra',
    rune: RUNE_ARCHETYPES.MAGE_FS,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Fizz', 'Zed', 'Ekko'],
    tips: 'Hit 40 splinters for double Q and 100 splinters for the R execute spike.'
  },
  viktor: {
    name: 'Viktor',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'E > Q > W',
    bans: ['Kassadin', 'Sylas', 'Zed'],
    tips: 'Prioritize E upgrade (100 Hex Fragments) for instant 1-spell waveclear.'
  },
  draven: {
    name: 'Draven',
    rune: RUNE_ARCHETYPES.ADC_PTA,
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Samira', 'Nilah', 'Braum'],
    tips: 'Catch axes consistently and play for a safe cash-in once Adoration stacks build up.'
  },
  ahri: {
    name: 'Ahri',
    rune: RUNE_ARCHETYPES.MAGE_ELEC,
    spells: [4, 14],
    skillOrder: 'Q > W > E',
    bans: ['Yasuo', 'Zed', 'Kassadin'],
    tips: 'Use ult resets after picks to sneak onto sidelanes and throw Charms from fog.'
  },
  lux: {
    name: 'Lux',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 21],
    skillOrder: 'E > Q > W',
    bans: ['Zed', 'Fizz', 'Blitzcrank'],
    tips: 'Control waves with E+R and hold Q for counter-engage.'
  },
  jinx: {
    name: 'Jinx',
    rune: RUNE_ARCHETYPES.ADC_LT,
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Draven', 'Caitlyn', 'Nautilus'],
    tips: 'Survive until the first passive reset — teamfights flip on your rocket range.'
  },
  caitlyn: {
    name: 'Caitlyn',
    rune: RUNE_ARCHETYPES.ADC_FLEET,
    spells: [4, 21],
    skillOrder: 'Q > W > E',
    bans: ['Draven', 'Samira', 'Jhin'],
    tips: 'Bully lane with 650 range, collect plates, and place traps behind the tower.'
  },
  kaisa: {
    name: "Kai'Sa",
    rune: RUNE_ARCHETYPES.ADC_LT,
    spells: [4, 21],
    skillOrder: 'Q > E > W',
    bans: ['Draven', 'Caitlyn', 'Ashe'],
    tips: 'Aim for early Q evolve and hold ult patiently for backline cleanups or self-peel.'
  },
  ezreal: {
    name: 'Ezreal',
    rune: RUNE_ARCHETYPES.ADC_PTA,
    spells: [4, 21],
    skillOrder: 'Q > E > W',
    bans: ['Draven', 'Vayne', 'Sivir'],
    tips: 'Keep passive stacked with autos between Qs for maximum mid-game DPS.'
  },
  yasuo: {
    name: 'Yasuo',
    rune: RUNE_ARCHETYPES.MELEE_LT_RESOLVE,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Renekton', 'Pantheon', 'Vex'],
    tips: 'Keep the wave near your tower and hold Wind Wall (W) for key enemy CC.'
  },
  yone: {
    name: 'Yone',
    rune: RUNE_ARCHETYPES.MELEE_LT_RESOLVE,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Renekton', 'Akali', 'Pantheon'],
    tips: "Rush Berserker's Greaves early; prep E trades with Q3 and push sidelanes."
  },
  gwen: {
    name: 'Gwen',
    rune: RUNE_ARCHETYPES.AP_BRUISER_CONQ,
    spells: [12, 6],
    skillOrder: 'Q > E > W',
    bans: ['Jax', 'Fiora', 'Tryndamere'],
    tips: 'Always land centered 4-stack Qs and save W for key enemy abilities.'
  },
  aatrox: {
    name: 'Aatrox',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Irelia', 'Fiora', 'Malphite'],
    tips: 'Reposition Q sweet spots with E; Level 9 max Q is your strongest mid-game spike.'
  },
  irelia: {
    name: 'Irelia',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Jax', 'Warwick', 'Sett'],
    tips: 'Stack passive to 4 before going all-in; Blade of the Ruined King is your mega spike.'
  },
  jax: {
    name: 'Jax',
    rune: RUNE_ARCHETYPES.MELEE_LT_RESOLVE,
    spells: [4, 12],
    skillOrder: 'W > E > Q',
    bans: ['Malphite', 'Gragas', 'Garen'],
    tips: 'Time Counter Strike (E) against auto-attack trades; take over sidelanes at 2 items.'
  },
  fiora: {
    name: 'Fiora',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Malphite', 'Poppy', 'Jax'],
    tips: 'Proc vitals with Q+E and save Riposte (W) strictly for hard CC or burst spikes.'
  },
  camille: {
    name: 'Camille',
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [12, 14],
    skillOrder: 'Q > E > W',
    bans: ['Jax', 'Renekton', 'Darius'],
    tips: 'Trade around passive shield + Grasp; force sidelane picks once Trinity Force completes.'
  },
  riven: {
    name: 'Riven',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Renekton', 'Poppy', 'Malphite'],
    tips: 'Cancel fast-Q combos cleanly and abuse your Level 6 Ignite all-in window.'
  },
  mordekaiser: {
    name: 'Mordekaiser',
    rune: RUNE_ARCHETYPES.AP_BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Fiora', 'Vayne', 'Gangplank'],
    tips: 'Land isolated Qs and isolate the enemy jungler or carry in your ult during fights.'
  },
  sett: {
    name: 'Sett',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 12],
    skillOrder: 'Q > W > E',
    bans: ['Vayne', 'Jax', 'Volibear'],
    tips: 'Buffer E stun right before firing a fully charged true-damage center W.'
  },
  renekton: {
    name: 'Renekton',
    rune: { ...RUNE_ARCHETYPES.BRUISER_CONQ, selectedPerkIds: [8005, 9111, 9104, 8299, 8473, 8451, 5005, 5008, 5001], keystoneName: 'Press the Attack', summary: 'Precision / Resolve • Early Burst & Lane Bully' },
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Illaoi', 'Quinn', 'Jax'],
    tips: 'Build 50 Fury before trading; empowered W breaks enemy shields instantly.'
  },
  sylas: {
    name: 'Sylas',
    rune: { ...RUNE_ARCHETYPES.AP_BRUISER_CONQ, selectedPerkIds: [8010, 8009, 9105, 8299, 8444, 8451, 5007, 5008, 5001], summary: 'Precision / Resolve • Skirmish & Sustain' },
    spells: [4, 12],
    skillOrder: 'W > E > Q',
    bans: ['Cassiopeia', 'Vex', 'Heimerdinger'],
    tips: 'Hold W heal for low HP and steal high-impact teamfight ults for objectives.'
  },
  katarina: {
    name: 'Katarina',
    rune: RUNE_ARCHETYPES.AP_BRUISER_CONQ,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Diana', 'Vex', 'Kassadin'],
    tips: 'Join early river skirmishes with your jungler — a single reset flips the fight.'
  },
  nautilus: {
    name: 'Nautilus',
    rune: RUNE_ARCHETYPES.SUP_AFTERSHOCK,
    spells: [4, 14],
    skillOrder: 'Q > W > E',
    bans: ['Morgana', 'Braum', 'Taric'],
    tips: 'Force Level 2 all-in; ult on immobile carries is a guaranteed engage.'
  },
  leona: {
    name: 'Leona',
    rune: RUNE_ARCHETYPES.SUP_AFTERSHOCK,
    spells: [4, 14],
    skillOrder: 'W > E > Q',
    bans: ['Morgana', 'Janna', 'Thresh'],
    tips: 'Pop W before E engage and chain your CC cleanly (E → Q → R).'
  },
  lulu: {
    name: 'Lulu',
    rune: RUNE_ARCHETYPES.SUP_AERY,
    spells: [4, 3],
    skillOrder: 'E > W > Q',
    bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
    tips: 'Hold Polymorph (W) strictly for enemy assassins/divers in teamfights.'
  },
  karma: {
    name: 'Karma',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
    tips: 'Mantra-Q Level 1 for instant lane prio; Mantra-E in teamfights for full team shielding.'
  },
  nami: {
    name: 'Nami',
    rune: RUNE_ARCHETYPES.SUP_AERY,
    spells: [4, 14],
    skillOrder: 'W > E > Q',
    bans: ['Blitzcrank', 'Nautilus', 'Pyke'],
    tips: 'Cast E on your ADC (or yourself) before trading for the slow → easy Q bubble follow-up.'
  },
  zed: {
    name: 'Zed',
    rune: RUNE_ARCHETYPES.ASSASSIN_ELEC,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Malzahar', 'Lissandra', 'Vex'],
    tips: 'Manage energy, poke with W-E-Q, and ping enemy Flash at Level 6.'
  },
  akali: {
    name: 'Akali',
    rune: RUNE_ARCHETYPES.MAGE_ELEC,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Vex', 'Galio', 'Malzahar'],
    tips: 'Farm safely until Level 6; use Shroud (W) for energy resets in extended trades.'
  },
  leesin: {
    name: 'Lee Sin',
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Poppy', 'Graves', 'Elise'],
    tips: 'Push early tempo with Level 3 ganks and Insec flanks onto carries.'
  },
  viego: {
    name: 'Viego',
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Rammus', 'Poppy', 'Nocturne'],
    tips: 'Possession resets on enemy souls are your biggest teamfight carry lever.'
  },
  kayn: {
    name: 'Kayn',
    rune: RUNE_ARCHETYPES.JGL_CONQ,
    spells: [4, 11],
    skillOrder: 'Q > W > E',
    bans: ['Poppy', 'Graves', 'Kindred'],
    tips: 'Force form early: Rhaast vs bruisers/tanks, Shadow Assassin vs squishies.'
  },
  darius: {
    name: 'Darius',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 6],
    skillOrder: 'Q > E > W',
    bans: ['Vayne', 'Quinn', 'Yorick'],
    tips: 'Use Ghost + a lane freeze to run enemies down the entire lane.'
  },
  garen: {
    name: 'Garen',
    rune: RUNE_ARCHETYPES.BRUISER_CONQ,
    spells: [4, 14],
    skillOrder: 'E > Q > W',
    bans: ['Vayne', 'Camille', 'Kayle'],
    tips: 'Take short Q+E trades and regen with passive; look for Flash+Q+E+R executes.'
  },
  volibear: {
    name: 'Volibear',
    rune: RUNE_ARCHETYPES.TANK_GRASP,
    spells: [4, 12],
    skillOrder: 'W > E > Q',
    bans: ['Jax', 'Vayne', 'Teemo'],
    tips: 'Force tower dives with ult (disables turret) alongside your jungler.'
  },
  kogmaw: {
    name: "Kog'Maw",
    rune: RUNE_ARCHETYPES.ADC_LT,
    spells: [4, 21],
    skillOrder: 'W > Q > E',
    bans: ['Draven', 'Blitzcrank', 'Tristana'],
    tips: 'Positioning is everything — only play aggressively while your W is active.'
  },
  zoe: {
    name: 'Zoe',
    rune: RUNE_ARCHETYPES.MAGE_ELEC,
    spells: [4, 14],
    skillOrder: 'Q > E > W',
    bans: ['Yasuo', 'Naafiri', 'Fizz'],
    tips: 'Fish for bubbles over walls ahead of Drake/Baron spawns.'
  },
  seraphine: {
    name: 'Seraphine',
    rune: RUNE_ARCHETYPES.SUP_AERY,
    spells: [4, 7],
    skillOrder: 'Q > E > W',
    bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
    tips: 'Use Echo-W in teamfights for huge shields & heals; extend ult through allies.'
  },
  gangplank: {
    name: 'Gangplank',
    rune: RUNE_ARCHETYPES.MAGE_FS,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Irelia', 'Akshan', 'Riven'],
    tips: 'Place barrels safely in brushes/max range; use global ult for assists.'
  },
  mel: {
    name: 'Mel',
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Zed', 'Fizz', 'Yasuo'],
    tips: 'Save your reflect shield (W) strictly for key enemy CC or execute ults.'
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
      tips: 'Focus on farm (7.5+ CS/m), wave control, and safe positioning in fights.'
    };
  }
  if (r === 'JUNGLE') {
    return {
      rune: RUNE_ARCHETYPES.JGL_CONQ,
      spells: [4, 11],
      skillOrder: 'Q > E > W',
      bans: ['Lee Sin', 'Poppy', 'Graves'],
      tips: 'Time your first clear cleanly and prioritize Scuttle & Voidgrubs.'
    };
  }
  if (r === 'TOP') {
    return {
      rune: RUNE_ARCHETYPES.BRUISER_CONQ,
      spells: [4, 12],
      skillOrder: 'Q > E > W',
      bans: ['Darius', 'Vayne', 'Fiora'],
      tips: 'Respect wave management and hold TP for objective fights.'
    };
  }
  if (r === 'UTILITY') {
    return {
      rune: RUNE_ARCHETYPES.SUP_AERY,
      spells: [4, 14],
      skillOrder: 'Q > W > E',
      bans: ['Blitzcrank', 'Pyke', 'Nautilus'],
      tips: 'Set up vision ahead of Drake/Baron in time and roam with your jungler.'
    };
  }
  return {
    rune: RUNE_ARCHETYPES.MAGE_COMET,
    spells: [4, 12],
    skillOrder: 'Q > E > W',
    bans: ['Zed', 'Fizz', 'Yasuo'],
    tips: 'Use push-and-roam windows and ward the river side your jungler plays toward.'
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
      teamCompNotes.push(`Anti-Heal recommended (vs ${healers.slice(0, 2).join(', ')})`);
    }
    if (tanks.length >= 2) {
      teamCompNotes.push(`Plan early % Pen / Anti-Tank (${tanks.length} tanks)`);
    }
    if (cc.length >= 2) {
      teamCompNotes.push(`Tenacity / Mercs / Cleanse strong (heavy CC: ${cc.slice(0, 2).join(', ')})`);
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
