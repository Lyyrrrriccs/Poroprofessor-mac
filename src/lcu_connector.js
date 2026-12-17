const https = require('https');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BuildAdvisor } = require('./build_advisor');

const httpsAgent = new https.Agent({
  rejectUnauthorized: false
});

class LcuConnector {
  constructor() {
    this.credentials = null;
    this.championMap = {};
    this.latestDDragonVersion = '16.22.1';
    this.buildAdvisor = new BuildAdvisor(this.latestDDragonVersion);
    this.initDDragon();
  }

  async initDDragon() {
    try {
      const versions = await this.fetchJson('https://ddragon.leagueoflegends.com/api/versions.json');
      if (Array.isArray(versions) && versions.length > 0) {
        this.latestDDragonVersion = versions[0];
        this.buildAdvisor.setVersion(this.latestDDragonVersion);
      }
      const champData = await this.fetchJson(
        `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/en_US/champion.json`
      );
      if (champData && champData.data) {
        for (const key of Object.keys(champData.data)) {
          const champ = champData.data[key];
          this.championMap[parseInt(champ.key, 10)] = {
            id: champ.id,
            name: champ.name,
            icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/${champ.id}.png`
          };
        }
      }
    } catch (e) {
      // Fallback if offline
    }
  }

  getChampionInfo(champId) {
    if (!champId || champId === 0) {
      return {
        id: 'None',
        name: 'Selecting...',
        icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/profileicon/29.png`
      };
    }
    return this.championMap[champId] || {
      id: `Champ_${champId}`,
      name: `Champion #${champId}`,
      icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/profileicon/29.png`
    };
  }

  fetchJson(url, options = {}, bodyData = null) {
    return new Promise((resolve, reject) => {
      const payload = bodyData !== null ? JSON.stringify(bodyData) : null;
      const headers = { ...(options.headers || {}) };
      if (payload !== null) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = https.request(
        url,
        { ...options, headers, agent: httpsAgent, timeout: 4000 },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              if (!data || !data.trim()) {
                return resolve({ ok: true, statusCode: res.statusCode });
              }
              try {
                resolve(JSON.parse(data));
              } catch (err) {
                resolve({ ok: true, raw: data });
              }
            } else {
              reject(new Error(`HTTP ${res.statusCode}`));
            }
          });
        }
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });
      if (payload !== null) {
        req.write(payload);
      }
      req.end();
    });
  }

  /**
   * Discovers the LeagueClientUx process on macOS or Windows to extract port and remoting-auth-token
   */
  discoverLcuCredentials() {
    return new Promise((resolve) => {
      const parseCommandLine = (stdout) => {
        if (!stdout) return null;
        const portMatch = stdout.match(/--app-port=([0-9]+)/);
        const tokenMatch = stdout.match(/--remoting-auth-token=([\w-_]+)/);
        if (portMatch && tokenMatch) {
          return {
            port: portMatch[1],
            token: tokenMatch[1],
            authHeader: 'Basic ' + Buffer.from(`riot:${tokenMatch[1]}`).toString('base64')
          };
        }
        return null;
      };

      const checkLockfiles = () => {
        const candidates =
          process.platform === 'win32'
            ? [
                'C:\\Riot Games\\League of Legends\\lockfile',
                'D:\\Riot Games\\League of Legends\\lockfile'
              ]
            : ['/Applications/League of Legends.app/Contents/LoL/lockfile'];

        for (const lockfilePath of candidates) {
          if (fs.existsSync(lockfilePath)) {
            try {
              const content = fs.readFileSync(lockfilePath, 'utf8');
              const parts = content.split(':');
              if (parts.length >= 4) {
                return {
                  port: parts[2],
                  token: parts[3],
                  authHeader: 'Basic ' + Buffer.from(`riot:${parts[3]}`).toString('base64')
                };
              }
            } catch (e) {
              // Ignore lockfile error
            }
          }
        }
        return null;
      };

      const cmd =
        process.platform === 'win32'
          ? 'powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"name=\'LeagueClientUx.exe\'\\").CommandLine"'
          : 'ps -A -o args= | grep "LeagueClientUx" | grep -- "--app-port="';

      exec(cmd, (err, stdout) => {
        const parsed = !err ? parseCommandLine(stdout) : null;
        if (parsed) {
          this.credentials = parsed;
          return resolve(this.credentials);
        }

        const fromLockfile = checkLockfiles();
        if (fromLockfile) {
          this.credentials = fromLockfile;
          return resolve(this.credentials);
        }

        this.credentials = null;
        resolve(null);
      });
    });
  }

  async lcuRequest(endpoint, method = 'GET', bodyData = null) {
    if (!this.credentials) {
      await this.discoverLcuCredentials();
    }
    if (!this.credentials) {
      throw new Error('LCU not running');
    }

    const url = `https://127.0.0.1:${this.credentials.port}${endpoint}`;
    try {
      return await this.fetchJson(
        url,
        {
          method,
          headers: {
            Authorization: this.credentials.authHeader,
            Accept: 'application/json'
          }
        },
        bodyData
      );
    } catch (err) {
      // Reset credentials in case client restarted
      if (err.message !== 'HTTP 404' && err.message !== 'HTTP 400' && err.message !== 'HTTP 500') {
        this.credentials = null;
      }
      throw err;
    }
  }

  /**
   * Fetches player ranked stats & recent match performance directly from LCU via PUUID
   */
  async analyzePlayerByPuuid(puuid, summonerName, assignedPosition, championId) {
    const champInfo = this.getChampionInfo(championId);
    const playerAnalysis = {
      puuid,
      summonerName: summonerName || 'Hidden Summoner',
      position: (assignedPosition || 'FLEX').toUpperCase(),
      champion: champInfo,
      rank: 'Unranked',
      tier: 'UNRANKED',
      lp: 0,
      wins: 0,
      losses: 0,
      winrate: 50,
      recentKda: '0.0 / 0.0 / 0.0',
      kdaRatio: 2.5,
      csPerMin: 6.2,
      tags: []
    };

    if (!puuid || puuid === '00000000-0000-0000-0000-000000000000') {
      playerAnalysis.tags.push({ label: 'Streamer Mode / Hidden', type: 'neutral' });
      return playerAnalysis;
    }

    // 1. Fetch Ranked Stats from LCU
    try {
      const rankedData = await this.lcuRequest(`/lol-ranked/v1/ranked-stats/${puuid}`);
      const soloQueue = rankedData?.queueMap?.RANKED_SOLO_5x5;
      if (soloQueue && soloQueue.tier && soloQueue.tier !== 'NONE') {
        playerAnalysis.tier = soloQueue.tier;
        playerAnalysis.rank = `${soloQueue.tier} ${soloQueue.division}`;
        playerAnalysis.lp = soloQueue.leaguePoints || 0;
        playerAnalysis.wins = soloQueue.wins || 0;
        playerAnalysis.losses = soloQueue.losses || 0;
        const total = playerAnalysis.wins + playerAnalysis.losses;
        playerAnalysis.winrate = total > 0 ? Math.round((playerAnalysis.wins / total) * 100) : 50;
      }
    } catch (e) {
      // Ranked stats unavailable
    }

    // 2. Fetch Recent Match History from LCU for Porofessor-style Tags!
    try {
      const history = await this.lcuRequest(`/lol-match-history/v1/products/lol/${puuid}/matches?begIndex=0&endIndex=10`);
      const games = history?.games?.games || [];
      if (games.length > 0) {
        let kills = 0, deaths = 0, assists = 0;
        let winsCount = 0;
        let sameChampCount = 0;
        let streak = 0;
        let firstOutcome = null;

        const slice = games.slice(0, 10);
        for (const g of slice) {
          const part = g.participants?.[0];
          const stats = part?.stats;
          if (stats) {
            kills += stats.kills || 0;
            deaths += stats.deaths || 0;
            assists += stats.assists || 0;
            if (stats.win) winsCount++;

            if (firstOutcome === null) {
              firstOutcome = stats.win;
              streak = 1;
            } else if (stats.win === firstOutcome && streak > 0) {
              streak++;
            } else {
              streak = -1; // broken streak
            }
          }
          if (part?.championId === championId && championId > 0) {
            sameChampCount++;
          }
        }

        const count = slice.length;
        const avgK = (kills / count).toFixed(1);
        const avgD = (deaths / count).toFixed(1);
        const avgA = (assists / count).toFixed(1);
        playerAnalysis.recentKda = `${avgK} / ${avgD} / ${avgA}`;
        playerAnalysis.kdaRatio = Number(((kills + assists) / Math.max(1, deaths)).toFixed(2));

        // Generate Porofessor-style smart tags
        if (firstOutcome === true && streak >= 3) {
          playerAnalysis.tags.push({ label: `Hot Streak (${streak}W)`, type: 'positive' });
        } else if (firstOutcome === false && streak >= 3) {
          playerAnalysis.tags.push({ label: `Cold Streak (${streak}L)`, type: 'negative' });
        }

        if (sameChampCount >= 6) {
          playerAnalysis.tags.push({ label: `${champInfo.name} OTP`, type: 'positive' });
        } else if (sameChampCount === 0 && championId > 0) {
          playerAnalysis.tags.push({ label: `First Time ${champInfo.name}`, type: 'warning' });
        }

        if (playerAnalysis.kdaRatio >= 3.8) {
          playerAnalysis.tags.push({ label: 'KDA Player', type: 'positive' });
        } else if (deaths / count >= 7.5) {
          playerAnalysis.tags.push({ label: 'Aggressive / Dies Often', type: 'negative' });
        }

        if (playerAnalysis.winrate >= 58 && (playerAnalysis.wins + playerAnalysis.losses) >= 20) {
          playerAnalysis.tags.push({ label: 'Smurf / High WR', type: 'positive' });
        }
      }
    } catch (e) {
      // Match history endpoint unavailable or private
    }

    if (playerAnalysis.tags.length === 0) {
      playerAnalysis.tags.push({ label: 'Consistent Laner', type: 'neutral' });
    }

    return playerAnalysis;
  }

  /**
   * Polls Champ Select session and builds team analysis
   */
  async getChampSelectData() {
    const session = await this.lcuRequest('/lol-champ-select/v1/session');
    const myTeam = session.myTeam || [];

    const teamAnalysis = await Promise.all(
      myTeam.map(async (member) => {
        let summonerName = member.gameName
          ? `${member.gameName}#${member.tagLine || ''}`
          : '';

        if (!summonerName && member.summonerId) {
          try {
            const sum = await this.lcuRequest(`/lol-summoner/v1/summoners/${member.summonerId}`);
            summonerName = sum.gameName ? `${sum.gameName}#${sum.tagLine || 'EUW'}` : sum.displayName;
          } catch (e) {
            summonerName = 'Teammate';
          }
        }

        const champId = member.championId || member.championPickIntent || 0;
        return this.analyzePlayerByPuuid(
          member.puuid,
          summonerName,
          member.assignedPosition,
          champId
        );
      })
    );

    return {
      phase: 'ChampSelect',
      timer: session.timer?.adjustedTimeLeftInPhase
        ? Math.ceil(session.timer.adjustedTimeLeftInPhase / 1000)
        : 0,
      myTeam: teamAnalysis
    };
  }

  /**
   * Polls Live Client Data API (Port 2999) during an active match
   */
  async getLiveGameData() {
    const allData = await this.fetchJson('https://127.0.0.1:2999/liveclientdata/allgamedata');
    const gameTime = allData?.gameData?.gameTime || 0;
    const activePlayer = allData?.activePlayer || {};
    const allPlayers = allData?.allPlayers || [];
    const events = allData?.events?.Events || [];

    // Find active player in allPlayers to get KDA, CS, Items
    const activeName = activePlayer.summonerName || activePlayer.riotId || '';
    const me =
      allPlayers.find(
        (p) =>
          p.summonerName === activeName ||
          p.riotId === activeName ||
          (activeName && p.summonerName?.includes(activeName.split('#')[0]))
      ) ||
      allPlayers[0] ||
      {};

    const scores = me.scores || { kills: 0, deaths: 0, assists: 0, creepScore: 0, wardScore: 0 };
    const minutes = Math.max(1, gameTime / 60);
    const csPerMin = Number((scores.creepScore / minutes).toFixed(1));
    const kdaRatio = Number(((scores.kills + scores.assists) / Math.max(1, scores.deaths)).toFixed(2));

    // Calculate Objective Timers from Live Events
    const objectives = this.calculateObjectiveTimers(events, gameTime);

    // Format both teams for Live Scoreboard / Scouting
    const orderTeam = allPlayers.filter((p) => p.team === 'ORDER').map((p) => this.formatLivePlayer(p, minutes));
    const chaosTeam = allPlayers.filter((p) => p.team === 'CHAOS').map((p) => this.formatLivePlayer(p, minutes));

    const myTeamKey = me.team === 'CHAOS' ? 'CHAOS' : 'ORDER';
    const enemyTeam = myTeamKey === 'ORDER' ? chaosTeam : orderTeam;
    const currentGold = Math.round(activePlayer.currentGold || 0);
    const ownedItems = Array.isArray(me.items) ? me.items : [];

    const buildAnalysis = this.buildAdvisor.generateRecommendations({
      championName: me.championName || 'Ahri',
      position: me.position || 'MIDDLE',
      currentGold,
      ownedItems,
      enemyTeam
    });

    return {
      phase: 'InProgress',
      gameTime,
      gameMode: allData?.gameData?.gameMode || 'CLASSIC',
      activePlayer: {
        name: me.riotId || me.summonerName || activeName || 'Summoner',
        championName: me.championName || 'Champion',
        position: me.position || 'MIDDLE',
        level: activePlayer.level || me.level || 1,
        currentGold,
        kills: scores.kills,
        deaths: scores.deaths,
        assists: scores.assists,
        kdaRatio,
        creepScore: scores.creepScore,
        csPerMin,
        wardScore: Number((scores.wardScore || 0).toFixed(1))
      },
      buildAnalysis,
      objectives,
      teams: {
        ORDER: orderTeam,
        CHAOS: chaosTeam
      }
    };
  }

  formatLivePlayer(p, minutes) {
    const s = p.scores || {};
    const inv = this.buildAdvisor.normalizePlayerInventory(Array.isArray(p.items) ? p.items : []);
    return {
      name: p.riotId || p.summonerName,
      championName: p.championName,
      position: p.position || 'NONE',
      level: p.level || 1,
      kills: s.kills || 0,
      deaths: s.deaths || 0,
      assists: s.assists || 0,
      cs: s.creepScore || 0,
      csPerMin: Number(((s.creepScore || 0) / minutes).toFixed(1)),
      isDead: Boolean(p.isDead),
      respawnTimer: Math.ceil(p.respawnTimer || 0),
      items: inv.ownedList,
      inventorySlots: inv.slots,
      trinket: inv.trinket
    };
  }

  /**
   * Fallback when LCU is in InProgress / GameStart (e.g. Loading Screen or Port 2999 not yet ready)
   */
  async getLcuInProgressFallback() {
    let myChampName = 'Ahri';
    let myPosition = 'MIDDLE';
    let orderTeam = [];
    let chaosTeam = [];

    try {
      const session = await this.lcuRequest('/lol-gameflow/v1/session');
      const teamOne = session?.gameData?.teamOne || [];
      const teamTwo = session?.gameData?.teamTwo || [];

      const mapSessionTeam = (arr) =>
        arr.map((p) => {
          const cInfo = this.getChampionInfo(p.championId);
          return {
            name: p.summonerName || p.riotId || 'Summoner',
            championName: cInfo.name !== 'Selecting...' ? cInfo.name : 'Champion',
            position: p.selectedPosition || 'NONE',
            level: 1,
            kills: 0,
            deaths: 0,
            assists: 0,
            cs: 0,
            csPerMin: 0.0,
            isDead: false,
            respawnTimer: 0,
            items: [],
            inventorySlots: [null, null, null, null, null, null],
            trinket: null
          };
        });

      orderTeam = mapSessionTeam(teamOne);
      chaosTeam = mapSessionTeam(teamTwo);
      if (orderTeam[0]) {
        myChampName = orderTeam[0].championName;
        myPosition = orderTeam[0].position;
      }
    } catch (e) {
      // Ignore if session details aren't available
    }

    const buildAnalysis = this.buildAdvisor.generateRecommendations({
      championName: myChampName,
      position: myPosition,
      currentGold: 500,
      ownedItems: [],
      enemyTeam: chaosTeam
    });

    return {
      phase: 'InProgress',
      gameTime: 0,
      gameMode: 'CLASSIC',
      activePlayer: {
        name: 'Im Match (Synchronisiere...)',
        championName: myChampName,
        position: myPosition,
        level: 1,
        currentGold: 500,
        kills: 0,
        deaths: 0,
        assists: 0,
        kdaRatio: 0,
        creepScore: 0,
        csPerMin: 0,
        wardScore: 0
      },
      buildAnalysis,
      objectives: this.calculateObjectiveTimers([], 0),
      teams: {
        ORDER: orderTeam,
        CHAOS: chaosTeam
      }
    };
  }

  calculateObjectiveTimers(events, gameTime) {
    // Dragon: spawns at 5:00 (300s), respawns 5:00 (300s) after kill
    // Voidgrubs (Horde): spawns at 6:00 (360s), respawns 4:00 (240s) once, despawns at 13:45 (825s)
    // Rift Herald: spawns at 14:00 (840s), despawns at 19:45 (1185s)
    // Baron: spawns at 20:00 (1200s), respawns 6:00 (360s) after kill
    let lastDragonKill = null;
    let dragonKillsOrder = 0;
    let dragonKillsChaos = 0;
    let lastBaronKill = null;
    let lastHeraldKill = null;
    let lastHordeKill = null;

    for (const ev of events) {
      if (ev.EventName === 'DragonKill') {
        lastDragonKill = ev.EventTime;
      } else if (ev.EventName === 'BaronKill') {
        lastBaronKill = ev.EventTime;
      } else if (ev.EventName === 'HeraldKill') {
        lastHeraldKill = ev.EventTime;
      } else if (ev.EventName === 'HordeKill') {
        lastHordeKill = ev.EventTime;
      }
    }

    // 1. Dragon
    const dragonNextSpawn = lastDragonKill !== null ? lastDragonKill + 300 : 300;
    const dragonRemaining = Math.max(0, Math.ceil(dragonNextSpawn - gameTime));

    // 2. Baron Nashor
    const baronNextSpawn = lastBaronKill !== null ? lastBaronKill + 360 : 1200;
    const baronRemaining = Math.max(0, Math.ceil(baronNextSpawn - gameTime));

    // 3. Voidgrubs / Rift Herald (Top Pit Objective)
    let pitObj = {
      name: 'Voidgrubs',
      icon: '🐛',
      status: 'RESPAWNING',
      remainingSec: Math.max(0, Math.ceil(360 - gameTime))
    };

    if (gameTime < 825) {
      const grubNext = lastHordeKill !== null ? lastHordeKill + 240 : 360;
      const grubRem = Math.max(0, Math.ceil(grubNext - gameTime));
      pitObj = {
        name: 'Voidgrubs',
        icon: '🐛',
        status: grubRem === 0 ? 'ALIVE' : 'RESPAWNING',
        remainingSec: grubRem
      };
    } else if (gameTime < 1200) {
      if (lastHeraldKill !== null) {
        pitObj = { name: 'Rift Herald', icon: '👁️', status: 'SLAIN', remainingSec: 0 };
      } else {
        const heraldRem = Math.max(0, Math.ceil(840 - gameTime));
        pitObj = {
          name: 'Rift Herald',
          icon: '👁️',
          status: heraldRem === 0 ? 'ALIVE' : 'RESPAWNING',
          remainingSec: heraldRem
        };
      }
    } else {
      pitObj = { name: 'Void / Herald', icon: '👁️', status: 'DESPAWNED', remainingSec: 0 };
    }

    return {
      dragon: {
        status: dragonRemaining === 0 ? 'ALIVE' : 'RESPAWNING',
        remainingSec: dragonRemaining
      },
      baron: {
        status: baronRemaining === 0 ? 'ALIVE' : 'RESPAWNING',
        remainingSec: baronRemaining
      },
      topPit: pitObj
    };
  }

  // =========================================================================
  // POST-GAME ANALYSIS & NATIVE REPLAY SYSTEM (LCU .rofl + Port 2999 Replay API)
  // =========================================================================

  getItemIcon(itemId) {
    if (!itemId || itemId === 0) return null;
    return `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/item/${itemId}.png`;
  }

  /**
   * Fetches recent matches from the local LCU Match History for the Post-Game selector
   */
  async getRecentMatches(limit = 8) {
    const history = await this.lcuRequest(
      `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${limit}`
    );
    const games = history?.games?.games || [];

    return games.slice(0, limit).map((g) => {
      const part = g.participants?.[0] || {};
      const stats = part.stats || {};
      const champ = this.getChampionInfo(part.championId);
      const durationSec = g.gameDuration || 1;
      const mins = Math.max(1, durationSec / 60);
      const cs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);

      return {
        gameId: g.gameId,
        gameCreation: g.gameCreation || Date.now(),
        gameDuration: durationSec,
        queueId: g.queueId,
        gameMode: g.gameMode || 'CLASSIC',
        champion: champ,
        win: Boolean(stats.win),
        kills: stats.kills || 0,
        deaths: stats.deaths || 0,
        assists: stats.assists || 0,
        cs,
        csPerMin: Number((cs / mins).toFixed(1)),
        goldEarned: stats.goldEarned || 0,
        damageDealt: stats.totalDamageDealtToChampions || 0,
        visionScore: stats.visionScore || 0
      };
    });
  }

  /**
   * Checks the .rofl replay status for a specific gameId via LCU
   */
  async getReplayStatus(gameId) {
    if (!gameId) return { state: 'unknown', label: 'Unbekannt' };
    try {
      const meta = await this.lcuRequest(`/lol-replays/v1/metadata/${gameId}`);
      const state = meta?.state || 'found';
      return {
        gameId,
        state,
        label: this.mapReplayStateLabel(state)
      };
    } catch (e) {
      // Fallback: check rofls status endpoint
      try {
        const res = await this.lcuRequest(`/lol-replays/v1/rofls/${gameId}/status`);
        const state = typeof res === 'string' ? res : res?.state || 'found';
        return {
          gameId,
          state,
          label: this.mapReplayStateLabel(state)
        };
      } catch (err) {
        return {
          gameId,
          state: 'found',
          label: 'Bereit zum Laden'
        };
      }
    }
  }

  mapReplayStateLabel(state) {
    const map = {
      checking: 'Prüfe Replay...',
      found: 'Download verfügbar',
      downloading: 'Lädt Replay (.rofl)...',
      watch: 'Bereit zum Abspielen',
      incompatible: 'Alter Patch (Inkompatibel)',
      missingOrExpired: 'Replay abgelaufen',
      lost: 'Nicht verfügbar',
      error: 'Fehler beim Laden'
    };
    return map[state] || state;
  }

  /**
   * Triggers Riot's native .rofl replay download via LCU (no screen recording needed!)
   */
  async downloadReplay(gameId) {
    if (!gameId) throw new Error('Keine Game-ID vorhanden');
    await this.lcuRequest(`/lol-replays/v1/rofls/${gameId}/download`, 'POST', {
      componentType: 'replay-button_match-history'
    });
    return this.getReplayStatus(gameId);
  }

  /**
   * Finds the League of Legends 3D Game binary and Config paths on macOS or Windows
   */
  getMacLoLPaths() {
    if (process.platform === 'win32') {
      const baseWin = fs.existsSync('C:\\Riot Games\\League of Legends')
        ? 'C:\\Riot Games\\League of Legends'
        : 'D:\\Riot Games\\League of Legends';
      return {
        gameDir: path.join(baseWin, 'Game'),
        gameBinary: path.join(baseWin, 'Game', 'League of Legends.exe'),
        gameCfg: path.join(baseWin, 'Config', 'game.cfg'),
        replaysDir: path.join(os.homedir(), 'Documents', 'League of Legends', 'Replays')
      };
    }

    const baseApp = '/Applications/League of Legends.app/Contents/LoL';
    return {
      gameDir: path.join(baseApp, 'Game'),
      gameBinary: path.join(baseApp, 'Game', 'LeagueofLegends.app', 'Contents', 'MacOS', 'LeagueofLegends'),
      gameCfg: path.join(baseApp, 'Config', 'game.cfg'),
      replaysDir: path.join(os.homedir(), 'Documents', 'League of Legends', 'Replays')
    };
  }

  /**
   * Lists locally saved .rofl replay files so 3D replays can be launched WITHOUT the League Client!
   */
  getLocalRoflFiles() {
    const { replaysDir } = this.getMacLoLPaths();
    try {
      if (!fs.existsSync(replaysDir)) return [];
      const files = fs
        .readdirSync(replaysDir)
        .filter((f) => f.toLowerCase().endsWith('.rofl'))
        .map((fileName) => {
          const fullPath = path.join(replaysDir, fileName);
          const stat = fs.statSync(fullPath);
          const idMatch = fileName.match(/(\d{7,})/);
          const gameId = idMatch ? Number(idMatch[1]) : null;
          return {
            fileName,
            fullPath,
            gameId,
            sizeMb: Number((stat.size / (1024 * 1024)).toFixed(1)),
            mtimeMs: stat.mtimeMs
          };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      return files;
    } catch (e) {
      return [];
    }
  }

  findLocalRoflForGame(gameId) {
    if (!gameId) return null;
    const files = this.getLocalRoflFiles();
    return files.find((f) => f.gameId === Number(gameId) || f.fileName.includes(String(gameId))) || null;
  }

  /**
   * Checks or enables EnableReplayApi=1 in macOS League of Legends game.cfg
   */
  checkReplayApiConfig() {
    const { gameCfg } = this.getMacLoLPaths();
    try {
      if (!fs.existsSync(gameCfg)) {
        return { exists: false, enabled: false, path: gameCfg };
      }
      const content = fs.readFileSync(gameCfg, 'utf8');
      const enabled = /^\s*EnableReplayApi\s*=\s*1\s*$/m.test(content);
      return { exists: true, enabled, path: gameCfg };
    } catch (e) {
      return { exists: false, enabled: false, path: gameCfg, error: e.message };
    }
  }

  enableReplayApiInConfig() {
    const { gameCfg } = this.getMacLoLPaths();
    if (!fs.existsSync(gameCfg)) {
      throw new Error(`game.cfg nicht gefunden unter ${gameCfg}`);
    }
    let content = fs.readFileSync(gameCfg, 'utf8');
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    if (/^\s*EnableReplayApi\s*=/m.test(content)) {
      content = content.replace(/^\s*EnableReplayApi\s*=.*$/m, 'EnableReplayApi=1');
    } else if (/^\[General\]\r?$/m.test(content)) {
      content = content.replace(/^\[General\]\r?$/m, `[General]${eol}EnableReplayApi=1`);
    } else {
      content = `[General]${eol}EnableReplayApi=1${eol}${eol}${content}`;
    }
    fs.writeFileSync(gameCfg, content, 'utf8');
    return { ok: true, enabled: true, path: gameCfg };
  }

  /**
   * Launches a .rofl replay directly in Riot's 3D Game Engine WITHOUT needing the League Client open!
   */
  launchRoflDirectly(roflPath) {
    const { gameDir, gameBinary } = this.getMacLoLPaths();
    if (!fs.existsSync(gameBinary)) {
      throw new Error('LeagueofLegends 3D-Engine nicht unter /Applications/League of Legends.app gefunden.');
    }
    if (!roflPath || !fs.existsSync(roflPath)) {
      throw new Error('Lokale .rofl Datei nicht gefunden.');
    }

    // Auto-enable Replay API in game.cfg so Key-Moment jumps & camera focus work seamlessly
    try {
      const cfg = this.checkReplayApiConfig();
      if (cfg.exists && !cfg.enabled) {
        this.enableReplayApiInConfig();
      }
    } catch (e) {
      // Non-fatal if config is read-only
    }

    const child = spawn(gameBinary, [roflPath], {
      cwd: gameDir,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();

    return { ok: true, mode: 'direct-3d', roflPath };
  }

  /**
   * Launches 3D Replay: prefers direct 3D launch WITHOUT League Client if .rofl is already local,
   * otherwise fetches via LCU and launches!
   */
  async watchReplay(gameId, directRoflPath = null) {
    // 1. Direct 3D launch without League Client if we have a local .rofl path!
    const localFile = directRoflPath
      ? { fullPath: directRoflPath }
      : this.findLocalRoflForGame(gameId);

    if (localFile && localFile.fullPath && fs.existsSync(localFile.fullPath)) {
      return this.launchRoflDirectly(localFile.fullPath);
    }

    // 2. Otherwise download & launch via LCU (requires League Client open to fetch from Riot servers)
    if (!gameId) throw new Error('Keine lokale .rofl Datei und keine Game-ID vorhanden');
    const status = await this.getReplayStatus(gameId);
    if (status.state === 'found') {
      await this.downloadReplay(gameId);
      await new Promise((r) => setTimeout(r, 1500));
    }

    // After download, check if .rofl appeared locally -> launch directly, else use LCU watch
    const downloadedFile = this.findLocalRoflForGame(gameId);
    if (downloadedFile && fs.existsSync(downloadedFile.fullPath)) {
      return this.launchRoflDirectly(downloadedFile.fullPath);
    }

    await this.lcuRequest(`/lol-replays/v1/rofls/${gameId}/watch`, 'POST', {
      componentType: 'replay-button_match-history'
    });
    return { ok: true, gameId, mode: 'lcu-3d', status: 'watching' };
  }

  /**
   * Focuses the 3D Replay camera onto a specific player via Riot's local Replay Render API (Port 2999)
   */
  async focusReplayCamera(selectionName) {
    if (!selectionName) return { ok: false };
    try {
      await this.fetchJson(
        'https://127.0.0.1:2999/replay/render',
        { method: 'POST' },
        {
          selectionName,
          cameraAttached: true
        }
      );
      return { ok: true, selectionName };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  /**
   * Queries or controls the live League Replay Client via Riot's local Replay API (Port 2999)
   * Allows jumping directly to any key moment timestamp!
   */
  async getReplayPlaybackState() {
    try {
      const playback = await this.fetchJson('https://127.0.0.1:2999/replay/playback');
      return {
        active: true,
        time: Math.floor(playback.time || 0),
        length: Math.floor(playback.length || 0),
        paused: Boolean(playback.paused),
        speed: playback.speed || 1,
        seeking: Boolean(playback.seeking)
      };
    } catch (e) {
      return { active: false };
    }
  }

  async controlReplayPlayback(patch) {
    try {
      const updated = await this.fetchJson(
        'https://127.0.0.1:2999/replay/playback',
        { method: 'POST' },
        patch
      );
      return {
        ok: true,
        active: true,
        time: Math.floor(updated.time || patch.time || 0),
        paused: Boolean(updated.paused),
        speed: updated.speed || 1
      };
    } catch (e) {
      return {
        ok: false,
        active: false,
        error: 'Replay-API nicht aktiv (Starte zuerst das Replay und aktiviere ggf. EnableReplayApi=1 in game.cfg)'
      };
    }
  }

  /**
   * Builds a full Porofessor-style Post-Game Analysis for a specific gameId (or latest match)
   */
  async getPostGameAnalysis(targetGameId = null) {
    const recentMatches = await this.getRecentMatches(8);
    if (recentMatches.length === 0) {
      throw new Error('Keine aktuellen Matches in der Match-History gefunden');
    }

    const selectedGameId = targetGameId || recentMatches[0].gameId;
    const currentSummoner = await this.lcuRequest('/lol-summoner/v1/current-summoner').catch(() => null);
    const myPuuid = currentSummoner?.puuid || null;
    const mySummonerId = currentSummoner?.summonerId || null;

    // Fetch full match details + timeline + replay status in parallel
    const [gameDetails, timelineData, replayStatus, replayPlayback] = await Promise.all([
      this.lcuRequest(`/lol-match-history/v1/games/${selectedGameId}`),
      this.lcuRequest(`/lol-match-history/v1/game-timelines/${selectedGameId}`).catch(() => null),
      this.getReplayStatus(selectedGameId),
      this.getReplayPlaybackState()
    ]);

    const durationSec = gameDetails.gameDuration || 1;
    const mins = Math.max(1, durationSec / 60);
    const identities = gameDetails.participantIdentities || [];
    const participants = gameDetails.participants || [];

    // Map participantId -> identity info
    const idMap = {};
    let myParticipantId = 1;
    for (const ident of identities) {
      const p = ident.player || {};
      idMap[ident.participantId] = {
        name: p.gameName ? `${p.gameName}#${p.tagLine || ''}` : p.summonerName || `Player ${ident.participantId}`,
        puuid: p.puuid,
        summonerId: p.summonerId
      };
      if ((myPuuid && p.puuid === myPuuid) || (mySummonerId && p.summonerId === mySummonerId)) {
        myParticipantId = ident.participantId;
      }
    }

    // Calculate team totals for Kill Participation & Damage Share
    const teamTotals = { 100: { kills: 0, dmg: 0 }, 200: { kills: 0, dmg: 0 } };
    for (const p of participants) {
      const t = teamTotals[p.teamId] || (teamTotals[p.teamId] = { kills: 0, dmg: 0 });
      t.kills += p.stats?.kills || 0;
      t.dmg += p.stats?.totalDamageDealtToChampions || 0;
    }

    const formatParticipant = (p) => {
      const s = p.stats || {};
      const champ = this.getChampionInfo(p.championId);
      const ident = idMap[p.participantId] || { name: `Player ${p.participantId}` };
      const cs = (s.totalMinionsKilled || 0) + (s.neutralMinionsKilled || 0);
      const kills = s.kills || 0;
      const deaths = s.deaths || 0;
      const assists = s.assists || 0;
      const dmg = s.totalDamageDealtToChampions || 0;
      const teamT = teamTotals[p.teamId] || { kills: 1, dmg: 1 };
      const kp = teamT.kills > 0 ? Math.round(((kills + assists) / teamT.kills) * 100) : 0;
      const dmgShare = teamT.dmg > 0 ? Math.round((dmg / teamT.dmg) * 100) : 0;

      const items = [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5]
        .filter((id) => id && id > 0)
        .map((id) => ({ id, icon: this.getItemIcon(id) }));

      return {
        participantId: p.participantId,
        isMe: p.participantId === myParticipantId,
        teamId: p.teamId,
        name: ident.name,
        champion: champ,
        win: Boolean(s.win),
        kills,
        deaths,
        assists,
        kdaRatio: Number(((kills + assists) / Math.max(1, deaths)).toFixed(2)),
        cs,
        csPerMin: Number((cs / mins).toFixed(1)),
        goldEarned: s.goldEarned || 0,
        goldPerMin: Math.round((s.goldEarned || 0) / mins),
        damageDealt: dmg,
        dmgShare,
        kp,
        visionScore: s.visionScore || 0,
        visionPerMin: Number(((s.visionScore || 0) / mins).toFixed(2)),
        wardsPlaced: s.wardsPlaced || 0,
        wardsKilled: s.wardsKilled || 0,
        items
      };
    };

    const allFormatted = participants.map(formatParticipant);
    const me = allFormatted.find((p) => p.isMe) || allFormatted[0];
    const blueTeam = allFormatted.filter((p) => p.teamId === 100);
    const redTeam = allFormatted.filter((p) => p.teamId === 200);

    // Extract Key Moments & 2D Minimap Replay Frames from Timeline
    const keyMoments = this.extractKeyMoments(timelineData, myParticipantId, allFormatted);
    const replayFrames = this.extractReplayFrames(timelineData, allFormatted, durationSec);

    // Compute Grade & Coaching Insights
    const { grade, insights } = this.computePostGameInsights(me, keyMoments, mins);

    return {
      phase: 'PostGame',
      gameId: selectedGameId,
      gameDuration: durationSec,
      gameMode: gameDetails.gameMode || 'CLASSIC',
      win: me.win,
      grade,
      me,
      insights,
      keyMoments,
      replayFrames,
      teams: {
        BLUE: blueTeam,
        RED: redTeam
      },
      recentMatches,
      localRofls: this.getLocalRoflFiles().slice(0, 10),
      replayApiConfig: this.checkReplayApiConfig(),
      replayStatus,
      replayPlayback
    };
  }

  /**
   * Offline Local 3D Replays view when League Client is NOT running!
   * Scans ~/Documents/League of Legends/Replays so user can launch 3D .rofl replays without opening League Client.
   */
  async getOfflineLocalReplaysState() {
    const localRofls = this.getLocalRoflFiles().slice(0, 12);
    const replayPlayback = await this.getReplayPlaybackState();
    const replayApiConfig = this.checkReplayApiConfig();

    return {
      phase: 'PostGame',
      offlineMode: true,
      gameId: localRofls[0]?.gameId || 0,
      gameDuration: replayPlayback.length || 0,
      gameMode: 'LOCAL 3D REPLAYS',
      win: true,
      grade: '3D',
      me: {
        name: 'Offline 3D Replay Modus',
        champion: { name: 'Lokale .rofl Replays', icon: '' },
        kills: 0,
        deaths: 0,
        assists: 0,
        kdaRatio: 0,
        cs: 0,
        csPerMin: 0,
        goldEarned: 0,
        damageDealt: 0,
        dmgShare: 0,
        kp: 0,
        visionScore: 0
      },
      insights: [
        {
          type: 'positive',
          label: 'Ohne League Client nutzbar',
          detail:
            localRofls.length > 0
              ? `${localRofls.length} lokale .rofl Datei(en) gefunden. Klicke unten auf eine Datei, um sie direkt in 3D zu starten!`
              : 'Keine lokalen .rofl Dateien in ~/Documents/League of Legends/Replays gefunden. Lade zuerst ein Replay über den Client oder klicke "Demo: Post-Game".'
        }
      ],
      keyMoments: [],
      replayFrames: null,
      teams: { BLUE: [], RED: [] },
      recentMatches: [],
      localRofls,
      replayApiConfig,
      replayStatus: {
        state: localRofls.length > 0 ? 'watch' : 'missingOrExpired',
        label:
          localRofls.length > 0
            ? `${localRofls.length} lokale .rofl Replays bereit (Kein Client nötig)`
            : 'Keine lokalen .rofl Dateien gefunden'
      },
      replayPlayback
    };
  }

  extractKeyMoments(timelineData, myParticipantId, participants) {
    const moments = [];
    if (!timelineData || !Array.isArray(timelineData.frames)) {
      return moments;
    }

    const pMap = {};
    for (const p of participants) {
      pMap[p.participantId] = p;
    }

    for (const frame of timelineData.frames) {
      const events = frame.events || [];
      for (const ev of events) {
        const timeSec = Math.floor((ev.timestamp || 0) / 1000);
        if (ev.type === 'CHAMPION_KILL') {
          const killer = pMap[ev.killerId];
          const victim = pMap[ev.victimId];
          const assists = ev.assistingParticipantIds || [];

          if (ev.killerId === myParticipantId) {
            moments.push({
              timeSec,
              jumpSec: Math.max(0, timeSec - 8),
              type: 'kill',
              icon: '⚔️',
              title: `Kill auf ${victim?.champion?.name || 'Gegner'}`,
              detail: assists.length > 0 ? `Mit ${assists.length} Assist(s)` : 'Solo Kill!'
            });
          } else if (ev.victimId === myParticipantId) {
            moments.push({
              timeSec,
              jumpSec: Math.max(0, timeSec - 10),
              type: 'death',
              icon: '💀',
              title: `Gestorben gegen ${killer?.champion?.name || 'Gegner'}`,
              detail: assists.length > 0 ? `Gank / Fight (${assists.length + 1} Gegner)` : '1v1 verloren – Positioning prüfen'
            });
          }
        } else if (ev.type === 'ELITE_MONSTER_KILL') {
          const mType = ev.monsterType || 'OBJECTIVE';
          let icon = '🐉';
          let label = 'Dragon';
          if (mType === 'BARON_NASHOR') {
            icon = '👾';
            label = 'Baron Nashor';
          } else if (mType === 'RIFTHERALD') {
            icon = '👁️';
            label = 'Rift Herald';
          } else if (mType === 'HORDE') {
            icon = '🐛';
            label = 'Voidgrubs';
          }
          const killer = pMap[ev.killerId];
          const myTeamId = pMap[myParticipantId]?.teamId;
          const isAlly = killer && killer.teamId === myTeamId;

          moments.push({
            timeSec,
            jumpSec: Math.max(0, timeSec - 12),
            type: isAlly ? 'objective' : 'enemy_objective',
            icon,
            title: `${label} (${isAlly ? 'Dein Team' : 'Gegner'})`,
            detail: killer ? `Gesichert durch ${killer.champion?.name}` : 'Objective Fight'
          });
        }
      }
    }

    return moments.slice(0, 24);
  }

  /**
   * Extracts normalized (0..1) Summoner's Rift positions for all 10 champions + map events
   * from Riot's Match Timeline so PoroMac can play a smooth 2D Tactical Replay with zero recording!
   */
  extractReplayFrames(timelineData, participants, durationSec) {
    const MAP_MAX = 15000;
    const normX = (x) => Math.max(0.03, Math.min(0.97, (x || 0) / MAP_MAX));
    const normY = (y) => Math.max(0.03, Math.min(0.97, 1 - (y || 0) / MAP_MAX)); // invert Y for screen coords

    const frames = [];
    const mapEvents = [];

    if (timelineData && Array.isArray(timelineData.frames)) {
      for (const frame of timelineData.frames) {
        const timeSec = Math.floor((frame.timestamp || 0) / 1000);
        const pFrames = frame.participantFrames || {};
        const positions = {};
        let blueGold = 0;
        let redGold = 0;

        for (const p of participants) {
          const pf = pFrames[String(p.participantId)] || pFrames[p.participantId];
          if (pf) {
            const pos = pf.position || { x: p.teamId === 100 ? 1200 : 13800, y: p.teamId === 100 ? 1200 : 13800 };
            positions[p.participantId] = {
              x: normX(pos.x),
              y: normY(pos.y),
              level: pf.level || 1,
              gold: pf.totalGold || 0,
              cs: (pf.minionsKilled || 0) + (pf.jungleMinionsKilled || 0)
            };
            if (p.teamId === 100) blueGold += pf.totalGold || 0;
            else redGold += pf.totalGold || 0;
          }
        }

        frames.push({ timeSec, positions, blueGold, redGold });

        for (const ev of frame.events || []) {
          if ((ev.type === 'CHAMPION_KILL' || ev.type === 'ELITE_MONSTER_KILL' || ev.type === 'BUILDING_KILL') && ev.position) {
            mapEvents.push({
              timeSec: Math.floor((ev.timestamp || 0) / 1000),
              type: ev.type,
              x: normX(ev.position.x),
              y: normY(ev.position.y),
              killerId: ev.killerId,
              victimId: ev.victimId,
              monsterType: ev.monsterType || null
            });
          }
        }
      }
    }

    return {
      mapUrl: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/map/map11.png`,
      durationSec: Math.max(60, durationSec || 1500),
      frames,
      mapEvents
    };
  }

  computePostGameInsights(me, keyMoments, mins) {
    const insights = [];
    let score = 65;

    if (me.win) score += 10;
    if (me.kdaRatio >= 4.0) {
      score += 12;
      insights.push({ type: 'positive', label: 'Starke KDA', detail: `${me.kdaRatio} KDA – sehr sauber gespielt und wenig abgegeben.` });
    } else if (me.deaths >= 7) {
      score -= 10;
      insights.push({ type: 'negative', label: 'Zu viele Tode', detail: `${me.deaths} Tode – schau dir die markierten Death-Timestamps im Replay an.` });
    }

    if (me.csPerMin >= 7.5) {
      score += 10;
      insights.push({ type: 'positive', label: 'Top Farm', detail: `${me.csPerMin} CS/Min (${me.cs} CS) – starker Gold-Vorteil über die Lane.` });
    } else if (me.csPerMin < 5.5 && me.visionPerMin < 1.3) {
      score -= 8;
      insights.push({ type: 'warning', label: 'Farm ausbaufähig', detail: `${me.csPerMin} CS/Min – im Mid-Game mehr Sidewaves mitnehmen.` });
    }

    if (me.kp >= 60) {
      score += 6;
      insights.push({ type: 'positive', label: 'Hoher Impact', detail: `${me.kp}% Kill Participation – stark bei Teamfights dabei.` });
    } else if (me.kp < 35) {
      score -= 5;
      insights.push({ type: 'warning', label: 'Wenig Teamfight-Präsenz', detail: `Nur ${me.kp}% KP – öfter zu Objectives rotieren.` });
    }

    if (me.visionPerMin >= 1.1) {
      score += 5;
      insights.push({ type: 'positive', label: 'Gute Vision', detail: `Vision Score ${me.visionScore} (${me.visionPerMin}/Min).` });
    } else if (mins > 15 && me.visionScore < 12) {
      score -= 5;
      insights.push({ type: 'warning', label: 'Mehr Warden', detail: `Nur Vision Score ${me.visionScore} – Control Wards vor Objectives kaufen.` });
    }

    if (me.dmgShare >= 28) {
      score += 6;
      insights.push({ type: 'positive', label: 'Team Carry', detail: `${me.dmgShare}% des gesamten Team-Schadens (${me.damageDealt.toLocaleString()} DMG).` });
    }

    let grade = 'B';
    if (score >= 92) grade = 'S+';
    else if (score >= 85) grade = 'S';
    else if (score >= 76) grade = 'A';
    else if (score >= 66) grade = 'B';
    else if (score >= 54) grade = 'C';
    else grade = 'D';

    return { grade, insights: insights.slice(0, 4) };
  }

  // =========================================================================
  // ROLE DISTRIBUTION & STATS OVERVIEW (Filterable Match History Analysis)
  // =========================================================================

  normalizeRole(part, gameMode, queueId) {
    if (queueId === 450 || gameMode === 'ARAM') return 'ARAM';

    const directPos = (part?.teamPosition || part?.individualPosition || '').toUpperCase();
    if (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(directPos)) {
      return directPos;
    }

    const tl = part?.timeline || {};
    const lane = (tl.lane || '').toUpperCase();
    const role = (tl.role || '').toUpperCase();

    if (lane === 'TOP') return 'TOP';
    if (lane === 'JUNGLE') return 'JUNGLE';
    if (lane === 'MIDDLE' || lane === 'MID') return 'MIDDLE';
    if (lane === 'BOTTOM' || lane === 'BOT') {
      if (role.includes('SUPPORT')) return 'UTILITY';
      return 'BOTTOM';
    }
    if (role.includes('SUPPORT')) return 'UTILITY';

    // Heuristic fallback if Riot timeline omitted lane (e.g. short remakes/early surrenders)
    const stats = part?.stats || {};
    const cs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);
    if ((stats.neutralMinionsKilled || 0) >= 25) return 'JUNGLE';
    if ((stats.wardsPlaced || 0) >= 15 && cs < 60) return 'UTILITY';
    return 'OTHER';
  }

  mapQueueCategory(queueId, gameMode) {
    return this.getQueueMeta(queueId, gameMode).category;
  }

  getQueueMeta(queueId, gameMode) {
    const q = Number(queueId) || 0;
    if (q === 420) return { category: 'SOLO', label: 'Ranked Solo/Duo', isRanked: true };
    if (q === 440) return { category: 'FLEX', label: 'Ranked Flex 5v5', isRanked: true };
    if (q === 450 || gameMode === 'ARAM') return { category: 'ARAM', label: 'ARAM', isRanked: false };
    if (q === 400) return { category: 'NORMAL', label: 'Normal Draft', isRanked: false };
    if (q === 430 || q === 490) return { category: 'NORMAL', label: 'Quickplay / Normal', isRanked: false };
    if (q === 700) return { category: 'FLEX', label: 'Clash', isRanked: true };
    if (q === 1700 || gameMode === 'CHERRY') return { category: 'OTHER', label: 'Arena', isRanked: false };
    return { category: 'OTHER', label: gameMode || 'Custom', isRanked: false };
  }

  deriveSeasonYearMonth(gameCreation, gameVersion) {
    const d = new Date(gameCreation || Date.now());
    const year = d.getFullYear();
    const month = d.getMonth() + 1; // 1..12

    let seasonNum = Math.max(1, year - 2010); // 2024->S14, 2025->S15, 2026->S16
    if (typeof gameVersion === 'string') {
      const m = gameVersion.match(/^(\d+)\./);
      if (m) {
        const major = parseInt(m[1], 10);
        if (major >= 10 && major <= 40) {
          seasonNum = major;
        }
      }
    }

    return {
      year,
      month,
      season: `Season ${seasonNum}`
    };
  }

  /**
   * Fetches up to 80 recent matches from LCU Match History for filterable Role % analysis
   */
  async getRoleStatsData(maxGames = 80) {
    const currentSummoner = await this.lcuRequest('/lol-summoner/v1/current-summoner').catch(() => null);
    const summonerName = currentSummoner
      ? `${currentSummoner.gameName || currentSummoner.displayName}#${currentSummoner.tagLine || ''}`
      : 'Summoner';

    const allGames = [];
    const batchSize = 20;
    for (let beg = 0; beg < maxGames; beg += batchSize) {
      try {
        const res = await this.lcuRequest(
          `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=${beg}&endIndex=${beg + batchSize - 1}`
        );
        const batch = res?.games?.games || [];
        if (batch.length === 0) break;
        allGames.push(...batch);
        if (batch.length < batchSize) break;
      } catch (e) {
        if (beg === 0) throw e;
        break;
      }
    }

    const matches = allGames.map((g) => {
      const part = g.participants?.[0] || {};
      const stats = part.stats || {};
      const champ = this.getChampionInfo(part.championId);
      const durationSec = g.gameDuration || 1;
      const mins = Math.max(1, durationSec / 60);
      const cs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);
      const role = this.normalizeRole(part, g.gameMode, g.queueId);
      const queueCategory = this.mapQueueCategory(g.queueId, g.gameMode);

      return {
        gameId: g.gameId,
        gameCreation: g.gameCreation || Date.now(),
        gameDuration: durationSec,
        queueId: g.queueId || 0,
        queueCategory,
        role,
        championId: part.championId || 0,
        championName: champ.name,
        championIcon: champ.icon,
        win: Boolean(stats.win),
        kills: stats.kills || 0,
        deaths: stats.deaths || 0,
        assists: stats.assists || 0,
        cs,
        csPerMin: Number((cs / mins).toFixed(1))
      };
    });

    return {
      phase: 'RoleStats',
      summonerName,
      matches
    };
  }

  getDemoRoleStatsData() {
    const dd = this.latestDDragonVersion;
    const icon = (id) => `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/${id}.png`;
    const templates = [
      { role: 'MIDDLE', queueCategory: 'SOLO', championName: 'Ahri', championIcon: icon('Ahri'), win: true, kills: 9, deaths: 3, assists: 8, csPerMin: 7.8 },
      { role: 'MIDDLE', queueCategory: 'SOLO', championName: 'Sylas', championIcon: icon('Sylas'), win: false, kills: 6, deaths: 6, assists: 5, csPerMin: 6.7 },
      { role: 'MIDDLE', queueCategory: 'SOLO', championName: 'Orianna', championIcon: icon('Orianna'), win: true, kills: 7, deaths: 2, assists: 12, csPerMin: 8.2 },
      { role: 'JUNGLE', queueCategory: 'SOLO', championName: 'Lee Sin', championIcon: icon('LeeSin'), win: true, kills: 8, deaths: 4, assists: 11, csPerMin: 6.1 },
      { role: 'JUNGLE', queueCategory: 'FLEX', championName: 'Viego', championIcon: icon('Viego'), win: true, kills: 11, deaths: 3, assists: 7, csPerMin: 6.8 },
      { role: 'TOP', queueCategory: 'FLEX', championName: 'Aatrox', championIcon: icon('Aatrox'), win: false, kills: 4, deaths: 5, assists: 4, csPerMin: 7.4 },
      { role: 'BOTTOM', queueCategory: 'NORMAL', championName: 'Jinx', championIcon: icon('Jinx'), win: true, kills: 10, deaths: 3, assists: 6, csPerMin: 8.5 },
      { role: 'UTILITY', queueCategory: 'NORMAL', championName: 'Thresh', championIcon: icon('Thresh'), win: true, kills: 1, deaths: 3, assists: 19, csPerMin: 1.3 },
      { role: 'MIDDLE', queueCategory: 'FLEX', championName: 'Ahri', championIcon: icon('Ahri'), win: true, kills: 8, deaths: 2, assists: 10, csPerMin: 8.0 },
      { role: 'JUNGLE', queueCategory: 'SOLO', championName: 'Kayn', championIcon: icon('Kayn'), win: false, kills: 5, deaths: 6, assists: 6, csPerMin: 6.4 },
      { role: 'ARAM', queueCategory: 'ARAM', championName: 'Lux', championIcon: icon('Lux'), win: true, kills: 12, deaths: 5, assists: 18, csPerMin: 3.1 },
      { role: 'TOP', queueCategory: 'SOLO', championName: 'Darius', championIcon: icon('Darius'), win: true, kills: 7, deaths: 3, assists: 3, csPerMin: 7.6 }
    ];

    const matches = [];
    const now = Date.now();
    for (let i = 0; i < 48; i++) {
      const t = templates[i % templates.length];
      matches.push({
        gameId: 7300000000 - i * 137,
        gameCreation: now - i * 3600 * 1000 * 5,
        gameDuration: 1550 + (i % 7) * 90,
        queueId: t.queueCategory === 'SOLO' ? 420 : t.queueCategory === 'FLEX' ? 440 : t.queueCategory === 'ARAM' ? 450 : 400,
        queueCategory: t.queueCategory,
        role: t.role,
        championName: t.championName,
        championIcon: t.championIcon,
        win: i % 5 === 0 ? !t.win : t.win,
        kills: t.kills,
        deaths: t.deaths,
        assists: t.assists,
        cs: Math.round(t.csPerMin * 26),
        csPerMin: t.csPerMin
      });
    }

    return {
      phase: 'RoleStats',
      isDemo: true,
      summonerName: 'Tobias#MAC (Demo)',
      matches
    };
  }

  // =========================================================================
  // ACCOUNT PROFILE, RANKED STATS & FULL MATCH HISTORY (LCU + Riot API)
  // =========================================================================

  getProfileIconUrl(iconId) {
    return `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/profileicon/${iconId || 29}.png`;
  }

  async getCurrentLcuAccount() {
    const sum = await this.lcuRequest('/lol-summoner/v1/current-summoner');
    let region = 'EUW1';
    try {
      const env = await this.lcuRequest('/riotclient/region-locale');
      if (env?.region) {
        const map = { EUW: 'EUW1', EUNE: 'EUN1', NA: 'NA1', KR: 'KR', JP: 'JP1', BR: 'BR1', TR: 'TR1', RU: 'RU', OC: 'OC1' };
        region = map[env.region.toUpperCase()] || env.region.toUpperCase();
      }
    } catch (e) {
      // default EUW1
    }
    return {
      gameName: sum.gameName || sum.displayName || 'Summoner',
      tagLine: sum.tagLine || 'EUW',
      riotId: `${sum.gameName || sum.displayName}#${sum.tagLine || 'EUW'}`,
      puuid: sum.puuid,
      summonerLevel: sum.summonerLevel || 1,
      profileIconId: sum.profileIconId || 29,
      region
    };
  }

  /**
   * Resolves any Riot ID (GameName#TagLine) via local LCU (or optional Riot API Key)
   * and fetches Ranked Solo/Flex Stats + full Match History with Season/Year/Month tags.
   */
  async fetchAccountProfile(account, riotApiKey = '') {
    try {
      return await this.fetchAccountProfileViaLcu(account);
    } catch (lcuErr) {
      if (riotApiKey) {
        return await this.fetchAccountProfileViaRiotApi(account, riotApiKey);
      }
      throw lcuErr;
    }
  }

  getRegionalRouting(platformRegion) {
    const r = (platformRegion || 'EUW1').toUpperCase();
    if (['EUW1', 'EUN1', 'TR1', 'RU'].includes(r)) return 'europe';
    if (['NA1', 'BR1', 'LA1', 'LA2'].includes(r)) return 'americas';
    if (['KR', 'JP1'].includes(r)) return 'asia';
    return 'sea';
  }

  async fetchAccountProfileViaRiotApi(account, riotApiKey) {
    const headers = { 'X-Riot-Token': riotApiKey };
    const platform = (account.region || 'EUW1').toLowerCase();
    const regional = this.getRegionalRouting(account.region);

    // 1. Account-V1 -> PUUID
    let puuid = account.puuid;
    let gameName = account.gameName;
    let tagLine = account.tagLine;
    if (!puuid) {
      const acc = await this.fetchJson(
        `https://${regional}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
        { headers }
      );
      puuid = acc.puuid;
      gameName = acc.gameName || gameName;
      tagLine = acc.tagLine || tagLine;
    }

    // 2. Summoner-V4 + League-V4 + Match-V5 IDs
    const [sum, leagueEntries, matchIds] = await Promise.all([
      this.fetchJson(`https://${platform}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${puuid}`, { headers }),
      this.fetchJson(`https://${platform}.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`, { headers }).catch(() => []),
      this.fetchJson(`https://${regional}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=20`, { headers }).catch(() => [])
    ]);

    const formatRiotEntry = (entry) => {
      if (!entry) return { tier: 'UNRANKED', division: '', rankText: 'Unranked', lp: 0, wins: 0, losses: 0, winrate: 0 };
      const wins = entry.wins || 0;
      const losses = entry.losses || 0;
      const total = wins + losses;
      return {
        tier: entry.tier,
        division: entry.rank || '',
        rankText: `${entry.tier} ${entry.rank || ''}`.trim(),
        lp: entry.leaguePoints || 0,
        wins,
        losses,
        winrate: total > 0 ? Math.round((wins / total) * 100) : 0
      };
    };

    const soloEntry = (leagueEntries || []).find((e) => e.queueType === 'RANKED_SOLO_5x5');
    const flexEntry = (leagueEntries || []).find((e) => e.queueType === 'RANKED_FLEX_SR');

    // Fetch up to 15 recent match details cleanly (respecting dev key rate limits)
    const detailPromises = (matchIds || []).slice(0, 15).map((mid) =>
      this.fetchJson(`https://${regional}.api.riotgames.com/lol/match/v5/matches/${mid}`, { headers }).catch(() => null)
    );
    const matchDocs = (await Promise.all(detailPromises)).filter(Boolean);

    const matches = matchDocs
      .map((doc) => {
        const info = doc.info || {};
        const part = (info.participants || []).find((p) => p.puuid === puuid);
        if (!part) return null;
        const durationSec = info.gameDuration || 1;
        const mins = Math.max(1, durationSec / 60);
        const cs = (part.totalMinionsKilled || 0) + (part.neutralMinionsKilled || 0);
        const kills = part.kills || 0;
        const deaths = part.deaths || 0;
        const assists = part.assists || 0;
        const champ = this.getChampionInfo(part.championId);
        const qMeta = this.getQueueMeta(info.queueId, info.gameMode);
        const dateMeta = this.deriveSeasonYearMonth(info.gameCreation, info.gameVersion);
        const items = [part.item0, part.item1, part.item2, part.item3, part.item4, part.item5]
          .filter((id) => id && id > 0)
          .map((id) => ({ id, icon: this.getItemIcon(id) }));

        return {
          gameId: info.gameId || doc.metadata?.matchId,
          gameCreation: info.gameCreation || Date.now(),
          gameDuration: durationSec,
          gameVersion: info.gameVersion || '',
          queueId: info.queueId || 0,
          queueCategory: qMeta.category,
          queueLabel: qMeta.label,
          isRanked: qMeta.isRanked,
          ...dateMeta,
          role: this.normalizeRole(part, info.gameMode, info.queueId),
          championName: part.championName || champ.name,
          championIcon: champ.icon,
          champLevel: part.champLevel || 1,
          win: Boolean(part.win),
          kills,
          deaths,
          assists,
          kdaRatio: Number(((kills + assists) / Math.max(1, deaths)).toFixed(2)),
          cs,
          csPerMin: Number((cs / mins).toFixed(1)),
          goldEarned: part.goldEarned || 0,
          damageDealt: part.totalDamageDealtToChampions || 0,
          visionScore: part.visionScore || 0,
          items
        };
      })
      .filter(Boolean);

    return this.buildAccountProfileSummary({
      accountId: account.id,
      riotId: `${gameName}#${tagLine}`,
      region: account.region,
      label: account.label,
      puuid,
      summonerLevel: sum?.summonerLevel || 1,
      profileIcon: this.getProfileIconUrl(sum?.profileIconId),
      soloQueue: formatRiotEntry(soloEntry),
      flexQueue: formatRiotEntry(flexEntry),
      matches,
      source: 'Riot API Live'
    });
  }

  async fetchAccountProfileViaLcu(account) {
    let summoner = null;

    // 1. Try lookup via PUUID if we already know it
    if (account.puuid) {
      summoner = await this.lcuRequest(`/lol-summoner/v2/summoners/puuid/${account.puuid}`).catch(() => null);
    }

    // 2. Try lookup via Riot ID (GameName#TagLine) on LCU
    if (!summoner) {
      const encodedName = encodeURIComponent(account.gameName);
      const encodedTag = encodeURIComponent(account.tagLine);
      summoner = await this.lcuRequest(`/lol-summoner/v1/alias/lookup?gameName=${encodedName}&tagLine=${encodedTag}`).catch(() => null);
    }

    if (!summoner) {
      const fullEncoded = encodeURIComponent(`${account.gameName}#${account.tagLine}`);
      summoner = await this.lcuRequest(`/lol-summoner/v1/summoners?name=${fullEncoded}`).catch(() => null);
    }

    // 3. Fallback: if user matches currently logged-in LCU summoner
    if (!summoner) {
      const cur = await this.lcuRequest('/lol-summoner/v1/current-summoner').catch(() => null);
      if (cur && cur.gameName?.toLowerCase() === account.gameName.toLowerCase()) {
        summoner = cur;
      }
    }

    if (!summoner || !summoner.puuid) {
      throw new Error(`Account "${account.riotId}" konnte über den lokalen League Client nicht gefunden werden (ist LoL geöffnet?).`);
    }

    const puuid = summoner.puuid;
    const [rankedData, historyBatch1, historyBatch2, historyBatch3] = await Promise.all([
      this.lcuRequest(`/lol-ranked/v1/ranked-stats/${puuid}`).catch(() => null),
      this.lcuRequest(`/lol-match-history/v1/products/lol/${puuid}/matches?begIndex=0&endIndex=19`).catch(() => null),
      this.lcuRequest(`/lol-match-history/v1/products/lol/${puuid}/matches?begIndex=20&endIndex=39`).catch(() => null),
      this.lcuRequest(`/lol-match-history/v1/products/lol/${puuid}/matches?begIndex=40&endIndex=59`).catch(() => null)
    ]);

    const formatQueue = (q) => {
      if (!q || !q.tier || q.tier === 'NONE' || q.tier === 'UNRANKED') {
        return { tier: 'UNRANKED', division: '', rankText: 'Unranked', lp: 0, wins: 0, losses: 0, winrate: 0 };
      }
      const wins = q.wins || 0;
      const losses = q.losses || 0;
      const total = wins + losses;
      return {
        tier: q.tier,
        division: q.division || '',
        rankText: `${q.tier} ${q.division || ''}`.trim(),
        lp: q.leaguePoints || 0,
        wins,
        losses,
        winrate: total > 0 ? Math.round((wins / total) * 100) : 0
      };
    };

    const soloQueue = formatQueue(rankedData?.queueMap?.RANKED_SOLO_5x5);
    const flexQueue = formatQueue(rankedData?.queueMap?.RANKED_FLEX_SR);

    const rawGames = [
      ...(historyBatch1?.games?.games || []),
      ...(historyBatch2?.games?.games || []),
      ...(historyBatch3?.games?.games || [])
    ];

    const matches = rawGames.map((g) => {
      const part = g.participants?.[0] || {};
      const stats = part.stats || {};
      const champ = this.getChampionInfo(part.championId);
      const durationSec = g.gameDuration || 1;
      const mins = Math.max(1, durationSec / 60);
      const cs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);
      const kills = stats.kills || 0;
      const deaths = stats.deaths || 0;
      const assists = stats.assists || 0;
      const qMeta = this.getQueueMeta(g.queueId, g.gameMode);
      const dateMeta = this.deriveSeasonYearMonth(g.gameCreation, g.gameVersion);
      const items = [stats.item0, stats.item1, stats.item2, stats.item3, stats.item4, stats.item5]
        .filter((id) => id && id > 0)
        .map((id) => ({ id, icon: this.getItemIcon(id) }));

      return {
        gameId: g.gameId,
        gameCreation: g.gameCreation || Date.now(),
        gameDuration: durationSec,
        gameVersion: g.gameVersion || '',
        queueId: g.queueId || 0,
        queueCategory: qMeta.category,
        queueLabel: qMeta.label,
        isRanked: qMeta.isRanked,
        ...dateMeta,
        role: this.normalizeRole(part, g.gameMode, g.queueId),
        championName: champ.name,
        championIcon: champ.icon,
        champLevel: stats.champLevel || 1,
        win: Boolean(stats.win),
        kills,
        deaths,
        assists,
        kdaRatio: Number(((kills + assists) / Math.max(1, deaths)).toFixed(2)),
        cs,
        csPerMin: Number((cs / mins).toFixed(1)),
        goldEarned: stats.goldEarned || 0,
        damageDealt: stats.totalDamageDealtToChampions || 0,
        visionScore: stats.visionScore || 0,
        items
      };
    });

    return this.buildAccountProfileSummary({
      accountId: account.id,
      riotId: `${summoner.gameName || account.gameName}#${summoner.tagLine || account.tagLine}`,
      region: account.region,
      label: account.label,
      puuid,
      summonerLevel: summoner.summonerLevel || 1,
      profileIcon: this.getProfileIconUrl(summoner.profileIconId),
      soloQueue,
      flexQueue,
      matches,
      source: 'LCU Live'
    });
  }

  buildAccountProfileSummary(base) {
    const matches = base.matches || [];
    const total = matches.length;
    let wins = 0, kills = 0, deaths = 0, assists = 0, csPerMinSum = 0, visionSum = 0;
    let streak = 0;
    let streakWin = null;
    const champMap = {};
    const roleCounts = {};

    for (const m of matches) {
      if (m.win) wins++;
      kills += m.kills;
      deaths += m.deaths;
      assists += m.assists;
      csPerMinSum += m.csPerMin;
      visionSum += m.visionScore;

      if (streakWin === null) {
        streakWin = m.win;
        streak = 1;
      } else if (m.win === streakWin && streak > 0) {
        streak++;
      } else {
        streak = -1;
      }

      const r = m.role || 'OTHER';
      roleCounts[r] = (roleCounts[r] || 0) + 1;

      if (!champMap[m.championName]) {
        champMap[m.championName] = {
          name: m.championName,
          icon: m.championIcon,
          games: 0,
          wins: 0,
          kills: 0,
          deaths: 0,
          assists: 0,
          csPerMinSum: 0
        };
      }
      const c = champMap[m.championName];
      c.games++;
      if (m.win) c.wins++;
      c.kills += m.kills;
      c.deaths += m.deaths;
      c.assists += m.assists;
      c.csPerMinSum += m.csPerMin;
    }

    const topChampions = Object.values(champMap)
      .sort((a, b) => b.games - a.games)
      .slice(0, 6)
      .map((c) => ({
        name: c.name,
        icon: c.icon,
        games: c.games,
        winrate: Math.round((c.wins / c.games) * 100),
        avgKda: `${(c.kills / c.games).toFixed(1)}/${(c.deaths / c.games).toFixed(1)}/${(c.assists / c.games).toFixed(1)}`,
        kdaRatio: Number(((c.kills + c.assists) / Math.max(1, c.deaths)).toFixed(2)),
        csPerMin: Number((c.csPerMinSum / c.games).toFixed(1))
      }));

    const roleDistribution = Object.entries(roleCounts)
      .map(([role, count]) => ({
        role,
        count,
        pct: total > 0 ? Math.round((count / total) * 100) : 0
      }))
      .sort((a, b) => b.count - a.count);

    const avgKdaRatio = Number(((kills + assists) / Math.max(1, deaths)).toFixed(2));
    const avgCsPerMin = total > 0 ? Number((csPerMinSum / total).toFixed(1)) : 0;
    const avgVision = total > 0 ? Number((visionSum / total).toFixed(1)) : 0;
    const recentWinrate = total > 0 ? Math.round((wins / total) * 100) : 0;

    const tags = [];
    if (streak >= 3 && streakWin === true) tags.push({ label: `Hot Streak (${streak}W)`, type: 'positive' });
    if (streak >= 3 && streakWin === false) tags.push({ label: `Cold Streak (${streak}L)`, type: 'negative' });
    if (avgKdaRatio >= 3.5) tags.push({ label: 'KDA Player', type: 'positive' });
    if (avgCsPerMin >= 7.5) tags.push({ label: 'High CS/Min', type: 'positive' });
    if (recentWinrate >= 58 && total >= 10) tags.push({ label: 'Climbing 🔥', type: 'positive' });
    if (topChampions[0] && total >= 8 && topChampions[0].games / total >= 0.45) {
      tags.push({ label: `${topChampions[0].name} Main`, type: 'neutral' });
    }

    return {
      ...base,
      updatedAt: Date.now(),
      summary: {
        totalGames: total,
        wins,
        losses: total - wins,
        winrate: recentWinrate,
        avgKda: total > 0 ? `${(kills / total).toFixed(1)} / ${(deaths / total).toFixed(1)} / ${(assists / total).toFixed(1)}` : '0 / 0 / 0',
        avgKdaRatio,
        avgCsPerMin,
        avgVision
      },
      tags,
      topChampions,
      roleDistribution
    };
  }

  getDemoAccountProfile(account) {
    const dd = this.latestDDragonVersion;
    const demoRoles = this.getDemoRoleStatsData();
    const itemSets = [
      [3118, 3020, 4645, 3157, 3089],
      [6610, 3111, 3071, 3053],
      [6692, 3047, 3071, 3053],
      [6672, 3006, 3031, 3085],
      [3190, 3111, 3109]
    ];

    const matches = demoRoles.matches.slice(0, 32).map((m, idx) => {
      // Spread demo matches across multiple months & seasons (Dec 2026, Nov 2026, Oct 2026, Dec 2025)
      const now = new Date();
      let gameDate = new Date(now.getTime() - idx * 1000 * 3600 * 18);
      if (idx >= 10 && idx < 18) gameDate = new Date(now.getFullYear(), now.getMonth() - 1, 25 - (idx - 10));
      else if (idx >= 18 && idx < 25) gameDate = new Date(now.getFullYear(), now.getMonth() - 2, 22 - (idx - 18));
      else if (idx >= 25) gameDate = new Date(now.getFullYear() - 1, 10, 20 - (idx - 25));

      const qMeta = this.getQueueMeta(m.queueId, m.queueCategory === 'ARAM' ? 'ARAM' : 'CLASSIC');
      const dateMeta = this.deriveSeasonYearMonth(gameDate.getTime(), null);

      return {
        ...m,
        gameCreation: gameDate.getTime(),
        queueLabel: qMeta.label,
        isRanked: qMeta.isRanked,
        ...dateMeta,
        champLevel: 14 + (idx % 5),
        kdaRatio: Number(((m.kills + m.assists) / Math.max(1, m.deaths)).toFixed(2)),
        goldEarned: 11200 + (idx % 6) * 1150,
        damageDealt: 18400 + (idx % 7) * 2850,
        visionScore: m.role === 'UTILITY' ? 54 : 18 + (idx % 12),
        items: itemSets[idx % itemSets.length].map((id) => ({ id, icon: this.getItemIcon(id) }))
      };
    });

    return this.buildAccountProfileSummary({
      accountId: account?.id || 'demo',
      riotId: account?.riotId || 'Tobias#EUW',
      region: account?.region || 'EUW1',
      label: account?.label || 'Demo',
      puuid: null,
      summonerLevel: 248,
      profileIcon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/profileicon/4568.png`,
      soloQueue: { tier: 'DIAMOND', division: 'IV', rankText: 'DIAMOND IV', lp: 42, wins: 64, losses: 46, winrate: 58 },
      flexQueue: { tier: 'EMERALD', division: 'II', rankText: 'EMERALD II', lp: 78, wins: 28, losses: 21, winrate: 57 },
      matches,
      source: 'Demo Vorschau (LoL Client nicht verbunden)'
    });
  }

  /**
   * Rich Demo State so the user can test & customize the Overlay even without League open
   */
  getDemoData(mode = 'champSelect', tick = 0) {
    if (mode === 'roleStats') {
      return this.getDemoRoleStatsData();
    }
    if (mode === 'postGame') {
      const dd = this.latestDDragonVersion;
      const demoMe = {
        participantId: 3,
        isMe: true,
        teamId: 100,
        name: 'Tobias#MAC',
        champion: { id: 'Ahri', name: 'Ahri', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Ahri.png` },
        win: true,
        kills: 11,
        deaths: 3,
        assists: 9,
        kdaRatio: 6.67,
        cs: 214,
        csPerMin: 7.9,
        goldEarned: 13840,
        goldPerMin: 512,
        damageDealt: 31420,
        dmgShare: 31,
        kp: 67,
        visionScore: 32,
        visionPerMin: 1.18,
        wardsPlaced: 14,
        wardsKilled: 5,
        items: [3118, 3020, 4645, 3157, 3089, 2055].map((id) => ({ id, icon: this.getItemIcon(id) }))
      };

      const demoBlue = [
        { participantId: 1, isMe: false, teamId: 100, name: 'TopKing#EUW', champion: { name: 'Aatrox', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Aatrox.png` }, kills: 6, deaths: 4, assists: 7, cs: 205, csPerMin: 7.6, damageDealt: 24100, dmgShare: 24, kp: 43, visionScore: 21, items: [6692, 3047, 3071, 3053].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        { participantId: 2, isMe: false, teamId: 100, name: 'JungleDiff#EUW', champion: { name: 'Lee Sin', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/LeeSin.png` }, kills: 5, deaths: 5, assists: 13, cs: 162, csPerMin: 6.0, damageDealt: 16800, dmgShare: 17, kp: 60, visionScore: 28, items: [6610, 3111, 3071].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        demoMe,
        { participantId: 4, isMe: false, teamId: 100, name: 'KitingGod#EUW', champion: { name: 'Jinx', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Jinx.png` }, kills: 7, deaths: 3, assists: 8, cs: 238, csPerMin: 8.8, damageDealt: 22900, dmgShare: 22, kp: 50, visionScore: 19, items: [6672, 3006, 3031, 3085].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        { participantId: 5, isMe: false, teamId: 100, name: 'HookCity#EUW', champion: { name: 'Thresh', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Thresh.png` }, kills: 1, deaths: 4, assists: 21, cs: 34, csPerMin: 1.3, damageDealt: 6400, dmgShare: 6, kp: 73, visionScore: 61, items: [3190, 3111, 3109].map((id) => ({ id, icon: this.getItemIcon(id) })) }
      ];

      const demoRed = [
        { participantId: 6, isMe: false, teamId: 200, name: 'SoloBolo#EUW', champion: { name: 'Darius', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Darius.png` }, kills: 5, deaths: 6, assists: 2, cs: 191, csPerMin: 7.1, damageDealt: 19200, dmgShare: 25, kp: 37, visionScore: 16, items: [3078, 3047, 3053].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        { participantId: 7, isMe: false, teamId: 200, name: 'ShadowKayn#EUW', champion: { name: 'Kayn', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Kayn.png` }, kills: 6, deaths: 7, assists: 5, cs: 155, csPerMin: 5.7, damageDealt: 17500, dmgShare: 23, kp: 58, visionScore: 22, items: [6692, 3158, 3071].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        { participantId: 8, isMe: false, teamId: 200, name: 'ZedOrBed#EUW', champion: { name: 'Zed', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Zed.png` }, kills: 4, deaths: 8, assists: 3, cs: 176, csPerMin: 6.5, damageDealt: 18400, dmgShare: 24, kp: 37, visionScore: 14, items: [3142, 3158, 6694].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        { participantId: 9, isMe: false, teamId: 200, name: 'VayneSpot#EUW', champion: { name: 'Vayne', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Vayne.png` }, kills: 3, deaths: 5, assists: 4, cs: 198, csPerMin: 7.3, damageDealt: 15100, dmgShare: 20, kp: 37, visionScore: 18, items: [3153, 3006, 3124].map((id) => ({ id, icon: this.getItemIcon(id) })) },
        { participantId: 10, isMe: false, teamId: 200, name: 'LuxSupport#EUW', champion: { name: 'Lux', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Lux.png` }, kills: 1, deaths: 4, assists: 8, cs: 29, csPerMin: 1.1, damageDealt: 6200, dmgShare: 8, kp: 47, visionScore: 44, items: [6655, 3020].map((id) => ({ id, icon: this.getItemIcon(id) })) }
      ];

      return {
        phase: 'PostGame',
        isDemo: true,
        gameId: 7291840211,
        gameDuration: 1624,
        gameMode: 'CLASSIC',
        win: true,
        grade: 'S+',
        me: demoMe,
        insights: [
          { type: 'positive', label: 'Team Carry', detail: '31% des gesamten Team-Schadens (31.420 DMG).' },
          { type: 'positive', label: 'Starke KDA', detail: '6.67 KDA – sehr sauber gespielt und wenig abgegeben.' },
          { type: 'positive', label: 'Top Farm', detail: '7.9 CS/Min (214 CS) – starker Gold-Vorteil über die Lane.' },
          { type: 'warning', label: '3 Tode prüfen', detail: 'Klicke auf einen Death-Timestamp, um direkt im Replay dorthin zu springen.' }
        ],
        keyMoments: [
          { timeSec: 215, jumpSec: 207, type: 'kill', icon: '⚔️', title: 'First Blood auf Zed', detail: 'Solo Kill! Level-6 Power Spike sauber genutzt' },
          { timeSec: 462, jumpSec: 452, type: 'death', icon: '💀', title: 'Gestorben gegen Kayn', detail: 'Gank / Fight (2 Gegner) – Wave war zu weit gepusht' },
          { timeSec: 690, jumpSec: 678, type: 'objective', icon: '🐉', title: 'Infernal Drake (Dein Team)', detail: 'Gesichert durch Lee Sin' },
          { timeSec: 945, jumpSec: 937, type: 'kill', icon: '⚔️', title: 'Double Kill Bot-Roam', detail: 'Mit 2 Assist(s) – Vayne & Lux gecatcht' },
          { timeSec: 1218, jumpSec: 1208, type: 'death', icon: '💀', title: 'Gestorben gegen Darius', detail: 'Overextended im River vor Baron' },
          { timeSec: 1410, jumpSec: 1398, type: 'objective', icon: '👾', title: 'Baron Nashor (Dein Team)', detail: 'Gesichert durch Lee Sin – Game-Winning Fight' }
        ],
        replayFrames: this.buildDemoReplayFrames(dd),
        teams: { BLUE: demoBlue, RED: demoRed },
        recentMatches: [
          { gameId: 7291840211, win: true, champion: demoMe.champion, kills: 11, deaths: 3, assists: 9, csPerMin: 7.9, gameDuration: 1624 },
          { gameId: 7291798842, win: false, champion: { name: 'Sylas', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Sylas.png` }, kills: 6, deaths: 7, assists: 5, csPerMin: 6.4, gameDuration: 1845 },
          { gameId: 7291721099, win: true, champion: { name: 'Orianna', icon: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/champion/Orianna.png` }, kills: 8, deaths: 2, assists: 14, csPerMin: 8.3, gameDuration: 1510 }
        ],
        localRofls: this.getLocalRoflFiles().slice(0, 6),
        replayApiConfig: this.checkReplayApiConfig(),
        replayStatus: { gameId: 7291840211, state: 'watch', label: 'Bereit zum Abspielen (.rofl)' },
        replayPlayback: { active: false }
      };
    }

    if (mode === 'inGame') {
      const gameTime = 845 + (tick % 300);
      const mins = gameTime / 60;
      const cs = Math.round(mins * 7.8);
      const currentGold = 1250 + ((tick * 150) % 2200);

      // Exact Riot Live Client API format for Active Player (Ahri) inventory (Slots 0..5 + Trinket Slot 6)
      const demoOwnedItems = [
        { itemID: 1056, displayName: "Doran's Ring", count: 1, slot: 0 },
        { itemID: 3118, displayName: 'Malignance', count: 1, slot: 1 },
        { itemID: 3020, displayName: "Sorcerer's Shoes", count: 1, slot: 2 },
        { itemID: 3145, displayName: 'Hextech Alternator', count: 1, slot: 3 },
        { itemID: 1082, displayName: 'Dark Seal', count: 1, slot: 4 },
        { itemID: 2055, displayName: 'Control Ward', count: 1, slot: 5 },
        { itemID: 3364, displayName: 'Oracle Lens', count: 1, slot: 6 }
      ];

      const rawOrderTeam = [
        {
          riotId: 'TopKing#EUW',
          championName: 'Aatrox',
          position: 'TOP',
          level: 12,
          scores: { kills: 3, deaths: 2, assists: 4, creepScore: 118 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 1054, slot: 0 },
            { itemID: 6692, slot: 1 },
            { itemID: 3047, slot: 2 },
            { itemID: 3133, slot: 3 },
            { itemID: 1028, slot: 4 },
            { itemID: 3340, slot: 6 }
          ]
        },
        {
          riotId: 'JungleDiff#EUW',
          championName: 'Lee Sin',
          position: 'JUNGLE',
          level: 10,
          scores: { kills: 4, deaths: 3, assists: 9, creepScore: 88 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 6610, slot: 0 },
            { itemID: 3111, slot: 1 },
            { itemID: 3044, slot: 2 },
            { itemID: 1036, slot: 3 },
            { itemID: 3364, slot: 6 }
          ]
        },
        {
          riotId: 'Tobias#MAC',
          championName: 'Ahri',
          position: 'MIDDLE',
          level: 11,
          scores: { kills: 6, deaths: 1, assists: 8, creepScore: cs },
          isDead: false,
          respawnTimer: 0,
          items: demoOwnedItems
        },
        {
          riotId: 'KitingGod#EUW',
          championName: 'Jinx',
          position: 'BOTTOM',
          level: 10,
          scores: { kills: 5, deaths: 2, assists: 5, creepScore: 124 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 1055, slot: 0 },
            { itemID: 6672, slot: 1 },
            { itemID: 3006, slot: 2 },
            { itemID: 1038, slot: 3 },
            { itemID: 3363, slot: 6 }
          ]
        },
        {
          riotId: 'HookCity#EUW',
          championName: 'Thresh',
          position: 'UTILITY',
          level: 9,
          scores: { kills: 1, deaths: 2, assists: 14, creepScore: 21 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 3190, slot: 0 },
            { itemID: 3111, slot: 1 },
            { itemID: 1031, slot: 2 },
            { itemID: 2055, count: 2, slot: 3 },
            { itemID: 3364, slot: 6 }
          ]
        }
      ];

      const rawChaosTeam = [
        {
          riotId: 'SoloBolo#EUW',
          championName: 'Darius',
          position: 'TOP',
          level: 11,
          scores: { kills: 4, deaths: 2, assists: 2, creepScore: 112 },
          isDead: true,
          respawnTimer: 18,
          items: [
            { itemID: 1055, slot: 0 },
            { itemID: 3078, slot: 1 },
            { itemID: 3047, slot: 2 },
            { itemID: 3044, slot: 3 },
            { itemID: 1033, slot: 4 },
            { itemID: 3340, slot: 6 }
          ]
        },
        {
          riotId: 'ShadowKayn#EUW',
          championName: 'Kayn',
          position: 'JUNGLE',
          level: 11,
          scores: { kills: 5, deaths: 2, assists: 4, creepScore: 94 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 6692, slot: 0 },
            { itemID: 3158, slot: 1 },
            { itemID: 3071, slot: 2 },
            { itemID: 1036, slot: 3 },
            { itemID: 3364, slot: 6 }
          ]
        },
        {
          riotId: 'ZedOrBed#EUW',
          championName: 'Zed',
          position: 'MIDDLE',
          level: 11,
          scores: { kills: 4, deaths: 3, assists: 2, creepScore: 98 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 3142, slot: 0 },
            { itemID: 3158, slot: 1 },
            { itemID: 3155, slot: 2 },
            { itemID: 3134, slot: 3 },
            { itemID: 3364, slot: 6 }
          ]
        },
        {
          riotId: 'VayneSpot#EUW',
          championName: 'Vayne',
          position: 'BOTTOM',
          level: 9,
          scores: { kills: 2, deaths: 4, assists: 3, creepScore: 105 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 1055, slot: 0 },
            { itemID: 3153, slot: 1 },
            { itemID: 3006, slot: 2 },
            { itemID: 3363, slot: 6 }
          ]
        },
        {
          riotId: 'LuxSupport#EUW',
          championName: 'Lux',
          position: 'UTILITY',
          level: 8,
          scores: { kills: 1, deaths: 2, assists: 5, creepScore: 18 },
          isDead: false,
          respawnTimer: 0,
          items: [
            { itemID: 6655, slot: 0 },
            { itemID: 3020, slot: 1 },
            { itemID: 1052, slot: 2 },
            { itemID: 3364, slot: 6 }
          ]
        }
      ];

      const orderTeam = rawOrderTeam.map((p) => this.formatLivePlayer(p, mins));
      const chaosTeam = rawChaosTeam.map((p) => this.formatLivePlayer(p, mins));

      const buildAnalysis = this.buildAdvisor.generateRecommendations({
        championName: 'Ahri',
        position: 'MIDDLE',
        currentGold,
        ownedItems: demoOwnedItems,
        enemyTeam: chaosTeam
      });

      return {
        phase: 'InProgress',
        isDemo: true,
        gameTime,
        gameMode: 'CLASSIC',
        activePlayer: {
          name: 'Tobias#MAC',
          championName: 'Ahri',
          position: 'MIDDLE',
          level: 11,
          currentGold,
          kills: 6,
          deaths: 1,
          assists: 8,
          kdaRatio: 14.0,
          creepScore: cs,
          csPerMin: Number((cs / mins).toFixed(1)),
          wardScore: 22.4
        },
        buildAnalysis,
        objectives: {
          dragon: {
            status: 'RESPAWNING',
            remainingSec: Math.max(0, 142 - (tick % 142))
          },
          baron: {
            status: 'RESPAWNING',
            remainingSec: Math.max(0, 355 - (tick % 355))
          },
          topPit: {
            name: 'Rift Herald',
            icon: '👁️',
            status: 'ALIVE',
            remainingSec: 0
          }
        },
        teams: {
          ORDER: orderTeam,
          CHAOS: chaosTeam
        }
      };
    }

    // Default Demo: Champ Select Scouting (Porofessor Style)
    return {
      phase: 'ChampSelect',
      isDemo: true,
      timer: Math.max(5, 45 - (tick % 40)),
      myTeam: [
        {
          summonerName: 'TopKing#EUW',
          position: 'TOP',
          champion: { id: 'Aatrox', name: 'Aatrox', icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/Aatrox.png` },
          rank: 'EMERALD II',
          tier: 'EMERALD',
          lp: 64,
          wins: 84,
          losses: 66,
          winrate: 56,
          recentKda: '6.4 / 3.8 / 5.2',
          kdaRatio: 3.05,
          csPerMin: 7.6,
          tags: [
            { label: 'Aatrox OTP', type: 'positive' },
            { label: 'Hot Streak (4W)', type: 'positive' }
          ]
        },
        {
          summonerName: 'JungleDiff#EUW',
          position: 'JUNGLE',
          champion: { id: 'LeeSin', name: 'Lee Sin', icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/LeeSin.png` },
          rank: 'PLATINUM I',
          tier: 'PLATINUM',
          lp: 88,
          wins: 42,
          losses: 45,
          winrate: 48,
          recentKda: '5.1 / 6.2 / 8.4',
          kdaRatio: 2.18,
          csPerMin: 5.9,
          tags: [
            { label: 'Aggressive Early', type: 'neutral' },
            { label: 'Cold Streak (3L)', type: 'negative' }
          ]
        },
        {
          summonerName: 'Tobias#MAC',
          position: 'MIDDLE',
          champion: { id: 'Ahri', name: 'Ahri', icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/Ahri.png` },
          rank: 'DIAMOND IV',
          tier: 'DIAMOND',
          lp: 25,
          wins: 62,
          losses: 41,
          winrate: 60,
          recentKda: '8.2 / 2.4 / 9.1',
          kdaRatio: 7.21,
          csPerMin: 8.1,
          tags: [
            { label: 'Smurf / High WR', type: 'positive' },
            { label: 'KDA Player', type: 'positive' },
            { label: 'Great Roamer', type: 'positive' }
          ]
        },
        {
          summonerName: 'KitingGod#EUW',
          position: 'BOTTOM',
          champion: { id: 'Jinx', name: 'Jinx', icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/Jinx.png` },
          rank: 'EMERALD III',
          tier: 'EMERALD',
          lp: 41,
          wins: 110,
          losses: 102,
          winrate: 52,
          recentKda: '7.5 / 4.5 / 6.0',
          kdaRatio: 3.0,
          csPerMin: 8.4,
          tags: [
            { label: 'High CS/Min', type: 'positive' },
            { label: 'Consistent Laner', type: 'neutral' }
          ]
        },
        {
          summonerName: 'HookCity#EUW',
          position: 'UTILITY',
          champion: { id: 'Thresh', name: 'Thresh', icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/Thresh.png` },
          rank: 'EMERALD IV',
          tier: 'EMERALD',
          lp: 12,
          wins: 29,
          losses: 31,
          winrate: 48,
          recentKda: '1.8 / 5.9 / 14.2',
          kdaRatio: 2.71,
          csPerMin: 1.3,
          tags: [
            { label: 'First Time Thresh', type: 'warning' },
            { label: 'High Vision Score', type: 'positive' }
          ]
        }
      ]
    };
  }
  buildDemoReplayFrames(dd) {
    // Realistic Summoner's Rift lane & objective waypoints (0..1 normalized coords)
    const durationSec = 1624;
    const frames = [];
    // Base lane anchors: Top (0.14, 0.16), Mid (0.50, 0.50), Bot (0.84, 0.86), Drake (0.66, 0.71), Baron (0.33, 0.29)
    for (let m = 0; m <= 27; m++) {
      const t = m * 60;
      const push = Math.min(1, m / 26);
      const isDrakeFight = m === 11 || m === 12;
      const isBotRoam = m === 15 || m === 16;
      const isBaronFight = m === 23 || m === 24;
      const isEndPush = m >= 25;

      const jitter = (seed) => Math.sin(m * 1.7 + seed) * 0.04;
      const clamp = (v) => Math.max(0.06, Math.min(0.94, v));

      const positions = {
        // Blue Team (1..5)
        1: { x: clamp(isBaronFight ? 0.34 : isEndPush ? 0.78 : 0.15 + push * 0.15 + jitter(1)), y: clamp(isBaronFight ? 0.30 : isEndPush ? 0.22 : 0.18 + jitter(2)), level: Math.min(18, 1 + Math.floor(m * 0.65)) },
        2: { x: clamp(isDrakeFight ? 0.65 : isBaronFight ? 0.32 : isEndPush ? 0.80 : 0.38 + Math.sin(m * 0.9) * 0.22), y: clamp(isDrakeFight ? 0.70 : isBaronFight ? 0.28 : isEndPush ? 0.20 : 0.52 + Math.cos(m * 0.8) * 0.22), level: Math.min(18, 1 + Math.floor(m * 0.6)) },
        3: { x: clamp(isDrakeFight ? 0.63 : isBotRoam ? 0.80 : isBaronFight ? 0.36 : isEndPush ? 0.82 : 0.47 + push * 0.12 + jitter(3)), y: clamp(isDrakeFight ? 0.68 : isBotRoam ? 0.82 : isBaronFight ? 0.32 : isEndPush ? 0.18 : 0.53 - push * 0.12 + jitter(4)), level: Math.min(18, 1 + Math.floor(m * 0.68)) },
        4: { x: clamp(isDrakeFight ? 0.68 : isBaronFight ? 0.38 : isEndPush ? 0.79 : 0.80 + jitter(5)), y: clamp(isDrakeFight ? 0.73 : isBaronFight ? 0.34 : isEndPush ? 0.21 : 0.84 - push * 0.08 + jitter(6)), level: Math.min(18, 1 + Math.floor(m * 0.62)) },
        5: { x: clamp(isDrakeFight ? 0.66 : isBaronFight ? 0.35 : isEndPush ? 0.81 : 0.77 + jitter(7)), y: clamp(isDrakeFight ? 0.71 : isBaronFight ? 0.31 : isEndPush ? 0.19 : 0.82 - push * 0.08 + jitter(8)), level: Math.min(18, 1 + Math.floor(m * 0.52)) },
        // Red Team (6..10)
        6: { x: clamp(isBaronFight ? 0.38 : isEndPush ? 0.85 : 0.22 + push * 0.10 + jitter(9)), y: clamp(isBaronFight ? 0.27 : isEndPush ? 0.16 : 0.14 + jitter(10)), level: Math.min(18, 1 + Math.floor(m * 0.62)) },
        7: { x: clamp(isDrakeFight ? 0.69 : isBaronFight ? 0.36 : isEndPush ? 0.86 : 0.62 - Math.sin(m * 0.8) * 0.22), y: clamp(isDrakeFight ? 0.67 : isBaronFight ? 0.25 : isEndPush ? 0.15 : 0.46 - Math.cos(m * 0.9) * 0.22), level: Math.min(18, 1 + Math.floor(m * 0.58)) },
        8: { x: clamp(isDrakeFight ? 0.67 : isBaronFight ? 0.40 : isEndPush ? 0.87 : 0.53 + push * 0.08 + jitter(11)), y: clamp(isDrakeFight ? 0.66 : isBaronFight ? 0.28 : isEndPush ? 0.14 : 0.47 - push * 0.08 + jitter(12)), level: Math.min(18, 1 + Math.floor(m * 0.6)) },
        9: { x: clamp(isDrakeFight ? 0.71 : isBotRoam ? 0.85 : isBaronFight ? 0.42 : isEndPush ? 0.88 : 0.86 + jitter(13)), y: clamp(isDrakeFight ? 0.74 : isBotRoam ? 0.84 : isBaronFight ? 0.31 : isEndPush ? 0.13 : 0.78 + jitter(14)), level: Math.min(18, 1 + Math.floor(m * 0.58)) },
        10: { x: clamp(isDrakeFight ? 0.70 : isBotRoam ? 0.83 : isBaronFight ? 0.41 : isEndPush ? 0.86 : 0.84 + jitter(15)), y: clamp(isDrakeFight ? 0.72 : isBotRoam ? 0.86 : isBaronFight ? 0.30 : isEndPush ? 0.15 : 0.76 + jitter(16)), level: Math.min(18, 1 + Math.floor(m * 0.5)) }
      };

      const blueGold = 2500 + m * 1950 + (m > 10 ? (m - 10) * 320 : 0);
      const redGold = 2500 + m * 1820;
      frames.push({ timeSec: t, positions, blueGold, redGold });
    }

    return {
      mapUrl: `https://ddragon.leagueoflegends.com/cdn/${dd}/img/map/map11.png`,
      durationSec,
      frames,
      mapEvents: [
        { timeSec: 215, type: 'CHAMPION_KILL', x: 0.50, y: 0.50, killerId: 3, victimId: 8 },
        { timeSec: 462, type: 'CHAMPION_KILL', x: 0.54, y: 0.44, killerId: 7, victimId: 3 },
        { timeSec: 690, type: 'ELITE_MONSTER_KILL', x: 0.66, y: 0.71, killerId: 2, monsterType: 'DRAGON' },
        { timeSec: 945, type: 'CHAMPION_KILL', x: 0.82, y: 0.83, killerId: 3, victimId: 9 },
        { timeSec: 1218, type: 'CHAMPION_KILL', x: 0.36, y: 0.32, killerId: 6, victimId: 3 },
        { timeSec: 1410, type: 'ELITE_MONSTER_KILL', x: 0.33, y: 0.29, killerId: 2, monsterType: 'BARON_NASHOR' }
      ]
    };
  }
}

module.exports = { LcuConnector };
