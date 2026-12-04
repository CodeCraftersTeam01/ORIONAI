import { Router } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getChatCompletion,
  streamChatCompletion,
  testCustomProviderConnection,
  fetchProviderModels,
  testSpecificModel,
  getModelReasoningProfile,
} from '../services/aiService.js';
import {
  getAllSessions,
  getSessionById,
  setActiveSessionId,
  createSession,
  deleteSession,
  appendMessageToSession,
  clearSessionMessages,
  syncAllSessions,
  renameSession,
} from '../services/sessionService.js';
import { chatRateLimiter, validateChatInput } from '../middleware/security.js';
import { logger } from '../services/loggerService.js';
import { getCombos } from '../services/comboService.js';
import { getCliLoggedInProviders } from '../services/cliStateSyncService.js';
import { syncOrionProvidersToCli, readCliActiveSelection, stripEffortSuffix } from '../../../cli/src/syncOrionToEngine.js';

function cleanProviderEffortSuffixes(providersList) {
  if (!Array.isArray(providersList)) return [];
  return providersList.map((p) => {
    if (!p || !Array.isArray(p.models)) return p;
    const seen = new Set();
    const cleanedModels = [];
    for (const m of p.models) {
      if (!m) continue;
      if (typeof m === 'string') {
        const { cleanModel } = stripEffortSuffix(m);
        const key = cleanModel.toLowerCase();
        if (cleanModel && !seen.has(key)) {
          seen.add(key);
          cleanedModels.push(cleanModel);
        }
        continue;
      }
      const { cleanModel } = stripEffortSuffix(m.id);
      const key = cleanModel.toLowerCase();
      if (!cleanModel || seen.has(key)) continue;
      seen.add(key);
      const { cleanModel: cleanName } = stripEffortSuffix(m.name || cleanModel);
      const { cleanModel: cleanDisplay } = stripEffortSuffix(m.displayName || cleanName || cleanModel);
      cleanedModels.push({
        ...m,
        id: cleanModel,
        name: cleanName || cleanModel,
        ...(m.displayName ? { displayName: cleanDisplay || cleanModel } : {}),
      });
    }
    return { ...p, models: cleanedModels };
  });
}

function cleanSelectedModelRef(selectedModel) {
  if (!selectedModel || typeof selectedModel !== 'string') return selectedModel || null;
  return stripEffortSuffix(selectedModel).cleanModel || null;
}

const orionConfigDir = path.join(os.homedir(), '.orion');
const providersConfigFile = path.join(orionConfigDir, 'providers.json');
const credentialsFile = path.join(orionConfigDir, 'credentials.json');

function ensureConfigDir() {
  if (!fs.existsSync(orionConfigDir)) {
    fs.mkdirSync(orionConfigDir, { recursive: true });
  }
}

const router = Router();

const REASONING_TIERS = [
  { id: 'low', name: 'Low', desc: 'Quick and efficient' },
  { id: 'medium', name: 'Medium', desc: 'Balanced depth' },
  { id: 'high', name: 'High', desc: 'Extra thorough' },
  { id: 'ultra', name: 'Ultra', desc: 'Maximum deep reasoning' },
];

// Inspirational prompt suggestions
const SUGGESTIONS = [
  {
    icon: '✦',
    category: 'Eksplorasi Konseptual',
    prompt: 'Bagaimana analogi rasi bintang diterapkan dalam arsitektur software terdistribusi?',
    description: 'Menghubungkan pola kosmik dengan desain sistem modern',
  },
  {
    icon: '⚡',
    category: 'Pemrograman Modern',
    prompt: 'Buatkan struktur clean architecture Express.js dengan ES Modules dan async handler.',
    description: 'Implementasi backend rapi dan terukur',
  },
  {
    icon: '🌌',
    category: 'Desain & Antarmuka',
    prompt: 'Berikan tips mendesain UI minimalis dengan animasi halus dan palet warna monokrom.',
    description: 'Prinsip estetika elegan tanpa visual berlebih',
  },
  {
    icon: '✨',
    category: 'Filosofi & Logika',
    prompt: 'Jelaskan perbedaan mendasar antara penalaran deduktif, induktif, dan abduktif dalam AI.',
    description: 'Pondasi logika dalam pengambilan keputusan cerdas',
  },
];

// POST /api/chat/message (Standard JSON Response with Rate Limiting & Input Validation)
router.post('/message', chatRateLimiter, validateChatInput, async (req, res, next) => {
  try {
    const { message, history, attachments, model, reasoningTier, customProvider, orionApiKey } = req.body;

    const result = await getChatCompletion({
      message,
      history: history || [],
      attachments: attachments || [],
      model: model || 'orion::orion',
      reasoningTier: reasoningTier || 'medium',
      customProvider: customProvider || null,
      orionApiKey: orionApiKey || null,
    });

    res.json({
      success: true,
      data: {
        role: 'assistant',
        content: result.reply,
        model: result.model,
        source: customProvider ? 'custom-provider' : 'orion-engine',
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    const isApiKeyError = /api\s*key|kredensial|unauthorized/i.test(error.message);
    res.status(isApiKeyError ? 401 : 502).json({
      success: false,
      message: error.message || 'Layanan AI sementara tidak dapat dihubungi. Silakan coba lagi beberapa saat lagi.',
    });
  }
});

// POST /api/chat/stream (Real-time SSE Streaming with Rate Limiting & Input Validation)
router.post('/stream', chatRateLimiter, validateChatInput, (req, res) => {
  const { message, history, attachments, model, reasoningTier, customProvider, orionApiKey } = req.body;
  const abortController = new AbortController();

  req.on('close', () => {
    abortController.abort();
  });

  // Set Security & SSE Headers with anti-buffering for immediate streaming
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  });

  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  try {
    streamChatCompletion({
      message,
      history: history || [],
      attachments: attachments || [],
      model: model || 'orion::orion',
      reasoningTier: reasoningTier || 'medium',
      customProvider: customProvider || null,
      orionApiKey: orionApiKey || null,
      signal: abortController.signal,
      onChunk: (chunk) => {
        if (res.writableEnded) return;
        res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
        if (typeof res.flush === 'function') {
          res.flush();
        }
      },
      onDone: () => {
        if (res.writableEnded) return;
        res.write('data: [DONE]\n\n');
        res.end();
      },
      onError: (err) => {
        if (res.writableEnded) return;
        logger.warn(`SSE Stream Error: ${err.message}`, { error: err.message }, 'AGENT', 'errors');
        res.write(`data: ${JSON.stringify({ error: err.message || 'Koneksi ke AI server terputus.' })}\n\n`);
        res.end();
      },
    }).catch((err) => {
      if (res.writableEnded) return;
      logger.error(`SSE Async Rejection: ${err.message}`, { error: err.message }, 'AGENT', 'errors');
      res.write(`data: ${JSON.stringify({ error: err.message || 'Koneksi ke AI server terputus.' })}\n\n`);
      res.end();
    });
  } catch (err) {
    if (res.writableEnded) return;
    logger.error(`SSE Synchronous Exception: ${err.message}`, { error: err.message }, 'AGENT', 'errors');
    res.write(`data: ${JSON.stringify({ error: err.message || 'Koneksi ke AI server terputus.' })}\n\n`);
    res.end();
  }
});

// POST /api/chat/test-provider (Dynamic connection ping using /models without hardcoded model)
router.post('/test-provider', chatRateLimiter, async (req, res) => {
  try {
    const { baseUrl, apiKey } = req.body;
    const result = await testCustomProviderConnection({ baseUrl, apiKey });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      success: false,
      message: err.message || 'Gagal terhubung ke custom provider.',
    });
  }
});

// POST /api/chat/fetch-models (Fetch available models from /models or /api/tags)
router.post('/fetch-models', chatRateLimiter, async (req, res) => {
  try {
    const { baseUrl, apiKey } = req.body;
    const result = await fetchProviderModels({ baseUrl, apiKey });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      success: false,
      message: err.message || 'Gagal mengambil daftar model dari endpoint /models.',
    });
  }
});

// POST /api/chat/test-model (Verify specific model completion before allowing checklist)
router.post('/test-model', chatRateLimiter, async (req, res) => {
  try {
    const { baseUrl, apiKey, modelId } = req.body;
    const result = await testSpecificModel({ baseUrl, apiKey, modelId });
    res.json(result);
  } catch (err) {
    const isApiKeyError = /api\s*key|kredensial|unauthorized/i.test(err.message);
    res.status(isApiKeyError ? 401 : 400).json({
      success: false,
      message: err.message || `Gagal memverifikasi model "${req.body.modelId}".`,
    });
  }
});

// GET /api/chat/models (Dynamic enabled models from active provider configuration)
router.get('/models', (req, res) => {
  try {
    ensureConfigDir();
    let providers = [];
    if (fs.existsSync(providersConfigFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(providersConfigFile, 'utf8'));
        providers = data.providers || [];
      } catch {}
    }
    const enabledModels = [];
    providers.forEach((prov) => {
      (prov.models || []).forEach((m) => {
        if (m && m.enabled) {
          const profile = getModelReasoningProfile(m.id, m);
          enabledModels.push({
            id: `${prov.id}::${m.id}`,
            name: m.name || m.id,
            displayName: m.name || m.id,
            providerName: prov.name,
            supportsReasoning: profile.supported,
            reasoningTiers: profile.tiers,
            maxReasoningTier: profile.maxTier,
            status: 'active',
          });
        }
      });
    });

    // Append Combo Router models
    try {
      const combos = getCombos();
      combos.forEach((c) => {
        enabledModels.push({
          id: `combo::${c.id}`,
          name: c.name,
          displayName: `${c.name} [${c.strategy.toUpperCase()}]`,
          providerName: `Combo Router (${c.strategy})`,
          supportsReasoning: false,
          isCombo: true,
          comboDetails: c,
          status: 'active',
        });
      });
    } catch (err) {
      logger.warn(`Failed to append combos to /models: ${err.message}`, {}, 'COMBO');
    }

    res.json({
      success: true,
      models: enabledModels,
      reasoningTiers: REASONING_TIERS,
      status: 'online',
    });
  } catch (err) {
    res.json({ success: true, models: [], reasoningTiers: REASONING_TIERS, status: 'online' });
  }
});

// GET /api/chat/providers-config (Sync providers from ~/.orion/providers.json)
router.get('/providers-config', (req, res) => {
  try {
    ensureConfigDir();
    let savedApiKey = process.env.AI_API_KEY || '';
    if (fs.existsSync(credentialsFile)) {
      try {
        const creds = JSON.parse(fs.readFileSync(credentialsFile, 'utf8'));
        if (creds.apiKey) savedApiKey = creds.apiKey;
      } catch {}
    }

    if (fs.existsSync(providersConfigFile)) {
      const raw = fs.readFileSync(providersConfigFile, 'utf8');
      const data = JSON.parse(raw);
      if (Array.isArray(data.providers) && data.providers.length > 0) {
        let activeKeyFound = savedApiKey;
        const officialOrionBaseUrl = (process.env.AI_BASE_URL || 'https://api.orion.ai.id/v1').trim();
        const syncedProviders = data.providers.map((p) => {
          if (p.id === 'orion' || p.templateId === 'orion' || p.cliProviderId === 'orion') {
            const normalizedUrl =
              !p.baseUrl || /pi\.leopard-gila\.ts\.net|ubuntu\.leopard-gila\.ts\.net/i.test(p.baseUrl)
                ? officialOrionBaseUrl
                : p.baseUrl;
            const hasActiveKey = p.apiKeys?.find((k) => k.active && k.key?.trim())?.key || p.apiKey?.trim();
            if (hasActiveKey) {
              activeKeyFound = hasActiveKey;
              if (normalizedUrl !== p.baseUrl) {
                return { ...p, baseUrl: normalizedUrl };
              }
            } else if (savedApiKey) {
              const keys = Array.isArray(p.apiKeys) && p.apiKeys.length > 0
                ? p.apiKeys.map((k, idx) => (idx === 0 ? { ...k, key: savedApiKey, active: true } : k))
                : [{ id: 'key-default', name: 'Primary Key', key: savedApiKey, active: true }];
              return { ...p, baseUrl: normalizedUrl, apiKey: savedApiKey, apiKeys: keys };
            } else if (normalizedUrl !== p.baseUrl) {
              return { ...p, baseUrl: normalizedUrl };
            }
          }
          return p;
        });

        // Merge CLI logged-in providers (~/.orion-cli/agent/agent.db + models.db) in-place without duplicating Official card
        const cliProviders = getCliLoggedInProviders();
        const mergedProviders = cleanProviderEffortSuffixes(
          syncedProviders.filter((p) => p && !String(p.id || '').startsWith('cli-'))
        );

        for (const cliProv of cliProviders) {
          const existingIdx = mergedProviders.findIndex((p) => {
            if (cliProv.cliProviderId === 'orion') {
              return (
                p.id === 'orion' ||
                p.templateId === 'orion' ||
                p.cliProviderId === 'orion' ||
                /orion ai \(official\)|orion official/i.test(p.name || '')
              );
            }
            return (
              p.cliProviderId === cliProv.cliProviderId ||
              p.templateId === cliProv.cliProviderId ||
              p.id === cliProv.id
            );
          });

          if (existingIdx !== -1) {
            const existing = mergedProviders[existingIdx];
            const existingModels = Array.isArray(existing.models) ? existing.models : [];
            const existingModelMap = new Map(existingModels.map((m) => [String(m.id || '').toLowerCase(), m]));
            const combinedModels = [...existingModels];

            for (const cliMod of cliProv.models || []) {
              const key = String(cliMod.id || '').toLowerCase();
              const match = existingModelMap.get(key);
              if (match) {
                if (cliMod.reasoning) match.reasoning = true;
                if (cliMod.supportsReasoning !== undefined) match.supportsReasoning = cliMod.supportsReasoning;
                if (cliMod.thinking) match.thinking = cliMod.thinking;
                if (Array.isArray(cliMod.reasoningTiers) && cliMod.reasoningTiers.length > 0) {
                  match.reasoningTiers = cliMod.reasoningTiers;
                }
                if (cliMod.capabilities) {
                  match.capabilities = { ...(match.capabilities || {}), ...cliMod.capabilities };
                }
              } else {
                combinedModels.push({ ...cliMod, fromCli: true });
              }
            }

            const hasRealKey =
              existing.apiKeys?.some((k) => k?.key?.trim() && k.key.trim() !== '__cli_managed__') ||
              (existing.apiKey && existing.apiKey.trim() && existing.apiKey.trim() !== '__cli_managed__');

            mergedProviders[existingIdx] = {
              ...existing,
              cliProviderId: cliProv.cliProviderId,
              fromCliAuth: true,
              requiresApiKey: false,
              baseUrl: existing.baseUrl || cliProv.baseUrl,
              ...(hasRealKey ? {} : { apiKey: cliProv.apiKey }),
              models: combinedModels,
            };
          } else {
            mergedProviders.unshift(cliProv);
          }
        }

        let effectiveSelectedModel = cleanSelectedModelRef(data.selectedModel);
        let effectiveReasoningTier = data.reasoningTier || null;

        // Pull newer CLI active selection (~/.orion-cli/agent/config.yml) into Browser if CLI changed more recently
        try {
          const cliSel = readCliActiveSelection();
          const provStat = fs.statSync(providersConfigFile);
          if (cliSel && cliSel.mtimeMs > provStat.mtimeMs && cliSel.defaultModel) {
            const rawCliModel = cliSel.defaultModel;
            const slashPos = rawCliModel.indexOf('/');
            const cliProvSlug = slashPos > 0 ? rawCliModel.slice(0, slashPos) : '';
            const strippedCliId = slashPos > 0 ? rawCliModel.slice(slashPos + 1) : rawCliModel;

            let matchedProvider = null;
            let matchedModelId = null;

            // 1. Match provider with cliProviderId === cliProvSlug
            if (cliProvSlug) {
              const cliMatchProv = mergedProviders.find((p) => p.cliProviderId === cliProvSlug);
              if (cliMatchProv) {
                const found = (cliMatchProv.models || []).find(
                  (m) => m.id === strippedCliId || m.id === rawCliModel
                );
                if (found) {
                  found.enabled = true;
                  matchedProvider = cliMatchProv;
                  matchedModelId = found.id;
                } else {
                  cliMatchProv.models = Array.isArray(cliMatchProv.models) ? cliMatchProv.models : [];
                  cliMatchProv.models.unshift({ id: strippedCliId, name: strippedCliId, enabled: true, fromCli: true });
                  matchedProvider = cliMatchProv;
                  matchedModelId = strippedCliId;
                }
              }
            }

            // 2. Fallback to any provider in mergedProviders
            if (!matchedProvider) {
              for (const p of mergedProviders) {
                const found = (p.models || []).find(
                  (m) => m.id === strippedCliId || m.id === rawCliModel || m.name === strippedCliId
                );
                if (found) {
                  found.enabled = true;
                  matchedProvider = p;
                  matchedModelId = found.id;
                  break;
                }
              }
            }

            if (!matchedProvider && mergedProviders.length > 0) {
              const targetProv = mergedProviders.find((p) => p.id === 'orion' || p.templateId === 'orion') || mergedProviders[0];
              targetProv.models = Array.isArray(targetProv.models) ? targetProv.models : [];
              targetProv.models.unshift({ id: strippedCliId, name: strippedCliId, enabled: true });
              matchedProvider = targetProv;
              matchedModelId = strippedCliId;
            }

            if (matchedProvider && matchedModelId) {
              effectiveSelectedModel = `${matchedProvider.id}::${matchedModelId}`;
            }

            if (cliSel.thinkingLevel) {
              effectiveReasoningTier = cliSel.thinkingLevel;
            }
          }
        } catch {}

        return res.json({
          success: true,
          providers: mergedProviders,
          selectedModel: effectiveSelectedModel,
          reasoningTier: effectiveReasoningTier,
          apiKey: activeKeyFound,
        });
      }
    }

    // Default fallback provider configuration (dynamic CLI providers merged in if already logged in via CLI)
    const cliProvidersFallback = getCliLoggedInProviders();
    const defaultOrion = {
      id: 'orion',
      templateId: 'orion',
      name: 'Orion AI (Official)',
      category: 'Rekomendasi',
      baseUrl: process.env.AI_BASE_URL || 'https://api.orion.ai.id/v1',
      apiKey: savedApiKey,
      requiresApiKey: cliProvidersFallback.some((c) => c.cliProviderId === 'orion') ? false : true,
      hideBaseUrl: true,
      models: [],
    };
    const defaultProviders = [defaultOrion];
    for (const cliProv of cliProvidersFallback) {
      if (cliProv.cliProviderId === 'orion') {
        defaultOrion.cliProviderId = 'orion';
        defaultOrion.fromCliAuth = true;
        defaultOrion.models = cliProv.models || [];
        if (!savedApiKey) defaultOrion.apiKey = cliProv.apiKey;
      } else {
        defaultProviders.push(cliProv);
      }
    }

    // Persist default providers to disk so ~/.orion/providers.json is never an empty array
    try {
      fs.writeFileSync(
        providersConfigFile,
        JSON.stringify(
          {
            providers: defaultProviders,
            selectedModel: 'orion::orion',
            reasoningTier: 'medium',
            updatedAt: Date.now(),
          },
          null,
          2
        ),
        'utf8'
      );
    } catch {}

    return res.json({
      success: true,
      providers: defaultProviders,
      selectedModel: 'orion::orion',
      reasoningTier: 'medium',
    });
  } catch (err) {
    console.error('Error reading providers-config:', err.message);
    res.json({
      success: true,
      providers: [],
      selectedModel: null,
      reasoningTier: null,
    });
  }
});

// POST /api/chat/providers-config (Save & sync providers to ~/.orion/providers.json)
router.post('/providers-config', (req, res) => {
  try {
    ensureConfigDir();
    const { providers = [], selectedModel = null, reasoningTier = null } = req.body;
    const cleanedProviders = cleanProviderEffortSuffixes(providers);
    const cleanedSelectedModel = cleanSelectedModelRef(selectedModel);
    const configData = {
      providers: cleanedProviders,
      selectedModel: cleanedSelectedModel,
      reasoningTier,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(providersConfigFile, JSON.stringify(configData, null, 2), 'utf8');

    // Extract any active real API key from custom/browser providers and sync to credentials.json & process.env
    for (const p of providers) {
      if (!p || p.fromCliAuth || String(p.id || '').startsWith('cli-')) continue;
      const activeKey = p.apiKeys?.find((k) => k.active)?.key || p.apiKey;
      if (activeKey && activeKey.trim() && activeKey.trim() !== '__cli_managed__') {
        fs.writeFileSync(
          credentialsFile,
          JSON.stringify({ apiKey: activeKey.trim(), updatedAt: Date.now() }, null, 2),
          'utf8'
        );
        process.env.AI_API_KEY = activeKey.trim();
        break;
      }
    }

    // Mirror browser provider, active model, and reasoning selection into Orion CLI
    try {
      syncOrionProvidersToCli();
    } catch (syncErr) {
      logger.warn(`Gagal sync provider/model ke Orion CLI: ${syncErr.message}`);
    }

    res.json({ success: true, message: 'Provider config tersinkronisasi ke sistem.' });
  } catch (err) {
    console.error('Error saving providers-config:', err.message);
    res.status(500).json({ success: false, message: err.message || 'Gagal menyimpan konfigurasi provider.' });
  }
});

// GET /api/chat/cli-providers-catalog (Dynamic provider templates derived from Orion CLI engine catalog)
router.get('/cli-providers-catalog', (req, res) => {
  try {
    const rulesPath = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      '../../../cli/engine/packages/catalog/src/compat/rules.json'
    );
    if (!fs.existsSync(rulesPath)) {
      return res.json({ success: true, templates: [] });
    }
    const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    const authProviders = Array.isArray(rules?.auth?.providers) ? rules.auth.providers : [];
    const provMeta = rules?.providers && typeof rules.providers === 'object' ? rules.providers : {};

    const templates = authProviders
      .filter((ap) => ap && ap.id && ap.showInLoginList !== false && ap.disabled === undefined)
      .map((ap) => {
        const meta = provMeta[ap.id] || {};
        const login = ap.login || {};
        const baseFromValidate = login?.validate?.url
          ? String(login.validate.url).replace(/\/models\/?$/, '')
          : (login?.validate?.baseUrl || '');
        const isAnthropic = ap.id.includes('anthropic') || login?.validate?.kind === 'anthropic-messages';
        const isCustom = ap.id === 'custom-openai' || ap.id === 'custom-anthropic';
        return {
          id: ap.id,
          name: ap.name || ap.id,
          category: ap.id === 'orion' ? 'Rekomendasi' : isCustom ? 'Kustom' : (login.kind === 'oauth-code' || login.kind === 'device-code' ? 'OAuth / CLI' : 'Cloud'),
          defaultBaseUrl: baseFromValidate || (ap.id === 'orion' ? (process.env.AI_BASE_URL || 'https://api.orion.ai.id/v1') : ''),
          defaultModel: meta.defaultModel || '',
          apiType: isAnthropic ? 'anthropic-messages' : 'openai-completions',
          requiresApiKey: login.kind === 'api-key',
          hideBaseUrl: ap.id === 'orion',
          placeholderKey: login.placeholder || 'sk-...',
          description: login.instructions || `Provider ${ap.name || ap.id} terintegrasi langsung dengan Orion CLI.`,
          fromCliCatalog: true,
        };
      });

    return res.json({ success: true, templates });
  } catch (err) {
    logger.warn(`Gagal membaca CLI provider catalog: ${err.message}`);
    return res.json({ success: true, templates: [] });
  }
});

// GET /api/chat/suggestions
router.get('/suggestions', (req, res) => {
  res.json({
    success: true,
    data: SUGGESTIONS,
  });
});

// ==========================================
// SESSION MANAGEMENT & SYNCHRONIZATION ROUTES
// ==========================================

// GET /api/chat/sessions (Retrieve all sessions & active session ID; ?summary=1 omits messages)
router.get('/sessions', (req, res) => {
  try {
    const data = getAllSessions();
    const isSummary = req.query.summary === '1' || req.query.summary === 'true';
    const rawSessions = data.sessions || [];
    const sessions = isSummary
      ? rawSessions.map((s) => {
          const msgs = Array.isArray(s.messages) ? s.messages : [];
          const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
          const preview = typeof lastMsg?.content === 'string'
            ? lastMsg.content.replace(/\s+/g, ' ').trim()
            : '';
          return {
            id: s.id,
            title: s.title,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
            workspaceRoot: s.workspaceRoot ?? s.projectPath ?? null,
            projectPath: s.projectPath ?? s.workspaceRoot ?? null,
            projectName: s.projectName ?? null,
            source: s.source || 'web',
            cliSessionPath: s.cliSessionPath ?? s.cliSessionFile ?? null,
            messageCount: msgs.length,
            lastMessagePreview: preview.length > 140 ? `${preview.slice(0, 140)}…` : preview,
          };
        })
      : rawSessions;
    res.json({
      success: true,
      sessions,
      activeSessionId: data.activeSessionId || null,
      updatedAt: data.updatedAt || Date.now(),
    });
  } catch (err) {
    logger.error(`Error getting sessions: ${err.message}`, { error: err.message }, 'API', 'errors');
    res.status(500).json({ success: false, message: 'Gagal memuat sesi obrolan.' });
  }
});

// GET /api/chat/events (SSE stream notifying clients when CLI or web sessions change on disk)
router.get('/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  let debounceTimer = null;
  const watchers = [];

  const emitUpdate = () => {
    if (closed || res.writableEnded) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (closed || res.writableEnded) return;
      try {
        res.write(`data: ${JSON.stringify({ type: 'sessions_updated', ts: Date.now() })}\n\n`);
        if (typeof res.flush === 'function') res.flush();
      } catch {}
    }, 300);
  };

  const cliSessionsDir = path.join(os.homedir(), '.orion-cli', 'agent', 'sessions');
  if (fs.existsSync(cliSessionsDir)) {
    try {
      watchers.push(fs.watch(cliSessionsDir, { recursive: true }, emitUpdate));
    } catch {
      try {
        watchers.push(fs.watch(cliSessionsDir, emitUpdate));
      } catch {}
    }
  }

  ensureConfigDir();
  try {
    watchers.push(
      fs.watch(orionConfigDir, (_eventType, filename) => {
        if (!filename || filename === 'sessions.json') emitUpdate();
      })
    );
  } catch {
    const sessionsFilePath = path.join(orionConfigDir, 'sessions.json');
    if (fs.existsSync(sessionsFilePath)) {
      try {
        watchers.push(fs.watch(sessionsFilePath, emitUpdate));
      } catch {}
    }
  }

  const keepAliveInterval = setInterval(() => {
    if (closed || res.writableEnded) {
      clearInterval(keepAliveInterval);
      return;
    }
    try {
      res.write(': keep-alive\n\n');
      if (typeof res.flush === 'function') res.flush();
    } catch {
      clearInterval(keepAliveInterval);
    }
  }, 25000);

  req.on('close', () => {
    closed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    clearInterval(keepAliveInterval);
    for (const w of watchers) {
      try {
        w.close();
      } catch {}
    }
  });
});

// POST /api/chat/sessions (Sync all sessions from View)
router.post('/sessions', (req, res) => {
  try {
    const { sessions = [], activeSessionId = null } = req.body;
    const synced = syncAllSessions({ sessions, activeSessionId });
    res.json({
      success: true,
      sessions: synced.sessions,
      activeSessionId: synced.activeSessionId,
      updatedAt: synced.updatedAt,
      message: 'Sesi berhasil disinkronkan.',
    });
  } catch (err) {
    logger.error(`Error syncing sessions: ${err.message}`, { error: err.message }, 'API', 'errors');
    res.status(500).json({ success: false, message: 'Gagal menyinkronkan sesi.' });
  }
});

// POST /api/chat/sessions/new (Create a new session)
router.post('/sessions/new', (req, res) => {
  try {
    const { title, projectPath, projectName } = req.body;
    const session = createSession({ title, projectPath, projectName });
    res.json({
      success: true,
      session,
      activeSessionId: session.id,
      message: 'Sesi baru berhasil dibuat.',
    });
  } catch (err) {
    logger.error(`Error creating session: ${err.message}`, { error: err.message }, 'API', 'errors');
    res.status(500).json({ success: false, message: 'Gagal membuat sesi baru.' });
  }
});

// PUT /api/chat/sessions/active (Set active session)
router.put('/sessions/active', (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) {
      return res.status(400).json({ success: false, message: 'sessionId wajib diisi.' });
    }
    const ok = setActiveSessionId(sessionId);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Sesi tidak ditemukan.' });
    }
    const all = getAllSessions();
    res.json({ success: true, activeSessionId: sessionId, updatedAt: all.updatedAt || Date.now() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/chat/sessions/:id (Get single session by ID)
router.get('/sessions/:id', (req, res) => {
  try {
    const session = getSessionById(req.params.id);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Sesi tidak ditemukan.' });
    }
    res.json({ success: true, session });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/chat/sessions/:id (Rename session)
router.put('/sessions/:id', (req, res) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Judul tidak boleh kosong.' });
    }
    const ok = renameSession(req.params.id, title);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Sesi tidak ditemukan.' });
    }
    res.json({ success: true, message: 'Judul sesi berhasil diperbarui.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/chat/sessions/:id (Delete session)
router.delete('/sessions/:id', (req, res) => {
  try {
    const result = deleteSession(req.params.id);
    res.json({
      success: true,
      activeSessionId: result.activeSessionId,
      message: 'Sesi berhasil dihapus.',
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/chat/sessions/:id/messages (Append message to session)
router.post('/sessions/:id/messages', (req, res) => {
  try {
    const { message } = req.body;
    if (!message || !message.content) {
      return res.status(400).json({ success: false, message: 'Pesan tidak valid.' });
    }
    const result = appendMessageToSession(req.params.id, message);
    res.json({
      success: true,
      session: result.session,
      message: result.message,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/chat/sessions/:id/messages (Clear messages in session)
router.delete('/sessions/:id/messages', (req, res) => {
  try {
    const ok = clearSessionMessages(req.params.id);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Sesi tidak ditemukan.' });
    }
    res.json({ success: true, message: 'Pesan dalam sesi berhasil dibersihkan.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

export default router;
