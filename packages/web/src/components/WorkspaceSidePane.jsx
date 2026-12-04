import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Search,
  FileDiff,
  FileText,
  Terminal as TerminalIcon,
  MessageSquarePlus,
  Plus,
  X,
  RefreshCw,
  Check,
  Copy,
  PanelRightClose,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Network,
  Loader2,
  Send,
  Square,
} from 'lucide-react';
import SideQuestionPane from './SideQuestionPane';

function formatSubTool(name) {
  if (!name) return '';
  const n = String(name).toLowerCase();
  if (n === 'read_file') return 'read';
  if (n === 'write_file') return 'write';
  if (n === 'edit_file') return 'edit';
  if (n === 'run_command') return 'bash';
  if (n === 'grep_search') return 'grep';
  if (n === 'find_files') return 'find';
  return name;
}

function getSubagentWorkers(entry) {
  if (entry?.swarm && Array.isArray(entry.swarm.workers) && entry.swarm.workers.length > 0) {
    return entry.swarm.workers;
  }
  const args = entry?.args;
  if (!args || typeof args !== 'object') return [];
  const tasks = Array.isArray(args.tasks) ? args.tasks : args.task ? [args] : [];
  return tasks.map((t, i) => ({
    id: t?.name || `agent-${i + 1}`,
    status: entry.status === 'completed' ? 'completed' : entry.status === 'error' ? 'failed' : 'running',
    currentTool: null,
    currentToolArgs: null,
    recentTools: [],
    toolCount: 0,
    lastIntent: t?.task || t?.description || '',
    output: '',
    error: '',
  }));
}

function getSubagentOneLine(worker) {
  if (worker.status === 'failed' || worker.status === 'aborted') {
    return { tool: null, text: worker.error || 'Gagal' };
  }
  if (worker.currentTool) {
    return {
      tool: formatSubTool(worker.currentTool),
      text: worker.currentToolArgs || worker.currentToolIntent || worker.lastIntent || '',
    };
  }
  const recent = Array.isArray(worker.recentTools) ? worker.recentTools : [];
  if (recent.length > 0) {
    const last = recent[recent.length - 1];
    return {
      tool: formatSubTool(last.rawTool || last.tool),
      text: last.args || last.intent || (worker.status === 'completed' ? 'Selesai' : ''),
    };
  }
  if (worker.status === 'completed') {
    const first = String(worker.output || worker.lastIntent || 'Selesai')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    return { tool: null, text: first || 'Selesai' };
  }
  if (worker.stage) return { tool: null, text: worker.stage };
  if (worker.lastIntent) return { tool: null, text: worker.lastIntent };
  if (worker.streamingKind === 'text') return { tool: null, text: 'Menulis hasil...' };
  if (worker.streamingKind === 'thinking') return { tool: null, text: 'Berpikir...' };
  return { tool: null, text: 'Menunggu...' };
}

function parseUnifiedDiff(diffText) {
  if (!diffText) return [];
  const rawLines = diffText.split('\n');
  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const line of rawLines) {
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file') ||
      line.startsWith('deleted file')
    ) {
      continue;
    }
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunkMatch) {
      oldLine = parseInt(hunkMatch[1], 10);
      newLine = parseInt(hunkMatch[2], 10);
      inHunk = true;
      rows.push({ type: 'hunk', text: line });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('+')) {
      rows.push({ type: 'add', oldNum: '', newNum: newLine++, text: line.slice(1) });
    } else if (line.startsWith('-')) {
      rows.push({ type: 'del', oldNum: oldLine++, newNum: '', text: line.slice(1) });
    } else if (line.startsWith('\\')) {
      rows.push({ type: 'meta', oldNum: '', newNum: '', text: line });
    } else {
      rows.push({ type: 'ctx', oldNum: oldLine++, newNum: newLine++, text: line.startsWith(' ') ? line.slice(1) : line });
    }
  }
  return rows;
}

function getBasename(p) {
  if (!p) return 'workspace';
  const clean = String(p).replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

function TabIcon({ type }) {
  if (type === 'review') return <FileDiff size={13} />;
  if (type === 'terminal') return <TerminalIcon size={13} />;
  if (type === 'btw') return <MessageSquarePlus size={13} />;
  if (type === 'subagents') return <Network size={13} />;
  if (type === 'file') return <FileText size={13} />;
  return <FolderOpen size={13} />;
}

function WorkspaceSidePane({
  isOpen = false,
  width = 520,
  onResizeWidth,
  onClose,
  sessionId = '',
  workspaceRoot = '',
  requestedTab = null,
  requestedTabNonce = 0,
  requestedFile = null,
  requestedFileNonce = 0,
  subagentSwarms = [],
  backgroundTasks = [],
  btwProps = {},
  onCopyText,
  onShowToast,
}) {
  const [tabs, setTabs] = useState([]);
  const [activeTabId, setActiveTabId] = useState('launcher');
  const [expandedSubId, setExpandedSubId] = useState(null);
  const [steerSubId, setSteerSubId] = useState(null);
  const [steerInput, setSteerInput] = useState('');
  const [subActionBusy, setSubActionBusy] = useState({});
  const [subFeedback, setSubFeedback] = useState({});
  const [isResizing, setIsResizing] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const prevWidthRef = useRef(width);

  // Launcher search
  const [launcherQuery, setLauncherQuery] = useState('');
  const [launcherFiles, setLauncherFiles] = useState([]);

  // Open File modal
  const [isFileModalOpen, setIsFileModalOpen] = useState(false);
  const [fileQuery, setFileQuery] = useState('');
  const [fileList, setFileList] = useState([]);
  const [fileListTotal, setFileListTotal] = useState(0);
  const [fileLoading, setFileLoading] = useState(false);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const fileSearchInputRef = useRef(null);

  // Review state
  const [reviewData, setReviewData] = useState(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [selectedDiffFile, setSelectedDiffFile] = useState('');
  const [showReviewSidebar, setShowReviewSidebar] = useState(true);
  const [isCommitOpen, setIsCommitOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [commitBusy, setCommitBusy] = useState(false);
  const [commitStatus, setCommitStatus] = useState('');

  // File viewer cache
  const [fileContents, setFileContents] = useState({});
  const [copiedFileKey, setCopiedFileKey] = useState('');

  // Terminal state (per terminal tab id)
  const [terminals, setTerminals] = useState({
    'term-1': {
      id: 'term-1',
      title: 'zsh',
      cwd: workspaceRoot || '',
      promptUser: '',
      promptHost: '',
      entries: [],
      running: false,
    },
  });
  const [termInput, setTermInput] = useState('');
  const [termHistory, setTermHistory] = useState([]);
  const [termHistoryIdx, setTermHistoryIdx] = useState(-1);
  const [showTermSidebar, setShowTermSidebar] = useState(true);
  const termEndRef = useRef(null);
  const termInputRef = useRef(null);
  const termRunIdRef = useRef(null);
  const termAbortRef = useRef(null);
  const termActiveIdRef = useRef(null);

  const stopRunningTerminal = useCallback((abortStream = false) => {
    const runId = termRunIdRef.current;
    if (runId) {
      fetch('/api/workspace/terminal/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
      }).catch(() => {});
    }
    if (abortStream || !runId) {
      termAbortRef.current?.abort();
    }
  }, []);

  useEffect(() => () => stopRunningTerminal(true), [stopRunningTerminal]);

  const handleSteerSubagent = useCallback(
    async (agentId, rowId, e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const message = steerInput.trim();
      if (!message || !agentId) return;
      setSubActionBusy((prev) => ({ ...prev, [rowId]: 'steer' }));
      try {
        const res = await fetch('/api/agent/subagent/steer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: sessionId || undefined,
            workspaceRoot: workspaceRoot || undefined,
            agentId,
            message,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
          throw new Error(data.message || 'Gagal mengirim steer ke subagent');
        }
        setSteerInput('');
        setSteerSubId(null);
        setSubFeedback((prev) => ({ ...prev, [rowId]: 'Steer terkirim' }));
        onShowToast?.(`Instruksi steer dikirim ke ${agentId}`);
        setTimeout(() => {
          setSubFeedback((prev) => {
            if (!prev[rowId]) return prev;
            const next = { ...prev };
            delete next[rowId];
            return next;
          });
        }, 2500);
      } catch (err) {
        onShowToast?.(err.message || 'Gagal mengirim steer');
      } finally {
        setSubActionBusy((prev) => {
          const next = { ...prev };
          delete next[rowId];
          return next;
        });
      }
    },
    [steerInput, sessionId, workspaceRoot, onShowToast]
  );

  const handleCancelSubagent = useCallback(
    async (agentId, rowId, e) => {
      e?.stopPropagation?.();
      if (!agentId) return;
      setSubActionBusy((prev) => ({ ...prev, [rowId]: 'cancel' }));
      try {
        const res = await fetch('/api/agent/subagent/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: sessionId || undefined,
            workspaceRoot: workspaceRoot || undefined,
            agentId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
          throw new Error(data.message || 'Gagal menghentikan subagent');
        }
        if (steerSubId === rowId) {
          setSteerSubId(null);
          setSteerInput('');
        }
        setSubFeedback((prev) => ({ ...prev, [rowId]: 'Dihentikan' }));
        onShowToast?.(`Subagent ${agentId} dihentikan`);
      } catch (err) {
        onShowToast?.(err.message || 'Gagal menghentikan subagent');
      } finally {
        setSubActionBusy((prev) => {
          const next = { ...prev };
          delete next[rowId];
          return next;
        });
      }
    },
    [sessionId, workspaceRoot, steerSubId, onShowToast]
  );

  const openOrFocusTab = useCallback((tab) => {
    setTabs((prev) => {
      if (prev.some((t) => t.id === tab.id)) return prev;
      return [...prev, tab];
    });
    setActiveTabId(tab.id);
  }, []);

  const closeTab = useCallback(
    (tabId, e) => {
      e?.stopPropagation?.();
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const closed = idx >= 0 ? prev[idx] : null;
        if (closed?.type === 'terminal') {
          if (termActiveIdRef.current === tabId || termRunIdRef.current) {
            stopRunningTerminal(true);
            termRunIdRef.current = null;
            termAbortRef.current = null;
            termActiveIdRef.current = null;
          }
          setTerminals((curr) => ({
            ...curr,
            [tabId]: {
              id: tabId,
              title: curr[tabId]?.title || 'zsh',
              cwd: workspaceRoot || '',
              promptUser: curr[tabId]?.promptUser || '',
              promptHost: curr[tabId]?.promptHost || '',
              entries: [],
              running: false,
            },
          }));
          setTermInput('');
          setTermHistory([]);
          setTermHistoryIdx(-1);
        }
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          if (next.length === 0) {
            setActiveTabId('launcher');
          } else {
            const fallback = next[Math.min(idx, next.length - 1)];
            setActiveTabId(fallback.id);
          }
        }
        return next;
      });
    },
    [activeTabId, workspaceRoot, stopRunningTerminal]
  );

  // Sync external tab requests (e.g. /btw sent from main chat -> open Side Question tab)
  useEffect(() => {
    if (!requestedTabNonce || !requestedTab) return;
    if (requestedTab === 'btw') {
      openOrFocusTab({ id: 'btw', type: 'btw', title: 'Side Question' });
    } else if (requestedTab === 'subagents') {
      openOrFocusTab({ id: 'subagents', type: 'subagents', title: 'Subagents' });
    } else if (requestedTab === 'review') {
      openOrFocusTab({ id: 'review', type: 'review', title: 'Review' });
    } else if (requestedTab === 'files') {
      setFileQuery('');
      setIsFileModalOpen(true);
    } else if (requestedTab === 'terminal') {
      openOrFocusTab({ id: 'term-1', type: 'terminal', title: 'zsh' });
    } else if (requestedTab === 'launcher') {
      setActiveTabId('launcher');
    }
  }, [requestedTab, requestedTabNonce, openOrFocusTab]);

  // Keep default terminal cwd synced when workspaceRoot changes and terminal has no entries yet
  useEffect(() => {
    if (!workspaceRoot) return;
    setTerminals((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next)) {
        if (!next[k].cwd || next[k].entries.length === 0) {
          next[k] = { ...next[k], cwd: workspaceRoot };
        }
      }
      return next;
    });
  }, [workspaceRoot]);

  // Fetch Git Review data
  const fetchReview = useCallback(async () => {
    setReviewLoading(true);
    setReviewError('');
    try {
      const params = new URLSearchParams();
      if (workspaceRoot) params.set('root', workspaceRoot);
      const res = await fetch(`/api/workspace/git-review?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Gagal memuat git diff.');
      }
      setReviewData(data);
      const allFiles = [...(data.staged || []), ...(data.changes || [])];
      setSelectedDiffFile((prev) => {
        if (prev && allFiles.some((f) => f.path === prev)) return prev;
        return allFiles[0]?.path || '';
      });
    } catch (err) {
      setReviewError(err.message || 'Gagal memuat perubahan Git.');
    } finally {
      setReviewLoading(false);
    }
  }, [workspaceRoot]);

  useEffect(() => {
    if (isOpen && activeTabId === 'review') {
      fetchReview();
    }
  }, [isOpen, activeTabId, fetchReview]);

  // Fetch project files for Open File modal & launcher search
  const fetchFiles = useCallback(
    async (q = '', target = 'modal') => {
      if (target === 'modal') setFileLoading(true);
      try {
        const params = new URLSearchParams({ limit: target === 'modal' ? '60' : '8' });
        if (workspaceRoot) params.set('root', workspaceRoot);
        if (q.trim()) params.set('q', q.trim());
        const res = await fetch(`/api/workspace/files?${params.toString()}`);
        const data = await res.json();
        if (res.ok && data.success) {
          if (target === 'modal') {
            setFileList(data.files || []);
            setFileListTotal(data.total || 0);
            setSelectedFileIdx(0);
          } else {
            setLauncherFiles(data.files || []);
          }
        }
      } catch {
        if (target === 'modal') setFileList([]);
        else setLauncherFiles([]);
      } finally {
        if (target === 'modal') setFileLoading(false);
      }
    },
    [workspaceRoot]
  );

  useEffect(() => {
    if (!isFileModalOpen) return;
    const t = setTimeout(() => fetchFiles(fileQuery, 'modal'), fileQuery ? 120 : 0);
    return () => clearTimeout(t);
  }, [isFileModalOpen, fileQuery, fetchFiles]);

  useEffect(() => {
    if (!isFileModalOpen) return;
    const timer = setTimeout(() => fileSearchInputRef.current?.focus({ preventScroll: true }), 40);
    const onKey = (e) => {
      if (e.key === 'Escape') setIsFileModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [isFileModalOpen]);

  useEffect(() => {
    if (!isOpen || activeTabId !== 'launcher') return;
    if (!launcherQuery.trim()) {
      setLauncherFiles([]);
      return;
    }
    const t = setTimeout(() => fetchFiles(launcherQuery, 'launcher'), 150);
    return () => clearTimeout(t);
  }, [isOpen, activeTabId, launcherQuery, fetchFiles]);

  // Open a file in a viewer tab
  const openFileTab = useCallback(
    async (relPath, fileName) => {
      const tabId = `file:${relPath}`;
      openOrFocusTab({ id: tabId, type: 'file', title: fileName || getBasename(relPath), path: relPath });
      setIsFileModalOpen(false);
      setFileContents((prev) => ({
        ...prev,
        [relPath]: { ...(prev[relPath] || {}), loading: true, error: '' },
      }));
      try {
        const params = new URLSearchParams({ file: relPath });
        if (workspaceRoot) params.set('root', workspaceRoot);
        const res = await fetch(`/api/workspace/file?${params.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.message || 'Gagal membaca file.');
        setFileContents((prev) => ({
          ...prev,
          [relPath]: { ...data, loading: false, error: '' },
        }));
      } catch (err) {
        setFileContents((prev) => ({
          ...prev,
          [relPath]: { loading: false, error: err.message || 'Gagal membaca file.' },
        }));
      }
    },
    [workspaceRoot, openOrFocusTab]
  );

  // Sync external file open requests (e.g. clicking a filename in ToolCallBlock)
  useEffect(() => {
    if (!requestedFileNonce || !requestedFile) return;
    let relPath = String(requestedFile).trim();
    if (!relPath) return;
    if (workspaceRoot) {
      const normRoot = String(workspaceRoot).replace(/[\\/]+$/, '');
      if (normRoot && relPath.startsWith(normRoot)) {
        const stripped = relPath.slice(normRoot.length).replace(/^[\\/]+/, '');
        if (stripped) relPath = stripped;
      }
    }
    openFileTab(relPath, getBasename(relPath));
  }, [requestedFile, requestedFileNonce, workspaceRoot, openFileTab]);

  // Terminal command execution
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || null, [tabs, activeTabId]);
  const activeTerminal = activeTab?.type === 'terminal' ? terminals[activeTab.id] : null;
  const lastTermEntry = activeTerminal?.entries?.[activeTerminal.entries.length - 1];

  useEffect(() => {
    if (activeTab?.type === 'terminal') {
      termEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [activeTab?.type, activeTerminal?.entries?.length, lastTermEntry?.stdout?.length, lastTermEntry?.stderr?.length]);

  const handleRunTerminalCommand = async (e) => {
    e.preventDefault();
    if (!activeTab || activeTab.type !== 'terminal') return;
    const cmd = termInput.trim();
    const termId = activeTab.id;
    const current = terminals[termId];
    if (!current || current.running) return;

    setTermInput('');
    if (!cmd) return;

    if (cmd === 'clear') {
      setTerminals((prev) => ({
        ...prev,
        [termId]: { ...prev[termId], entries: [] },
      }));
      return;
    }

    setTermHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setTermHistoryIdx(-1);

    const entryId = `cmd-${Date.now()}`;
    const promptDir = getBasename(current.cwd || workspaceRoot);
    setTerminals((prev) => ({
      ...prev,
      [termId]: {
        ...prev[termId],
        running: true,
        entries: [
          ...prev[termId].entries,
          { id: entryId, command: cmd, promptDir, stdout: '', stderr: '', exitCode: null, pending: true },
        ],
      },
    }));

    const controller = new AbortController();
    termAbortRef.current = controller;
    termRunIdRef.current = null;
    termActiveIdRef.current = termId;

    const applyTerminalPatch = (patch) => {
      setTerminals((prev) => {
        const t = prev[termId];
        if (!t) return prev;
        return {
          ...prev,
          [termId]: {
            ...t,
            ...(typeof patch.running === 'boolean' ? { running: patch.running } : {}),
            ...(patch.cwd ? { cwd: patch.cwd } : {}),
            ...(patch.promptUser ? { promptUser: patch.promptUser } : {}),
            ...(patch.promptHost ? { promptHost: patch.promptHost } : {}),
            entries: t.entries.map((item) => {
              if (item.id !== entryId) return item;
              return {
                ...item,
                ...(typeof patch.pending === 'boolean' ? { pending: patch.pending } : {}),
                ...(patch.stdoutChunk ? { stdout: item.stdout + patch.stdoutChunk } : {}),
                ...(patch.stderrChunk ? { stderr: item.stderr + patch.stderrChunk } : {}),
                ...(typeof patch.exitCode === 'number' ? { exitCode: patch.exitCode } : {}),
              };
            }),
          },
        };
      });
    };

    const handleSseEvent = (eventName, rawData) => {
      const trimmed = rawData.trim();
      if (!trimmed || trimmed === '[DONE]') return;
      let payload;
      try {
        payload = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (!payload || typeof payload !== 'object') return;
      if (payload.runId) {
        termRunIdRef.current = payload.runId;
      }
      const kind = String(payload.type || eventName || '').toLowerCase();
      const patch = {};
      if (payload.cwd) patch.cwd = payload.cwd;
      if (payload.promptUser) patch.promptUser = payload.promptUser;
      if (payload.promptHost) patch.promptHost = payload.promptHost;

      if (kind === 'stdout' || payload.stream === 'stdout') {
        const chunk = payload.data ?? payload.chunk ?? payload.text ?? payload.stdout ?? '';
        if (chunk) patch.stdoutChunk = String(chunk);
      } else if (kind === 'stderr' || payload.stream === 'stderr') {
        const chunk = payload.data ?? payload.chunk ?? payload.text ?? payload.stderr ?? '';
        if (chunk) patch.stderrChunk = String(chunk);
      } else {
        if (typeof payload.stdout === 'string' && payload.stdout) patch.stdoutChunk = payload.stdout;
        if (typeof payload.stderr === 'string' && payload.stderr) patch.stderrChunk = payload.stderr;
      }

      if (kind === 'error' || payload.error) {
        const msg = payload.error || payload.message || 'Gagal menjalankan perintah.';
        patch.stderrChunk = (patch.stderrChunk || '') + (patch.stderrChunk ? '\n' : '') + msg;
        patch.exitCode = typeof payload.exitCode === 'number' ? payload.exitCode : 1;
        patch.pending = false;
        patch.running = false;
      } else if (kind === 'done' || kind === 'exit' || kind === 'close' || kind === 'end' || kind === 'stopped') {
        patch.exitCode = typeof payload.exitCode === 'number' ? payload.exitCode : typeof payload.code === 'number' ? payload.code : 0;
        patch.pending = false;
        patch.running = false;
      }

      if (Object.keys(patch).length > 0) {
        applyTerminalPatch(patch);
      }
    };

    try {
      const res = await fetch('/api/workspace/terminal/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root: workspaceRoot, cwd: current.cwd || workspaceRoot, command: cmd }),
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok) {
        let errMsg = 'Gagal menjalankan perintah.';
        try {
          const data = await res.json();
          if (data?.message || data?.error) errMsg = data.message || data.error;
        } catch {
          // ignore parse error
        }
        applyTerminalPatch({ stderrChunk: errMsg, exitCode: 1, pending: false, running: false });
        return;
      }

      if (!res.body || contentType.includes('application/json')) {
        const data = await res.json();
        applyTerminalPatch({
          cwd: data.cwd,
          promptUser: data.promptUser,
          promptHost: data.promptHost,
          stdoutChunk: data.stdout || '',
          stderrChunk: data.stderr || '',
          exitCode: typeof data.exitCode === 'number' ? data.exitCode : 0,
          pending: false,
          running: false,
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          if (!frame.trim()) continue;
          let eventName = '';
          const dataLines = [];
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (dataLines.length > 0) {
            handleSseEvent(eventName, dataLines.join('\n'));
          }
        }
      }

      if (buffer.trim()) {
        let eventName = '';
        const dataLines = [];
        for (const line of buffer.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }
        if (dataLines.length > 0) {
          handleSseEvent(eventName, dataLines.join('\n'));
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        applyTerminalPatch({
          stderrChunk: err?.message || 'Koneksi terminal terputus.',
          exitCode: 1,
          pending: false,
          running: false,
        });
      }
    } finally {
      if (termAbortRef.current === controller) {
        termAbortRef.current = null;
        termRunIdRef.current = null;
        termActiveIdRef.current = null;
      }
      applyTerminalPatch({ pending: false, running: false });
    }
  };

  // Commit handler in Review tab
  const handleCommit = async (e) => {
    e.preventDefault();
    if (!commitMessage.trim() || commitBusy) return;
    setCommitBusy(true);
    setCommitStatus('');
    try {
      const res = await fetch('/api/workspace/git-commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root: workspaceRoot, message: commitMessage.trim(), stageAll: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'Commit gagal.');
      setCommitMessage('');
      setIsCommitOpen(false);
      setCommitStatus('Commit berhasil.');
      fetchReview();
    } catch (err) {
      setCommitStatus(err.message || 'Commit gagal.');
    } finally {
      setCommitBusy(false);
    }
  };

  // Resize handle
  const handleResizeStart = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setIsResizing(true);
    setIsExpanded(false);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handleMove = (ev) => {
      onResizeWidth?.(startWidth + (startX - ev.clientX));
    };
    const handleUp = () => {
      setIsResizing(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const toggleExpand = () => {
    if (!isExpanded) {
      prevWidthRef.current = width;
      setIsExpanded(true);
      onResizeWidth?.(Math.min(820, Math.round(window.innerWidth * 0.6)));
    } else {
      setIsExpanded(false);
      onResizeWidth?.(prevWidthRef.current || 520);
    }
  };

  // Launcher actions (NO Browser, NO Plugins per user request)
  const launcherActions = useMemo(
    () => [
      {
        id: 'review',
        label: 'Review',
        icon: FileDiff,
        keywords: 'git diff changes commit uncommitted',
        onClick: () => openOrFocusTab({ id: 'review', type: 'review', title: 'Review' }),
      },
      {
        id: 'open-file',
        label: 'Open File',
        icon: FileText,
        keywords: 'file code read project',
        onClick: () => {
          setFileQuery('');
          setIsFileModalOpen(true);
        },
      },
      {
        id: 'terminal',
        label: 'Terminal',
        icon: TerminalIcon,
        keywords: 'zsh bash shell command console',
        onClick: () => {
          openOrFocusTab({ id: 'term-1', type: 'terminal', title: 'zsh' });
          setTimeout(() => termInputRef.current?.focus({ preventScroll: true }), 80);
        },
      },
      {
        id: 'subagents',
        label: 'Subagents',
        icon: Network,
        keywords: 'subagent agent swarm worker task',
        onClick: () => openOrFocusTab({ id: 'subagents', type: 'subagents', title: 'Subagents' }),
      },
      {
        id: 'btw',
        label: 'Side Question',
        icon: MessageSquarePlus,
        keywords: 'btw tanya sampingan chat',
        onClick: () => openOrFocusTab({ id: 'btw', type: 'btw', title: 'Side Question' }),
      },
    ],
    [openOrFocusTab]
  );

  const filteredActions = useMemo(() => {
    const q = launcherQuery.trim().toLowerCase();
    if (!q) return launcherActions;
    return launcherActions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.keywords.includes(q)
    );
  }, [launcherActions, launcherQuery]);

  const handleLauncherSearchKeyDown = (e) => {
    if (e.key === 'Enter') {
      if (filteredActions.length > 0) {
        filteredActions[0].onClick();
      } else if (launcherFiles.length > 0) {
        openFileTab(launcherFiles[0].path, launcherFiles[0].name);
      }
    }
  };

  // Review parsed diff
  const activeDiffText = reviewData?.diffs?.[selectedDiffFile] || '';
  const activeDiffRows = useMemo(() => parseUnifiedDiff(activeDiffText), [activeDiffText]);
  const allReviewFiles = useMemo(() => {
    if (!reviewData) return [];
    const seen = new Set();
    const list = [];
    for (const f of [...(reviewData.staged || []), ...(reviewData.changes || [])]) {
      if (!seen.has(f.path)) {
        seen.add(f.path);
        list.push(f);
      }
    }
    return list;
  }, [reviewData]);

  const activeFileEntry = activeTab?.type === 'file' ? fileContents[activeTab.path] : null;
  const activeFileLines = useMemo(() => {
    if (!activeFileEntry?.content) return [];
    return activeFileEntry.content.split('\n');
  }, [activeFileEntry?.content]);

  return (
    <>
      <aside
        className={`ag-btw-pane ag-ws-pane ${isOpen ? 'is-open' : 'is-closed'} ${isResizing ? 'is-resizing' : ''}`}
        style={{ '--btw-width': `${width}px` }}
        aria-label="Workspace Panel"
        aria-hidden={!isOpen}
      >
        <div
          className="ag-btw-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Ubah lebar panel kanan"
          title="Seret untuk mengubah lebar · Klik dua kali untuk reset"
          onPointerDown={handleResizeStart}
          onDoubleClick={() => onResizeWidth?.(520)}
        />

        <div className="ag-ws-shell">
          {/* Top Antigravity-style Tab Bar */}
          <div className="ag-ws-tabbar">
            <div className="ag-ws-tabs-scroll">
              {tabs.map((tab) => {
                const isActive = activeTabId === tab.id;
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    tabIndex={0}
                    aria-selected={isActive}
                    className={`ag-ws-tab ${isActive ? 'is-active' : ''}`}
                    onClick={() => setActiveTabId(tab.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveTabId(tab.id);
                      }
                    }}
                    title={tab.path || tab.title}
                  >
                    <TabIcon type={tab.type} />
                    <span className="ag-ws-tab-title">{tab.title}</span>
                    <button
                      type="button"
                      className="ag-ws-tab-close"
                      onClick={(e) => closeTab(tab.id, e)}
                      aria-label={`Tutup tab ${tab.title}`}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                className={`ag-ws-tab-plus ${activeTabId === 'launcher' ? 'is-active' : ''}`}
                onClick={() => setActiveTabId('launcher')}
                title="Buka menu panel (Review, Open File, Terminal, Side Question)"
                aria-label="Tab baru"
              >
                <Plus size={14} />
              </button>
            </div>

            <div className="ag-ws-tabbar-actions">
              <button
                type="button"
                className="ag-btw-icon-btn"
                onClick={toggleExpand}
                title={isExpanded ? 'Kembalikan lebar panel' : 'Perlebar panel'}
                aria-label={isExpanded ? 'Kembalikan lebar panel' : 'Perlebar panel'}
              >
                {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
              <button
                type="button"
                className="ag-btw-icon-btn"
                onClick={onClose}
                title="Tutup panel kanan"
                aria-label="Tutup panel kanan"
              >
                <PanelRightClose size={15} />
              </button>
            </div>
          </div>

          {/* Body Switcher */}
          <div className="ag-ws-body">
            {/* 1. LAUNCHER HOME */}
            {activeTabId === 'launcher' && (
              <div className="ag-ws-launcher">
                <div className="ag-ws-launcher-inner">
                  <div className="ag-ws-search-box">
                    <Search size={14} className="ag-ws-search-icon" />
                    <input
                      type="text"
                      className="ag-ws-search-input"
                      value={launcherQuery}
                      onChange={(e) => setLauncherQuery(e.target.value)}
                      onKeyDown={handleLauncherSearchKeyDown}
                      placeholder="Search files or actions..."
                      aria-label="Cari file atau aksi"
                    />
                    {launcherQuery && (
                      <button
                        type="button"
                        className="ag-ws-search-clear"
                        onClick={() => setLauncherQuery('')}
                        aria-label="Hapus pencarian"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="ag-ws-action-list" role="menu">
                    {filteredActions.map((action) => {
                      const Icon = action.icon;
                      return (
                        <button
                          key={action.id}
                          type="button"
                          className="ag-ws-action-item"
                          onClick={action.onClick}
                        >
                          <Icon size={15} className="ag-ws-action-icon" />
                          <span>{action.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {launcherFiles.length > 0 && (
                    <div className="ag-ws-section">
                      <div className="ag-ws-section-head">
                        <span>Files</span>
                        <span className="ag-ws-count">{launcherFiles.length}</span>
                      </div>
                      <div className="ag-ws-action-list">
                        {launcherFiles.map((f) => (
                          <button
                            key={f.path}
                            type="button"
                            className="ag-ws-action-item"
                            onClick={() => openFileTab(f.path, f.name)}
                            title={f.path}
                          >
                            <FileText size={14} className="ag-ws-action-icon" />
                            <span className="ag-ws-file-name">{f.name}</span>
                            {f.dir && <span className="ag-ws-file-dir">{f.dir}</span>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="ag-ws-section">
                    <div className="ag-ws-section-head">
                      <span>Background Tasks</span>
                      <span className="ag-ws-count">{backgroundTasks.length}</span>
                    </div>
                    {backgroundTasks.length === 0 ? (
                      <div className="ag-ws-section-empty">Tidak ada background task aktif.</div>
                    ) : (
                      <div className="ag-ws-action-list">
                        {backgroundTasks.map((task) => (
                          <button
                            key={task.id}
                            type="button"
                            className="ag-ws-action-item"
                            onClick={() => openOrFocusTab({ id: 'subagents', type: 'subagents', title: 'Subagents' })}
                          >
                            <Network size={14} className="ag-ws-action-icon" />
                            <span className="ag-ws-file-name">{task.label}</span>
                            {task.status && <span className="ag-ws-file-dir">{task.status}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 2. REVIEW TAB */}
            {activeTab?.type === 'review' && (
              <div className="ag-ws-review">
                <div className="ag-ws-review-bar">
                  <div className="ag-ws-review-meta">
                    <span className="ag-ws-review-pill">
                      Uncommitted{reviewData?.branch ? ` · ${reviewData.branch}` : ''}
                    </span>
                    {reviewData?.isGitRepo && (
                      <span className="ag-ws-diff-stats">
                        <span className="is-add">+{reviewData.summary?.additions || 0}</span>{' '}
                        <span className="is-del">-{reviewData.summary?.deletions || 0}</span>
                      </span>
                    )}
                  </div>

                  <div className="ag-ws-review-controls">
                    <button
                      type="button"
                      className="ag-btw-icon-btn"
                      onClick={fetchReview}
                      title="Muat ulang git diff"
                      aria-label="Muat ulang git diff"
                    >
                      <RefreshCw size={13} className={reviewLoading ? 'spin-icon' : ''} />
                    </button>
                    {reviewData?.isGitRepo && allReviewFiles.length > 0 && (
                      <button
                        type="button"
                        className="ag-ws-commit-btn"
                        onClick={() => {
                          setIsCommitOpen((v) => !v);
                          setCommitStatus('');
                        }}
                      >
                        Commit
                      </button>
                    )}
                    <button
                      type="button"
                      className="ag-btw-icon-btn"
                      onClick={() => setShowReviewSidebar((v) => !v)}
                      title="Tampilkan/sembunyikan daftar file"
                      aria-label="Toggle daftar file"
                    >
                      {showReviewSidebar ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>
                </div>

                {isCommitOpen && (
                  <form className="ag-ws-commit-bar" onSubmit={handleCommit}>
                    <input
                      type="text"
                      className="ag-ws-commit-input"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      placeholder="Tulis pesan commit (contoh: fix: perbaiki layout)..."
                      autoFocus
                    />
                    <button type="submit" className="ag-ws-commit-btn" disabled={commitBusy || !commitMessage.trim()}>
                      {commitBusy ? 'Menyimpan...' : 'Simpan'}
                    </button>
                    <button
                      type="button"
                      className="ag-ws-commit-cancel"
                      onClick={() => setIsCommitOpen(false)}
                    >
                      Batal
                    </button>
                  </form>
                )}

                {commitStatus && <div className="ag-ws-inline-notice">{commitStatus}</div>}

                {reviewLoading && !reviewData ? (
                  <div className="ag-ws-center-note">Memuat perubahan Git...</div>
                ) : reviewError ? (
                  <div className="ag-ws-center-note is-err">{reviewError}</div>
                ) : !reviewData?.isGitRepo ? (
                  <div className="ag-ws-center-note">Folder workspace ini bukan repositori Git.</div>
                ) : allReviewFiles.length === 0 ? (
                  <div className="ag-ws-center-note">Working tree bersih. Tidak ada perubahan belum di-commit.</div>
                ) : (
                  <div className="ag-ws-review-split">
                    <div className="ag-ws-diff-pane">
                      {selectedDiffFile && (
                        <>
                          <div className="ag-ws-diff-file-head">
                            <span className="ag-ws-diff-file-name">{getBasename(selectedDiffFile)}</span>
                            <span className="ag-ws-diff-file-path">{selectedDiffFile}</span>
                          </div>
                          <div className="ag-ws-diff-code">
                            {activeDiffRows.length === 0 ? (
                              <div className="ag-ws-center-note">Tidak ada diff teks untuk file ini (file biner atau kosong).</div>
                            ) : (
                              activeDiffRows.map((row, idx) =>
                                row.type === 'hunk' ? (
                                  <div key={idx} className="ag-ws-diff-hunk">
                                    {row.text}
                                  </div>
                                ) : (
                                  <div key={idx} className={`ag-ws-diff-line is-${row.type}`}>
                                    <span className="ag-ws-ln">{row.oldNum}</span>
                                    <span className="ag-ws-ln">{row.newNum}</span>
                                    <span className="ag-ws-diff-sign">
                                      {row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}
                                    </span>
                                    <span className="ag-ws-diff-text">{row.text || ' '}</span>
                                  </div>
                                )
                              )
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {showReviewSidebar && (
                      <div className="ag-ws-review-files">
                        <div className="ag-ws-rf-group">
                          <div className="ag-ws-rf-title">Staged Changes</div>
                          {(reviewData.staged || []).length === 0 ? (
                            <div className="ag-ws-rf-empty">No file changes</div>
                          ) : (
                            reviewData.staged.map((f) => (
                              <button
                                key={`s-${f.path}`}
                                type="button"
                                className={`ag-ws-rf-item ${selectedDiffFile === f.path ? 'is-active' : ''}`}
                                onClick={() => setSelectedDiffFile(f.path)}
                                title={f.path}
                              >
                                <span className="ag-ws-rf-name">{f.name}</span>
                                {f.dir && <span className="ag-ws-rf-dir">{f.dir}</span>}
                                <span className={`ag-ws-rf-badge is-${f.status.toLowerCase()}`}>{f.status}</span>
                              </button>
                            ))
                          )}
                        </div>

                        <div className="ag-ws-rf-group">
                          <div className="ag-ws-rf-title">Changes</div>
                          {(reviewData.changes || []).length === 0 ? (
                            <div className="ag-ws-rf-empty">No file changes</div>
                          ) : (
                            reviewData.changes.map((f) => (
                              <button
                                key={`c-${f.path}`}
                                type="button"
                                className={`ag-ws-rf-item ${selectedDiffFile === f.path ? 'is-active' : ''}`}
                                onClick={() => setSelectedDiffFile(f.path)}
                                title={f.path}
                              >
                                <span className="ag-ws-rf-name">{f.name}</span>
                                {f.dir && <span className="ag-ws-rf-dir">{f.dir}</span>}
                                <span className={`ag-ws-rf-badge is-${f.status.toLowerCase()}`}>{f.status}</span>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 3. FILE VIEWER TAB */}
            {activeTab?.type === 'file' && (
              <div className="ag-ws-file-viewer">
                <div className="ag-ws-file-bar">
                  <span className="ag-ws-file-bar-path" title={activeTab.path}>
                    {activeTab.path}
                  </span>
                  <div className="ag-ws-file-bar-actions">
                    {activeFileEntry?.content && (
                      <button
                        type="button"
                        className="ag-btw-icon-btn"
                        onClick={() => {
                          onCopyText?.(activeFileEntry.content);
                          setCopiedFileKey(activeTab.path);
                          setTimeout(() => setCopiedFileKey(''), 1600);
                        }}
                        title="Salin isi file"
                        aria-label="Salin isi file"
                      >
                        {copiedFileKey === activeTab.path ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                    )}
                  </div>
                </div>
                <div className="ag-ws-file-body">
                  {activeFileEntry?.loading ? (
                    <div className="ag-ws-center-note">Membaca file...</div>
                  ) : activeFileEntry?.error ? (
                    <div className="ag-ws-center-note is-err">{activeFileEntry.error}</div>
                  ) : activeFileEntry?.isBinary ? (
                    <div className="ag-ws-center-note">File biner tidak dapat ditampilkan sebagai teks.</div>
                  ) : (
                    <div className="ag-ws-code-lines">
                      {activeFileLines.map((line, i) => (
                        <div key={i} className="ag-ws-code-row">
                          <span className="ag-ws-ln">{i + 1}</span>
                          <span className="ag-ws-code-text">{line || ' '}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 4. TERMINAL TAB */}
            {activeTab?.type === 'terminal' && activeTerminal && (
              <div className="ag-ws-term-wrap">
                <div className="ag-ws-term-head">
                  <span className="ag-ws-term-title">
                    {activeTerminal.title}
                    {activeTerminal.cwd ? ` · ${getBasename(activeTerminal.cwd)}` : ''}
                  </span>
                  <div className="ag-ws-term-actions">
                    {activeTerminal.running && (
                      <button
                        type="button"
                        className="ag-ws-term-btn is-stop"
                        onClick={() => stopRunningTerminal(false)}
                        title="Hentikan perintah yang sedang berjalan"
                      >
                        Stop
                      </button>
                    )}
                    <button
                      type="button"
                      className="ag-ws-term-btn"
                      onClick={() =>
                        setTerminals((prev) => ({
                          ...prev,
                          [activeTab.id]: { ...prev[activeTab.id], entries: [] },
                        }))
                      }
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      className="ag-btw-icon-btn"
                      onClick={() => setShowTermSidebar((v) => !v)}
                      title="Toggle sidebar terminal"
                      aria-label="Toggle sidebar terminal"
                    >
                      {showTermSidebar ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>
                </div>

                <div className="ag-ws-term-split">
                  <div
                    className="ag-ws-term-console"
                    onClick={() => termInputRef.current?.focus({ preventScroll: true })}
                  >
                    {activeTerminal.entries.map((entry) => (
                      <div key={entry.id} className="ag-ws-term-entry">
                        <div className="ag-ws-term-cmd-line">
                          <span className="ag-ws-term-prompt">
                            {activeTerminal.promptUser ? `${activeTerminal.promptUser}@${activeTerminal.promptHost} ` : ''}
                            {entry.promptDir} %
                          </span>{' '}
                          <span>{entry.command}</span>
                        </div>
                        {entry.stdout && <pre className="ag-ws-term-out">{entry.stdout}</pre>}
                        {entry.stderr && <pre className="ag-ws-term-err">{entry.stderr}</pre>}
                        {entry.pending && <div className="ag-ws-term-pending">Menjalankan...</div>}
                      </div>
                    ))}

                    <form className="ag-ws-term-input-row" onSubmit={handleRunTerminalCommand}>
                      <span className="ag-ws-term-prompt">
                        {activeTerminal.promptUser ? `${activeTerminal.promptUser}@${activeTerminal.promptHost} ` : ''}
                        {getBasename(activeTerminal.cwd || workspaceRoot)} %
                      </span>
                      <input
                        ref={termInputRef}
                        type="text"
                        className="ag-ws-term-input"
                        value={termInput}
                        disabled={activeTerminal.running}
                        onChange={(e) => setTermInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp' && termHistory.length > 0) {
                            e.preventDefault();
                            const nextIdx = Math.min(termHistory.length - 1, termHistoryIdx + 1);
                            setTermHistoryIdx(nextIdx);
                            setTermInput(termHistory[nextIdx] || '');
                          } else if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            const nextIdx = termHistoryIdx - 1;
                            if (nextIdx < 0) {
                              setTermHistoryIdx(-1);
                              setTermInput('');
                            } else {
                              setTermHistoryIdx(nextIdx);
                              setTermInput(termHistory[nextIdx] || '');
                            }
                          }
                        }}
                        placeholder={activeTerminal.running ? 'Menunggu perintah selesai...' : 'Ketik perintah shell...'}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </form>
                    <div ref={termEndRef} />
                  </div>

                  {showTermSidebar && (
                    <div className="ag-ws-term-sidebar">
                      <div className="ag-ws-rf-group">
                        <div className="ag-ws-rf-title">Terminals</div>
                        {Object.values(terminals).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            className={`ag-ws-rf-item ${activeTabId === t.id ? 'is-active' : ''}`}
                            onClick={() => openOrFocusTab({ id: t.id, type: 'terminal', title: t.title })}
                          >
                            <TerminalIcon size={12} />
                            <span className="ag-ws-rf-name">{t.title}</span>
                          </button>
                        ))}
                      </div>
                      <div className="ag-ws-rf-group">
                        <div className="ag-ws-rf-title">Background Tasks</div>
                        {backgroundTasks.length === 0 ? (
                          <div className="ag-ws-rf-empty">Tidak ada task aktif</div>
                        ) : (
                          backgroundTasks.map((task) => (
                            <div key={task.id} className="ag-ws-rf-item" title={task.label}>
                              <TerminalIcon size={12} />
                              <span className="ag-ws-rf-name">{task.label}</span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 5. SUBAGENTS TAB */}
            {activeTab?.type === 'subagents' && (() => {
              const latestEntry = subagentSwarms.length > 0 ? subagentSwarms[subagentSwarms.length - 1] : null;
              const workers = latestEntry ? getSubagentWorkers(latestEntry) : [];
              const total = workers.length;
              const completed = workers.filter((w) => w.status === 'completed').length;
              const failed = workers.filter((w) => w.status === 'failed' || w.status === 'aborted').length;
              const running = workers.filter((w) => w.status === 'running').length;
              const pct = total > 0 ? Math.round(((completed + failed) / total) * 100) : 0;

              return (
                <div className="ag-ws-subagents">
                  <div className="ag-ws-sub-head">
                    <span className="ag-ws-sub-head-title">Subagents</span>
                    {total > 0 && (
                      <span className="ag-ws-sub-head-meta">
                        {completed}/{total} selesai
                        {running > 0 ? ` · ${running} berjalan` : ''}
                      </span>
                    )}
                  </div>
                  {total > 0 && (
                    <div className="ag-ws-sub-bar">
                      <div
                        className={`ag-ws-sub-bar-fill ${running > 0 ? 'is-running' : failed > 0 ? 'is-err' : 'is-done'}`}
                        style={{ width: `${Math.max(running > 0 ? 10 : 0, pct)}%` }}
                      />
                    </div>
                  )}

                  {total === 0 ? (
                    <div className="ag-ws-center-note">Belum ada subagent di sesi ini.</div>
                  ) : (
                    <div className="ag-ws-sub-list">
                      {workers.map((worker, idx) => {
                        const rowId = `${latestEntry.id}-${worker.id || idx}`;
                        const agentId = worker.id || worker.name || `agent-${idx + 1}`;
                        const isOpenRow = expandedSubId === rowId;
                        const isRun = worker.status === 'running' || worker.status === 'active';
                        const isDone = worker.status === 'completed';
                        const isErr = worker.status === 'failed' || worker.status === 'aborted';
                        const activity = getSubagentOneLine(worker);
                        const toolCount = Number(worker.toolCount) || (Array.isArray(worker.recentTools) ? worker.recentTools.length : 0);
                        const recentTools = Array.isArray(worker.recentTools) ? worker.recentTools : [];
                        const isSteerOpen = steerSubId === rowId;
                        const busyState = subActionBusy[rowId];
                        const feedbackText = subFeedback[rowId];

                        return (
                          <div key={rowId} className={`ag-ws-sub-item ${isOpenRow ? 'is-open' : ''}`}>
                            <button
                              type="button"
                              className="ag-ws-sub-row"
                              onClick={() => setExpandedSubId(isOpenRow ? null : rowId)}
                            >
                              <div className="ag-ws-sub-top">
                                <span className={`ag-ws-sub-icon ${isRun ? 'is-running' : isDone ? 'is-done' : isErr ? 'is-err' : ''}`}>
                                  {isRun ? (
                                    <Loader2 size={13} className="spin-icon" />
                                  ) : isDone ? (
                                    <Check size={13} />
                                  ) : (
                                    <X size={13} />
                                  )}
                                </span>
                                <span className="ag-ws-sub-name">{worker.id || worker.name || `Agent ${idx + 1}`}</span>
                                <span className="ag-ws-sub-tools">
                                  {toolCount > 0 ? `${toolCount} tool` : ''}
                                </span>
                                <ChevronRight size={13} className={`ag-ws-sub-chev ${isOpenRow ? 'is-open' : ''}`} />
                              </div>

                              <div className="ag-ws-sub-subline">
                                {activity.tool && <span className="ag-ws-sub-tooltag">{activity.tool}</span>}
                                <span className="ag-ws-sub-act">{activity.text || 'Menunggu...'}</span>
                              </div>
                            </button>

                            {(isRun || feedbackText) && (
                              <div className="ag-ws-sub-actions">
                                {isRun && (
                                  <>
                                    <button
                                      type="button"
                                      className={`ag-ws-sub-action-btn ${isSteerOpen ? 'is-active' : ''}`}
                                      disabled={Boolean(busyState)}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSteerSubId((prev) => (prev === rowId ? null : rowId));
                                        setSteerInput('');
                                      }}
                                    >
                                      Steer
                                    </button>
                                    <button
                                      type="button"
                                      className="ag-ws-sub-action-btn is-danger"
                                      disabled={Boolean(busyState)}
                                      onClick={(e) => handleCancelSubagent(agentId, rowId, e)}
                                    >
                                      <Square size={10} fill="currentColor" stroke="none" />
                                      <span>{busyState === 'cancel' ? '...' : 'Stop'}</span>
                                    </button>
                                  </>
                                )}
                                {feedbackText && (
                                  <span className="ag-ws-sub-feedback">{feedbackText}</span>
                                )}
                              </div>
                            )}

                            {isRun && isSteerOpen && (
                              <form
                                className="ag-ws-sub-steer-form"
                                onSubmit={(e) => handleSteerSubagent(agentId, rowId, e)}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="text"
                                  className="ag-ws-sub-steer-input"
                                  placeholder={`Instruksi steer untuk ${agentId}...`}
                                  value={steerInput}
                                  onChange={(e) => setSteerInput(e.target.value)}
                                  autoFocus
                                />
                                <button
                                  type="submit"
                                  className="ag-ws-sub-steer-send"
                                  disabled={!steerInput.trim() || busyState === 'steer'}
                                  title="Kirim instruksi steer"
                                  aria-label="Kirim instruksi steer"
                                >
                                  <Send size={12} />
                                </button>
                              </form>
                            )}

                            {isOpenRow && (
                              <div className="ag-ws-sub-detail">
                                {recentTools.length > 0 ? (
                                  <div className="ag-ws-sub-log">
                                    {recentTools.slice(-8).map((rt, rIdx) => (
                                      <div key={rIdx} className="ag-ws-sub-log-row">
                                        <span className="ag-ws-sub-tooltag">{formatSubTool(rt.rawTool || rt.tool)}</span>
                                        <span className="ag-ws-sub-act">{rt.args || rt.intent || ''}</span>
                                      </div>
                                    ))}
                                  </div>
                                ) : worker.output ? (
                                  <pre className="ag-ws-sub-out">{String(worker.output).slice(0, 600)}</pre>
                                ) : (
                                  <div className="ag-ws-sub-empty-log">Belum ada detail tool.</div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 6. SIDE QUESTION TAB */}
            {activeTab?.type === 'btw' && (
              <SideQuestionPane
                embedded
                isOpen={isOpen && activeTabId === 'btw'}
                width={width}
                onClose={onClose}
                onCopyText={onCopyText}
                {...btwProps}
              />
            )}
          </div>
        </div>
      </aside>

      {/* Open File Centered Modal (Antigravity Screenshot 4) */}
      {isFileModalOpen && (
        <div
          className="ag-ws-file-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Open File"
          onClick={() => setIsFileModalOpen(false)}
        >
          <div className="ag-ws-file-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ag-ws-file-modal-head">
              <span className="ag-ws-file-modal-badge">Files</span>
              <input
                ref={fileSearchInputRef}
                type="text"
                className="ag-ws-file-modal-input"
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedFileIdx((i) => Math.min(Math.max(0, fileList.length - 1), i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedFileIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && fileList[selectedFileIdx]) {
                    e.preventDefault();
                    const picked = fileList[selectedFileIdx];
                    openFileTab(picked.path, picked.name);
                  }
                }}
                placeholder="Search for files in the project..."
              />
              <button
                type="button"
                className="ag-btw-icon-btn"
                onClick={() => setIsFileModalOpen(false)}
                aria-label="Tutup pencarian file"
              >
                <X size={14} />
              </button>
            </div>

            <div className="ag-ws-file-modal-list">
              <div className="ag-ws-file-modal-section">
                {fileQuery.trim() ? 'Matching Files' : 'Recent Files'}
              </div>
              {fileLoading ? (
                <div className="ag-ws-file-modal-empty">Memuat daftar file...</div>
              ) : fileList.length === 0 ? (
                <div className="ag-ws-file-modal-empty">Tidak ada file yang cocok.</div>
              ) : (
                fileList.map((f, idx) => (
                  <button
                    key={f.path}
                    type="button"
                    className={`ag-ws-file-modal-row ${idx === selectedFileIdx ? 'is-active' : ''}`}
                    onMouseEnter={() => setSelectedFileIdx(idx)}
                    onClick={() => openFileTab(f.path, f.name)}
                  >
                    <FileText size={14} className="ag-ws-action-icon" />
                    <span className="ag-ws-file-name">{f.name}</span>
                    {f.dir && <span className="ag-ws-file-dir">{f.dir}</span>}
                  </button>
                ))
              )}
              {fileListTotal > fileList.length && (
                <div className="ag-ws-file-modal-more">
                  {fileListTotal - fileList.length} file lainnya... ketik untuk menyaring
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default React.memo(WorkspaceSidePane);
