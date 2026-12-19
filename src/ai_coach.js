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

  buildPrompt(type, payload) {
    const systemPrompt =
      'Du bist ein präziser, analytischer Challenger League of Legends Coach auf Deutsch. ' +
      'Antworte immer kompakt, direkt umsetzbar und ohne langes Gerede. Nutze klare Stichpunkte mit kurzen Emojis.';

    if (type === 'champSelect') {
      const teamLines = (payload.myTeam || [])
        .map(
          (p) =>
            `- ${p.position}: ${p.champion?.name || 'Offen'} (${p.summonerName}, ${p.rank}, ${p.winrate}% WR, KDA ${p.recentKda}, Tags: ${(p.tags || []).map((t) => t.label).join(', ')})`
        )
        .join('\n');

      return {
        systemPrompt,
        userPrompt:
          `Analysiere diese League of Legends Champ-Select-Lobby:\n${teamLines}\n\n` +
          `Gib eine kompakte Analyse in 4 kurzen Punkten (max. 160 Wörter insgesamt):\n` +
          `1. 🎯 **Win-Condition** unserer Team-Komposition\n` +
          `2. ⚡ **Early-Game Plan** (worauf in den ersten 10 Min. achten)\n` +
          `3. ⚠️ **Schwäche / Risiko** im eigenen Team (z.B. Cold Streak, First Time, Comp-Lücke)\n` +
          `4. 💡 **Konkreter Tipp** für dieses Spiel`
      };
    }

    if (type === 'postGame') {
      const me = payload.me || {};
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
          `Spieler: ${me.champion?.name} | KDA: ${me.kills}/${me.deaths}/${me.assists} (${me.kdaRatio}) | CS: ${me.cs} (${me.csPerMin}/m) | ` +
          `Schaden: ${me.damageDealt} (${me.dmgShare}% Team) | KP: ${me.kp}% | Vision: ${me.visionScore}\n` +
          `Blue Team: ${blue}\nRed Team: ${red}\n` +
          `Key Moments:\n${moments || 'Keine Timeline-Events'}\n\n` +
          `Gib eine kompakte Post-Game-Coaching-Analyse (max. 180 Wörter) in 4 Punkten:\n` +
          `1. ✅ **Was lief stark**\n` +
          `2. 💀 **Größter Fehler / Todes-Analyse**\n` +
          `3. 🧠 **Macro & Impact Bewertung** (Farm, Vision, Teamfights)\n` +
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
      const avgCs = total > 0 ? (matches.reduce((s, m) => s + (m.csPerMin || 0), 0) / total).toFixed(1) : '0';
      const avgVis = total > 0 ? (matches.reduce((s, m) => s + (m.visionScore || 0), 0) / total).toFixed(1) : '0';

      const champStats = {};
      const roleStats = {};
      for (const m of matches) {
        const cn = m.championName || 'Unknown';
        if (!champStats[cn]) champStats[cn] = { g: 0, w: 0 };
        champStats[cn].g++;
        if (m.win) champStats[cn].w++;

        const rn = m.role || 'OTHER';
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
        .map(([r, s]) => `${r}: ${Math.round((s.g / Math.max(1, total)) * 100)}% (${Math.round((s.w / s.g) * 100)}% WR)`)
        .join(', ');

      return {
        systemPrompt,
        userPrompt:
          `Analysiere den Spieler-Trend für ${payload.riotId || 'Summoner'} ` +
          `(SoloQ: ${payload.soloRank || 'Unranked'}, Flex: ${payload.flexRank || 'Unranked'}, Filter: ${payload.filterDesc || 'Alle Spiele'}):\n` +
          `Stichprobe: ${total} Spiele | Winrate: ${wr}% (${wins}W/${total - wins}L) | Ø KDA: ${kda} | Ø CS/m: ${avgCs} | Ø Vision: ${avgVis}\n` +
          `Rollen-Verteilung: ${roleLines || 'keine'}\n` +
          `Top Champions: ${champLines || 'keine'}\n\n` +
          `Gib eine präzise Profil- & Climb-Analyse (max. 210 Wörter) in 4 Punkten:\n` +
          `1. 💪 **Deine größten Stärken**\n` +
          `2. 🕳️ **Größte LP-Lecks / Schwachstellen**\n` +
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

  async callGemini(cfg, systemPrompt, userPrompt) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.5, maxOutputTokens: 550 }
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
    }
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    if (!text) throw new Error('Leere Antwort von Gemini erhalten.');
    return { provider: 'Gemini', model: cfg.model, text };
  }

  async callOpenAI(cfg, systemPrompt, userPrompt) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.openaiApiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.5,
        max_tokens: 550,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });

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
      res = await fetch(`${cfg.ollamaUrl}/api/chat`, {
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
      });
    } catch (err) {
      throw new Error(`Lokales Ollama unter ${cfg.ollamaUrl} nicht erreichbar. Ist Ollama gestartet?`);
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
