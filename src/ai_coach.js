const runeRecommender = require('./rune_recommender');

const VALID_STYLE_IDS = new Set([8000, 8100, 8200, 8300, 8400]);

const STYLE_NAMES = {
  8000: 'Precision',
  8100: 'Domination',
  8200: 'Sorcery',
  8300: 'Inspiration',
  8400: 'Resolve'
};

const STYLE_SLOTS = {
  8000: {
    keystones: new Set([8005, 8008, 8021, 8010]),
    row1: new Set([9101, 9111, 8009]),
    row2: new Set([9104, 9105, 9103]),
    row3: new Set([8014, 8017, 8299])
  },
  8100: {
    keystones: new Set([8112, 8128, 9923]),
    row1: new Set([8126, 8139, 8143]),
    row2: new Set([8137, 8140, 8141]),
    row3: new Set([8135, 8105, 8106])
  },
  8200: {
    keystones: new Set([8214, 8229, 8230, 8992]),
    row1: new Set([8224, 8226, 8275]),
    row2: new Set([8210, 8234, 8233]),
    row3: new Set([8237, 8232, 8236])
  },
  8300: {
    keystones: new Set([8351, 8360, 8369]),
    row1: new Set([8306, 8304, 8321]),
    row2: new Set([8313, 8352, 8345]),
    row3: new Set([8347, 8410, 8316])
  },
  8400: {
    keystones: new Set([8437, 8439, 8465]),
    row1: new Set([8446, 8463, 8401]),
    row2: new Set([8429, 8444, 8473]),
    row3: new Set([8451, 8453, 8242])
  }
};

const SHARD_SLOTS = [
  new Set([5008, 5005, 5007]),
  new Set([5008, 5010, 5001]),
  new Set([5011, 5013, 5001])
];

const PERK_NAMES = {
  // Precision
  8005: 'Press the Attack',
  8008: 'Lethal Tempo',
  8021: 'Fleet Footwork',
  8010: 'Conqueror',
  9101: 'Absorb Life',
  9111: 'Triumph',
  8009: 'Presence of Mind',
  9104: 'Legend: Alacrity',
  9105: 'Legend: Haste',
  9103: 'Legend: Bloodline',
  8014: 'Coup de Grace',
  8017: 'Cut Down',
  8299: 'Last Stand',
  // Domination
  8112: 'Electrocute',
  8128: 'Dark Harvest',
  9923: 'Hail of Blades',
  8126: 'Cheap Shot',
  8139: 'Taste of Blood',
  8143: 'Sudden Impact',
  8137: 'Sixth Sense',
  8140: 'Grisly Mementos',
  8141: 'Deep Ward',
  8135: 'Treasure Hunter',
  8105: 'Relentless Hunter',
  8106: 'Ultimate Hunter',
  // Sorcery
  8214: 'Summon Aery',
  8229: 'Arcane Comet',
  8230: 'Phase Rush',
  8992: 'Deathfire Touch',
  8224: 'Axiom Arcanist',
  8226: 'Manaflow Band',
  8275: 'Nimbus Cloak',
  8210: 'Transcendence',
  8234: 'Celerity',
  8233: 'Absolute Focus',
  8237: 'Scorch',
  8232: 'Waterwalking',
  8236: 'Gathering Storm',
  // Inspiration
  8351: 'Glacial Augment',
  8360: 'Unsealed Spellbook',
  8369: 'First Strike',
  8306: 'Hextech Flashtraption',
  8304: 'Magical Footwear',
  8321: 'Cash Back',
  8313: 'Triple Tonic',
  8352: 'Time Warp Tonic',
  8345: 'Biscuit Delivery',
  8347: 'Cosmic Insight',
  8410: 'Approach Velocity',
  8316: 'Jack of All Trades',
  // Resolve
  8437: 'Grasp of the Undying',
  8439: 'Aftershock',
  8465: 'Guardian',
  8446: 'Demolish',
  8463: 'Font of Life',
  8401: 'Shield Bash',
  8429: 'Conditioning',
  8444: 'Second Wind',
  8473: 'Bone Plating',
  8451: 'Overgrowth',
  8453: 'Revitalize',
  8242: 'Unflinching',
  // Stat Shards
  5008: 'Adaptive Force',
  5005: 'Attack Speed',
  5007: 'Ability Haste',
  5010: 'Move Speed',
  5001: 'HP Scaling',
  5011: 'HP Flat',
  5013: 'Tenacity'
};

const NO_MAGICAL_FOOTWEAR_CHAMPS = new Set([
  'yone', 'yasuo', 'irelia', 'kalista', 'cassiopeia', 'hecarim', 'draven', 'gwen'
]);

const NO_MAGE_KEYSTONE_CHAMPS = new Set([
  'gwen', 'yone', 'yasuo', 'irelia', 'jax', 'fiora', 'camille', 'riven',
  'aatrox', 'darius', 'garen', 'mordekaiser', 'sett', 'renekton', 'viego',
  'leesin', 'kayn', 'belveth', 'volibear', 'nasus', 'sion', 'chogath',
  'tryndamere', 'masteryi', 'nocturne', 'ambessa', 'katarina'
]);

const BANNED_MAGE_KEYSTONES = new Set([8229, 8214, 8369, 8128]);

const PURE_ADC_CHAMPS = new Set([
  'smolder', 'jinx', 'caitlyn', 'kaisa', 'ezreal', 'jhin', 'vayne', 'draven',
  'lucian', 'samira', 'tristana', 'kogmaw', 'xayah', 'aphelios', 'sivir',
  'zeri', 'twitch', 'varus', 'missfortune', 'kalista', 'nilah', 'yunara'
]);

function normChampKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getSecondaryRowIndex(styleId, perkId) {
  const slots = STYLE_SLOTS[styleId];
  if (!slots) return -1;
  if (slots.row1.has(perkId)) return 1;
  if (slots.row2.has(perkId)) return 2;
  if (slots.row3.has(perkId)) return 3;
  return -1;
}

function formatPerkPreview(primaryStyleId, subStyleId, perks) {
  const pName = STYLE_NAMES[primaryStyleId] || String(primaryStyleId);
  const sName = STYLE_NAMES[subStyleId] || String(subStyleId);
  const pList = perks.slice(0, 4).map((id) => PERK_NAMES[id] || id).join(' • ');
  const sList = perks.slice(4, 6).map((id) => PERK_NAMES[id] || id).join(' • ');
  const shards = perks.slice(6, 9).map((id) => PERK_NAMES[id] || id).join(' • ');
  return `${pName} (${pList}) | ${sName} (${sList}) | ${shards}`;
}

const RUNE_ID_CATALOG =
  'STYLE IDs: Precision=8000, Domination=8100, Sorcery=8200, Inspiration=8300, Resolve=8400.\n' +
  'KEYSTONES: 8005(PTA),8008(LethalTempo),8021(Fleet),8010(Conqueror) | ' +
  '8112(Electrocute),8128(DarkHarvest),9923(HailOfBlades) | ' +
  '8214(Aery),8229(Comet),8230(PhaseRush) | ' +
  '8351(Glacial),8360(Spellbook),8369(FirstStrike) | ' +
  '8437(Grasp),8439(Aftershock),8465(Guardian).\n' +
  'PRECISION: Row1[9101(AbsorbLife),9111(Triumph),8009(PoM)] Row2[9104(Alacrity),9105(Haste),9103(Bloodline)] Row3[8014(Coup),8017(CutDown),8299(LastStand)].\n' +
  'DOMINATION: Row1[8126(CheapShot),8139(TasteOfBlood),8143(SuddenImpact)] Row2[8137(SixthSense),8140(GrislyMementos),8141(DeepWard)] Row3[8135(TreasureHunter),8105(Relentless),8106(UltimateHunter)].\n' +
  'SORCERY: Row1[8224(AxiomArcanist),8226(Manaflow),8275(Nimbus)] Row2[8210(Transcendence),8234(Celerity),8233(AbsoluteFocus)] Row3[8237(Scorch),8232(Waterwalking),8236(GatheringStorm)].\n' +
  'INSPIRATION: Row1[8306(Hexflash),8304(MagicalFootwear),8321(CashBack)] Row2[8313(TripleTonic),8352(TimeWarp),8345(Biscuit)] Row3[8347(CosmicInsight),8410(ApproachVelocity),8316(JackOfAllTrades)].\n' +
  'RESOLVE: Row1[8446(Demolish),8463(FontOfLife),8401(ShieldBash)] Row2[8429(Conditioning),8444(SecondWind),8473(BonePlating)] Row3[8451(Overgrowth),8453(Revitalize),8242(Unflinching)].\n' +
  'STAT SHARDS (3 IDs): Row1[5008(Adaptive),5005(AS),5007(Haste)] Row2[5008(Adaptive),5010(MS),5001(HPScaling)] Row3[5011(HPFlat),5013(Tenacity),5001(HPScaling)].\n' +
  'SPELLS: 4(Flash),14(Ignite),12(Teleport),21(Barrier),7(Heal),3(Exhaust),11(Smite),6(Ghost),1(Cleanse).';

class AiCoach {
  constructor() {
    this.defaultModels = {
      gemini: 'gemini-3.5-flash-lite',
      openai: 'gpt-4o-mini',
      ollama: 'llama3.2'
    };
  }

  normalizeConfig(raw = {}) {
    const provider = ['gemini', 'openai', 'ollama'].includes(raw.provider) ? raw.provider : 'gemini';
    let model = (raw.model || '').trim().replace(/^models\//, '') || this.defaultModels[provider];
    if (provider === 'gemini' && model === 'gemini-2.5-flash') {
      model = this.defaultModels.gemini;
    }
    return {
      provider,
      model,
      geminiApiKey: (raw.geminiApiKey || '').trim(),
      openaiApiKey: (raw.openaiApiKey || '').trim(),
      ollamaUrl: (raw.ollamaUrl || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '')
    };
  }

  isRankedSoloOrFlex(obj) {
    if (!obj || typeof obj !== 'object') return false;
    const qid = Number(obj.queueId || 0);
    if (qid > 0) {
      return qid === 420 || qid === 440;
    }
    const cat = String(obj.queueCategory || '').toUpperCase();
    const label = String(obj.queueLabel || '').toLowerCase();
    if (label.includes('clash')) return false;
    return cat === 'SOLO' || cat === 'FLEX';
  }

  hasSupportItemInMatch(m) {
    const items = Array.isArray(m?.items) ? m.items : [];
    return items.some((it) => {
      const id = Number(typeof it === 'object' ? it?.id || it?.itemID : it) || 0;
      return id >= 3850 && id <= 3877;
    });
  }

  resolveMatchRole(m) {
    if (!m) return 'OTHER';
    const qid = Number(m.queueId || 0);
    const gm = String(m.gameMode || m.queueCategory || '').toUpperCase();
    if (qid === 450 || gm === 'ARAM') return 'ARAM';

    if (this.hasSupportItemInMatch(m)) return 'UTILITY';

    const rawRole = String(m.role || m.position || '').toUpperCase();
    const normRole = rawRole === 'SUPPORT' ? 'UTILITY' : rawRole === 'BOT' || rawRole === 'ADC' ? 'BOTTOM' : rawRole === 'MID' ? 'MIDDLE' : rawRole;
    const csPerMin = Number(m.csPerMin || 0);
    const vision = Number(m.visionScore || 0);
    const isPureAdc = PURE_ADC_CHAMPS.has(normChampKey(m.championName));

    // Check teammates in scoreboard for unambiguous Support Quest Item owner
    let myTeamList = [];
    if (m.scoreboard && (Array.isArray(m.scoreboard.BLUE) || Array.isArray(m.scoreboard.RED))) {
      const blue = Array.isArray(m.scoreboard.BLUE) ? m.scoreboard.BLUE : [];
      const red = Array.isArray(m.scoreboard.RED) ? m.scoreboard.RED : [];
      if (blue.some((p) => p?.isMe)) myTeamList = blue;
      else if (red.some((p) => p?.isMe)) myTeamList = red;
    }

    const teammateHasSupportItem = myTeamList.some((p) => !p?.isMe && this.hasSupportItemInMatch(p));
    if (teammateHasSupportItem) {
      if (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM'].includes(normRole)) return normRole;
      const otherBotExists = myTeamList.some(
        (p) => !p?.isMe && !this.hasSupportItemInMatch(p) && String(p?.role || '').toUpperCase() === 'BOTTOM'
      );
      if (isPureAdc || !otherBotExists) return 'BOTTOM';
      const taken = new Set(myTeamList.filter((p) => !p?.isMe).map((p) => String(p?.role || '').toUpperCase()));
      return ['BOTTOM', 'MIDDLE', 'TOP', 'JUNGLE'].find((r) => !taken.has(r)) || 'BOTTOM';
    }

    // Even without scoreboard, never trust a false UTILITY label on an ADC/carry without a support item
    const hasItemsData = Array.isArray(m.items) && m.items.length > 0;
    if (normRole === 'UTILITY' && (hasItemsData || vision < 16)) {
      if (csPerMin >= 3.8 || (vision < 16 && csPerMin >= 2.8) || (isPureAdc && csPerMin >= 2.5)) {
        return 'BOTTOM';
      }
    }

    if (normRole === 'UTILITY') return 'UTILITY';
    if (!teammateHasSupportItem) {
      if (vision >= 38 && csPerMin <= 3.5) return 'UTILITY';
      if (vision >= 22 && csPerMin <= 2.6) return 'UTILITY';
    }
    return normRole || 'OTHER';
  }

  isSupportMatchObj(m) {
    return this.resolveMatchRole(m) === 'UTILITY';
  }

  buildPrompt(type, payload) {
    const systemPrompt =
      'You are a sharp, analytical Challenger League of Legends coach writing in crisp, natural English. ' +
      'Always keep answers compact, directly actionable, and free of fluff. Use clear bullet points with short emojis. ' +
      'CRITICAL ROLE RULE: For the SUPPORT (UTILITY) role, low CS/min (0.5–2.5 CS/m) is completely normal and intended (support item!). ' +
      'NEVER criticize low CS/farm for support games or support mains — evaluate supports on Vision Score, Kill Participation (KP), warding, peel/engage, roaming, and deaths instead. ' +
      'Even in mixed role pools that include support games, never treat CS/min from support games as a farming weakness.';

    if (type === 'champSelect' || type === 'champSelectRunes') {
      const ROLE_MAP = {
        TOP: 'Top',
        JUNGLE: 'Jungle',
        MIDDLE: 'Mid',
        BOTTOM: 'ADC',
        UTILITY: 'Support'
      };
      const myRoleRaw = String(payload.selectedRole || payload.myPosition || 'MIDDLE').toUpperCase();
      const myRole = ROLE_MAP[myRoleRaw] || myRoleRaw;
      const myChamp = payload.myChampion?.name || 'Not picked yet';
      const allies = (payload.allyLobbyChamps || []).join(', ') || 'None visible yet';
      const enemies = (payload.enemyTeamChamps || []).join(', ') || 'None visible yet';
      const bans = (payload.bannedChamps || []).join(', ') || 'None';

      const teamLines = (payload.myTeam || [])
        .map(
          (p) =>
            `- ${p.isMe ? '[ME] ' : ''}${ROLE_MAP[String(p.position || '').toUpperCase()] || p.position}: ${p.champion?.name || 'Open'} (${p.rank}, ${p.winrate}% WR, Tags: ${(p.tags || []).map((t) => t.label).join(', ')})`
        )
        .join('\n');

      if (type === 'champSelectRunes') {
        const basePreset = payload.myBuildPreset || runeRecommender.getChampionBuildPreset(myChamp, myRoleRaw);
        const basePage = basePreset.runePage;
        const basePreview = formatPerkPreview(
          basePage.primaryStyleId,
          basePage.subStyleId,
          basePage.selectedPerkIds
        );
        const spell1Id = basePreset.spells?.[0] || 4;
        const spell2Id = basePreset.spells?.[1] || 12;
        const exampleJson = JSON.stringify({
          name: `PoroMac: AI ${myChamp.slice(0, 12)}`,
          primaryStyleId: basePage.primaryStyleId,
          subStyleId: basePage.subStyleId,
          selectedPerkIds: basePage.selectedPerkIds,
          spell1Id,
          spell2Id,
          summary: `${STYLE_NAMES[basePage.primaryStyleId]} / ${STYLE_NAMES[basePage.subStyleId]} • Anti-Counter`
        });

        return {
          systemPrompt,
          userPrompt:
            `I need the OPTIMAL ANTI-COUNTER RUNES for my League of Legends Champ Select (built on top of the curated meta base page!).\n` +
            `My Role: ${myRole}\n` +
            `My Champion: ${myChamp}\n` +
            `Enemy Team: ${enemies}\n` +
            `My Team: ${allies}\n\n` +
            `Curated Base Rune Page for ${myChamp}:\n` +
            `${basePreview}\n` +
            `IDs: primaryStyleId=${basePage.primaryStyleId}, subStyleId=${basePage.subStyleId}, selectedPerkIds=${JSON.stringify(basePage.selectedPerkIds)}\n\n` +
            `STRICT RULES (must follow!):\n` +
            `- LOCKED PRIMARY: Keep ${myChamp}'s curated primary tree & keystone! Only swap keystone to genuine meta alternatives (e.g. Fleet Footwork on Yone/Yasuo vs heavy ranged poke). NEVER pick Arcane Comet, Summon Aery, or First Strike on melee fighters (e.g. Gwen, Yone, Yasuo, Irelia, Jax, Fiora, Aatrox)!\n` +
            `- ANTI-COUNTER ADJUSTMENTS belong in the Secondary Tree + Stat Shards:\n` +
            `  • vs Poke/Ranged → Resolve (8400): Second Wind (8444) + Overgrowth (8451) (or Revitalize 8453 for healers/shielders)\n` +
            `  • vs Melee Burst/All-In → Resolve (8400): Bone Plating (8473) + Overgrowth (8451)\n` +
            `  • vs Heavy CC → Resolve (8400): Unflinching (8242) + Tenacity Shard (5013)\n` +
            `- NEVER pick Magical Footwear (8304) or Biscuits (8345) on boot-rush melee carries like Yone, Yasuo, Irelia, or Gwen!\n\n` +
            `Use ONLY valid IDs from this Riot catalog:\n${RUNE_ID_CATALOG}\n\n` +
            `First answer concisely in English (max 160 words):\n` +
            `1. ⚠️ **Matchup Threat**: Who counters ${myChamp} hardest?\n` +
            `2. 🛡️ **Rune Adjustments**: Which secondary runes / shards changed from the base page and why\n` +
            `3. ✨ **Spells & Starter Item** + **Lv. 1–6 Lane Plan**\n\n` +
            `Append this exact JSON block AT THE VERY END (9 valid perk IDs: [Keystone, P1, P2, P3, S1, S2, Shard1, Shard2, Shard3], S1 & S2 from 2 DIFFERENT rows!):\n` +
            `\`\`\`json\n` +
            `${exampleJson}\n` +
            `\`\`\``
        };
      }

      return {
        systemPrompt,
        userPrompt:
          `Analyze this League of Legends Champ Select lobby for me:\n` +
          `My Role: ${myRole}\n` +
          `My current pick/hover: ${myChamp}\n` +
          `Ally Picks: ${allies}\n` +
          `Enemy Picks: ${enemies}\n` +
          `BANNED Champions (NEVER suggest!): ${bans}\n` +
          `My Team Scouting:\n${teamLines || 'No data'}\n\n` +
          `Give me a crisp, crystal-clear lobby recommendation (max 240 words) in 4 points:\n` +
          `1. ⚔️ **Top 3 Counter Picks** for ${myRole} vs the enemy team (no banned/picked champs! Brief reason each)\n` +
          `2. 🤝 **Top 2 Team Synergy Picks** for ${myRole} fitting my team (engage, peel, AP/AD balance)\n` +
          `3. 🛡️ **If countered on ${myChamp} — Optimal Runes & Spells** (keystone, secondary tree, stat shards & starter item)\n` +
          `4. 🎯 **Win Condition & Early-Game Plan**`
      };
    }

    if (type === 'singleMatch') {
      const m = payload.match || {};
      if (!this.isRankedSoloOrFlex(m)) {
        throw new Error(
          `Single-match AI analysis is only available for Ranked Solo/Duo and Ranked Flex (this match is: ${m.queueLabel || m.queueCategory || 'Unknown'}).`
        );
      }
      const resolvedRole = this.resolveMatchRole(m);
      const isSupport = resolvedRole === 'UTILITY';
      const isAdc = resolvedRole === 'BOTTOM';
      const ROLE_DISPLAY = {
        TOP: 'TOP',
        JUNGLE: 'JUNGLE',
        MIDDLE: 'MID',
        BOTTOM: 'ADC (BOTTOM)',
        UTILITY: 'SUPPORT (UTILITY — CS is NOT relevant!)'
      };
      const roleLabel = ROLE_DISPLAY[resolvedRole] || resolvedRole || 'Unknown';
      const durMin = Math.round((m.gameDuration || 0) / 60);
      const det = m.details || {};
      const blueList = Array.isArray(m.scoreboard?.BLUE) ? m.scoreboard.BLUE : [];
      const redList = Array.isArray(m.scoreboard?.RED) ? m.scoreboard.RED : [];
      const myTeamIsRed = redList.some((p) => p?.isMe);
      const myTeamList = myTeamIsRed ? redList : blueList;
      const enemyTeamList = myTeamIsRed ? blueList : redList;
      const meSb = myTeamList.find((p) => p?.isMe) || null;

      const myTeamKills = myTeamList.reduce((s, p) => s + (Number(p?.kills) || 0), 0);
      const enemyTeamKills = enemyTeamList.reduce((s, p) => s + (Number(p?.kills) || 0), 0);
      const myInvolvement = (Number(m.kills) || 0) + (Number(m.assists) || 0);
      const computedKp = myTeamKills > 0 ? Math.min(100, Math.round((myInvolvement / myTeamKills) * 100)) : null;
      const kp = computedKp !== null ? computedKp : (det.kp ?? meSb?.kp ?? 'unknown');
      const kpDisplay = myTeamKills > 0 ? `${kp}% (${myInvolvement}/${myTeamKills} Team Kills)` : `${kp}%`;

      const dmgShare = det.dmgShare ?? meSb?.dmgShare ?? 'unknown';
      const wardsPlaced = det.wardsPlaced ?? meSb?.wardsPlaced ?? m.wardsPlaced ?? 'unknown';
      const wardsKilled = det.wardsKilled ?? meSb?.wardsKilled ?? m.wardsKilled ?? 'unknown';
      const controlWards = det.controlWards ?? meSb?.controlWards ?? m.controlWards ?? 'unknown';
      const lanePhase = m.lanePhase ? `${m.lanePhase.me}:${m.lanePhase.opp}` : 'unknown';
      const opTag = m.opTag || (m.opRank ? `Rank ${m.opRank}/10` : 'unknown');

      const fmtTeamLine = (p) => {
        const supTag = this.hasSupportItemInMatch(p) ? ' [SUP-ITEM]' : '';
        const roleTag = p?.role ? `${p.role}` : '';
        const visTxt = p?.visionScore !== undefined ? `, ${p.visionScore} Vis` : '';
        const csTxt = p?.cs !== undefined ? `, ${p.cs} CS` : '';
        return `${p.isMe ? '[ME] ' : ''}${roleTag ? `${roleTag} ` : ''}${p.championName}${supTag} ${p.kills}/${p.deaths}/${p.assists} (${Math.round((p.dmg || 0) / 1000)}k DMG${csTxt}${visTxt})`;
      };
      const myTeamStr = myTeamList.map(fmtTeamLine).join(', ');
      const enemyTeamStr = enemyTeamList.map(fmtTeamLine).join(', ');

      const isEarlyStomp =
        (durMin > 0 && durMin <= 19 && enemyTeamKills >= myTeamKills + 10) ||
        (!m.win && durMin > 0 && durMin <= 18);
      const contextNotes = [];
      if (isEarlyStomp) {
        contextNotes.push(
          `Match Context: Early surrender / one-sided stomp (${durMin} min, Team Kills ${myTeamKills} vs ${enemyTeamKills}) — evaluate fairly under stomp/weakside conditions (survival, CS under pressure, damage share) instead of unrealistic late-game expectations.`
        );
      }
      if (isAdc) {
        contextNotes.push(
          'IMPORTANT: Player was ADC (NOT Support)! Do NOT criticize missing support wards/Control Wards as a main mistake — primarily evaluate CS/farm, deaths/survival, damage share, positioning, and any 1v2/weakside context.'
        );
      }
      const contextBlock = contextNotes.length ? `${contextNotes.join('\n')}\n` : '';

      const farmOrVisionLine = isSupport
        ? `Vision Score: ${m.visionScore || 0} | Wards Placed: ${wardsPlaced} | Wards Cleared: ${wardsKilled} | Control Wards: ${controlWards}`
        : `CS: ${m.cs || 0} (${m.csPerMin || 0}/m) | Vision Score: ${m.visionScore || 0} (Control Wards: ${controlWards})`;
      const waSum = m.wardAnalysis?.summary;
      const wardAnalysisLine = (isSupport && waSum?.totalWards > 0)
        ? `Ward Placement Analysis: Grade ${waSum.grade} (${waSum.avgScore}/100) | ${waSum.optimalCount} optimal, ${waSum.okCount} OK, ${waSum.suboptimalCount} improvable` +
          (waSum.takeaways?.length ? ` | Key Findings: ${waSum.takeaways.join(' / ')}` : '') + '\n'
        : '';

      return {
        systemPrompt,
        userPrompt:
          `Create an honest, actionable SINGLE-MATCH ANALYSIS for this League of Legends game:\n` +
          `Result: ${m.win ? 'VICTORY' : 'DEFEAT'} | Mode: ${m.queueLabel || m.queueCategory || 'Normal'} | Duration: ${durMin} min\n` +
          `Champion: ${m.championName} (Lv. ${m.champLevel || '?'}) | Role: ${roleLabel}\n` +
          `KDA: ${m.kills}/${m.deaths}/${m.assists} (${m.kdaRatio} KDA) | OP Rank: ${opTag} | Lane Phase: ${lanePhase}\n` +
          `${farmOrVisionLine}\n` +
          wardAnalysisLine +
          `Damage: ${m.damageDealt || 0} (${dmgShare}% Team) | Kill Participation (KP): ${kpDisplay} | Gold: ${m.goldEarned || 0}\n` +
          contextBlock +
          (myTeamStr ? `My Team: ${myTeamStr}\n` : '') +
          (enemyTeamStr ? `Enemy Team: ${enemyTeamStr}\n` : '') +
          (m.matchNote ? `Player's note: "${m.matchNote}"\n` : '') +
          `\nRespond in exactly these 3 clear blocks (max 240 words):\n` +
          `1. ✅ **What you did WELL** (2–3 concrete strengths citing your actual match stats)\n` +
          `2. ❌ **What went WRONG / Concrete mistakes** (2–3 honest, direct critiques based on the stats${isSupport ? ' — do NOT criticize CS, player was Support!' : isAdc ? ' — player was ADC, NOT Support! Do NOT flag missing support wards as a main flaw!' : ''})\n` +
          `3. 🎯 **Takeaway & 1 concrete tip** for this exact matchup next time`
      };
    }

    if (type === 'postGame') {
      if (!this.isRankedSoloOrFlex(payload)) {
        throw new Error(
          `Post-game AI analysis is only available for Ranked Solo/Duo and Ranked Flex (current match: ${payload.queueLabel || payload.queueCategory || payload.gameMode || 'Unknown'}).`
        );
      }
      const queueLabel =
        payload.queueLabel ||
        (Number(payload.queueId) === 420 ? 'Ranked Solo/Duo' : 'Ranked Flex 5v5');
      const me = payload.me || {};
      const resolvedPgRole = this.resolveMatchRole({ ...me, scoreboard: payload.teams });
      const isSupport = resolvedPgRole === 'UTILITY';
      const roleLabel = isSupport
        ? 'SUPPORT (UTILITY — CS is NOT relevant here!)'
        : resolvedPgRole === 'BOTTOM'
          ? 'ADC (BOTTOM)'
          : resolvedPgRole || 'Unknown';
      const csLine = isSupport
        ? `Vision Score: ${me.visionScore} (Wards: ${me.wardsPlaced || 0} placed / ${me.wardsKilled || 0} cleared)`
        : `CS: ${me.cs} (${me.csPerMin}/m) | Vision: ${me.visionScore}`;
      const pgBlue = Array.isArray(payload.teams?.BLUE) ? payload.teams.BLUE : [];
      const pgRed = Array.isArray(payload.teams?.RED) ? payload.teams.RED : [];
      const pgMyTeam = pgRed.some((p) => p?.isMe) ? pgRed : pgBlue;
      const pgTeamKills = pgMyTeam.reduce((s, p) => s + (Number(p?.kills) || 0), 0);
      const pgInv = (Number(me.kills) || 0) + (Number(me.assists) || 0);
      const pgKp = pgTeamKills > 0 ? `${Math.min(100, Math.round((pgInv / pgTeamKills) * 100))}% (${pgInv}/${pgTeamKills} Team Kills)` : `${me.kp}%`;

      const moments = (payload.keyMoments || [])
        .slice(0, 12)
        .map((m) => `- ${Math.floor(m.timeSec / 60)}:${String(m.timeSec % 60).padStart(2, '0')} ${m.title} (${m.detail})`)
        .join('\n');
      const blue = (payload.teams?.BLUE || [])
        .map((p) => `${p.champion?.name} ${p.kills}/${p.deaths}/${p.assists} (${Math.round((p.damageDealt || 0) / 1000)}k DMG)`)
        .join(', ');
      const red = (payload.teams?.RED || [])
        .map((p) => `${p.champion?.name} ${p.kills}/${p.deaths}/${p.assists} (${Math.round((p.damageDealt || 0) / 1000)}k DMG)`)
        .join(', ');
      const pgWaSum = payload.wardAnalysis?.summary;
      const pgWardLine = pgWaSum?.totalWards > 0
        ? `Ward Placement Analysis: Grade ${pgWaSum.grade} (${pgWaSum.avgScore}/100) | ${pgWaSum.optimalCount} optimal, ${pgWaSum.okCount} OK, ${pgWaSum.suboptimalCount} improvable` +
          (pgWaSum.takeaways?.length ? ` | Key Findings: ${pgWaSum.takeaways.join(' / ')}` : '') + '\n'
        : '';

      return {
        systemPrompt,
        userPrompt:
          `Analyze this finished League of Legends ranked match (${queueLabel}):\n` +
          `Result: ${payload.win ? 'VICTORY' : 'DEFEAT'} (${Math.round((payload.gameDuration || 0) / 60)} min)\n` +
          `Player: ${me.champion?.name} | Role: ${roleLabel}\n` +
          `KDA: ${me.kills}/${me.deaths}/${me.assists} (${me.kdaRatio}) | ${csLine} | ` +
          `Damage: ${me.damageDealt} (${me.dmgShare}% Team) | KP: ${pgKp}\n` +
          pgWardLine +
          `Blue Team: ${blue}\nRed Team: ${red}\n` +
          `Key Moments:\n${moments || 'No timeline events'}\n\n` +
          `Give a concise post-game coaching review (max 180 words) in 4 points:\n` +
          `1. ✅ **What went well**\n` +
          `2. 💀 **Biggest mistake / Death review**\n` +
          `3. 🧠 **Macro & Impact rating** (${isSupport ? 'vision, KP, roams & teamfight peel/engage — do not mention CS' : 'farm, vision, teamfights'})\n` +
          `4. 🎯 **1 concrete focus for next match**`
      };
    }

    if (type === 'profile') {
      const matches = (payload.matches || [])
        .filter((m) => this.isRankedSoloOrFlex(m))
        .slice(0, 30);
      if (matches.length === 0) {
        throw new Error(
          'No Ranked Solo/Duo or Ranked Flex games found for AI analysis. Normals, ARAM, Arena & Clash are excluded automatically.'
        );
      }
      const total = matches.length;
      const soloCount = matches.filter(
        (m) => Number(m.queueId) === 420 || (!Number(m.queueId) && String(m.queueCategory || '').toUpperCase() === 'SOLO')
      ).length;
      const flexCount = total - soloCount;
      const wins = matches.filter((m) => m.win).length;
      const wr = total > 0 ? Math.round((wins / total) * 100) : 0;
      const kills = matches.reduce((s, m) => s + (m.kills || 0), 0);
      const deaths = matches.reduce((s, m) => s + (m.deaths || 0), 0);
      const assists = matches.reduce((s, m) => s + (m.assists || 0), 0);
      const kda = ((kills + assists) / Math.max(1, deaths)).toFixed(2);
      const avgVis = total > 0 ? (matches.reduce((s, m) => s + (m.visionScore || 0), 0) / total).toFixed(1) : '0';

      const isSupportMatch = (m) => this.isSupportMatchObj(m);

      const supportMatches = matches.filter(isSupportMatch);
      const carryMatches = matches.filter((m) => !isSupportMatch(m) && String(m.role || '').toUpperCase() !== 'ARAM');
      const mostlySupport = total > 0 && supportMatches.length / total >= 0.5;
      const avgCarryCs =
        carryMatches.length > 0
          ? (carryMatches.reduce((s, m) => s + (m.csPerMin || 0), 0) / carryMatches.length).toFixed(1)
          : null;
      const avgSupportVis =
        supportMatches.length > 0
          ? (supportMatches.reduce((s, m) => s + (m.visionScore || 0), 0) / supportMatches.length).toFixed(1)
          : null;

      const ROLE_NAMES = {
        TOP: 'Top',
        JUNGLE: 'Jungle',
        MIDDLE: 'Mid',
        BOTTOM: 'ADC',
        UTILITY: 'Support',
        ARAM: 'ARAM',
        OTHER: 'Other'
      };

      const champStats = {};
      const roleStats = {};
      for (const m of matches) {
        const cn = m.championName || 'Unknown';
        if (!champStats[cn]) champStats[cn] = { g: 0, w: 0 };
        champStats[cn].g++;
        if (m.win) champStats[cn].w++;

        const rn = isSupportMatch(m) ? 'UTILITY' : this.resolveMatchRole(m);
        if (!roleStats[rn]) roleStats[rn] = { g: 0, w: 0 };
        roleStats[rn].g++;
        if (m.win) roleStats[rn].w++;
      }

      const champLines = Object.entries(champStats)
        .sort((a, b) => b[1].g - a[1].g)
        .slice(0, 6)
        .map(([c, s]) => `${c}: ${s.g}G (${Math.round((s.w / s.g) * 100)}% WR)`)
        .join(', ');

      const roleLines = Object.entries(roleStats)
        .sort((a, b) => b[1].g - a[1].g)
        .map(([r, s]) => `${ROLE_NAMES[r] || r}: ${Math.round((s.g / Math.max(1, total)) * 100)}% (${Math.round((s.w / s.g) * 100)}% WR)`)
        .join(', ');

      const farmMetricLine = mostlySupport
        ? `Support share: ${Math.round((supportMatches.length / total) * 100)}% (Avg Support Vision Score: ${avgSupportVis || avgVis} — CS is irrelevant on Support!)`
        : avgCarryCs
        ? `Avg CS/m (lane/jungle excluding support): ${avgCarryCs} | Avg Vision: ${avgVis}`
        : `Avg Vision: ${avgVis}`;

      return {
        systemPrompt,
        userPrompt:
          `Analyze the player trend for ${payload.riotId || 'Summoner'} ` +
          `(SoloQ: ${payload.soloRank || 'Unranked'}, Flex: ${payload.flexRank || 'Unranked'}, Filter: ${payload.filterDesc || 'All games'}):\n` +
          `Sample: ${total} ranked games (${soloCount} Solo/Duo, ${flexCount} Flex) | Winrate: ${wr}% (${wins}W/${total - wins}L) | Avg KDA: ${kda} | ${farmMetricLine}\n` +
          `Role distribution: ${roleLines || 'none'}\n` +
          `Top champions: ${champLines || 'none'}\n\n` +
          `Give a sharp profile & climb analysis (max 210 words) in 4 points:\n` +
          `1. 💪 **Your biggest strengths**\n` +
          `2. 🕳️ **Biggest LP leaks / weaknesses**${mostlySupport ? ' (do NOT criticize CS — player is Support!)' : ''}\n` +
          `3. 🏆 **Champion pool & role recommendation** (who to keep, who to drop)\n` +
          `4. 📈 **Concrete climb plan for the next 10 games**`
      };
    }

    return {
      systemPrompt,
      userPrompt: 'Reply briefly with: "AI Coach connected successfully! Ready for your League analysis."'
    };
  }

  extractValidatedRunePage(rawText, champName = 'AI', role = 'MIDDLE', basePreset = null) {
    if (!rawText) return { cleanText: '', aiRunePage: null };
    const jsonMatch = rawText.match(/```json\s*([\s\S]*?)\s*```/i) || rawText.match(/(\{[\s\S]*"selectedPerkIds"[\s\S]*\})/);
    if (!jsonMatch) return { cleanText: rawText.trim(), aiRunePage: null };

    const cleanText = rawText.replace(jsonMatch[0], '').trim();
    const resolvedPreset = basePreset?.runePage
      ? basePreset
      : runeRecommender.getChampionBuildPreset(champName, role);
    const base = resolvedPreset.runePage;
    const champKey = normChampKey(champName);

    try {
      const parsed = JSON.parse(jsonMatch[1]);
      let pStyle = Number(parsed.primaryStyleId);
      let sStyle = Number(parsed.subStyleId);
      const rawPerks = Array.isArray(parsed.selectedPerkIds) ? parsed.selectedPerkIds.map((n) => Number(n)) : [];

      if (rawPerks.length !== 9) {
        return { cleanText, aiRunePage: null };
      }

      const finalPerks = [...rawPerks];

      // 1. Validate Primary Tree (style + keystone + row1/row2/row3) & enforce champion class guardrails
      const pSlots = STYLE_SLOTS[pStyle];
      const primaryStructValid =
        Boolean(pSlots) &&
        pSlots.keystones.has(finalPerks[0]) &&
        pSlots.row1.has(finalPerks[1]) &&
        pSlots.row2.has(finalPerks[2]) &&
        pSlots.row3.has(finalPerks[3]);
      const bannedMageKeystone =
        NO_MAGE_KEYSTONE_CHAMPS.has(champKey) && BANNED_MAGE_KEYSTONES.has(finalPerks[0]);

      if (!primaryStructValid || bannedMageKeystone) {
        pStyle = base.primaryStyleId;
        finalPerks[0] = base.selectedPerkIds[0];
        finalPerks[1] = base.selectedPerkIds[1];
        finalPerks[2] = base.selectedPerkIds[2];
        finalPerks[3] = base.selectedPerkIds[3];
      }

      // 2. Validate Secondary Tree (differs from primary, both valid & from 2 DIFFERENT rows)
      //    & enforce NO_MAGICAL_FOOTWEAR_CHAMPS guardrail
      const bannedFootwearOrInsp =
        NO_MAGICAL_FOOTWEAR_CHAMPS.has(champKey) &&
        (sStyle === 8300 || finalPerks[4] === 8304 || finalPerks[5] === 8304);

      if (bannedFootwearOrInsp) {
        if (pStyle !== 8400) {
          sStyle = 8400;
          if (base.subStyleId === 8400) {
            finalPerks[4] = base.selectedPerkIds[4];
            finalPerks[5] = base.selectedPerkIds[5];
          } else {
            finalPerks[4] = 8444; // Second Wind
            finalPerks[5] = 8451; // Overgrowth
          }
        } else {
          sStyle = base.subStyleId !== pStyle ? base.subStyleId : 8000;
          finalPerks[4] = base.selectedPerkIds[4];
          finalPerks[5] = base.selectedPerkIds[5];
        }
      }

      const secRowA = getSecondaryRowIndex(sStyle, finalPerks[4]);
      const secRowB = getSecondaryRowIndex(sStyle, finalPerks[5]);
      const secStructValid =
        VALID_STYLE_IDS.has(sStyle) &&
        sStyle !== pStyle &&
        secRowA > 0 &&
        secRowB > 0 &&
        secRowA !== secRowB;

      if (!secStructValid) {
        sStyle = base.subStyleId !== pStyle ? base.subStyleId : (pStyle === 8400 ? 8000 : 8400);
        if (base.subStyleId === sStyle) {
          finalPerks[4] = base.selectedPerkIds[4];
          finalPerks[5] = base.selectedPerkIds[5];
        } else if (sStyle === 8400) {
          finalPerks[4] = 8444;
          finalPerks[5] = 8451;
        } else {
          finalPerks[4] = 9111;
          finalPerks[5] = 8299;
        }
      }

      // 3. Validate Stat Shards per slot (perks[6..8])
      for (let i = 0; i < 3; i++) {
        if (!SHARD_SLOTS[i].has(finalPerks[6 + i])) {
          finalPerks[6 + i] = base.selectedPerkIds[6 + i];
        }
      }

      const s1 = Number(parsed.spell1Id) || resolvedPreset.spells?.[0] || 4;
      const s2 = Number(parsed.spell2Id) || resolvedPreset.spells?.[1] || 0;
      const sanitized = primaryStructValid && !bannedMageKeystone && !bannedFootwearOrInsp && secStructValid;
      const summaryBase = `${STYLE_NAMES[pStyle]} / ${STYLE_NAMES[sStyle]}`;
      const keystoneName = PERK_NAMES[finalPerks[0]] || '';
      const summary = sanitized
        ? String(parsed.summary || `${summaryBase} • ${keystoneName}`)
        : `${summaryBase} • ${keystoneName} (corrected)`;

      return {
        cleanText,
        aiRunePage: {
          name: String(parsed.name || `PoroMac: AI ${champName}`).slice(0, 25),
          primaryStyleId: pStyle,
          subStyleId: sStyle,
          selectedPerkIds: finalPerks,
          summary,
          perkPreview: formatPerkPreview(pStyle, sStyle, finalPerks),
          sanitized: !sanitized,
          spells: s2 > 0 && s2 !== s1 ? { spell1Id: s1, spell2Id: s2 } : null
        }
      };
    } catch (e) {
      // Malformed JSON — still return clean coaching text
    }
    return { cleanText, aiRunePage: null };
  }

  async analyze(type, payload, rawConfig) {
    const cfg = this.normalizeConfig(rawConfig);
    const { systemPrompt, userPrompt } = this.buildPrompt(type, payload);

    let result;
    if (cfg.provider === 'gemini') {
      if (!cfg.geminiApiKey) {
        throw new Error('No Gemini API key configured. Please enter it in PoroMac Hub (👤 Accounts → 🤖 AI Coach Settings).');
      }
      result = await this.callGemini(cfg, systemPrompt, userPrompt);
    } else if (cfg.provider === 'openai') {
      if (!cfg.openaiApiKey) {
        throw new Error('No OpenAI API key configured. Please enter it in PoroMac Hub (👤 Accounts → 🤖 AI Coach Settings).');
      }
      result = await this.callOpenAI(cfg, systemPrompt, userPrompt);
    } else if (cfg.provider === 'ollama') {
      result = await this.callOllama(cfg, systemPrompt, userPrompt);
    } else {
      throw new Error(`Unknown AI provider: ${cfg.provider}`);
    }

    if (type === 'champSelectRunes' && result?.text) {
      const { cleanText, aiRunePage } = this.extractValidatedRunePage(
        result.text,
        payload?.myChampion?.name || 'AI',
        payload?.selectedRole || payload?.myPosition || 'MIDDLE',
        payload?.myBuildPreset || null
      );
      return { ...result, text: cleanText, aiRunePage };
    }
    return result;
  }

  async fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s — AI server is not responding right now. Please try again.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async callGemini(cfg, systemPrompt, userPrompt) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
    const res = await this.fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.5, maxOutputTokens: 1024 }
        })
      },
      25000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
    }
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    if (!text) throw new Error('Received empty response from Gemini (possible rate limit or filter).');
    return { provider: 'Gemini', model: cfg.model, text };
  }

  async callOpenAI(cfg, systemPrompt, userPrompt) {
    const res = await this.fetchWithTimeout(
      'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.openaiApiKey}`
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.5,
          max_tokens: 1024,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      },
      25000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenAI HTTP ${res.status}`);
    }
    const text = data?.choices?.[0]?.message?.content || '';
    if (!text) throw new Error('Received empty response from OpenAI.');
    return { provider: 'OpenAI', model: cfg.model, text };
  }

  async callOllama(cfg, systemPrompt, userPrompt) {
    let res;
    try {
      res = await this.fetchWithTimeout(
        `${cfg.ollamaUrl}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: cfg.model,
            stream: false,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ]
          })
        },
        45000
      );
    } catch (err) {
      throw new Error(err.message || `Local Ollama at ${cfg.ollamaUrl} is unreachable. Is Ollama running?`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Ollama HTTP ${res.status} (is model "${cfg.model}" installed via "ollama pull ${cfg.model}"?)`);
    }
    const text = data?.message?.content || '';
    if (!text) throw new Error('Received empty response from Ollama.');
    return { provider: 'Ollama (Local)', model: cfg.model, text };
  }
}

module.exports = { AiCoach };
