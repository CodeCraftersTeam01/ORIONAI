import { Router } from 'express';
import { runAgentLoop, resolveApproval } from '../agent/agentLoop.js';
import {
  runCliEngineTurn,
  warmCliEngineSession,
  resolveCliUiRequest,
  isCliEngineAvailable,
  abortCliEngineSession,
  getActiveCliSessions,
  runCliEngineBtw,
  cancelCliEngineBtw,
  getCliEngineBtwHistory,
  runCliEngineCommand,
  steerCliEngineSession,
  manageCliEngineQueue,
  getCliEngineState,
  steerCliSubagent,
  cancelCliSubagent,
} from '../agent/cliEngineBridge.js';
import { TOOL_DEFINITIONS } from '../agent/tools.js';
import { chatRateLimiter, validateChatInput } from '../middleware/security.js';
import { getDefaultWorkspacePath } from './workspaceRoutes.js';

const router = Router();

// GET /api/agent/tools - Get list of agent tools
router.get('/tools', (req, res) => {
  res.json({
    success: true,
    tools: TOOL_DEFINITIONS,
  });
});

// POST /api/agent/approve & /api/agent/choice - Approve, reject, or submit choice for pending tool execution
router.post(['/approve', '/choice'], (req, res) => {
  const { toolCallId, approved, choice, selected, index } = req.body;
  if (!toolCallId) {
    return res.status(400).json({ success: false, message: 'toolCallId wajib diisi.' });
  }

  let resolvePayload;
  if (selected !== undefined || choice !== undefined) {
    const chosenText = selected !== undefined ? selected : choice;
    resolvePayload = {
      selected: chosenText,
      index: index ?? 0,
      cancelled: approved === false,
    };
  } else if (approved === false) {
    resolvePayload = {
      selected: "Ditolak",
      index: -1,
      cancelled: true,
    };
  } else {
    resolvePayload = Boolean(approved);
  }

  const resolved = resolveCliUiRequest(toolCallId, resolvePayload) || resolveApproval(toolCallId, resolvePayload);
  if (!resolved) {
    return res.status(404).json({
      success: false,
      message: 'Permintaan persetujuan/pilihan tidak ditemukan atau sudah kadaluarsa.',
    });
  }

  res.json({
    success: true,
    toolCallId,
    resolved: resolvePayload,
    message:
      typeof resolvePayload === 'object'
        ? `Opsi '${resolvePayload.selected}' berhasil dipilih.`
        : resolvePayload
          ? 'Tindakan telah disetujui.'
          : 'Tindakan telah ditolak.',
  });
});

// GET /api/agent/active - List currently running background CLI agent sessions
router.get('/active', (req, res) => {
  res.json({
    success: true,
    activeSessions: getActiveCliSessions(),
  });
});

// POST /api/agent/warm - Pre-warm Orion CLI RPC process for snappy first turn
router.post('/warm', (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.json({ success: false, available: false });
  }
  const { sessionId = 'default', workspaceRoot } = req.body || {};
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  warmCliEngineSession({
    sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
    workspaceRoot: effectiveWorkspace,
  }).catch(() => {});
  res.json({ success: true, warming: true });
});

// POST /api/agent/stop - Explicitly stop an active background CLI agent session
router.post('/stop', async (req, res) => {
  const { sessionId = 'default', workspaceRoot } = req.body || {};
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  const stopped = await abortCliEngineSession(sessionId, effectiveWorkspace);
  res.json({ success: true, stopped });
});

// GET /api/agent/btw/history - List persisted /btw side questions for the active session
router.get('/btw/history', async (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.json({ success: true, records: [] });
  }
  const sessionId = typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
    ? req.query.sessionId.trim()
    : 'default';
  const effectiveWorkspace = (typeof req.query.workspaceRoot === 'string' && req.query.workspaceRoot.trim())
    ? req.query.workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const records = await getCliEngineBtwHistory({ sessionId, workspaceRoot: effectiveWorkspace });
    res.json({ success: true, records });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, records: [] });
  }
});

// POST /api/agent/btw/cancel - Cancel the active /btw side question
router.post('/btw/cancel', async (req, res) => {
  const { sessionId = 'default', workspaceRoot, recordId } = req.body || {};
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  const cancelled = await cancelCliEngineBtw({
    sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
    workspaceRoot: effectiveWorkspace,
    recordId,
  });
  res.json({ success: true, cancelled });
});

// POST /api/agent/btw - Stream an independent /btw side question using session context
router.post('/btw', chatRateLimiter, (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.status(503).json({ success: false, message: 'Orion CLI Engine tidak tersedia.' });
  }
  const {
    question,
    recordId,
    sessionId = 'default',
    model = 'orion',
    reasoningTier = 'medium',
    customProvider = null,
    orionApiKey = null,
    mainContextSummary = '',
    workspaceRoot,
  } = req.body || {};

  if (typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ success: false, message: 'Pertanyaan /btw wajib diisi.' });
  }

  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();

  const abortController = new AbortController();
  let clientDisconnected = false;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const sendEvent = (data) => {
    if (clientDisconnected || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    if (typeof res.flush === 'function') res.flush();
  };

  req.on('close', () => {
    clientDisconnected = true;
    abortController.abort();
  });

  runCliEngineBtw({
    sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
    workspaceRoot: effectiveWorkspace,
    question: question.trim(),
    recordId,
    model,
    reasoningTier,
    customProvider,
    orionApiKey,
    mainContextSummary,
    signal: abortController.signal,
    onEvent: (frame) => sendEvent(frame),
  })
    .then((record) => {
      sendEvent({ type: 'btw_done', record });
      res.end();
    })
    .catch((err) => {
      sendEvent({ type: 'btw_error', message: err.message });
      res.end();
    });
});

// POST /api/agent/command - Forward CLI slash commands to active RPC session
router.post('/command', async (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.status(503).json({ success: false, message: 'Orion CLI Engine tidak tersedia.' });
  }
  const { sessionId = 'default', workspaceRoot, command, args = '', orionApiKey = null } = req.body || {};
  if (!command || typeof command !== 'string') {
    return res.status(400).json({ success: false, message: 'Nama perintah wajib diisi.' });
  }
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const result = await runCliEngineCommand({
      sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
      workspaceRoot: effectiveWorkspace,
      command,
      args,
      orionApiKey,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// GET /api/agent/state - Poll live CLI engine state without spawning a cold process
router.get('/state', async (req, res) => {
  const sessionId = typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
    ? req.query.sessionId.trim()
    : 'default';
  const effectiveWorkspace = typeof req.query.workspaceRoot === 'string' && req.query.workspaceRoot.trim()
    ? req.query.workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const result = await getCliEngineState({ sessionId, workspaceRoot: effectiveWorkspace });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, available: isCliEngineAvailable(), active: false, state: null, message: err.message });
  }
});

// POST /api/agent/steer - Send live steer or follow-up message to active CLI session
router.post('/steer', async (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.status(503).json({ success: false, message: 'Orion CLI Engine tidak tersedia.' });
  }
  const { sessionId = 'default', workspaceRoot, message, mode = 'steer', orionApiKey = null } = req.body || {};
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ success: false, message: 'message wajib diisi.' });
  }
  if (mode !== 'steer' && mode !== 'follow_up') {
    return res.status(400).json({ success: false, message: 'mode harus "steer" atau "follow_up".' });
  }
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const result = await steerCliEngineSession({
      sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
      workspaceRoot: effectiveWorkspace,
      message: message.trim(),
      mode,
      orionApiKey,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// POST /api/agent/queue - Promote or remove a queued message in active CLI session
router.post('/queue', async (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.status(503).json({ success: false, message: 'Orion CLI Engine tidak tersedia.' });
  }
  const { sessionId = 'default', workspaceRoot, action, index = 0, message = null, queue = null, orionApiKey = null } = req.body || {};
  if (action !== 'promote' && action !== 'remove') {
    return res.status(400).json({ success: false, message: 'action harus "promote" atau "remove".' });
  }
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const result = await manageCliEngineQueue({
      sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
      workspaceRoot: effectiveWorkspace,
      action,
      index: Number.isInteger(index) ? index : Number.parseInt(index, 10) || 0,
      message,
      queue,
      orionApiKey,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// POST /api/agent/subagent/steer - Steer a running CLI subagent
router.post('/subagent/steer', async (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.status(503).json({ success: false, message: 'Orion CLI Engine tidak tersedia.' });
  }
  const { sessionId = 'default', workspaceRoot, agentId, message, orionApiKey = null } = req.body || {};
  if (typeof agentId !== 'string' || !agentId.trim()) {
    return res.status(400).json({ success: false, message: 'agentId wajib diisi.' });
  }
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ success: false, message: 'message wajib diisi.' });
  }
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const result = await steerCliSubagent({
      sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
      workspaceRoot: effectiveWorkspace,
      agentId: agentId.trim(),
      message: message.trim(),
      orionApiKey,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// POST /api/agent/subagent/cancel - Cancel a running CLI subagent
router.post('/subagent/cancel', async (req, res) => {
  if (!isCliEngineAvailable()) {
    return res.status(503).json({ success: false, message: 'Orion CLI Engine tidak tersedia.' });
  }
  const { sessionId = 'default', workspaceRoot, agentId, orionApiKey = null } = req.body || {};
  if (typeof agentId !== 'string' || !agentId.trim()) {
    return res.status(400).json({ success: false, message: 'agentId wajib diisi.' });
  }
  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();
  try {
    const result = await cancelCliSubagent({
      sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
      workspaceRoot: effectiveWorkspace,
      agentId: agentId.trim(),
      orionApiKey,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// POST /api/agent/run - Run autonomous agent loop with SSE real-time events
router.post('/run', chatRateLimiter, validateChatInput, (req, res) => {
  const {
    message,
    history = [],
    attachments = [],
    sessionId = 'default',
    engineMode = 'cli',
    model = 'orion',
    reasoningTier = null,
    customProvider = null,
    orionApiKey = null,
    workspaceRoot,
    isVoiceMode = false,
  } = req.body;

  const effectiveWorkspace = (typeof workspaceRoot === 'string' && workspaceRoot.trim())
    ? workspaceRoot.trim()
    : getDefaultWorkspacePath();

  const useCliEngine = engineMode !== 'legacy' && !isVoiceMode && isCliEngineAvailable();
  const abortController = new AbortController();
  let clientDisconnected = false;

  // Set SSE Headers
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

  function sendEvent(data) {
    if (clientDisconnected || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    if (typeof res.flush === 'function') {
      res.flush();
    }
  }

  // Keep SSE stream alive for Safari / reverse proxies during long thinking or approval pauses
  const heartbeatInterval = setInterval(() => {
    if (clientDisconnected || res.writableEnded) {
      clearInterval(heartbeatInterval);
      return;
    }
    try {
      res.write(': keep-alive\n\n');
      if (typeof res.flush === 'function') res.flush();
    } catch {
      clearInterval(heartbeatInterval);
    }
  }, 15000);

  req.on('close', () => {
    clientDisconnected = true;
    clearInterval(heartbeatInterval);
    // Keep CLI engine runs alive in the background when user navigates away or closes tab;
    // explicit cancellation goes through POST /api/agent/stop.
    if (!useCliEngine) {
      abortController.abort();
    }
  });

  const runnerPromise = useCliEngine
    ? runCliEngineTurn({
        sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'default',
        message,
        attachments,
        model,
        reasoningTier,
        customProvider,
        orionApiKey,
        workspaceRoot: effectiveWorkspace,
        onEvent: (event) => {
          sendEvent(event);
        },
      })
    : runAgentLoop({
        message,
        history,
        model,
        reasoningTier,
        customProvider,
        orionApiKey,
        workspaceRoot: effectiveWorkspace,
        isVoiceMode: Boolean(isVoiceMode),
        signal: abortController.signal,
        onEvent: (event) => {
          sendEvent(event);
        },
      });

  runnerPromise
    .then((result) => {
      clearInterval(heartbeatInterval);
      sendEvent({ type: 'stream_end', result });
      res.end();
    })
    .catch((err) => {
      clearInterval(heartbeatInterval);
      if (err.name === 'AbortError') return;
      sendEvent({ type: 'agent_error', message: err.message });
      res.end();
    });
});

export default router;
