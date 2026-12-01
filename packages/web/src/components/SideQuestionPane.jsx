import React, { useState, useRef, useEffect } from 'react';
import { Plus, X, Trash2, ArrowUp, Square, CornerUpLeft, Sparkles } from 'lucide-react';
import FormattedMessage from './FormattedMessage';

function getTopicTurns(topic) {
  if (!topic) return [];
  const followUps = Array.isArray(topic.followUps) ? topic.followUps : [];
  return [topic, ...followUps];
}

function getTopicLabel(topic) {
  const q = String(topic?.title || topic?.question || '').trim();
  if (!q) return 'New Side Question';
  const clean = q.replace(/^\/btw\s+/i, '').replace(/\s+/g, ' ');
  return clean.length > 26 ? `${clean.slice(0, 26)}...` : clean;
}

export default function SideQuestionPane({
  topics = [],
  activeTopicId = null,
  onSelectTopic,
  onNewTopic,
  onDeleteTopic,
  onClose,
  onSendQuestion,
  onCancelQuestion,
  onInjectToMain,
  isStreaming = false,
  streamingTopicId = null,
}) {
  const [draft, setDraft] = useState('');
  const endRef = useRef(null);
  const inputRef = useRef(null);

  const activeTopic = topics.find((t) => t.id === activeTopicId) || null;
  const turns = getTopicTurns(activeTopic);
  const activeStreaming = isStreaming && (!activeTopic || streamingTopicId === activeTopic.id);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [turns.length, activeTopic?.answer, activeTopic?.followUps?.length]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [activeTopicId]);

  const submitDraft = () => {
    const text = draft.trim();
    if (!text || isStreaming) return;
    setDraft('');
    onSendQuestion?.(text, activeTopic?.id || null);
  };

  const latestAnswerTurn = [...turns].reverse().find((t) => t?.answer && t.answer.trim());

  return (
    <aside className="ag-btw-pane" aria-label="Side Question">
      {/* Top Tabs Bar matching Antigravity Side Question split pane */}
      <div className="ag-btw-tabs">
        <div className="ag-btw-tabs-scroll">
          {topics.map((topic) => {
            const isActive = activeTopic?.id === topic.id;
            return (
              <button
                key={topic.id}
                type="button"
                className={`ag-btw-tab ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectTopic?.(topic.id)}
                title={topic.question}
              >
                <span className="ag-btw-tab-dot" />
                <span className="ag-btw-tab-label">{getTopicLabel(topic)}</span>
              </button>
            );
          })}

          {topics.length === 0 && (
            <div className="ag-btw-tab is-active">
              <span className="ag-btw-tab-dot" />
              <span className="ag-btw-tab-label">Side Question</span>
            </div>
          )}

          <button
            type="button"
            className="ag-btw-tab-add"
            onClick={() => {
              onNewTopic?.();
              setTimeout(() => inputRef.current?.focus(), 20);
            }}
            title="Buat Side Question Baru"
            aria-label="Buat Side Question Baru"
          >
            <Plus size={14} />
          </button>
        </div>

        <button
          type="button"
          className="ag-btw-icon-btn"
          onClick={onClose}
          title="Tutup panel Side Question"
          aria-label="Tutup panel Side Question"
        >
          <X size={15} />
        </button>
      </div>

      {/* Sub-header */}
      <div className="ag-btw-subheader">
        <span className="ag-btw-subheader-title">
          Side Question: {activeTopic ? getTopicLabel(activeTopic) : 'New Thread'}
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
          {activeTopic && (
            <button
              type="button"
              className="ag-btw-icon-btn is-danger"
              onClick={() => onDeleteTopic?.(activeTopic.id)}
              title="Hapus thread ini dari tampilan"
              aria-label="Hapus thread Side Question"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Side Question Thread Stream */}
      <div className="ag-btw-messages">
        {turns.length === 0 ? (
          <div className="ag-btw-empty">
            <div className="ag-btw-empty-icon">
              <Sparkles size={18} />
            </div>
            <h4>Tanya Sampingan (/btw)</h4>
            <p>
              Tanyakan apa saja dengan memanfaatkan konteks sesi saat ini tanpa mengganggu atau menghentikan agen utama yang sedang bekerja.
            </p>
          </div>
        ) : (
          turns.map((turn, idx) => (
            <div key={`${activeTopic?.id || 'topic'}-${idx}`} className="ag-btw-turn-pair">
              <div className="ag-btw-user-row">
                <div className="ag-btw-user-bubble">
                  <div className="ag-btw-origin-pill">Side question</div>
                  <div className="ag-btw-user-text">{turn.question}</div>
                </div>
              </div>

              <div className="ag-btw-ai-row">
                {turn.answer ? (
                  <FormattedMessage content={turn.answer} />
                ) : turn.status === 'running' ? (
                  <div className="ag-btw-thinking">Menjawab menggunakan konteks sesi...</div>
                ) : null}

                {turn.status === 'error' && (
                  <div className="ag-btw-status-note is-err">
                    {turn.error || 'Gagal memproses pertanyaan sampingan.'}
                  </div>
                )}
                {turn.status === 'cancelled' && (
                  <div className="ag-btw-status-note">
                    User cancelled side question.
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Bottom Side Question Composer */}
      <div className="ag-btw-composer-wrap">
        <div className="ag-btw-composer" onClick={() => inputRef.current?.focus()}>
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
    </aside>
  );
}
