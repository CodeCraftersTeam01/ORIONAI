import fs from 'fs';
import path from 'path';
import os from 'os';
import { getCliSessions, findCliSessionFile } from './cliStateSyncService.js';

const orionConfigDir = path.join(os.homedir(), '.orion');
const sessionsFile = path.join(orionConfigDir, 'sessions.json');

function ensureConfigDir() {
  if (!fs.existsSync(orionConfigDir)) {
    fs.mkdirSync(orionConfigDir, { recursive: true });
  }
}

/**
 * Format relative time (e.g. "Baru saja", "5 menit lalu", "2 jam lalu", "Kemarin")
 */
export function formatRelativeTime(dateInput) {
  if (!dateInput) return '';
  const date = typeof dateInput === 'number' ? new Date(dateInput) : new Date(dateInput);
  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffSec < 60) return 'Baru saja';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} menit lalu`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`;
  if (diffSec < 172800) return 'Kemarin';
  return `${Math.floor(diffSec / 86400)} hari lalu`;
}

/**
 * Clean & truncate a title from a prompt
 */
function createTitleFromText(text, maxLen = 30) {
  if (!text) return 'Percakapan Baru';
  const clean = text.replace(/[\r\n\t]+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen) + '...';
}

/**
 * Safely read sessions file
 */
function readSessionsRaw() {
  ensureConfigDir();
  if (!fs.existsSync(sessionsFile)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(sessionsFile, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Error parsing sessions.json:', err.message);
    return null;
  }
}

/**
 * Safely write sessions file atomically
 */
function writeSessionsRaw(data) {
  ensureConfigDir();
  // Persist ONLY activeSessionId and at most 1 unsent empty draft session (messages.length === 0).
  // All actual conversation history lives in ~/.orion-cli/agent/sessions/*.jsonl so CLI and GUI stay 1:1.
  const activeId = data.activeSessionId || null;
  const emptyDraft = Array.isArray(data.sessions)
    ? data.sessions.find(
        (s) =>
          s &&
          s.id === activeId &&
          s.source !== 'cli' &&
          !String(s.id || '').startsWith('cli-') &&
          (!Array.isArray(s.messages) || s.messages.length === 0)
      )
    : null;
  const payload = {
    activeSessionId: activeId,
    updatedAt: Date.now(),
    sessions: emptyDraft ? [emptyDraft] : [],
  };

  const tempFile = `${sessionsFile}.tmp.${Date.now()}`;
  try {
    fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tempFile, sessionsFile);
  } catch (err) {
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch {}
    // Fallback direct write
    fs.writeFileSync(sessionsFile, JSON.stringify(payload, null, 2), 'utf8');
  }
}

/**
 * Generate a new default session object
 */
export function createDefaultSession(title = 'Percakapan Perdana') {
  const now = new Date().toISOString();
  return {
    id: `session-${Date.now()}`,
    title,
    createdAt: now,
    updatedAt: now,
    projectPath: null,
    projectName: null,
    messages: [],
  };
}

/**
 * Get all sessions and current active session ID
 */
export function getAllSessions() {
  const data = readSessionsRaw();
  let cliSessions = [];
  try {
    cliSessions = getCliSessions(40);
  } catch {}

  const fileSessions = Array.isArray(data?.sessions) ? data.sessions : [];
  const activeDraft = fileSessions.find(
    (s) =>
      s &&
      s.id === data?.activeSessionId &&
      s.source !== 'cli' &&
      !String(s.id || '').startsWith('cli-') &&
      (!Array.isArray(s.messages) || s.messages.length === 0)
  );

  if (cliSessions.length === 0 && !activeDraft) {
    const defaultSession = createDefaultSession();
    const initialData = {
      activeSessionId: defaultSession.id,
      updatedAt: Date.now(),
      sessions: [defaultSession],
    };
    writeSessionsRaw(initialData);
    return initialData;
  }

  const mergedSessions = [...cliSessions].sort(
    (a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime()
  );
  if (activeDraft) {
    mergedSessions.unshift(activeDraft);
  }

  let activeId = data?.activeSessionId;
  const exists = mergedSessions.some((s) => s.id === activeId);
  if (!exists) {
    activeId = mergedSessions[0]?.id || null;
  }

  return {
    activeSessionId: activeId,
    updatedAt: data?.updatedAt || Date.now(),
    sessions: mergedSessions,
  };
}

/**
 * Get a specific session by ID
 */
export function getSessionById(sessionId) {
  const { sessions } = getAllSessions();
  return sessions.find((s) => s.id === sessionId) || null;
}

/**
 * Get active session
 */
export function getActiveSession() {
  const { activeSessionId, sessions } = getAllSessions();
  const session = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  return session || null;
}

/**
 * Set active session ID
 */
export function setActiveSessionId(sessionId) {
  const data = getAllSessions();
  const exists = data.sessions.some((s) => s.id === sessionId);
  if (!exists) return false;

  data.activeSessionId = sessionId;
  data.updatedAt = Date.now();
  writeSessionsRaw(data);
  return true;
}

/**
 * Create a new session
 */
export function createSession({ title = 'Percakapan Baru', projectPath = null, projectName = null, id = null } = {}) {
  const data = getAllSessions();
  const now = new Date().toISOString();
  const newSession = {
    id: id || `session-${Date.now()}`,
    title,
    createdAt: now,
    updatedAt: now,
    projectPath,
    projectName,
    messages: [],
  };

  data.sessions = [newSession, ...data.sessions];
  data.activeSessionId = newSession.id;
  data.updatedAt = Date.now();
  writeSessionsRaw(data);
  return newSession;
}

/**
 * Delete a session by ID
 */
export function deleteSession(sessionId) {
  if (sessionId && String(sessionId).startsWith('cli-')) {
    const cliFile = findCliSessionFile(sessionId);
    if (cliFile && fs.existsSync(cliFile)) {
      try {
        fs.unlinkSync(cliFile);
      } catch {}
    }
  }

  const data = getAllSessions();
  const remaining = data.sessions.filter((s) => s.id !== sessionId);

  if (remaining.length === 0) {
    const fresh = createDefaultSession();
    writeSessionsRaw({
      activeSessionId: fresh.id,
      updatedAt: Date.now(),
      sessions: [fresh],
    });
    return { success: true, activeSessionId: fresh.id };
  }

  let nextActiveId = data.activeSessionId;
  if (data.activeSessionId === sessionId) {
    nextActiveId = remaining[0].id;
  }

  writeSessionsRaw({
    activeSessionId: nextActiveId,
    updatedAt: Date.now(),
    sessions: remaining,
  });

  return { success: true, activeSessionId: nextActiveId };
}

/**
 * Append a message to a session (User or Assistant)
 * Automatically derives session title on first user message if default
 */
export function appendMessageToSession(sessionId, message) {
  const data = getAllSessions();
  let session = data.sessions.find((s) => s.id === sessionId);

  if (!session) {
    // If session doesn't exist, create it
    session = createSession({ id: sessionId });
    data.sessions = [session, ...data.sessions.filter((s) => s.id !== sessionId)];
  }

  const now = new Date().toISOString();
  const msgObj = {
    id: message.id || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: message.role || 'user',
    content: message.content || '',
    timestamp: message.timestamp || now,
    ...(message.model ? { model: message.model } : {}),
    ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}),
    ...(message.attachments ? { attachments: message.attachments } : {}),
  };

  // Auto-set title from first user message if title is generic
  const isGenericTitle =
    !session.title ||
    session.title === 'Percakapan Baru' ||
    session.title === 'Percakapan Perdana' ||
    session.title === 'Sesi Terminal';

  if (isGenericTitle && message.role === 'user' && message.content) {
    session.title = createTitleFromText(message.content);
  }

  session.messages = session.messages || [];
  session.messages.push(msgObj);
  session.updatedAt = now;

  // Move active/updated session to front of the list
  const otherSessions = data.sessions.filter((s) => s.id !== session.id);
  data.sessions = [session, ...otherSessions];
  data.activeSessionId = session.id;
  data.updatedAt = Date.now();

  writeSessionsRaw(data);
  return { session, message: msgObj };
}

/**
 * Clear all messages in a session
 */
export function clearSessionMessages(sessionId) {
  const data = getAllSessions();
  const session = data.sessions.find((s) => s.id === sessionId);
  if (!session) return false;

  session.messages = [];
  session.updatedAt = new Date().toISOString();
  data.updatedAt = Date.now();
  writeSessionsRaw(data);
  return true;
}

/**
 * Rename session title
 */
export function renameSession(sessionId, newTitle) {
  const data = getAllSessions();
  const session = data.sessions.find((s) => s.id === sessionId);
  if (!session) return false;

  session.title = newTitle.trim();
  session.updatedAt = new Date().toISOString();
  data.updatedAt = Date.now();
  writeSessionsRaw(data);
  return true;
}

/**
 * Full sync / save from client (View)
 * Merges cleanly with any server-side additions
 */
export function syncAllSessions({ sessions = [], activeSessionId = null }) {
  if (!Array.isArray(sessions) || sessions.length === 0) {
    return getAllSessions();
  }

  const existing = getAllSessions();
  const incomingDraft = sessions.find(
    (s) =>
      s &&
      s.id === activeSessionId &&
      s.source !== 'cli' &&
      !String(s.id || '').startsWith('cli-') &&
      (!Array.isArray(s.messages) || s.messages.length === 0)
  );

  const cliOnly = (existing.sessions || []).filter(
    (s) => s && (s.source === 'cli' || String(s.id || '').startsWith('cli-'))
  );
  const merged = incomingDraft ? [incomingDraft, ...cliOnly] : cliOnly;

  const finalActiveId =
    (activeSessionId && merged.some((s) => s.id === activeSessionId) ? activeSessionId : null) ||
    existing.activeSessionId ||
    merged[0]?.id ||
    null;

  const payload = {
    activeSessionId: finalActiveId,
    updatedAt: Date.now(),
    sessions: merged.length > 0 ? merged : [createDefaultSession()],
  };

  writeSessionsRaw(payload);
  return payload;
}
