import React, { useState, useMemo } from 'react';
import { GitBranch, CheckCircle2, XCircle, Loader2 } from 'lucide-react';

function buildWorkersFromArgs(args, status) {
  if (!args || typeof args !== 'object') return null;
  const tasks = Array.isArray(args.tasks) ? args.tasks : args.task ? [args] : [];
  if (tasks.length === 0) return null;

  const workers = tasks.map((t, i) => ({
    index: i,
    id: t?.name || `agent-${String(i + 1).padStart(3, '0')}`,
    agent: t?.agent || 'task',
    status: status === 'completed' ? 'completed' : status === 'error' ? 'failed' : 'running',
    isolated: Boolean(t?.isolated ?? args.isolated),
    assignment: t?.task || t?.description || '',
    currentTool: null,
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

  const rawTitle = String(args.context || args.task || 'Orchestrating subagents').split('\n')[0].trim();
  return {
    title: rawTitle.length > 72 ? `${rawTitle.slice(0, 72)}…` : rawTitle,
    total: workers.length,
    running: status === 'running' ? workers.length : 0,
    completed: status === 'completed' ? workers.length : 0,
    failed: status === 'error' ? workers.length : 0,
    isolatedCount: workers.filter((w) => w.isolated).length,
    workers,
  };
}

function getWorkerSnippet(worker) {
  if (worker.status === 'completed') {
    const firstLine = String(worker.output || worker.lastIntent || 'Done').split('\n').map((l) => l.trim()).find(Boolean) || 'Done';
    return firstLine.length > 42 ? `${firstLine.slice(0, 42)}…` : firstLine;
  }
  if (worker.status === 'failed' || worker.status === 'aborted') {
    const err = worker.error || 'Failed';
    return err.length > 42 ? `${err.slice(0, 42)}…` : err;
  }
  if (worker.stage) return worker.stage;
  if (worker.lastIntent) return worker.lastIntent;
  if (worker.currentTool) return `${worker.currentTool}…`;
  if (worker.streamingKind === 'thinking') return '<think>…';
  if (worker.streamingKind === 'text') return 'Writing report…';
  if (worker.assignment) {
    const line = String(worker.assignment).split('\n')[0].trim();
    return line.length > 42 ? `${line.slice(0, 42)}…` : line;
  }
  return 'Queued…';
}

function getWorkerBarFill(worker) {
  if (worker.status === 'completed') return 100;
  if (worker.status === 'failed' || worker.status === 'aborted') return 100;
  if (typeof worker.completionPercent === 'number') {
    return Math.max(12, Math.min(98, worker.completionPercent));
  }
  if (worker.status === 'running') {
    return Math.min(88, 18 + (worker.toolCount || 0) * 14);
  }
  return 8;
}

const AgentSwarmPanel = React.memo(function AgentSwarmPanel({ swarm, args, status }) {
  const [selectedWorkerId, setSelectedWorkerId] = useState(null);

  const data = useMemo(() => {
    if (swarm && Array.isArray(swarm.workers) && swarm.workers.length > 0) {
      return swarm;
    }
    return buildWorkersFromArgs(args, status);
  }, [swarm, args, status]);

  if (!data || !data.workers || data.workers.length === 0) return null;

  const isRunning = status === 'running' || data.running > 0;
  const doneCount = (data.completed || 0) + (data.failed || 0);
  const overallPct = data.total > 0
    ? Math.round((doneCount / data.total) * 100)
    : isRunning ? 15 : 100;
  const selectedWorker = selectedWorkerId
    ? data.workers.find((w) => w.id === selectedWorkerId) || null
    : null;

  return (
    <div className={`ag-swarm-panel ${isRunning ? 'is-running' : 'is-done'}`}>
      <div className="ag-swarm-header">
        {isRunning && <span className="ag-swarm-live-dot" aria-hidden="true" />}
        <span className="ag-swarm-brand">− Agent Swarm −</span>
        <span className="ag-swarm-title">{data.title || 'Parallel Subagents'}</span>
        <span className="ag-swarm-meta">
          {doneCount}/{data.total}
          {data.isolatedCount > 0 && (
            <span className="ag-swarm-wt-badge" title="Subagents running in isolated worktrees">
              <GitBranch size={11} /> {data.isolatedCount} wt
            </span>
          )}
        </span>
      </div>

      <div className={`ag-swarm-grid ${data.workers.length === 1 ? 'single-col' : ''}`}>
        {data.workers.map((w, idx) => {
          const num = String(idx + 1).padStart(3, '0');
          const fill = getWorkerBarFill(w);
          const snippet = getWorkerSnippet(w);
          const isSelected = selectedWorkerId === w.id;
          return (
            <button
              key={w.id || idx}
              type="button"
              className={`ag-swarm-cell status-${w.status} ${isSelected ? 'is-selected' : ''}`}
              style={{ '--swarm-i': idx }}
              onClick={() => setSelectedWorkerId(isSelected ? null : w.id)}
              title={`${w.id} (${w.agent})${w.worktree ? ` · worktree: ${w.worktree}` : ''}`}
            >
              <span className="ag-swarm-idx">{num}</span>
              <span className="ag-swarm-bar-wrap" aria-hidden="true">
                <span className="ag-swarm-bar-track">
                  <span className="ag-swarm-bar-fill" style={{ width: `${fill}%` }} />
                </span>
              </span>
              <span className="ag-swarm-snippet">{snippet}</span>
              {w.status === 'completed' && <CheckCircle2 size={11} className="ag-swarm-ico ok" />}
              {(w.status === 'failed' || w.status === 'aborted') && <XCircle size={11} className="ag-swarm-ico err" />}
              {w.status === 'running' && <Loader2 size={11} className="ag-swarm-ico spin" />}
            </button>
          );
        })}
      </div>

      {selectedWorker && (
        <div className="ag-swarm-detail">
          <div className="ag-swarm-detail-head">
            <span className="ag-swarm-detail-id">{selectedWorker.id}</span>
            <span className="ag-swarm-detail-agent">{selectedWorker.agent}</span>
            {(selectedWorker.worktree || selectedWorker.isolated) && (
              <span className="ag-swarm-wt-badge">
                <GitBranch size={11} /> {selectedWorker.worktree || 'isolated worktree'}
              </span>
            )}
            {selectedWorker.durationMs > 0 && (
              <span className="ag-swarm-detail-time">{(selectedWorker.durationMs / 1000).toFixed(1)}s</span>
            )}
          </div>
          {selectedWorker.assignment && (
            <div className="ag-swarm-detail-task">{selectedWorker.assignment}</div>
          )}
          {selectedWorker.error && (
            <pre className="ag-swarm-detail-err">{selectedWorker.error}</pre>
          )}
          {selectedWorker.output && (
            <pre className="ag-swarm-detail-out">
              {selectedWorker.output.slice(0, 1800)}
              {selectedWorker.output.length > 1800 ? '\n…' : ''}
            </pre>
          )}
        </div>
      )}

      {isRunning && (
        <div className="ag-swarm-footer">
          <span className="ag-swarm-working">Working…</span>
          <div className="ag-swarm-progress-bar">
            <div
              className="ag-swarm-progress-fill"
              style={{ width: `${Math.max(10, overallPct)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
});

export default AgentSwarmPanel;
