import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import readline from 'readline';
import { execSync, spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { syncOrionProvidersToCli } from '../../../cli/src/syncOrionToEngine.js';
import { findCliSessionFile } from '../services/cliStateSyncService.js';
import { logger } from '../services/loggerService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ENGINE_CLI_PATH = path.resolve(__dirname, '../../../cli/engine/packages/coding-agent/src/cli.ts');
const IDLE_TTL_MS = 15 * 60 * 1000;

const sessions = new Map();
const pendingUiRequests = new Map();

function removeHandleFromSessions(handle) {
  for (const [k, v] of sessions.entries()) {
    if (v === handle) {
      sessions.delete(k);
    }
  }
}

function findExistingHandle(sessionId, effectiveRoot, resumeFile) {
  const exactKey = `${sessionId}::${effectiveRoot}`;
  const exact = sessions.get(exactKey);
  if (exact && !exact.closed) return exact;

  const rawId = typeof sessionId === 'string' && sessionId.startsWith('cli-')
    ? sessionId.slice(4)
    : sessionId;

  const seen = new Set();
  for (const h of sessions.values()) {
    if (!h || h.closed || seen.has(h)) continue;
    seen.add(h);
    if ((rawId && h.cliSessionId === rawId) || (resumeFile && h.cliSessionFile === resumeFile)) {
      return h;
    }
  }
  return null;
}

function resolveBunBinary() {
  const candidates = [
    process.env.BUN_BIN,
    path.join(os.homedir(), '.bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun'),
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    const cmd = process.platform === 'win32' ? 'where bun' : 'which bun';
    const resolved = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
      .trim()
      .split(/\r?\n/)[0];
    if (resolved && fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // Bun not found
  }
  return null;
}

export function isCliEngineAvailable() {
  return Boolean(resolveBunBinary() && fs.existsSync(ENGINE_CLI_PATH));
}

function slugifyProvider(name, fallbackId) {
  const base = String(name || fallbackId || 'orion-ai')
    .toLowerCase()
    .replace(/\(official\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || String(fallbackId || 'orion-ai').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
}

function stripModelEffortSuffix(modelId) {
  return String(modelId || '').replace(/:(off|auto|minimal|min|low|medium|high|xhigh|max|inherit)$/i, '').trim();
}

function mapReasoningLevel(tier) {
  if (tier === null || tier === undefined || tier === '') return null;
  const t = String(tier).toLowerCase().trim();
  if (!t) return null;
  if (t === 'min') return 'minimal';
  if (t === 'ultra') return 'xhigh';
  if (['off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(t)) return t;
  return null;
}

function resolveModelSelection(rawModel, customProvider) {
  const modelStr = String(rawModel || 'orion').trim();

  if (modelStr.includes('::')) {
    const idx = modelStr.indexOf('::');
    const provPart = modelStr.slice(0, idx).trim();
    const modelId = stripModelEffortSuffix(modelStr.slice(idx + 2)) || 'orion';
    if (provPart.startsWith('cli-')) {
      return { provider: provPart.slice(4), modelId };
    }
    const cliProv = customProvider?.cliProviderId || (customProvider?.templateId === 'orion' ? 'orion' : null);
    const matchedMod = customProvider?.models?.find((m) => m && m.id === modelId);
    if (cliProv && (matchedMod?.fromCli || customProvider?.apiKey === '__cli_managed__' || modelId.startsWith(`${cliProv}/`) || !matchedMod)) {
      return { provider: cliProv, modelId };
    }
    const provider = customProvider
      ? slugifyProvider(customProvider.name, customProvider.id || provPart)
      : 'orion-ai';
    return { provider, modelId };
  }

  if (customProvider) {
    const modelId = stripModelEffortSuffix(modelStr) || 'orion';
    const cliProv = customProvider?.cliProviderId || (customProvider?.templateId === 'orion' ? 'orion' : null);
    const matchedMod = customProvider?.models?.find((m) => m && m.id === modelId);
    if (cliProv && (matchedMod?.fromCli || customProvider?.apiKey === '__cli_managed__' || modelId.startsWith(`${cliProv}/`) || !matchedMod)) {
      return { provider: cliProv, modelId };
    }
    return {
      provider: slugifyProvider(customProvider.name, customProvider.id || 'orion-ai'),
      modelId,
    };
  }

  const cleanStr = stripModelEffortSuffix(modelStr) || 'orion';
  const slashIdx = cleanStr.indexOf('/');
  if (slashIdx > 0) {
    const maybeProv = cleanStr.slice(0, slashIdx);
    const knownSlugs = new Set(['orion', 'orion-ai', 'openai-codex', 'anthropic', 'openrouter', 'deepseek', 'zai', 'google']);
    if (knownSlugs.has(maybeProv)) {
      return {
        provider: maybeProv,
        modelId: cleanStr.slice(slashIdx + 1),
      };
    }
  }

  return { provider: 'orion-ai', modelId: cleanStr };
}

function mapToolName(name) {
  const lower = String(name || '').toLowerCase();
  if (lower === 'read') return 'read_file';
  if (lower === 'write') return 'write_file';
  if (lower === 'edit') return 'edit_file';
  if (lower === 'bash') return 'run_command';
  if (lower === 'grep') return 'grep_search';
  if (lower === 'find') return 'find_files';
  return name || 'tool';
}

export function preparePromptPayload(message, attachments = []) {
  let finalMessage = String(message || '').trim();
  const images = [];
  const textNotes = [];

  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att || typeof att !== 'object') continue;
      const isImg = att.type === 'image' || att.category === 'image' || String(att.mimeType || '').startsWith('image/');
      if (isImg && typeof att.data === 'string' && att.data.trim()) {
        const raw = att.data.trim();
        const dataUrlMatch = raw.match(/^data:([^;]+);base64,(.+)$/s);
        const mimeType = dataUrlMatch ? dataUrlMatch[1] : (att.mimeType || 'image/jpeg');
        const base64Data = dataUrlMatch ? dataUrlMatch[2].replace(/\s+/g, '') : raw;
        if (base64Data) {
          images.push({ type: 'image', data: base64Data, mimeType });
        }
      } else if (typeof att.content === 'string' && att.content.trim()) {
        textNotes.push(`[Lampiran: ${att.name || 'file'}]\n\`\`\`\n${att.content.slice(0, 12000)}\n\`\`\``);
      }
    }
  }

  if (textNotes.length > 0) {
    finalMessage = finalMessage ? `${finalMessage}\n\n${textNotes.join('\n\n')}` : textNotes.join('\n\n');
  }
  if (!finalMessage && images.length > 0) {
    finalMessage = 'Tolong analisis gambar yang dilampirkan ini.';
  }

  return { message: finalMessage, images };
}

export function parseUnifiedDiff(diffText) {
  if (!diffText || typeof diffText !== 'string') return null;
  const rawLines = diffText.split(/\r?\n/);
  const hunks = [];
  let currentHunk = null;
  let oldLine = 1;
  let newLine = 1;
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const line of rawLines) {
    const headerMatch = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (headerMatch) {
      oldLine = parseInt(headerMatch[1], 10);
      newLine = parseInt(headerMatch[2], 10);
      currentHunk = { startLine: newLine, added: 0, removed: 0, lines: [] };
      hunks.push(currentHunk);
      continue;
    }
    if (!currentHunk) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'add', oldLine: null, newLine: newLine++, text: line.slice(1) });
      currentHunk.added += 1;
      totalAdded += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'remove', oldLine: oldLine++, newLine: null, text: line.slice(1) });
      currentHunk.removed += 1;
      totalRemoved += 1;
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', oldLine: oldLine++, newLine: newLine++, text: line.slice(1) });
    }
  }

  if (hunks.length === 0 || (totalAdded === 0 && totalRemoved === 0)) return null;
  return { added: totalAdded, removed: totalRemoved, hunks };
}

function extractToolText(resultObj) {
  if (!resultObj) return '';
  if (typeof resultObj === 'string') return resultObj;
  if (Array.isArray(resultObj.content)) {
    return resultObj.content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('\n');
  }
  if (typeof resultObj.text === 'string') return resultObj.text;
  try {
    return JSON.stringify(resultObj, null, 2);
  } catch {
    return String(resultObj);
  }
}

export function extractSwarmDetails(rawResult, args) {
  const details = rawResult?.details;
  const progressList = Array.isArray(details?.progress) ? details.progress : [];
  const resultsList = Array.isArray(details?.results) ? details.results : [];
  const asyncJobs = Array.isArray(details?.jobs)
    ? details.jobs
    : Array.isArray(details?.async?.jobs)
      ? details.async.jobs
      : [];
  const argTasks = Array.isArray(args?.tasks) ? args.tasks : [];

  if (progressList.length === 0 && resultsList.length === 0 && asyncJobs.length === 0) return null;

  const byId = new Map();
  const order = [];

  const ensureWorker = (idx, id, fallback = {}) => {
    const key = id || `worker-${idx + 1}`;
    if (!byId.has(key)) {
      const taskArg = argTasks[idx] || {};
      const entry = {
        index: idx,
        id: key,
        agent: fallback.agent || taskArg.agent || 'task',
        status: 'pending',
        isolated: Boolean(fallback.isolated ?? taskArg.isolated ?? args?.isolated),
        assignment: fallback.assignment || taskArg.task || args?.task || '',
        currentTool: null,
        currentToolArgs: null,
        currentToolIntent: null,
        recentTools: [],
        lastIntent: null,
        stage: null,
        completionPercent: null,
        streamingKind: null,
        toolCount: 0,
        durationMs: 0,
        output: '',
        error: '',
        worktree: null,
      };
      byId.set(key, entry);
      order.push(entry);
    }
    return byId.get(key);
  };

  asyncJobs.forEach((j, i) => {
    if (!j || typeof j !== 'object') return;
    const idx = typeof j.index === 'number' ? j.index : i;
    const w = ensureWorker(idx, j.id || j.jobId || j.name, {
      agent: j.agent,
      assignment: j.description || j.task || j.label,
      isolated: j.isolated,
    });
    w.status = j.status === 'completed' || j.status === 'failed' || j.status === 'aborted' ? j.status : 'running';
  });

  progressList.forEach((p, i) => {
    if (!p || typeof p !== 'object') return;
    const idx = typeof p.index === 'number' ? p.index : i;
    const w = ensureWorker(idx, p.id || p.name, {
      agent: p.agent,
      assignment: p.assignment || p.description || p.task,
      isolated: p.isolated,
    });
    if (p.status) w.status = p.status;
    if (p.currentTool !== undefined) w.currentTool = p.currentTool;
    if (p.currentToolArgs !== undefined) w.currentToolArgs = p.currentToolArgs;
    if (p.currentToolIntent !== undefined) w.currentToolIntent = p.currentToolIntent;
    if (Array.isArray(p.recentTools)) {
      w.recentTools = p.recentTools.slice(-12).map((rt) => ({
        tool: mapToolName(rt.tool),
        rawTool: rt.tool,
        args: rt.args || '',
        intent: rt.intent || '',
        isError: Boolean(rt.isError),
        added: typeof rt.added === 'number' ? rt.added : undefined,
        removed: typeof rt.removed === 'number' ? rt.removed : undefined,
      }));
    }
    if (p.lastIntent) w.lastIntent = p.lastIntent;
    if (p.stage) w.stage = p.stage;
    if (typeof p.completionPercent === 'number') w.completionPercent = p.completionPercent;
    if (p.streaming?.kind) {
      w.streamingKind = p.streaming.kind;
      if (p.streaming.intent && !w.lastIntent) w.lastIntent = p.streaming.intent;
      if (p.streaming.tool && !w.currentTool) w.currentTool = p.streaming.tool;
    }
    if (typeof p.toolCount === 'number') w.toolCount = p.toolCount;
    if (typeof p.durationMs === 'number') w.durationMs = p.durationMs;
    if (p.retryFailure?.errorMessage) w.error = p.retryFailure.errorMessage;
  });

  resultsList.forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const idx = typeof r.index === 'number' ? r.index : i;
    const w = ensureWorker(idx, r.id, {
      agent: r.agent,
      assignment: r.assignment || r.task || r.description,
      isolated: Boolean(r.worktree || r.branch || r.patchApplied),
    });
    w.status = r.aborted ? 'aborted' : r.exitCode === 0 ? 'completed' : 'failed';
    if (r.lastIntent) w.lastIntent = r.lastIntent;
    if (typeof r.durationMs === 'number') w.durationMs = r.durationMs;
    if (typeof r.output === 'string') w.output = r.output.slice(0, 4000);
    if (typeof r.error === 'string' && r.error) w.error = r.error;
    else if (r.exitCode !== 0 && r.stderr) w.error = String(r.stderr).slice(0, 1000);
    if (r.worktree || r.branch) w.worktree = r.branch || r.worktree;
    if (w.status === 'completed') w.completionPercent = 100;
  });

  order.sort((a, b) => a.index - b.index);
  const total = order.length;
  const completed = order.filter((w) => w.status === 'completed').length;
  const failed = order.filter((w) => w.status === 'failed' || w.status === 'aborted').length;
  const running = order.filter((w) => w.status === 'running' || w.status === 'pending').length;
  const rawTitle = String(args?.context || args?.task || details?.projectAgentsDir || '').split('\n')[0].trim();

  return {
    title: rawTitle.length > 72 ? `${rawTitle.slice(0, 72)}…` : rawTitle,
    total,
    running,
    completed,
    failed,
    isolatedCount: order.filter((w) => w.isolated || w.worktree).length,
    workers: order,
  };
}

function formatToolResultForUi(mappedTool, rawResult, isError, args) {
  const text = extractToolText(rawResult);
  const diffStr = rawResult?.details?.diff;
  const parsedDiff = parseUnifiedDiff(diffStr);
  const filePath = args?.path || args?.file_path || rawResult?.details?.path || '';
  const isSwarmTool = mappedTool === 'task' || mappedTool === 'swarm' || mappedTool === 'workpool';
  const swarm = isSwarmTool ? extractSwarmDetails(rawResult, args) : null;

  if (isError) {
    return {
      path: filePath || undefined,
      error: text || 'Tool execution failed.',
      ...(swarm ? { swarm } : {}),
    };
  }

  if (parsedDiff) {
    return {
      path: filePath || undefined,
      diff: parsedDiff,
      message: text || undefined,
      ...(swarm ? { swarm } : {}),
    };
  }

  if (mappedTool === 'run_command') {
    return {
      stdout: text,
      ...(swarm ? { swarm } : {}),
    };
  }

  return {
    path: filePath || undefined,
    content: text,
    ...(swarm ? { swarm } : {}),
  };
}

class RpcSessionHandle {
  constructor(key, workspaceRoot, extraEnv = {}, resumeFile = null) {
    this.key = key;
    this.workspaceRoot = workspaceRoot;
    this.extraEnv = extraEnv;
    this.resumeFile = resumeFile;
    this.cliSessionId = null;
    this.cliSessionFile = resumeFile || null;
    this.lastModelKey = null;
    this.lastThinkingLevel = null;
    this.needsAbortBeforeNextPrompt = false;
    this.child = null;
    this.rl = null;
    this.cmdSeq = 0;
    this.pendingCommands = new Map();
    this.activeTurn = null;
    this.activeBtw = null;
    this.queue = Promise.resolve();
    this.idleTimer = null;
    this.closed = false;
  }

  touchIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.dispose();
    }, IDLE_TTL_MS);
  }

  ensureStarted() {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      this.touchIdleTimer();
      return;
    }

    const bunBin = resolveBunBinary();
    if (!bunBin || !fs.existsSync(ENGINE_CLI_PATH)) {
      throw new Error('Orion CLI Engine atau runtime Bun tidak ditemukan.');
    }

    try {
      syncOrionProvidersToCli();
    } catch (err) {
      logger.warn(`CLI engine sync warning: ${err.message}`);
    }

    const cwd = this.workspaceRoot && fs.existsSync(this.workspaceRoot)
      ? this.workspaceRoot
      : process.cwd();

    this.closed = false;
    const spawnArgs = [ENGINE_CLI_PATH, '--mode=rpc-ui', '--cwd', cwd];
    if (this.resumeFile && fs.existsSync(this.resumeFile)) {
      spawnArgs.push('--resume', this.resumeFile);
    }
    this.child = spawn(bunBin, spawnArgs, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...this.extraEnv,
        PI_CONFIG_DIR: process.env.PI_CONFIG_DIR || '.orion-cli',
      },
    });

    this.rl = readline.createInterface({ input: this.child.stdout });
    this.rl.on('line', (line) => this.handleLine(line));

    this.child.stderr.on('data', (chunk) => {
      const msg = chunk.toString('utf8').trim();
      if (msg) {
        logger.debug?.(`[Orion CLI RPC stderr] ${msg}`);
      }
    });

    this.child.on('exit', (code, signal) => {
      this.cleanupPending(`Orion CLI RPC process exited (${code ?? signal ?? 'unknown'})`);
      removeHandleFromSessions(this);
    });

    this.child.on('error', (err) => {
      this.cleanupPending(`Orion CLI RPC error: ${err.message}`);
      removeHandleFromSessions(this);
    });

    // Enable delta updates, structured ask dialogs, and live subagent lifecycle/progress streaming
    this.writeCommand({ id: 'init-filter', type: 'set_event_filter', events: null, messageUpdates: 'delta' }).catch(() => {});
    this.writeCommand({ id: 'init-ask', type: 'set_ask_dialog', enabled: true }).catch(() => {});
    this.writeCommand({ id: 'init-subagents', type: 'set_subagent_subscription', level: 'progress' }).catch(() => {});
    this.touchIdleTimer();
  }

  cleanupPending(reason) {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    for (const [id, entry] of this.pendingCommands.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pendingCommands.delete(id);
    }
    if (this.activeTurn) {
      const turn = this.activeTurn;
      this.activeTurn = null;
      if (turn.settleFallbackTimer) {
        clearTimeout(turn.settleFallbackTimer);
        turn.settleFallbackTimer = null;
      }
      turn.reject(new Error(reason));
    }
    if (this.activeBtw) {
      const btw = this.activeBtw;
      this.activeBtw = null;
      btw.reject(new Error(reason));
    }
  }

  dispose() {
    this.closed = true;
    this.cleanupPending('Orion CLI RPC session closed due to inactivity');
    try {
      this.rl?.close();
    } catch {}
    try {
      if (this.child && !this.child.killed) {
        this.child.kill('SIGTERM');
      }
    } catch {}
    removeHandleFromSessions(this);
  }

  writeRaw(payload) {
    if (!this.child || !this.child.stdin || this.child.stdin.destroyed) {
      throw new Error('Orion CLI RPC stdin is not writable.');
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  writeCommand(payload, timeoutMs = 15000) {
    const id = payload.id || `cmd-${++this.cmdSeq}`;
    const frame = { ...payload, id };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(id);
        reject(new Error(`RPC command '${frame.type}' timed out`));
      }, timeoutMs);
      this.pendingCommands.set(id, { resolve, reject, timer });
      try {
        this.writeRaw(frame);
      } catch (err) {
        clearTimeout(timer);
        this.pendingCommands.delete(id);
        reject(err);
      }
    });
  }

  handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let frame;
    try {
      frame = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (frame.type === 'response' && frame.id && this.pendingCommands.has(frame.id)) {
      const pending = this.pendingCommands.get(frame.id);
      clearTimeout(pending.timer);
      this.pendingCommands.delete(frame.id);
      if (frame.success === false) {
        pending.reject(new Error(frame.error || `RPC command '${frame.command}' failed`));
      } else {
        pending.resolve(frame);
      }
      return;
    }

    if (frame.type === 'response' && this.activeTurn && this.activeTurn.promptId === frame.id && frame.success === false) {
      const turn = this.activeTurn;
      const errMsg = frame.error || 'Prompt rejected by Orion CLI Engine';
      if (/already processing/i.test(errMsg) && !turn.retriedWithAbort) {
        turn.retriedWithAbort = true;
        const retryId = `prompt-${++this.cmdSeq}`;
        turn.promptId = retryId;
        try {
          const retryPayload = { id: retryId, type: 'abort_and_prompt', message: turn.message };
          if (Array.isArray(turn.images) && turn.images.length > 0) {
            retryPayload.images = turn.images;
          }
          this.writeRaw(retryPayload);
          return;
        } catch {}
      }
      this.activeTurn = null;
      turn.reject(new Error(errMsg));
      return;
    }

    if (frame.type === 'extension_ui_request') {
      this.handleUiRequest(frame);
      return;
    }

    if (frame.type === 'btw_delta' || frame.type === 'btw_record') {
      const btw = this.activeBtw;
      if (btw) {
        btw.onEvent?.(frame);
        if (frame.type === 'btw_record' && frame.record) {
          const rec = frame.record;
          if (!btw.recordId && rec.id) {
            btw.recordId = rec.id;
          }
          const latest = Array.isArray(rec.followUps) && rec.followUps.length > 0
            ? rec.followUps[rec.followUps.length - 1]
            : rec;
          if (latest && ['complete', 'error', 'cancelled'].includes(latest.status)) {
            this.activeBtw = null;
            btw.resolve(rec);
          }
        }
      }
      return;
    }

    if (this.activeTurn) {
      this.handleTurnFrame(frame, this.activeTurn);
    }
  }

  handleUiRequest(frame) {
    const turn = this.activeTurn;
    if (!turn) return;

    const completeUiTool = (toolCallId, selectedText, cancelled = false) => {
      if (cancelled) {
        turn.onEvent?.({ type: 'tool_call_rejected', toolCallId });
      } else {
        turn.onEvent?.({
          type: 'tool_call_complete',
          toolCallId,
          tool: 'ask_user',
          result: { selected: selectedText, message: `Dipilih: "${selectedText}"` },
          isError: false,
          durationMs: 1,
          durationSec: '0.0',
        });
      }
    };

    if (frame.method === 'notify') {
      return;
    }

    if (frame.method === 'cancel' && frame.targetId) {
      pendingUiRequests.delete(frame.targetId);
      completeUiTool(frame.targetId, '', true);
      return;
    }

    if (frame.method === 'ask' && Array.isArray(frame.questions) && frame.questions.length > 0) {
      const firstQ = frame.questions[0];
      const options = (firstQ.options || []).map((o) => (typeof o === 'string' ? o : o.label)).filter(Boolean);
      const toolCallId = frame.id;

      pendingUiRequests.set(toolCallId, (payload) => {
        const chosen = typeof payload === 'object' ? payload.selected : (payload ? options[0] : undefined);
        const cancelled = typeof payload === 'object' ? Boolean(payload.cancelled) : !payload;
        if (cancelled || !chosen) {
          this.writeRaw({ type: 'extension_ui_response', id: frame.id, cancelled: true });
          completeUiTool(toolCallId, '', true);
          return;
        }
        const answers = frame.questions.map((q, idx) => {
          const qOpts = (q.options || []).map((o) => (typeof o === 'string' ? o : o.label));
          if (idx === 0) {
            const matched = qOpts.includes(chosen);
            return {
              id: q.id,
              selectedOptions: matched ? [chosen] : [],
              ...(matched ? {} : { customInput: chosen }),
            };
          }
          const fallbackOpt = qOpts[q.recommended ?? 0] || qOpts[0];
          return { id: q.id, selectedOptions: fallbackOpt ? [fallbackOpt] : [] };
        });
        this.writeRaw({ type: 'extension_ui_response', id: frame.id, answers });
        completeUiTool(toolCallId, chosen, false);
      });

      turn.onEvent?.({
        type: 'tool_call_start',
        toolCallId,
        tool: 'ask_user',
        args: { question: firstQ.question, options },
        needsApproval: true,
        step: turn.step || 1,
      });
      turn.onEvent?.({
        type: 'tool_call_waiting_choice',
        toolCallId,
        question: firstQ.question,
        options,
      });
      return;
    }

    if (frame.method === 'form' && typeof frame.html === 'string') {
      const html = frame.html;
      const stripTags = (s) =>
        String(s || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/\s+/g, ' ')
          .trim();

      const parseBlock = (blockHtml, fallbackIdx) => {
        const legendMatch = blockHtml.match(/<legend[^>]*>([\s\S]*?)<\/legend>/i);
        const headingMatch = blockHtml.match(/<(?:h[1-6]|p)[^>]*>([\s\S]*?)<\/(?:h[1-6]|p)>/i);
        const nameMatch = blockHtml.match(/<(?:input|select|textarea|booldeck)[^>]*\bname\s*=\s*["']([^"']+)["']/i);
        const controlName = nameMatch ? nameMatch[1] : `answer_${fallbackIdx + 1}`;
        const optionEntries = [];

        for (const m of blockHtml.matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/gi)) {
          const attrs = m[1] || '';
          const valMatch = attrs.match(/\bvalue\s*=\s*["']([^"']*)["']/i);
          const label = stripTags(m[2]);
          const value = valMatch ? valMatch[1] : label;
          if (label) optionEntries.push({ label, value });
        }
        if (optionEntries.length === 0) {
          for (const m of blockHtml.matchAll(/<label[^>]*>([\s\S]*?)<\/label>/gi)) {
            const inner = m[1] || '';
            const inputMatch = inner.match(/<input[^>]*type\s*=\s*["'](?:radio|checkbox)["'][^>]*>/i);
            if (!inputMatch) continue;
            const valMatch = inputMatch[0].match(/\bvalue\s*=\s*["']([^"']*)["']/i);
            const label = stripTags(inner);
            const value = valMatch ? valMatch[1] : label;
            if (label) optionEntries.push({ label, value });
          }
        }
        if (optionEntries.length === 0) {
          for (const m of blockHtml.matchAll(/<input[^>]*type\s*=\s*["'](?:radio|checkbox)["'][^>]*>/gi)) {
            const valMatch = m[0].match(/\bvalue\s*=\s*["']([^"']*)["']/i);
            const val = valMatch ? valMatch[1] : '';
            if (val) optionEntries.push({ label: val, value: val });
          }
        }
        const question = stripTags(legendMatch?.[1] || headingMatch?.[1] || '') || 'Konfirmasi pilihan dari Orion';
        return { controlName, question, optionEntries, options: optionEntries.map((o) => o.label) };
      };

      const fieldsets = Array.from(html.matchAll(/<fieldset[^>]*>([\s\S]*?)<\/fieldset>/gi)).map((m) => m[1]);
      const parsedBlocks = (fieldsets.length > 0 ? fieldsets : [html]).map((blk, i) => parseBlock(blk, i));
      const collectedData = {};

      const askStep = (stepIdx) => {
        const blk = parsedBlocks[stepIdx];
        const stepToolCallId = stepIdx === 0 ? frame.id : `${frame.id}-q${stepIdx + 1}`;
        const prefix = parsedBlocks.length > 1 ? `(${stepIdx + 1}/${parsedBlocks.length}) ` : '';
        const questionText = `${prefix}${blk.question}`;

        pendingUiRequests.set(stepToolCallId, (payload) => {
          const cancelled = typeof payload === 'object' ? Boolean(payload.cancelled) : payload === false;
          const selected = typeof payload === 'object' ? payload.selected : (payload ? blk.options[0] : '');
          if (cancelled) {
            this.writeRaw({ type: 'extension_ui_response', id: frame.id, cancelled: true });
            completeUiTool(stepToolCallId, '', true);
            return;
          }
          const matched = blk.optionEntries.find((o) => o.label === selected || o.value === selected);
          collectedData[blk.controlName] = matched ? matched.value : String(selected || blk.optionEntries[0]?.value || '');
          completeUiTool(stepToolCallId, selected || collectedData[blk.controlName], false);

          if (stepIdx + 1 < parsedBlocks.length) {
            askStep(stepIdx + 1);
          } else {
            this.writeRaw({
              type: 'extension_ui_response',
              id: frame.id,
              data: collectedData,
            });
          }
        });

        turn.onEvent?.({
          type: 'tool_call_start',
          toolCallId: stepToolCallId,
          tool: 'ask_user',
          args: { question: questionText, options: blk.options },
          needsApproval: true,
          step: turn.step || 1,
        });
        turn.onEvent?.({
          type: 'tool_call_waiting_choice',
          toolCallId: stepToolCallId,
          question: questionText,
          options: blk.options,
        });
      };

      askStep(0);
      return;
    }

    if (frame.method === 'select' || frame.method === 'confirm' || frame.method === 'input' || frame.method === 'editor') {
      const toolCallId = frame.id;
      const options =
        frame.method === 'confirm'
          ? ['Ya, lanjutkan', 'Tidak, batalkan']
          : Array.isArray(frame.options)
            ? frame.options
            : [];

      pendingUiRequests.set(toolCallId, (payload) => {
        const cancelled = typeof payload === 'object' ? Boolean(payload.cancelled) : payload === false;
        const selected = typeof payload === 'object' ? payload.selected : '';

        if (frame.method === 'confirm') {
          const confirmed = typeof payload === 'boolean'
            ? payload
            : !cancelled && !String(selected).toLowerCase().includes('tidak');
          this.writeRaw({ type: 'extension_ui_response', id: frame.id, confirmed });
          completeUiTool(toolCallId, confirmed ? 'Ya, lanjutkan' : 'Tidak, batalkan', !confirmed);
          return;
        }

        if (cancelled) {
          this.writeRaw({ type: 'extension_ui_response', id: frame.id, cancelled: true });
          completeUiTool(toolCallId, '', true);
        } else {
          const val = String(selected || options[0] || '');
          this.writeRaw({ type: 'extension_ui_response', id: frame.id, value: val });
          completeUiTool(toolCallId, val, false);
        }
      });

      const question = frame.title || frame.message || 'Konfirmasi diperlukan';
      turn.onEvent?.({
        type: 'tool_call_start',
        toolCallId,
        tool: 'ask_user',
        args: { question, options },
        needsApproval: true,
        step: turn.step || 1,
      });
      turn.onEvent?.({
        type: 'tool_call_waiting_choice',
        toolCallId,
        question,
        options,
      });
    }
  }

  finalizeTurn(turn) {
    if (!turn || turn.finalized) return;
    turn.finalized = true;
    if (turn.settleFallbackTimer) {
      clearTimeout(turn.settleFallbackTimer);
      turn.settleFallbackTimer = null;
    }
    if (turn.errorMessage && !turn.textBuffer) {
      if (this.activeTurn === turn) this.activeTurn = null;
      turn.reject(new Error(turn.errorMessage));
      return;
    }
    const sessionMeta = {
      cliSessionId: this.cliSessionId ? `cli-${this.cliSessionId}` : null,
      cliSessionFile: this.cliSessionFile,
    };
    turn.onEvent?.({
      type: 'agent_done',
      finalResponse: turn.textBuffer,
      steps: turn.step || 1,
      ...sessionMeta,
    });
    if (this.activeTurn === turn) this.activeTurn = null;
    turn.resolve({ finalResponse: turn.textBuffer, steps: turn.step || 1, ...sessionMeta });
  }

  buildLiveSwarmSnapshot(group, meta) {
    const workers = Array.from(group.workers.values()).sort((a, b) => a.index - b.index || a.id.localeCompare(b.id));
    const total = workers.length;
    const completed = workers.filter((w) => w.status === 'completed').length;
    const failed = workers.filter((w) => w.status === 'failed' || w.status === 'aborted').length;
    const running = workers.filter((w) => w.status === 'running' || w.status === 'pending').length;
    const rawTitle = String(meta?.args?.context || meta?.args?.task || group.title || 'Parallel Subagents')
      .split('\n')[0]
      .trim();
    return {
      title: rawTitle.length > 72 ? `${rawTitle.slice(0, 72)}…` : rawTitle,
      total,
      running,
      completed,
      failed,
      isolatedCount: workers.filter((w) => w.isolated || w.worktree).length,
      workers,
    };
  }

  updateTurnSubagent(turn, kind, payload) {
    if (!payload || typeof payload !== 'object') return;
    const emit = (ev) => turn.onEvent?.(ev);
    const prog = kind === 'progress' ? payload.progress : null;
    const subId = kind === 'progress' ? prog?.id : payload.id;
    if (!subId) return;

    // Always consolidate all subagents in a turn into ONE single swarm card
    if (!turn.primarySwarmToolCallId) {
      let existingTaskId = null;
      for (const [tcId, m] of turn.tools.entries()) {
        if (m.tool === 'task' || m.tool === 'swarm' || m.tool === 'workpool') {
          existingTaskId = tcId;
          break;
        }
      }
      turn.primarySwarmToolCallId = existingTaskId || payload.parentToolCallId || 'swarm-live';
    }
    const toolCallId = turn.primarySwarmToolCallId;

    if (!turn.tools.has(toolCallId)) {
      const syntheticMeta = {
        tool: 'task',
        args: { context: payload.description || payload.task || 'Subagents' },
        startedAt: Date.now(),
      };
      turn.tools.set(toolCallId, syntheticMeta);
      emit({
        type: 'tool_call_start',
        toolCallId,
        tool: 'task',
        args: syntheticMeta.args,
        step: turn.step || 1,
      });
    }

    turn.subagentToToolCall.set(subId, toolCallId);
    if (!turn.subagentGroups.has(toolCallId)) {
      turn.subagentGroups.set(toolCallId, { title: payload.description || payload.task || '', workers: new Map() });
    }
    const group = turn.subagentGroups.get(toolCallId);
    const meta = turn.tools.get(toolCallId);
    const existing = group.workers.get(subId);
    const idx = typeof payload.index === 'number' ? payload.index : (existing?.index ?? group.workers.size);

    const worker = existing || {
      index: idx,
      id: subId,
      agent: payload.agent || prog?.agent || 'task',
      status: 'running',
      isolated: Boolean(meta?.args?.isolated || payload.detached),
      assignment: payload.assignment || payload.task || payload.description || '',
      currentTool: null,
      currentToolArgs: null,
      currentToolIntent: null,
      recentTools: [],
      lastIntent: null,
      stage: null,
      completionPercent: null,
      streamingKind: 'thinking',
      toolCount: 0,
      durationMs: 0,
      output: '',
      error: '',
      worktree: null,
    };

    if (kind === 'lifecycle') {
      const mappedStatus = payload.status === 'started' ? 'running' : payload.status;
      if (mappedStatus) worker.status = mappedStatus;
      if (payload.agent) worker.agent = payload.agent;
      if (payload.description && !worker.assignment) worker.assignment = payload.description;
      if (worker.status === 'completed') {
        worker.completionPercent = 100;
        worker.currentTool = null;
        worker.currentToolArgs = null;
      }
    } else if (kind === 'progress' && prog) {
      if (prog.status) worker.status = prog.status;
      if (payload.agent) worker.agent = payload.agent;
      if (payload.assignment || payload.task || prog.description) {
        worker.assignment = payload.assignment || payload.task || prog.description;
      }
      if (prog.currentTool !== undefined) worker.currentTool = prog.currentTool || null;
      if (prog.currentToolArgs !== undefined) worker.currentToolArgs = prog.currentToolArgs || null;
      if (prog.currentToolIntent !== undefined) worker.currentToolIntent = prog.currentToolIntent || null;
      if (Array.isArray(prog.recentTools)) {
        worker.recentTools = prog.recentTools.slice(-12).map((rt) => ({
          tool: mapToolName(rt.tool),
          rawTool: rt.tool,
          args: rt.args || '',
          intent: rt.intent || '',
          isError: Boolean(rt.isError),
          added: typeof rt.added === 'number' ? rt.added : undefined,
          removed: typeof rt.removed === 'number' ? rt.removed : undefined,
        }));
      }
      if (prog.lastIntent) worker.lastIntent = prog.lastIntent;
      if (prog.stage) worker.stage = prog.stage;
      if (typeof prog.completionPercent === 'number') worker.completionPercent = prog.completionPercent;
      if (prog.streaming?.kind) {
        worker.streamingKind = prog.streaming.kind;
        if (prog.streaming.intent && !worker.lastIntent) worker.lastIntent = prog.streaming.intent;
        if (prog.streaming.tool && !worker.currentTool) worker.currentTool = prog.streaming.tool;
      }
      if (typeof prog.toolCount === 'number') worker.toolCount = prog.toolCount;
      if (typeof prog.durationMs === 'number') worker.durationMs = prog.durationMs;
      if (prog.retryFailure?.errorMessage) worker.error = prog.retryFailure.errorMessage;
      if (worker.status === 'completed') {
        worker.completionPercent = 100;
        worker.currentTool = null;
        worker.currentToolArgs = null;
      }
    }

    group.workers.set(subId, worker);
    if (worker.status === 'running' || worker.status === 'pending') {
      turn.activeSubagentIds.add(subId);
      if (turn.settleFallbackTimer) {
        clearTimeout(turn.settleFallbackTimer);
        turn.settleFallbackTimer = null;
      }
    } else {
      turn.activeSubagentIds.delete(subId);
    }

    const swarm = this.buildLiveSwarmSnapshot(group, meta);
    const prevResult = meta?.lastResult || {};
    const nextResult = { ...prevResult, swarm };
    if (meta) meta.lastResult = nextResult;

    emit({
      type: 'tool_call_update',
      toolCallId,
      tool: meta?.tool || 'task',
      result: nextResult,
    });
  }

  handleTurnFrame(frame, turn) {
    const emit = (ev) => turn.onEvent?.(ev);

    switch (frame.type) {
      case 'agent_start': {
        if (turn.settleFallbackTimer) {
          clearTimeout(turn.settleFallbackTimer);
          turn.settleFallbackTimer = null;
        }
        turn.ended = false;
        if (turn.textBuffer.trim()) {
          turn.needsParagraphBreak = true;
        }
        break;
      }
      case 'turn_start': {
        turn.step += 1;
        emit({ type: 'agent_step', step: turn.step });
        break;
      }
      case 'subagent_lifecycle': {
        this.updateTurnSubagent(turn, 'lifecycle', frame.payload);
        break;
      }
      case 'subagent_progress': {
        this.updateTurnSubagent(turn, 'progress', frame.payload);
        break;
      }
      case 'message_update': {
        const ev = frame.assistantMessageEvent;
        if (!ev) break;
        if (ev.type === 'thinking_start') {
          turn.thoughtStartedAt = Date.now();
          turn.thoughtBuffer = '';
          emit({ type: 'agent_thought_start', step: turn.step || 1, startedAt: turn.thoughtStartedAt });
        } else if (ev.type === 'thinking_delta' && ev.delta) {
          turn.thoughtBuffer += ev.delta;
          emit({ type: 'agent_thought_chunk', step: turn.step || 1, chunk: ev.delta });
        } else if (ev.type === 'thinking_end') {
          const durationMs = turn.thoughtStartedAt ? Date.now() - turn.thoughtStartedAt : 0;
          emit({
            type: 'agent_thought_done',
            step: turn.step || 1,
            thought: ev.content || turn.thoughtBuffer,
            durationMs,
          });
        } else if (ev.type === 'text_delta' && ev.delta) {
          let chunk = ev.delta;
          if (turn.needsParagraphBreak) {
            turn.needsParagraphBreak = false;
            if (!turn.textBuffer.endsWith('\n\n') && !chunk.startsWith('\n')) {
              chunk = `\n\n${chunk}`;
            }
          }
          turn.textBuffer += chunk;
          emit({ type: 'agent_chunk', step: turn.step || 1, chunk });
        } else if (ev.type === 'error' && ev.error?.errorMessage) {
          turn.errorMessage = ev.error.errorMessage;
        }
        break;
      }
      case 'tool_execution_start': {
        const mappedTool = mapToolName(frame.toolName);
        const isSwarmTool = mappedTool === 'task' || mappedTool === 'swarm' || mappedTool === 'workpool';
        const isWaitDuringSwarm = mappedTool === 'wait' && Boolean(turn.primarySwarmToolCallId);
        const toolMeta = {
          tool: mappedTool,
          args: frame.args || {},
          startedAt: Date.now(),
          lastResult: null,
          suppressed: false,
        };
        if (isSwarmTool) {
          if (!turn.primarySwarmToolCallId) {
            turn.primarySwarmToolCallId = frame.toolCallId;
          } else if (turn.primarySwarmToolCallId !== frame.toolCallId) {
            toolMeta.suppressed = true;
          }
        } else if (isWaitDuringSwarm) {
          toolMeta.suppressed = true;
        }
        turn.tools.set(frame.toolCallId, toolMeta);
        if (!toolMeta.suppressed) {
          emit({
            type: 'tool_call_start',
            toolCallId: frame.toolCallId,
            tool: mappedTool,
            args: frame.args || {},
            reason: frame.intent || undefined,
            step: turn.step || 1,
          });
        }
        break;
      }
      case 'tool_execution_update': {
        const meta = turn.tools.get(frame.toolCallId) || { tool: mapToolName(frame.toolName), args: frame.args || {}, startedAt: Date.now() };
        if (meta.suppressed) break;
        const uiResult = formatToolResultForUi(meta.tool, frame.partialResult, false, meta.args);
        if (!uiResult.swarm && turn.subagentGroups.has(frame.toolCallId)) {
          uiResult.swarm = this.buildLiveSwarmSnapshot(turn.subagentGroups.get(frame.toolCallId), meta);
        }
        meta.lastResult = uiResult;
        emit({
          type: 'tool_call_update',
          toolCallId: frame.toolCallId,
          tool: meta.tool,
          result: uiResult,
        });
        break;
      }
      case 'tool_execution_end': {
        const meta = turn.tools.get(frame.toolCallId) || { tool: mapToolName(frame.toolName), args: {}, startedAt: Date.now() };
        if (meta.suppressed) break;
        const durationMs = Math.max(1, Date.now() - meta.startedAt);
        const durationSec = (durationMs / 1000).toFixed(1);
        const uiResult = formatToolResultForUi(meta.tool, frame.result, Boolean(frame.isError), meta.args);
        if (!uiResult.swarm && turn.subagentGroups.has(frame.toolCallId)) {
          uiResult.swarm = this.buildLiveSwarmSnapshot(turn.subagentGroups.get(frame.toolCallId), meta);
        }
        meta.lastResult = uiResult;
        emit({
          type: 'tool_call_complete',
          toolCallId: frame.toolCallId,
          tool: meta.tool,
          result: uiResult,
          isError: Boolean(frame.isError),
          durationMs,
          durationSec,
        });
        break;
      }
      case 'prompt_result': {
        if (frame.id && turn.promptId && frame.id !== turn.promptId) break;
        if (frame.status === 'error') {
          if (turn.settleFallbackTimer) {
            clearTimeout(turn.settleFallbackTimer);
            turn.settleFallbackTimer = null;
          }
          const msg = frame.error?.message || turn.errorMessage || 'Orion CLI Engine mengembalikan error.';
          turn.finalized = true;
          this.activeTurn = null;
          turn.reject(new Error(msg));
        } else if (frame.status === 'aborted') {
          this.finalizeTurn(turn);
        } else if (frame.sessionSettled === false) {
          // Background subagents or async jobs are still running; keep SSE stream alive until session_settled.
          turn.waitingForSessionSettled = true;
          if (turn.settleFallbackTimer) {
            clearTimeout(turn.settleFallbackTimer);
            turn.settleFallbackTimer = null;
          }
        } else if (frame.sessionSettled === true && turn.activeSubagentIds.size === 0) {
          this.finalizeTurn(turn);
        }
        break;
      }
      case 'agent_end': {
        turn.ended = true;
        if (turn.errorMessage && !turn.textBuffer && turn.activeSubagentIds.size === 0 && !turn.waitingForSessionSettled) {
          this.finalizeTurn(turn);
          return;
        }
        // Wait for prompt_result / session_settled so async subagents & follow-up wakeup turns keep streaming.
        if (turn.activeSubagentIds.size === 0 && !turn.waitingForSessionSettled) {
          if (turn.settleFallbackTimer) clearTimeout(turn.settleFallbackTimer);
          turn.settleFallbackTimer = setTimeout(() => {
            if (this.activeTurn === turn && !turn.waitingForSessionSettled && turn.activeSubagentIds.size === 0) {
              this.finalizeTurn(turn);
            }
          }, 1500);
        }
        break;
      }
      case 'session_settled': {
        this.finalizeTurn(turn);
        break;
      }
      default:
        break;
    }
  }

  enqueueTurn(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  seedStateFromResponse(stateData) {
    if (!stateData || typeof stateData !== 'object') return;
    if (stateData.sessionId) this.cliSessionId = stateData.sessionId;
    if (stateData.sessionFile) this.cliSessionFile = stateData.sessionFile;
    if (stateData.model?.provider && stateData.model?.id) {
      this.lastModelKey = `${stateData.model.provider}/${stateData.model.id}`;
    }
    if (stateData.thinkingLevel) {
      this.lastThinkingLevel = String(stateData.thinkingLevel).toLowerCase();
    }
    if (this.cliSessionId) {
      sessions.set(`cli-${this.cliSessionId}::${this.workspaceRoot}`, this);
    }
  }

  runTurn({ message, images = [], model, reasoningTier, customProvider, signal, onEvent }) {
    return this.enqueueTurn(async () => {
      this.ensureStarted();

      if (!this.cliSessionId || !this.lastModelKey || !this.lastThinkingLevel) {
        try {
          const stateResp = await this.writeCommand({ type: 'get_state' }, 5000);
          this.seedStateFromResponse(stateResp?.data);
        } catch {}
      }
      if (this.cliSessionId) {
        sessions.set(`cli-${this.cliSessionId}::${this.workspaceRoot}`, this);
      }

      const { provider, modelId } = resolveModelSelection(model, customProvider);
      const targetModelKey = `${provider}/${modelId}`;
      if (targetModelKey !== this.lastModelKey) {
        try {
          await this.writeCommand({ type: 'set_model', provider, modelId }, 10000);
          this.lastModelKey = targetModelKey;
        } catch (err) {
          const altProvider =
            provider !== 'orion' &&
            (customProvider?.cliProviderId === 'orion' || customProvider?.templateId === 'orion' || modelId.startsWith('orion/'))
              ? 'orion'
              : provider === 'orion'
              ? 'orion-ai'
              : null;
          if (altProvider) {
            try {
              await this.writeCommand({ type: 'set_model', provider: altProvider, modelId }, 10000);
              this.lastModelKey = `${altProvider}/${modelId}`;
            } catch (altErr) {
              logger.debug?.(`set_model (${targetModelKey} / ${altProvider}/${modelId}) fallback note: ${altErr.message}`);
            }
          } else {
            logger.debug?.(`set_model (${targetModelKey}) fallback note: ${err.message}`);
          }
        }
      }

      const thinkingLevel = mapReasoningLevel(reasoningTier);
      if (thinkingLevel) {
        try {
          await this.writeCommand({ type: 'set_thinking_level', level: thinkingLevel }, 5000);
          this.lastThinkingLevel = thinkingLevel;
        } catch (err) {
          logger.debug?.(`set_thinking_level (${thinkingLevel}) fallback note: ${err.message}`);
        }
      }

      const promptId = `prompt-${++this.cmdSeq}`;
      const cmdType = this.needsAbortBeforeNextPrompt ? 'abort_and_prompt' : 'prompt';
      this.needsAbortBeforeNextPrompt = false;
      onEvent?.({ type: 'agent_start' });

      return await new Promise((resolve, reject) => {
        const turn = {
          promptId,
          message,
          images,
          retriedWithAbort: cmdType === 'abort_and_prompt',
          step: 0,
          textBuffer: '',
          thoughtBuffer: '',
          thoughtStartedAt: null,
          errorMessage: null,
          ended: false,
          finalized: false,
          waitingForSessionSettled: false,
          needsParagraphBreak: false,
          settleFallbackTimer: null,
          tools: new Map(),
          primarySwarmToolCallId: null,
          subagentGroups: new Map(),
          subagentToToolCall: new Map(),
          activeSubagentIds: new Set(),
          onEvent,
          resolve: (val) => {
            cleanupAbort();
            resolve(val);
          },
          reject: (err) => {
            cleanupAbort();
            reject(err);
          },
        };

        const onAbort = () => {
          this.needsAbortBeforeNextPrompt = true;
          this.writeCommand({ type: 'abort' }, 5000).catch(() => {
            this.dispose();
          });
          const err = new Error('Aborted');
          err.name = 'AbortError';
          this.activeTurn = null;
          turn.reject(err);
        };

        const cleanupAbort = () => {
          if (signal) signal.removeEventListener('abort', onAbort);
        };

        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        }

        this.activeTurn = turn;
        try {
          const promptFrame = { id: promptId, type: cmdType, message };
          if (Array.isArray(images) && images.length > 0) {
            promptFrame.images = images;
          }
          this.writeRaw(promptFrame);
        } catch (err) {
          this.activeTurn = null;
          turn.reject(err);
        }
      });
    });
  }
}

export function resolveCliUiRequest(toolCallId, payload) {
  const resolver = pendingUiRequests.get(toolCallId);
  if (!resolver) return false;
  pendingUiRequests.delete(toolCallId);
  resolver(payload);
  return true;
}

export async function abortCliEngineSession(sessionId = 'default', workspaceRoot = process.cwd()) {
  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  const exactKey = `${sessionId}::${effectiveRoot}`;
  const rawId = typeof sessionId === 'string' && sessionId.startsWith('cli-')
    ? sessionId.slice(4)
    : sessionId;
  let aborted = false;
  const seen = new Set();

  for (const [k, handle] of sessions.entries()) {
    if (!handle || seen.has(handle)) continue;
    const matched = k === exactKey || k.startsWith(`${sessionId}::`) || (rawId && handle.cliSessionId === rawId);
    if (matched) {
      seen.add(handle);
      handle.needsAbortBeforeNextPrompt = true;
      try {
        await handle.writeCommand({ type: 'abort' }, 4000);
      } catch {
        handle.dispose();
      }
      if (handle.activeTurn) {
        const turn = handle.activeTurn;
        handle.activeTurn = null;
        const err = new Error('Aborted');
        err.name = 'AbortError';
        turn.reject(err);
      }
      aborted = true;
    }
  }
  return aborted;
}

export function getActiveCliSessions() {
  const active = [];
  const seen = new Set();
  for (const [key, handle] of sessions.entries()) {
    if (!handle || seen.has(handle)) continue;
    if (handle.activeTurn) {
      seen.add(handle);
      const sep = key.indexOf('::');
      active.push({
        sessionId: sep !== -1 ? key.slice(0, sep) : key,
        cliSessionId: handle.cliSessionId ? `cli-${handle.cliSessionId}` : null,
        step: handle.activeTurn.step || 1,
      });
    }
  }
  return active;
}

function getOrCreateHandle({ sessionId = 'default', workspaceRoot, orionApiKey = null } = {}) {
  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  const key = `${sessionId}::${effectiveRoot}`;
  const resumeFile = findCliSessionFile(sessionId);
  let handle = findExistingHandle(sessionId, effectiveRoot, resumeFile);
  if (handle) {
    sessions.set(key, handle);
    return handle;
  }
  const extraEnv = {};
  if (orionApiKey && typeof orionApiKey === 'string' && orionApiKey.trim() && orionApiKey.trim() !== '__cli_managed__') {
    extraEnv.ORION_API_KEY = orionApiKey.trim();
  }
  handle = new RpcSessionHandle(key, effectiveRoot, extraEnv, resumeFile);
  sessions.set(key, handle);
  return handle;
}

export async function runCliEngineTurn({
  sessionId = 'default',
  message,
  attachments = [],
  model = 'orion',
  reasoningTier = 'medium',
  customProvider = null,
  orionApiKey = null,
  workspaceRoot,
  signal,
  onEvent,
}) {
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  const { message: preparedMessage, images } = preparePromptPayload(message, attachments);
  return await handle.runTurn({
    message: preparedMessage,
    images,
    model,
    reasoningTier,
    customProvider,
    signal,
    onEvent,
  });
}

export async function warmCliEngineSession({
  sessionId = 'default',
  orionApiKey = null,
  workspaceRoot,
} = {}) {
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  handle.ensureStarted();
  if (!handle.cliSessionId) {
    handle.writeCommand({ type: 'get_state' }, 8000)
      .then((resp) => handle.seedStateFromResponse(resp?.data))
      .catch(() => {});
  }
  return true;
}

const btwTopicHandles = new Map(); // `${sessionId}::${topicId}::${effectiveRoot}` -> RpcSessionHandle
const btwActiveRuns = new Map();   // `${sessionId}::${topicId}::${effectiveRoot}` -> { recordId, abort }

function getBtwHistoryFile(sessionId = 'default', workspaceRoot = '') {
  const dir = path.join(os.homedir(), '.orion-cli', 'btw-agentic');
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {}
  const hash = crypto
    .createHash('sha1')
    .update(`${sessionId}::${workspaceRoot}`)
    .digest('hex')
    .slice(0, 16);
  return path.join(dir, `${hash}.json`);
}

function readBtwHistoryRecords(sessionId, workspaceRoot) {
  const file = getBtwHistoryFile(sessionId, workspaceRoot);
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBtwHistoryRecords(sessionId, workspaceRoot, records) {
  const file = getBtwHistoryFile(sessionId, workspaceRoot);
  try {
    fs.writeFileSync(file, JSON.stringify(records.slice(0, 40), null, 2), { mode: 0o600 });
  } catch {}
}

function upsertBtwTurnTimeline(turn, event) {
  if (!turn || !event || !event.type) return;
  if (!Array.isArray(turn.timeline)) turn.timeline = [];
  if (!Array.isArray(turn.toolCalls)) turn.toolCalls = [];

  if (event.type === 'agent_thought_start') {
    const id = `thought-${event.step || 1}`;
    if (!turn.timeline.some((i) => i.id === id)) {
      turn.timeline.push({
        id,
        kind: 'thought',
        step: event.step || 1,
        thought: '',
        isStreaming: true,
        startedAt: event.startedAt || Date.now(),
      });
    }
  } else if (event.type === 'agent_thought_chunk') {
    const id = `thought-${event.step || 1}`;
    const existing = turn.timeline.find((i) => i.id === id);
    if (existing) {
      existing.thought = `${existing.thought || ''}${event.chunk || ''}`;
      existing.isStreaming = true;
    } else {
      turn.timeline.push({
        id,
        kind: 'thought',
        step: event.step || 1,
        thought: event.chunk || '',
        isStreaming: true,
        startedAt: Date.now(),
      });
    }
  } else if (event.type === 'agent_thought_done' || event.type === 'agent_thought') {
    const id = `thought-${event.step || 1}`;
    const existing = turn.timeline.find((i) => i.id === id);
    if (existing) {
      existing.thought = event.thought || event.content || existing.thought;
      existing.isStreaming = false;
      existing.durationMs = event.durationMs ?? (Date.now() - (existing.startedAt || Date.now()));
    } else if ((event.thought || event.content || '').trim()) {
      turn.timeline.push({
        id,
        kind: 'thought',
        step: event.step || 1,
        thought: event.thought || event.content || '',
        isStreaming: false,
        durationMs: event.durationMs ?? 0,
      });
    }
  } else if (event.type === 'tool_call_start') {
    const tc = {
      id: event.toolCallId,
      tool: event.tool,
      args: event.args,
      status: event.needsApproval ? 'waiting_approval' : 'running',
      reason: event.reason,
      step: event.step,
    };
    turn.toolCalls = [...turn.toolCalls.filter((t) => t.id !== tc.id), tc];
    turn.timeline = [
      ...turn.timeline.filter((i) => !(i.kind === 'tool' && i.id === tc.id)),
      { id: tc.id, kind: 'tool', toolCall: tc },
    ];
  } else if (
    event.type === 'tool_call_update' ||
    event.type === 'tool_call_complete' ||
    event.type === 'tool_call_waiting_choice' ||
    event.type === 'tool_call_waiting_approval' ||
    event.type === 'tool_call_running' ||
    event.type === 'tool_call_rejected'
  ) {
    const patch = {};
    if (event.type === 'tool_call_update') {
      patch.result = event.result;
      const swarm = event.result?.swarm;
      if (swarm) {
        patch.status = swarm.running > 0 ? 'running' : (swarm.failed > 0 && swarm.completed === 0 ? 'error' : 'completed');
      }
    } else if (event.type === 'tool_call_complete') {
      const swarmStillRunning = event.result?.swarm?.running > 0;
      patch.status = event.isError ? 'error' : (swarmStillRunning ? 'running' : 'completed');
      patch.result = event.result;
      patch.durationMs = event.durationMs;
      patch.durationSec = event.durationSec;
      patch.summary = event.summary;
    } else if (event.type === 'tool_call_waiting_choice') {
      patch.status = 'waiting_choice';
      patch.question = event.question;
      patch.options = event.options;
    } else if (event.type === 'tool_call_waiting_approval') {
      patch.status = 'waiting_approval';
      patch.reason = event.reason;
    } else if (event.type === 'tool_call_running') {
      patch.status = 'running';
    } else if (event.type === 'tool_call_rejected') {
      patch.status = 'rejected';
    }

    turn.toolCalls = turn.toolCalls.map((t) => (t.id === event.toolCallId ? { ...t, ...patch } : t));
    turn.timeline = turn.timeline.map((i) =>
      i.kind === 'tool' && i.id === event.toolCallId
        ? { ...i, toolCall: { ...i.toolCall, ...patch } }
        : i
    );
  } else if (event.type === 'text_delta' && event.delta) {
    turn.answer = `${turn.answer || ''}${event.delta}`;
  }
}

function getOrCreateBtwHandle({ sessionId = 'default', topicId, workspaceRoot, orionApiKey = null }) {
  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  const key = `btw::${sessionId}::${topicId}::${effectiveRoot}`;
  let handle = btwTopicHandles.get(key);
  if (handle && !handle.closed) return { handle, key, effectiveRoot };

  const extraEnv = {};
  if (orionApiKey && typeof orionApiKey === 'string' && orionApiKey.trim() && orionApiKey.trim() !== '__cli_managed__') {
    extraEnv.ORION_API_KEY = orionApiKey.trim();
  }
  handle = new RpcSessionHandle(key, effectiveRoot, extraEnv, null);
  btwTopicHandles.set(key, handle);
  return { handle, key, effectiveRoot };
}

export async function runCliEngineBtw({
  sessionId = 'default',
  workspaceRoot,
  question,
  recordId,
  model = 'orion',
  reasoningTier = 'medium',
  customProvider = null,
  orionApiKey = null,
  mainContextSummary = '',
  signal,
  onEvent,
}) {
  const trimmed = typeof question === 'string' ? question.trim() : '';
  if (!trimmed) throw new Error('Pertanyaan /btw tidak boleh kosong.');

  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  const records = readBtwHistoryRecords(sessionId, effectiveRoot);
  const existing = recordId ? records.find((r) => r.id === recordId) : null;
  const topicId = existing?.id || `btw-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const now = Date.now();

  const newTurn = {
    question: trimmed,
    answer: '',
    timeline: [],
    toolCalls: [],
    status: 'running',
    createdAt: now,
    updatedAt: now,
  };

  let record;
  let isFirstTurnOfTopic = false;
  if (existing) {
    record = {
      ...existing,
      followUps: [...(existing.followUps || []), newTurn],
      updatedAt: now,
    };
  } else {
    isFirstTurnOfTopic = true;
    record = {
      id: topicId,
      leafId: null,
      ...newTurn,
      followUps: [],
    };
  }

  const nextRecords = [record, ...records.filter((r) => r.id !== topicId)];
  writeBtwHistoryRecords(sessionId, effectiveRoot, nextRecords);
  onEvent?.({ type: 'btw_record', record });

  const { handle: btwHandle, key: runKey } = getOrCreateBtwHandle({
    sessionId,
    topicId,
    workspaceRoot: effectiveRoot,
    orionApiKey,
  });

  const activeTurnRef = existing
    ? record.followUps[record.followUps.length - 1]
    : record;

  // Build agentic prompt with optional main-session context on the first turn of this /btw thread
  const trimmedCtx = typeof mainContextSummary === 'string' ? mainContextSummary.trim() : '';
  const cliPrompt =
    isFirstTurnOfTopic && trimmedCtx
      ? `[Konteks Percakapan Sesi Utama]\n${trimmedCtx}\n\n[Tugas / Pertanyaan Sampingan (/btw)]\n${trimmed}`
      : trimmed;

  const runAbortController = new AbortController();
  const onParentAbort = () => runAbortController.abort();
  if (signal) {
    if (signal.aborted) runAbortController.abort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }
  btwActiveRuns.set(runKey, { sessionId, topicId, effectiveRoot, abort: runAbortController });

  try {
    const result = await btwHandle.runTurn({
      message: cliPrompt,
      model,
      reasoningTier,
      customProvider,
      signal: runAbortController.signal,
      onEvent: (ev) => {
        upsertBtwTurnTimeline(activeTurnRef, ev);
        onEvent?.({ ...ev, recordId: topicId });
      },
    });

    activeTurnRef.answer = result?.finalResponse || activeTurnRef.answer || '';
    activeTurnRef.status = 'complete';
    activeTurnRef.updatedAt = Date.now();
    // Mark any still-streaming thoughts as finished
    if (Array.isArray(activeTurnRef.timeline)) {
      activeTurnRef.timeline = activeTurnRef.timeline.map((item) =>
        item.kind === 'thought' && item.isStreaming ? { ...item, isStreaming: false } : item
      );
    }

    const latestList = readBtwHistoryRecords(sessionId, effectiveRoot);
    writeBtwHistoryRecords(sessionId, effectiveRoot, [
      record,
      ...latestList.filter((r) => r.id !== topicId),
    ]);
    return record;
  } catch (err) {
    activeTurnRef.status = err?.name === 'AbortError' ? 'cancelled' : 'error';
    if (err?.name !== 'AbortError') {
      activeTurnRef.error = err?.message || 'Gagal menjalankan agen CLI pada /btw.';
    }
    activeTurnRef.updatedAt = Date.now();
    const latestList = readBtwHistoryRecords(sessionId, effectiveRoot);
    writeBtwHistoryRecords(sessionId, effectiveRoot, [
      record,
      ...latestList.filter((r) => r.id !== topicId),
    ]);
    throw err;
  } finally {
    btwActiveRuns.delete(runKey);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

export async function cancelCliEngineBtw({ sessionId = 'default', workspaceRoot, recordId } = {}) {
  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  let cancelled = false;
  for (const [runKey, entry] of btwActiveRuns.entries()) {
    if (
      entry.sessionId === sessionId &&
      entry.effectiveRoot === effectiveRoot &&
      (!recordId || entry.topicId === recordId)
    ) {
      entry.abort.abort();
      btwActiveRuns.delete(runKey);
      const handle = btwTopicHandles.get(runKey);
      if (handle && !handle.closed) {
        handle.writeCommand({ type: 'abort' }, 4000).catch(() => {});
      }
      cancelled = true;
    }
  }
  return cancelled;
}

export async function getCliEngineBtwHistory({ sessionId = 'default', workspaceRoot } = {}) {
  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  return readBtwHistoryRecords(sessionId, effectiveRoot);
}

export async function runCliEngineCommand({
  sessionId = 'default',
  workspaceRoot,
  command,
  args = '',
  orionApiKey = null,
} = {}) {
  const cmd = String(command || '').trim().toLowerCase().replace(/^\//, '');
  const trimmedArgs = String(args || '').trim();
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  handle.ensureStarted();

  let rpcPayload;
  let timeoutMs = 15000;
  switch (cmd) {
    case 'compact':
      rpcPayload = { type: 'compact', ...(trimmedArgs ? { customInstructions: trimmedArgs } : {}) };
      timeoutMs = 45000;
      break;
    case 'stats':
    case 'usage':
    case 'session':
      rpcPayload = { type: 'get_session_stats' };
      break;
    case 'rename':
      if (!trimmedArgs) throw new Error('Gunakan: /rename <nama baru>');
      rpcPayload = { type: 'set_session_name', name: trimmedArgs };
      break;
    case 'fork':
      rpcPayload = { type: 'fork' };
      timeoutMs = 20000;
      break;
    case 'handoff':
      rpcPayload = { type: 'handoff', ...(trimmedArgs ? { customInstructions: trimmedArgs } : {}) };
      timeoutMs = 45000;
      break;
    case 'export':
      rpcPayload = { type: 'export_html' };
      timeoutMs = 20000;
      break;
    case 'fast':
      rpcPayload = { type: 'set_fast_mode', enabled: trimmedArgs === 'off' ? false : true };
      break;
    case 'slow':
      rpcPayload = { type: 'set_slow_mode', enabled: trimmedArgs === 'off' ? false : true };
      break;
    case 'effort': {
      const level = mapReasoningLevel(trimmedArgs || 'medium');
      rpcPayload = { type: 'set_thinking_level', level };
      handle.lastThinkingLevel = level;
      break;
    }
    case 'commands':
      rpcPayload = { type: 'get_available_commands' };
      break;
    case 'goal': {
      const lower = trimmedArgs.toLowerCase();
      if (!trimmedArgs || lower === 'status' || lower === 'get') {
        rpcPayload = { type: 'goal', op: 'get' };
      } else if (lower === 'pause') {
        rpcPayload = { type: 'goal', op: 'pause' };
      } else if (lower === 'resume') {
        rpcPayload = { type: 'goal', op: 'resume' };
      } else if (lower === 'drop' || lower === 'stop' || lower === 'cancel') {
        rpcPayload = { type: 'goal', op: 'drop' };
      } else {
        rpcPayload = { type: 'goal', op: 'create', objective: trimmedArgs };
      }
      break;
    }
    case 'clear':
      rpcPayload = { type: 'clear_context' };
      break;
    default:
      throw new Error(`Perintah CLI /${cmd} belum didukung melalui RPC bridge.`);
  }

  const resp = await handle.writeCommand(rpcPayload, timeoutMs);
  const data = resp?.data || null;

  let message = `Perintah /${cmd} berhasil dijalankan.`;
  if (cmd === 'stats' || cmd === 'usage' || cmd === 'session') {
    const tokens = data?.tokens || {};
    const totalTokens = Number(tokens.total || ((tokens.input || 0) + (tokens.output || 0)));
    const cost = typeof data?.cost === 'number' ? `$${data.cost.toFixed(4)}` : '$0.0000';
    message = `Sesi: ${data?.userMessages ?? 0} pesan · ${totalTokens.toLocaleString()} token · ${cost}`;
  } else if (cmd === 'rename') {
    message = `Sesi diubah namanya menjadi "${trimmedArgs}"`;
  } else if (cmd === 'effort') {
    message = `Tingkat penalaran diubah ke ${mapReasoningLevel(trimmedArgs || 'medium')}`;
  } else if (cmd === 'fast') {
    message = `Mode Fast: ${trimmedArgs === 'off' ? 'NONAKTIF' : 'AKTIF'}`;
  } else if (cmd === 'slow') {
    message = `Mode Slow: ${trimmedArgs === 'off' ? 'NONAKTIF' : 'AKTIF'}`;
  } else if (cmd === 'export' && data?.path) {
    message = `Percakapan diekspor ke: ${data.path}`;
  } else if (cmd === 'compact') {
    message = 'Konteks percakapan berhasil dikompres.';
  } else if (cmd === 'fork') {
    message = 'Sesi berhasil digandakan (fork).';
  } else if (cmd === 'clear') {
    message = 'Konteks percakapan berhasil dibersihkan.';
  } else if (cmd === 'goal') {
    const op = rpcPayload.op;
    if (op === 'create') message = `Goal dimulai: "${trimmedArgs}"`;
    else if (op === 'pause') message = 'Goal dijeda.';
    else if (op === 'resume') message = 'Goal dilanjutkan.';
    else if (op === 'drop') message = 'Goal dibatalkan.';
    else message = data?.objective ? `Goal aktif: ${data.objective} (${data.status || 'active'})` : 'Tidak ada goal aktif.';
  }

  return { success: true, command: cmd, data, message };
}

export async function steerCliEngineSession({
  sessionId = 'default',
  workspaceRoot,
  message,
  mode = 'steer',
  orionApiKey = null,
} = {}) {
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!trimmed) throw new Error('Pesan steer/follow-up wajib diisi.');
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  handle.ensureStarted();
  const type = mode === 'follow_up' ? 'follow_up' : 'steer';
  const resp = await handle.writeCommand({ type, message: trimmed }, 10000);
  return { success: true, mode: type, data: resp?.data || null };
}

export async function manageCliEngineQueue({
  sessionId = 'default',
  workspaceRoot,
  action,
  index = 0,
  message = null,
  queue = null,
  orionApiKey = null,
} = {}) {
  if (action !== 'promote' && action !== 'remove') {
    throw new Error('Action antrean harus "promote" atau "remove".');
  }
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  handle.ensureStarted();

  let targetMessage = typeof message === 'string' && message.length > 0 ? message : null;
  let targetQueue = queue === 'steering' || queue === 'followUp' ? queue : null;

  if (!targetMessage || (action === 'remove' && !targetQueue)) {
    const stateResp = await handle.writeCommand({ type: 'get_state' }, 5000);
    const qm = stateResp?.data?.queuedMessages || {};
    const steering = Array.isArray(qm.steering) ? qm.steering : [];
    const followUp = Array.isArray(qm.followUp) ? qm.followUp : [];
    const idx = Number.isInteger(index) && index >= 0 ? index : 0;

    if (action === 'promote') {
      targetMessage = targetMessage || (targetQueue === 'steering' ? steering[idx] : followUp[idx]) || steering[idx] || null;
    } else if (targetMessage) {
      targetQueue = steering.includes(targetMessage) ? 'steering' : 'followUp';
    } else if (targetQueue === 'steering') {
      targetMessage = steering[idx] ?? null;
    } else if (targetQueue === 'followUp') {
      targetMessage = followUp[idx] ?? null;
    } else if (idx < steering.length) {
      targetQueue = 'steering';
      targetMessage = steering[idx];
    } else if (idx - steering.length < followUp.length) {
      targetQueue = 'followUp';
      targetMessage = followUp[idx - steering.length];
    }
  }

  if (typeof targetMessage !== 'string') {
    throw new Error('Pesan antrean tidak ditemukan pada indeks tersebut.');
  }

  const rpcPayload = action === 'promote'
    ? { type: 'promote_queued_message', message: targetMessage }
    : { type: 'remove_queued_message', message: targetMessage, queue: targetQueue || 'followUp' };

  const resp = await handle.writeCommand(rpcPayload, 10000);
  return { success: true, action, data: resp?.data || null };
}

export async function getCliEngineState({
  sessionId = 'default',
  workspaceRoot,
} = {}) {
  const available = isCliEngineAvailable();
  if (!available) {
    return { available: false, active: false, state: null };
  }
  const effectiveRoot = (workspaceRoot && String(workspaceRoot).trim()) || process.cwd();
  const resumeFile = findCliSessionFile(sessionId);
  const handle = findExistingHandle(sessionId, effectiveRoot, resumeFile);

  if (!handle || handle.closed || !handle.child || handle.child.killed || handle.child.exitCode !== null) {
    return { available: true, active: false, state: null };
  }

  const [stateRes, statsRes] = await Promise.allSettled([
    handle.writeCommand({ type: 'get_state' }, 5000),
    handle.writeCommand({ type: 'get_session_stats' }, 5000),
  ]);

  const s = stateRes.status === 'fulfilled' ? stateRes.value?.data || null : null;
  const stats = statsRes.status === 'fulfilled' ? statsRes.value?.data || null : null;

  const ctx = s?.contextUsage || {};
  const contextTokens = typeof ctx.tokens === 'number' ? ctx.tokens : null;
  const contextWindow = typeof ctx.contextWindow === 'number' ? ctx.contextWindow : null;
  const contextPercent = typeof ctx.percent === 'number'
    ? ctx.percent
    : (contextTokens !== null && contextWindow > 0 ? Math.round((contextTokens / contextWindow) * 1000) / 10 : null);

  const tokens = stats?.tokens || {};
  const totalTokens = typeof tokens.total === 'number'
    ? tokens.total
    : (typeof tokens.input === 'number' || typeof tokens.output === 'number'
      ? (tokens.input || 0) + (tokens.output || 0)
      : null);
  const cost = typeof stats?.cost === 'number' ? stats.cost : null;

  return {
    available: true,
    active: true,
    state: {
      isStreaming: Boolean(s?.isStreaming || handle.activeTurn),
      thinkingLevel: s?.thinkingLevel ?? handle.lastThinkingLevel ?? null,
      contextTokens,
      contextWindow,
      contextPercent,
      totalTokens,
      cost,
      queuedMessages: s?.queuedMessages || { steering: [], followUp: [] },
      goal: s?.goal ?? null,
    },
  };
}

export async function steerCliSubagent({
  sessionId = 'default',
  workspaceRoot,
  agentId,
  message,
  orionApiKey = null,
} = {}) {
  const subagentId = typeof agentId === 'string' ? agentId.trim() : '';
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!subagentId) throw new Error('agentId wajib diisi.');
  if (!trimmed) throw new Error('message wajib diisi.');
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  handle.ensureStarted();
  const resp = await handle.writeCommand({ type: 'steer_subagent', subagentId, message: trimmed }, 10000);
  return { success: true, data: resp?.data || null };
}

export async function cancelCliSubagent({
  sessionId = 'default',
  workspaceRoot,
  agentId,
  orionApiKey = null,
} = {}) {
  const subagentId = typeof agentId === 'string' ? agentId.trim() : '';
  if (!subagentId) throw new Error('agentId wajib diisi.');
  const handle = getOrCreateHandle({ sessionId, workspaceRoot, orionApiKey });
  handle.ensureStarted();
  const resp = await handle.writeCommand({ type: 'cancel_subagent', subagentId }, 10000);
  return { success: true, data: resp?.data || null };
}

export async function probeCliEngineRpc(workspaceRoot = process.cwd()) {
  const key = `__probe__::${workspaceRoot}`;
  const handle = new RpcSessionHandle(key, workspaceRoot);
  try {
    handle.ensureStarted();
    const state = await handle.writeCommand({ type: 'get_state' }, 10000);
    return { ok: true, state: state.data || null };
  } finally {
    handle.dispose();
  }
}
