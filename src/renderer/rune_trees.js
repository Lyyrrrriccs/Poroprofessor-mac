/**
 * PoroMac Visual Rune Trees & Stat Shards Metadata (German Labels + Riot Data Dragon CDN Icons)
 */
(function () {
  const BASE = 'https://ddragon.leagueoflegends.com/cdn/img/';

  const TREES = {
    8000: {
      id: 8000,
      name: 'Präzision',
      color: '#c8aa6e',
      icon: BASE + 'perk-images/Styles/7201_Precision.png',
      rows: [
        [
          { id: 8005, name: 'Fokussierter Angriff', icon: BASE + 'perk-images/Styles/Precision/PressTheAttack/PressTheAttack.png' },
          { id: 8008, name: 'Tödliches Tempo', icon: BASE + 'perk-images/Styles/Precision/LethalTempo/LethalTempoTemp.png' },
          { id: 8021, name: 'Leichtfüßigkeit', icon: BASE + 'perk-images/Styles/Precision/FleetFootwork/FleetFootwork.png' },
          { id: 8010, name: 'Eroberer', icon: BASE + 'perk-images/Styles/Precision/Conqueror/Conqueror.png' }
        ],
        [
          { id: 9101, name: 'Absorptionsleben', icon: BASE + 'perk-images/Styles/Precision/AbsorbLife/AbsorbLife.png' },
          { id: 9111, name: 'Triumph', icon: BASE + 'perk-images/Styles/Precision/Triumph.png' },
          { id: 8009, name: 'Geistesgegenwart', icon: BASE + 'perk-images/Styles/Precision/PresenceOfMind/PresenceOfMind.png' }
        ],
        [
          { id: 9104, name: 'Legende: Eifer', icon: BASE + 'perk-images/Styles/Precision/LegendAlacrity/LegendAlacrity.png' },
          { id: 9105, name: 'Legende: Tempo', icon: BASE + 'perk-images/Styles/Precision/LegendHaste/LegendHaste.png' },
          { id: 9103, name: 'Legende: Blutlinie', icon: BASE + 'perk-images/Styles/Precision/LegendBloodline/LegendBloodline.png' }
        ],
        [
          { id: 8014, name: 'Gnadenstoß', icon: BASE + 'perk-images/Styles/Precision/CoupDeGrace/CoupDeGrace.png' },
          { id: 8017, name: 'Niedermäher', icon: BASE + 'perk-images/Styles/Precision/CutDown/CutDown.png' },
          { id: 8299, name: 'Letztes Gefecht', icon: BASE + 'perk-images/Styles/Sorcery/LastStand/LastStand.png' }
        ]
      ]
    },
    8100: {
      id: 8100,
      name: 'Dominanz',
      color: '#dc2626',
      icon: BASE + 'perk-images/Styles/7200_Domination.png',
      rows: [
        [
          { id: 8112, name: 'Elektrisieren', icon: BASE + 'perk-images/Styles/Domination/Electrocute/Electrocute.png' },
          { id: 8128, name: 'Dunkle Seelenernte', icon: BASE + 'perk-images/Styles/Domination/DarkHarvest/DarkHarvest.png' },
          { id: 9923, name: 'Klingenhagel', icon: BASE + 'perk-images/Styles/Domination/HailOfBlades/HailOfBlades.png' }
        ],
        [
          { id: 8126, name: 'Perfider Trick', icon: BASE + 'perk-images/Styles/Domination/CheapShot/CheapShot.png' },
          { id: 8139, name: 'Geschmack von Blut', icon: BASE + 'perk-images/Styles/Domination/TasteOfBlood/GreenTerror_TasteOfBlood.png' },
          { id: 8143, name: 'Plötzlicher Einschlag', icon: BASE + 'perk-images/Styles/Domination/SuddenImpact/SuddenImpact.png' }
        ],
        [
          { id: 8137, name: 'Sechster Sinn', icon: BASE + 'perk-images/Styles/Domination/SixthSense/SixthSense.png' },
          { id: 8140, name: 'Grausame Andenken', icon: BASE + 'perk-images/Styles/Domination/GrislyMementos/GrislyMementos.png' },
          { id: 8141, name: 'Tiefenschutz', icon: BASE + 'perk-images/Styles/Domination/DeepWard/DeepWard.png' }
        ],
        [
          { id: 8135, name: 'Schatzjäger', icon: BASE + 'perk-images/Styles/Domination/TreasureHunter/TreasureHunter.png' },
          { id: 8105, name: 'Erbarmungsloser Jäger', icon: BASE + 'perk-images/Styles/Domination/RelentlessHunter/RelentlessHunter.png' },
          { id: 8106, name: 'Ultimativer Jäger', icon: BASE + 'perk-images/Styles/Domination/UltimateHunter/UltimateHunter.png' }
        ]
      ]
    },
    8200: {
      id: 8200,
      name: 'Zauberei',
      color: '#6366f1',
      icon: BASE + 'perk-images/Styles/7202_Sorcery.png',
      rows: [
        [
          { id: 8214, name: 'Aery beschwören', icon: BASE + 'perk-images/Styles/Sorcery/SummonAery/SummonAery.png' },
          { id: 8229, name: 'Arkaner Komet', icon: BASE + 'perk-images/Styles/Sorcery/ArcaneComet/ArcaneComet.png' },
          { id: 8230, name: 'Phasenrausch', icon: BASE + 'perk-images/Styles/Sorcery/PhaseRush/PhaseRush.png' }
        ],
        [
          { id: 8224, name: 'Axiom-Arkanist', icon: BASE + 'perk-images/Styles/Sorcery/NullifyingOrb/Axiom_Arcanist.png' },
          { id: 8226, name: 'Manafluss', icon: BASE + 'perk-images/Styles/Sorcery/ManaflowBand/ManaflowBand.png' },
          { id: 8275, name: 'Nimbus-Umhang', icon: BASE + 'perk-images/Styles/Sorcery/NimbusCloak/6361.png' }
        ],
        [
          { id: 8210, name: 'Überlegenheit', icon: BASE + 'perk-images/Styles/Sorcery/Transcendence/Transcendence.png' },
          { id: 8234, name: 'Flinkheit', icon: BASE + 'perk-images/Styles/Sorcery/Celerity/CelerityTemp.png' },
          { id: 8233, name: 'Absoluter Fokus', icon: BASE + 'perk-images/Styles/Sorcery/AbsoluteFocus/AbsoluteFocus.png' }
        ],
        [
          { id: 8237, name: 'Hitzewelle', icon: BASE + 'perk-images/Styles/Sorcery/Scorch/Scorch.png' },
          { id: 8232, name: 'Wasserwandeln', icon: BASE + 'perk-images/Styles/Sorcery/Waterwalking/Waterwalking.png' },
          { id: 8236, name: 'Aufziehender Sturm', icon: BASE + 'perk-images/Styles/Sorcery/GatheringStorm/GatheringStorm.png' }
        ]
      ]
    },
    8300: {
      id: 8300,
      name: 'Inspiration',
      color: '#38bdf8',
      icon: BASE + 'perk-images/Styles/7203_Whimsy.png',
      rows: [
        [
          { id: 8351, name: 'Eiszeit', icon: BASE + 'perk-images/Styles/Inspiration/GlacialAugment/GlacialAugment.png' },
          { id: 8360, name: 'Entsiegeltes Zauberbuch', icon: BASE + 'perk-images/Styles/Inspiration/UnsealedSpellbook/UnsealedSpellbook.png' },
          { id: 8369, name: 'Erstschlag', icon: BASE + 'perk-images/Styles/Inspiration/FirstStrike/FirstStrike.png' }
        ],
        [
          { id: 8306, name: 'Hextech-Blitzfalle', icon: BASE + 'perk-images/Styles/Inspiration/HextechFlashtraption/HextechFlashtraption.png' },
          { id: 8304, name: 'Magisches Schuhwerk', icon: BASE + 'perk-images/Styles/Inspiration/MagicalFootwear/MagicalFootwear.png' },
          { id: 8321, name: 'Cashback', icon: BASE + 'perk-images/Styles/Inspiration/CashBack/CashBack2.png' }
        ],
        [
          { id: 8313, name: 'Dreifach-Tonikum', icon: BASE + 'perk-images/Styles/Inspiration/PerfectTiming/AlchemistCabinet.png' },
          { id: 8352, name: 'Zeitkrümmungstonikum', icon: BASE + 'perk-images/Styles/Inspiration/TimeWarpTonic/TimeWarpTonic.png' },
          { id: 8345, name: 'Kekslieferung', icon: BASE + 'perk-images/Styles/Inspiration/BiscuitDelivery/BiscuitDelivery.png' }
        ],
        [
          { id: 8347, name: 'Kosmische Einsicht', icon: BASE + 'perk-images/Styles/Inspiration/CosmicInsight/CosmicInsight.png' },
          { id: 8410, name: 'Anziehungskraft', icon: BASE + 'perk-images/Styles/Resolve/ApproachVelocity/ApproachVelocity.png' },
          { id: 8316, name: 'Alleswisser', icon: BASE + 'perk-images/Styles/Inspiration/JackOfAllTrades/JackofAllTrades2.png' }
        ]
      ]
    },
    8400: {
      id: 8400,
      name: 'Entschlossenheit',
      color: '#22c55e',
      icon: BASE + 'perk-images/Styles/7204_Resolve.png',
      rows: [
        [
          { id: 8437, name: 'Umklammerung', icon: BASE + 'perk-images/Styles/Resolve/GraspOfTheUndying/GraspOfTheUndying.png' },
          { id: 8439, name: 'Nachbeben', icon: BASE + 'perk-images/Styles/Resolve/VeteranAftershock/VeteranAftershock.png' },
          { id: 8465, name: 'Hüter', icon: BASE + 'perk-images/Styles/Resolve/Guardian/Guardian.png' }
        ],
        [
          { id: 8446, name: 'Abriss', icon: BASE + 'perk-images/Styles/Resolve/Demolish/Demolish.png' },
          { id: 8463, name: 'Lebensquelle', icon: BASE + 'perk-images/Styles/Resolve/FontOfLife/FontOfLife.png' },
          { id: 8401, name: 'Schildschlag', icon: BASE + 'perk-images/Styles/Resolve/MirrorShell/MirrorShell.png' }
        ],
        [
          { id: 8429, name: 'Konditionierung', icon: BASE + 'perk-images/Styles/Resolve/Conditioning/Conditioning.png' },
          { id: 8444, name: 'Aufschwung', icon: BASE + 'perk-images/Styles/Resolve/SecondWind/SecondWind.png' },
          { id: 8473, name: 'Knochenpanzerung', icon: BASE + 'perk-images/Styles/Resolve/BonePlating/BonePlating.png' }
        ],
        [
          { id: 8451, name: 'Zuwachs', icon: BASE + 'perk-images/Styles/Resolve/Overgrowth/Overgrowth.png' },
          { id: 8453, name: 'Frische', icon: BASE + 'perk-images/Styles/Resolve/Revitalize/Revitalize.png' },
          { id: 8242, name: 'Unerschrocken', icon: BASE + 'perk-images/Styles/Sorcery/Unflinching/Unflinching.png' }
        ]
      ]
    }
  };

  const SHARD_ROWS = [
    [
      { id: 5008, name: 'Adaptive Kraft (+9)', icon: '✦' },
      { id: 5005, name: 'Angriffstempo (+10%)', icon: '⚔' },
      { id: 5007, name: 'Fähigkeitstempo (+8)', icon: '⌛' }
    ],
    [
      { id: 5008, name: 'Adaptive Kraft (+9)', icon: '✦' },
      { id: 5010, name: 'Lauftempo (+2%)', icon: '»' },
      { id: 5001, name: 'Leben (+10–180 Skal.)', icon: '♥' }
    ],
    [
      { id: 5011, name: 'Leben (+65)', icon: '♥' },
      { id: 5013, name: 'Zähigkeit & Slow-Res. (+10%)', icon: '🛡' },
      { id: 5001, name: 'Leben (+10–180 Skal.)', icon: '♥' }
    ]
  ];

  // Lookup helpers for compact rune badges on match cards & scoreboard
  const RUNE_BY_ID = {};
  for (const tree of Object.values(TREES)) {
    for (const row of tree.rows) {
      for (const r of row) {
        RUNE_BY_ID[r.id] = { ...r, treeId: tree.id, treeColor: tree.color };
      }
    }
  }

  window.POROMAC_RUNE_DATA = {
    TREES,
    SHARD_ROWS,
    RUNE_BY_ID,
    getTree(id) {
      return TREES[Number(id)] || null;
    },
    getRuneIcon(id) {
      return RUNE_BY_ID[Number(id)]?.icon || '';
    },
    getTreeIcon(id) {
      return TREES[Number(id)]?.icon || '';
    }
  };
})();
