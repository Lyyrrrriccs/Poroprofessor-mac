const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AccountStore } = require('../src/account_store');
const stackTracker = require('../src/stack_tracker');
const runeRecommender = require('../src/rune_recommender');
const { BuildAdvisor } = require('../src/build_advisor');
const analyticsEngine = require('../src/analytics_engine');
const draftAdvisor = require('../src/draft_advisor');
const wardAnalyzer = require('../src/ward_analyzer');
const objectiveNotifier = require('../src/objective_notifier');
const waveTimer = require('../src/wave_timer');
const macroCoach = require('../src/macro_coach');
const lolalyticsClient = require('../src/lolalytics_client');
const { parseChatLinesForEnemyPings } = require('../src/chat_ping_watcher');
const { LcuConnector } = require('../src/lcu_connector');

test('AccountStore: atomic save, settings deep-merge, HUD reset, LP dedupe & JSON/CSV backup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-v030-'));
  try {
    const store = new AccountStore(dir);
    const acc = store.addAccount({ riotId: 'Tobias#EUW', region: 'EUW1', label: 'Main' });

    // Settings deep-merge & resetHudPositions
    const s1 = store.saveSettings({
      autoAcceptQueue: true,
      hotkeys: { toggleOverlay: 'CommandOrControl+Alt+O' },
      hud: { opacity: 0.8, positions: { jungle: { x: 40, y: 20 } } }
    });
    assert.equal(s1.autoAcceptQueue, true);
    assert.equal(s1.hotkeys.toggleOverlay, 'CommandOrControl+Alt+O');
    assert.equal(s1.hotkeys.openHub, 'CommandOrControl+Shift+P'); // preserved
    assert.equal(s1.hud.opacity, 0.8);
    assert.deepEqual(s1.hud.positions.jungle, { x: 40, y: 20 });

    const s2 = store.resetHudPositions();
    assert.deepEqual(s2.hud.positions, {});
    assert.equal(s2.hud.opacity, 0.8);

    // LP snapshots deduplication
    store.recordLpSnapshot(acc.id, { queue: 'SOLO', tier: 'GOLD', division: 'II', lp: 45, wins: 10, losses: 8, ts: 1000 });
    store.recordLpSnapshot(acc.id, { queue: 'SOLO', tier: 'GOLD', division: 'II', lp: 45, wins: 10, losses: 8, ts: 2000 });
    store.recordLpSnapshot(acc.id, { queue: 'SOLO', tier: 'GOLD', division: 'II', lp: 68, wins: 11, losses: 8, ts: 3000 });
    assert.equal(store.getLpHistory(acc.id).length, 2);

    // Matches & backup export/import
    store.setRiotApiKey('RGAPI-secret-should-not-export');
    store.mergeMatches(acc.id, [
      { gameId: 5001, gameCreation: 1700000000000, championName: 'Smolder', win: true, kills: 8, deaths: 2, assists: 5, cs: 210, csPerMin: 8.4, gameDuration: 1500, role: 'BOTTOM' }
    ]);
    store.saveMatchStackCheckpoints(acc.id, 5001, { manualStacks: { '15': 148 }, matchNote: 'Strong lane' });

    const backup = store.exportArchivePayload();
    assert.equal(backup.format, 'poromac-backup-v1');
    assert.equal('riotApiKey' in backup, false);

    // Import into fresh store
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-v030-imp-'));
    try {
      const store2 = new AccountStore(dir2);
      const summary = store2.importArchivePayload(backup);
      assert.equal(summary.accountsAdded, 1);
      assert.equal(summary.totalMatches, 1);
      const m = store2.getArchivedMatch(acc.id, 5001);
      assert.equal(m.manualStacks['15'], 148);
      assert.equal(m.matchNote, 'Strong lane');
      assert.equal(store2.getLpHistory(acc.id).length, 2);
      const csv = store2.exportMatchesCsv(acc.id);
      assert.ok(csv.includes('Stacks15m'));
      assert.ok(csv.includes('Smolder'));
      assert.ok(csv.includes('148'));
      assert.ok(csv.includes('Strong lane'));
      assert.equal(fs.existsSync(path.join(dir2, 'poromac-accounts.json.tmp')), false);
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stack_tracker: timeline priority and live stack pace status/ETA', () => {
  const tl = stackTracker.computeStackTimeline({
    championName: 'Smolder',
    durationSec: 1500,
    manualCheckpoints: { '15': 145 },
    fallbackStats: { cs: 200, kills: 5, assists: 5 }
  });
  assert.equal(tl.checkpoints['15'].stacks, 145);
  assert.equal(tl.checkpoints['15'].source, 'manual');

  const ahead = stackTracker.computeLiveStackPace({
    championName: 'Smolder',
    gameTimeSec: 900, // 15m -> target 125
    cs: 155,
    kills: 5,
    assists: 4
  });
  assert.ok(ahead);
  assert.equal(ahead.champion.id, 'Smolder');
  assert.equal(ahead.targetAtNow, 125);
  assert.equal(ahead.status, 'AHEAD');
  assert.equal(ahead.nextMilestone, 225);
  assert.ok(ahead.etaMinute > 15);

  const nonStack = stackTracker.computeLiveStackPace({ championName: 'Ahri', gameTimeSec: 600, cs: 80 });
  assert.equal(nonStack, null);
});

test('rune_recommender: curated presets, unknown fallback & counter advice', () => {
  for (const name of ['Smolder', 'Nasus', 'Ahri', 'Senna']) {
    const p = runeRecommender.getChampionBuildPreset(name);
    assert.equal(p.curated, true, `${name} should be curated`);
    assert.equal(p.runePage.selectedPerkIds.length, 9);
    assert.equal(p.spells.length, 2);
    assert.ok(p.skillOrder.includes('>'));
  }

  const fb = runeRecommender.getChampionBuildPreset('UnknownHeroXYZ', 'BOTTOM');
  assert.equal(fb.curated, false);
  assert.equal(fb.runePage.selectedPerkIds.length, 9);

  const advice = runeRecommender.getCounterAndBanAdvice({
    myChampName: 'Smolder',
    myRole: 'BOTTOM',
    enemyTeamChamps: ['Soraka', 'Ornn', 'Sion', 'Nautilus', 'Leona'],
    userTopChampions: ['Ahri']
  });
  assert.ok(advice.suggestedBans.includes('Caitlyn'));
  assert.ok(advice.teamCompNotes.some((n) => n.includes('Anti-Heal')));
  assert.ok(advice.teamCompNotes.some((n) => n.includes('Anti-Tank')));
  assert.ok(advice.teamCompNotes.some((n) => n.includes('Tenacity')));
});

test('build_advisor: live Data Dragon override & Smolder core progression', () => {
  const advisor = new BuildAdvisor('16.22.1');
  const loaded = advisor.loadLiveItemData({
    data: {
      3508: { name: 'Essence Reaver Live', gold: { total: 2950 }, from: [1037, 3133] }
    }
  });
  assert.equal(loaded, 1);
  assert.equal(advisor.getItemMeta(3508).cost, 2950);
  assert.equal(advisor.getItemMeta(3508).name, 'Essence Reaver Live');

  const rec = advisor.generateRecommendations({
    championName: 'Smolder',
    position: 'BOTTOM',
    currentGold: 1500,
    ownedItems: [],
    enemyTeam: [{ championName: 'Jinx', kills: 1, deaths: 1, assists: 0 }]
  });
  assert.ok(rec.nextItems.some((it) => it.id === 3508 || it.id === 3161 || it.id === 3158));
});

test('analytics_engine: rank score, session delta, stack benchmarks & duo synergy', () => {
  assert.equal(analyticsEngine.computeRankScore('GOLD', 'II', 50), 1450);
  assert.ok(analyticsEngine.computeRankScore('EMERALD', 'IV', 0) > analyticsEngine.computeRankScore('PLATINUM', 'I', 99));

  const now = Date.now();
  let hist = [];
  hist = analyticsEngine.appendLpSnapshot(hist, { queue: 'SOLO', tier: 'GOLD', division: 'II', lp: 40, wins: 5, losses: 5, ts: now - 3600_000 * 14 });
  hist = analyticsEngine.appendLpSnapshot(hist, { queue: 'SOLO', tier: 'GOLD', division: 'I', lp: 10, wins: 8, losses: 6, ts: now - 600_000 });
  const matches = [
    {
      gameId: 1,
      queueId: 420,
      queueCategory: 'SOLO',
      gameCreation: now - 3600_000 * 2,
      championName: 'Smolder',
      win: true,
      stackSummary: { champion: { passiveName: 'Dragon Practice', unit: 'Stacks', icon: '🐉' }, checkpoints: { '10': { stacks: 70 }, '15': { stacks: 120 }, '20': { stacks: 200 }, end: { stacks: 260 } } },
      scoreboard: {
        BLUE: [
          { name: 'Tobias#EUW', isMe: true, kills: 10, deaths: 2, assists: 5 },
          { name: 'BestDuo#EUW', isMe: false, kills: 2, deaths: 1, assists: 14 }
        ],
        RED: []
      }
    },
    {
      gameId: 2,
      queueId: 420,
      queueCategory: 'SOLO',
      gameCreation: now - 3600_000,
      championName: 'Smolder',
      win: true,
      stackSummary: { champion: { passiveName: 'Dragon Practice', unit: 'Stacks', icon: '🐉' }, checkpoints: { '10': { stacks: 84 }, '15': { stacks: 150 }, '20': { stacks: 230 }, end: { stacks: 290 } } },
      scoreboard: {
        BLUE: [
          { name: 'Tobias#EUW', isMe: true, kills: 12, deaths: 1, assists: 6 },
          { name: 'BestDuo#EUW', isMe: false, kills: 3, deaths: 2, assists: 15 }
        ],
        RED: []
      }
    },
    {
      gameId: 3,
      queueId: 440,
      queueCategory: 'FLEX',
      gameCreation: now - 3600_000 * 0.5,
      championName: 'Ahri',
      win: false,
      scoreboard: {
        BLUE: [
          { name: 'Tobias#EUW', isMe: true, kills: 3, deaths: 4, assists: 5 },
          { name: 'FlexMate#EUW', isMe: false, kills: 2, deaths: 3, assists: 4 }
        ],
        RED: []
      }
    },
    // Non-ranked spoilers (must be excluded from all analytics)
    {
      gameId: 4,
      queueId: 400,
      queueCategory: 'NORMAL',
      gameCreation: now - 3600_000 * 0.4,
      championName: 'Veigar',
      win: true,
      stackSummary: { champion: { passiveName: 'Phenomenal Evil', unit: 'Stacks', icon: '✨' }, checkpoints: { '15': { stacks: 200 }, end: { stacks: 350 } } },
      scoreboard: {
        BLUE: [
          { name: 'Tobias#EUW', isMe: true, kills: 5, deaths: 1, assists: 4 },
          { name: 'CasualPal#EUW', isMe: false, kills: 4, deaths: 2, assists: 6 }
        ],
        RED: []
      }
    },
    {
      gameId: 5,
      queueId: 450,
      queueCategory: 'ARAM',
      role: 'ARAM',
      gameCreation: now - 3600_000 * 0.3,
      championName: 'Nasus',
      win: true,
      stackSummary: { champion: { passiveName: 'Siphoning Strike', unit: 'Stacks', icon: '🐶' }, checkpoints: { '15': { stacks: 400 }, end: { stacks: 600 } } },
      scoreboard: {
        BLUE: [
          { name: 'Tobias#EUW', isMe: true, kills: 8, deaths: 4, assists: 12 },
          { name: 'CasualPal#EUW', isMe: false, kills: 6, deaths: 5, assists: 14 }
        ],
        RED: []
      }
    }
  ];

  const session = analyticsEngine.computeSessionStats(matches, hist, 12, 'SOLO');
  assert.equal(session.games, 2);
  assert.equal(session.wins, 2);
  assert.equal(session.lpDelta, 70);

  const flexSession = analyticsEngine.computeSessionStats(matches, hist, 12, 'FLEX');
  assert.equal(flexSession.games, 1);
  assert.equal(flexSession.wins, 0);

  const benches = analyticsEngine.computeStackBenchmarks(matches);
  assert.equal(benches.length, 1);
  assert.equal(benches[0].championName, 'Smolder');
  assert.equal(benches[0].avgAt15, 135);
  assert.equal(benches[0].bestEnd, 290);
  assert.equal(benches[0].trendDelta, 30);

  const duos = analyticsEngine.computeDuoSynergy(matches, 'Tobias#EUW');
  assert.equal(duos.length, 1);
  assert.equal(duos[0].name, 'BestDuo#EUW');
  assert.equal(duos[0].winrate, 100);
});

test('draft_advisor: top 3 counter, top 3 synergy, exclusions, AP balance & empty lobby', () => {
  // Support counter vs hook lanes
  const supVsHooks = draftAdvisor.recommendDraftPicks({
    myRole: 'UTILITY',
    enemyChamps: ['Blitzcrank', 'Nautilus']
  });
  assert.equal(supVsHooks.topCounters.length, 3);
  assert.ok(supVsHooks.topCounters.some((c) => ['Morgana', 'Braum', 'Alistar'].includes(c.name)));

  // Mid counter vs mobile assassins
  const midVsMob = draftAdvisor.recommendDraftPicks({
    myRole: 'MIDDLE',
    enemyChamps: ['Yasuo', 'Akali']
  });
  assert.equal(midVsMob.topCounters.length, 3);
  assert.ok(midVsMob.topCounters.some((c) => ['Vex', 'Lissandra', 'Galio', 'Malzahar'].includes(c.name)));

  // Top counter vs tanks
  const topVsTanks = draftAdvisor.recommendDraftPicks({
    myRole: 'TOP',
    enemyChamps: ['Sion', 'Ornn']
  });
  assert.equal(topVsTanks.topCounters.length, 3);
  assert.ok(topVsTanks.topCounters.some((c) => ['Gwen', 'Vayne', 'Mordekaiser', 'Fiora'].includes(c.name)));

  // Mid synergy with knockup allies
  const midKnockup = draftAdvisor.recommendDraftPicks({
    myRole: 'MIDDLE',
    allyChamps: ['Malphite', 'Diana']
  });
  assert.equal(midKnockup.topSynergies.length, 3);
  assert.ok(midKnockup.topSynergies.some((c) => ['Yasuo', 'Orianna'].includes(c.name)));

  // Support synergy with Kog'Maw
  const supKog = draftAdvisor.recommendDraftPicks({
    myRole: 'UTILITY',
    allyChamps: ["Kog'Maw"]
  });
  assert.ok(supKog.topSynergies.some((c) => ['Lulu', 'Milio', 'Braum'].includes(c.name)));

  // Bot synergy with Nautilus & Leona
  const botEngage = draftAdvisor.recommendDraftPicks({
    myRole: 'BOTTOM',
    allyChamps: ['Nautilus', 'Leona']
  });
  assert.ok(botEngage.topSynergies.some((c) => ['Samira', "Kai'Sa"].includes(c.name)));

  // Exclusions: banned, ally, enemy must never be suggested
  const excl = draftAdvisor.recommendDraftPicks({
    myRole: 'MIDDLE',
    allyChamps: ['Malphite', 'Yasuo'],
    enemyChamps: ['Akali', 'Zed'],
    bannedChamps: ['Vex', 'Lissandra', 'Orianna']
  });
  const allSuggested = [...excl.topCounters, ...excl.topSynergies].map((c) => c.name);
  for (const forbidden of ['Malphite', 'Yasuo', 'Akali', 'Zed', 'Vex', 'Lissandra', 'Orianna']) {
    assert.equal(allSuggested.includes(forbidden), false, `${forbidden} must be excluded`);
  }

  // Damage balance warning when >= 2 AD allies & 0 AP allies
  const adHeavy = draftAdvisor.recommendDraftPicks({
    myRole: 'MIDDLE',
    allyChamps: ['Darius', 'Lee Sin', 'Jinx']
  });
  assert.ok(adHeavy.teamWarnings.some((w) => w.includes('AP Pick')));
  assert.ok(adHeavy.topSynergies.some((c) => c.dmg === 'AP'));

  // Empty lobby blind fallback
  const empty = draftAdvisor.recommendDraftPicks({ myRole: 'MIDDLE' });
  assert.equal(empty.modeCounter, 'blind');
  assert.equal(empty.modeSynergy, 'blind');
  assert.equal(empty.topCounters.length, 3);
  assert.equal(empty.topSynergies.length, 3);

  // All-roles helper
  const allRoles = draftAdvisor.recommendDraftPicksForAllRoles({ allyChamps: ['Ornn'], enemyChamps: ['Sion'] });
  for (const r of ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']) {
    assert.equal(allRoles[r].topCounters.length, 3);
    assert.equal(allRoles[r].topSynergies.length, 3);
  }
});

test('lcu_connector: computeOpScores, extractParticipantRunes (LCU & Match-V5) & AccountStore deep keys', () => {
  const { LcuConnector } = require('../src/lcu_connector');

  // 1. computeOpScores ranks 1..10, highest winner = MVP, highest loser = ACE
  const fakePlayers = Array.from({ length: 10 }, (_, i) => ({
    participantId: i + 1,
    win: i < 5,
    kdaRatio: i === 2 ? 9.5 : (i === 6 ? 7.2 : 1.5 + i * 0.2),
    kp: i === 2 ? 75 : (i === 6 ? 68 : 35),
    dmgShare: i === 2 ? 34 : (i === 6 ? 32 : 15),
    csPerMin: i === 2 ? 8.8 : 5.5,
    visionScore: i === 2 ? 32 : 14,
    rawStats: { damageDealtToObjectives: i === 2 ? 15000 : 2000, totalHeal: 3000, totalDamageShieldedOnTeammates: 0 }
  }));
  const scored = LcuConnector.prototype.computeOpScores(fakePlayers, 30);
  assert.equal(scored.length, 10);
  for (const p of scored) {
    assert.ok(p.opScore >= 0.5 && p.opScore <= 10.0);
    assert.ok(p.opRank >= 1 && p.opRank <= 10);
  }
  const mvp = scored.find((p) => p.opTag === 'MVP');
  const ace = scored.find((p) => p.opTag === 'ACE');
  assert.equal(mvp.participantId, 3);
  assert.equal(ace.participantId, 7);

  // 2. extractParticipantRunes (LCU & Match-V5)
  const lcuRunes = LcuConnector.prototype.extractParticipantRunes({
    stats: { perkPrimaryStyle: 8200, perkSubStyle: 8300, perk0: 8214, perk1: 8226, perk2: 8210, perk3: 8237, perk4: 8304, perk5: 8347, statPerk0: 5005, statPerk1: 5008, statPerk2: 5001 }
  });
  assert.equal(lcuRunes.primaryStyleId, 8200);
  assert.equal(lcuRunes.subStyleId, 8300);
  assert.deepEqual(lcuRunes.perks, [8214, 8226, 8210, 8237, 8304, 8347]);
  assert.deepEqual(lcuRunes.statPerks, [5005, 5008, 5001]);

  const v5Runes = LcuConnector.prototype.extractParticipantRunes({
    perks: {
      styles: [
        { description: 'primaryStyle', style: 8000, selections: [{ perk: 8005 }, { perk: 8009 }, { perk: 9103 }, { perk: 8017 }] },
        { description: 'subStyle', style: 8300, selections: [{ perk: 8304 }, { perk: 8345 }] }
      ],
      statPerks: { offense: 5005, flex: 5008, defense: 5001 }
    }
  });
  assert.equal(v5Runes.primaryStyleId, 8000);
  assert.equal(v5Runes.subStyleId, 8300);
  assert.deepEqual(v5Runes.perks, [8005, 8009, 9103, 8017, 8304, 8345]);
  assert.deepEqual(v5Runes.statPerks, [5005, 5008, 5001]);

  // 3. AccountStore preserves OP.GG deep keys across save & merge
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-opgg-'));
  try {
    const store = new AccountStore(dir);
    const acc = store.addAccount({ riotId: 'Senna#EUW', region: 'EUW1', label: 'Main' });
    store.mergeMatches(acc.id, [{ gameId: 7777, gameCreation: Date.now(), championName: 'Senna', win: true, gameDuration: 2100 }]);
    store.saveMatchDetails(acc.id, 7777, {
      skillOrder: { levels: ['Q', 'W', 'Q', 'E', 'Q', 'R'], priority: ['Q', 'W', 'E'] },
      runes: lcuRunes,
      spells: [{ id: 4, key: 'SummonerFlash', name: 'Flash', icon: 'x' }],
      trinket: { id: 3364, icon: 'y' },
      lanePhase: { me: 57, opp: 43 },
      opScore: 7.4,
      opRank: 2,
      opTag: '2.'
    });
    // Merge summary without deep keys — deep keys must survive!
    store.mergeMatches(acc.id, [{ gameId: 7777, gameCreation: Date.now(), championName: 'Senna', win: true, gameDuration: 2100 }]);
    const reloaded = new AccountStore(dir);
    const m = reloaded.getArchivedMatch(acc.id, 7777);
    assert.deepEqual(m.skillOrder.priority, ['Q', 'W', 'E']);
    assert.equal(m.runes.primaryStyleId, 8200);
    assert.deepEqual(m.lanePhase, { me: 57, opp: 43 });
    assert.equal(m.opScore, 7.4);
    assert.equal(m.opRank, 2);
    assert.equal(m.opTag, '2.');
    assert.equal(m.trinket.id, 3364);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ward_analyzer: recall guard, objective timing, dupes, facecheck, exposed pink, ARAM null & persistence', () => {
  // 1. ARAM returns null
  assert.equal(
    wardAnalyzer.analyzeMatchWards({
      timelineData: { frames: [{ timestamp: 0, participantFrames: {}, events: [] }] },
      myParticipantId: 1,
      queueId: 450,
      gameMode: 'ARAM'
    }),
    null
  );

  // 2. Build realistic timeline testing every rule
  const timelineData = {
    frames: [
      {
        timestamp: 180000, // 3:00
        participantFrames: { '1': { position: { x: 10450, y: 3100 } } },
        events: [
          // Ward #1: Exact optimal Bot Tri-Brush ward
          { type: 'WARD_PLACED', timestamp: 185000, creatorId: 1, wardType: 'YELLOW_TRINKET', position: { x: 10450, y: 3100 } },
          // Ignored non-vision trap
          { type: 'WARD_PLACED', timestamp: 190000, creatorId: 1, wardType: 'TEEMO_MUSHROOM', position: { x: 10000, y: 3500 } },
          // Ward #2: Duplicate within 45s near Ward #1
          { type: 'WARD_PLACED', timestamp: 210000, creatorId: 1, wardType: 'SIGHT_WARD', position: { x: 10700, y: 3300 } }
        ]
      },
      {
        timestamp: 300000, // 5:00 - Player near Dragon Pit, then recalls to Blue Fountain by 6:00
        participantFrames: { '1': { position: { x: 9850, y: 4450 } } },
        events: [
          // Ward #3: NO ev.position! Placed at 5:35 right before recalling to fountain -> must stay near Dragon, NOT mid!
          { type: 'WARD_PLACED', timestamp: 335000, creatorId: 1, wardType: 'SIGHT_WARD' }
        ]
      },
      {
        timestamp: 360000, // 6:00 - Blue fountain after recall
        participantFrames: { '1': { position: { x: 450, y: 450 } } },
        events: []
      },
      {
        timestamp: 600000, // 10:00 - Top Lane ward while Dragon dies at 11:20 (missed objective!)
        participantFrames: { '1': { position: { x: 2050, y: 12250 } } },
        events: [
          // Ward #4: Top lane when Dragon falls 80s later
          { type: 'WARD_PLACED', timestamp: 605000, creatorId: 1, wardType: 'YELLOW_TRINKET', position: { x: 2050, y: 12250 } },
          // Ward #5: Exposed Control Ward in open mid/jungle far from any controlFriendly bush
          { type: 'WARD_PLACED', timestamp: 650000, creatorId: 1, wardType: 'CONTROL_WARD', position: { x: 5200, y: 5200 } }
        ]
      },
      {
        timestamp: 680000, // 11:20 - Dragon dies
        participantFrames: { '1': { position: { x: 6000, y: 6000 } } },
        events: [
          { type: 'ELITE_MONSTER_KILL', timestamp: 680000, monsterType: 'DRAGON', killerId: 6, position: { x: 9866, y: 4414 } },
          // Ward #6: Facecheck death 10s later
          { type: 'WARD_PLACED', timestamp: 700000, creatorId: 1, wardType: 'YELLOW_TRINKET', position: { x: 8800, y: 9200 } },
          { type: 'CHAMPION_KILL', timestamp: 710000, killerId: 7, victimId: 1, position: { x: 8850, y: 9250 } }
        ]
      },
      {
        timestamp: 900000, // 15:00 - Optimal Blue Raptor Entrance
        participantFrames: { '1': { position: { x: 7050, y: 5400 } } },
        events: [
          { type: 'WARD_PLACED', timestamp: 905000, creatorId: 1, wardType: 'YELLOW_TRINKET', position: { x: 7050, y: 5400 } }
        ]
      }
    ]
  };

  const res = wardAnalyzer.analyzeMatchWards({
    timelineData,
    myParticipantId: 1,
    myTeamId: 100,
    myRole: 'UTILITY',
    gameMode: 'CLASSIC',
    queueId: 420,
    durationSec: 1800
  });

  assert.ok(res);
  assert.equal(res.summary.totalWards, 7); // TEEMO_MUSHROOM excluded
  assert.equal(res.positionSourceSummary, 'mixed');

  const [w1, w2, w3, w4, w5, w6, w7] = res.wards;
  // Ward #1: optimal Tri-Brush -> betterSpot null
  assert.equal(w1.rating, 'optimal');
  assert.equal(w1.betterSpot, null);
  assert.equal(w1.positionSource, 'exact');

  // Ward #2: duplicate within 45s
  assert.ok(w2.tags.includes('Overlapping'));
  assert.ok(w2.betterSpot);

  // Ward #3: recall discontinuity guard keeps position near Dragon (9850, 4450), NOT fountain or mid
  assert.equal(w3.positionSource, 'timeline-estimated');
  assert.ok(w3.x > 8000 && w3.y < 6000, `Expected near Dragon, got (${w3.x}, ${w3.y})`);

  // Ward #4: missed Dragon objective -> suggests a Dragon approach spot
  assert.ok(w4.tags.includes('Dragon Missed'));
  assert.ok(w4.betterSpot);
  assert.ok(w4.betterSpot.name.toLowerCase().includes('dragon') || w4.betterSpot.name.toLowerCase().includes('bot'));

  // Ward #5: exposed Control Ward
  assert.ok(w5.tags.includes('Exposed Pink'));
  assert.ok(w5.betterSpot);

  // Ward #6: facecheck death within 20s
  assert.ok(w6.tags.includes('Facecheck Death'));
  assert.ok(w6.betterSpot);

  // Ward #7: optimal Raptor Entrance
  assert.equal(w7.rating, 'optimal');
  assert.equal(w7.betterSpot, null);

  // 3. AccountStore preserves wardAnalysis across save & summary merge
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-ward-'));
  try {
    const store = new AccountStore(dir);
    const acc = store.addAccount({ riotId: 'WardKing#EUW', region: 'EUW1', label: 'Main' });
    store.mergeMatches(acc.id, [{ gameId: 8888, gameCreation: Date.now(), championName: 'Nami', win: true, gameDuration: 1800 }]);
    store.saveMatchDetails(acc.id, 8888, { wardAnalysis: res });
    store.mergeMatches(acc.id, [{ gameId: 8888, gameCreation: Date.now(), championName: 'Nami', win: true, gameDuration: 1800 }]);
    const reloaded = new AccountStore(dir);
    const m = reloaded.getArchivedMatch(acc.id, 8888);
    assert.equal(m.wardAnalysis.summary.totalWards, 7);
    assert.equal(m.wardAnalysis.wards[0].zoneName, 'Bot Tri-Brush');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 4. Support item UNDEFINED & legacy VISION_WARD normalization
  const suppRes = wardAnalyzer.analyzeMatchWards({
    timelineData: {
      frames: [
        {
          timestamp: 180000,
          participantFrames: { '10': { position: { x: 10580, y: 4450 } } },
          events: [
            { type: 'WARD_PLACED', timestamp: 185000, creatorId: 10, wardType: 'UNDEFINED' },
            { type: 'WARD_PLACED', timestamp: 260000, creatorId: 10, wardType: 'VISION_WARD', position: { x: 10450, y: 3100 } }
          ]
        }
      ]
    },
    myParticipantId: 10,
    myTeamId: 200,
    myRole: 'UTILITY',
    hasSupportItem: true,
    championName: 'Senna',
    wardsPlacedStat: 24,
    timelineSource: 'match-v5',
    hasRiotApiKey: true
  });
  assert.equal(suppRes.summary.totalWards, 2);
  assert.equal(suppRes.wards[0].wardType, 'SIGHT_WARD');
  assert.equal(suppRes.wards[1].wardType, 'CONTROL_WARD');
  assert.equal(suppRes.missingWardEventsReason, null);

  // 5. LCU-stripped timeline diagnostics
  const strippedRes = wardAnalyzer.analyzeMatchWards({
    timelineData: {
      frames: [
        {
          timestamp: 60000,
          participantFrames: { '10': { position: { x: 12000, y: 3000 } } },
          events: [{ type: 'CHAMPION_KILL', timestamp: 65000, killerId: 10, victimId: 4, position: { x: 12000, y: 3000 } }]
        }
      ]
    },
    myParticipantId: 10,
    myTeamId: 200,
    myRole: 'UTILITY',
    wardsPlacedStat: 24,
    timelineSource: 'lcu',
    hasRiotApiKey: false
  });
  assert.equal(strippedRes.summary.totalWards, 0);
  assert.equal(strippedRes.missingWardEventsReason, 'lcu_stripped_needs_riot_key');

  const invalidKeyRes = wardAnalyzer.analyzeMatchWards({
    timelineData: { frames: [{ timestamp: 60000, participantFrames: {}, events: [] }] },
    myParticipantId: 10,
    wardsPlacedStat: 24,
    timelineSource: 'lcu',
    hasRiotApiKey: true,
    timelineUpgradeError: 'riot_key_invalid'
  });
  assert.equal(invalidKeyRes.missingWardEventsReason, 'riot_key_invalid');

  const rateLimitRes = wardAnalyzer.analyzeMatchWards({
    timelineData: { frames: [{ timestamp: 60000, participantFrames: {}, events: [] }] },
    myParticipantId: 10,
    wardsPlacedStat: 24,
    timelineSource: 'lcu',
    hasRiotApiKey: true,
    timelineUpgradeError: 'riot_rate_limited'
  });
  assert.equal(rateLimitRes.missingWardEventsReason, 'riot_rate_limited');
});

test('objective_notifier: BASE_NOW, WARD_NOW, PREPARE_SOON, CONTEST_NOW, CALM & ARAM null', () => {
  assert.equal(
    objectiveNotifier.computeObjectiveWardAlert({
      gameTime: 600,
      gameMode: 'ARAM',
      objectives: { dragon: { status: 'RESPAWNING', remainingSec: 75 } }
    }),
    null
  );

  // PREPARE_SOON (105s)
  const prep = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 495,
    objectives: { dragon: { status: 'RESPAWNING', remainingSec: 105 } }
  });
  assert.equal(prep.phase, 'PREPARE_SOON');
  assert.equal(prep.shouldChime, false);

  // BASE_NOW (75s) - no Control Ward, has gold
  const baseBuy = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 525,
    objectives: { dragon: { status: 'RESPAWNING', remainingSec: 75 } },
    activePlayer: { hasControlWard: false, currentGold: 450, isDead: false }
  });
  assert.equal(baseBuy.phase, 'BASE_NOW');
  assert.equal(baseBuy.severity, 'base');
  assert.equal(baseBuy.shouldChime, true);
  assert.ok(baseBuy.detail.includes('Control Ward'));

  // BASE_NOW (75s) - already has Control Ward
  const baseHasPink = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 525,
    objectives: { dragon: { status: 'RESPAWNING', remainingSec: 75 } },
    activePlayer: { hasControlWard: true, currentGold: 300, isDead: false }
  });
  assert.equal(baseHasPink.phase, 'BASE_NOW');
  assert.ok(baseHasPink.detail.includes('already in inventory'));

  // BASE_NOW (75s) - dead
  const baseDead = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 525,
    objectives: { dragon: { status: 'RESPAWNING', remainingSec: 75 } },
    activePlayer: { isDead: true, respawnTimer: 18 }
  });
  assert.equal(baseDead.phase, 'BASE_NOW');
  assert.ok(baseDead.detail.includes('18s'));

  // WARD_NOW (40s) ahead of Baron at 20:00
  const wardNow = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 1160,
    objectives: { baron: { status: 'RESPAWNING', remainingSec: 40 } }
  });
  assert.equal(wardNow.phase, 'WARD_NOW');
  assert.equal(wardNow.shouldChime, true);

  // CONTEST_NOW (ALIVE)
  const live = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 600,
    objectives: { dragon: { status: 'ALIVE', remainingSec: 0 } }
  });
  assert.equal(live.phase, 'CONTEST_NOW');
  assert.equal(live.severity, 'live');

  // CALM (200s)
  const calm = objectiveNotifier.computeObjectiveWardAlert({
    gameTime: 100,
    objectives: { dragon: { status: 'RESPAWNING', remainingSec: 200 } }
  });
  assert.equal(calm.phase, 'CALM');
  assert.equal(calm.shouldChime, false);
});

test('chat_ping_watcher: German/English TAB-click lines, sender mirror strip, Nunu alias & ally filter', () => {
  const enemies = [
    {
      championName: 'Jhin',
      position: 'BOTTOM',
      summonerSpells: [
        { name: 'Flash', key: 'SummonerFlash', effectiveCdSec: 300, icon: 'f.png' },
        { name: 'Heal', key: 'SummonerHeal', effectiveCdSec: 240, icon: 'h.png' }
      ]
    },
    {
      championName: 'Nunu & Willump',
      position: 'JUNGLE',
      summonerSpells: [
        { name: 'Smite', key: 'SummonerSmite', effectiveCdSec: 90, icon: 's.png' },
        { name: 'Flash', key: 'SummonerFlash', effectiveCdSec: 300, icon: 'f.png' }
      ]
    },
    {
      championName: 'Ahri',
      position: 'MIDDLE',
      summonerSpells: [
        { name: 'Teleport', key: 'SummonerTeleport', effectiveCdSec: 300, icon: 'tp.png' },
        { name: 'Flash', key: 'SummonerFlash', effectiveCdSec: 300, icon: 'f.png' }
      ]
    }
  ];

  const hits = parseChatLinesForEnemyPings(
    [
      '[12:34] Phyyrexia (Senna): Jhin - Blitz',
      'Phyyrexia (Senna): Jhin Flash',
      '[13:02] Mate (Ahri): Nunu - Flash',
      '[14:10] Mate (Senna): Ahri - Entfesselte Teleportation',
      '[14:20] Mate (Ahri): Flash - Bereit',
      '[14:25] Mate (Jhin): Ready'
    ],
    enemies
  );

  assert.ok(hits.some((h) => h.championName === 'Jhin' && h.spellName === 'Flash'));
  assert.ok(hits.some((h) => h.championName === 'Nunu & Willump' && h.spellName === 'Flash'));
  assert.ok(hits.some((h) => h.championName === 'Ahri' && h.spellName === 'Teleport'));
  // Ally "Flash - Bereit" / "Ready" must never trigger
  assert.equal(hits.some((h) => h.rawLine.includes('Bereit')), false);
  assert.equal(hits.some((h) => h.rawLine.includes('Ready')), false);
  // Sender "(Ahri):" on the Nunu line must not false-trigger Ahri Flash
  assert.equal(
    hits.some((h) => h.rawLine.includes('Nunu - Flash') && h.championName === 'Ahri'),
    false
  );

  // German League "hat ... benutzt" & English "used ..." chat formats
  const extraEnemies = [
    {
      championName: 'Jhin',
      position: 'BOTTOM',
      summonerSpells: [
        { name: 'Flash', key: 'SummonerFlash', effectiveCdSec: 300, icon: 'f.png' },
        { name: 'Ignite', key: 'SummonerDot', effectiveCdSec: 180, icon: 'i.png' }
      ]
    }
  ];
  const deHits = parseChatLinesForEnemyPings(
    [
      'Jhin hat Blitz benutzt',
      'Jhin used Flash',
      'Jhin - Entzünden'
    ],
    extraEnemies
  );
  assert.equal(deHits.filter((h) => h.spellName === 'Flash').length, 2);
  assert.equal(deHits.filter((h) => h.spellName === 'Ignite').length, 1);
});

test('rune_recommender & lcu_connector: German spell names and Riot rawDisplayName keys', () => {
  const { LcuConnector } = require('../src/lcu_connector');
  const pairs = [
    ['Blitz', 'Flash'],
    ['Entzünden', 'Ignite'],
    ['Entfesselte Teleportation', 'Teleport'],
    ['Barriere', 'Barrier'],
    ['Heilen', 'Heal'],
    ['Erschöpfen', 'Exhaust'],
    ['Zerschmettern', 'Smite'],
    ['Geist', 'Ghost'],
    ['Läuterung', 'Cleanse'],
    ['SummonerDot', 'Ignite'],
    ['SummonerHaste', 'Ghost'],
    ['SummonerBoost', 'Cleanse'],
    ['S12_SummonerTeleportUpgrade', 'Teleport'],
    ['S5_SummonerSmitePlayerGanker', 'Smite']
  ];
  for (const [raw, expected] of pairs) {
    const sp = runeRecommender.getSpellByRawName(raw);
    assert.ok(sp, `Expected spell for "${raw}"`);
    assert.equal(sp.name, expected, `For "${raw}" expected ${expected}, got ${sp.name}`);
  }

  const fakeConnector = Object.create(LcuConnector.prototype);
  fakeConnector.latestDDragonVersion = '16.22.1';
  fakeConnector.getSummonerSpellIcon = (k) => `icon_${k}.png`;
  const extracted = fakeConnector.extractSummonerSpells(
    {
      summonerSpellOne: { displayName: 'Blitz', rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerFlash_DisplayName' },
      summonerSpellTwo: { displayName: 'Heilen', rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerHeal_DisplayName' }
    },
    [],
    null
  );
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].name, 'Flash');
  assert.equal(extracted[1].name, 'Heal');
});

test('wave_timer: Season 2026 spawn, MinionsSpawning override, intervals, cannon cadence, lanes & recall phases', () => {
  // 1. ARAM returns null
  assert.equal(waveTimer.computeWaveTimer({ gameTime: 300, gameMode: 'ARAM' }), null);

  // 2. Default Season 2026 spawn at 0:30, 30s interval, every 3rd wave cannon <14m
  const earlyWaves = waveTimer.generateWaves(180, 30, 24);
  assert.equal(earlyWaves[0].spawnSec, 30);
  assert.equal(earlyWaves[0].isCannon, false);
  assert.equal(earlyWaves[2].spawnSec, 90);
  assert.equal(earlyWaves[2].isCannon, true);
  assert.equal(earlyWaves[2].arriveSec, 114);

  // 3. Mid (24s) vs Side (32s) travel time & MinionsSpawning override (65s)
  const midOverride = waveTimer.computeWaveTimer({
    gameTime: 70,
    position: 'MIDDLE',
    events: [{ EventName: 'MinionsSpawning', EventTime: 65 }]
  });
  assert.equal(midOverride.firstSpawnSec, 65);
  assert.equal(midOverride.lane, 'mid');
  assert.equal(midOverride.travelSec, 24);
  assert.equal(midOverride.nextLaneInSec, 19); // 65 + 24 - 70

  const sideRes = waveTimer.computeWaveTimer({ gameTime: 40, position: 'BOTTOM' });
  assert.equal(sideRes.lane, 'side');
  assert.equal(sideRes.travelSec, 32);

  // 4. Interval acceleration (25s at 14:00, 20s at 30:00) & cannon cadence (every 2nd 14-25m, every wave 25m+)
  const allWaves = waveTimer.generateWaves(1900, 30, 24);
  const w15 = allWaves.find((w) => w.spawnSec >= 900);
  assert.equal(w15.intervalSec, 25);
  const midCannons = allWaves.filter((w) => w.spawnSec >= 840 && w.spawnSec < 1500);
  assert.equal(midCannons[0].isCannon, true);
  assert.equal(midCannons[1].isCannon, false);
  assert.equal(midCannons[2].isCannon, true);
  const lateWaves = allWaves.filter((w) => w.spawnSec >= 1500);
  assert.ok(lateWaves.every((w) => w.isCannon));
  const superLate = allWaves.find((w) => w.spawnSec >= 1800);
  assert.equal(superLate.intervalSec, 20);

  // 5. Recall phases
  const preSpawn = waveTimer.computeWaveTimer({ gameTime: 10, position: 'MIDDLE' });
  assert.equal(preSpawn.recallPhase, 'PRE_SPAWN');

  // Wave #3 (cannon) spawns at 90s, arrives mid at 114s. At 96s -> arrives in 18s -> RECALL_NOW
  const recallNow = waveTimer.computeWaveTimer({ gameTime: 96, position: 'MIDDLE', currentGold: 1200 });
  assert.equal(recallNow.recallPhase, 'RECALL_NOW');
  assert.equal(recallNow.recallSeverity, 'good');
  assert.ok(recallNow.recallTip.includes('1200g'));

  // At 68s: Wave #2 arrives at 84s (normal), Wave #3 (cannon) arrives at 114s (46s away) -> PUSH_NOW
  const pushNow = waveTimer.computeWaveTimer({ gameTime: 68, position: 'MIDDLE' });
  assert.equal(pushNow.recallPhase, 'PUSH_NOW');
  assert.equal(pushNow.recallSeverity, 'warn');

  // At 120s: Wave #3 (cannon) just arrived at 114s -> HOLD_CANNON
  const holdCannon = waveTimer.computeWaveTimer({ gameTime: 120, position: 'MIDDLE' });
  assert.equal(holdCannon.recallPhase, 'HOLD_CANNON');
  assert.equal(holdCannon.recallSeverity, 'danger');

  // 6. Live walk-back math: permanent Season 2026 Homeguard (early & upgraded 14m+), Side vs Mid, Boots MS & calibrated RECALL_NOW
  const retMidBase = waveTimer.computeReturnTiming({ lane: 'mid', moveSpeed: 335, gameTime: 300 });
  const retSideBase = waveTimer.computeReturnTiming({ lane: 'side', moveSpeed: 335, gameTime: 300 });
  const retSideBoots = waveTimer.computeReturnTiming({ lane: 'side', moveSpeed: 385, gameTime: 300 });
  const retSideHg = waveTimer.computeReturnTiming({ lane: 'side', moveSpeed: 385, gameTime: 900 });
  assert.equal(retMidBase.homeguardActive, true, 'Homeguard is always active from minute 0 in Season 2026');
  assert.equal(retMidBase.homeguardTier, 'early');
  assert.ok(retMidBase.homeguardSavedSec >= 4, `Expected meaningful Homeguard savings mid, got ${retMidBase.homeguardSavedSec}s`);
  assert.ok(retSideBase.walkBackSec > retMidBase.walkBackSec, 'Side lane walk-back must exceed Mid');
  assert.ok(retSideBase.totalReturnSec > retMidBase.totalReturnSec);
  assert.ok(retSideBoots.walkBackSec < retSideBase.walkBackSec, 'Boots MS must shorten walk-back');
  assert.equal(retSideHg.homeguardActive, true);
  assert.equal(retSideHg.homeguardTier, 'late');
  assert.ok(retSideHg.walkBackSec < retSideBoots.walkBackSec, 'Homeguard+ after 14m must shorten walk-back further');

  // Side Cannon #3 arrives at 90+32=122s -> with permanent early Homeguard (335 MS, totalReturnSec ≈ 33s):
  // at 92s (30s left) Side 335MS is RECALL_NOW
  const sideEarlyRecall = waveTimer.computeWaveTimer({ gameTime: 92, position: 'BOTTOM', moveSpeed: 335, hasTeleport: true });
  assert.equal(sideEarlyRecall.recallPhase, 'RECALL_NOW');
  assert.equal(sideEarlyRecall.hasTeleport, true);
  assert.equal(sideEarlyRecall.homeguardActive, true);
  // Mid Cannon #3 arrives at 90+24=114s -> at 80s (34s left) Mid 385MS is still PUSH_NOW
  const midFasterReturn = waveTimer.computeWaveTimer({ gameTime: 80, position: 'MIDDLE', moveSpeed: 385 });
  assert.equal(midFasterReturn.recallPhase, 'PUSH_NOW');
});

test('macro_coach: contest vs trade, plates & soul-point, lv6 & item spikes, roam window & dragon attribution', () => {
  const { LcuConnector } = require('../src/lcu_connector');

  // 1. DragonKill attribution (elemental vs Elder) & Soul-Point metadata
  const players = [
    { team: 'ORDER', riotId: 'AllyJgl#EUW', summonerName: 'AllyJgl', position: 'JUNGLE' },
    { team: 'CHAOS', riotId: 'EnemyJgl#EUW', summonerName: 'EnemyJgl', position: 'JUNGLE' }
  ];
  const objs3 = LcuConnector.prototype.calculateObjectiveTimers(
    [
      { EventName: 'DragonKill', EventTime: 320, KillerName: 'AllyJgl#EUW', DragonType: 'Earth' },
      { EventName: 'DragonKill', EventTime: 650, KillerName: 'AllyJgl', DragonType: 'Cloud' },
      { EventName: 'DragonKill', EventTime: 980, KillerName: 'AllyJgl#EUW', DragonType: 'Fire' },
      { EventName: 'DragonKill', EventTime: 1310, KillerName: 'EnemyJgl#EUW', DragonType: 'Ocean' },
      { EventName: 'DragonKill', EventTime: 1640, KillerName: 'EnemyJgl#EUW', DragonType: 'Elder' }
    ],
    1700,
    players
  );
  assert.equal(objs3.dragonKills.ORDER, 3);
  assert.equal(objs3.dragonKills.CHAOS, 1, 'Elder must not count toward elemental Dragon count');
  assert.equal(objs3.soulPoint.ORDER, true);
  assert.equal(objs3.soulPoint.CHAOS, false);
  assert.equal(objs3.soulPoint.soulClaimedBy, null);

  const objs4 = LcuConnector.prototype.calculateObjectiveTimers(
    [
      { EventName: 'DragonKill', EventTime: 320, KillerName: 'AllyJgl#EUW', DragonType: 'Earth' },
      { EventName: 'DragonKill', EventTime: 650, KillerName: 'AllyJgl#EUW', DragonType: 'Cloud' },
      { EventName: 'DragonKill', EventTime: 980, KillerName: 'AllyJgl#EUW', DragonType: 'Fire' },
      { EventName: 'DragonKill', EventTime: 1310, KillerName: 'AllyJgl#EUW', DragonType: 'Hextech' }
    ],
    1400,
    players
  );
  assert.equal(objs4.soulPoint.soulClaimedBy, 'ORDER');

  // 2. ARAM returns null
  assert.equal(macroCoach.computeLiveMacroState({ gameTime: 400, gameMode: 'ARAM' }), null);

  // 3. Contest FORCE (enemy JGL dead during live Dragon)
  const makeTeam = (overrides = {}) => [
    { championName: 'Garen', position: 'TOP', level: 10, isDead: false, respawnTimer: 0, items: [] },
    { championName: 'Lee Sin', position: 'JUNGLE', level: 9, isDead: false, respawnTimer: 0, items: [], ...(overrides.JUNGLE || {}) },
    { championName: 'Ahri', position: 'MIDDLE', level: 10, isDead: false, respawnTimer: 0, items: [], ...(overrides.MIDDLE || {}) },
    { championName: 'Jinx', position: 'BOTTOM', level: 9, isDead: false, respawnTimer: 0, items: [], ...(overrides.BOTTOM || {}) },
    { championName: 'Nautilus', position: 'UTILITY', level: 8, isDead: false, respawnTimer: 0, items: [], ...(overrides.UTILITY || {}) }
  ];

  const forceRes = macroCoach.computeObjectiveDecision({
    gameTime: 720,
    myTeamKey: 'ORDER',
    allies: makeTeam(),
    enemies: makeTeam({ JUNGLE: { isDead: true, respawnTimer: 25 } }),
    objectives: { dragon: { status: 'ALIVE', remainingSec: 0 }, baron: { status: 'RESPAWNING', remainingSec: 480 }, dragonKills: { ORDER: 1, CHAOS: 1 } }
  });
  assert.equal(forceRes.action, 'FORCE');
  assert.equal(forceRes.severity, 'force');
  assert.ok(forceRes.title.includes('Enemy JGL dead'));

  // 4. Contest TRADE (ally JGL dead during live Dragon -> Top cross-map; 3v5 during Baron -> Bot cross-map)
  const tradeJgl = macroCoach.computeObjectiveDecision({
    gameTime: 720,
    myTeamKey: 'ORDER',
    allies: makeTeam({ JUNGLE: { isDead: true, respawnTimer: 22 } }),
    enemies: makeTeam(),
    objectives: { dragon: { status: 'ALIVE', remainingSec: 0 }, dragonKills: { ORDER: 0, CHAOS: 1 } }
  });
  assert.equal(tradeJgl.action, 'TRADE');
  assert.ok(tradeJgl.crossMapTarget.includes('Top Tower'));

  const trade3v5 = macroCoach.computeObjectiveDecision({
    gameTime: 1300,
    myTeamKey: 'ORDER',
    allies: makeTeam({ TOP: { isDead: true, respawnTimer: 30 }, MIDDLE: { isDead: true, respawnTimer: 20 } }).map((p) =>
      p.position === 'TOP' || p.position === 'MIDDLE' ? { ...p, isDead: true, respawnTimer: 25 } : p
    ),
    enemies: makeTeam(),
    objectives: { baron: { status: 'ALIVE', remainingSec: 0 }, dragon: { status: 'RESPAWNING', remainingSec: 120 }, dragonKills: { ORDER: 1, CHAOS: 2 } }
  });
  assert.equal(trade3v5.action, 'TRADE');
  assert.ok(trade3v5.crossMapTarget.includes('Bot Tower'));

  // 5. Plates & Soul-Point states
  const psUrgent = macroCoach.computePlatesAndSoul({
    gameTime: 750,
    myTeamKey: 'ORDER',
    objectives: { dragonKills: { ORDER: 3, CHAOS: 1 } }
  });
  assert.equal(psUrgent.plates.active, true);
  assert.equal(psUrgent.plates.urgent, true);
  assert.equal(psUrgent.plates.remainingSec, 90);
  assert.equal(psUrgent.soulStatus.state, 'MY_SOUL_POINT');

  const psEnemySoul = macroCoach.computePlatesAndSoul({
    gameTime: 860,
    myTeamKey: 'ORDER',
    objectives: { dragonKills: { ORDER: 1, CHAOS: 3 } }
  });
  assert.equal(psEnemySoul.plates.active, false);
  assert.equal(psEnemySoul.soulStatus.state, 'ENEMY_SOUL_POINT');

  const psElder = macroCoach.computePlatesAndSoul({
    gameTime: 1600,
    myTeamKey: 'ORDER',
    objectives: { dragonKills: { ORDER: 4, CHAOS: 2 } }
  });
  assert.equal(psElder.soulStatus.state, 'ELDER');

  // 6. Enemy Lv.6 + Tactical/Core item spikes (ignoring Boots & Support Quest)
  const spikes = macroCoach.computeEnemySpikes({
    gameTime: 620,
    activePlayer: { championName: 'Ahri', position: 'MIDDLE', level: 5, items: [{ id: 3020, cost: 1100 }] },
    allies: [],
    enemies: [
      {
        championName: 'Nocturne',
        position: 'JUNGLE',
        level: 6,
        items: [
          { id: 3020, name: "Sorcerer's Shoes", cost: 1100 }, // ignored
          { id: 3869, name: 'Celestial Opposition', cost: 400 }, // ignored
          { id: 3123, name: "Executioner's Calling", cost: 800 }, // Anti-Heal tactical
          { id: 6692, name: 'Eclipse', cost: 2900 } // Core item
        ]
      },
      {
        championName: 'Syndra',
        position: 'MIDDLE',
        level: 6,
        items: [
          { id: 3157, name: "Zhonya's Hourglass", cost: 3250 }, // Stasis tactical + core
          { id: 3140, name: 'Quicksilver Sash', cost: 1300 } // QSS tactical
        ]
      }
    ]
  });
  assert.equal(spikes.myCompletedCount, 0);
  assert.ok(spikes.lv6Spikes.some((s) => s.championName === 'Nocturne' && s.isHighImpactUlt && s.isLevelAdvantage));
  assert.ok(spikes.itemSpikes.some((s) => s.championName === 'Syndra' && s.tag === 'STASIS'));
  assert.ok(spikes.itemSpikes.some((s) => s.championName === 'Syndra' && s.tag === 'CLEANSE'));
  assert.ok(spikes.itemSpikes.some((s) => s.championName === 'Nocturne' && s.tag === 'ANTI_HEAL'));
  assert.ok(spikes.itemSpikes.some((s) => s.championName === 'Nocturne' && s.type === 'CORE' && s.itemDiff === 1));
  assert.ok(!spikes.itemSpikes.some((s) => s.latestItemName && s.latestItemName.includes('Shoes')));
  assert.ok(!spikes.itemSpikes.some((s) => s.latestItemName && s.latestItemName.includes('Celestial')));

  // 7. Roam & Deep-Ward window
  assert.equal(macroCoach.computeRoamWindow({ gameTime: 100, position: 'UTILITY', waveTimer: { recallPhase: 'RECALL_NOW' } }), null);
  assert.equal(macroCoach.computeRoamWindow({ gameTime: 1600, position: 'UTILITY', waveTimer: { recallPhase: 'RECALL_NOW' } }), null);

  const roamOpen = macroCoach.computeRoamWindow({
    gameTime: 400,
    position: 'UTILITY',
    waveTimer: { recallPhase: 'RECALL_NOW', nextCannonArriveInSec: 20, nextLaneInSec: 20 }
  });
  assert.equal(roamOpen.state, 'OPEN');
  assert.equal(roamOpen.severity, 'good');
  assert.ok(roamOpen.tip.includes('Roam mid'));

  const roamStay = macroCoach.computeRoamWindow({
    gameTime: 420,
    position: 'UTILITY',
    waveTimer: { recallPhase: 'HOLD_CANNON', nextCannonArriveInSec: 30, nextLaneInSec: 12 }
  });
  assert.equal(roamStay.state, 'STAY');
  assert.equal(roamStay.severity, 'danger');

  const roamShort = macroCoach.computeRoamWindow({
    gameTime: 450,
    position: 'MIDDLE',
    waveTimer: { recallPhase: 'NORMAL', nextLaneInSec: 19, nextCannonArriveInSec: 50 }
  });
  assert.equal(roamShort.state, 'SHORT');
  assert.equal(roamShort.severity, 'info');

  const roamReturn = macroCoach.computeRoamWindow({
    gameTime: 455,
    position: 'UTILITY',
    waveTimer: { recallPhase: 'NORMAL', nextLaneInSec: 10, nextCannonArriveInSec: 40 }
  });
  assert.equal(roamReturn.state, 'RETURN');
  assert.equal(roamReturn.severity, 'warn');
});

test('lolalytics_client & build_advisor: Qwik SSR parsing, slug/lane mapping, live runes (incl. 8992) & externalBuild override', () => {
  // 1. Slug & lane mapping
  assert.equal(lolalyticsClient.toChampionSlug('Wukong'), 'wukong');
  assert.equal(lolalyticsClient.toChampionSlug('MonkeyKing'), 'wukong');
  assert.equal(lolalyticsClient.toChampionSlug("Kai'Sa"), 'kaisa');
  assert.equal(lolalyticsClient.toChampionSlug('Dr. Mundo'), 'drmundo');
  assert.equal(lolalyticsClient.toChampionSlug('Nunu & Willump'), 'nunu');
  assert.equal(lolalyticsClient.toLolalyticsLane('UTILITY'), 'support');
  assert.equal(lolalyticsClient.toLolalyticsLane('MIDDLE'), 'middle');
  assert.equal(lolalyticsClient.toLolalyticsLane('BOTTOM'), 'bottom');

  // 2. Parse minimal realistic Qwik SSR HTML fixture
  const fixture = {
    objs: [
      /* 0 */ { summary: '1', header: '2', runes: '3', spells: '4' },
      /* 1 */ { pick: '5' },
      /* 2 */ { patch: '6', lane: '7', tier: '8', wr: 53.4, n: 153088 },
      /* 3 */ {},
      /* 4 */ {},
      /* 5 */ { skillpriority: '9', sums: 'a', runes: 'b', items: 'c' },
      /* 6 */ '16.24',
      /* 7 */ 'support',
      /* 8 */ 'S',
      /* 9 */ { id: 'd' },
      /* 10 (a) */ { ids: [4, 7] },
      /* 11 (b) */ { wr: 53.7, page: 'e', set: 'f' },
      /* 12 (c) */ { start: 'g', core: 'h', item4: 'i', item5: 'j', item6: 'k' },
      /* 13 (d) */ 'QWE',
      /* 14 (e) */ { pri: 2, sec: 4 },
      /* 15 (f) */ { pri: [8992, 8226, 8234, 8236], sec: [8304, 8316], mod: [5005, 5008, 5011] },
      /* 16 (g) */ { setUnique: [3865, 2003] },
      /* 17 (h) */ { set: [3877, 3071, 3009] },
      /* 18 (i) */ [{ id: 3087 }, { id: 3094 }],
      /* 19 (j) */ [{ id: 3094 }, { id: 3031 }],
      /* 20 (k) */ [{ id: 6609 }],
      /* 21 (l) */ { patch: '6', items: '3', runes: 'm' },
      /* 22 (m) */ { '8992': 'Deathfire Touch', '8226': 'Manaflow Band', '8234': 'Celerity', '8236': 'Gathering Storm', '8304': 'Magical Footwear', '8316': 'Jack of All Trades', '5005': 'Attack Speed', '5008': 'Adaptive Force', '5011': 'HP Flat' }
    ]
  };
  const html = `<html><head></head><body><script type="qwik/json">${JSON.stringify(fixture)}</script></body></html>`;
  const parsed = lolalyticsClient.parseLolalyticsHtml(html, { championName: 'Senna', position: 'UTILITY' });
  assert.ok(parsed);
  assert.equal(parsed.patch, '16.24');
  assert.equal(parsed.lane, 'support');
  assert.equal(parsed.tier, 'S');
  assert.equal(parsed.bootsId, 3009);
  assert.equal(parsed.supportUpgradeId, 3877);
  assert.equal(parsed.coreIds[0], 3071);
  assert.equal(parsed.coreIds.includes(3009), false);
  assert.equal(parsed.coreIds.includes(3877), false);
  assert.equal(parsed.skillOrder, 'Q > W > E');
  assert.deepEqual(parsed.spells, [4, 7]);
  assert.equal(parsed.runes.primaryStyleId, 8200);
  assert.equal(parsed.runes.subStyleId, 8300);
  assert.equal(parsed.runes.selectedPerkIds.length, 9);
  assert.equal(parsed.runes.keystoneName, 'Deathfire Touch');

  // 3. BuildAdvisor uses externalBuild override and exposes source/runes/skillOrder
  const ba = new BuildAdvisor('16.24.1');
  const rec = ba.generateRecommendations({
    championName: 'Senna',
    position: 'UTILITY',
    currentGold: 1500,
    ownedItems: [],
    enemyTeam: [],
    externalBuild: parsed
  });
  assert.equal(rec.buildSource.name, 'Lolalytics');
  assert.equal(rec.buildSource.patch, '16.24');
  assert.equal(rec.skillOrder, 'Q > W > E');
  assert.equal(rec.recommendedRunes.keystoneName, 'Deathfire Touch');

  // 4. AccountStore default autoChampSelectAi is true
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-lola-'));
  try {
    const store = new AccountStore(dir);
    assert.equal(store.getSettings().autoChampSelectAi, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 5. Wukong with NONE position never falls back to MAGE items
  const wukongLocal = ba.generateRecommendations({
    championName: 'Wukong',
    position: 'NONE',
    currentGold: 3300,
    ownedItems: [],
    enemyTeam: []
  });
  assert.equal(wukongLocal.archetype, 'BRUISER');
  assert.equal(wukongLocal.buildSource.name, 'Local');
  const wukongLocalIds = wukongLocal.nextItems.map((i) => i.id);
  assert.equal(wukongLocalIds.includes(3020), false);
  assert.equal(wukongLocalIds.includes(3118), false);
  assert.equal(wukongLocalIds.includes(4645), false);

  // 6. Wukong with Lolalytics externalBuild recommends exact core order [Trinity Force, Plated Steelcaps, Black Cleaver]
  const emptyThreats = ba.analyzeEnemyThreats([]);
  assert.equal(emptyThreats.adPercent, 50);
  assert.equal(emptyThreats.apPercent, 50);

  const wukongExt = {
    source: 'lolalytics',
    patch: '16.24',
    lane: 'jungle',
    tier: 'A-',
    winrate: 52.7,
    games: 136300,
    bootsId: 3047,
    coreIds: [3078, 3071, 6333, 3026, 3156]
  };
  const wukongLola = ba.generateRecommendations({
    championName: 'Wukong',
    position: 'NONE',
    currentGold: 3300,
    ownedItems: [],
    enemyTeam: [],
    externalBuild: wukongExt
  });
  assert.equal(wukongLola.buildSource.name, 'Lolalytics');
  assert.equal(wukongLola.archetype, 'BRUISER');
  assert.deepEqual(wukongLola.nextItems.map((i) => i.id), [3078, 3047, 3071]);

  const mixedEnemies = [
    { championName: 'Darius', kills: 0, deaths: 0, assists: 0 },
    { championName: 'Viego', kills: 0, deaths: 0, assists: 0 },
    { championName: 'Ahri', kills: 0, deaths: 0, assists: 0 },
    { championName: 'Jinx', kills: 0, deaths: 0, assists: 0 },
    { championName: 'Lux', kills: 0, deaths: 0, assists: 0 }
  ];
  const wukongMixed = ba.generateRecommendations({
    championName: 'Wukong',
    position: 'JUNGLE',
    currentGold: 3300,
    ownedItems: [],
    enemyTeam: mixedEnemies,
    externalBuild: wukongExt
  });
  assert.deepEqual(wukongMixed.nextItems.map((i) => i.id), [3078, 3047, 3071]);

  const adHeavyEnemies = [
    { championName: 'Darius', kills: 4, deaths: 0, assists: 1 },
    { championName: 'Zed', kills: 5, deaths: 1, assists: 0 },
    { championName: 'Jinx', kills: 3, deaths: 1, assists: 2 },
    { championName: 'Yasuo', kills: 2, deaths: 2, assists: 1 },
    { championName: 'Nautilus', kills: 0, deaths: 2, assists: 5 }
  ];
  const wukongLate = ba.generateRecommendations({
    championName: 'Wukong',
    position: 'JUNGLE',
    currentGold: 3300,
    ownedItems: [{ itemID: 3078 }, { itemID: 3047 }, { itemID: 3071 }],
    enemyTeam: adHeavyEnemies,
    externalBuild: wukongExt
  });
  assert.equal(wukongLate.nextItems[0].id, 6333);

  // 7. Unknown champion with empty position & AD melee liveStats infers BRUISER (not MAGE)
  assert.equal(
    ba.inferArchetype('FutureADChamp', '', {
      liveStats: { attackDamage: 72, abilityPower: 0, attackRange: 175 }
    }),
    'BRUISER'
  );
});

test('ai_coach & lcu_connector: ADC vs Support role disambiguation (roaming support / 1v2 bot), exact KP math & Senna Support preservation', () => {
  const { AiCoach } = require('../src/ai_coach');
  const { LcuConnector } = require('../src/lcu_connector');
  const ai = new AiCoach();

  // 1. Exact Smolder ADC 16-min stomp regression (mislabeled UTILITY in archive, Leona holds support quest item 3869)
  const smolderAdcMatch = {
    championName: 'Smolder',
    role: 'UTILITY',
    queueId: 420,
    queueCategory: 'SOLO',
    queueLabel: 'Ranked Solo/Duo',
    gameDuration: 960,
    win: false,
    kills: 1,
    deaths: 2,
    assists: 3,
    kdaRatio: 2.0,
    cs: 92,
    csPerMin: 5.8,
    visionScore: 8,
    wardsPlaced: 5,
    controlWards: 0,
    damageDealt: 7063,
    items: [{ id: 3508 }, { id: 3158 }],
    scoreboard: {
      BLUE: [
        { isMe: false, role: 'TOP', championName: 'Ornn', kills: 1, deaths: 5, assists: 0, dmg: 6000, cs: 80, visionScore: 7, items: [{ id: 3068 }] },
        { isMe: false, role: 'JUNGLE', championName: 'Vi', kills: 2, deaths: 4, assists: 1, dmg: 6500, cs: 75, visionScore: 10, items: [{ id: 6692 }] },
        { isMe: false, role: 'MIDDLE', championName: 'Orianna', kills: 1, deaths: 3, assists: 1, dmg: 7500, cs: 105, visionScore: 9, items: [{ id: 6655 }] },
        { isMe: true, role: 'UTILITY', championName: 'Smolder', kills: 1, deaths: 2, assists: 3, dmg: 7063, cs: 92, visionScore: 8, items: [{ id: 3508 }, { id: 3158 }] },
        { isMe: false, role: 'UTILITY', championName: 'Leona', kills: 0, deaths: 4, assists: 2, dmg: 3200, cs: 18, visionScore: 26, items: [{ id: 3869 }, { id: 3047 }] }
      ],
      RED: [
        { isMe: false, role: 'TOP', championName: 'Sett', kills: 8, deaths: 2, assists: 1, dmg: 14000, cs: 130, visionScore: 11, items: [{ id: 6631 }] },
        { isMe: false, role: 'JUNGLE', championName: 'Lillia', kills: 5, deaths: 0, assists: 4, dmg: 11000, cs: 110, visionScore: 15, items: [{ id: 6653 }] },
        { isMe: false, role: 'MIDDLE', championName: 'Ahri', kills: 2, deaths: 1, assists: 5, dmg: 9000, cs: 120, visionScore: 12, items: [{ id: 3118 }] },
        { isMe: false, role: 'BOTTOM', championName: 'Jinx', kills: 2, deaths: 1, assists: 4, dmg: 8500, cs: 125, visionScore: 8, items: [{ id: 3032 }] },
        { isMe: false, role: 'UTILITY', championName: 'Nautilus', kills: 1, deaths: 1, assists: 8, dmg: 4000, cs: 22, visionScore: 29, items: [{ id: 3869 }] }
      ]
    }
  };
  assert.equal(ai.resolveMatchRole(smolderAdcMatch), 'BOTTOM');
  assert.equal(ai.isSupportMatchObj(smolderAdcMatch), false);

  const prompt = ai.buildPrompt('singleMatch', { match: smolderAdcMatch });
  assert.ok(prompt.userPrompt.includes('ADC (BOTTOM)'), 'Prompt must label Smolder as ADC (BOTTOM)');
  assert.ok(prompt.userPrompt.includes('80% (4/5 Team Kills)'), 'KP must be exact 80% (4/5)');
  assert.ok(prompt.userPrompt.includes('Early surrender / one-sided stomp'), 'Prompt must note early stomp context');
  assert.ok(prompt.userPrompt.includes('NOT Support'), 'Prompt must forbid treating ADC as Support');

  // 2. Senna Support preservation (holds support quest item 3877)
  const sennaSupMatch = {
    championName: 'Senna',
    role: 'BOTTOM',
    queueId: 420,
    gameDuration: 1800,
    win: true,
    csPerMin: 2.1,
    visionScore: 68,
    items: [{ id: 3877 }, { id: 3009 }]
  };
  assert.equal(ai.resolveMatchRole(sennaSupMatch), 'UTILITY');
  assert.equal(ai.isSupportMatchObj(sennaSupMatch), true);

  // 3. LcuConnector.reconcileTeamRoles fixes duplicate UTILITY on 5-player team
  const team = [
    { role: 'TOP', championName: 'Ornn', csPerMin: 6.2, visionScore: 10, items: [{ id: 3068 }], spells: [{ id: 4 }, { id: 12 }] },
    { role: 'JUNGLE', championName: 'Vi', csPerMin: 5.5, visionScore: 14, items: [{ id: 6692 }], spells: [{ id: 4 }, { id: 11 }] },
    { role: 'MIDDLE', championName: 'Orianna', csPerMin: 7.1, visionScore: 12, items: [{ id: 6655 }], spells: [{ id: 4 }, { id: 12 }] },
    { role: 'UTILITY', championName: 'Smolder', csPerMin: 5.8, visionScore: 8, items: [{ id: 3508 }], spells: [{ id: 4 }, { id: 21 }] },
    { role: 'UTILITY', championName: 'Leona', csPerMin: 1.1, visionScore: 26, items: [{ id: 3869 }], spells: [{ id: 4 }, { id: 14 }] }
  ];
  LcuConnector.prototype.reconcileTeamRoles(team);
  assert.equal(team[3].role, 'BOTTOM');
  assert.equal(team[4].role, 'UTILITY');
});

test('macro_coach: No-Leash Jungle Gank-Timer (clear profiles, CS camps, DEAD_SAFE, LV6_SPIKE & late-game cleanup)', () => {
  // 1. Early-Ganker (Shaco, Season 2026: 0:55 camps / 2:55 Scuttle)
  const shacoPre = macroCoach.computeJungleGankTimer({
    gameTime: 85,
    enemies: [{ championName: 'Shaco', position: 'JUNGLE', level: 2, cs: 4, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(shacoPre.state, 'PRE_CLEAR');
  assert.equal(shacoPre.severity, 'safe');

  const shacoWard = macroCoach.computeJungleGankTimer({
    gameTime: 105,
    enemies: [{ championName: 'Shaco', position: 'JUNGLE', level: 3, cs: 8, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(shacoWard.state, 'WARD_NOW');
  assert.equal(shacoWard.severity, 'warn');

  const shacoGank = macroCoach.computeJungleGankTimer({
    gameTime: 130,
    enemies: [{ championName: 'Shaco', position: 'JUNGLE', level: 3, cs: 12, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(shacoGank.state, 'GANK_DANGER_1');
  assert.equal(shacoGank.severity, 'danger');
  assert.ok(shacoGank.csRead.includes('3-Camp Gank'));

  // 2. Fast Full-Clear (Lillia, Season 2026: 2:55 Scuttle)
  const lilliaFull = macroCoach.computeJungleGankTimer({
    gameTime: 165,
    enemies: [{ championName: 'Lillia', position: 'JUNGLE', level: 4, cs: 24, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(lilliaFull.state, 'GANK_DANGER_1');
  assert.ok(lilliaFull.csRead.includes('Full Clear'));

  const lilliaReset = macroCoach.computeJungleGankTimer({
    gameTime: 210,
    enemies: [{ championName: 'Lillia', position: 'JUNGLE', level: 4, cs: 28, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(lilliaReset.state, 'RESET_WINDOW');
  assert.ok(lilliaReset.csRead.includes('Recall'));

  const lilliaWave2 = macroCoach.computeJungleGankTimer({
    gameTime: 255,
    enemies: [{ championName: 'Lillia', position: 'JUNGLE', level: 5, cs: 40, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(lilliaWave2.state, 'GANK_DANGER_2');

  // 3. Lv.6 Ult-Gank Spike (Nocturne)
  const nocLv6 = macroCoach.computeJungleGankTimer({
    gameTime: 420,
    enemies: [{ championName: 'Nocturne', position: 'JUNGLE', level: 6, cs: 56, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(nocLv6.state, 'LV6_SPIKE');
  assert.equal(nocLv6.severity, 'danger');

  // 4. DEAD_SAFE active even after 16:00
  const deadLate = macroCoach.computeJungleGankTimer({
    gameTime: 1100,
    enemies: [{ championName: 'Nocturne', position: 'JUNGLE', level: 11, cs: 120, isDead: true, respawnTimer: 20 }]
  });
  assert.equal(deadLate.state, 'DEAD_SAFE');
  assert.equal(deadLate.severity, 'safe');
  assert.equal(deadLate.countdownSec, 42);

  // 5. Alive after 16:00 returns null
  const aliveLate = macroCoach.computeJungleGankTimer({
    gameTime: 1100,
    enemies: [{ championName: 'Nocturne', position: 'JUNGLE', level: 11, cs: 120, isDead: false, respawnTimer: 0 }]
  });
  assert.equal(aliveLate, null);
});

test('lolalytics_client: persistent disk cache, stale-while-revalidate, lane fallback & syncAllChampions', async () => {
  const makeFixtureHtml = (lane, bootsId, coreIds, keystoneName) => {
    const fixture = {
      objs: [
        /* 0 */ { summary: '1', header: '2', runes: '3', spells: '4' },
        /* 1 */ { pick: '5' },
        /* 2 */ { patch: '6', lane: '7', tier: '8', wr: 52.7, n: 10000 },
        /* 3 */ {},
        /* 4 */ {},
        /* 5 */ { skillpriority: '9', sums: 'a', runes: 'b', items: 'c' },
        /* 6 */ '16.24',
        /* 7 */ lane,
        /* 8 */ 'A',
        /* 9 */ { id: 'd' },
        /* 10 (a) */ { ids: [4, 11] },
        /* 11 (b) */ { wr: 53.0, page: 'e', set: 'f' },
        /* 12 (c) */ { start: 'g', core: 'h', item4: 'i', item5: '3', item6: '3' },
        /* 13 (d) */ 'QWE',
        /* 14 (e) */ { pri: 0, sec: 4 },
        /* 15 (f) */ { pri: [8010, 9111, 9104, 8299], sec: [8304, 8347], mod: [5005, 5008, 5011] },
        /* 16 (g) */ { setUnique: [1101, 2003] },
        /* 17 (h) */ { set: [bootsId, ...coreIds] },
        /* 18 (i) */ [{ id: 3026 }],
        /* 19 (j) */ { patch: '6', items: '3', runes: 'k' },
        /* 20 (k) */ { '8010': keystoneName }
      ]
    };
    return `<html><body><script type="qwik/json">${JSON.stringify(fixture)}</script></body></html>`;
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-lola-persist-'));
  try {
    const client1 = new lolalyticsClient.LolalyticsClient({
      storageDir: dir,
      fetchHtmlFn: async (url) => {
        if (url.includes('/wukong/')) {
          return makeFixtureHtml('jungle', 3047, [3078, 3071, 6333], 'Conqueror');
        }
        if (url.includes('/ahri/')) {
          return makeFixtureHtml('middle', 3020, [3118, 4645, 3157], 'Electrocute');
        }
        throw new Error('simulated 500');
      }
    });

    const status = await client1.syncAllChampions(['Wukong', 'Ahri', 'BrokenChamp'], {
      forceRefresh: true,
      concurrency: 2,
      delayMs: 0
    });
    assert.equal(status.total, 3);
    assert.equal(status.completed, 3);
    assert.equal(status.updated, 2);
    assert.equal(status.failed, 1);
    assert.ok(fs.existsSync(path.join(dir, 'lolalytics_builds.json')));

    // Simulate restart with a brand-new client instance (no network calls)
    const client2 = new lolalyticsClient.LolalyticsClient({
      storageDir: dir,
      fetchHtmlFn: async () => {
        throw new Error('offline');
      }
    });

    const wkAuto = client2.getCachedBuild('Wukong', '');
    assert.ok(wkAuto);
    assert.equal(wkAuto.bootsId, 3047);
    assert.equal(wkAuto.coreIds[0], 3078);

    // Lane fallback: asking for TOP before fetching TOP still returns wukong_auto immediately
    const wkTopFallback = client2.getCachedBuild('Wukong', 'TOP');
    assert.ok(wkTopFallback);
    assert.equal(wkTopFallback.coreIds[0], 3078);

    // Stale-while-revalidate: backdate fetchedAt > CACHE_TTL_MS
    wkAuto.fetchedAt = Date.now() - lolalyticsClient.CACHE_TTL_MS - 60_000;
    assert.equal(client2.isFresh(wkAuto), false);
    assert.ok(client2.getCachedBuild('Wukong', ''));

    // Failing forceRefresh preserves existing persisted build
    const failStatus = await client2.syncAllChampions(['Wukong'], {
      forceRefresh: true,
      concurrency: 1,
      delayMs: 0
    });
    assert.equal(failStatus.failed, 1);
    assert.equal(client2.getCachedBuild('Wukong', '').coreIds[0], 3078);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lolalytics_client: parseLolalyticsHtml extracts per-item WR stats, cores, damageSplit, counters & laneRates', () => {
  const fixture = {
    objs: [
      /* 0 */ {
        summary: '1', header: '2', runes: '3', spells: '3', nav: '4',
        boots: '5', startItem: '6', item1: '7', item2: '8', item3: '9',
        item4: 'a', item5: 'b', popularItem: 'c', winningItem: 'd', enemy: 'r'
      },
      /* 1 */ { pick: 'e', win: 'f' },
      /* 2 */ {
        patch: 'g', lane: 'h', tier: 'i', wr: 52.72, pr: 5.03, br: 4.54,
        n: 136449, cid: 62, rank: 23, rankTotal: 77,
        damage: 'j', counters: 'k'
      },
      /* 3 */ {},
      /* 4 */ { lanes: 'l' },
      /* 5 (boots) */ [[3047, 53.72, 45.43, 61988, 16], [9999, 43.51, 5.49, 7490, 0]],
      /* 6 (start) */ [[1101, 52.99, 62.56, 85365]],
      /* 7 (item1) */ [[3078, 53.05, 91.92, 125421, 11]],
      /* 8 (item2) */ [[3071, 54.6, 67.53, 92142, 19]],
      /* 9 (item3) */ [[6333, 58.63, 33.4, 45577, 26]],
      /* 10 (a, item4) */ [[3026, 64.52, 8.46, 11537, 31]],
      /* 11 (b, item5) */ [[3053, 62.6, 0.79, 1075, 36]],
      /* 12 (c, popular) */ [[3078, 53.02, 94.4, 128814, 12]],
      /* 13 (d, winning) */ [[3026, 64.88, 19.95, 27222, 29]],
      /* 14 (e, pick) */ { items: 'm', runes: '3', sums: '3', skillpriority: 'n' },
      /* 15 (f, win) */ { items: 'o' },
      /* 16 (g) */ '16.24',
      /* 17 (h) */ 'jungle',
      /* 18 (i) */ 'A-',
      /* 19 (j, damage) */ { physical: 15000, magic: 3000, true: 2000 },
      /* 20 (k, counters) */ { strong: [238, 126], weak: [14, 143] },
      /* 21 (l, lanes) */ { top: 12.9, jungle: 84.4, middle: 1.2, bottom: 0.3, support: 1.2 },
      /* 22 (m, pick items) */ { core: 'p' },
      /* 23 (n, skill) */ { id: 'QEW' },
      /* 24 (o, win items) */ { core: 'q' },
      /* 25 (p) */ { set: [3078, 3047, 3071], wr: 54.78, n: 26895 },
      /* 26 (q) */ { set: [3078, 3071, 6333], wr: 59.36, n: 5731 },
      /* 27 (r, enemy) */ { jungle: 's' },
      /* 28 (s, jungle enemies) */ [
        [143, 47.05, 0.37, -4.0, 0.91, 1237],   // Zyra (hard counter, qualified)
        [11, 57.18, 8.98, 4.61, 2.58, 3522],    // Master Yi (best matchup, qualified)
        [64, 52.96, 3.38, -0.99, 8.47, 11554],  // Lee Sin (most common, qualified)
        [59, 52.27, 4.16, -0.21, 4.99, 6811],   // Jarvan IV (qualified, so pool >= 4)
        [999, 10.0, -40.0, -40.0, 0.01, 5]      // Low-sample noise (must be excluded from weak/strong)
      ]
    ]
  };
  const html = `<html><body><script type="qwik/json">${JSON.stringify(fixture)}</script></body></html>`;
  const p = lolalyticsClient.parseLolalyticsHtml(html, { championName: 'Wukong', position: '' });
  assert.ok(p);
  assert.equal(p.cid, 62);
  assert.equal(p.pickrate, 5.03);
  assert.equal(p.banrate, 4.54);
  assert.equal(p.rank, 23);
  assert.equal(p.rankTotal, 77);
  assert.deepEqual(p.damageSplit, { physical: 75, magic: 15, true: 10 });
  assert.deepEqual(p.counters, { strong: [238, 126], weak: [14, 143] });
  assert.equal(p.laneRates.jungle, 84.4);
  assert.deepEqual(p.mostCommonCore, { ids: [3078, 3047, 3071], wr: 54.78, n: 26895 });
  assert.deepEqual(p.highestWinCore, { ids: [3078, 3071, 6333], wr: 59.36, n: 5731 });
  // Synthetic ID 9999 must be filtered out from boots!
  assert.equal(p.itemStats.boots.length, 1);
  assert.equal(p.itemStats.boots[0].id, 3047);
  assert.equal(p.itemStats.item1[0].wr, 53.05);
  assert.equal(p.itemStats.item2[0].id, 3071);
  assert.equal(p.itemStats.item3[0].id, 6333);
  assert.equal(p.itemStats.item4[0].id, 3026);
  assert.equal(p.itemStats.item5[0].id, 3053);
  assert.equal(p.itemStats.popular[0].id, 3078);
  assert.equal(p.itemStats.winning[0].id, 3026);
  // Matchup stats: low-game noise (n=5) filtered out via fallback n>=20
  assert.equal(p.matchupStats.defaultLane, 'jungle');
  assert.equal(p.matchupStats.byLane.jungle.weak[0].id, 143);
  assert.equal(p.matchupStats.byLane.jungle.strong[0].id, 11);
  assert.equal(p.matchupStats.byLane.jungle.common[0].id, 64);
});

test('lolalytics_client: Elo tier URLs and isolated per-Elo disk caching', async () => {
  assert.equal(
    lolalyticsClient.buildLolalyticsUrl('Wukong', 'JUNGLE', 'silver'),
    'https://lolalytics.com/lol/wukong/build/?lane=jungle&tier=silver'
  );
  assert.equal(
    lolalyticsClient.buildLolalyticsUrl('Wukong', '', 'emerald_plus'),
    'https://lolalytics.com/lol/wukong/build/'
  );

  const makeEloHtml = (wr) => {
    const fixture = {
      objs: [
        { summary: '1', header: '2', runes: '3', spells: '3' },
        { pick: '4' },
        { patch: '5', lane: '6', tier: '7', wr, n: 50000 },
        {},
        { items: '8', runes: '3', sums: '3', skillpriority: '9' },
        '16.24',
        'jungle',
        'A',
        { core: 'a' },
        { id: 'QEW' },
        { set: [3078, 3047, 3071] }
      ]
    };
    return `<html><body><script type="qwik/json">${JSON.stringify(fixture)}</script></body></html>`;
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-lola-elo-'));
  try {
    const c1 = new lolalyticsClient.LolalyticsClient({
      storageDir: dir,
      fetchHtmlFn: async (url) => (url.includes('tier=silver') ? makeEloHtml(51.0) : makeEloHtml(52.7))
    });
    const em = await c1.fetchBuild('Wukong', '', { eloTier: 'emerald_plus' });
    const si = await c1.fetchBuild('Wukong', '', { eloTier: 'silver' });
    assert.equal(em.winrate, 52.7);
    assert.equal(em.eloTier, 'emerald_plus');
    assert.equal(si.winrate, 51.0);
    assert.equal(si.eloTier, 'silver');
    c1.saveNow();

    const c2 = new lolalyticsClient.LolalyticsClient({ storageDir: dir });
    assert.equal(c2.getCachedBuild('Wukong', '', 'emerald_plus').winrate, 52.7);
    assert.equal(c2.getCachedBuild('Wukong', '', 'silver').winrate, 51.0);

    // Regression: AccountStore persists lolalyticsElo via saveSettings (no updateSettings method)
    const s1 = new AccountStore(dir);
    s1.saveSettings({ lolalyticsElo: 'silver' });
    const s2 = new AccountStore(dir);
    assert.equal(s2.getSettings().lolalyticsElo, 'silver');

    // 12h auto-sync schedule & persisted per-Elo lastSyncByElo tracking
    assert.equal(lolalyticsClient.AUTO_SYNC_INTERVAL_MS, 12 * 60 * 60 * 1000);
    await c1.syncAllChampions(['Wukong'], { forceRefresh: true, eloTier: 'silver', concurrency: 1, delayMs: 0 });
    assert.equal(c1.isEloSyncDue('silver'), false);
    const c3 = new lolalyticsClient.LolalyticsClient({ storageDir: dir });
    assert.equal(c3.isEloSyncDue('silver'), false);
    assert.ok(c3.getLastSyncForElo('silver') > 0);
    c3.lastSyncByElo.silver = Date.now() - lolalyticsClient.AUTO_SYNC_INTERVAL_MS - 1000;
    assert.equal(c3.isEloSyncDue('silver'), true);

    // Server / Region filter URLs & isolated per-(Elo, Region) caching
    assert.equal(
      lolalyticsClient.buildLolalyticsUrl('Wukong', 'JUNGLE', 'silver', 'euw'),
      'https://lolalytics.com/lol/wukong/build/?lane=jungle&tier=silver&region=euw'
    );
    assert.equal(
      lolalyticsClient.buildLolalyticsUrl('Wukong', '', 'emerald_plus', 'euw'),
      'https://lolalytics.com/lol/wukong/build/?region=euw'
    );
    const cReg = new lolalyticsClient.LolalyticsClient({
      storageDir: dir,
      fetchHtmlFn: async (url) => (url.includes('region=euw') ? makeEloHtml(51.8) : makeEloHtml(51.0))
    });
    await cReg.syncAllChampions(['Wukong'], { forceRefresh: true, eloTier: 'silver', region: 'euw', concurrency: 1, delayMs: 0 });
    assert.equal(cReg.getCachedBuild('Wukong', '', 'silver', 'euw').winrate, 51.8);
    assert.equal(cReg.getCachedBuild('Wukong', '', 'silver', 'all').winrate, 51.0);
    assert.equal(cReg.isFilterSyncDue('silver', 'euw'), false);
    assert.ok(cReg.lastSyncByElo.silver__euw > 0);
    s1.saveSettings({ lolalyticsRegion: 'euw' });
    const s3 = new AccountStore(dir);
    assert.equal(s3.getSettings().lolalyticsRegion, 'euw');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Item Editor: DE/EN item descriptions, Lolalytics allItems, custom item sets persistence & BuildAdvisor override', () => {
  // 1. BuildAdvisor.loadLiveItemData merges German descriptions, plaintext, tags, into & SR flags
  const ba = new BuildAdvisor('16.24.1');
  ba.loadLiveItemData(
    {
      data: {
        3078: {
          name: 'Trinity Force',
          gold: { total: 3333, base: 183, purchasable: true },
          from: ['3057', '3044', '3051'],
          into: [],
          tags: ['Damage', 'AttackSpeed', 'Health'],
          maps: { '11': true },
          plaintext: 'Tons of Damage',
          description: '<mainText>EN desc</mainText>'
        }
      }
    },
    {
      data: {
        3078: {
          name: 'Stärke der Dreieinigkeit',
          plaintext: 'Tonnenweise Schaden',
          description: '<mainText><stats><attention>36</attention> Angriffsschaden</stats></mainText>'
        }
      }
    }
  );
  const tf = ba.liveCatalog[3078];
  assert.equal(tf.name, 'Trinity Force');
  assert.equal(tf.nameDe, 'Stärke der Dreieinigkeit');
  assert.equal(tf.plaintext, 'Tons of Damage');
  assert.ok(tf.description.includes('EN desc'));
  assert.equal(tf.srMap, true);
  assert.equal(tf.purchasable, true);
  assert.deepEqual(tf.tags, ['Damage', 'AttackSpeed', 'Health']);

  // 2. parseLolalyticsHtml extracts itemStats.allItems from root.item
  const fixture = {
    objs: [
      { summary: '1', header: '2', runes: '3', spells: '3', item: '4' },
      { pick: '5' },
      { patch: '6', lane: '7', tier: '8', wr: 52.7, n: 100000 },
      {},
      [[3078, 53.01, 94.4, 128930, 12], [3071, 54.89, 74.47, 101613, 20]],
      { items: '9', runes: '3', sums: '3', skillpriority: 'a' },
      '16.24',
      'jungle',
      'A-',
      { core: 'b' },
      { id: 'QEW' },
      { set: [3078, 3047, 3071] }
    ]
  };
  const parsed = lolalyticsClient.parseLolalyticsHtml(
    `<html><body><script type="qwik/json">${JSON.stringify(fixture)}</script></body></html>`,
    { championName: 'Wukong' }
  );
  assert.equal(parsed.itemStats.allItems.length, 2);
  assert.equal(parsed.itemStats.allItems[0].id, 3078);
  assert.equal(parsed.itemStats.allItems[0].wr, 53.01);

  // 3. AccountStore custom item sets CRUD, persistence & BuildAdvisor active override
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-itemsets-'));
  try {
    const store1 = new AccountStore(dir);
    const saved1 = store1.saveCustomItemSet({
      title: 'Mein Wukong Bruiser',
      championName: 'Wukong',
      championId: 62,
      lane: 'jungle',
      useInBuildAdvisor: true,
      blocks: [
        { title: 'Schuhe', items: [3111] },
        { title: 'Core Build', items: [3078, 6610, 6333] }
      ]
    });
    assert.ok(saved1.id);
    assert.equal(store1.getCustomItemSets().length, 1);

    // Reload from disk
    const store2 = new AccountStore(dir);
    const override = store2.getActiveAdvisorBuildForChampion('Wukong');
    assert.ok(override);
    assert.equal(override.source, 'custom');
    assert.equal(override.bootsId, 3111);
    assert.deepEqual(override.coreIds, [3078, 6610, 6333]);

    // BuildAdvisor reports Custom Set as buildSource
    const rec = ba.generateRecommendations({
      championName: 'Wukong',
      position: 'JUNGLE',
      currentGold: 3400,
      ownedItems: [],
      enemyTeam: [],
      externalBuild: override
    });
    assert.equal(rec.buildSource.name, 'Custom Set');
    assert.equal(rec.buildSource.title, 'Mein Wukong Bruiser');

    // Saving a second active set for Wukong disables the first
    const saved2 = store2.saveCustomItemSet({
      title: 'Wukong Lethality',
      championName: 'Wukong',
      championId: 62,
      useInBuildAdvisor: true,
      blocks: [{ title: 'Core', items: [6698, 3078] }]
    });
    assert.equal(store2.getActiveAdvisorBuildForChampion('Wukong').title, 'Wukong Lethality');
    store2.deleteCustomItemSet(saved1.id);
    store2.deleteCustomItemSet(saved2.id);
    assert.equal(store2.getCustomItemSets().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Rune Editor: Lolalytics runeStats parsing (primary & secondary) and AccountStore custom rune pages persistence', () => {
  const fixture = {
    objs: [
      { summary: '1', header: '2', runes: '3', spells: '4' },
      { pick: '5' },
      { patch: '6', lane: '7', tier: '8', wr: 52.7, n: 136449 },
      { stats: '9' },
      {},
      { items: 'a', runes: '4', sums: '4', skillpriority: 'b' },
      '16.24',
      'jungle',
      'A-',
      {
        '8010': [[97.5, 52.8, 133184]],
        '8304': [[88.1, 53.1, 120000], [64.2, 53.4, 87500]],
        '5005': [[96.9, 52.7, 132398]]
      },
      { core: 'c' },
      { id: 'QEW' },
      { set: [3078, 3047, 3071] }
    ]
  };
  const parsed = lolalyticsClient.parseLolalyticsHtml(
    `<html><body><script type="qwik/json">${JSON.stringify(fixture)}</script></body></html>`,
    { championName: 'Wukong' }
  );
  assert.ok(parsed.runeStats);
  assert.equal(parsed.runeStats['8010'].wr, 52.8);
  assert.equal(parsed.runeStats['8010'].pr, 97.5);
  assert.equal(parsed.runeStats['8304'].secWr, 53.4);
  assert.equal(parsed.runeStats['8304'].secPr, 64.2);
  assert.equal(parsed.runeStats['5005'].n, 132398);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-runepages-'));
  try {
    const s1 = new AccountStore(dir);
    const saved = s1.saveCustomRunePage({
      title: 'Wukong Conqueror',
      championName: 'Wukong',
      championId: 62,
      primaryStyleId: 8000,
      subStyleId: 8300,
      selectedPerkIds: [8010, 9111, 9104, 8299, 8304, 8347, 5005, 5008, 5011]
    });
    assert.ok(saved.id);
    const s2 = new AccountStore(dir);
    const loaded = s2.getCustomRunePages();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].title, 'Wukong Conqueror');
    assert.equal(loaded[0].selectedPerkIds.length, 9);
    s2.deleteCustomRunePage(saved.id);
    assert.equal(s2.getCustomRunePages().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Security: Riot root CA pinned only for local URLs and no DOM-XSS innerHTML in lockPill', () => {
  const { LcuConnector } = require('../src/lcu_connector');
  const pemPath = path.join(__dirname, '..', 'assets', 'riotgames.pem');
  assert.ok(fs.existsSync(pemPath), 'assets/riotgames.pem must exist');
  const pem = fs.readFileSync(pemPath, 'utf8');
  assert.ok(pem.includes('-----BEGIN CERTIFICATE-----'));
  assert.ok(pem.includes('-----END CERTIFICATE-----'));

  assert.equal(LcuConnector.isLocalRiotUrl('https://127.0.0.1:2999/liveclientdata/allgamedata'), true);
  assert.equal(LcuConnector.isLocalRiotUrl('https://127.0.0.1:51234/lol-summoner/v1/current-summoner'), true);
  assert.equal(LcuConnector.isLocalRiotUrl('https://ddragon.leagueoflegends.com/api/versions.json'), false);
  assert.equal(LcuConnector.isLocalRiotUrl('https://europe.api.riotgames.com/lol/match/v5/matches/1'), false);

  assert.notEqual(LcuConnector.riotLocalAgent.options.rejectUnauthorized, false);
  assert.ok(LcuConnector.riotLocalAgent.options.ca, 'riotLocalAgent must pin Riot root CA');

  const lcuSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'lcu_connector.js'), 'utf8');
  assert.ok(!/rejectUnauthorized\s*:\s*false/.test(lcuSrc), 'src/lcu_connector.js must not disable TLS validation');

  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8');
  assert.ok(!rendererSrc.includes('hkL.innerHTML'), 'src/renderer/renderer.js must not assign hkL.innerHTML');
});

test('Enemy Ultimate Tracker: rank 1/2/3 CDs, Ability/Ultimate Haste math, shapeshifters & OCR pings', () => {
  const { LcuConnector } = require('../src/lcu_connector');
  const fake = Object.create(LcuConnector.prototype);
  fake.latestDDragonVersion = ''; // disable background network fetch in unit test
  fake.championNameToId = {
    nocturne: 'Nocturne',
    syndra: 'Syndra',
    elise: 'Elise',
    jayce: 'Jayce',
    nidalee: 'Nidalee',
    udyr: 'Udyr'
  };
  fake.championMap = {};
  fake.championUltCache = {
    Nocturne: { available: true, name: 'Paranoia', icon: 'paranoia.png', cooldowns: [140, 115, 90] },
    Syndra: { available: true, name: 'Unleashed Power', icon: 'syndra_r.png', cooldowns: [120, 100, 80] }
  };
  fake.itemAbilityHasteMap = {
    3118: 15, // Malignance AH (plus +20 Ultimate Haste unique)
    3073: 0,  // Experimental Hexplate (+30 Ultimate Haste unique)
    3158: 10  // Ionian Boots (+10 AH)
  };

  // Lv. 5 locked
  const u5 = fake.extractUltimateInfo('Nocturne', 5, []);
  assert.equal(u5.available, true);
  assert.equal(u5.unlocked, false);
  assert.equal(u5.rank, 0);
  assert.equal(u5.baseCooldown, 140);

  // Lv. 6 / 11 / 16 rank scaling
  assert.equal(fake.extractUltimateInfo('Nocturne', 6, []).effectiveCdSec, 140);
  assert.equal(fake.extractUltimateInfo('Nocturne', 11, []).effectiveCdSec, 115);
  assert.equal(fake.extractUltimateInfo('Nocturne', 16, []).effectiveCdSec, 90);

  // Ability Haste + unique Ultimate Haste (Malignance + duplicate Malignance must NOT stack ult haste)
  const uSyndra = fake.extractUltimateInfo('Syndra', 11, [{ itemID: 3118 }, { itemID: 3118 }, { itemID: 3158 }]);
  assert.equal(uSyndra.abilityHaste, 40); // 15 + 15 + 10
  assert.equal(uSyndra.ultimateHaste, 20); // unique passive -> only once
  assert.equal(uSyndra.effectiveCdSec, Math.round(100 * (100 / (100 + 60))));
  assert.equal(uSyndra.hasHaste, true);

  // Hexplate +30 Ult Haste on Nocturne Lv. 16
  const uNocHex = fake.extractUltimateInfo('Nocturne', 16, [{ itemID: 3073 }]);
  assert.equal(uNocHex.ultimateHaste, 30);
  assert.equal(uNocHex.effectiveCdSec, Math.round(90 * (100 / 130)));

  // Shapeshifters marked unavailable
  for (const name of ['Elise', 'Jayce', 'Nidalee', 'Udyr']) {
    const u = fake.extractUltimateInfo(name, 16, []);
    assert.equal(u.available, false, `${name} should not be trackable`);
  }

  // OCR ping parsing: Lv. 6+ R & ult name matched; < Lv. 6 and ally Ready ignored
  const enemies = [
    { championName: 'Nocturne', position: 'JUNGLE', summonerSpells: [], ultimate: uNocHex },
    { championName: 'Syndra', position: 'MIDDLE', summonerSpells: [], ultimate: uSyndra },
    { championName: 'Ahri', position: 'TOP', summonerSpells: [], ultimate: { available: true, unlocked: false, name: 'Spirit Rush', effectiveCdSec: 130 } }
  ];
  const hits = parseChatLinesForEnemyPings(
    [
      '[15:10] Ally (Senna): Nocturne - R',
      '[15:11] Ally (Senna): Syndra - Unleashed Power',
      '[15:12] Ally (Senna): Ahri - R',
      '[15:13] Ally (Senna): Nocturne - R - Ready'
    ],
    enemies
  );
  assert.equal(hits.length, 2);
  assert.equal(hits[0].championName, 'Nocturne');
  assert.equal(hits[0].spellName, 'R');
  assert.equal(hits[0].effectiveCdSec, uNocHex.effectiveCdSec);
  assert.equal(hits[1].championName, 'Syndra');
  assert.equal(hits[1].spellName, 'R');
  assert.equal(hits[1].effectiveCdSec, uSyndra.effectiveCdSec);
});

test('Jungle Clears: Zen\'Kih HTML parsing, YouTube unwrapping, sections & disk cache', () => {
  const { JungleClearsClient, parseZenKihSheetHtml, unwrapYoutubeUrl } = require('../src/jungle_clears_client');

  assert.equal(
    unwrapYoutubeUrl('https://www.google.com/url?q=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DrxiMY68qgGs&sa=D'),
    'https://www.youtube.com/watch?v=rxiMY68qgGs'
  );
  assert.equal(unwrapYoutubeUrl('https://evil.example.com/phish'), '');
  assert.equal(unwrapYoutubeUrl('javascript:alert(1)'), '');

  const html = `
    <table>
      <tr><td>Champion</td><td>Patch</td><td>Camps</td><td>Smite(s)</td><td>Time</td><td>Path</td><td>Link</td><td>Player</td><td>Notes</td></tr>
      <tr><td>Meta Junglers:</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td>Aatrox</td><td>26.16</td><td>6</td><td>1</td><td>02:41</td><td>Blue-&gt;Gromp-&gt;Wolves-&gt;Raptors-&gt;Krugs-&gt;Red</td><td><a href="https://www.google.com/url?q=https://www.youtube.com/watch?v%3DrxiMY68qgGs&amp;sa=D">link</a></td><td>MikeBEASTon</td><td>QEQ</td></tr>
      <tr><td>Wukong</td><td>26.12</td><td>6</td><td>1</td><td>02:58</td><td>Red-&gt;Krugs-&gt;Raptors-&gt;Recall-&gt;Wolves-&gt;Gromp-&gt;Blue</td><td>https://youtu.be/abc123def</td><td>Zen&#39;Kih</td><td>QEW</td></tr>
      <tr><td>Off-Meta Junglers:</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td>Amumu</td><td>26.17</td><td>6</td><td>2</td><td>02:36</td><td>Blue-&gt;Gromp-&gt;Wolves-&gt;Raptors-&gt;Red-&gt;Krugs</td><td><a href="https://www.youtube.com/watch?v=3evGboNJssY">vid</a></td><td>MikeBEASTon</td><td>WEQ</td></tr>
      <tr><td>Outdated Clears:</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td>Wukong</td><td>25.01</td><td>6</td><td>2</td><td>02:20</td><td>Blue-&gt;Full</td><td></td><td>Old</td><td>old</td></tr>
      <tr><td>Helpful resources:</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td>Ignored</td><td>26.01</td><td>6</td><td>1</td><td>01:30</td><td>Fake</td><td></td><td>X</td><td>Y</td></tr>
    </table>
  `;
  const parsed = parseZenKihSheetHtml(html, { seasonLabel: 'S16/2026' });
  assert.equal(parsed.entries.length, 4);
  assert.equal(parsed.uniqueChampions, 3);
  assert.equal(parsed.entries[0].champion, 'Wukong'); // sorted by timeSec asc
  assert.equal(parsed.byChampion.wukong.fastest.time, '02:58'); // prefers non-outdated clear
  assert.equal(parsed.byChampion.wukong.fastest.hasRecall, true);
  assert.equal(parsed.byChampion.wukong.fastest.videoUrl, 'https://youtu.be/abc123def');
  assert.equal(parsed.byChampion.aatrox.fastest.startCamp, 'Blue');
  assert.equal(parsed.byChampion.amumu.fastest.category, 'offmeta');
  assert.equal(parsed.byChampion.aatrox.fastest.videoUrl, 'https://www.youtube.com/watch?v=rxiMY68qgGs');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poromac-clears-'));
  try {
    const c1 = new JungleClearsClient();
    c1.attachStorage(dir);
    c1.cache = parsed;
    c1.saveNow();

    const c2 = new JungleClearsClient();
    c2.attachStorage(dir);
    assert.equal(c2.isFresh(), true);
    assert.equal(c2.getChampionClears('MonkeyKing').fastest.time, '02:58');
    assert.equal(c2.getChampionClears('Aatrox').fastest.time, '02:41');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('analytics_engine: Radar/Elo benchmarks, Matchup bans, Tilt detector, Heatmap & H2H Gold Swing', () => {
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 420 }), true);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 440 }), true);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 400 }), false);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 430 }), false);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 450 }), false);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 700, queueCategory: 'FLEX', queueLabel: 'Clash' }), false);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueId: 1700 }), false);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueCategory: 'SOLO' }), true);
  assert.equal(analyticsEngine.isRankedQueueMatch({ queueCategory: 'FLEX', queueLabel: 'Clash' }), false);

  const now = Date.now();
  const matches = [
    {
      gameId: '1', queueId: 420, queueCategory: 'SOLO', win: true, role: 'MIDDLE', championName: 'Ahri', gameDuration: 1800, gameCreation: now - 4 * 3600 * 1000,
      kills: 8, deaths: 2, assists: 7, cs: 230, csPerMin: 7.7, goldEarned: 13800, damageDealt: 28000, visionScore: 34,
      details: { kp: 68, controlWards: 2, damageToObjectives: 14000, damageToTurrets: 6500 },
      laneDiffs: { csd10: 14, gd10: 550, csd15: 22, gd15: 750, xpd15: 420 },
      minuteFrames: [
        { minute: 0, csDiff: 0, goldDiff: 0, teamGoldDiff: 0 },
        { minute: 10, csDiff: 14, goldDiff: 550, teamGoldDiff: -2400 },
        { minute: 15, csDiff: 22, goldDiff: 750, xpDiff: 420, teamGoldDiff: 1800 },
        { minute: 30, csDiff: 30, goldDiff: 1200, teamGoldDiff: 4500 }
      ],
      combatEvents: [
        { x: 7500, y: 7500, minute: 8, type: 'kill' },
        { x: 5200, y: 9800, minute: 11, type: 'death' }
      ],
      scoreboard: {
        BLUE: [{ isMe: true, role: 'MIDDLE', championName: 'Ahri', gold: 13800, cs: 230, dmg: 28000, visionScore: 34, kp: 68, dmgToObjectives: 14000, dmgToTurrets: 6500, champLevel: 16 }],
        RED: [{ isMe: false, role: 'MIDDLE', championName: 'Zed', gold: 11200, cs: 190, dmg: 19000, visionScore: 18, kp: 45, dmgToObjectives: 3000, dmgToTurrets: 2000, champLevel: 14 }]
      }
    },
    {
      gameId: '2', queueId: 420, queueCategory: 'SOLO', win: false, role: 'MIDDLE', championName: 'Ahri', gameDuration: 1800, gameCreation: now - 3 * 3600 * 1000 - 20 * 60 * 1000,
      kills: 2, deaths: 7, assists: 3, cs: 180, csPerMin: 6.0, goldEarned: 10000, damageDealt: 15000, visionScore: 20,
      details: { kp: 35, controlWards: 0, damageToObjectives: 4000, damageToTurrets: 2000 },
      combatEvents: [{ x: 5300, y: 9600, minute: 9, type: 'death' }],
      scoreboard: {
        BLUE: [{ isMe: true, role: 'MIDDLE', championName: 'Ahri' }],
        RED: [{ isMe: false, role: 'MIDDLE', championName: 'Nautilus' }]
      }
    },
    {
      gameId: '3', queueId: 440, queueCategory: 'FLEX', win: false, role: 'MIDDLE', championName: 'Ahri', gameDuration: 1800, gameCreation: now - 2.5 * 3600 * 1000 - 15 * 60 * 1000,
      kills: 1, deaths: 8, assists: 2, cs: 170, csPerMin: 5.7, goldEarned: 9500, damageDealt: 14000, visionScore: 18,
      details: { kp: 30, controlWards: 0, damageToObjectives: 3000, damageToTurrets: 1500 },
      scoreboard: {
        BLUE: [{ isMe: true, role: 'MIDDLE', championName: 'Ahri' }],
        RED: [{ isMe: false, role: 'MIDDLE', championName: 'Nautilus' }, { isMe: false, role: 'JUNGLE', championName: 'Zed' }]
      }
    },
    // Non-ranked spoilers (Normal, ARAM, Clash) — must be completely excluded from analytics & summary
    {
      gameId: '4', queueId: 400, queueCategory: 'NORMAL', win: true, role: 'TOP', championName: 'Garen', gameDuration: 1600, gameCreation: now - 2 * 3600 * 1000,
      kills: 10, deaths: 1, assists: 5, cs: 220, csPerMin: 8.2, goldEarned: 14000, damageDealt: 30000, visionScore: 15,
      combatEvents: [{ x: 1500, y: 13000, minute: 5, type: 'death' }],
      scoreboard: {
        BLUE: [{ isMe: true, role: 'TOP', championName: 'Garen' }],
        RED: [{ isMe: false, role: 'TOP', championName: 'Teemo' }]
      }
    },
    {
      gameId: '5', queueId: 450, queueCategory: 'ARAM', role: 'ARAM', win: false, championName: 'Lux', gameDuration: 1100, gameCreation: now - 1.5 * 3600 * 1000,
      kills: 5, deaths: 10, assists: 20, cs: 40, csPerMin: 2.2, goldEarned: 11000, damageDealt: 35000, visionScore: 0,
      combatEvents: [{ x: 7500, y: 7500, minute: 6, type: 'death' }],
      scoreboard: {
        BLUE: [{ isMe: true, role: 'ARAM', championName: 'Lux' }],
        RED: [{ isMe: false, role: 'ARAM', championName: 'Teemo' }]
      }
    },
    {
      gameId: '6', queueId: 700, queueCategory: 'FLEX', queueLabel: 'Clash', win: true, role: 'MIDDLE', championName: 'Ahri', gameDuration: 2000, gameCreation: now - 3600 * 1000,
      kills: 9, deaths: 2, assists: 11, cs: 250, csPerMin: 7.5, goldEarned: 15000, damageDealt: 32000, visionScore: 28,
      combatEvents: [{ x: 3000, y: 3000, minute: 12, type: 'death' }],
      scoreboard: {
        BLUE: [{ isMe: true, role: 'MIDDLE', championName: 'Ahri' }],
        RED: [{ isMe: false, role: 'MIDDLE', championName: 'Teemo' }]
      }
    }
  ];

  // 1. Radar & Elo Benchmarks
  const radar = analyticsEngine.computePlaystyleRadarAndBenchmarks(matches);
  assert.equal(radar.sampleSize, 3);
  assert.equal(radar.primaryRole, 'MIDDLE');
  assert.equal(radar.categories.length, 6);
  assert.ok(radar.overallScore > 0 && radar.overallScore <= 100);
  assert.ok(radar.badges.some((b) => b.label.includes('Early Laner')));

  // 2. Matchup History & Ban Candidates
  const mu = analyticsEngine.computeMatchupHistory(matches);
  assert.equal(mu.totalMatchesAnalyzed, 3);
  assert.equal(mu.toughest[0].championName, 'Nautilus');
  assert.equal(mu.toughest[0].winrate, 0);
  assert.equal(mu.best[0].championName, 'Zed');
  assert.equal(mu.all.some((o) => o.championName === 'Teemo'), false);

  // 3. Tilt & Session Detector
  const tilt = analyticsEngine.computeTiltAndSessionAnalysis(matches);
  assert.equal(tilt.totalGames, 3);
  assert.equal(tilt.sessionCount, 1);
  assert.equal(tilt.byGameNum[0].winrate, 100);
  assert.equal(tilt.afterLoss.instant.games, 1);

  // 4. Combat Heatmap
  const hm = analyticsEngine.computeAggregateCombatHeatmap(matches);
  assert.equal(hm.matchesWithMapData, 2);
  assert.equal(hm.totalKills, 1);
  assert.equal(hm.totalDeaths, 2);
  assert.equal(hm.earlyDeaths, 2);
  assert.equal(hm.topDeathZone, 'River');

  // 5. H2H & Gold Swing
  const h2h = analyticsEngine.computeHeadToHeadAndGoldSwing(matches[0]);
  assert.equal(h2h.laneDiffs.gd15, 750);
  assert.equal(h2h.swingAlert.type, 'comeback');
  assert.equal(h2h.h2hRows.length, 7);

  // 6. Profile Summary excludes non-ranked matches while preserving full archive in result.matches
  const profileSummary = new LcuConnector().buildAccountProfileSummary({ matches });
  assert.equal(profileSummary.summary.totalGames, 3);
  assert.equal(profileSummary.roleDistribution.some((r) => r.role === 'ARAM'), false);
  assert.equal(profileSummary.matches.length, 6);
});
