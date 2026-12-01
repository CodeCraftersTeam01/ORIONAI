import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { getModelReasoningProfile } from '../../server/src/services/aiService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MANAGED_START = '  # orion-managed:start';
const MANAGED_END = '  # orion-managed:end';

function slugifyProvider(name, fallbackId) {
  const base = String(name || fallbackId || 'orion')
    .toLowerCase()
    .replace(/\(official\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || String(fallbackId || 'orion').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
}

function readServerEnvApiKey() {
  if (process.env.AI_API_KEY?.trim()) return process.env.AI_API_KEY.trim();
  const envPath = path.resolve(__dirname, '../../server/.env');
  try {
    if (!fs.existsSync(envPath)) return '';
    const content = fs.readFileSync(envPath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq !== -1 && trimmed.slice(0, eq).trim() === 'AI_API_KEY') {
        return trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      }
    }
  } catch {}
  return '';
}

function readCredentialsApiKey(orionDir) {
  const credPath = path.join(orionDir, 'credentials.json');
  try {
    if (fs.existsSync(credPath)) {
      const creds = JSON.parse(fs.readFileSync(credPath, 'utf8'));
      if (creds?.apiKey && typeof creds.apiKey === 'string') {
        return creds.apiKey.trim();
      }
    }
  } catch {}
  return '';
}

function yStr(val) {
  return JSON.stringify(String(val ?? ''));
}

const EFFORT_SUFFIX_RE = /:(off|auto|minimal|min|low|medium|high|xhigh|max|inherit)$/i;

export function stripEffortSuffix(modelRef) {
  const raw = String(modelRef || '').trim();
  if (!raw) return { cleanModel: '', suffixEffort: null };
  const match = raw.match(EFFORT_SUFFIX_RE);
  if (!match) return { cleanModel: raw, suffixEffort: null };
  const eff = match[1].toLowerCase();
  const normalized = eff === 'min' ? 'minimal' : eff === 'inherit' ? null : eff;
  return {
    cleanModel: raw.slice(0, raw.length - match[0].length),
    suffixEffort: normalized,
  };
}

const CONCRETE_EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

function mapEffortId(tierId) {
  const k = String(tierId || '').toLowerCase().trim();
  if (k === 'min') return 'minimal';
  if (k === 'ultra') return 'xhigh';
  if (['off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(k)) return k;
  return 'medium';
}

function renderProviderYamlBlock(entries) {
  const lines = [MANAGED_START];
  for (const entry of entries) {
    lines.push(`  ${entry.slug}:`);
    lines.push(`    baseUrl: ${yStr(entry.baseUrl)}`);
    if (entry.apiKey) {
      lines.push(`    apiKey: ${yStr(entry.apiKey)}`);
    } else {
      lines.push(`    auth: "none"`);
    }
    lines.push(`    api: ${yStr(entry.apiType || 'openai-completions')}`);
    lines.push(`    authHeader: true`);
    lines.push(`    models:`);
    for (const m of entry.models) {
      lines.push(`      - id: ${yStr(m.id)}`);
      if (m.name && m.name !== m.id) {
        lines.push(`        name: ${yStr(m.name)}`);
      }
      lines.push(`        input: ["text", "image"]`);
      lines.push(`        reasoning: ${m.reasoning ? 'true' : 'false'}`);
      if (m.reasoning && Array.isArray(m.efforts) && m.efforts.length > 0) {
        lines.push(`        thinking:`);
        lines.push(`          mode: "effort"`);
        lines.push(`          efforts: [${m.efforts.map((e) => yStr(e)).join(', ')}]`);
      }
    }
  }
  lines.push(MANAGED_END);
  return lines.join('\n');
}

/**
 * Sync Orion Agent providers from ~/.orion/providers.json (+ credentials.json / .env)
 * into ~/.orion-cli/agent/models.yml so the ported Orion CLI engine immediately sees
 * all active providers, API keys, and models configured in Orion Web/CLI.
 */
export function syncOrionProvidersToCli() {
  const home = os.homedir();
  const orionDir = path.join(home, '.orion');
  const providersJsonPath = path.join(orionDir, 'providers.json');
  const engineAgentDir = path.join(home, '.orion-cli', 'agent');
  const modelsYmlPath = path.join(engineAgentDir, 'models.yml');

  if (!fs.existsSync(providersJsonPath)) {
    return { synced: false, reason: 'no_orion_providers', modelsYmlPath, providersCount: 0, modelsCount: 0 };
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(providersJsonPath, 'utf8'));
  } catch (err) {
    return { synced: false, reason: `invalid_providers_json: ${err.message}`, modelsYmlPath, providersCount: 0, modelsCount: 0 };
  }

  const providers = Array.isArray(data?.providers) ? data.providers : [];
  const rawSelectedModelId = typeof data?.selectedModel === 'string' && data.selectedModel.includes('::')
    ? data.selectedModel.split('::').slice(1).join('::')
    : data?.selectedModel || '';
  const { cleanModel: selectedModelId } = stripEffortSuffix(rawSelectedModelId);
  const fallbackKey = readCredentialsApiKey(orionDir) || readServerEnvApiKey();

  const seenSlugs = new Set();
  const mappedProviders = [];
  let totalModels = 0;

  for (const prov of providers) {
    if (!prov || String(prov.id || '').startsWith('cli-')) continue;
    if (typeof prov.baseUrl !== 'string' || !prov.baseUrl.trim()) continue;
    const rawModels = Array.isArray(prov.models) ? prov.models : [];
    // Filter out CLI-native models (which CLI already loads from agent.db/models.db)
    const customModels = rawModels.filter((m) => !(typeof m === 'object' && m?.fromCli));
    const enabledModels = customModels.filter((m) => {
      if (!m) return false;
      if (typeof m === 'string') return true;
      if (m.enabled) return true;
      return selectedModelId && m.id === selectedModelId;
    });

    if (enabledModels.length === 0) continue;

    let apiKey = prov.apiKeys?.find((k) => k?.active && k?.key?.trim() && k.key.trim() !== '__cli_managed__')?.key?.trim() ||
      (prov.apiKey && prov.apiKey.trim() !== '__cli_managed__' ? prov.apiKey.trim() : '');
    const isOrionOfficial = prov.id === 'orion' || prov.templateId === 'orion' || /official|orion/i.test(prov.name || '');
    if (!apiKey && isOrionOfficial) {
      apiKey = fallbackKey;
    }
    // Skip writing providers without any custom key if managed solely by CLI auth
    if (!apiKey && prov.fromCliAuth) continue;

    let slug = slugifyProvider(prov.name, prov.id);
    while (seenSlugs.has(slug)) {
      slug = `${slug}-${mappedProviders.length + 1}`;
    }
    seenSlugs.add(slug);

    const seenModelIds = new Set();
    const normalizedModels = [];
    for (const rawM of enabledModels) {
      const modId = typeof rawM === 'string' ? rawM : rawM.id;
      if (!modId || seenModelIds.has(modId)) continue;
      seenModelIds.add(modId);

      const modName = typeof rawM === 'string' ? rawM : (rawM.displayName || rawM.name || modId);
      const profile = getModelReasoningProfile(modId, typeof rawM === 'object' ? rawM : null);
      const efforts = Array.from(
        new Set((profile.tiers || []).map((t) => mapEffortId(t.id)).filter((eff) => CONCRETE_EFFORTS.has(eff)))
      );

      normalizedModels.push({
        id: modId,
        name: modName,
        reasoning: Boolean(profile.supported),
        efforts,
      });
      totalModels++;
    }

    if (normalizedModels.length > 0) {
      let resolvedBaseUrl = prov.baseUrl.trim().replace(/\/+$/, '');
      if (isOrionOfficial && /pi\.leopard-gila\.ts\.net|ubuntu\.leopard-gila\.ts\.net/i.test(resolvedBaseUrl)) {
        resolvedBaseUrl = (process.env.AI_BASE_URL || 'https://api.orion.ai.id/v1').trim().replace(/\/+$/, '');
      }
      mappedProviders.push({
        origId: prov.id,
        cliProviderId: prov.cliProviderId || null,
        slug,
        apiType: prov.apiType === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions',
        baseUrl: resolvedBaseUrl,
        apiKey,
        models: normalizedModels,
      });
    }
  }

  if (!fs.existsSync(engineAgentDir)) {
    fs.mkdirSync(engineAgentDir, { recursive: true });
  }

  let defaultModelRef = null;
  if (selectedModelId) {
    const selectedProvPrefix = typeof data?.selectedModel === 'string' && data.selectedModel.includes('::')
      ? data.selectedModel.split('::')[0]
      : null;
    const rawParentProv = selectedProvPrefix ? providers.find((p) => p.id === selectedProvPrefix) : null;
    const isSelectedFromCliModel = rawParentProv && Array.isArray(rawParentProv.models) && rawParentProv.models.some((m) => m && m.id === selectedModelId && m.fromCli);
    if (selectedProvPrefix && selectedProvPrefix.startsWith('cli-')) {
      defaultModelRef = `${selectedProvPrefix.slice(4)}/${selectedModelId}`;
    } else if (isSelectedFromCliModel && rawParentProv?.cliProviderId) {
      defaultModelRef = `${rawParentProv.cliProviderId}/${selectedModelId}`;
    } else if (mappedProviders.length > 0) {
      const matchedProv =
        mappedProviders.find((p) => (selectedProvPrefix && p.origId === selectedProvPrefix) || p.models.some((m) => m.id === selectedModelId)) ||
        mappedProviders[0];
      if (matchedProv) {
        defaultModelRef = `${matchedProv.slug}/${selectedModelId}`;
      }
    }
  }
  const thinkingLevel = data?.reasoningTier ? mapEffortId(data.reasoningTier) : null;

  if (mappedProviders.length === 0) {
    const configYmlPath = syncConfigYmlSelection(engineAgentDir, defaultModelRef, thinkingLevel);
    return {
      synced: Boolean(defaultModelRef || thinkingLevel),
      reason: 'no_custom_models',
      modelsYmlPath,
      configYmlPath,
      defaultModelRef,
      thinkingLevel,
      providersCount: 0,
      modelsCount: 0,
    };
  }

  const managedBlock = renderProviderYamlBlock(mappedProviders);
  let nextContent = '';

  if (fs.existsSync(modelsYmlPath)) {
    const existing = fs.readFileSync(modelsYmlPath, 'utf8');
    const startIdx = existing.indexOf(MANAGED_START);
    const endIdx = existing.indexOf(MANAGED_END);
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      nextContent =
        existing.slice(0, startIdx) +
        managedBlock +
        existing.slice(endIdx + MANAGED_END.length);
    } else if (/^providers:\s*$/m.test(existing)) {
      nextContent = existing.replace(/^providers:\s*$/m, `providers:\n${managedBlock}`);
    } else {
      const sep = existing.endsWith('\n') || existing.length === 0 ? '' : '\n';
      nextContent = `${existing}${sep}providers:\n${managedBlock}\n`;
    }
  } else {
    nextContent = `providers:\n${managedBlock}\n`;
  }

  fs.writeFileSync(modelsYmlPath, nextContent, 'utf8');
  const configYmlPath = syncConfigYmlSelection(engineAgentDir, defaultModelRef, thinkingLevel);

  return {
    synced: true,
    modelsYmlPath,
    configYmlPath,
    defaultModelRef,
    thinkingLevel,
    providersCount: mappedProviders.length,
    modelsCount: totalModels,
  };
}

function syncConfigYmlSelection(engineAgentDir, defaultModelRef, thinkingLevel) {
  const configYmlPath = path.join(engineAgentDir, 'config.yml');
  let content = fs.existsSync(configYmlPath) ? fs.readFileSync(configYmlPath, 'utf8') : '';

  if (defaultModelRef) {
    const { cleanModel: cleanRef } = stripEffortSuffix(defaultModelRef);
    const inlineLine = `modelRoles: { default: ${cleanRef} }`;
    if (/^modelRoles:\s*\{[^}]*\}/m.test(content)) {
      content = content.replace(/^modelRoles:\s*\{[^}]*\}/m, inlineLine);
    } else if (/^modelRoles:\s*$/m.test(content)) {
      if (/^modelRoles:\s*\n\s+default:.*$/m.test(content)) {
        content = content.replace(/^modelRoles:\s*\n\s+default:.*$/m, inlineLine);
      } else {
        content = content.replace(/^modelRoles:\s*$/m, inlineLine);
      }
    } else {
      content = `${inlineLine}\n${content}`;
    }
  }

  if (thinkingLevel) {
    const thinkLine = `defaultThinkingLevel: ${thinkingLevel}`;
    if (/^defaultThinkingLevel:.*$/m.test(content)) {
      content = content.replace(/^defaultThinkingLevel:.*$/m, thinkLine);
    } else {
      const sep = content.endsWith('\n') || content.length === 0 ? '' : '\n';
      content = `${content}${sep}${thinkLine}\n`;
    }
  }

  fs.writeFileSync(configYmlPath, content, 'utf8');
  return configYmlPath;
}

export function readCliActiveSelection() {
  const configYmlPath = path.join(os.homedir(), '.orion-cli', 'agent', 'config.yml');
  if (!fs.existsSync(configYmlPath)) return null;
  try {
    const stat = fs.statSync(configYmlPath);
    const content = fs.readFileSync(configYmlPath, 'utf8');
    let defaultModel = null;
    const inlineMatch = content.match(/^modelRoles:\s*\{[^}]*\bdefault:\s*([^,\s}]+)/m);
    if (inlineMatch) {
      defaultModel = inlineMatch[1].replace(/^["']|["']$/g, '').trim();
    } else {
      const blockMatch = content.match(/^modelRoles:\s*\n(?:\s+(?!default:)[^\n]*\n)*\s+default:\s*([^\s#\n]+)/m);
      if (blockMatch) {
        defaultModel = blockMatch[1].replace(/^["']|["']$/g, '').trim();
      }
    }
    const { cleanModel: cleanDefaultModel, suffixEffort } = stripEffortSuffix(defaultModel);
    const thinkMatch = content.match(/^defaultThinkingLevel:\s*([^\s#\n]+)/m);
    const rawThinking = thinkMatch ? thinkMatch[1].replace(/^["']|["']$/g, '').trim().toLowerCase() : null;
    const thinkingLevel = suffixEffort || (rawThinking ? mapEffortId(rawThinking) : null);
    return {
      mtimeMs: stat.mtimeMs,
      defaultModel: cleanDefaultModel || null,
      thinkingLevel,
      configYmlPath,
    };
  } catch {
    return null;
  }
}
