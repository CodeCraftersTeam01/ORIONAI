import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ChevronDown, ChevronRight, Brain } from 'lucide-react';

/**
 * Lightweight inline renderer for Reasoning prose:
 * renders **bold** text and `inline code` pills cleanly like Antigravity's Reasoning panel.
 */
function renderInlineReasoning(text) {
  if (!text) return null;
  const tokens = [];
  const regex = /(\*\*([^*]+)\*\*)|(`([^`\n]+)`)/g;
  let lastIdx = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index));
    }
    if (match[1]) {
      tokens.push(
        <strong key={match.index} className="ag-reason-bold">
          {match[2]}
        </strong>
      );
    } else if (match[3]) {
      tokens.push(
        <code key={match.index} className="ag-reason-pill">
          {match[4]}
        </code>
      );
    }
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx));
  }
  return tokens.length > 0 ? tokens : text;
}

/**
 * Parse reasoning text into structured paragraphs, bold section titles, and bullet lines.
 */
function parseReasoningBlocks(rawText) {
  if (!rawText) return [];
  const lines = rawText.split('\n');
  const blocks = [];

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    // Standalone bold heading line: "**Examining the remediation process**" or "### Heading"
    const boldHeadingMatch = trimmed.match(/^\*\*([^*]+)\*\*:?$/);
    const mdHeadingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (boldHeadingMatch) {
      blocks.push({ type: 'heading', text: boldHeadingMatch[1].trim(), key: idx });
      return;
    }
    if (mdHeadingMatch) {
      blocks.push({ type: 'heading', text: mdHeadingMatch[1].replace(/\*\*/g, '').trim(), key: idx });
      return;
    }

    // Bullet item
    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      blocks.push({ type: 'bullet', text: bulletMatch[1], key: idx });
      return;
    }

    blocks.push({ type: 'paragraph', text: trimmed, key: idx });
  });

  return blocks;
}

/**
 * Antigravity IDE-style collapsible Reasoning / Thinking panel.
 * Supports live streaming timer, rich bold section headings, inline code pills, and auto-collapse.
 */
function ThoughtBlock({
  thought = '',
  isStreaming = false,
  durationMs = null,
  startedAt = null,
  label = null,
}) {
  const [userToggled, setUserToggled] = useState(false);
  const [isExpanded, setIsExpanded] = useState(isStreaming);
  const [elapsedSec, setElapsedSec] = useState(
    durationMs ? (durationMs / 1000).toFixed(1) : '0.0'
  );
  const bodyRef = useRef(null);

  useEffect(() => {
    if (!isStreaming) {
      if (durationMs !== null && durationMs !== undefined) {
        setElapsedSec((durationMs / 1000).toFixed(1));
      }
      return;
    }

    const start = startedAt || Date.now();
    const timer = setInterval(() => {
      setElapsedSec(((Date.now() - start) / 1000).toFixed(1));
    }, 100);

    return () => clearInterval(timer);
  }, [isStreaming, durationMs, startedAt]);

  useEffect(() => {
    if (userToggled) return;
    setIsExpanded(isStreaming);
  }, [isStreaming, userToggled]);

  useEffect(() => {
    if (isStreaming && isExpanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [thought, isStreaming, isExpanded]);

  const trimmed = (thought || '').trim();
  const blocks = useMemo(() => parseReasoningBlocks(trimmed), [trimmed]);

  if (!trimmed && !isStreaming) return null;

  const handleToggle = () => {
    setUserToggled(true);
    setIsExpanded((prev) => !prev);
  };

  const secNum = parseFloat(elapsedSec);
  const durationLabel = secNum >= 0.1 ? `${elapsedSec}s` : '';

  return (
    <div className={`ag-thought-block ${isStreaming ? 'is-thinking' : 'is-done'} ${isExpanded ? 'is-expanded' : ''}`}>
      <button
        type="button"
        className="ag-thought-header"
        onClick={handleToggle}
        aria-expanded={isExpanded}
      >
        <span className={`ag-thought-brain ${isStreaming ? 'is-pulsing' : ''}`}>
          <Brain size={13} />
        </span>
        <span className={`ag-thought-label ${isStreaming ? 'thinking-shine-text' : ''}`}>
          {isStreaming ? 'Reasoning' : label || 'Reasoning'}
        </span>
        {durationLabel && (
          <span className="ag-thought-time">{durationLabel}</span>
        )}
        <span className="ag-thought-chevron">
          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </button>

      {isExpanded && (
        <div
          ref={bodyRef}
          className={`ag-thought-body ${isStreaming ? 'is-streaming-scroll' : ''}`}
        >
          <div className="ag-thought-content">
            {blocks.length > 0 ? (
              blocks.map((b, i) => {
                const isLast = i === blocks.length - 1;
                if (b.type === 'heading') {
                  return (
                    <div key={b.key} className="ag-reason-heading">
                      {b.text}
                      {isStreaming && isLast && <span className="thought-cursor" aria-hidden="true" />}
                    </div>
                  );
                }
                if (b.type === 'bullet') {
                  return (
                    <div key={b.key} className="ag-reason-bullet">
                      <span className="ag-reason-dot">•</span>
                      <span>
                        {renderInlineReasoning(b.text)}
                        {isStreaming && isLast && <span className="thought-cursor" aria-hidden="true" />}
                      </span>
                    </div>
                  );
                }
                return (
                  <p key={b.key} className="ag-reason-para">
                    {renderInlineReasoning(b.text)}
                    {isStreaming && isLast && <span className="thought-cursor" aria-hidden="true" />}
                  </p>
                );
              })
            ) : (
              <p className="ag-reason-para">
                Menganalisis konteks &amp; merencanakan langkah berikutnya...
                {isStreaming && <span className="thought-cursor" aria-hidden="true" />}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(ThoughtBlock);
