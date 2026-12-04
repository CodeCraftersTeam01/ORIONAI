import React, { useState, useEffect, useMemo } from 'react';
import {
  Terminal,
  FileText,
  Trash2,
  Folder,
  Search,
  AlertTriangle,
  CheckCircle2,
  Circle,
  XCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  HelpCircle,
  Sparkles,
  ListChecks,
  Code2,
  Globe,
  Network,
} from 'lucide-react';
import AgentSwarmPanel from './AgentSwarmPanel';

function getBasename(p) {
  if (!p || typeof p !== 'string') return '';
  const cleaned = p.replace(/\/+$/, '');
  if (!cleaned || cleaned === '.') return '.';
  const parts = cleaned.split(/[/\\]/);
  return parts[parts.length - 1] || cleaned;
}

/**
 * Antigravity IDE-style crisp file-type badge/icon
 */
function FileTypeBadge({ filePath, tool }) {
  const t = (tool || '').toLowerCase();
  if (t === 'ls' || t === 'list_dir') {
    return <Folder size={13} className="ag-file-icon icon-folder" />;
  }
  if (t === 'bash' || t === 'run_command') {
    return <Terminal size={13} className="ag-file-icon icon-term" />;
  }
  if (t === 'find' || t === 'find_files' || t === 'grep' || t === 'grep_search' || t === 'glob' || t === 'web_search') {
    return <Search size={13} className="ag-file-icon icon-search" />;
  }
  if (t === 'todo' || t === 'todo_write') {
    return <ListChecks size={13} className="ag-file-icon icon-skill" />;
  }
  if (t === 'eval' || t === 'python') {
    return <Code2 size={13} className="ag-file-icon icon-term" />;
  }
  if (t === 'browser' || t === 'fetch') {
    return <Globe size={13} className="ag-file-icon icon-ask" />;
  }
  if (t === 'task' || t === 'swarm' || t === 'workpool') {
    return <Network size={13} className="ag-file-icon icon-ask" />;
  }
  if (t === 'delete_file') {
    return <Trash2 size={13} className="ag-file-icon icon-delete" />;
  }
  if (t === 'use_skill') {
    return <Sparkles size={13} className="ag-file-icon icon-skill" />;
  }
  if (t === 'ask_user') {
    return <HelpCircle size={13} className="ag-file-icon icon-ask" />;
  }

  const ext = (getBasename(filePath).split('.').pop() || '').toLowerCase();
  if (ext === 'jsx' || ext === 'tsx') {
    return <span className="ag-ext-badge ext-react">⚛</span>;
  }
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') {
    return <span className="ag-ext-badge ext-js">JS</span>;
  }
  if (ext === 'ts') {
    return <span className="ag-ext-badge ext-ts">TS</span>;
  }
  if (ext === 'json') {
    return <span className="ag-ext-badge ext-json">{'{}'}</span>;
  }
  if (ext === 'css' || ext === 'scss') {
    return <span className="ag-ext-badge ext-css">#</span>;
  }
  if (ext === 'html' || ext === 'htm') {
    return <span className="ag-ext-badge ext-html">&lt;&gt;</span>;
  }
  if (ext === 'py') {
    return <span className="ag-ext-badge ext-py">PY</span>;
  }
  if (ext === 'md') {
    return <span className="ag-ext-badge ext-md">MD</span>;
  }
  return <FileText size={13} className="ag-file-icon" />;
}

/**
 * Fallback client-side diff builder if tool result doesn't include server-computed hunks
 * (e.g. during waiting_approval or legacy saved messages).
 */
function buildFallbackDiff(toolName, args = {}) {
  const t = (toolName || '').toLowerCase();
  if (t === 'edit' || t === 'edit_file') {
    const editsList = Array.isArray(args.edits) && args.edits.length > 0
      ? args.edits
      : args.target_content
        ? [{ oldText: args.target_content, newText: args.replacement_content ?? '' }]
        : [];
    if (editsList.length === 0) return null;

    let added = 0;
    let removed = 0;
    const hunks = editsList.map((ed) => {
      const oldLines = String(ed.oldText || ed.old_str || ed.target_content || '').split('\n');
      const newLines = String(ed.newText ?? ed.new_str ?? ed.replacement_content ?? '').split('\n');
      removed += oldLines.length;
      added += newLines.length;
      return {
        startLine: 1,
        added: newLines.length,
        removed: oldLines.length,
        lines: [
          ...oldLines.map((text, i) => ({ type: 'remove', oldLine: i + 1, newLine: null, text })),
          ...newLines.map((text, i) => ({ type: 'add', oldLine: null, newLine: i + 1, text })),
        ],
      };
    });
    return { added, removed, hunks };
  }

  if ((t === 'write' || t === 'write_file') && typeof args.content === 'string') {
    const lines = args.content.split('\n');
    return {
      added: lines.length,
      removed: 0,
      hunks: [
        {
          startLine: 1,
          added: lines.length,
          removed: 0,
          lines: lines.slice(0, 60).map((text, i) => ({
            type: 'add',
            oldLine: null,
            newLine: i + 1,
            text,
          })),
        },
      ],
    };
  }
  return null;
}

function ToolCallBlock({
  toolCall,
  onApprove,
  onReject,
  onChooseOption,
  onOpenSubagents,
  onOpenFile,
  isApproving = false,
}) {
  const status = toolCall.status || 'running';
  const args = toolCall.args || {};
  const result = toolCall.result || null;
  const toolName = (toolCall.tool || '').toLowerCase();
  const hasLiveOutput = Boolean(result && (result.stdout || result.stderr || result.content));
  const [userToggled, setUserToggled] = useState(false);
  const [isExpanded, setIsExpanded] = useState(status === 'error');

  useEffect(() => {
    if (userToggled) return;
    if (status === 'error') {
      setIsExpanded(true);
    } else if (status === 'running' && hasLiveOutput && ['bash', 'run_command', 'eval', 'python'].includes(toolName)) {
      setIsExpanded(true);
    } else if (status === 'completed') {
      setIsExpanded(false);
    }
  }, [status, userToggled, hasLiveOutput, toolName]);

  const diffData = useMemo(() => {
    if (result?.diff && Array.isArray(result.diff.hunks) && result.diff.hunks.length > 0) {
      return result.diff;
    }
    return buildFallbackDiff(toolName, args);
  }, [result, toolName, args]);

  const getVerb = () => {
    const isRunning = status === 'running';
    switch (toolName) {
      case 'read_file':
      case 'read':
        return isRunning ? 'Analyzing' : 'Analyzed';
      case 'edit_file':
      case 'edit':
        return isRunning ? 'Editing' : 'Edited';
      case 'write_file':
      case 'write':
        return isRunning ? 'Writing' : result?.is_new === false ? 'Updated' : 'Created';
      case 'delete_file':
        return isRunning ? 'Deleting' : 'Deleted';
      case 'list_dir':
      case 'ls':
        return isRunning ? 'Listing' : 'Listed';
      case 'find_files':
      case 'find':
        return isRunning ? 'Finding' : 'Found';
      case 'grep_search':
      case 'grep':
        return isRunning ? 'Searching' : 'Searched';
      case 'glob':
        return isRunning ? 'Scanning' : 'Glob';
      case 'todo':
      case 'todo_write':
        return 'Tasks';
      case 'eval':
      case 'python':
        return isRunning ? 'Evaluating' : 'Eval';
      case 'browser':
        return isRunning ? 'Browsing' : 'Browser';
      case 'web_search':
        return isRunning ? 'Searching web' : 'Search';
      case 'fetch':
        return isRunning ? 'Fetching' : 'Fetch';
      case 'run_command':
      case 'bash':
        return isRunning ? 'Running' : 'Ran';
      case 'use_skill':
        return isRunning ? 'Loading skill' : 'Loaded skill';
      case 'task':
      case 'swarm':
      case 'workpool':
        return isRunning ? 'Agent Swarm' : 'Agent Swarm';
      case 'ask_user':
        return 'Asked';
      default:
        return isRunning ? `Running ${toolCall.tool || 'tool'}` : toolCall.tool || 'Tool';
    }
  };

  const isFileTool = ['read', 'read_file', 'edit', 'edit_file', 'write', 'write_file', 'delete_file', 'ls', 'list_dir'].includes(toolName);
  const fullPath = args.path || args.file_path || result?.path || '';
  const todoItems = useMemo(() => {
    if (toolName !== 'todo' && toolName !== 'todo_write') return [];
    const list = [];
    const resultPhases = Array.isArray(result?.details?.phases)
      ? result.details.phases
      : Array.isArray(result?.phases)
      ? result.phases
      : null;

    if (resultPhases && resultPhases.length > 0) {
      for (const ph of resultPhases) {
        for (const t of ph.tasks || []) {
          const label = typeof t === 'string' ? t : t?.content || t?.title || t?.task || '';
          if (label) list.push({ label, state: t?.status || 'pending' });
        }
      }
      if (list.length > 0) return list;
    }

    const rawText = typeof result?.content === 'string' ? result.content : typeof result?.stdout === 'string' ? result.stdout : '';
    if (rawText) {
      for (const line of rawText.split('\n')) {
        const m = line.match(/^\s*-\s*\[([ xX~•▸-])\]\s+(.+)$/);
        if (m) {
          const mark = m[1];
          const state =
            mark === 'x' || mark === 'X'
              ? 'completed'
              : mark === '~' || mark === '•' || mark === '▸'
              ? 'in_progress'
              : 'pending';
          list.push({ label: m[2].trim(), state });
        }
      }
      if (list.length > 0) return list;
    }

    if (Array.isArray(args.items)) {
      for (const it of args.items) {
        if (typeof it === 'string') list.push({ label: it, state: 'pending' });
        else if (it?.content || it?.title || it?.task) {
          list.push({ label: it.content || it.title || it.task, state: it.status || 'pending' });
        }
      }
    } else if (Array.isArray(args.todos)) {
      for (const it of args.todos) {
        if (typeof it === 'string') list.push({ label: it, state: 'pending' });
        else if (it?.content || it?.title || it?.task) {
          list.push({ label: it.content || it.title || it.task, state: it.status || 'pending' });
        }
      }
    } else if (Array.isArray(args.phases)) {
      for (const ph of args.phases) {
        for (const t of ph.tasks || []) {
          list.push({
            label: typeof t === 'string' ? t : t.content || t.title || t.task || '',
            state: t?.status || 'pending',
          });
        }
      }
    } else if (Array.isArray(args.ops)) {
      for (const op of args.ops) {
        const label = op.content || op.task || op.title || (Array.isArray(op.items) ? op.items.join(', ') : '');
        if (label) {
          list.push({ label, state: op.op === 'done' || op.op === 'complete' ? 'completed' : op.op === 'start' ? 'in_progress' : 'pending' });
        }
      }
    } else if (args.task || args.content) {
      const op = String(args.op || '').toLowerCase();
      list.push({
        label: args.task || args.content,
        state: op === 'done' || op === 'complete' ? 'completed' : op === 'start' ? 'in_progress' : 'pending',
      });
    }
    return list.filter((it) => it.label);
  }, [toolName, args, result]);

  const displayTarget = (() => {
    if (toolName === 'bash' || toolName === 'run_command') {
      const label = args.purpose || toolCall.reason || args.command || args.cmd || '';
      return label.length > 68 ? `${label.slice(0, 68)}…` : label;
    }
    if (toolName === 'glob') {
      return args.pattern || args.glob || fullPath || '*';
    }
    if (toolName === 'find' || toolName === 'find_files' || toolName === 'grep' || toolName === 'grep_search') {
      return args.pattern || toolCall.reason || fullPath || '.';
    }
    if (toolName === 'todo' || toolName === 'todo_write') {
      if (args.task) return '';
      if (todoItems.length > 0) {
        const doneCount = todoItems.filter((t) => t.state === 'completed' || t.state === 'done').length;
        return `${doneCount}/${todoItems.length}`;
      }
      return args.op || '';
    }
    if (toolName === 'eval' || toolName === 'python') {
      if (args.title) return args.title;
      if (toolCall.reason) return toolCall.reason;
      const firstLine = String(args.code || args.expression || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
      const label = firstLine || 'script';
      return label.length > 64 ? `${label.slice(0, 64)}…` : label;
    }
    if (toolName === 'browser') {
      return toolCall.reason || args.action || args.url || 'browser';
    }
    if (toolName === 'web_search' || toolName === 'fetch') {
      return args.query || args.url || toolCall.reason || '';
    }
    if (toolName === 'use_skill') {
      return args.skill_name || '';
    }
    if (toolName === 'task' || toolName === 'swarm' || toolName === 'workpool') {
      const count = result?.swarm?.total || (Array.isArray(args.tasks) ? args.tasks.length : args.task ? 1 : 0);
      const label = result?.swarm?.title || String(args.context || args.task || '').split('\n')[0].trim();
      const short = label.length > 52 ? `${label.slice(0, 52)}…` : label;
      return count > 0 ? `${count} agent${count > 1 ? 's' : ''}${short ? ` · ${short}` : ''}` : short || 'subagents';
    }
    if (toolName === 'ask_user') {
      const q = toolCall.question || args.question || '';
      return q.length > 56 ? `${q.slice(0, 56)}…` : q;
    }
    if (fullPath && fullPath !== '.') return getBasename(fullPath);
    return toolCall.reason || getBasename(fullPath) || '';
  })();

  const lineRangeTag = (() => {
    if ((toolName === 'read' || toolName === 'read_file') && result?.start_line && result?.end_line) {
      return `#L${result.start_line}-${result.end_line}`;
    }
    if ((toolName === 'read' || toolName === 'read_file') && result?.total_lines) {
      return `#L1-${result.total_lines}`;
    }
    return null;
  })();

  const handleToggle = () => {
    setUserToggled(true);
    setIsExpanded((prev) => !prev);
  };

  const hasDiffStats = diffData && (diffData.added > 0 || diffData.removed > 0);
  const isSwarmBlock = toolName === 'task' || toolName === 'swarm' || toolName === 'workpool';
  const isTodoBlock = (toolName === 'todo' || toolName === 'todo_write') && todoItems.length > 0 && status !== 'error';

  if (isTodoBlock) {
    return (
      <div className="ag-todo-card" role="list" aria-label="Daftar tugas">
        {todoItems.map((it, idx) => {
          const isDone = it.state === 'completed' || it.state === 'done';
          const isActive = it.state === 'in_progress' || it.state === 'start' || it.state === 'running';
          return (
            <div
              key={idx}
              role="listitem"
              className={`ag-todo-card-row ${isDone ? 'is-done' : isActive ? 'is-active' : 'is-pending'}`}
            >
              <span className="ag-todo-card-icon" aria-hidden="true">
                {isDone ? (
                  <CheckCircle2 size={15} />
                ) : isActive ? (
                  <span className="ag-todo-dots">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  <Circle size={14} />
                )}
              </span>
              <span className="ag-todo-card-label">{it.label}</span>
            </div>
          );
        })}
      </div>
    );
  }

  if (isSwarmBlock) {
    if (typeof onOpenSubagents === 'function') {
      const swarm = result?.swarm;
      const total = swarm?.total || (Array.isArray(args.tasks) ? args.tasks.length : args.task ? 1 : 0);
      const done = swarm?.completed || (status === 'completed' ? total : 0);
      const running = swarm?.running || (status === 'running' ? Math.max(1, total - done) : 0);
      const isRunning = status === 'running' || running > 0;
      const summaryLabel = total > 0 ? `${done}/${total} selesai` : isRunning ? 'Berjalan' : 'Selesai';
      return (
        <div className={`ag-tool-item status-${status} is-swarm-only`}>
          <button
            type="button"
            className="ag-swarm-inline-link"
            onClick={onOpenSubagents}
            title="Buka panel Subagents di sidebar kanan"
          >
            <span className={`ag-swarm-inline-status ${isRunning ? 'is-running' : status === 'error' ? 'is-err' : 'is-done'}`}>
              {isRunning ? <Loader2 size={13} className="spin-icon" /> : status === 'error' ? <XCircle size={13} /> : <CheckCircle2 size={13} />}
            </span>
            <span className="ag-swarm-inline-title">Subagents</span>
            <span className="ag-swarm-inline-meta">{summaryLabel}</span>
            <ChevronRight size={13} className="ag-swarm-inline-arrow" />
          </button>
        </div>
      );
    }
    return (
      <div className={`ag-tool-item status-${status} is-swarm-only`}>
        <AgentSwarmPanel swarm={result?.swarm} args={args} status={status} />
      </div>
    );
  }

  const canOpenFile = isFileTool && Boolean(fullPath) && typeof onOpenFile === 'function';

  return (
    <div className={`ag-tool-item status-${status} ${isExpanded ? 'is-expanded' : ''}`}>
      {/* Antigravity Flat Single-Line Row */}
      <div
        role="button"
        tabIndex={0}
        className="ag-tool-row"
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handleToggle();
          }
        }}
        aria-expanded={isExpanded}
        title={fullPath || args.command || displayTarget}
      >
        <span className={`ag-tool-verb ${status === 'running' ? 'thinking-shine-text' : ''}`}>
          {getVerb()}
        </span>

        <FileTypeBadge filePath={fullPath} tool={toolName} />

        {displayTarget && (
          canOpenFile ? (
            <button
              type="button"
              className="ag-tool-target is-file is-clickable"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFile(fullPath);
              }}
              title={`Buka ${fullPath}`}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                margin: 0,
                font: 'inherit',
                color: 'inherit',
                cursor: 'pointer',
                textDecoration: 'underline',
                textDecorationStyle: 'dotted',
                textUnderlineOffset: '2px',
              }}
            >
              {displayTarget}
            </button>
          ) : (
            <span className={`ag-tool-target ${isFileTool ? 'is-file' : ''}`}>
              {displayTarget}
            </span>
          )
        )}

        {lineRangeTag && (
          <span className="ag-tool-lines">{lineRangeTag}</span>
        )}

        {hasDiffStats && (
          <span className="ag-diff-counters">
            {diffData.added > 0 && <span className="ag-diff-add-count">+{diffData.added}</span>}
            {diffData.removed > 0 && <span className="ag-diff-del-count">-{diffData.removed}</span>}
          </span>
        )}

        {!hasDiffStats && !lineRangeTag && toolCall.summary && status === 'completed' && (
          <span className="ag-tool-summary">· {toolCall.summary}</span>
        )}

        {status === 'running' && (
          <Loader2 size={12} className="ag-tool-spinner is-spinning" />
        )}
        {status === 'waiting_approval' && (
          <span className="ag-tool-inline-pill pill-warn">
            <ShieldAlert size={11} /> Menunggu Izin (di bawah)
          </span>
        )}
        {status === 'waiting_choice' && (
          <span className="ag-tool-inline-pill pill-choice">
            <HelpCircle size={11} /> Menunggu Jawaban (di bawah)
          </span>
        )}
        {status === 'error' && (
          <span className="ag-tool-inline-pill pill-err">
            <AlertTriangle size={11} /> Gagal
          </span>
        )}
        {status === 'rejected' && (
          <span className="ag-tool-inline-pill pill-err">
            <XCircle size={11} /> Ditolak
          </span>
        )}

        <span className="ag-tool-row-chevron">
          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </div>

      {todoItems.length > 0 && (
        <div className="ag-todo-inline">
          {todoItems.map((it, idx) => (
            <div key={idx} className={`ag-todo-inline-row is-${it.state}`}>
              <span className="ag-todo-mark">
                {it.state === 'completed' || it.state === 'done'
                  ? '☑'
                  : it.state === 'in_progress' || it.state === 'start'
                    ? '▸'
                    : '☐'}
              </span>
              <span className="ag-todo-text">{it.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Expanded Details Drawer (Antigravity Diff / Compact Code / Output) */}
      {isExpanded && (
        <div className="ag-tool-drawer">
          {/* Full path or command subtitle */}
          {(fullPath || args.command) && (
            <div className="ag-drawer-meta">
              <span className="ag-drawer-path">{args.command ? `$ ${args.command}` : fullPath}</span>
              {toolCall.durationSec && parseFloat(toolCall.durationSec) >= 0.1 && (
                <span className="ag-drawer-time">{toolCall.durationSec}s</span>
              )}
            </div>
          )}

          {/* Unified Line-Numbered Diff Viewer (Red removed / Green added) */}
          {diffData && Array.isArray(diffData.hunks) && diffData.hunks.length > 0 && (
            <div className="ag-diff-viewer">
              {diffData.hunks.map((hunk, hIdx) => (
                <div key={hIdx} className="ag-diff-hunk">
                  {hIdx > 0 && <div className="ag-diff-hunk-sep">···</div>}
                  {(hunk.lines || []).map((ln, lIdx) => (
                    <div key={lIdx} className={`ag-diff-line line-${ln.type}`}>
                      <span className="ag-diff-gutter">
                        {ln.type === 'remove' ? (ln.oldLine ?? '') : (ln.newLine ?? ln.oldLine ?? '')}
                      </span>
                      <span className="ag-diff-sign">
                        {ln.type === 'add' ? '+' : ln.type === 'remove' ? '-' : ' '}
                      </span>
                      <span className="ag-diff-code">{ln.text || ' '}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Compact Result Output (for read, bash, ls, find, grep, errors) */}
          {result && !diffData && (
            <div className="ag-output-drawer">
              {result.error && (
                <div className="ag-output-err">{result.error}</div>
              )}
              {result.entries && (
                <div className="ag-entries-grid">
                  {result.entries.length > 0 ? (
                    result.entries.map((e, i) => (
                      <span key={i} className={`ag-entry-chip ${e.type === 'directory' ? 'is-dir' : ''}`}>
                        {e.type === 'directory' ? '📁' : '📄'} {e.name}
                      </span>
                    ))
                  ) : (
                    <span className="ag-empty-note">(Direktori kosong)</span>
                  )}
                </div>
              )}
              {result.content && (
                <pre className="ag-output-pre">
                  {String(result.content).slice(0, 3000)}
                  {String(result.content).length > 3000 ? '\n… (output dipotong)' : ''}
                </pre>
              )}
              {(result.stdout || result.stderr) && (
                <pre className="ag-output-pre">
                  {result.stdout}
                  {result.stderr && <span className="ag-output-warn">{result.stderr}</span>}
                </pre>
              )}
              {result.matches && (
                <pre className="ag-output-pre">
                  {result.matches.join('\n') || 'Tidak ada file yang cocok.'}
                </pre>
              )}
              {result.results && (
                <pre className="ag-output-pre">
                  {result.results.map((r) => `${r.file}:${r.line}  ${r.text}`).join('\n') || 'Tidak ditemukan kecocokan.'}
                </pre>
              )}
              {!result.error && !result.entries && !result.content && !result.stdout && !result.stderr && !result.matches && !result.results && result.message && (
                <div className="ag-output-msg">{result.message}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default React.memo(ToolCallBlock);
