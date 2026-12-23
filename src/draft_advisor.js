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
    counterReason: 'Scales safely with Masterwork upgrades & wins short Brittle trades.',
    synergyReason: 'Long-range knockup engage + free Masterwork items for carries.'
  },
  {
    id: 'Malphite', name: 'Malphite', roles: ['TOP'], dmg: 'AP', blindSafe: false,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'cc', 'wombo', 'anti_ad'],
    counters: ['Jax', 'Tryndamere', 'Jayce', 'Quinn', 'Fiora', 'Irelia', 'Teemo', 'Vayne'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Samira', 'Jinx', 'Smolder'],
    counterReason: 'Stacks Armor & shuts down AD auto-attack carries immediately with R.',
    synergyReason: 'One of the strongest wombo-combo knockups in the game.'
  },
  {
    id: 'Gwen', name: 'Gwen', roles: ['TOP'], dmg: 'AP', blindSafe: false,
    tags: ['bruiser', 'anti_tank', 'mobile'],
    counters: ['Sion', 'Ornn', 'Chogath', 'Malphite', 'KSante', 'DrMundo', 'TahmKench', 'Mordekaiser'],
    synergies: ['JarvanIV', 'Sejuani', 'Nautilus', 'Leona', 'Yuumi'],
    counterReason: 'Melts tanks with % max HP true damage Q and immune W mist.',
    synergyReason: 'Adds strong AP damage to AD-heavy comps & shreds frontlines.'
  },
  {
    id: 'Vayne', name: 'Vayne', roles: ['TOP', 'BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['hypercarry', 'anti_tank', 'mobile', 'peel'],
    counters: ['Sion', 'Ornn', 'Chogath', 'Garen', 'Darius', 'Mordekaiser', 'DrMundo', 'Sett', 'Nasus'],
    synergies: ['Lulu', 'Milio', 'Braum', 'Thresh', 'Nami', 'Sejuani'],
    counterReason: 'True damage Silver Bolts (W) shred slow tanks & juggernauts.',
    synergyReason: 'Scales into an unstoppable late-game carry with enchanter peel.'
  },
  {
    id: 'Mordekaiser', name: 'Mordekaiser', roles: ['TOP'], dmg: 'AP', blindSafe: true,
    tags: ['bruiser', 'frontline', 'anti_tank', 'cc'],
    counters: ['Sion', 'Ornn', 'Malphite', 'Chogath', 'KSante', 'Illaoi', 'Nasus', 'Poppy'],
    synergies: ['Yuumi', 'Lulu', 'Sejuani', 'JarvanIV', 'Amumu'],
    counterReason: 'Steals tank stats in Death Realm (R) & isolates carries or frontline.',
    synergyReason: 'Strong AP bruiser for AD-heavy teams & objective control.'
  },
  {
    id: 'Darius', name: 'Darius', roles: ['TOP'], dmg: 'AD', blindSafe: false,
    tags: ['bruiser', 'frontline', 'anti_ad'],
    counters: ['Nasus', 'Sion', 'Garen', 'Irelia', 'KSante', 'Yasuo', 'Yone', 'Camille', 'Sett'],
    synergies: ['Sejuani', 'JarvanIV', 'Lulu', 'Karma', 'Zilean'],
    counterReason: 'Zones melee enemies off CS & dominates extended all-in trades.',
    synergyReason: 'Thrives with speed buffs/engage to chain 5-stack resets.'
  },
  {
    id: 'Renekton', name: 'Renekton', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'anti_dash', 'cc'],
    counters: ['Yasuo', 'Yone', 'Riven', 'Irelia', 'Jax', 'Camille', 'Akali', 'Ambessa'],
    synergies: ['Nidalee', 'Elise', 'Taliyah', 'LeeSin', 'Sejuani', 'Ahri'],
    counterReason: 'Point-and-click stun & shield break reliably stop mobile fighters.',
    synergyReason: 'Ideal topside dive setup for aggressive early-game junglers.'
  },
  {
    id: 'Jax', name: 'Jax', roles: ['TOP', 'JUNGLE'], dmg: 'MIXED', blindSafe: false,
    tags: ['bruiser', 'anti_ad', 'mobile', 'cc'],
    counters: ['Tryndamere', 'Yasuo', 'Yone', 'Irelia', 'Fiora', 'Camille', 'Nasus', 'MasterYi'],
    synergies: ['Lulu', 'Orianna', 'Sejuani', 'Ahri', 'Thresh'],
    counterReason: 'Counter Strike (E) blocks autos & beats AA-based fighters in duels.',
    synergyReason: 'Strong sidelane pressure with leap follow-up for Ball/shields.'
  },
  {
    id: 'Fiora', name: 'Fiora', roles: ['TOP'], dmg: 'AD', blindSafe: false,
    tags: ['bruiser', 'anti_tank', 'mobile'],
    counters: ['Ornn', 'Sion', 'Chogath', 'Mordekaiser', 'Aatrox', 'KSante', 'Camille', 'Kled'],
    synergies: ['Sejuani', 'Gragas', 'TwistedFate', 'Galio', 'Ezreal'],
    counterReason: 'True damage vitals + Riposte (W) counter predictable CC & tanks.',
    synergyReason: 'Unstoppable split-push with safe waveclear teammates.'
  },
  {
    id: 'Sion', name: 'Sion', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'cc', 'stack'],
    counters: ['Jayce', 'Kennen', 'Teemo', 'Malphite'],
    synergies: ['Yasuo', 'Jinx', 'Smolder', 'Senna', 'KogMaw', 'Azir'],
    counterReason: 'Massive HP scaling (W) absorbs poke lanes & anchors the sidelane.',
    synergyReason: 'Huge frontline wall protecting hypercarries & stackers.'
  },
  {
    id: 'KSante', name: "K'Sante", roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['tank', 'frontline', 'peel', 'knockup', 'cc', 'anti_ad'],
    counters: ['Jayce', 'Aatrox', 'Riven', 'Renekton', 'Quinn'],
    synergies: ['Yasuo', 'Orianna', 'KaiSa', 'Aphelios', 'Jinx', 'Smolder'],
    counterReason: 'Flexible tank with high durability & All Out carry isolation.',
    synergyReason: 'Strong peel & knockup setup for backline carries and Yasuo.'
  },
  {
    id: 'Camille', name: 'Camille', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'mobile', 'cc', 'engage'],
    counters: ['Garen', 'Chogath', 'Yone', 'Yasuo', 'Kayle', 'Gangplank'],
    synergies: ['Galio', 'TwistedFate', 'Orianna', 'Nocturne', 'Sejuani'],
    counterReason: 'Hextech Ultimatum locks down mobile/squishy targets for guaranteed picks.',
    synergyReason: 'Deadly combo with global follow-ups (Galio/TF/Nocturne).'
  },
  {
    id: 'Aatrox', name: 'Aatrox', roles: ['TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'knockup', 'healer', 'cc'],
    counters: ['Sion', 'Chogath', 'Darius', 'Sett', 'Vladimir', 'Gnar'],
    synergies: ['Yasuo', 'Orianna', 'JarvanIV', 'Yuumi', 'Karma'],
    counterReason: 'Strong mid-game drain tank with multiple knockup interrupts.',
    synergyReason: 'Triple Q knockup feeds Yasuo ult & dominates chokepoints.'
  },
  {
    id: 'Nasus', name: 'Nasus', roles: ['TOP'], dmg: 'AD', blindSafe: false,
    tags: ['bruiser', 'frontline', 'stack', 'anti_ad'],
    counters: ['Tryndamere', 'Yasuo', 'Kayle', 'Fiora', 'Irelia'],
    synergies: ['Yuumi', 'Lulu', 'Zilean', 'Sejuani', 'Amumu'],
    counterReason: 'Wither (W) cripples attack-speed carries; Q scales infinitely.',
    synergyReason: 'Speed buffs & shields turn this slowed raid boss unstoppable.'
  },
  {
    id: 'Chogath', name: "Cho'Gath", roles: ['TOP', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'knockup', 'cc', 'stack', 'anti_ap'],
    counters: ['Akali', 'Katarina', 'Yasuo', 'Renekton', 'Jax'],
    synergies: ['Yasuo', 'Orianna', 'Jinx', 'Smolder', 'Senna', 'KaiSa'],
    counterReason: 'Silence (W) + Feast execute stop assassins & secure objectives.',
    synergyReason: 'Massive AP frontline with objective security & knockup.'
  },

  // ======================== JUNGLE ========================
  {
    id: 'Sejuani', name: 'Sejuani', roles: ['JUNGLE'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'cc', 'peel'],
    counters: ['MasterYi', 'KhaZix', 'Talon', 'Zed', 'LeeSin'],
    synergies: ['Yasuo', 'Yone', 'Irelia', 'Jax', 'Renekton', 'Camille', 'Smolder', 'Jinx'],
    counterReason: 'Chain CC & tankiness shut down assassins and protect carries.',
    synergyReason: 'Melee allies stack her E stun almost instantly for picks.'
  },
  {
    id: 'JarvanIV', name: 'Jarvan IV', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'engage', 'knockup', 'cc', 'wombo'],
    counters: ['Karthus', 'Kindred', 'Fiddlesticks', 'Nidalee', 'Graves'],
    synergies: ['Orianna', 'Yasuo', 'MissFortune', 'Rumble', 'Galio', 'Lux', 'Brand', 'AurelionSol'],
    counterReason: 'E-Q + Cataclysm traps immobile carries with no dash.',
    synergyReason: 'One of the best teamfight setups for Orianna/MF/Yasuo combos.'
  },
  {
    id: 'Amumu', name: 'Amumu', roles: ['JUNGLE', 'UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'cc', 'wombo', 'anti_ad'],
    counters: ['Zed', 'Yasuo', 'Samira', 'Viego', 'MasterYi', 'Jinx'],
    synergies: ['MissFortune', 'Orianna', 'Brand', 'Swain', 'Katarina', 'Lux', 'AurelionSol'],
    counterReason: 'Double Q + massive AoE stun ult freezes engage/assassin comps.',
    synergyReason: 'Amps team magic damage (Passive) and opens free AoE ults.'
  },
  {
    id: 'Poppy', name: 'Poppy', roles: ['JUNGLE', 'TOP', 'UTILITY'], dmg: 'AD', blindSafe: false,
    tags: ['tank', 'frontline', 'anti_dash', 'peel', 'cc'],
    counters: ['LeeSin', 'Kayn', 'Belveth', 'Riven', 'Irelia', 'Camille', 'Yasuo', 'Yone', 'Zac', 'Akali', 'LeBlanc', 'Rengar', 'KhaZix'],
    synergies: ['Smolder', 'Jinx', 'KogMaw', 'Senna', 'Orianna', 'Syndra'],
    counterReason: 'Steadfast Presence (W) stops every dash instantly & flips fights.',
    synergyReason: 'World-class disengage & peel for fragile scaling carries.'
  },
  {
    id: 'Rammus', name: 'Rammus', roles: ['JUNGLE'], dmg: 'AP', blindSafe: false,
    tags: ['tank', 'frontline', 'engage', 'cc', 'anti_ad'],
    counters: ['MasterYi', 'Belveth', 'Viego', 'Yasuo', 'Yone', 'Tryndamere', 'Graves', 'Kindred', 'Jinx', 'Draven'],
    synergies: ['Orianna', 'Ahri', 'Lux', 'Smolder', 'Senna'],
    counterReason: 'Reflects auto damage & forces taunts on AD hypercarries.',
    synergyReason: 'Reliable pick engage for burst mages & scaling ADCs.'
  },
  {
    id: 'LeeSin', name: 'Lee Sin', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'mobile', 'engage', 'knockup'],
    counters: ['Kindred', 'Karthus', 'Viego', 'Evelynn', 'Lillia', 'Kayn'],
    synergies: ['Yasuo', 'Renekton', 'LeBlanc', 'Ahri', 'Syndra', 'Lissandra'],
    counterReason: 'Strong early invades & Dragon’s Rage kick vs weak early junglers.',
    synergyReason: 'Ult kick sets up Yasuo directly & drives early snowball tempo.'
  },
  {
    id: 'Viego', name: 'Viego', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'mobile', 'anti_tank'],
    counters: ['Graves', 'Sejuani', 'Amumu', 'Kayn', 'Karthus'],
    synergies: ['Nautilus', 'Leona', 'Ahri', 'Galio', 'Lissandra', 'Renekton'],
    counterReason: 'High sustained DPS + %HP passive & unpredictable possession resets.',
    synergyReason: 'Needs just one fast pick from CC allies to chain fight resets.'
  },
  {
    id: 'Diana', name: 'Diana', roles: ['JUNGLE', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['assassin', 'engage', 'knockup', 'wombo', 'mobile'],
    counters: ['Katarina', 'Akali', 'Karthus', 'Ekko', 'Nocturne'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Amumu', 'Galio', 'Leona'],
    counterReason: 'Fast jungle clear & explosive teamfight pull.',
    synergyReason: 'One of the strongest Yasuo/Orianna combo setups in the game.'
  },
  {
    id: 'Wukong', name: 'Wukong', roles: ['JUNGLE', 'TOP'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'frontline', 'engage', 'knockup', 'wombo', 'anti_ad'],
    counters: ['Viego', 'LeeSin', 'KhaZix', 'Riven', 'Jayce'],
    synergies: ['Yasuo', 'Orianna', 'MissFortune', 'Ahri', 'Lulu'],
    counterReason: 'High armor passive & double-knockup ult dominate AD skirmishes.',
    synergyReason: 'Back-to-back AoE knockups tailor-made for Yasuo & AoE mages.'
  },
  {
    id: 'Lillia', name: 'Lillia', roles: ['JUNGLE'], dmg: 'AP', blindSafe: false,
    tags: ['mobile', 'anti_tank', 'wombo', 'cc'],
    counters: ['Sion', 'Ornn', 'Chogath', 'Sejuani', 'Zac', 'Maokai', 'Rammus', 'DrMundo'],
    synergies: ['Yasuo', 'MissFortune', 'Jhin', 'Ornn', 'Malphite', 'Swain'],
    counterReason: 'True damage Q & extreme move speed kite every tank to death.',
    synergyReason: 'Sleep ult (R) sets up free teamfight wombo combos.'
  },
  {
    id: 'Vi', name: 'Vi', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'engage', 'knockup', 'anti_dash', 'cc'],
    counters: ['Zeri', 'Kalista', 'Ezreal', 'Vayne', 'Ahri', 'Katarina', 'Akali', 'MasterYi'],
    synergies: ['Ahri', 'Syndra', 'Yasuo', 'KaiSa', 'Galio', 'Viktor'],
    counterReason: 'Unstoppable point-and-click ult locks down mobile hypercarries.',
    synergyReason: 'Gives burst mages & Kai’Sa a free lock-on kill.'
  },
  {
    id: 'Nocturne', name: 'Nocturne', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['assassin', 'engage', 'spellshield'],
    counters: ['Jhin', 'MissFortune', 'Lux', 'Xerath', 'VelKoz', 'Karthus', 'Ashe', 'Caitlyn'],
    synergies: ['Orianna', 'Shen', 'Galio', 'TwistedFate', 'KaiSa', 'Neeko'],
    counterReason: 'Paranoia dive isolates immobile poke mages & ADCs.',
    synergyReason: 'Global Paranoia combos with Orianna Ball, Galio R, and Shen R.'
  },
  {
    id: 'Graves', name: 'Graves', roles: ['JUNGLE'], dmg: 'AD', blindSafe: true,
    tags: ['bruiser', 'anti_ad', 'mobile'],
    counters: ['Kindred', 'Kayn', 'LeeSin', 'Rengar', 'Viego', 'Belveth'],
    synergies: ['Nautilus', 'Leona', 'TwistedFate', 'Lissandra', 'Renekton'],
    counterReason: 'Stacks armor (E) & bullies melee AD junglers via invades.',
    synergyReason: 'Follow-up on hard lane CC enables fast snowballing.'
  },

  // ======================== MIDDLE ========================
  {
    id: 'Vex', name: 'Vex', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['anti_dash', 'cc', 'engage', 'burst'],
    counters: ['Yasuo', 'Yone', 'Akali', 'Irelia', 'Katarina', 'Ahri', 'LeBlanc', 'Zed', 'Kalista', 'Sylas', 'Qiyana'],
    synergies: ['JarvanIV', 'Vi', 'Nocturne', 'Sejuani', 'Nautilus'],
    counterReason: 'Gloom passive punishes every enemy dash with fear & bonus damage.',
    synergyReason: 'Fast reset follow-up into aggressive dive skirmishes.'
  },
  {
    id: 'Lissandra', name: 'Lissandra', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['anti_dash', 'cc', 'engage', 'peel', 'wombo'],
    counters: ['Yasuo', 'Yone', 'Akali', 'Zed', 'Fizz', 'Katarina', 'LeBlanc', 'Talon', 'Sylas'],
    synergies: ['Viego', 'Graves', 'LeeSin', 'JarvanIV', 'KaiSa', 'Jinx', 'MissFortune'],
    counterReason: 'Point-and-click ult + root (W) completely lock down assassins.',
    synergyReason: 'Ideal engage/lockdown for jungler ganks & teamfight resets.'
  },
  {
    id: 'Galio', name: 'Galio', roles: ['MIDDLE', 'UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'anti_ap', 'cc', 'peel', 'knockup', 'engage'],
    counters: ['Akali', 'Fizz', 'Katarina', 'LeBlanc', 'Sylas', 'Ahri', 'Diana', 'Ekko', 'Evelynn'],
    synergies: ['Camille', 'JarvanIV', 'Vi', 'Nocturne', 'Yasuo', 'KaiSa', 'Jinx'],
    counterReason: 'Magic shield + AoE taunt suffocate AP assassins & AP comps.',
    synergyReason: 'Hero’s Entrance (R) turns every diver engage into a wombo.'
  },
  {
    id: 'Orianna', name: 'Orianna', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['wombo', 'peel', 'poke', 'cc'],
    counters: ['Syndra', 'Viktor', 'Ryze', 'Cassiopeia', 'Annie', 'Malzahar'],
    synergies: ['Malphite', 'JarvanIV', 'Diana', 'Wukong', 'Nocturne', 'Vi', 'Rengar', 'Zac', 'Camille'],
    counterReason: 'Safe blind-pick lane with strong zone control & steady DPS.',
    synergyReason: 'Shockwave on diving engage junglers wins teamfights on the spot.'
  },
  {
    id: 'Malzahar', name: 'Malzahar', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['anti_dash', 'cc', 'spellshield', 'anti_tank'],
    counters: ['Zed', 'Yasuo', 'Akali', 'Fizz', 'Katarina', 'LeBlanc', 'Qiyana', 'Sylas', 'Vladimir'],
    synergies: ['Vi', 'JarvanIV', 'LeeSin', 'MissFortune', 'Caitlyn', 'Viego'],
    counterReason: 'Suppression (R) forces QSS and neutralizes the main carry threat.',
    synergyReason: 'Safe waveclear & pinpoint gank setup for any jungler.'
  },
  {
    id: 'Sylas', name: 'Sylas', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['bruiser', 'mobile', 'healer', 'cc'],
    counters: ['Malphite', 'Swain', 'Amumu', 'Chogath', 'Ornn', 'TwistedFate', 'Alistar', 'Ashe'],
    synergies: ['Sejuani', 'JarvanIV', 'Renekton', 'Nautilus', 'Leona'],
    counterReason: 'Hijacks game-changing enemy ults (Malphite/Swain/Alistar) with AP scaling.',
    synergyReason: 'Wins early skirmishes alongside hard CC follow-up.'
  },
  {
    id: 'Yasuo', name: 'Yasuo', roles: ['MIDDLE', 'BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['mobile', 'hypercarry', 'wombo', 'knockup'],
    counters: ['Lux', 'Zoe', 'Ahri', 'Veigar', 'Syndra', 'Orianna', 'VelKoz', 'Xerath', 'AurelionSol'],
    synergies: ['Malphite', 'Diana', 'JarvanIV', 'Wukong', 'Alistar', 'Nautilus', 'Ornn', 'Gragas', 'Yone', 'Aatrox', 'LeeSin'],
    counterReason: 'Wind Wall (W) erases enemy skillshot ults & projectiles.',
    synergyReason: 'Turns every team knockup into an instant Last Breath (R).'
  },
  {
    id: 'Yone', name: 'Yone', roles: ['MIDDLE', 'TOP'], dmg: 'MIXED', blindSafe: false,
    tags: ['mobile', 'hypercarry', 'knockup', 'engage', 'wombo'],
    counters: ['Veigar', 'Lux', 'AurelionSol', 'Azir', 'Xerath', 'Viktor', 'Syndra'],
    synergies: ['Ornn', 'Malphite', 'Lillia', 'Sejuani', 'Orianna', 'MissFortune'],
    counterReason: 'E snapback + high mixed DPS punish immobile scaling mages.',
    synergyReason: 'Strong AoE knockup teamfight & constant sidelane threat.'
  },
  {
    id: 'Ahri', name: 'Ahri', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['mobile', 'cc', 'engage'],
    counters: ['VelKoz', 'Xerath', 'Syndra', 'TwistedFate', 'Viktor', 'Ziggs'],
    synergies: ['Vi', 'JarvanIV', 'LeeSin', 'Sejuani', 'Nocturne', 'Nautilus'],
    counterReason: 'Safe blind-pick lane with strong mobility & pick potential.',
    synergyReason: 'Charm + Spirit Rush effortlessly follow up on dive junglers.'
  },
  {
    id: 'Syndra', name: 'Syndra', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['poke', 'cc', 'stack', 'disengage'],
    counters: ['Azir', 'Viktor', 'Orianna', 'AurelionSol', 'Malzahar', 'TwistedFate'],
    synergies: ['LeeSin', 'JarvanIV', 'Vi', 'Sejuani', 'Nautilus', 'Leona'],
    counterReason: 'Strong lane pressure + E stun disengage & 100-splinter execute.',
    synergyReason: 'Long-range pick setup via Scatter the Weak (E).'
  },
  {
    id: 'Viktor', name: 'Viktor', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['poke', 'stack', 'anti_tank', 'disengage'],
    counters: ['Azir', 'Ryze', 'Malzahar', 'Cassiopeia', 'Vex', 'Annie'],
    synergies: ['Ornn', 'Sejuani', 'JarvanIV', 'Nautilus', 'Braum', 'Sion'],
    counterReason: 'Dominates control zones & scales reliably with E upgrade.',
    synergyReason: 'Nearly untouchable late-game control mage behind a solid frontline.'
  },
  {
    id: 'AurelionSol', name: 'Aurelion Sol', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['stack', 'anti_tank', 'wombo', 'poke'],
    counters: ['Malzahar', 'Ornn', 'Sion', 'Chogath', 'Galio', 'Viktor'],
    synergies: ['Amumu', 'JarvanIV', 'Ornn', 'Sejuani', 'Nautilus', 'Maokai'],
    counterReason: 'Shreds slow frontlines with % max HP Q and Stardust scaling.',
    synergyReason: 'Hard team CC holds enemies right inside the E+R Stardust zone.'
  },
  {
    id: 'Cassiopeia', name: 'Cassiopeia', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['anti_dash', 'anti_tank', 'hypercarry', 'cc'],
    counters: ['Yasuo', 'Yone', 'Irelia', 'Sylas', 'Katarina', 'Ryze', 'Sion', 'Chogath'],
    synergies: ['Amumu', 'Sejuani', 'Ornn', 'Sion', 'Lulu', 'Braum'],
    counterReason: 'Miasma (W) denies dashes/Flash completely & melts tanks with E spam.',
    synergyReason: 'High sustained AP DPS rounds out AD-heavy frontline comps.'
  },
  {
    id: 'TwistedFate', name: 'Twisted Fate', roles: ['MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['cc', 'anti_dash', 'engage'],
    counters: ['Akali', 'Talon', 'Evelynn', 'Twitch', 'Rengar', 'Vayne'],
    synergies: ['Camille', 'Nocturne', 'Shen', 'JarvanIV', 'Pantheon', 'TahmKench'],
    counterReason: 'Reveals stealth with R & locks down guaranteed Gold Card stun.',
    synergyReason: 'Global Destiny ult turns every sidelane into an instant 2v1.'
  },
  {
    id: 'Veigar', name: 'Veigar', roles: ['MIDDLE'], dmg: 'AP', blindSafe: false,
    tags: ['stack', 'anti_dash', 'cc', 'wombo'],
    counters: ['Yasuo', 'Yone', 'Ahri', 'Azir', 'Ryze', 'Vex', 'Sylas'],
    synergies: ['JarvanIV', 'Amumu', 'Ornn', 'Sejuani', 'Sion', 'Braum'],
    counterReason: 'Event Horizon (E) reliably traps mobile threats in fights.',
    synergyReason: 'Pairs explosively with Jarvan, Amumu, and Ornn engages.'
  },

  // ======================== BOTTOM ========================
  {
    id: 'Samira', name: 'Samira', roles: ['BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['hypercarry', 'mobile', 'wombo'],
    counters: ['Jinx', 'Smolder', 'Ezreal', 'KogMaw', 'Zeri', 'Yuumi', 'Sona', 'Soraka'],
    synergies: ['Nautilus', 'Leona', 'Rell', 'Alistar', 'Thresh', 'Blitzcrank', 'Amumu'],
    counterReason: 'Blade Whirl (W) blocks projectiles & snowballs vs fragile scaling lanes.',
    synergyReason: 'Extends every all-in CC engage into an Inferno Trigger (R).'
  },
  {
    id: 'KaiSa', name: "Kai'Sa", roles: ['BOTTOM'], dmg: 'MIXED', blindSafe: true,
    tags: ['hypercarry', 'mobile', 'anti_tank'],
    counters: ['Ezreal', 'Jinx', 'Sivir', 'Aphelios', 'Sion', 'Chogath'],
    synergies: ['Nautilus', 'Leona', 'Rell', 'Alistar', 'Thresh', 'Vi', 'Ornn', 'Malphite', 'Galio'],
    counterReason: 'High mixed DPS & assassin dive onto isolated targets.',
    synergyReason: 'Every ally CC stacks Plasma for instant R follow-up.'
  },
  {
    id: 'Jinx', name: 'Jinx', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['hypercarry', 'anti_tank', 'poke'],
    counters: ['Sion', 'Ornn', 'Braum', 'Sivir', 'Aphelios', 'Xayah'],
    synergies: ['Lulu', 'Milio', 'Thresh', 'Braum', 'Nautilus', 'Ornn', 'Sion'],
    counterReason: 'Wins late teamfights with rocket range & Get Excited resets.',
    synergyReason: 'Once peeled or given a knockup, she cleans up entire fights.'
  },
  {
    id: 'Caitlyn', name: 'Caitlyn', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['poke', 'disengage'],
    counters: ['Smolder', 'Vayne', 'KaiSa', 'Jinx', 'KogMaw', 'Zeri', 'Ezreal', 'Aphelios'],
    synergies: ['Lux', 'Morgana', 'Karma', 'Zyra', 'Bard', 'Nautilus'],
    counterReason: '650 range punishes short-range & scaling ADCs from level 1.',
    synergyReason: 'Every root/stun (Lux/Morgana) guarantees a deadly trap headshot.'
  },
  {
    id: 'Xayah', name: 'Xayah', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['hypercarry', 'disengage', 'anti_dash', 'cc'],
    counters: ['KaiSa', 'Samira', 'Nautilus', 'Leona', 'Zed', 'Nocturne', 'Vi', 'Rengar', 'Rakan'],
    synergies: ['Rakan', 'Braum', 'Nautilus', 'Thresh', 'Milio', 'Lulu'],
    counterReason: 'Featherstorm (R) cleanly dodges dive engages & assassins.',
    synergyReason: 'Iconic duo with Rakan; strong self-peel against dive.'
  },
  {
    id: 'Ezreal', name: 'Ezreal', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['poke', 'mobile', 'disengage'],
    counters: ['Blitzcrank', 'Nautilus', 'Leona', 'Thresh', 'Ashe', 'Caitlyn', 'Pyke'],
    synergies: ['Karma', 'Bard', 'Yuumi', 'Braum', 'Lux', 'Nami'],
    counterReason: 'Arcane Shift (E) breaks hooks & farms safely into pressure lanes.',
    synergyReason: 'Lets support roam freely & dominates mid-game poke fights.'
  },
  {
    id: 'Sivir', name: 'Sivir', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['spellshield', 'poke', 'disengage', 'hypercarry'],
    counters: ['Blitzcrank', 'Nautilus', 'Thresh', 'Pyke', 'Ashe', 'Jhin', 'Morgana', 'Caitlyn', 'Lux'],
    synergies: ['Yuumi', 'Lulu', 'Milio', 'Karma', 'Darius', 'Volibear', 'Sion'],
    counterReason: 'Spell Shield (E) eats hooks/CC; endless waveclear stops sieges.',
    synergyReason: 'On The Hunt (R) gives juggernauts & bruisers an engage sprint.'
  },
  {
    id: 'MissFortune', name: 'Miss Fortune', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['wombo', 'poke'],
    counters: ['Jhin', 'Draven', 'Aphelios', 'Sivir', 'Ashe', 'Seraphine'],
    synergies: ['Amumu', 'JarvanIV', 'Malphite', 'Leona', 'Rell', 'Nautilus', 'Maokai', 'Orianna'],
    counterReason: 'Heavy lane poke + game-winning Bullet Time ult in chokepoints.',
    synergyReason: 'Brutal wombo combo with any AoE stun or cage.'
  },
  {
    id: 'Ashe', name: 'Ashe', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['cc', 'engage', 'poke', 'disengage'],
    counters: ['Draven', 'Lucian', 'Kalista', 'Vayne', 'Darius', 'Udyr'],
    synergies: ['Seraphine', 'Milio', 'Braum', 'Zyra', 'MissFortune', 'Nautilus'],
    counterReason: 'Perma-slow kites bruisers & Enchanted Crystal Arrow forces map picks.',
    synergyReason: 'Reliable lane priority & global engage setup.'
  },
  {
    id: 'Draven', name: 'Draven', roles: ['BOTTOM'], dmg: 'AD', blindSafe: false,
    tags: ['stack', 'hypercarry'],
    counters: ['Smolder', 'Vayne', 'Ezreal', 'KaiSa', 'Jinx', 'Sivir', 'Zeri', 'KogMaw'],
    synergies: ['Nautilus', 'Leona', 'Thresh', 'Blitzcrank', 'Pyke', 'Janna', 'Renata'],
    counterReason: 'Crushing early DPS wins nearly every bot all-in pre-10.',
    synergyReason: 'Thrives with early engage/hooks for fast Adoration cash-ins.'
  },
  {
    id: 'KogMaw', name: "Kog'Maw", roles: ['BOTTOM'], dmg: 'MIXED', blindSafe: false,
    tags: ['hypercarry', 'anti_tank'],
    counters: ['Sion', 'Ornn', 'Chogath', 'DrMundo', 'KSante', 'Malphite', 'Rammus'],
    synergies: ['Lulu', 'Milio', 'Braum', 'Janna', 'TahmKench', 'Zilean'],
    counterReason: 'Highest tank-shredding DPS in the game (mixed % max HP W).',
    synergyReason: 'Unstoppable protect-the-carry win condition with Lulu/Milio.'
  },
  {
    id: 'Smolder', name: 'Smolder', roles: ['BOTTOM', 'MIDDLE'], dmg: 'MIXED', blindSafe: true,
    tags: ['stack', 'anti_tank', 'hypercarry', 'poke'],
    counters: ['Sion', 'Ornn', 'Chogath', 'DrMundo', 'Malphite', 'Sejuani'],
    synergies: ['Lulu', 'Milio', 'Braum', 'Nautilus', 'Ornn', 'Sion', 'Sejuani'],
    counterReason: '225 stacks (true damage burn + execute) melt any tank frontline.',
    synergyReason: 'Loves sturdy frontlines & peel to safely hit 125/225 stacks.'
  },
  {
    id: 'Varus', name: 'Varus', roles: ['BOTTOM'], dmg: 'MIXED', blindSafe: true,
    tags: ['poke', 'cc', 'anti_tank', 'engage'],
    counters: ['Draven', 'Lucian', 'Vayne', 'Sion', 'Ornn', 'Chogath', 'TahmKench'],
    synergies: ['Nautilus', 'Leona', 'Karma', 'Braum', 'Ashe', 'Lux'],
    counterReason: 'Flexible on-hit/poke pick with strong Chain of Corruption lockdown.',
    synergyReason: 'Dominant lane pressure and reliable fight engage.'
  },
  {
    id: 'Jhin', name: 'Jhin', roles: ['BOTTOM'], dmg: 'AD', blindSafe: true,
    tags: ['poke', 'cc'],
    counters: ['Vayne', 'Ezreal', 'Smolder', 'Caitlyn', 'Ashe'],
    synergies: ['Nautilus', 'Leona', 'Xerath', 'Zyra', 'Morgana', 'Karma', 'Bard'],
    counterReason: 'Strong burst trades & long-range pick W (Deadly Flourish).',
    synergyReason: 'Turns any ally poke hit into an instant root.'
  },

  // ======================== UTILITY (SUPPORT) ========================
  {
    id: 'Morgana', name: 'Morgana', roles: ['UTILITY'], dmg: 'AP', blindSafe: false,
    tags: ['spellshield', 'disengage', 'cc', 'anti_dash'],
    counters: ['Blitzcrank', 'Nautilus', 'Leona', 'Thresh', 'Alistar', 'Pyke', 'Amumu', 'Rell', 'Vi'],
    synergies: ['Caitlyn', 'Jhin', 'MissFortune', 'Varus', 'Ezreal'],
    counterReason: 'Black Shield (E) completely negates hooks & all-in CC.',
    synergyReason: '3-second root guarantees Caitlyn traps & Jhin W follow-up.'
  },
  {
    id: 'Braum', name: 'Braum', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'peel', 'disengage', 'cc', 'anti_ad'],
    counters: ['Nautilus', 'Leona', 'Blitzcrank', 'Ornn', 'MissFortune', 'Samira', 'Ezreal', 'Lucian', 'Caitlyn'],
    synergies: ['Lucian', 'Jinx', 'Smolder', 'KogMaw', 'Vayne', 'Xayah', 'Ashe', 'Kalista'],
    counterReason: 'Unbreakable (E) intercepts projectiles/ults & counters all-in supports.',
    synergyReason: 'Concussive Blows + strong peel for hypercarries & stack ADCs.'
  },
  {
    id: 'Lulu', name: 'Lulu', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'peel', 'disengage', 'anti_dash', 'healer'],
    counters: ['Zed', 'Akali', 'Katarina', 'Kayn', 'Rengar', 'Viego', 'MasterYi', 'Yasuo', 'Yone', 'Leona', 'Samira'],
    synergies: ['KogMaw', 'Jinx', 'Vayne', 'Smolder', 'Twitch', 'KaiSa', 'Zeri', 'Xayah'],
    counterReason: 'Polymorph (W) + Wild Growth (R) shut down every assassin/diver.',
    synergyReason: 'Best enchanter synergy in the game for hypercarries & stack ADCs.'
  },
  {
    id: 'Milio', name: 'Milio', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'peel', 'disengage', 'healer'],
    counters: ['Ashe', 'Leona', 'Sejuani', 'Amumu', 'Morgana', 'Lissandra', 'Malzahar', 'Nautilus', 'Varus'],
    synergies: ['Jinx', 'KogMaw', 'Smolder', 'Caitlyn', 'Vayne', 'Lucian', 'Xayah'],
    counterReason: 'Breath of Life (R) cleanses team CC & boosts carry range.',
    synergyReason: 'Bonus range + AoE cleanse make hypercarries untouchable.'
  },
  {
    id: 'Janna', name: 'Janna', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'peel', 'disengage', 'anti_dash', 'knockup'],
    counters: ['Leona', 'Rell', 'Alistar', 'Zac', 'JarvanIV', 'LeeSin', 'Rengar', 'Camille', 'Kennen'],
    synergies: ['Draven', 'Jinx', 'Smolder', 'KogMaw', 'Vayne', 'Yasuo'],
    counterReason: 'Howling Gale (Q) + Monsoon (R) interrupt nearly every engage/dash.',
    synergyReason: 'AD shield empowers Draven/carries & disengage stops all-ins.'
  },
  {
    id: 'Nautilus', name: 'Nautilus', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'hook', 'cc', 'anti_dash'],
    counters: ['Vayne', 'Kalista', 'Zeri', 'Katarina', 'Akali', 'Samira', 'Sona', 'Soraka', 'Yuumi'],
    synergies: ['Samira', 'KaiSa', 'Draven', 'Jhin', 'MissFortune', 'Smolder', 'Yasuo', 'Jinx'],
    counterReason: 'More CC than almost any champ — R guarantees stopping mobile targets.',
    synergyReason: 'Dream lane partner for Samira, Kai’Sa, Draven, and Yasuo.'
  },
  {
    id: 'Leona', name: 'Leona', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'cc', 'anti_ad'],
    counters: ['Sona', 'Soraka', 'Yuumi', 'Senna', 'Jinx', 'KogMaw', 'Smolder', 'Caitlyn'],
    synergies: ['Samira', 'KaiSa', 'MissFortune', 'Draven', 'Jhin', 'Yasuo', 'Diana'],
    counterReason: 'Brutal level 2/3 all-in shreds fragile enchanter botlanes.',
    synergyReason: 'Relentless CC chain for all-in ADCs and wombo ults.'
  },
  {
    id: 'Thresh', name: 'Thresh', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'hook', 'peel', 'disengage', 'stack'],
    counters: ['Leona', 'Alistar', 'Rell', 'Zac', 'JarvanIV', 'LeeSin'],
    synergies: ['Jinx', 'Aphelios', 'Draven', 'Samira', 'KaiSa', 'Vayne', 'Senna'],
    counterReason: 'Flay (E) interrupts engage dashes & lantern saves caught carries.',
    synergyReason: 'Balanced hybrid of pick engage & save lantern for immobile ADCs.'
  },
  {
    id: 'Rakan', name: 'Rakan', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['engage', 'knockup', 'mobile', 'cc', 'wombo'],
    counters: ['Ashe', 'Jinx', 'Lux', 'Xerath', 'VelKoz', 'Zyra', 'Soraka'],
    synergies: ['Xayah', 'Yasuo', 'KaiSa', 'Samira', 'MissFortune', 'Orianna', 'Diana'],
    counterReason: 'Unpredictable R+W range catches fragile backlines off guard.',
    synergyReason: 'Legendary duo with Xayah & strong engage for Yasuo/Kai’Sa.'
  },
  {
    id: 'Alistar', name: 'Alistar', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['tank', 'frontline', 'engage', 'knockup', 'peel', 'cc'],
    counters: ['Blitzcrank', 'Pyke', 'Nautilus', 'Leona', 'Thresh'],
    synergies: ['Yasuo', 'Samira', 'KaiSa', 'Jhin', 'MissFortune', 'Vayne'],
    counterReason: 'Happily eats hooks (R cleanse) & headbutts engagers away.',
    synergyReason: 'Free AoE knockup for Yasuo, Samira, and Kai’Sa.'
  },
  {
    id: 'Nami', name: 'Nami', roles: ['UTILITY'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'healer', 'peel', 'poke', 'knockup', 'cc'],
    counters: ['Draven', 'Caitlyn', 'Zyra', 'Sona', 'Brand'],
    synergies: ['Lucian', 'Smolder', 'Jhin', 'Ezreal', 'Yasuo', 'MissFortune'],
    counterReason: 'Strong lane sustain & poke trades with high-impact Tidal Wave.',
    synergyReason: 'E slow/dmg + bubble pair cleanly with aggressive burst ADCs.'
  },
  {
    id: 'Renata', name: 'Renata Glasc', roles: ['UTILITY'], dmg: 'AP', blindSafe: false,
    tags: ['enchanter', 'peel', 'disengage', 'anti_ad', 'wombo'],
    counters: ['Belveth', 'MasterYi', 'Jinx', 'Yasuo', 'Yone', 'Samira', 'Viego', 'Draven', 'Tryndamere', 'Leona'],
    synergies: ['Kalista', 'Draven', 'Jinx', 'Samira', 'KogMaw'],
    counterReason: 'Hostile Takeover (R) turns fed enemy AD carries against their team.',
    synergyReason: 'Bailout (W) turns all-in carries into immortal reset machines.'
  },
  {
    id: 'Karma', name: 'Karma', roles: ['UTILITY', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['enchanter', 'poke', 'peel', 'disengage'],
    counters: ['Thresh', 'Braum', 'Yuumi', 'Sona', 'Soraka', 'Nautilus'],
    synergies: ['Ezreal', 'Caitlyn', 'Jhin', 'Varus', 'Darius', 'Sion', 'Aatrox'],
    counterReason: 'Safe blind-pick lane with strong level-1 poke & team speed shield.',
    synergyReason: 'Empowers poke botlanes & speeds melee bruisers into fights.'
  },
  {
    id: 'Lux', name: 'Lux', roles: ['UTILITY', 'MIDDLE'], dmg: 'AP', blindSafe: true,
    tags: ['poke', 'cc', 'wombo'],
    counters: ['Brand', 'Zyra', 'Janna', 'Braum', 'Vex', 'Sona'],
    synergies: ['Caitlyn', 'Jhin', 'Ezreal', 'MissFortune', 'JarvanIV', 'Amumu'],
    counterReason: 'Long range wins poke lanes & secures objective vision.',
    synergyReason: 'Q root setup for Caitlyn traps, Jhin W & Jarvan combos.'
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
    teamWarnings.push('⚠️ All AD so far — AP Pick strongly recommended');
  } else if (allyApCount >= 2 && allyAdCount === 0) {
    teamWarnings.push('⚠️ All AP so far — AD Pick strongly recommended');
  }
  if (cleanAllies.length >= 2 && allyFrontlineCount === 0) {
    teamWarnings.push('🛡️ Team lacks frontline / engage');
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
        traitNotes.push('Stops mobility');
      }
      if (enemyTankCount >= 2 && cand.tags.includes('anti_tank')) {
        score += 20;
        traitNotes.push('Anti-Tank DPS');
      }
      if (enemyAdCount >= 2 && (cand.tags.includes('anti_ad') || cand.tags.includes('tank'))) {
        score += 16;
        traitNotes.push('Strong vs AD team');
      }
      if (enemyApCount >= 2 && cand.tags.includes('anti_ap')) {
        score += 16;
        traitNotes.push('Strong vs AP team');
      }
      if (enemyHasHookOrEngage && (cand.tags.includes('disengage') || cand.tags.includes('spellshield'))) {
        score += 18;
        traitNotes.push('Counters hooks/engage');
      }
      if (cand.blindSafe) score += 3;
    }

    const badge = modeCounter === 'blind'
      ? 'Blind Pick'
      : (matchedEnemies.length > 0 ? `vs ${matchedEnemies.slice(0, 2).join(', ')}` : (traitNotes[0] || 'Comp Counter'));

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
        ? 'Safe blind pick with solid lane stability.'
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
        traitNotes.push('AP Balance');
      }
      if (allyApCount >= 2 && allyAdCount === 0 && cand.dmg === 'AD') {
        score += 16;
        traitNotes.push('AD Balance');
      }
      if (cleanAllies.length >= 2 && allyFrontlineCount === 0 && (cand.tags.includes('tank') || cand.tags.includes('frontline') || cand.tags.includes('engage'))) {
        score += 15;
        traitNotes.push('Frontline/Engage');
      }
      if (allyHasHyperOrStack && (cand.tags.includes('peel') || cand.tags.includes('enchanter') || cand.tags.includes('frontline'))) {
        score += 16;
        traitNotes.push('Peel for Carry');
      }
      if (allyHasKnockup && (candKey === 'yasuo' || cand.tags.includes('wombo'))) {
        score += 16;
        traitNotes.push('Knockup Wombo');
      }
      if (allyHasYasuo && cand.tags.includes('knockup')) {
        score += 24;
        traitNotes.push('Yasuo Setup');
      }
      if (allyHasEngage && (cand.tags.includes('wombo') || cand.tags.includes('assassin') || cand.tags.includes('hypercarry'))) {
        score += 14;
        traitNotes.push('Engage Follow-up');
      }
      if (cand.blindSafe) score += 2;
    }

    const badge = modeSynergy === 'blind'
      ? 'Flex Pick'
      : (matchedAllies.length > 0 ? `with ${matchedAllies.slice(0, 2).join(', ')}` : (traitNotes[0] || 'Team Fit'));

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
        ? 'Flexible pick that fits almost any team comp.'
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
