import React, { useState, useRef, useEffect } from 'react';
import { Plus, X, Trash2, ArrowUp, Square, CornerUpLeft, Copy, Check } from 'lucide-react';
import FormattedMessage from './FormattedMessage';
import ThinkingIndicator from './ThinkingIndicator';
import ThoughtBlock from './ThoughtBlock';
import ToolCallBlock from './ToolCallBlock';

function getTopicTurns(topic) {
  if (!topic) return [];
  const followUps = Array.isArray(topic.followUps) ? topic.followUps : [];
  return [topic, ...followUps];
}

function getTopicLabel(topic) {
  const q = String(topic?.title || topic?.question || '').trim();
  if (!q) return 'Side Question';
  const clean = q.replace(/^\/btw\s+/i, '').replace(/\s+/g, ' ');
  return clean.length > 26 ? `${clean.slice(0, 26)}...` : clean;
}

function formatModelBadge(model) {
  const raw = String(model || 'orion').trim();
  const withoutProv = raw.includes('::') ? raw.split('::').pop() : raw;
  const withoutSlash = withoutProv.includes('/') ? withoutProv.split('/').pop() : withoutProv;
  return withoutSlash || 'orion';
}

function formatTierLabel(tier) {
  if (!tier) return '';
  const t = String(tier).toLowerCase().trim();
  if (t === 'minimal') return 'Min';
  if (t === 'xhigh') return 'XHigh';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export default function SideQuestionPane({
  embedded = false,
  isOpen = false,
  width = 440,
  onResizeWidth,
  topics = [],
  activeTopicId = null,
  onSelectTopic,
  onNewTopic,
  onDeleteTopic,
  onClose,
  onSendQuestion,
  onCancelQuestion,
  onCopyText,
  onInjectToMain,
  model = 'orion',
  reasoningTier = 'medium',
  onApproveTool,
  onRejectTool,
  onChooseOption,
  isStreaming = false,
  streamingTopicId = null,
}) {
  const [draft, setDraft] = useState('');
  const [isResizing, setIsResizing] = useState(false);
  const [copiedTurnKey, setCopiedTurnKey] = useState(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  const activeTopic = topics.find((t) => t.id === activeTopicId) || null;
  const turns = getTopicTurns(activeTopic);
  const activeStreaming = isStreaming && (!activeTopic || streamingTopicId === activeTopic.id);
  const lastTurn = turns[turns.length - 1];
  const timelineLen = Array.isArray(lastTurn?.timeline) ? lastTurn.timeline.length : 0;

  useEffect(() => {
    if (!isOpen) return;
    endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [isOpen, turns.length, activeTopic?.answer, activeTopic?.followUps?.length, timelineLen, lastTurn?.answer]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 180);
    return () => clearTimeout(timer);
  }, [isOpen, activeTopicId]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (!isOpen || !draft) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft, isOpen, width]);

  const handleResizeStart = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setIsResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handleMove = (ev) => {
      const next = startWidth + (startX - ev.clientX);
      onResizeWidth?.(next);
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

  const submitDraft = () => {
    const text = draft.trim();
    if (!text || isStreaming) return;
    setDraft('');
    onSendQuestion?.(text, activeTopic?.id || null);
  };

  const handleCopyTurn = (key, text) => {
    if (!text) return;
    onCopyText?.(text);
    setCopiedTurnKey(key);
    setTimeout(() => {
      setCopiedTurnKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const latestAnswerTurn = [...turns].reverse().find((t) => t?.answer && t.answer.trim());
  const tierLabel = formatTierLabel(reasoningTier);
  const modelLabel = formatModelBadge(model);
  const isMultiline = draft.includes('\n') || draft.length > 52;

  const innerContent = (
    <div className={`ag-btw-inner ${embedded ? 'is-embedded' : ''}`}>
        {/* Top Tabs Bar */}
        <div className="ag-btw-tabs">
          <div className="ag-btw-tabs-scroll">
            {topics.map((topic) => {
              const isActive = activeTopic?.id === topic.id;
              const isTopicRunning = isStreaming && streamingTopicId === topic.id;
              return (
                <button
                  key={topic.id}
                  type="button"
                  className={`ag-btw-tab ${isActive ? 'is-active' : ''}`}
                  onClick={() => onSelectTopic?.(topic.id)}
                  title={topic.question}
                >
                  {isTopicRunning && <span className="ag-btw-tab-dot" aria-label="Sedang berjalan" />}
                  <span className="ag-btw-tab-label">{getTopicLabel(topic)}</span>
                </button>
              );
            })}

            {topics.length === 0 && (
              <div className="ag-btw-tab is-active">
                <span className="ag-btw-tab-label">Side Question</span>
              </div>
            )}

            <button
              type="button"
              className="ag-btw-tab-add"
              onClick={() => {
                onNewTopic?.();
                setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 20);
              }}
              title="Buat Side Question Baru"
              aria-label="Buat Side Question Baru"
            >
              <Plus size={14} />
            </button>
          </div>

          {!embedded && (
            <button
              type="button"
              className="ag-btw-icon-btn"
              onClick={onClose}
              title="Tutup panel Side Question"
              aria-label="Tutup panel Side Question"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Sub-header (only when a thread is active) */}
        {activeTopic && (
          <div className="ag-btw-subheader">
            <span className="ag-btw-subheader-title">
              {getTopicLabel(activeTopic)}
            </span>
            <div className="ag-btw-subheader-actions">
              {latestAnswerTurn && (
                <button
                  type="button"
                  className="ag-btw-icon-btn"
                  onClick={() => onInjectToMain?.(latestAnswerTurn.answer)}
                  title="Sisipkan jawaban ke input chat utama"
                  aria-label="Sisipkan jawaban ke chat utama"
                >
                  <CornerUpLeft size={14} />
                </button>
              )}
              <button
                type="button"
                className="ag-btw-icon-btn is-danger"
                onClick={() => onDeleteTopic?.(activeTopic.id)}
                title="Hapus thread ini dari tampilan"
                aria-label="Hapus thread Side Question"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Side Question Stream matching Main Chat GUI */}
        <div className="ag-btw-messages">
          {turns.length === 0 ? (
            <div className="ag-btw-empty">
              <kbd className="ag-btw-empty-cmd">/btw</kbd>
              <h4>Tanya sampingan</h4>
              <p>Tanya cepat tanpa memutus chat utama. Ketik di bawah untuk mulai.</p>
            </div>
          ) : (
            turns.map((turn, idx) => {
              const turnKey = `${activeTopic?.id || 'topic'}-${idx}`;
              const isTurnRunning = turn.status === 'running' && activeStreaming && idx === turns.length - 1;
              const hasTimeline = Array.isArray(turn.timeline) && turn.timeline.length > 0;
              const hasToolCalls = Array.isArray(turn.toolCalls) && turn.toolCalls.length > 0;
              const hasActiveTimelineItem =
                hasTimeline &&
                turn.timeline.some(
                  (i) =>
                    (i.kind === 'thought' && i.isStreaming) ||
                    (i.kind === 'tool' &&
                      ['running', 'waiting_approval', 'waiting_choice'].includes(i.toolCall?.status))
                );

              return (
                <div key={turnKey} className="ag-btw-turn-pair">
                  <div className="message-bubble-row user-side">
                    <div className="message-content-col">
                      <div className="message-body-card ag-btw-user-card">{turn.question}</div>
                    </div>
                  </div>

                  <div className="ag-btw-ai-row ai-message-wrapper">
                    {hasTimeline ? (
                      <div className="agent-timeline">
                        {turn.timeline.map((item) =>
                          item.kind === 'thought' ? (
                            <ThoughtBlock
                              key={item.id}
                              thought={item.thought}
                              isStreaming={Boolean(item.isStreaming && isTurnRunning)}
                              durationMs={item.durationMs}
                              startedAt={item.startedAt}
                            />
                          ) : (
                            <ToolCallBlock
                              key={item.id}
                              toolCall={item.toolCall}
                              onApprove={onApproveTool}
                              onReject={onRejectTool}
                              onChooseOption={onChooseOption}
                            />
                          )
                        )}
                      </div>
                    ) : hasToolCalls ? (
                      <div className="agent-timeline agent-tool-calls-container">
                        {turn.toolCalls.map((tc) => (
                          <ToolCallBlock
                            key={tc.id}
                            toolCall={tc}
                            onApprove={onApproveTool}
                            onReject={onRejectTool}
                            onChooseOption={onChooseOption}
                          />
                        ))}
                      </div>
                    ) : null}

                    {!turn.answer ? (
                      isTurnRunning && !hasActiveTimelineItem ? (
                        <ThinkingIndicator model={model} reasoningTier={reasoningTier} />
                      ) : null
                    ) : (
                      <>
                        <FormattedMessage content={turn.answer} isStreaming={isTurnRunning} />
                        {!isTurnRunning && (
                          <div className="message-actions-bar ag-btw-actions-bar">
                            <button
                              type="button"
                              className="msg-action-btn"
                              onClick={() => handleCopyTurn(turnKey, turn.answer)}
                              title="Salin jawaban"
                            >
                              {copiedTurnKey === turnKey ? (
                                <>
                                  <Check size={12} />
                                  <span>Tersalin</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={12} />
                                  <span>Salin</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="msg-action-btn"
                              onClick={() => onInjectToMain?.(turn.answer)}
                              title="Sisipkan jawaban ke input chat utama"
                            >
                              <CornerUpLeft size={12} />
                              <span>Ke Utama</span>
                            </button>
                          </div>
                        )}
                      </>
                    )}

                    {turn.status === 'error' && (
                      <div className="ag-btw-status-note is-err">
                        {turn.error || 'Gagal memproses pertanyaan sampingan.'}
                      </div>
                    )}
                    {turn.status === 'cancelled' && (
                      <div className="ag-btw-status-note">
                        Pertanyaan sampingan dibatalkan.
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {/* Bottom Composer matching Main Chat Input Pill */}
        <div className="ag-btw-composer-wrap">
          <div
            className={`chat-input-box ag-btw-input-box ${reasoningTier === 'max' ? 'is-max-cosmic' : ''} ${isMultiline ? 'is-multiline' : ''}`}
            onClick={() => inputRef.current?.focus()}
          >
            {reasoningTier === 'max' && (
              <>
                <div className="cosmic-ignite-wave" aria-hidden="true" />
                <div className="cosmic-ignite-sweep" aria-hidden="true" />
                <div className="cosmic-pixel-flame" aria-hidden="true">
                  <span className="cosmic-px-col" />
                  <span className="cosmic-px-col" />
                  <span className="cosmic-px-col" />
                  <span className="cosmic-px-col" />
                  <span className="cosmic-px-col" />
                  <span className="cosmic-px-col" />
                </div>
                <div className="cosmic-pixel-sparks" aria-hidden="true">
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                  <span className="cosmic-px-spark" />
                </div>
              </>
            )}

            <div className="chat-input-controls-row ag-btw-controls-row">
              <div className="chat-input-text-container">
                <textarea
                  ref={inputRef}
                  className="ag-btw-textarea"
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      submitDraft();
                    }
                  }}
                  placeholder="Ask a side question (/btw)..."
                />
              </div>

              <div className="ag-btw-composer-right">
                <span className="ag-btw-model-pill" title={`${modelLabel}${tierLabel ? ` · ${tierLabel}` : ''}`}>
                  <span className="ag-btw-model-name">{modelLabel}</span>
                  {tierLabel && <span className="ag-btw-model-sep" aria-hidden="true">·</span>}
                  {tierLabel && <span className="ag-btw-model-tier">{tierLabel}</span>}
                </span>

                {activeStreaming ? (
                  <button
                    type="button"
                    className="btn-send-message btn-stop-active active"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelQuestion?.(activeTopic?.id);
                    }}
                    title="Hentikan jawaban sampingan"
                    aria-label="Hentikan Side Question"
                  >
                    <Square size={11} fill="currentColor" stroke="none" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`btn-send-message ${draft.trim() ? 'active' : ''}`}
                    disabled={!draft.trim() || isStreaming}
                    onClick={(e) => {
                      e.stopPropagation();
                      submitDraft();
                    }}
                    title="Kirim pertanyaan sampingan (Enter)"
                    aria-label="Kirim Side Question"
                  >
                    <ArrowUp size={15} />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="input-keyboard-hint ag-btw-keyboard-hint">
            Tekan <strong>Enter</strong> untuk mengirim, <strong>Shift + Enter</strong> untuk baris baru.
          </div>
        </div>
      </div>
  );

  if (embedded) return innerContent;

  return (
    <aside
      className={`ag-btw-pane ${isOpen ? 'is-open' : 'is-closed'} ${isResizing ? 'is-resizing' : ''}`}
      style={{ '--btw-width': `${width}px` }}
      aria-label="Side Question"
      aria-hidden={!isOpen}
    >
      <div
        className="ag-btw-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Ubah lebar panel Side Question"
        title="Seret untuk mengubah lebar · Klik dua kali untuk reset"
        onPointerDown={handleResizeStart}
        onDoubleClick={() => onResizeWidth?.(440)}
      />
      {innerContent}
    </aside>
  );
}
