const https = require('https');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BuildAdvisor, ITEM_CATALOG } = require('./build_advisor');
const stackTracker = require('./stack_tracker');
const runeRecommender = require('./rune_recommender');
const draftAdvisor = require('./draft_advisor');
const wardAnalyzer = require('./ward_analyzer');
const objectiveNotifier = require('./objective_notifier');
const waveTimer = require('./wave_timer');
const macroCoach = require('./macro_coach');
const { LolalyticsClient, toChampionSlug, DEFAULT_ELO_TIER, normalizeEloTier, DEFAULT_REGION, normalizeRegion, AUTO_SYNC_INTERVAL_MS } = require('./lolalytics_client');
const { isRankedQueueMatch } = require('./analytics_engine');

const RIOT_CA_PATH = path.join(__dirname, '..', 'assets', 'riotgames.pem');
const riotCaCert = fs.existsSync(RIOT_CA_PATH) ? fs.readFileSync(RIOT_CA_PATH) : undefined;
const riotLocalAgent = new https.Agent({
  ca: riotCaCert
});

function isLocalRiotUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  } catch (_e) {
    return false;
  }
}

const NON_TRACKABLE_ULT_IDS = new Set([
  'elise',
  'jayce',
  'nidalee',
  'udyr',
  'quinn',
  'anivia',
  'kogmaw',
  'corki',
  'kassadin',
  'zoe',
  'shyvana',
  'samira'
]);

const ULTIMATE_HASTE_ITEMS = {
  3118: 20, // Malignance (+20 Ultimate Haste)
  3073: 30  // Experimental Hexplate (+30 Ultimate Haste)
};

class LcuConnector {
  constructor() {
    this.credentials = null;
    this.championMap = {};
    this.championNameToId = {};
    this.championUltCache = {};
    this._champUltInFlight = new Set();
    this.itemAbilityHasteMap = {};
    this.runeTrees = [];
    this.latestDDragonVersion = '16.22.1';
    this.buildAdvisor = new BuildAdvisor(this.latestDDragonVersion);
    this.lolalytics = new LolalyticsClient();
    this.customBuildProvider = null;
    this._liveScoutingCache = null; // { key, ts, byName: { [normName]: { rank, winrate, tags } }, running }
    this._ddragonReady = this.initDDragon();
  }

  setCustomBuildProvider(fn) {
    this.customBuildProvider = typeof fn === 'function' ? fn : null;
  }

  async exportItemSetToLcu(itemSet) {
    if (!itemSet || !Array.isArray(itemSet.blocks)) {
      throw new Error('Invalid item set.');
    }
    const me = await this.lcuRequest('/lol-summoner/v1/current-summoner');
    const summonerId = me?.summonerId;
    if (!summonerId) {
      throw new Error('League Client summoner ID unavailable.');
    }
    const current = await this.lcuRequest(`/lol-item-sets/v1/item-sets/${summonerId}/sets`).catch(() => ({ itemSets: [] }));
    const list = Array.isArray(current?.itemSets) ? [...current.itemSets] : [];
    const uid = `poromac-${String(itemSet.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const title = `PoroMac: ${String(itemSet.title || 'Custom Build').slice(0, 42)}`;
    const riotSet = {
      uid,
      title,
      type: 'custom',
      map: 'any',
      mode: 'any',
      sortrank: 0,
      startedFrom: 'blank',
      associatedChampions: Number(itemSet.championId) > 0 ? [Number(itemSet.championId)] : [],
      associatedMaps: [11, 12],
      blocks: itemSet.blocks
        .filter((b) => b && Array.isArray(b.items) && b.items.length > 0)
        .map((b, idx) => ({
          type: String(b.title || `Block ${idx + 1}`).slice(0, 45),
          hideIfSummonerSpell: '',
          showIfSummonerSpell: '',
          items: b.items.map((id) => ({ id: String(Number(id)), count: 1 }))
        }))
    };
    const existingIdx = list.findIndex((s) => s && s.uid === uid);
    if (existingIdx >= 0) {
      list[existingIdx] = riotSet;
    } else {
      list.push(riotSet);
    }
    await this.lcuRequest(`/lol-item-sets/v1/item-sets/${summonerId}/sets`, 'PUT', {
      accountId: current?.accountId || me?.accountId || 0,
      timestamp: Date.now(),
      itemSets: list
    });
    return { ok: true, title };
  }

  attachLolalyticsStorage(userDataDir) {
    return this.lolalytics.attachStorage(userDataDir);
  }

  async syncAllLolalyticsBuilds(opts = {}) {
    try {
      await this._ddragonReady;
    } catch (_err) {
      // Offline at boot; keep persisted cache untouched
    }
    const champNames = Object.values(this.championMap)
      .map((c) => c && c.name)
      .filter(Boolean);
    if (champNames.length === 0) {
      return this.lolalytics.getSyncStatus();
    }
    return this.lolalytics.syncAllChampions(champNames, {
      forceRefresh: true,
      concurrency: 4,
      delayMs: 120,
      ...opts
    });
  }

  async getLolalyticsOverviewData(eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION) {
    await Promise.race([
      Promise.resolve(this._ddragonReady).catch(() => {}),
      new Promise((r) => setTimeout(r, 3000))
    ]);

    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    const autoSuffix = reg === DEFAULT_REGION
      ? (elo === DEFAULT_ELO_TIER ? '_auto' : `_auto_${elo}`)
      : `_auto_${elo}_${reg}`;
    const championById = {};
    const seenSlugs = new Set();
    const champions = [];

    for (const [cidStr, champ] of Object.entries(this.championMap || {})) {
      if (!champ || !champ.name) continue;
      const cid = Number(cidStr);
      championById[cid] = { id: champ.id, name: champ.name, icon: champ.icon };
      const slug = toChampionSlug(champ.name);
      if (slug) seenSlugs.add(slug);
      const b = this.lolalytics.getCachedBuild(champ.name, '', elo, reg);
      champions.push({
        cid: Number.isFinite(cid) && cid > 0 ? cid : (b?.cid || null),
        id: champ.id,
        name: champ.name,
        slug,
        icon: champ.icon,
        patch: b?.patch || '',
        lane: b?.lane || '',
        tier: b?.tier || '',
        winrate: b?.winrate ?? null,
        pickrate: b?.pickrate ?? null,
        banrate: b?.banrate ?? null,
        games: b?.games || 0,
        bootsId: b?.bootsId || null,
        coreIds: Array.isArray(b?.coreIds) ? b.coreIds : [],
        laneRates: b?.laneRates || null,
        hasItemStats: Boolean(b?.itemStats),
        hasMatchupStats: Boolean(b?.matchupStats)
      });
    }

    // Fallback when offline before Data Dragon loaded: expose persisted cache entries for this Elo & Region
    for (const [key, b] of this.lolalytics.cache.entries()) {
      if (!key.endsWith(autoSuffix) || !b || !b.championName) continue;
      const slug = toChampionSlug(b.championName);
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      const iconId = b.championName.replace(/[^a-zA-Z0-9]/g, '');
      champions.push({
        cid: b.cid || null,
        id: iconId,
        name: b.championName,
        slug,
        icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/${iconId}.png`,
        patch: b.patch || '',
        lane: b.lane || '',
        tier: b.tier || '',
        winrate: b.winrate ?? null,
        pickrate: b.pickrate ?? null,
        banrate: b.banrate ?? null,
        games: b.games || 0,
        bootsId: b.bootsId || null,
        coreIds: Array.isArray(b.coreIds) ? b.coreIds : [],
        laneRates: b.laneRates || null,
        hasItemStats: Boolean(b.itemStats),
        hasMatchupStats: Boolean(b.matchupStats)
      });
    }

    const itemCatalog = {};
    for (const [idStr, meta] of Object.entries(ITEM_CATALOG || {})) {
      if (meta && meta.name) {
        itemCatalog[idStr] = {
          name: meta.name,
          nameDe: meta.nameDe || meta.name,
          cost: meta.cost ?? 0,
          baseCost: meta.baseCost ?? 0,
          description: meta.description || '',
          plaintext: meta.plaintext || '',
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          components: Array.isArray(meta.components) ? meta.components : [],
          into: Array.isArray(meta.into) ? meta.into : [],
          purchasable: meta.purchasable !== false,
          inStore: meta.inStore !== false,
          srMap: meta.srMap !== false,
          requiredChampion: meta.requiredChampion || '',
          requiredAlly: meta.requiredAlly || '',
          depth: meta.depth || 1
        };
      }
    }
    for (const [idStr, meta] of Object.entries(this.buildAdvisor.liveCatalog || {})) {
      if (meta && meta.name) {
        itemCatalog[idStr] = {
          name: meta.name,
          nameDe: meta.nameDe || meta.name,
          cost: meta.cost ?? 0,
          baseCost: meta.baseCost ?? 0,
          description: meta.description || '',
          plaintext: meta.plaintext || '',
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          components: Array.isArray(meta.components) ? meta.components : [],
          into: Array.isArray(meta.into) ? meta.into : [],
          purchasable: meta.purchasable !== false,
          inStore: meta.inStore !== false,
          srMap: meta.srMap !== false,
          requiredChampion: meta.requiredChampion || '',
          requiredAlly: meta.requiredAlly || '',
          depth: meta.depth || 1
        };
      }
    }

    const cachedForFilterCount = champions.filter((c) => c.winrate !== null && c.hasItemStats && c.hasMatchupStats).length;

    return {
      eloTier: elo,
      region: reg,
      cachedForEloCount: cachedForFilterCount,
      cachedForFilterCount,
      lastSyncAt: this.lolalytics.getLastSyncForFilter(elo, reg),
      syncDue: this.lolalytics.isFilterSyncDue(elo, reg, AUTO_SYNC_INTERVAL_MS),
      ddragonVersion: this.latestDDragonVersion,
      syncStatus: this.lolalytics.getSyncStatus(),
      champions,
      championById,
      itemCatalog,
      runeTrees: this.runeTrees || []
    };
  }

  async getLolalyticsChampionDetail(championName, position = '', { forceRefresh = false, eloTier = DEFAULT_ELO_TIER, region = DEFAULT_REGION } = {}) {
    await Promise.race([
      Promise.resolve(this._ddragonReady).catch(() => {}),
      new Promise((r) => setTimeout(r, 2000))
    ]);

    const name = String(championName || '').trim();
    const elo = normalizeEloTier(eloTier);
    const reg = normalizeRegion(region);
    if (!name) {
      return { ok: false, eloTier: elo, region: reg, error: 'No champion specified', ddragonVersion: this.latestDDragonVersion };
    }

    const key = this.lolalytics._cacheKey(name, position, elo, reg);
    const exact = key ? this.lolalytics.cache.get(key) : null;
    let build = null;

    const isStale12h = exact ? (Date.now() - (Number(exact.fetchedAt) || 0) >= AUTO_SYNC_INTERVAL_MS) : true;
    if (forceRefresh || !exact || !exact.itemStats || !exact.matchupStats || !exact.runeStats || isStale12h) {
      build = await this.lolalytics.fetchBuild(name, position, { forceRefresh: true, eloTier: elo, region: reg });
    } else {
      build = exact;
    }

    if (!build) {
      build = this.lolalytics.getCachedBuild(name, position, elo, reg);
    }

    const targetSlug = toChampionSlug(name);
    let champMeta = null;
    for (const [cidStr, c] of Object.entries(this.championMap || {})) {
      if (c && toChampionSlug(c.name) === targetSlug) {
        champMeta = { cid: Number(cidStr) || null, id: c.id, name: c.name, icon: c.icon };
        break;
      }
    }
    if (!champMeta) {
      const iconId = name.replace(/[^a-zA-Z0-9]/g, '');
      champMeta = {
        cid: build?.cid || null,
        id: iconId,
        name: build?.championName || name,
        icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/${iconId}.png`
      };
    }

    return {
      ok: Boolean(build),
      eloTier: elo,
      region: reg,
      champion: champMeta,
      build: build || null,
      ddragonVersion: this.latestDDragonVersion
    };
  }

  async initDDragon() {
    try {
      const versions = await this.fetchJson('https://ddragon.leagueoflegends.com/api/versions.json');
      if (Array.isArray(versions) && versions.length > 0) {
        this.latestDDragonVersion = versions[0];
        this.buildAdvisor.setVersion(this.latestDDragonVersion);
      }
      const [champData, itemData, itemDataDe, runesEn, runesDe] = await Promise.all([
        this.fetchJson(
          `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/en_US/champion.json`
        ).catch(() => null),
        this.fetchJson(
          `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/en_US/item.json`
        ).catch(() => null),
        this.fetchJson(
          `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/de_DE/item.json`
        ).catch(() => null),
        this.fetchJson(
          `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/en_US/runesReforged.json`
        ).catch(() => null),
        this.fetchJson(
          `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/de_DE/runesReforged.json`
        ).catch(() => null)
      ]);
      if (itemData && itemData.data) {
        this.buildAdvisor.loadLiveItemData(itemData, itemDataDe);
        const ahMap = {};
        for (const [id, item] of Object.entries(itemData.data)) {
          const m = String(item?.description || '').match(/<attention>(\d+)<\/attention>\s*Ability Haste/i);
          const ah = m ? parseInt(m[1], 10) : 0;
          if (ah > 0) {
            ahMap[Number(id)] = ah;
          }
        }
        this.itemAbilityHasteMap = ahMap;
      }
      if (Array.isArray(runesEn) && runesEn.length > 0) {
        this.runeTrees = runesEn;
      } else if (Array.isArray(runesDe) && runesDe.length > 0) {
        this.runeTrees = runesDe;
      }
      if (champData && champData.data) {
        for (const key of Object.keys(champData.data)) {
          const champ = champData.data[key];
          this.championMap[parseInt(champ.key, 10)] = {
            id: champ.id,
            name: champ.name,
            icon: `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/champion/${champ.id}.png`
          };
          if (champ.name) {
            this.championNameToId[String(champ.name).toLowerCase()] = champ.id;
          }
          if (champ.id) {
            this.championNameToId[String(champ.id).toLowerCase()] = champ.id;
          }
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

      const reqOptions = { ...options, headers, timeout: options.timeout || 10000 };
      if (isLocalRiotUrl(url)) {
        reqOptions.agent = riotLocalAgent;
      }
      const req = https.request(
        url,
        reqOptions,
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
              const err = new Error(`HTTP ${res.statusCode}`);
              err.statusCode = res.statusCode;
              err.retryAfterSec = Number(res.headers['retry-after']) || 0;
              reject(err);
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
   * Imports a rune page into the local League Client (replaces existing PoroMac page if needed)
   */
  async importRunePage(runePage) {
    if (!runePage || !Array.isArray(runePage.selectedPerkIds) || runePage.selectedPerkIds.length < 9) {
      throw new Error('Invalid rune page.');
    }
    const [pagesRaw, inventory] = await Promise.all([
      this.lcuRequest('/lol-perks/v1/pages'),
      this.lcuRequest('/lol-perks/v1/inventory').catch(() => ({ ownedPageCount: 2 }))
    ]);
    const pages = Array.isArray(pagesRaw) ? pagesRaw : [];
    const maxPages = Math.max(2, Number(inventory?.ownedPageCount) || 2);

    // Delete previous PoroMac page(s) first so we never clutter the user's rune list
    const existingPoro = pages.filter((p) => p && p.isDeletable && String(p.name || '').startsWith('PoroMac:'));
    for (const p of existingPoro) {
      await this.lcuRequest(`/lol-perks/v1/pages/${p.id}`, 'DELETE').catch(() => {});
    }

    const remainingEditable = pages.filter((p) => p && p.isDeletable && !existingPoro.some((e) => e.id === p.id));
    if (remainingEditable.length >= maxPages && remainingEditable[0]) {
      await this.lcuRequest(`/lol-perks/v1/pages/${remainingEditable[0].id}`, 'DELETE').catch(() => {});
    }

    const created = await this.lcuRequest('/lol-perks/v1/pages', 'POST', {
      name: String(runePage.name || 'PoroMac Runes').slice(0, 25),
      primaryStyleId: Number(runePage.primaryStyleId),
      subStyleId: Number(runePage.subStyleId),
      selectedPerkIds: runePage.selectedPerkIds.map((id) => Number(id)),
      current: true
    });
    return { ok: true, page: created };
  }

  /**
   * Sets recommended Summoner Spells in Champ Select
   */
  async setChampSelectSummonerSpells(spell1Id, spell2Id) {
    await this.lcuRequest('/lol-champ-select/v1/session/my-selection', 'PATCH', {
      spell1Id: Number(spell1Id),
      spell2Id: Number(spell2Id)
    });
    return { ok: true, spell1Id: Number(spell1Id), spell2Id: Number(spell2Id) };
  }

  /**
   * Auto-accepts Ready Check when enabled in settings
   */
  async checkAndAutoAcceptReadyCheck() {
    try {
      const rc = await this.lcuRequest('/lol-matchmaking/v1/ready-check');
      if (rc && rc.state === 'InProgress' && rc.playerResponse === 'None') {
        await this.lcuRequest('/lol-matchmaking/v1/ready-check/accept', 'POST');
        return { accepted: true };
      }
      return { accepted: false };
    } catch (e) {
      return { accepted: false };
    }
  }

  getSummonerSpellIcon(spellKey) {
    if (!spellKey) return '';
    return `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/spell/${spellKey}.png`;
  }

  extractSummonerSpells(rawSpells = {}, ownedItems = [], runes = null) {
    const hasLucidity = (Array.isArray(ownedItems) ? ownedItems : []).some(
      (it) => Number(it?.itemID || it?.id) === 3158
    );
    const hasCosmicInsight = Boolean(
      runes &&
        Array.isArray(runes.generalRunes) &&
        runes.generalRunes.some((r) => Number(r?.id) === 8347)
    );
    const haste = (hasLucidity ? 10 : 0) + (hasCosmicInsight ? 18 : 0);
    const cdMult = 100 / (100 + haste);

    const mapOne = (sp) => {
      const meta =
        runeRecommender.getSpellByRawName(sp?.rawDisplayName) ||
        runeRecommender.getSpellByRawName(sp?.displayName);
      if (!meta) return null;
      return {
        id: meta.id,
        key: meta.key,
        name: meta.name,
        baseCooldown: meta.cooldown,
        effectiveCdSec: Math.round(meta.cooldown * cdMult),
        icon: this.getSummonerSpellIcon(meta.key),
        hasHaste: haste > 0
      };
    };

    return [mapOne(rawSpells.summonerSpellOne), mapOne(rawSpells.summonerSpellTwo)].filter(Boolean);
  }

  resolveChampionDDragonId(championName) {
    const raw = String(championName || '').trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    if (this.championNameToId && this.championNameToId[lower]) {
      return this.championNameToId[lower];
    }
    const stripped = lower.replace(/[^a-z0-9]/g, '');
    if (stripped === 'wukong') return 'MonkeyKing';
    if (this.championMap) {
      for (const info of Object.values(this.championMap)) {
        if (!info || !info.id) continue;
        if (String(info.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === stripped) {
          return info.id;
        }
        if (String(info.id).toLowerCase() === stripped) {
          return info.id;
        }
      }
    }
    return raw.replace(/[^a-zA-Z0-9]/g, '');
  }

  ensureChampionUltimateLoaded(championName) {
    if (!this.latestDDragonVersion || typeof this.fetchJson !== 'function') return;
    const champId = this.resolveChampionDDragonId(championName);
    if (!champId) return;
    if (!this.championUltCache) this.championUltCache = {};
    if (!this._champUltInFlight) this._champUltInFlight = new Set();
    if (this.championUltCache[champId] || this._champUltInFlight.has(champId)) return;

    this._champUltInFlight.add(champId);
    const url = `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/data/en_US/champion/${encodeURIComponent(champId)}.json`;
    Promise.resolve()
      .then(() => this.fetchJson(url, { timeout: 6000 }))
      .then((doc) => {
        const entry = doc?.data?.[champId] || (doc?.data ? Object.values(doc.data)[0] : null);
        const rSpell = Array.isArray(entry?.spells) ? entry.spells[3] : null;
        const rawCds = Array.isArray(rSpell?.cooldown) ? rSpell.cooldown.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0) : [];
        const available = !NON_TRACKABLE_ULT_IDS.has(champId.toLowerCase()) && (!rawCds.length || rawCds[0] > 12);
        const imgFull = rSpell?.image?.full || '';
        this.championUltCache[champId] = {
          available,
          name: rSpell?.name || 'Ultimate',
          icon: imgFull ? `https://ddragon.leagueoflegends.com/cdn/${this.latestDDragonVersion}/img/spell/${imgFull}` : '',
          cooldowns: rawCds.length ? rawCds : [120, 100, 80]
        };
      })
      .catch(() => {
        // Keep uncached so next live poll can retry once online
      })
      .finally(() => {
        this._champUltInFlight.delete(champId);
      });
  }

  extractUltimateInfo(championName, level = 1, ownedItems = []) {
    const champId = this.resolveChampionDDragonId(championName);
    this.ensureChampionUltimateLoaded(championName);
    const cached = (this.championUltCache && champId && this.championUltCache[champId]) || {
      available: !NON_TRACKABLE_ULT_IDS.has(String(champId || '').toLowerCase()),
      name: 'Ultimate',
      icon: '',
      cooldowns: [120, 100, 80]
    };

    if (!cached.available) {
      return {
        available: false,
        unlocked: false,
        rank: 0,
        name: cached.name || 'Ultimate',
        shortName: 'R',
        icon: cached.icon || '',
        baseCooldown: 0,
        effectiveCdSec: 0,
        abilityHaste: 0,
        ultimateHaste: 0,
        hasHaste: false
      };
    }

    const lvl = Number(level) || 1;
    const unlocked = lvl >= 6;
    const rank = lvl >= 16 ? 3 : lvl >= 11 ? 2 : lvl >= 6 ? 1 : 0;
    const cds = Array.isArray(cached.cooldowns) && cached.cooldowns.length ? cached.cooldowns : [120, 100, 80];
    const baseCooldown = cds[Math.min(Math.max(0, (rank || 1) - 1), cds.length - 1)] || 100;

    let abilityHaste = 0;
    let ultimateHaste = 0;
    const seenUltHasteIds = new Set();
    const ahMap = this.itemAbilityHasteMap || {};
    for (const it of Array.isArray(ownedItems) ? ownedItems : []) {
      const id = Number(it?.itemID || it?.id);
      if (!id) continue;
      if (ahMap[id]) {
        abilityHaste += Number(ahMap[id]) || 0;
      }
      if (ULTIMATE_HASTE_ITEMS[id] && !seenUltHasteIds.has(id)) {
        seenUltHasteIds.add(id);
        ultimateHaste += ULTIMATE_HASTE_ITEMS[id];
      }
    }

    const totalHaste = abilityHaste + ultimateHaste;
    const effectiveCdSec = Math.max(10, Math.round(baseCooldown * (100 / (100 + totalHaste))));
    return {
      available: true,
      unlocked,
      rank,
      name: cached.name || 'Ultimate',
      shortName: 'R',
      icon: cached.icon || '',
      baseCooldown,
      effectiveCdSec,
      abilityHaste,
      ultimateHaste,
      hasHaste: totalHaste > 0
    };
  }

  /**
   * Non-blocking cached scouting of all 10 players (Allies & Enemies) during InProgress
   */
  ensureLiveScouting(allPlayers = []) {
    if (!Array.isArray(allPlayers) || allPlayers.length === 0) return;
    const key = allPlayers
      .map((p) => String(p.riotId || p.summonerName || p.championName || '').toLowerCase())
      .sort()
      .join('|');
    const now = Date.now();
    if (
      this._liveScoutingCache &&
      this._liveScoutingCache.key === key &&
      (this._liveScoutingCache.running || now - this._liveScoutingCache.ts < 45 * 60 * 1000)
    ) {
      return;
    }

    this._liveScoutingCache = { key, ts: now, byName: {}, running: true };
    (async () => {
      try {
        const session = await this.lcuRequest('/lol-gameflow/v1/session').catch(() => null);
        const rawTeam = [
          ...(session?.gameData?.teamOne || []),
          ...(session?.gameData?.teamTwo || [])
        ];
        const byName = {};
        const targets = rawTeam.slice(0, 10);
        for (const member of targets) {
          const puuid = member.puuid;
          const sName = member.riotId || member.summonerName || '';
          const champId = member.championId || 0;
          if (!puuid) continue;
          try {
            const analysis = await this.analyzePlayerByPuuid(puuid, sName, member.selectedPosition, champId);
            const normKeys = [
              String(sName).toLowerCase(),
              String(sName).toLowerCase().split('#')[0],
              String(analysis.champion?.name || '').toLowerCase()
            ].filter(Boolean);
            const compact = {
              rank: analysis.rank,
              tier: analysis.tier,
              lp: analysis.lp,
              winrate: analysis.winrate,
              wins: analysis.wins,
              losses: analysis.losses,
              kdaRatio: analysis.kdaRatio,
              tags: analysis.tags.slice(0, 2)
            };
            for (const nk of normKeys) {
              if (!byName[nk]) byName[nk] = compact;
            }
          } catch (_e) {}
        }
        if (this._liveScoutingCache && this._liveScoutingCache.key === key) {
          this._liveScoutingCache.byName = byName;
          this._liveScoutingCache.ts = Date.now();
          this._liveScoutingCache.running = false;
        }
      } catch (_err) {
        if (this._liveScoutingCache && this._liveScoutingCache.key === key) {
          this._liveScoutingCache.running = false;
        }
      }
    })();
  }

  /**
   * Polls Champ Select session and builds team analysis + Rune/Spell/Counter presets
   */
  async getChampSelectData() {
    const session = await this.lcuRequest('/lol-champ-select/v1/session');
    const myTeam = session.myTeam || [];
    const theirTeam = session.theirTeam || [];
    const localCellId = session.localPlayerCellId;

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
        const analysis = await this.analyzePlayerByPuuid(
          member.puuid,
          summonerName,
          member.assignedPosition,
          champId
        );
        return { ...analysis, isMe: member.cellId === localCellId, championId: champId };
      })
    );

    const localMember = myTeam.find((m) => m.cellId === localCellId) || null;
    const myChampId = localMember ? (localMember.championId || localMember.championPickIntent || 0) : 0;
    const myChampInfo = this.getChampionInfo(myChampId);
    const myPosition = draftAdvisor.normalizeRole(localMember?.assignedPosition || 'MIDDLE');
    const myChampName = myChampId > 0 && myChampInfo.name !== 'Selecting...' ? myChampInfo.name : '';

    const validChampName = (cid) => {
      const n = cid > 0 ? this.getChampionInfo(cid).name : '';
      return n && n !== 'Selecting...' && !n.startsWith('Champion #') ? n : '';
    };

    const allyLobbyChamps = Array.from(
      new Set(
        myTeam
          .filter((m) => m.cellId !== localCellId)
          .map((m) => validChampName(m.championId || m.championPickIntent || 0))
          .filter(Boolean)
      )
    );

    const enemyTeamChamps = Array.from(
      new Set(
        theirTeam
          .map((m) => validChampName(m.championId || m.championPickIntent || 0))
          .filter(Boolean)
      )
    );

    const banIds = new Set();
    for (const id of [...(session.bans?.myTeamBans || []), ...(session.bans?.theirTeamBans || [])]) {
      if (id && id > 0) banIds.add(Number(id));
    }
    for (const actionGroup of session.actions || []) {
      if (!Array.isArray(actionGroup)) continue;
      for (const act of actionGroup) {
        if (act && act.type === 'ban' && act.completed && act.championId > 0) {
          banIds.add(Number(act.championId));
        }
      }
    }
    const bannedChamps = Array.from(
      new Set(Array.from(banIds).map(validChampName).filter(Boolean))
    );

    const draftByRole = draftAdvisor.recommendDraftPicksForAllRoles({
      allyChamps: allyLobbyChamps,
      enemyChamps: enemyTeamChamps,
      bannedChamps,
      ddragonVersion: this.latestDDragonVersion
    });
    const draftRecommendations = draftByRole[myPosition] || draftByRole.MIDDLE;

    let myBuildPreset = myChampName
      ? runeRecommender.getChampionBuildPreset(myChampName, myPosition)
      : null;
    let lolalyticsBuild = null;
    if (myChampName) {
      this.lolalytics.ensureBuild(myChampName, myPosition);
      lolalyticsBuild = this.lolalytics.getCachedBuild(myChampName, myPosition);
      if (lolalyticsBuild && myBuildPreset) {
        const mergedSpells =
          Array.isArray(lolalyticsBuild.spells) && lolalyticsBuild.spells.length === 2
            ? lolalyticsBuild.spells
            : myBuildPreset.spells;
        const mergedSpellNames =
          Array.isArray(lolalyticsBuild.spells) && lolalyticsBuild.spells.length === 2
            ? lolalyticsBuild.spells.map((sid) => runeRecommender.SUMMONER_SPELLS?.[sid]?.name || String(sid))
            : myBuildPreset.spellNames;
        myBuildPreset = {
          ...myBuildPreset,
          source: 'Lolalytics',
          patch: lolalyticsBuild.patch || '',
          tier: lolalyticsBuild.tier || '',
          winrate: lolalyticsBuild.winrate ?? null,
          runeWinrate: lolalyticsBuild.runes?.winrate ?? null,
          skillOrder: lolalyticsBuild.skillOrder || myBuildPreset.skillOrder,
          spells: mergedSpells,
          spellNames: mergedSpellNames,
          ...(lolalyticsBuild.runes?.runePage
            ? {
                runePage: lolalyticsBuild.runes.runePage,
                keystoneName: lolalyticsBuild.runes.keystoneName || myBuildPreset.keystoneName,
                summary: lolalyticsBuild.runes.summary || myBuildPreset.summary,
                perkPreview: lolalyticsBuild.runes.perkPreview || ''
              }
            : {})
        };
      }
    }
    const counterAdvice = myChampName
      ? runeRecommender.getCounterAndBanAdvice({
          myChampName,
          myRole: myPosition,
          enemyTeamChamps
        })
      : null;

    return {
      phase: 'ChampSelect',
      sessionKey: `${session.gameId || 'cs'}_${myChampId}_${localCellId ?? 0}`,
      myPosition,
      allyLobbyChamps,
      bannedChamps,
      draftRecommendations,
      draftByRole,
      myChampion: myChampName ? { ...myChampInfo, position: myPosition } : null,
      myBuildPreset,
      lolalyticsBuild,
      counterAdvice,
      enemyTeamChamps,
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
    const objectives = this.calculateObjectiveTimers(events, gameTime, allPlayers);

    // Trigger non-blocking cached scouting for all 10 players (allies + enemies)
    this.ensureLiveScouting(allPlayers);
    const scoutMap = this._liveScoutingCache?.byName || {};

    // Format both teams for Live Scoreboard / Scouting + Summoner Spells
    const orderTeam = allPlayers.filter((p) => p.team === 'ORDER').map((p) => this.formatLivePlayer(p, minutes, scoutMap));
    const chaosTeam = allPlayers.filter((p) => p.team === 'CHAOS').map((p) => this.formatLivePlayer(p, minutes, scoutMap));

    const myTeamKey = me.team === 'CHAOS' ? 'CHAOS' : 'ORDER';
    const enemyTeam = myTeamKey === 'ORDER' ? chaosTeam : orderTeam;
    const currentGold = Math.round(activePlayer.currentGold || 0);
    const ownedItems = Array.isArray(me.items) ? me.items : [];

    const champStatsClean = activePlayer.championStats
      ? {
          abilityPower: Math.round(activePlayer.championStats.abilityPower || 0),
          attackDamage: Math.round(activePlayer.championStats.attackDamage || 0),
          attackRange: Math.round(activePlayer.championStats.attackRange || 0),
          critChance: Number((activePlayer.championStats.critChance || 0).toFixed(2)),
          maxHealth: Math.round(activePlayer.championStats.maxHealth || 0),
          armor: Math.round(activePlayer.championStats.armor || 0),
          attackSpeed: Number((activePlayer.championStats.attackSpeed || 0).toFixed(2)),
          abilityHaste: Math.round(activePlayer.championStats.abilityHaste || 0),
          moveSpeed: Math.round(activePlayer.championStats.moveSpeed || 335)
        }
      : null;

    const myLiveChamp = me.championName || 'Ahri';
    const rawLivePos = String(me.position || '').toUpperCase();
    const myLivePos = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(rawLivePos) ? rawLivePos : '';
    this.lolalytics.ensureBuild(myLiveChamp, myLivePos);
    const lolaLiveBuild = this.lolalytics.getCachedBuild(myLiveChamp, myLivePos);
    const customOverride = this.customBuildProvider ? this.customBuildProvider(myLiveChamp) : null;
    const buildAnalysis = this.buildAdvisor.generateRecommendations({
      championName: myLiveChamp,
      position: myLivePos,
      currentGold,
      ownedItems,
      enemyTeam,
      externalBuild: customOverride || lolaLiveBuild,
      liveStats: champStatsClean
    });

    const liveStackPace = stackTracker.computeLiveStackPace({
      championName: me.championName || '',
      gameTimeSec: gameTime,
      cs: scores.creepScore || 0,
      kills: scores.kills || 0,
      assists: scores.assists || 0,
      gold: currentGold,
      championStats: champStatsClean
    });

    const myPos = String(me.position || '').toUpperCase();
    const laneOpponent = myPos && myPos !== 'NONE'
      ? enemyTeam.find((e) => String(e.position || '').toUpperCase() === myPos) || null
      : null;
    const laneDiff = laneOpponent
      ? {
          opponentChamp: laneOpponent.championName,
          csDiff: (scores.creepScore || 0) - (laneOpponent.cs || 0),
          levelDiff: (activePlayer.level || me.level || 1) - (laneOpponent.level || 1),
          killDiff: (scores.kills || 0) - (laneOpponent.kills || 0)
        }
      : null;

    const myItemsRaw = Array.isArray(me.items) ? me.items : [];
    const hasControlWard = myItemsRaw.some((it) => Number(it?.itemID || it?.id) === 2055);
    const hasSupportItem = myItemsRaw.some((it) => {
      const id = Number(it?.itemID || it?.id) || 0;
      return id >= 3850 && id <= 3877;
    });
    const mySpells = this.extractSummonerSpells(me.summonerSpells || {}, myItemsRaw, me.runes || null);
    const hasTeleport = mySpells.some((sp) => sp.name === 'Teleport');
    const liveMoveSpeed = Math.round(activePlayer.championStats?.moveSpeed || 335);
    const activePlayerObj = {
      name: me.riotId || me.summonerName || activeName || 'Summoner',
      championName: me.championName || 'Champion',
      position: me.position || 'MIDDLE',
      level: activePlayer.level || me.level || 1,
      currentGold,
      moveSpeed: liveMoveSpeed,
      hasTeleport,
      isDead: Boolean(me.isDead),
      respawnTimer: Math.ceil(me.respawnTimer || 0),
      hasControlWard,
      hasSupportItem,
      kills: scores.kills,
      deaths: scores.deaths,
      assists: scores.assists,
      kdaRatio,
      creepScore: scores.creepScore,
      csPerMin,
      wardScore: Number((scores.wardScore || 0).toFixed(1)),
      championStats: champStatsClean
    };
    const wardBaseAlert = objectiveNotifier.computeObjectiveWardAlert({
      gameTime,
      gameMode: allData?.gameData?.gameMode || 'CLASSIC',
      objectives,
      activePlayer: activePlayerObj
    });
    const waveData = waveTimer.computeWaveTimer({
      gameTime,
      gameMode: allData?.gameData?.gameMode || 'CLASSIC',
      events,
      position: me.position || 'MIDDLE',
      currentGold,
      isDead: Boolean(me.isDead),
      moveSpeed: liveMoveSpeed,
      hasTeleport
    });
    const macroData = macroCoach.computeLiveMacroState({
      gameTime,
      gameMode: allData?.gameData?.gameMode || 'CLASSIC',
      myTeamKey,
      teams: { ORDER: orderTeam, CHAOS: chaosTeam },
      activePlayer: {
        ...activePlayerObj,
        items: this.buildAdvisor.normalizePlayerInventory(myItemsRaw).ownedList
      },
      objectives,
      waveTimer: waveData,
      events
    });

    return {
      phase: 'InProgress',
      gameTime,
      gameMode: allData?.gameData?.gameMode || 'CLASSIC',
      myTeamKey,
      liveStackPace,
      laneDiff,
      wardBaseAlert,
      waveTimer: waveData,
      macroCoach: macroData,
      activePlayer: activePlayerObj,
      buildAnalysis,
      objectives,
      teams: {
        ORDER: orderTeam,
        CHAOS: chaosTeam
      }
    };
  }

  formatLivePlayer(p, minutes, scoutMap = {}) {
    const s = p.scores || {};
    const rawItems = Array.isArray(p.items) ? p.items : [];
    const inv = this.buildAdvisor.normalizePlayerInventory(rawItems);
    const nameStr = p.riotId || p.summonerName || '';
    const scout =
      scoutMap[nameStr.toLowerCase()] ||
      scoutMap[nameStr.toLowerCase().split('#')[0]] ||
      scoutMap[String(p.championName || '').toLowerCase()] ||
      null;
    const summonerSpells = this.extractSummonerSpells(p.summonerSpells || {}, rawItems, p.runes || null);
    const ultimate = this.extractUltimateInfo(p.championName, p.level || 1, rawItems);
    return {
      name: nameStr,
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
      trinket: inv.trinket,
      summonerSpells,
      ultimate,
      scouting: scout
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
          if (cInfo.name && cInfo.name !== 'Selecting...') {
            this.ensureChampionUltimateLoaded(cInfo.name);
          }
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

    const realPos = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(String(myPosition || '').toUpperCase())
      ? String(myPosition).toUpperCase()
      : '';
    let lolaFallbackBuild = null;
    if (myChampName && myChampName !== 'Champion') {
      this.lolalytics.ensureBuild(myChampName, realPos);
      lolaFallbackBuild = this.lolalytics.getCachedBuild(myChampName, realPos);
    }

    const buildAnalysis = this.buildAdvisor.generateRecommendations({
      championName: myChampName,
      position: realPos,
      currentGold: 500,
      ownedItems: [],
      enemyTeam: chaosTeam,
      externalBuild: lolaFallbackBuild
    });

    return {
      phase: 'InProgress',
      gameTime: 0,
      gameMode: 'CLASSIC',
      activePlayer: {
        name: 'In Match (Syncing...)',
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

  calculateObjectiveTimers(events, gameTime, allPlayers = []) {
    // Dragon: spawns at 5:00 (300s), respawns 5:00 (300s) after kill
    // Voidgrubs (Horde): spawns at 6:00 (360s), respawns 4:00 (240s) once, despawns at 13:45 (825s)
    // Rift Herald: spawns at 14:00 (840s), despawns at 19:45 (1185s)
    // Baron: spawns at 20:00 (1200s), respawns 6:00 (360s) after kill
    const playerTeamMap = {};
    for (const p of Array.isArray(allPlayers) ? allPlayers : []) {
      if (!p) continue;
      const team = p.team === 'CHAOS' ? 'CHAOS' : p.team === 'ORDER' ? 'ORDER' : null;
      if (!team) continue;
      const candidates = [p.riotId, p.summonerName, p.riotIdGameName];
      for (const raw of candidates) {
        const lower = String(raw || '').trim().toLowerCase();
        if (!lower) continue;
        playerTeamMap[lower] = team;
        const base = lower.split('#')[0].trim();
        if (base) playerTeamMap[base] = team;
      }
    }

    let lastDragonKill = null;
    let dragonKillsOrder = 0;
    let dragonKillsChaos = 0;
    let lastBaronKill = null;
    let lastHeraldKill = null;
    let lastHordeKill = null;

    for (const ev of Array.isArray(events) ? events : []) {
      if (ev.EventName === 'DragonKill') {
        lastDragonKill = ev.EventTime;
        const isElder = String(ev.DragonType || '').toLowerCase() === 'elder';
        if (!isElder) {
          const killer = String(ev.KillerName || '').trim().toLowerCase();
          const killerTeam = playerTeamMap[killer] || playerTeamMap[killer.split('#')[0].trim()] || null;
          if (killerTeam === 'ORDER') dragonKillsOrder++;
          else if (killerTeam === 'CHAOS') dragonKillsChaos++;
        }
      } else if (ev.EventName === 'BaronKill') {
        lastBaronKill = ev.EventTime;
      } else if (ev.EventName === 'HeraldKill') {
        lastHeraldKill = ev.EventTime;
      } else if (ev.EventName === 'HordeKill') {
        lastHordeKill = ev.EventTime;
      }
    }

    const soulClaimedBy = dragonKillsOrder >= 4 ? 'ORDER' : (dragonKillsChaos >= 4 ? 'CHAOS' : null);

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
      topPit: pitObj,
      dragonKills: {
        ORDER: dragonKillsOrder,
        CHAOS: dragonKillsChaos
      },
      soulPoint: {
        ORDER: dragonKillsOrder === 3 && dragonKillsChaos < 4,
        CHAOS: dragonKillsChaos === 3 && dragonKillsOrder < 4,
        soulClaimedBy
      }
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
    if (!gameId) return { state: 'unknown', label: 'Unknown' };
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
          label: 'Ready to download'
        };
      }
    }
  }

  mapReplayStateLabel(state) {
    const map = {
      checking: 'Checking replay...',
      found: 'Download available',
      downloading: 'Downloading replay (.rofl)...',
      watch: 'Ready to watch',
      incompatible: 'Old patch (Incompatible)',
      missingOrExpired: 'Replay expired',
      lost: 'Unavailable',
      error: 'Error loading'
    };
    return map[state] || state;
  }

  /**
   * Triggers Riot's native .rofl replay download via LCU (no screen recording needed!)
   */
  async downloadReplay(gameId) {
    if (!gameId) throw new Error('No game ID provided');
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
      throw new Error(`game.cfg not found at ${gameCfg}`);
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
      throw new Error('LeagueofLegends 3D engine not found at /Applications/League of Legends.app.');
    }
    if (!roflPath || !fs.existsSync(roflPath)) {
      throw new Error('Local .rofl file not found.');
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
    if (!gameId) throw new Error('No local .rofl file and no game ID provided');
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
        error: 'Replay API inactive (launch the replay first and enable EnableReplayApi=1 in game.cfg if needed)'
      };
    }
  }

  timelineHasWardEvents(timelineData) {
    if (!timelineData || !Array.isArray(timelineData.frames)) return false;
    for (const f of timelineData.frames) {
      for (const ev of f.events || []) {
        if (ev && ev.type === 'WARD_PLACED') return true;
      }
    }
    return false;
  }

  async upgradeTimelineViaMatchV5(gameId, gameDetails, timelineData, account = null, riotApiKey = '', existingMatch = null) {
    if (this.timelineHasWardEvents(timelineData)) {
      return { timelineData, timelineSource: 'lcu', timelineUpgradeError: null };
    }
    if (!riotApiKey) {
      return { timelineData, timelineSource: 'lcu', timelineUpgradeError: null };
    }
    const platform = String(account?.region || gameDetails?.platformId || 'EUW1').toUpperCase();
    const regional = this.getRegionalRouting(platform);
    const matchId = existingMatch?.matchId || `${platform}_${gameId}`;
    const url = `https://${regional}.api.riotgames.com/lol/match/v5/matches/${matchId}/timeline`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const tlDoc = await this.fetchJson(url, { headers: { 'X-Riot-Token': riotApiKey }, timeout: 12000 });
        if (tlDoc?.info?.frames?.length > 0) {
          return { timelineData: tlDoc.info, timelineSource: 'match-v5', timelineUpgradeError: null };
        }
        return { timelineData, timelineSource: 'lcu', timelineUpgradeError: 'empty_match_v5_timeline' };
      } catch (err) {
        const status = Number(err?.statusCode) || 0;
        const msg = String(err?.message || '');
        if (status === 429 || /\b429\b/.test(msg)) {
          if (attempt === 0) {
            const waitSec = Math.min(6, Math.max(2, Number(err?.retryAfterSec) || 2));
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            continue;
          }
          return { timelineData, timelineSource: 'lcu', timelineUpgradeError: 'riot_rate_limited' };
        }
        const isInvalidKey = status === 401 || status === 403 || /\b(401|403)\b|unauthorized|forbidden/i.test(msg);
        return {
          timelineData,
          timelineSource: 'lcu',
          timelineUpgradeError: isInvalidKey ? 'riot_key_invalid' : (msg || 'match_v5_error')
        };
      }
    }
    return { timelineData, timelineSource: 'lcu', timelineUpgradeError: 'riot_rate_limited' };
  }

  hasSupportItemInList(items = []) {
    return (Array.isArray(items) ? items : []).some((it) => {
      const id = Number(typeof it === 'object' ? it?.id || it?.itemID : it) || 0;
      return id >= 3850 && id <= 3877;
    });
  }

  /**
   * Builds a full Porofessor-style Post-Game Analysis for a specific gameId (or latest match)
   */
  async getPostGameAnalysis(targetGameId = null, riotApiKey = '') {
    const recentMatches = await this.getRecentMatches(8);
    if (recentMatches.length === 0) {
      throw new Error('No recent matches found in match history');
    }

    const selectedGameId = targetGameId || recentMatches[0].gameId;
    const currentSummoner = await this.lcuRequest('/lol-summoner/v1/current-summoner').catch(() => null);
    const myPuuid = currentSummoner?.puuid || null;
    const mySummonerId = currentSummoner?.summonerId || null;

    // Fetch full match details + timeline + replay status in parallel
    let [gameDetails, timelineData, replayStatus, replayPlayback] = await Promise.all([
      this.lcuRequest(`/lol-match-history/v1/games/${selectedGameId}`),
      this.lcuRequest(`/lol-match-history/v1/game-timelines/${selectedGameId}`).catch(() => null),
      this.getReplayStatus(selectedGameId),
      this.getReplayPlaybackState()
    ]);

    const upgraded = await this.upgradeTimelineViaMatchV5(
      selectedGameId,
      gameDetails,
      timelineData,
      null,
      riotApiKey,
      null
    );
    timelineData = upgraded.timelineData;
    const timelineSource = upgraded.timelineSource;
    const timelineUpgradeError = upgraded.timelineUpgradeError;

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
        role: this.normalizeRole(p, gameDetails.gameMode, gameDetails.queueId, durationSec),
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

    // Extract Key Moments, 2D Minimap Replay Frames & Per-Ward Placement Analysis from Timeline
    const keyMoments = this.extractKeyMoments(timelineData, myParticipantId, allFormatted);
    const replayFrames = this.extractReplayFrames(timelineData, allFormatted, durationSec);
    const wardAnalysis = wardAnalyzer.analyzeMatchWards({
      timelineData,
      myParticipantId,
      myTeamId: me.teamId,
      myRole: me.role,
      gameMode: gameDetails.gameMode,
      queueId: gameDetails.queueId,
      durationSec,
      ddragonVersion: this.latestDDragonVersion,
      hasSupportItem: this.hasSupportItemInList(me.items),
      championName: me.champion?.name || '',
      wardsPlacedStat: me.wardsPlaced || 0,
      timelineSource,
      hasRiotApiKey: Boolean(riotApiKey),
      timelineUpgradeError
    });

    // Compute Grade & Coaching Insights
    const { grade, insights } = this.computePostGameInsights(me, keyMoments, mins);
    const qMeta = this.getQueueMeta(gameDetails.queueId, gameDetails.gameMode);

    return {
      phase: 'PostGame',
      gameId: selectedGameId,
      gameDuration: durationSec,
      gameMode: gameDetails.gameMode || 'CLASSIC',
      queueId: gameDetails.queueId || 0,
      queueCategory: qMeta.category,
      queueLabel: qMeta.label,
      win: me.win,
      grade,
      me,
      insights,
      keyMoments,
      replayFrames,
      wardAnalysis,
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
      queueId: 0,
      queueCategory: 'OTHER',
      queueLabel: 'Offline Replay',
      win: true,
      grade: '3D',
      me: {
        name: 'Offline 3D Replay Mode',
        champion: { name: 'Local .rofl Replays', icon: '' },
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
          label: 'Works without League Client',
          detail:
            localRofls.length > 0
              ? `Found ${localRofls.length} local .rofl file(s). Click one below to launch it directly in 3D!`
              : 'No local .rofl files found in ~/Documents/League of Legends/Replays. Download a replay in the League Client first.'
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
            ? `${localRofls.length} local .rofl replay(s) ready (No client needed)`
            : 'No local .rofl files found'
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
              title: `Kill on ${victim?.champion?.name || 'Enemy'}`,
              detail: assists.length > 0 ? `With ${assists.length} assist(s)` : 'Solo kill!'
            });
          } else if (ev.victimId === myParticipantId) {
            moments.push({
              timeSec,
              jumpSec: Math.max(0, timeSec - 10),
              type: 'death',
              icon: '💀',
              title: `Died to ${killer?.champion?.name || 'Enemy'}`,
              detail: assists.length > 0 ? `Gank / Fight (${assists.length + 1} enemies)` : 'Lost 1v1 — check positioning'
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
            title: `${label} (${isAlly ? 'Your Team' : 'Enemy'})`,
            detail: killer ? `Secured by ${killer.champion?.name}` : 'Objective fight'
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
      insights.push({ type: 'positive', label: 'Strong KDA', detail: `${me.kdaRatio} KDA — clean play and minimal deaths.` });
    } else if (me.deaths >= 7) {
      score -= 10;
      insights.push({ type: 'negative', label: 'Too Many Deaths', detail: `${me.deaths} deaths — review the marked death timestamps in the replay.` });
    }

    if (me.csPerMin >= 7.5) {
      score += 10;
      insights.push({ type: 'positive', label: 'Great Farm', detail: `${me.csPerMin} CS/min (${me.cs} CS) — strong gold lead through lane.` });
    } else if (me.csPerMin < 5.5 && me.visionPerMin < 1.3) {
      score -= 8;
      insights.push({ type: 'warning', label: 'Low Farm', detail: `${me.csPerMin} CS/min — catch more side waves in mid game.` });
    }

    if (me.kp >= 60) {
      score += 6;
      insights.push({ type: 'positive', label: 'High Impact', detail: `${me.kp}% kill participation — strong presence in teamfights.` });
    } else if (me.kp < 35) {
      score -= 5;
      insights.push({ type: 'warning', label: 'Low Fight Presence', detail: `Only ${me.kp}% KP — rotate to objectives more often.` });
    }

    if (me.visionPerMin >= 1.1) {
      score += 5;
      insights.push({ type: 'positive', label: 'Good Vision', detail: `Vision score ${me.visionScore} (${me.visionPerMin}/min).` });
    } else if (mins > 15 && me.visionScore < 12) {
      score -= 5;
      insights.push({ type: 'warning', label: 'Place More Wards', detail: `Only ${me.visionScore} vision score — buy Control Wards before objectives.` });
    }

    if (me.dmgShare >= 28) {
      score += 6;
      insights.push({ type: 'positive', label: 'Team Carry', detail: `${me.dmgShare}% of total team damage (${me.damageDealt.toLocaleString()} DMG).` });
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

  hasSupportQuestItem(statsOrPart) {
    if (!statsOrPart) return false;
    const itemIds = [
      statsOrPart.item0,
      statsOrPart.item1,
      statsOrPart.item2,
      statsOrPart.item3,
      statsOrPart.item4,
      statsOrPart.item5
    ].map((id) => Number(id) || 0);
    // Support quest items: World Atlas (3865), Runic Compass (3866), Bounty of Worlds (3867),
    // Celestial Opposition (3869), Dream Maker (3870), Zaz'Zak (3871), Solstice Sleigh (3876), Bloodsong (3877) + legacy (3850-3864)
    return itemIds.some((id) => id >= 3850 && id <= 3877);
  }

  normalizeRole(part, gameMode, queueId, durationSec = 0) {
    if (queueId === 450 || gameMode === 'ARAM') return 'ARAM';

    const stats = part?.stats || part || {};
    if (this.hasSupportQuestItem(stats)) {
      return 'UTILITY';
    }

    const directPos = (part?.teamPosition || part?.individualPosition || '').toUpperCase();
    const tl = part?.timeline || {};
    const lane = (tl.lane || '').toUpperCase();
    const role = (tl.role || '').toUpperCase();
    const cs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);
    const mins = durationSec > 60 ? durationSec / 60 : 25;
    const csPerMin = cs / mins;
    const vision = Number(stats.visionScore || 0);

    if (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(directPos)) {
      // Guard against Riot mislabeling a roaming-support ADC as UTILITY when no support quest item is owned
      if (directPos === 'UTILITY' && csPerMin >= 4.2 && vision < 22) {
        return 'BOTTOM';
      }
      return directPos;
    }

    const looksLikeSupport =
      (vision >= 38 && csPerMin <= 3.8) ||
      (vision >= 22 && csPerMin <= 2.8) ||
      ((stats.wardsPlaced || 0) >= 16 && csPerMin <= 3.5);

    if (looksLikeSupport && (lane === 'BOTTOM' || lane === 'BOT' || lane === 'NONE' || !lane)) {
      return 'UTILITY';
    }

    if (lane === 'TOP') return 'TOP';
    if (lane === 'JUNGLE') return 'JUNGLE';
    if (lane === 'MIDDLE' || lane === 'MID') return 'MIDDLE';
    if (lane === 'BOTTOM' || lane === 'BOT') {
      if (role.includes('SUPPORT') || looksLikeSupport) return 'UTILITY';
      return 'BOTTOM';
    }
    if (role.includes('SUPPORT')) return 'UTILITY';

    // Heuristic fallback if Riot timeline omitted lane (e.g. short remakes/early surrenders)
    if ((stats.neutralMinionsKilled || 0) >= 25) return 'JUNGLE';
    if (looksLikeSupport) return 'UTILITY';
    return 'OTHER';
  }

  reconcileTeamRoles(teamPlayers = []) {
    if (!Array.isArray(teamPlayers) || teamPlayers.length === 0) return teamPlayers;
    const PURE_ADC_CHAMPS = new Set([
      'smolder', 'jinx', 'caitlyn', 'kaisa', 'ezreal', 'jhin', 'vayne', 'draven',
      'lucian', 'samira', 'tristana', 'kogmaw', 'xayah', 'aphelios', 'sivir',
      'zeri', 'twitch', 'varus', 'missfortune', 'kalista', 'nilah', 'corki', 'yunara'
    ]);
    const normChamp = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const playerHasSupItem = (p) => {
      if (Array.isArray(p?.items) && p.items.some((it) => {
        const id = Number(typeof it === 'object' ? it?.id || it?.itemID : it) || 0;
        return id >= 3850 && id <= 3877;
      })) {
        return true;
      }
      return Boolean(p?.rawStats && this.hasSupportQuestItem(p.rawStats));
    };
    const playerHasSmite = (p) => {
      const sp = Array.isArray(p?.spells) ? p.spells : [];
      if (sp.some((s) => Number(s?.id) === 11 || String(s?.name || '').toLowerCase().includes('smite'))) {
        return true;
      }
      return Number(p?.rawStats?.neutralMinionsKilled || 0) >= 25;
    };

    const meta = teamPlayers.map((p) => ({
      p,
      hasSupItem: playerHasSupItem(p),
      hasSmite: playerHasSmite(p)
    }));

    // Lock unambiguous Support-item and Smite holders first
    for (const m of meta) {
      if (m.hasSupItem) m.p.role = 'UTILITY';
      else if (m.hasSmite && m.p.role !== 'JUNGLE') m.p.role = 'JUNGLE';
    }

    const teamHasSupItem = meta.some((m) => m.hasSupItem);
    const takenNonSup = new Set(
      meta.filter((m) => !m.hasSupItem && ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM'].includes(m.p.role)).map((m) => m.p.role)
    );

    for (const m of meta) {
      if (m.hasSupItem || m.p.role !== 'UTILITY') continue;
      const csPerMin = Number(m.p.csPerMin || 0);
      const vision = Number(m.p.visionScore || 0);
      const isPureAdc = PURE_ADC_CHAMPS.has(normChamp(m.p.championName));
      const shouldReassign =
        teamHasSupItem ||
        csPerMin >= 3.8 ||
        (vision < 16 && csPerMin >= 2.8) ||
        (isPureAdc && csPerMin >= 2.5);

      if (!shouldReassign) continue;

      if (!takenNonSup.has('BOTTOM') || isPureAdc) {
        m.p.role = 'BOTTOM';
        takenNonSup.add('BOTTOM');
      } else {
        const fallback = ['BOTTOM', 'MIDDLE', 'TOP', 'JUNGLE'].find((r) => !takenNonSup.has(r)) || 'BOTTOM';
        m.p.role = fallback;
        takenNonSup.add(fallback);
      }
    }

    return teamPlayers;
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
        const trinket = part.item6 > 0 ? { id: part.item6, icon: this.getItemIcon(part.item6) } : null;
        const spells = this.extractParticipantSpells(part);
        const runes = this.extractParticipantRunes(part);

        return {
          gameId: info.gameId || doc.metadata?.matchId,
          matchId: doc.metadata?.matchId || null,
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
          items,
          trinket,
          spells,
          runes,
          ...this.extractExtendedStats(part, durationSec, part.championName || champ.name)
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
      throw new Error(`Could not find account "${account.riotId}" via the local League Client (is LoL open?).`);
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
      const trinket = stats.item6 > 0 ? { id: stats.item6, icon: this.getItemIcon(stats.item6) } : null;
      const spells = this.extractParticipantSpells(part);
      const runes = this.extractParticipantRunes(part);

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
        items,
        trinket,
        spells,
        runes,
        ...this.extractExtendedStats(stats, durationSec, champ.name)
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
    const rankedMatches = (base.matches || []).filter((m) => isRankedQueueMatch(m));
    const total = rankedMatches.length;
    let wins = 0, kills = 0, deaths = 0, assists = 0, csPerMinSum = 0, visionSum = 0;
    let streak = 0;
    let streakWin = null;
    const champMap = {};
    const roleCounts = {};

    for (const m of rankedMatches) {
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

  extractExtendedStats(s = {}, durationSec = 1, championName = '') {
    const mins = Math.max(1, (Number(durationSec) || 1) / 60);
    const minionCs = Number(s.totalMinionsKilled) || 0;
    const jungleCs = Number(s.neutralMinionsKilled) || 0;
    const cs = minionCs + jungleCs;
    const dmg = Number(s.totalDamageDealtToChampions) || 0;
    const gold = Number(s.goldEarned) || 0;
    const isStackChamp = stackTracker.isStackChampion(championName);
    const extra = {
      minionCs,
      jungleCs,
      physicalDamageDealtToChampions: Number(s.physicalDamageDealtToChampions) || 0,
      magicDamageDealtToChampions: Number(s.magicDamageDealtToChampions) || 0,
      trueDamageDealtToChampions: Number(s.trueDamageDealtToChampions) || 0,
      totalDamageTaken: Number(s.totalDamageTaken) || 0,
      damageSelfMitigated: Number(s.damageSelfMitigated) || 0,
      totalHeal: Number(s.totalHeal) || 0,
      totalDamageShieldedOnTeammates: Number(s.totalDamageShieldedOnTeammates) || 0,
      damageDealtToTurrets: Number(s.damageDealtToTurrets) || 0,
      damageDealtToObjectives: Number(s.damageDealtToObjectives) || 0,
      largestCriticalStrike: Number(s.largestCriticalStrike) || 0,
      largestMultiKill: Number(s.largestMultiKill) || 0,
      largestKillingSpree: Number(s.largestKillingSpree) || 0,
      wardsPlaced: Number(s.wardsPlaced) || 0,
      wardsKilled: Number(s.wardsKilled) || 0,
      visionWardsBoughtInGame: Number(s.visionWardsBoughtInGame) || 0,
      timeCCingOthers: Number(s.timeCCingOthers) || 0,
      totalTimeSpentDead: Number(s.totalTimeSpentDead) || 0,
      turretKills: Number(s.turretKills) || 0,
      inhibitorKills: Number(s.inhibitorKills) || 0,
      firstBloodKill: Boolean(s.firstBloodKill),
      doubleKills: Number(s.doubleKills) || 0,
      tripleKills: Number(s.tripleKills) || 0,
      quadraKills: Number(s.quadraKills) || 0,
      pentaKills: Number(s.pentaKills) || 0,
      dpm: Math.round(dmg / mins),
      gpm: Math.round(gold / mins),
      dmgPerGold: gold > 0 ? Number((dmg / gold).toFixed(2)) : 0,
      isStackChampion: isStackChamp
    };
    if (isStackChamp) {
      extra.stackSummary = stackTracker.computeStackTimeline({
        championName,
        durationSec,
        fallbackStats: {
          cs,
          minionCs,
          jungleCs,
          kills: Number(s.kills) || 0,
          assists: Number(s.assists) || 0,
          goldEarned: gold
        }
      });
    }
    return extra;
  }

  extractParticipantRunes(p = {}) {
    if (!p || typeof p !== 'object') return null;
    const s = p.stats || p;
    // Match-V5 shape
    if (p.perks && Array.isArray(p.perks.styles)) {
      const primary = p.perks.styles.find((st) => st.description === 'primaryStyle') || p.perks.styles[0];
      const sub = p.perks.styles.find((st) => st.description === 'subStyle') || p.perks.styles[1];
      const pIds = (primary?.selections || []).map((sel) => Number(sel.perk)).filter(Boolean);
      const sIds = (sub?.selections || []).map((sel) => Number(sel.perk)).filter(Boolean);
      const sp = p.perks.statPerks || {};
      const statPerks = [Number(sp.offense) || 0, Number(sp.flex) || 0, Number(sp.defense) || 0];
      if (primary?.style) {
        return {
          primaryStyleId: Number(primary.style),
          subStyleId: Number(sub?.style) || 0,
          perks: [...pIds.slice(0, 4), ...sIds.slice(0, 2)],
          statPerks
        };
      }
    }
    // LCU shape
    const primaryStyleId = Number(s.perkPrimaryStyle || p.perkPrimaryStyle) || 0;
    const subStyleId = Number(s.perkSubStyle || p.perkSubStyle) || 0;
    const perks = [s.perk0, s.perk1, s.perk2, s.perk3, s.perk4, s.perk5]
      .map((v) => Number(v) || 0)
      .filter((v) => v > 0);
    const statPerks = [
      Number(s.statPerk0) || 0,
      Number(s.statPerk1) || 0,
      Number(s.statPerk2) || 0
    ];
    if (!primaryStyleId && perks.length === 0) return null;
    return { primaryStyleId, subStyleId, perks, statPerks };
  }

  extractParticipantSpells(p = {}) {
    if (!p || typeof p !== 'object') return [];
    const ids = [p.spell1Id ?? p.summoner1Id, p.spell2Id ?? p.summoner2Id].filter((v) => Number(v) > 0);
    return ids.map((id) => {
      const meta = runeRecommender.getSpellById(id);
      if (meta) {
        return { id: meta.id, key: meta.key, name: meta.name, icon: this.getSummonerSpellIcon(meta.key) };
      }
      return { id: Number(id), key: 'SummonerFlash', name: `Spell ${id}`, icon: this.getSummonerSpellIcon('SummonerFlash') };
    });
  }

  computeOpScores(players = [], durationMin = 20) {
    if (!Array.isArray(players) || players.length === 0) return players;
    const mins = Math.max(1, Number(durationMin) || 20);
    const scored = players.map((p) => {
      const kda = Math.min(10, Number(p.kdaRatio) || 0);
      const kp = Math.min(100, Number(p.kp) || 0);
      const dmgShare = Math.min(50, Number(p.dmgShare) || 0);
      const csPerMin = Math.min(11, Number(p.csPerMin) || 0);
      const vsPerMin = Math.min(3.5, (Number(p.visionScore) || 0) / mins);
      const obj = Math.min(20000, Number(p.rawStats?.damageDealtToObjectives || 0));
      const supportBonus = Math.min(1.4, ((Number(p.rawStats?.totalHeal || 0) + Number(p.rawStats?.totalDamageShieldedOnTeammates || 0)) / 18000));
      const winBonus = p.win ? 0.65 : 0;

      const raw =
        1.6 +
        (kda / 10) * 2.4 +
        (kp / 100) * 1.8 +
        (dmgShare / 40) * 1.5 +
        (csPerMin / 9) * 1.1 +
        (vsPerMin / 2.2) * 0.8 +
        (obj / 20000) * 0.5 +
        supportBonus * 0.35 +
        winBonus;

      const opScore = Number(Math.max(0.5, Math.min(10.0, raw)).toFixed(1));
      return { ...p, opScore };
    });

    const ranked = [...scored].sort((a, b) => b.opScore - a.opScore || b.kdaRatio - a.kdaRatio);
    const topWinner = ranked.find((p) => p.win);
    const topLoser = ranked.find((p) => !p.win);
    const rankMap = new Map();
    ranked.forEach((p, idx) => {
      const rank = idx + 1;
      let tag = `${rank}.`;
      if (topWinner && p.participantId === topWinner.participantId) tag = 'MVP';
      else if (topLoser && p.participantId === topLoser.participantId) tag = 'ACE';
      rankMap.set(p.participantId, { opRank: rank, opTag: tag });
    });

    return scored.map((p) => {
      const meta = rankMap.get(p.participantId) || { opRank: 10, opTag: '10.' };
      return { ...p, opRank: meta.opRank, opTag: meta.opTag };
    });
  }

  /**
   * Fetches full deep match details, 10-player scoreboard, minute-by-minute timeline
   * frames, build order & stack progression for any archived match!
   */
  async fetchMatchDeepDetails(gameId, account = null, riotApiKey = '', existingMatch = null, options = {}) {
    const allowRiotTimelineUpgrade = options.allowRiotTimelineUpgrade !== false;
    let gameDetails = null;
    let timelineData = null;
    let timelineSource = 'lcu';
    let timelineUpgradeError = null;

    // 1. Prefer local LCU Match History API
    try {
      const [gd, tl] = await Promise.all([
        this.lcuRequest(`/lol-match-history/v1/games/${gameId}`),
        this.lcuRequest(`/lol-match-history/v1/game-timelines/${gameId}`).catch(() => null)
      ]);
      gameDetails = gd;
      timelineData = tl;
      // LCU timelines strip WARD_PLACED / ITEM_PURCHASED / SKILL_LEVEL_UP events.
      // Automatically upgrade via Match-V5 on user-triggered requests when a Riot API key is configured.
      if (allowRiotTimelineUpgrade) {
        const upgraded = await this.upgradeTimelineViaMatchV5(
          gameId,
          gameDetails,
          timelineData,
          account,
          riotApiKey,
          existingMatch
        );
        timelineData = upgraded.timelineData;
        timelineSource = upgraded.timelineSource;
        timelineUpgradeError = upgraded.timelineUpgradeError;
      }
    } catch (lcuErr) {
      // 2. Optional Riot Match-V5 fallback when API key is configured
      if (riotApiKey && account?.region) {
        const headers = { 'X-Riot-Token': riotApiKey };
        const regional = this.getRegionalRouting(account.region);
        const matchId = existingMatch?.matchId || `${account.region.toUpperCase()}_${gameId}`;
        const [doc, tlDoc] = await Promise.all([
          this.fetchJson(`https://${regional}.api.riotgames.com/lol/match/v5/matches/${matchId}`, { headers }),
          this.fetchJson(`https://${regional}.api.riotgames.com/lol/match/v5/matches/${matchId}/timeline`, { headers, timeout: 12000 }).catch((err) => {
            const status = Number(err?.statusCode) || 0;
            const msg = String(err?.message || '');
            if (status === 429 || /\b429\b/.test(msg)) {
              timelineUpgradeError = 'riot_rate_limited';
            } else {
              timelineUpgradeError = status === 401 || status === 403 || /\b(401|403)\b|unauthorized|forbidden/i.test(msg)
                ? 'riot_key_invalid'
                : (msg || 'match_v5_error');
            }
            return null;
          })
        ]);
        if (doc?.info) {
          timelineSource = tlDoc?.info ? 'match-v5' : 'none';
          // Adapt Match-V5 info shape into LCU-like structure for unified extraction
          gameDetails = {
            gameDuration: doc.info.gameDuration || 1,
            gameMode: doc.info.gameMode || 'CLASSIC',
            queueId: doc.info.queueId || 0,
            teams: (doc.info.teams || []).map((t) => ({
              teamId: t.teamId,
              win: Boolean(t.win) ? 'Win' : 'Fail',
              baronKills: t.objectives?.baron?.kills || 0,
              dragonKills: t.objectives?.dragon?.kills || 0,
              riftHeraldKills: t.objectives?.riftHerald?.kills || 0,
              hordeKills: t.objectives?.horde?.kills || 0,
              towerKills: t.objectives?.tower?.kills || 0,
              inhibitorKills: t.objectives?.inhibitor?.kills || 0
            })),
            participantIdentities: (doc.info.participants || []).map((p, i) => ({
              participantId: p.participantId || i + 1,
              player: {
                gameName: p.riotIdGameName || p.summonerName || '',
                tagLine: p.riotIdTagline || '',
                puuid: p.puuid
              }
            })),
            participants: (doc.info.participants || []).map((p, i) => ({
              participantId: p.participantId || i + 1,
              teamId: p.teamId,
              championId: p.championId,
              spell1Id: p.summoner1Id,
              spell2Id: p.summoner2Id,
              perks: p.perks,
              teamPosition: p.teamPosition,
              individualPosition: p.individualPosition,
              stats: p
            }))
          };
          timelineData = tlDoc?.info || null;
        }
      } else {
        throw lcuErr;
      }
    }

    if (!gameDetails || !Array.isArray(gameDetails.participants)) {
      throw new Error('Detailed match data unavailable.');
    }

    const durationSec = gameDetails.gameDuration || existingMatch?.gameDuration || 1;
    const mins = Math.max(1, durationSec / 60);
    const identities = gameDetails.participantIdentities || [];
    const participants = gameDetails.participants || [];
    const idMap = {};
    let myParticipantId = 1;
    const targetPuuid = account?.puuid || null;
    const targetChampKey = String(existingMatch?.championName || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    for (const ident of identities) {
      const pl = ident.player || {};
      idMap[ident.participantId] = {
        name: pl.gameName ? `${pl.gameName}#${pl.tagLine || ''}` : pl.summonerName || `Player ${ident.participantId}`,
        puuid: pl.puuid
      };
      if (targetPuuid && pl.puuid === targetPuuid) {
        myParticipantId = ident.participantId;
      }
    }
    if (!targetPuuid || !identities.some((i) => i.player?.puuid === targetPuuid)) {
      const byChamp = participants.find((p) => {
        const c = this.getChampionInfo(p.championId);
        return String(c.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === targetChampKey;
      });
      if (byChamp) myParticipantId = byChamp.participantId;
    }

    const teamTotals = { 100: { kills: 0, dmg: 0 }, 200: { kills: 0, dmg: 0 } };
    for (const p of participants) {
      const t = teamTotals[p.teamId] || (teamTotals[p.teamId] = { kills: 0, dmg: 0 });
      t.kills += p.stats?.kills || 0;
      t.dmg += p.stats?.totalDamageDealtToChampions || 0;
    }

    const scoreboardPlayersRaw = participants.map((p) => {
      const s = p.stats || {};
      const champ = this.getChampionInfo(p.championId);
      const ident = idMap[p.participantId] || { name: `Player ${p.participantId}` };
      const minionCs = s.totalMinionsKilled || 0;
      const jungleCs = s.neutralMinionsKilled || 0;
      const cs = minionCs + jungleCs;
      const kills = s.kills || 0;
      const deaths = s.deaths || 0;
      const assists = s.assists || 0;
      const dmg = s.totalDamageDealtToChampions || 0;
      const dmgTaken = s.totalDamageTaken || 0;
      const teamT = teamTotals[p.teamId] || { kills: 1, dmg: 1 };
      const items = [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5]
        .filter((id) => id && id > 0)
        .map((id) => ({ id, icon: this.getItemIcon(id) }));
      const trinket = s.item6 > 0 ? { id: s.item6, icon: this.getItemIcon(s.item6) } : null;
      const spells = this.extractParticipantSpells(p);
      const runes = this.extractParticipantRunes(p);

      return {
        participantId: p.participantId,
        isMe: p.participantId === myParticipantId,
        teamId: p.teamId,
        role: this.normalizeRole(p, gameDetails.gameMode, gameDetails.queueId, durationSec),
        name: ident.name,
        championName: champ.name,
        championIcon: champ.icon,
        champLevel: s.champLevel || 1,
        win: Boolean(s.win),
        kills,
        deaths,
        assists,
        kdaRatio: Number(((kills + assists) / Math.max(1, deaths)).toFixed(2)),
        kp: teamT.kills > 0 ? Math.round(((kills + assists) / teamT.kills) * 100) : 0,
        dmg,
        dmgTaken,
        dmgToTurrets: s.damageDealtToTurrets || 0,
        dmgToObjectives: s.damageDealtToObjectives || 0,
        dmgShare: teamT.dmg > 0 ? Math.round((dmg / teamT.dmg) * 100) : 0,
        cs,
        csPerMin: Number((cs / mins).toFixed(1)),
        gold: s.goldEarned || 0,
        visionScore: s.visionScore || 0,
        wardsPlaced: s.wardsPlaced || 0,
        wardsKilled: s.wardsKilled || 0,
        controlWards: s.visionWardsBoughtInGame || 0,
        items,
        trinket,
        spells,
        runes,
        rawStats: s
      };
    });

    const scoreboardPlayers = this.computeOpScores(scoreboardPlayersRaw, mins);
    this.reconcileTeamRoles(scoreboardPlayers.filter((p) => p.teamId === 100));
    this.reconcileTeamRoles(scoreboardPlayers.filter((p) => p.teamId === 200));

    const meEntry = scoreboardPlayers.find((p) => p.isMe) || scoreboardPlayers[0];
    const oppEntry = scoreboardPlayers.find((p) => p.teamId !== meEntry.teamId && p.role === meEntry.role && meEntry.role !== 'OTHER') || null;
    const s = meEntry.rawStats || {};
    const ext = this.extractExtendedStats(s, durationSec, meEntry.championName);
    const { grade, insights } = this.computePostGameInsights(
      {
        win: meEntry.win,
        kdaRatio: meEntry.kdaRatio,
        deaths: meEntry.deaths,
        csPerMin: meEntry.csPerMin,
        cs: meEntry.cs,
        kp: meEntry.kp,
        visionScore: meEntry.visionScore,
        visionPerMin: Number((meEntry.visionScore / mins).toFixed(2)),
        dmgShare: meEntry.dmgShare,
        damageDealt: meEntry.dmg
      },
      [],
      mins
    );

    const details = {
      ...ext,
      kp: meEntry.kp,
      dmgShare: meEntry.dmgShare,
      visionPerMin: Number((meEntry.visionScore / mins).toFixed(2)),
      grade,
      insights
    };

    // Extract minute-by-minute timeline frames, build order (undo-aware) & skill level-up order
    const minuteFrames = [];
    const combatEvents = [];
    const buildOrder = [];
    const skillLevels = [];
    const slotCounts = { Q: 0, W: 0, E: 0 };
    const slotMap = { 1: 'Q', 2: 'W', 3: 'E', 4: 'R' };
    const myTeamPids = new Set(scoreboardPlayers.filter((p) => p.teamId === meEntry.teamId).map((p) => Number(p.participantId)));
    const enemyTeamPids = new Set(scoreboardPlayers.filter((p) => p.teamId !== meEntry.teamId).map((p) => Number(p.participantId)));
    let cumKills = 0;
    let cumDeaths = 0;
    let cumAssists = 0;

    if (timelineData && Array.isArray(timelineData.frames)) {
      for (const frame of timelineData.frames) {
        const timeSec = Math.floor((frame.timestamp || 0) / 1000);
        const minute = Math.round(timeSec / 60);
        for (const ev of frame.events || []) {
          if (ev.type === 'CHAMPION_KILL') {
            let myType = null;
            if (ev.killerId === myParticipantId) { cumKills++; myType = 'kill'; }
            else if (ev.victimId === myParticipantId) { cumDeaths++; myType = 'death'; }
            else if (Array.isArray(ev.assistingParticipantIds) && ev.assistingParticipantIds.includes(myParticipantId)) {
              cumAssists++;
              myType = 'assist';
            }
            if (myType && combatEvents.length < 120 && ev.position && Number.isFinite(ev.position.x) && Number.isFinite(ev.position.y)) {
              combatEvents.push({
                x: Math.round(ev.position.x),
                y: Math.round(ev.position.y),
                minute,
                timeSec: Math.floor((ev.timestamp || 0) / 1000),
                type: myType
              });
            }
          } else if (ev.type === 'ITEM_PURCHASED' && ev.participantId === myParticipantId && ev.itemId) {
            buildOrder.push({
              minute: Math.floor((ev.timestamp || 0) / 60000),
              timeSec: Math.floor((ev.timestamp || 0) / 1000),
              itemId: Number(ev.itemId),
              icon: this.getItemIcon(ev.itemId)
            });
          } else if (ev.type === 'ITEM_UNDO' && ev.participantId === myParticipantId && ev.beforeId) {
            const targetId = Number(ev.beforeId);
            for (let bi = buildOrder.length - 1; bi >= 0; bi--) {
              if (buildOrder[bi].itemId === targetId) {
                buildOrder.splice(bi, 1);
                break;
              }
            }
          } else if (
            ev.type === 'SKILL_LEVEL_UP' &&
            ev.participantId === myParticipantId &&
            ev.levelUpType !== 'EVOLVE'
          ) {
            const letter = slotMap[Number(ev.skillSlot)];
            if (letter && skillLevels.length < 18) {
              skillLevels.push(letter);
              if (letter !== 'R' && skillLevels.length <= 13) {
                slotCounts[letter] = (slotCounts[letter] || 0) + 1;
              }
            }
          }
        }
        const pfMap = frame.participantFrames || {};
        const myPf = pfMap[String(myParticipantId)] || pfMap[myParticipantId];
        const oppPf = oppEntry ? (pfMap[String(oppEntry.participantId)] || pfMap[oppEntry.participantId]) : null;
        if (myPf) {
          const mCs = myPf.minionsKilled || 0;
          const jCs = myPf.jungleMinionsKilled || 0;
          const totCs = mCs + jCs;
          const oppCs = oppPf ? (oppPf.minionsKilled || 0) + (oppPf.jungleMinionsKilled || 0) : null;
          const myGold = myPf.totalGold || 0;
          const oppGold = oppPf ? (oppPf.totalGold || 0) : null;
          const myXp = myPf.xp || 0;
          const oppXp = oppPf ? (oppPf.xp || 0) : null;
          let myTeamGold = 0;
          let enemyTeamGold = 0;
          for (const [pidKey, pfVal] of Object.entries(pfMap)) {
            const pidNum = Number(pidKey);
            const gVal = Number(pfVal?.totalGold) || 0;
            if (myTeamPids.has(pidNum)) myTeamGold += gVal;
            else if (enemyTeamPids.has(pidNum)) enemyTeamGold += gVal;
          }
          minuteFrames.push({
            minute,
            timeSec,
            cs: totCs,
            minionCs: mCs,
            jungleCs: jCs,
            gold: myGold,
            xp: myXp,
            level: myPf.level || 1,
            kills: cumKills,
            deaths: cumDeaths,
            assists: cumAssists,
            laneOppCs: oppCs,
            laneOppGold: oppGold,
            laneOppXp: oppXp,
            csDiff: oppCs !== null ? totCs - oppCs : null,
            goldDiff: oppGold !== null ? myGold - oppGold : null,
            xpDiff: oppXp !== null ? myXp - oppXp : null,
            teamGoldDiff: (myTeamGold > 0 || enemyTeamGold > 0) ? myTeamGold - enemyTeamGold : null,
            championStats: myPf.championStats || null
          });
        }
      }
    }

    // Derive skill max priority (Q > W > E) from first 13 levels
    let skillOrder = null;
    if (skillLevels.length > 0) {
      const priority = ['Q', 'W', 'E'].sort((a, b) => (slotCounts[b] || 0) - (slotCounts[a] || 0));
      skillOrder = { levels: skillLevels, priority };
    }

    // Derive lane-phase score (e.g. 57 : 43) around minute 14 & @10/@15 lane diffs
    let lanePhase = { me: 50, opp: 50 };
    let laneDiffs = null;
    if (minuteFrames.length > 0) {
      const nearestTo = (targetMin, maxDelta) => {
        const best = minuteFrames.reduce((b, f) =>
          Math.abs(f.minute - targetMin) < Math.abs(b.minute - targetMin) ? f : b
        , minuteFrames[0]);
        return best && Math.abs(best.minute - targetMin) <= maxDelta ? best : null;
      };
      const target = nearestTo(14, 99);
      if (target && Number.isFinite(target.goldDiff)) {
        const score = 50 + Math.round(target.goldDiff / 140) + Math.round((target.csDiff || 0) * 0.25);
        const mePct = Math.max(15, Math.min(85, score));
        lanePhase = { me: mePct, opp: 100 - mePct };
      }
      const f10 = nearestTo(10, 2);
      const f15 = nearestTo(15, 2);
      laneDiffs = {
        csd10: Number.isFinite(f10?.csDiff) ? f10.csDiff : null,
        gd10: Number.isFinite(f10?.goldDiff) ? f10.goldDiff : null,
        csd15: Number.isFinite(f15?.csDiff) ? f15.csDiff : null,
        gd15: Number.isFinite(f15?.goldDiff) ? f15.goldDiff : null,
        xpd15: Number.isFinite(f15?.xpDiff) ? f15.xpDiff : null,
        oppChamp: oppEntry?.championName || null,
        oppIcon: oppEntry?.championIcon || ''
      };
    }

    const cleanScoreboard = (teamId) =>
      scoreboardPlayers
        .filter((p) => p.teamId === teamId)
        .map(({ rawStats, ...rest }) => rest);

    const buildTeamSummary = (teamId) => {
      const players = cleanScoreboard(teamId);
      const rawTeam = (gameDetails.teams || []).find((t) => Number(t.teamId) === teamId) || {};
      const winFlag = players.length > 0 ? Boolean(players[0].win) : rawTeam.win === 'Win' || rawTeam.win === true;
      return {
        teamId,
        win: winFlag,
        barons: Number(rawTeam.baronKills) || 0,
        dragons: Number(rawTeam.dragonKills) || 0,
        heralds: Number(rawTeam.riftHeraldKills) || 0,
        voidgrubs: Number(rawTeam.hordeKills) || 0,
        towers: Number(rawTeam.towerKills) || 0,
        inhibitors: Number(rawTeam.inhibitorKills) || 0,
        totalKills: players.reduce((acc, p) => acc + (p.kills || 0), 0),
        totalGold: players.reduce((acc, p) => acc + (p.gold || 0), 0),
        totalDmg: players.reduce((acc, p) => acc + (p.dmg || 0), 0),
        totalDmgTaken: players.reduce((acc, p) => acc + (p.dmgTaken || 0), 0),
        totalWards: players.reduce((acc, p) => acc + (p.wardsPlaced || 0), 0),
        totalCs: players.reduce((acc, p) => acc + (p.cs || 0), 0)
      };
    };

    const stackSummary = stackTracker.isStackChampion(meEntry.championName)
      ? stackTracker.computeStackTimeline({
          championName: meEntry.championName,
          minuteFrames,
          liveSnapshots: existingMatch?.liveSnapshots || [],
          manualCheckpoints: existingMatch?.manualStacks || {},
          durationSec,
          fallbackStats: {
            cs: meEntry.cs,
            minionCs: ext.minionCs,
            jungleCs: ext.jungleCs,
            kills: meEntry.kills,
            assists: meEntry.assists,
            goldEarned: meEntry.gold
          }
        })
      : null;

    const wardAnalysis = wardAnalyzer.analyzeMatchWards({
      timelineData,
      myParticipantId,
      myTeamId: meEntry.teamId,
      myRole: meEntry.role,
      gameMode: gameDetails.gameMode,
      queueId: gameDetails.queueId,
      durationSec,
      ddragonVersion: this.latestDDragonVersion,
      hasSupportItem: this.hasSupportItemInList(meEntry.items),
      championName: meEntry.championName || '',
      wardsPlacedStat: meEntry.wardsPlaced || 0,
      timelineSource,
      hasRiotApiKey: Boolean(riotApiKey),
      timelineUpgradeError
    });

    return {
      role: meEntry.role,
      details,
      minuteFrames,
      buildOrder: buildOrder.slice(0, 80),
      skillOrder,
      runes: meEntry.runes || null,
      spells: meEntry.spells || [],
      trinket: meEntry.trinket || null,
      lanePhase,
      laneDiffs,
      combatEvents,
      opScore: meEntry.opScore,
      opRank: meEntry.opRank,
      opTag: meEntry.opTag,
      wardAnalysis,
      scoreboard: {
        BLUE: cleanScoreboard(100),
        RED: cleanScoreboard(200),
        teams: {
          100: buildTeamSummary(100),
          200: buildTeamSummary(200)
        }
      },
      stackSummary,
      detailsFetchedAt: Date.now()
    };
  }

}

LcuConnector.isLocalRiotUrl = isLocalRiotUrl;
LcuConnector.riotLocalAgent = riotLocalAgent;

module.exports = { LcuConnector };
