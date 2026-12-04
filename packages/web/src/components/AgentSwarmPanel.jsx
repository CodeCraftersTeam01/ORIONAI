import React, { useState, useMemo } from 'react';
import { Check, X, Loader2, ChevronDown, ChevronRight, GitBranch } from 'lucide-react';

function buildWorkersFromArgs(args, status) {
  if (!args || typeof args !== 'object') return null;
  const tasks = Array.isArray(args.tasks) ? args.tasks : args.task ? [args] : [];
  if (tasks.length === 0) return null;

  const workers = tasks.map((t, i) => ({
    index: i,
    id: t?.name || `agent-${i + 1}`,
    agent: t?.agent || 'task',
    status: status === 'completed' ? 'completed' : status === 'error' ? 'failed' : 'running',
    isolated: Boolean(t?.isolated ?? args.isolated),
    assignment: t?.task || t?.description || '',
    currentTool: null,
    currentToolArgs: null,
    currentToolIntent: null,
    recentTools: [],
    lastIntent: null,
    stage: null,
    completionPercent: status === 'completed' ? 100 : null,
    streamingKind: status === 'running' ? 'thinking' : null,
    toolCount: 0,
    durationMs: 0,
    output: '',
    error: '',
    worktree: null,
  }));

  return {
    title: 'Subagents',
    total: workers.length,
    running: status === 'running' ? workers.length : 0,
    completed: status === 'completed' ? workers.length : 0,
    failed: status === 'error' ? workers.length : 0,
    isolatedCount: workers.filter((w) => w.isolated).length,
    workers,
  };
}

function formatToolLabel(name) {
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

function getWorkerLiveActivity(worker) {
  if (worker.status === 'failed' || worker.status === 'aborted') {
    return { tool: null, text: worker.error || 'Gagal' };
  }
  if (worker.currentTool) {
    return {
      tool: formatToolLabel(worker.currentTool),
      text: worker.currentToolArgs || worker.currentToolIntent || worker.lastIntent || '',
    };
  }
  const recent = Array.isArray(worker.recentTools) ? worker.recentTools : [];
  if (worker.status === 'completed') {
    if (recent.length > 0) {
      const last = recent[recent.length - 1];
      return {
        tool: formatToolLabel(last.rawTool || last.tool),
        text: last.args || last.intent || 'Selesai',
      };
    }
    const firstLine = String(worker.output || worker.lastIntent || 'Selesai')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    return { tool: null, text: firstLine || 'Selesai' };
  }
  if (worker.stage) return { tool: null, text: worker.stage };
  if (worker.lastIntent) return { tool: null, text: worker.lastIntent };
  if (recent.length > 0) {
    const last = recent[recent.length - 1];
    return {
      tool: formatToolLabel(last.rawTool || last.tool),
      text: last.args || last.intent || '',
    };
  }
  if (worker.streamingKind === 'text') return { tool: null, text: 'Menulis hasil…' };
  if (worker.streamingKind === 'thinking') return { tool: null, text: 'Berpikir…' };
  return { tool: null, text: 'Menunggu…' };
}

const AgentSwarmPanel = React.memo(function AgentSwarmPanel({ swarm, args, status }) {
  const [expandedId, setExpandedId] = useState(null);

  const data = useMemo(() => {
    if (swarm && Array.isArray(swarm.workers) && swarm.workers.length > 0) {
      return swarm;
    }
    return buildWorkersFromArgs(args, status);
  }, [swarm, args, status]);

  if (!data || !data.workers || data.workers.length === 0) return null;

  const isRunning = status === 'running' || data.running > 0;
  const doneCount = (data.completed || 0) + (data.failed || 0);
  const pct = data.total > 0 ? Math.round((doneCount / data.total) * 100) : isRunning ? 0 : 100;

  return (
    <div className="ag-swarm-panel">
      <div className="ag-swarm-header">
        <span className="ag-swarm-heading">
          {isRunning ? <Loader2 size={13} className="ag-swarm-ico spin" /> : <Check size={13} className="ag-swarm-ico ok" />}
          <span>Subagents</span>
        </span>
        <span className="ag-swarm-meta">
          {doneCount}/{data.total} selesai
          {data.isolatedCount > 0 && (
            <span className="ag-swarm-wt-badge" title="Isolated worktrees">
              <GitBranch size={11} /> {data.isolatedCount}
            </span>
          )}
        </span>
      </div>

      <div className="ag-swarm-progress-bar" aria-hidden="true">
        <div
          className={`ag-swarm-progress-fill ${isRunning ? 'is-active' : 'is-done'}`}
          style={{ width: `${Math.max(isRunning ? 4 : 100, pct)}%` }}
        />
      </div>

      <div className="ag-swarm-list">
        {data.workers.map((w, idx) => {
          const isOpen = expandedId === w.id;
          const activity = getWorkerLiveActivity(w);
          const recent = Array.isArray(w.recentTools) ? w.recentTools : [];
          const toolTotal = Math.max(w.toolCount || 0, recent.length + (w.currentTool ? 1 : 0));

          return (
            <div key={w.id || idx} className={`ag-swarm-row-wrap status-${w.status}`}>
              <button
                type="button"
                className={`ag-swarm-row ${isOpen ? 'is-open' : ''}`}
                onClick={() => setExpandedId(isOpen ? null : w.id)}
                aria-expanded={isOpen}
              >
                <span className="ag-swarm-status-ico">
                  {w.status === 'completed' && <Check size={12} className="ag-swarm-ico ok" />}
                  {(w.status === 'failed' || w.status === 'aborted') && <X size={12} className="ag-swarm-ico err" />}
                  {(w.status === 'running' || w.status === 'pending') && <Loader2 size={12} className="ag-swarm-ico spin" />}
                </span>

                <span className="ag-swarm-name">{w.id}</span>

                <span className="ag-swarm-activity">
                  {activity.tool && <span className="ag-swarm-tool-tag">{activity.tool}</span>}
                  <span className="ag-swarm-activity-text">{activity.text}</span>
                </span>

                {toolTotal > 0 && (
                  <span className="ag-swarm-tool-count">{toolTotal} tool</span>
                )}

                <span className="ag-swarm-chevron">
                  {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </span>
              </button>

              {isOpen && (
                <div className="ag-swarm-detail">
                  {w.assignment && w.assignment !== w.id && (
                    <div className="ag-swarm-detail-task">{w.assignment}</div>
                  )}

                  {(w.currentTool || recent.length > 0) ? (
                    <div className="ag-swarm-tool-log">
                      {recent.map((rt, rIdx) => (
                        <div key={rIdx} className={`ag-swarm-tool-entry ${rt.isError ? 'is-err' : ''}`}>
                          <span className="ag-swarm-tool-mark">{rt.isError ? '✕' : '✓'}</span>
                          <span className="ag-swarm-tool-tag">{formatToolLabel(rt.rawTool || rt.tool)}</span>
                          <span className="ag-swarm-tool-args">{rt.args || rt.intent || '—'}</span>
                          {(rt.added > 0 || rt.removed > 0) && (
                            <span className="ag-swarm-tool-diff">
                              {rt.added > 0 && <span className="add">+{rt.added}</span>}
                              {rt.removed > 0 && <span className="del">-{rt.removed}</span>}
                            </span>
                          )}
                        </div>
                      ))}
                      {w.currentTool && (
                        <div className="ag-swarm-tool-entry is-live">
                          <Loader2 size={11} className="ag-swarm-ico spin" />
                          <span className="ag-swarm-tool-tag">{formatToolLabel(w.currentTool)}</span>
                          <span className="ag-swarm-tool-args">{w.currentToolArgs || w.currentToolIntent || 'menjalankan…'}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="ag-swarm-empty">Belum ada tool yang dipanggil.</div>
                  )}

                  {w.error && <pre className="ag-swarm-detail-err">{w.error}</pre>}
                  {w.output && (
                    <pre className="ag-swarm-detail-out">
                      {w.output.slice(0, 1200)}
                      {w.output.length > 1200 ? '\n…' : ''}
                    </pre>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

export default AgentSwarmPanel;
