import React, { useState } from 'react';
import { ShieldAlert, Check, X, CornerDownLeft } from 'lucide-react';

/**
 * Render inline **bold** and `code` pills cleanly inside question/reason text
 */
function renderFormattedPromptText(text) {
  if (!text || typeof text !== 'string') return null;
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
        <strong key={match.index} className="ag-dock-bold">
          {match[2]}
        </strong>
      );
    } else if (match[3]) {
      tokens.push(
        <code key={match.index} className="ag-dock-code">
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
 * Minimal, Antigravity-aligned Question & Approval Dock directly above the Chat Input capsule.
 */
export default function AgentPromptDock({
  prompt,
  onApprove,
  onReject,
  onChooseOption,
}) {
  const [customAnswer, setCustomAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!prompt) return null;

  const isChoice = prompt.status === 'waiting_choice';
  const isApproval = prompt.status === 'waiting_approval';
  const args = prompt.args || {};

  const handleSelectOption = async (optLabel, idx) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onChooseOption?.(prompt.id, optLabel, idx);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitCustom = async (e) => {
    e?.preventDefault?.();
    const val = customAnswer.trim();
    if (!val || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onChooseOption?.(prompt.id, val, -1);
      setCustomAnswer('');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApproveClick = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onApprove?.(prompt.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectClick = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onReject?.(prompt.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isChoice) {
    const questionText = prompt.question || args.question || 'Pilih salah satu opsi:';
    const options = Array.isArray(prompt.options) && prompt.options.length > 0
      ? prompt.options
      : Array.isArray(args.options) && args.options.length > 0
        ? args.options
        : ['Ya, lanjutkan', 'Tidak, batalkan'];

    return (
      <div className="ag-prompt-dock is-choice" role="dialog" aria-label="Pertanyaan AI">
        <div className="ag-dock-question">
          {renderFormattedPromptText(questionText)}
        </div>

        <div className="ag-dock-options">
          {options.map((opt, idx) => {
            const optLabel = typeof opt === 'string' ? opt : opt.label || opt.value || `Opsi ${idx + 1}`;
            const optDesc = typeof opt === 'object' ? opt.description || opt.detail : null;
            return (
              <button
                key={idx}
                type="button"
                className="ag-dock-option-btn"
                onClick={() => handleSelectOption(optLabel, idx)}
                disabled={isSubmitting}
              >
                <span className="ag-dock-opt-num">{idx + 1}</span>
                <span className="ag-dock-opt-body">
                  <span className="ag-dock-opt-label">{renderFormattedPromptText(optLabel)}</span>
                  {optDesc && <span className="ag-dock-opt-desc">{optDesc}</span>}
                </span>
              </button>
            );
          })}
        </div>

        <form className="ag-dock-custom-row" onSubmit={handleSubmitCustom}>
          <input
            type="text"
            className="ag-dock-custom-input"
            placeholder="Lainnya..."
            value={customAnswer}
            onChange={(e) => setCustomAnswer(e.target.value)}
            disabled={isSubmitting}
          />
          {customAnswer.trim() && (
            <button
              type="submit"
              className="ag-dock-custom-send"
              disabled={isSubmitting}
              title="Kirim"
            >
              <CornerDownLeft size={12} />
            </button>
          )}
        </form>
      </div>
    );
  }

  if (isApproval) {
    const target = args.command
      ? `$ ${args.command}`
      : args.path || args.file_path || (Array.isArray(args.paths) ? `${args.paths.length} file` : '');

    return (
      <div className="ag-prompt-dock is-approval" role="dialog" aria-label="Persetujuan Agent">
        <div className="ag-dock-approval-row">
          <div className="ag-dock-approval-info">
            <div className="ag-dock-header-left">
              <ShieldAlert size={13} className="ag-dock-icon-warn" />
              <span className="ag-dock-kicker">Izinkan {prompt.tool || 'aksi'}?</span>
              {target && <code className="ag-dock-code" title={target}>{target.slice(0, 42)}{target.length > 42 ? '…' : ''}</code>}
            </div>
            {prompt.reason && (
              <div className="ag-dock-reason">{renderFormattedPromptText(prompt.reason)}</div>
            )}
          </div>
          <div className="ag-dock-approval-actions">
            <button
              type="button"
              className="ag-dock-btn-reject"
              onClick={handleRejectClick}
              disabled={isSubmitting}
            >
              <X size={13} />
              <span>Tolak</span>
            </button>
            <button
              type="button"
              className="ag-dock-btn-approve"
              onClick={handleApproveClick}
              disabled={isSubmitting}
            >
              <Check size={13} />
              <span>Setuju</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
