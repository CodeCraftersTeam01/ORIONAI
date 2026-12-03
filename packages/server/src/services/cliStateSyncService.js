import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { logger } from './loggerService.js';

const CLI_AGENT_DIR = path.join(os.homedir(), '.orion-cli', 'agent');
const CLI_AGENT_DB = path.join(CLI_AGENT_DIR, 'agent.db');
const CLI_MODELS_DB = path.join(CLI_AGENT_DIR, 'models.db');
const CLI_SESSIONS_DIR = path.join(CLI_AGENT_DIR, 'sessions');
const CLI_MCP_FILE = path.join(CLI_AGENT_DIR, 'mcp.json');

const FRIENDLY_PROVIDER_NAMES = {
  orion: 'Orion AI (Official)',
  'openai-codex': 'ChatGPT Plus/Pro (CLI)',
  anthropic: 'Anthropic Claude (CLI)',
  'anthropic-long-lived': 'Anthropic Claude (CLI)',
  openrouter: 'OpenRouter (CLI)',
  google: 'Google Gemini (CLI)',
  deepseek: 'DeepSeek (CLI)',
  zai: 'Z.AI GLM (CLI)',
  'zai-coding-plan': 'Z.AI Coding Plan (CLI)',
  'github-copilot': 'GitHub Copilot (CLI)',
  cursor: 'Cursor (CLI)',
};

const DEFAULT_BASE_URLS = {
  orion: process.env.AI_BASE_URL || 'https://api.orion.ai.id/v1',
  deepseek: 'https://api.deepseek.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
};

function formatCliProviderName(providerId) {
  if (FRIENDLY_PROVIDER_NAMES[providerId]) return FRIENDLY_PROVIDER_NAMES[providerId];
  const label = String(providerId || 'cli')
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return `${label} (CLI)`;
}

function mapEffortsToUiTiers(efforts) {
  if (!Array.isArray(efforts) || efforts.length === 0) return [];
  const labelMap = {
    minimal: { id: 'minimal', name: 'Min', desc: 'Very brief reasoning (~1k tokens)' },
    low: { id: 'low', name: 'Low', desc: 'Light reasoning (~2k tokens)' },
    medium: { id: 'medium', name: 'Medium', desc: 'Moderate reasoning (~8k tokens)' },
    high: { id: 'high', name: 'High', desc: 'Deep reasoning (~16k tokens)' },
    xhigh: { id: 'xhigh', name: 'XHigh', desc: 'Extended reasoning (~32k tokens) · Agent Swarm (tugas kompleks)' },
    max: { id: 'max', name: 'Max', desc: 'Maximum reasoning · Agent Swarm (orkestrasi paralel)' },
  };
  const seen = new Set(['off', 'auto']);
  const tiers = [
    { id: 'off', name: 'Off', desc: 'No reasoning' },
    { id: 'auto', name: 'Auto', desc: 'Auto-detect per prompt' },
  ];
  for (const eff of efforts) {
    const raw = String(eff || '').toLowerCase().trim();
    const mapped = labelMap[raw === 'min' ? 'minimal' : raw];
    if (mapped && !seen.has(mapped.id)) {
      seen.add(mapped.id);
      tiers.push(mapped);
    }
  }
  return tiers;
}

function openReadOnlyDb(dbPath) {
  if (!fs.existsSync(dbPath)) return null;
  try {
    return new DatabaseSync(dbPath, { readOnly: true, timeout: 1500 });
  } catch {
    return null;
  }
}

/**
 * Read active logged-in CLI providers from ~/.orion-cli/agent/agent.db (without exposing secret credential data)
 * and hydrate their cached models from ~/.orion-cli/agent/models.db.
 */
export function getCliLoggedInProviders() {
  const agentDb = openReadOnlyDb(CLI_AGENT_DB);
  if (!agentDb) return [];

  let authRows = [];
  try {
    authRows = agentDb
      .prepare(
        `SELECT provider, credential_type, MAX(updated_at) AS updated_at
         FROM auth_credentials
         WHERE disabled_cause IS NULL
         GROUP BY provider
         ORDER BY updated_at DESC`
      )
      .all();
  } catch (err) {
    logger.warn(`Gagal membaca auth_credentials CLI: ${err.message}`);
    return [];
  } finally {
    try {
      agentDb.close();
    } catch {}
  }

  if (authRows.length === 0) return [];

  const modelsDb = openReadOnlyDb(CLI_MODELS_DB);
  let cacheRows = [];
  if (modelsDb) {
    try {
      cacheRows = modelsDb
        .prepare('SELECT provider_id, models, updated_at FROM model_cache ORDER BY updated_at DESC')
        .all();
    } catch (err) {
      logger.warn(`Gagal membaca model_cache CLI: ${err.message}`);
    } finally {
      try {
        modelsDb.close();
      } catch {}
    }
  }

  const results = [];
  for (const row of authRows) {
    const provId = row.provider;
    if (!provId) continue;

    // Match exact provider_id first, then prefix like "<provId>:"
    const cacheEntry =
      cacheRows.find((c) => c.provider_id === provId) ||
      cacheRows.find((c) => c.provider_id.startsWith(`${provId}:`));

    let cachedModels = [];
    if (cacheEntry?.models) {
      try {
        const parsed = JSON.parse(cacheEntry.models);
        if (Array.isArray(parsed)) cachedModels = parsed;
      } catch {}
    }

    const baseUrl =
      cachedModels.find((m) => m?.baseUrl)?.baseUrl ||
      DEFAULT_BASE_URLS[provId] ||
      '';

    const mappedModels = cachedModels
      .filter((m) => m && m.id && (!m.kind || m.kind === 'chat'))
      .map((m) => {
        const tiers = mapEffortsToUiTiers(m.thinking?.efforts);
        const supportsReasoning = Boolean(m.reasoning || tiers.length > 0);
        return {
          id: m.id,
          name: m.name || m.id,
          displayName: m.name || m.id,
          enabled: true,
          reasoning: supportsReasoning,
          supportsReasoning,
          reasoningTiers: tiers,
          thinking: m.thinking,
          capabilities: {
            reasoning: supportsReasoning,
            thinking: supportsReasoning,
            reasoningTiers: tiers,
            contextWindow: m.contextWindow,
          },
        };
      });

    // If CLI is logged in to Orion but model_cache hasn't populated yet, include default entry
    if (mappedModels.length === 0 && provId === 'orion') {
      const defaultTiers = mapEffortsToUiTiers(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
      mappedModels.push({
        id: 'orion',
        name: 'Orion Router',
        displayName: 'Orion Router',
        enabled: true,
        reasoning: true,
        supportsReasoning: true,
        reasoningTiers: defaultTiers,
        capabilities: {
          reasoning: true,
          thinking: true,
          reasoningTiers: defaultTiers,
        },
      });
    }

    results.push({
      id: `cli-${provId}`,
      cliProviderId: provId,
      fromCliAuth: true,
      credentialType: row.credential_type || 'api_key',
      name: formatCliProviderName(provId),
      category: 'Orion CLI (Auto-Login)',
      baseUrl,
      apiKey: '__cli_managed__',
      requiresApiKey: false,
      hideBaseUrl: provId === 'orion',
      models: mappedModels,
      updatedAt: (row.updated_at || 0) * 1000,
    });
  }

  return results;
}

const parsedSessionCache = new Map();
const MAX_TOOL_RESULT_CHARS = 12000;

function capToolText(str) {
  if (typeof str !== 'string' || str.length <= MAX_TOOL_RESULT_CHARS) return str;
  return `${str.slice(0, MAX_TOOL_RESULT_CHARS)}\n... [truncated]`;
}

function collectJsonlFiles(dir, out = [], depth = 0) {
  if (!fs.existsSync(dir)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Only recurse into top-level cwd slug folders (depth 0 -> depth 1),
      // excluding nested subagent session directories (<session-id>/*.jsonl).
      if (depth < 1) {
        collectJsonlFiles(full, out, depth + 1);
      }
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = fs.statSync(full);
        out.push({ filePath: full, mtimeMs: stat.mtimeMs, size: stat.size });
      } catch {}
    }
  }
  return out;
}

function parseCliSessionFile(filePath, mtimeMs, size) {
  const cached = parsedSessionCache.get(filePath);
  if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
    return cached.session;
  }

  let raw = '';
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split('\n').filter(Boolean);
  let headerId = null;
  let continuationOf = null;
  let cwd = null;
  let createdAt = null;
  let explicitTitle = '';
  let lastModel = null;
  const messages = [];

  for (const line of lines) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type === 'title' && typeof rec.title === 'string' && rec.title.trim()) {
      explicitTitle = rec.title.trim();
    } else if (rec.type === 'session') {
      headerId = rec.id || headerId;
      continuationOf = rec.continuationOf || continuationOf;
      cwd = rec.cwd || cwd;
      createdAt = rec.timestamp || createdAt;
    } else if (rec.type === 'model_change' && rec.model) {
      lastModel = rec.model;
    } else if (rec.type === 'message' && rec.message) {
      const msg = rec.message;
      const role = msg.role;

      if (role === 'toolResult') {
        const lastMsg = messages[messages.length - 1];
        if (lastMsg && lastMsg.role === 'assistant' && Array.isArray(lastMsg.toolCalls)) {
          const tcId = msg.toolCallId || msg.tool_call_id;
          let resultText = '';
          if (typeof msg.content === 'string') {
            resultText = msg.content;
          } else if (Array.isArray(msg.content)) {
            resultText = msg.content
              .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
              .map((b) => b.text)
              .join('\n');
          }
          resultText = capToolText(resultText);
          const isErr = Boolean(msg.isError);
          const matchTc = tcId ? lastMsg.toolCalls.find((t) => t.id === tcId) : lastMsg.toolCalls[lastMsg.toolCalls.length - 1];
          if (matchTc) {
            const lowerTool = String(matchTc.tool || '').toLowerCase();
            matchTc.status = isErr ? 'error' : 'completed';
            const details = msg.details && typeof msg.details === 'object' ? msg.details : null;
            let swarm = null;
            if (details && (Array.isArray(details.results) || Array.isArray(details.progress))) {
              const items = Array.isArray(details.results) && details.results.length > 0 ? details.results : (details.progress || []);
              if (items.length > 0) {
                const workers = items.map((r, idx) => ({
                  index: typeof r.index === 'number' ? r.index : idx,
                  id: r.id || r.name || `worker-${idx + 1}`,
                  agent: r.agent || 'task',
                  status: r.aborted ? 'aborted' : (r.status || (r.exitCode === 0 ? 'completed' : 'failed')),
                  isolated: Boolean(r.worktree || r.branch || r.patchApplied || r.isolated),
                  assignment: r.assignment || r.task || r.description || '',
                  lastIntent: r.lastIntent || null,
                  durationMs: typeof r.durationMs === 'number' ? r.durationMs : 0,
                  output: typeof r.output === 'string' ? r.output.slice(0, 4000) : '',
                  error: typeof r.error === 'string' ? r.error : '',
                  worktree: r.branch || r.worktree || null,
                  completionPercent: r.exitCode === 0 || r.status === 'completed' ? 100 : null,
                }));
                const completed = workers.filter((w) => w.status === 'completed').length;
                const failed = workers.filter((w) => w.status === 'failed' || w.status === 'aborted').length;
                const running = workers.filter((w) => w.status === 'running' || w.status === 'pending').length;
                swarm = {
                  title: String(matchTc.args?.context || matchTc.args?.task || 'Agent Swarm').split('\n')[0].trim().slice(0, 72),
                  total: workers.length,
                  running,
                  completed,
                  failed,
                  isolatedCount: workers.filter((w) => w.isolated || w.worktree).length,
                  workers,
                };
              }
            }
            matchTc.result = isErr
              ? { error: resultText || 'Tool execution failed.', ...(swarm ? { swarm } : {}) }
              : lowerTool === 'bash' || lowerTool === 'run_command'
                ? { stdout: resultText, ...(swarm ? { swarm } : {}) }
                : {
                    path: matchTc.args?.path || matchTc.args?.file_path || details?.path || undefined,
                    content: resultText,
                    ...(swarm ? { swarm } : {}),
                  };
            if (Array.isArray(lastMsg.timeline)) {
              const tlItem = lastMsg.timeline.find((it) => it.kind === 'tool' && it.id === matchTc.id);
              if (tlItem) {
                tlItem.toolCall = { ...matchTc };
              }
            }
          }
        }
        continue;
      }

      if (role !== 'user' && role !== 'assistant') continue;

      let text = '';
      let thought = '';
      const toolCalls = [];

      if (typeof msg.content === 'string') {
        text = msg.content;
      } else if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (!block) continue;
          if (block.type === 'text' && typeof block.text === 'string') {
            text += (text ? '\n' : '') + block.text;
          } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
            thought += (thought ? '\n' : '') + block.thinking;
          } else if (block.type === 'toolCall') {
            toolCalls.push({
              id: block.id || `tc-${messages.length}-${toolCalls.length}`,
              tool: block.name || 'tool',
              args: block.arguments || {},
              status: 'completed',
            });
          }
        }
      }

      if (!text.trim() && !thought.trim() && toolCalls.length === 0) continue;

      const timeline = [];
      if (thought.trim()) {
        timeline.push({ kind: 'thought', id: `thought-${rec.id || messages.length}`, step: 1, thought, isStreaming: false });
      }
      for (const tc of toolCalls) {
        timeline.push({ kind: 'tool', id: tc.id, toolCall: tc });
      }

      const prevMsg = messages[messages.length - 1];
      if (role === 'assistant' && prevMsg && prevMsg.role === 'assistant') {
        if (thought.trim() || timeline.length > 0) {
          prevMsg.timeline = [...(prevMsg.timeline || []), ...timeline];
        }
        if (toolCalls.length > 0) {
          prevMsg.toolCalls = [...(prevMsg.toolCalls || []), ...toolCalls];
        }
        if (text.trim()) {
          prevMsg.content = prevMsg.content && prevMsg.content.trim()
            ? `${prevMsg.content}\n\n${text}`
            : text;
        }
        if (msg.model || lastModel) {
          prevMsg.model = msg.model || lastModel;
        }
        prevMsg.timestamp = rec.timestamp || prevMsg.timestamp;
      } else {
        messages.push({
          id: rec.id || `cli-msg-${messages.length}`,
          role,
          content: text,
          timestamp: rec.timestamp || createdAt || new Date(mtimeMs).toISOString(),
          ...(msg.model || lastModel ? { model: msg.model || lastModel } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
          ...(timeline.length > 0 ? { timeline } : {}),
        });
      }
    }
  }

  if (messages.length === 0) {
    parsedSessionCache.set(filePath, { mtimeMs, size, session: null });
    return null;
  }

  const fallbackId = path.basename(filePath, '.jsonl').split('_').pop();
  const sessionId = headerId || fallbackId;
  const firstUser = messages.find((m) => m.role === 'user')?.content || '';
  const strippedExplicit = explicitTitle.replace(/^[\uE000-\uF8FF\u{F0000}-\u{FFFFD}]+\s*/u, '').trim();
  const cleanTitle = strippedExplicit || firstUser.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 36) || 'Sesi Orion CLI';

  const session = {
    id: `cli-${sessionId}`,
    cliSessionId: sessionId,
    cliSessionFile: filePath,
    continuationOf,
    source: 'cli',
    title: cleanTitle.length === 36 && firstUser.length > 36 ? `${cleanTitle}...` : cleanTitle,
    createdAt: createdAt || new Date(mtimeMs).toISOString(),
    updatedAt: new Date(mtimeMs).toISOString(),
    projectPath: cwd || null,
    projectName: cwd ? path.basename(cwd) : null,
    messages,
  };
  parsedSessionCache.set(filePath, { mtimeMs, size, session });
  return session;
}

/**
 * Load recent CLI conversations from ~/.orion-cli/agent/sessions/**\/*.jsonl.
 */
export function getCliSessions(limit = 40) {
  const files = collectJsonlFiles(CLI_SESSIONS_DIR);
  const activePaths = new Set(files.map((f) => f.filePath));
  for (const cachedPath of parsedSessionCache.keys()) {
    if (!activePaths.has(cachedPath)) {
      parsedSessionCache.delete(cachedPath);
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const parsed = [];
  for (const f of files.slice(0, Math.max(limit * 3, 120))) {
    const sess = parseCliSessionFile(f.filePath, f.mtimeMs, f.size);
    if (sess) parsed.push(sess);
  }
  const supersededIds = new Set(parsed.map((s) => s.continuationOf).filter(Boolean));
  return parsed.filter((s) => !supersededIds.has(s.cliSessionId)).slice(0, limit);
}

/**
 * Resolve a `cli-<id>` or raw session ID to its CLI `.jsonl` path.
 */
export function findCliSessionFile(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') return null;
  const rawId = sessionId.startsWith('cli-') ? sessionId.slice(4) : sessionId;
  if (!rawId) return null;
  const files = collectJsonlFiles(CLI_SESSIONS_DIR);
  const match = files.find((f) => path.basename(f.filePath).includes(rawId));
  return match ? match.filePath : null;
}

/**
 * Sync enabled MCP server definitions from Orion Web UI to ~/.orion-cli/agent/mcp.json.
 */
export function syncMcpServersToCli(servers = []) {
  try {
    if (!fs.existsSync(CLI_AGENT_DIR)) {
      fs.mkdirSync(CLI_AGENT_DIR, { recursive: true });
    }
    let existing = { mcpServers: {} };
    if (fs.existsSync(CLI_MCP_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(CLI_MCP_FILE, 'utf8'));
        if (parsed && typeof parsed.mcpServers === 'object' && parsed.mcpServers !== null) {
          existing = parsed;
        }
      } catch {}
    }

    const nextServers = {};
    // Preserve CLI-native entries not tagged as orion-managed
    for (const [k, v] of Object.entries(existing.mcpServers || {})) {
      if (v && !v._orionManaged) {
        nextServers[k] = v;
      }
    }

    for (const srv of servers) {
      if (!srv || !srv.enabled || srv.isBuiltin) continue;
      const key = String(srv.id || srv.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!key) continue;

      if (srv.transport === 'sse' || srv.transport === 'http' || srv.url) {
        nextServers[key] = {
          url: srv.url,
          ...(srv.headers ? { headers: srv.headers } : {}),
          _orionManaged: true,
        };
      } else if (srv.command) {
        nextServers[key] = {
          command: srv.command,
          args: Array.isArray(srv.args) ? srv.args : [],
          ...(srv.env && Object.keys(srv.env).length > 0 ? { env: srv.env } : {}),
          _orionManaged: true,
        };
      }
    }

    fs.writeFileSync(CLI_MCP_FILE, JSON.stringify({ ...existing, mcpServers: nextServers }, null, 2), 'utf8');
    return true;
  } catch (err) {
    logger.warn(`Gagal sync MCP servers ke CLI: ${err.message}`);
    return false;
  }
}
