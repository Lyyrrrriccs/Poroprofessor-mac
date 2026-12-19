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

  hasSupportItemInMatch(m) {
    const items = Array.isArray(m?.items) ? m.items : [];
    return items.some((it) => {
      const id = Number(typeof it === 'object' ? it?.id || it?.itemID : it) || 0;
      return id >= 3850 && id <= 3877;
    });
  }

  isSupportMatchObj(m) {
    if (!m) return false;
    if (this.hasSupportItemInMatch(m)) return true;
    const r = String(m.role || m.position || '').toUpperCase();
    if (r === 'UTILITY' || r === 'SUPPORT') return true;
    const csPerMin = Number(m.csPerMin || 0);
    const vision = Number(m.visionScore || 0);
    if (vision >= 38 && csPerMin <= 3.8) return true;
    if (vision >= 22 && csPerMin <= 2.8) return true;
    return false;
  }

  buildPrompt(type, payload) {
    const systemPrompt =
      'Du bist ein präziser, analytischer Challenger League of Legends Coach auf Deutsch. ' +
      'Antworte immer kompakt, direkt umsetzbar und ohne langes Gerede. Nutze klare Stichpunkte mit kurzen Emojis. ' +
      'WICHTIGE ROLLEN-REGEL: Bei der Rolle SUPPORT (UTILITY) ist niedriges CS/Min (0.5–2.5 CS/m) absolut normal und gewollt (Support-Item!). ' +
      'Kritisiere bei Support-Spielen oder Support-Mains NIEMALS zu wenig CS/Farm – bewerte bei Supports stattdessen Vision Score, Kill Participation (KP), Warding, Peel/Engage, Roaming und Tode. ' +
      'Auch bei gemischtem Rollen-Pool (z.B. wenn Support-Spiele dabei sind) ziehe das CS/Min aus Support-Spielen niemals als Farm-Schwäche heran.';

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
      const myChamp = payload.myChampion?.name || 'Noch nicht gepickt';
      const allies = (payload.allyLobbyChamps || []).join(', ') || 'Noch keine sichtbar';
      const enemies = (payload.enemyTeamChamps || []).join(', ') || 'Noch keine sichtbar';
      const bans = (payload.bannedChamps || []).join(', ') || 'Keine';

      const teamLines = (payload.myTeam || [])
        .map(
          (p) =>
            `- ${p.isMe ? '[ICH] ' : ''}${ROLE_MAP[String(p.position || '').toUpperCase()] || p.position}: ${p.champion?.name || 'Offen'} (${p.rank}, ${p.winrate}% WR, Tags: ${(p.tags || []).map((t) => t.label).join(', ')})`
        )
        .join('\n');

      if (type === 'champSelectRunes') {
        return {
          systemPrompt,
          userPrompt:
            `Ich wurde in der League of Legends Champ Select ggf. gecountert und brauche die OPTIMALEN ANTI-COUNTER RUNEN & LANE-ANPASSUNGEN!\n` +
            `Meine Rolle: ${myRole}\n` +
            `Mein Champion: ${myChamp}\n` +
            `Gegner-Team: ${enemies}\n` +
            `Mein Team: ${allies}\n\n` +
            `Gib mir eine präzise Anti-Counter-Runen- & Setup-Empfehlung (max. 220 Wörter):\n` +
            `1. ⚠️ **Matchup-Einschätzung**: Welcher Gegner countert ${myChamp} am härtesten und warum?\n` +
            `2. 🛡️ **Optimale Anti-Counter Runen** (exakter Primary-Tree + Keystone + Secondary-Tree, z.B. Bone Plating vs Burst / Second Wind vs Poke / Unflinching vs CC + exakte 3 Stat-Shards)\n` +
            `3. ✨ **Summoner Spells & Start-Item** (z.B. Exhaust/Cleanse/Barrier/TP, Doran's Shield, frühe Boots)\n` +
            `4. 🧠 **Lane-Plan (Lv. 1–6)**: Wie überlebe/drehe ich das Matchup?`
        };
      }

      return {
        systemPrompt,
        userPrompt:
          `Analysiere diese League of Legends Champ Select Lobby für mich:\n` +
          `Meine Rolle: ${myRole}\n` +
          `Mein aktueller Pick/Hover: ${myChamp}\n` +
          `Verbündete Picks: ${allies}\n` +
          `Gegner-Picks: ${enemies}\n` +
          `GEBANNTE Champions (NIEMALS vorschlagen!): ${bans}\n` +
          `Mein Team-Scouting:\n${teamLines || 'Keine Daten'}\n\n` +
          `Gib mir eine kompakte, glasklare Lobby-Empfehlung (max. 240 Wörter) in 4 Punkten:\n` +
          `1. ⚔️ **Top 3 Counter-Picks** für ${myRole} gegen die Gegner (keine gebannten/gepickten Champs! Kurz begründen)\n` +
          `2. 🤝 **Top 2 Team-Synergy Picks** für ${myRole} passend zu meinem Team (Engage, Peel, AP/AD-Balance)\n` +
          `3. 🛡️ **Falls ich mit ${myChamp} gecountert wurde – Optimale Runen & Spells** (Keystone, Secondary-Tree, Stat-Shards & Start-Item)\n` +
          `4. 🎯 **Win-Condition & Early-Game Plan**`
      };
    }

    if (type === 'singleMatch') {
      const m = payload.match || {};
      const isSupport = this.isSupportMatchObj(m);
      const roleLabel = isSupport ? 'SUPPORT (UTILITY — CS ist NICHT relevant!)' : String(m.role || 'Unbekannt').toUpperCase();
      const durMin = Math.round((m.gameDuration || 0) / 60);
      const det = m.details || {};
      const meSb = m.scoreboard
        ? [...(m.scoreboard.BLUE || []), ...(m.scoreboard.RED || [])].find((p) => p.isMe)
        : null;
      const kp = det.kp ?? meSb?.kp ?? 'unbekannt';
      const dmgShare = det.dmgShare ?? meSb?.dmgShare ?? 'unbekannt';
      const wardsPlaced = det.wardsPlaced ?? meSb?.wardsPlaced ?? m.wardsPlaced ?? 'unbekannt';
      const wardsKilled = det.wardsKilled ?? meSb?.wardsKilled ?? m.wardsKilled ?? 'unbekannt';
      const controlWards = det.controlWards ?? meSb?.controlWards ?? m.controlWards ?? 'unbekannt';
      const lanePhase = m.lanePhase ? `${m.lanePhase.me}:${m.lanePhase.opp}` : 'unbekannt';
      const opTag = m.opTag || (m.opRank ? `Platz ${m.opRank}/10` : 'unbekannt');

      const blueStr = (m.scoreboard?.BLUE || [])
        .map((p) => `${p.isMe ? '[ICH] ' : ''}${p.championName} ${p.kills}/${p.deaths}/${p.assists} (${Math.round((p.dmg || 0) / 1000)}k DMG)`)
        .join(', ');
      const redStr = (m.scoreboard?.RED || [])
        .map((p) => `${p.isMe ? '[ICH] ' : ''}${p.championName} ${p.kills}/${p.deaths}/${p.assists} (${Math.round((p.dmg || 0) / 1000)}k DMG)`)
        .join(', ');

      const farmOrVisionLine = isSupport
        ? `Vision Score: ${m.visionScore || 0} | Wards platziert: ${wardsPlaced} | Wards zerstört: ${wardsKilled} | Control Wards: ${controlWards}`
        : `CS: ${m.cs || 0} (${m.csPerMin || 0}/m) | Vision Score: ${m.visionScore || 0} (Control Wards: ${controlWards})`;

      return {
        systemPrompt,
        userPrompt:
          `Erstelle eine ehrliche, konkrete EINZELSPIEL-ANALYSE für dieses eine League of Legends Match:\n` +
          `Ergebnis: ${m.win ? 'SIEG' : 'NIEDERLAGE'} | Modus: ${m.queueLabel || m.queueCategory || 'Normal'} | Dauer: ${durMin} Min.\n` +
          `Champion: ${m.championName} (Lv. ${m.champLevel || '?'}) | Rolle: ${roleLabel}\n` +
          `KDA: ${m.kills}/${m.deaths}/${m.assists} (${m.kdaRatio} KDA) | OP-Rang: ${opTag} | Lane-Phase: ${lanePhase}\n` +
          `${farmOrVisionLine}\n` +
          `Schaden: ${m.damageDealt || 0} (${dmgShare}% Team) | Kill Participation (KP): ${kp}% | Gold: ${m.goldEarned || 0}\n` +
          (blueStr ? `Blue Team: ${blueStr}\n` : '') +
          (redStr ? `Red Team: ${redStr}\n` : '') +
          (m.matchNote ? `Eigene Notiz des Spielers: "${m.matchNote}"\n` : '') +
          `\nAntworte in genau diesen 3 klaren Blöcken (max. 240 Wörter):\n` +
          `1. ✅ **Was du in diesem Spiel GUT gemacht hast** (2–3 konkrete Stärken mit deinen echten Zahlen aus dem Match)\n` +
          `2. ❌ **Was SCHLECHT lief / Deine konkreten Fehler** (2–3 ehrliche, direkte Kritikpunkte anhand der Stats${isSupport ? ' — KEIN CS kritisieren, Spieler war Support!' : ''})\n` +
          `3. 🎯 **Fazit & 1 konkreter Tipp** für genau dieses Matchup beim nächsten Mal`
      };
    }

    if (type === 'postGame') {
      const me = payload.me || {};
      const rawRole = String(me.role || me.position || '').toUpperCase();
      const isSupport = this.isSupportMatchObj(me);
      const roleLabel = isSupport ? 'SUPPORT (UTILITY — CS ist hier NICHT relevant!)' : rawRole || 'Unbekannt';
      const csLine = isSupport
        ? `Vision Score: ${me.visionScore} (Wards: ${me.wardsPlaced || 0} platziert / ${me.wardsKilled || 0} zerstört)`
        : `CS: ${me.cs} (${me.csPerMin}/m) | Vision: ${me.visionScore}`;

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

      return {
        systemPrompt,
        userPrompt:
          `Analysiere dieses abgeschlossene League of Legends Match:\n` +
          `Ergebnis: ${payload.win ? 'SIEG' : 'NIEDERLAGE'} (${Math.round((payload.gameDuration || 0) / 60)} Min.)\n` +
          `Spieler: ${me.champion?.name} | Rolle: ${roleLabel}\n` +
          `KDA: ${me.kills}/${me.deaths}/${me.assists} (${me.kdaRatio}) | ${csLine} | ` +
          `Schaden: ${me.damageDealt} (${me.dmgShare}% Team) | KP: ${me.kp}%\n` +
          `Blue Team: ${blue}\nRed Team: ${red}\n` +
          `Key Moments:\n${moments || 'Keine Timeline-Events'}\n\n` +
          `Gib eine kompakte Post-Game-Coaching-Analyse (max. 180 Wörter) in 4 Punkten:\n` +
          `1. ✅ **Was lief stark**\n` +
          `2. 💀 **Größter Fehler / Todes-Analyse**\n` +
          `3. 🧠 **Macro & Impact Bewertung** (${isSupport ? 'Vision, KP, Roams & Teamfight-Peel/Engage – kein CS erwähnen' : 'Farm, Vision, Teamfights'})\n` +
          `4. 🎯 **1 konkreter Fokus fürs nächste Match**`
      };
    }

    if (type === 'profile') {
      const matches = (payload.matches || []).slice(0, 30);
      const total = matches.length;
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

        const rn = isSupportMatch(m) ? 'UTILITY' : (m.role || 'OTHER').toUpperCase();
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
        ? `Support-Anteil: ${Math.round((supportMatches.length / total) * 100)}% (Ø Support Vision Score: ${avgSupportVis || avgVis} — CS ist bei Support irrelevant!)`
        : avgCarryCs
        ? `Ø CS/m (nur Lane/Jungle ohne Support): ${avgCarryCs} | Ø Vision: ${avgVis}`
        : `Ø Vision: ${avgVis}`;

      return {
        systemPrompt,
        userPrompt:
          `Analysiere den Spieler-Trend für ${payload.riotId || 'Summoner'} ` +
          `(SoloQ: ${payload.soloRank || 'Unranked'}, Flex: ${payload.flexRank || 'Unranked'}, Filter: ${payload.filterDesc || 'Alle Spiele'}):\n` +
          `Stichprobe: ${total} Spiele | Winrate: ${wr}% (${wins}W/${total - wins}L) | Ø KDA: ${kda} | ${farmMetricLine}\n` +
          `Rollen-Verteilung: ${roleLines || 'keine'}\n` +
          `Top Champions: ${champLines || 'keine'}\n\n` +
          `Gib eine präzise Profil- & Climb-Analyse (max. 210 Wörter) in 4 Punkten:\n` +
          `1. 💪 **Deine größten Stärken**\n` +
          `2. 🕳️ **Größte LP-Lecks / Schwachstellen**${mostlySupport ? ' (KEIN CS kritisieren – Spieler ist Support!)' : ''}\n` +
          `3. 🏆 **Champion-Pool & Rollen-Empfehlung** (wen weiter spielen, wen droppen)\n` +
          `4. 📈 **Konkreter Climb-Plan für die nächsten 10 Spiele**`
      };
    }

    return {
      systemPrompt,
      userPrompt: 'Antworte kurz mit: "AI Coach Verbindung erfolgreich! Bereit für deine League-Analyse."'
    };
  }

  async analyze(type, payload, rawConfig) {
    const cfg = this.normalizeConfig(rawConfig);
    const { systemPrompt, userPrompt } = this.buildPrompt(type, payload);

    if (cfg.provider === 'gemini') {
      if (!cfg.geminiApiKey) {
        throw new Error('Kein Gemini API Key hinterlegt. Bitte in PoroMac Hub (👤 Accounts → 🤖 AI Coach Einstellungen) eintragen.');
      }
      return this.callGemini(cfg, systemPrompt, userPrompt);
    }

    if (cfg.provider === 'openai') {
      if (!cfg.openaiApiKey) {
        throw new Error('Kein OpenAI API Key hinterlegt. Bitte in PoroMac Hub (👤 Accounts → 🤖 AI Coach Einstellungen) eintragen.');
      }
      return this.callOpenAI(cfg, systemPrompt, userPrompt);
    }

    if (cfg.provider === 'ollama') {
      return this.callOllama(cfg, systemPrompt, userPrompt);
    }

    throw new Error(`Unbekannter AI-Anbieter: ${cfg.provider}`);
  }

  async fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)}s – AI-Server antwortet gerade nicht. Bitte erneut versuchen.`);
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
    if (!text) throw new Error('Leere Antwort von Gemini erhalten (ggf. Rate-Limit oder Filter).');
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
    if (!text) throw new Error('Leere Antwort von OpenAI erhalten.');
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
      throw new Error(err.message || `Lokales Ollama unter ${cfg.ollamaUrl} nicht erreichbar. Ist Ollama gestartet?`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Ollama HTTP ${res.status} (ist das Modell "${cfg.model}" per "ollama pull ${cfg.model}" installiert?)`);
    }
    const text = data?.message?.content || '';
    if (!text) throw new Error('Leere Antwort von Ollama erhalten.');
    return { provider: 'Ollama (Lokal)', model: cfg.model, text };
  }
}

module.exports = { AiCoach };
