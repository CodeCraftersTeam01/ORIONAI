import React, { useRef, useEffect, useState } from 'react';
import {
  ArrowUp,
  ArrowRight,
  Paperclip,
  X,
  FileText,
  FileCode,
  FileSpreadsheet,
  File,
  Image as ImageIcon,
  Loader2,
  Square,
  AudioWaveform,
  Command,
  Sparkles,
  Terminal,
  Wrench,
  Trash2,
  Pencil,
  ChevronDown,
  ChevronUp,
  Plus,
  HelpCircle,
} from 'lucide-react';
import { processFile, formatFileSize } from '../utils/fileHelpers';
import ModelSelector from './ModelSelector';
import ProjectSelector from './ProjectSelector';
import AgentPromptDock from './AgentPromptDock';

const SYSTEM_SLASH_COMMANDS = [
  {
    command: '/btw',
    label: 'btw',
    argsHint: '<pertanyaan>',
    description: 'Tanya pertanyaan sampingan di panel kanan tanpa mengganggu agen utama',
    category: 'System',
  },
  {
    command: '/compact',
    label: 'compact',
    argsHint: '[instruksi]',
    description: 'Kompres konteks percakapan untuk menghemat token',
    category: 'System',
  },
  {
    command: '/effort',
    label: 'effort',
    argsHint: '[off | auto | min | low | medium | high | xhigh | max]',
    description: 'Ubah tingkat penalaran agen secara langsung',
    category: 'System',
  },
  {
    command: '/stats',
    label: 'stats',
    argsHint: '',
    description: 'Lihat statistik pesan, token, dan biaya sesi saat ini',
    category: 'System',
  },
  {
    command: '/rename',
    label: 'rename',
    argsHint: '<nama baru>',
    description: 'Ubah nama sesi percakapan saat ini',
    category: 'System',
  },
  {
    command: '/fork',
    label: 'fork',
    argsHint: '',
    description: 'Gandakan (cabang) sesi percakapan saat ini',
    category: 'System',
  },
  {
    command: '/handoff',
    label: 'handoff',
    argsHint: '[instruksi]',
    description: 'Ringkas konteks untuk diteruskan ke sesi baru',
    category: 'System',
  },
  {
    command: '/export',
    label: 'export',
    argsHint: '',
    description: 'Ekspor percakapan saat ini ke berkas HTML',
    category: 'System',
  },
  {
    command: '/fast',
    label: 'fast',
    argsHint: '[on | off]',
    description: 'Aktifkan atau nonaktifkan mode respons cepat',
    category: 'System',
  },
  {
    command: '/slow',
    label: 'slow',
    argsHint: '[on | off]',
    description: 'Aktifkan atau nonaktifkan mode hati-hati',
    category: 'System',
  },
  {
    command: '/model',
    label: 'model',
    argsHint: '',
    description: 'Buka halaman pemilihan model & provider',
    category: 'System',
  },
  {
    command: '/skills',
    label: 'skills',
    argsHint: '',
    description: 'Buka halaman Skills terpasang',
    category: 'System',
  },
  {
    command: '/mcp',
    label: 'mcp',
    argsHint: '',
    description: 'Buka konfigurasi MCP Server',
    category: 'System',
  },
  {
    command: '/jobs',
    label: 'jobs',
    argsHint: '',
    description: 'Lihat daftar tugas latar belakang',
    category: 'System',
  },
  {
    command: '/schedule',
    label: 'schedule',
    argsHint: '',
    description: 'Buka penjadwalan otomatis (Cron Jobs)',
    category: 'System',
  },
  {
    command: '/settings',
    label: 'settings',
    argsHint: '',
    description: 'Buka pengaturan aplikasi & tampilan',
    category: 'System',
  },
  {
    command: '/agent',
    label: 'agent',
    argsHint: '[on | off]',
    description: 'Aktifkan atau nonaktifkan mode AI Agent otonom (tool calls & terminal)',
    category: 'System',
  },
  {
    command: '/clear',
    label: 'clear',
    argsHint: '',
    description: 'Bersihkan seluruh riwayat percakapan sesi saat ini',
    category: 'System',
  },
  {
    command: '/new',
    label: 'new',
    argsHint: '',
    description: 'Buka sesi percakapan baru yang segar',
    category: 'System',
  },
  {
    command: '/help',
    label: 'help',
    argsHint: '',
    description: 'Tampilkan panduan dan daftar bantuan seluruh perintah',
    category: 'System',
  },
];

const SYSTEM_COMMAND_NAMES = new Set([
  ...SYSTEM_SLASH_COMMANDS.map((c) => c.label.toLowerCase()),
  'usage',
  'session',
  'models',
  'cron',
  'commands',
]);

export default function ChatInput({
  input,
  setInput,
  activeSkill = null,
  setActiveSkill,
  attachments = [],
  setAttachments,
  onSend,
  onStop,
  onStartVoiceCall,
  isGenerating,
  isCentered = false,
  isHiddenDashboard = false,
  selectedModel = 'orion',
  setSelectedModel,
  reasoningTier = 'medium',
  setReasoningTier,
  customProviders = [],
  combos = [],
  onOpenManageProviders,
  isAgentMode = true,
  setIsAgentMode,
  projectPath = null,
  projectName = null,
  onOpenProjectModal,
  onClearProject,
  pendingPrompt = null,
  onApprovePrompt,
  onRejectPrompt,
  onChoosePromptOption,
  queuedMessages = [],
  onSendQueuedNow,
  onPromoteQueued,
  onEditQueued,
  onRemoveQueued,
  onSteer,
  onQueueMessage,
}) {
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const slashMenuRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessingFiles, setIsProcessingFiles] = useState(false);
  const [isMultiline, setIsMultiline] = useState(false);
  const [isQueueExpanded, setIsQueueExpanded] = useState(true);

  // Slash commands state
  const [slashCommands, setSlashCommands] = useState(SYSTEM_SLASH_COMMANDS);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [isSlashDismissed, setIsSlashDismissed] = useState(false);

  // Fetch slash commands from backend (system commands + installed skills)
  useEffect(() => {
    let active = true;
    async function fetchCommands() {
      try {
        const res = await fetch('/api/skills/commands');
        if (res.ok) {
          const json = await res.json();
          const items = Array.isArray(json)
            ? json
            : (Array.isArray(json?.commands) ? json.commands : []);
          if (active && items.length > 0) {
            setSlashCommands([...SYSTEM_SLASH_COMMANDS, ...items]);
          }
        }
      } catch (err) {
        console.error('Failed to load slash commands:', err);
      }
    }
    fetchCommands();
    return () => {
      active = false;
    };
  }, []);

  // Dismiss slash menu on outside click
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (
        slashMenuRef.current &&
        !slashMenuRef.current.contains(e.target) &&
        !textareaRef.current?.contains(e.target)
      ) {
        setIsSlashDismissed(true);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  // Auto resize textarea & toggle clean multi-line composer mode
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = input ? Math.min(el.scrollHeight, 180) : 0;
    if (nextHeight > 0) {
      el.style.height = `${nextHeight}px`;
    }
    setIsMultiline((prev) => {
      if (attachments.length > 0 || input.includes('\n')) return true;
      if (!input) return false;
      if (prev) return input.length > 44 || el.scrollHeight > 44;
      return input.length > 62 || el.scrollHeight > 44;
    });
  }, [input, activeSkill, attachments.length, isMultiline]);

  // Reset dismissed state when input changes or starts fresh with /
  useEffect(() => {
    if (input.startsWith('/')) {
      setIsSlashDismissed(false);
      setSlashSelectedIndex(0);
    }
  }, [input]);

  const activeSlashMatches = React.useMemo(() => {
    if (!input.startsWith('/') || input.includes('\n') || isSlashDismissed) return [];
    const query = input.slice(1).trim().toLowerCase();
    if (!query) return slashCommands;
    return slashCommands.filter((c) => {
      const cmd = (c.command || '').toLowerCase().replace(/^\//, '');
      const label = (c.label || '').toLowerCase();
      const skill = (c.skillName || c.skillId || '').toLowerCase();
      const desc = (c.description || '').toLowerCase();
      return (
        cmd.startsWith(query) ||
        label.startsWith(query) ||
        cmd.includes(query) ||
        skill.includes(query) ||
        desc.includes(query)
      );
    });
  }, [input, slashCommands, isSlashDismissed]);

  const showSlashMenu = input.startsWith('/') && !input.includes('\n') && !isSlashDismissed;

  // Auto scroll active item in slash menu without clipping top item
  useEffect(() => {
    if (!showSlashMenu || !slashMenuRef.current) return;
    const listEl = slashMenuRef.current.querySelector('.slash-menu-list');
    if (!listEl) return;
    if (slashSelectedIndex === 0) {
      listEl.scrollTop = 0;
      return;
    }
    const activeEl = listEl.querySelector('.slash-menu-item.is-selected');
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [slashSelectedIndex, showSlashMenu]);

  const handleKeyDown = (e) => {
    // 1. Backspace on empty input removes active skill pill
    if (e.key === 'Backspace' && input === '' && activeSkill) {
      e.preventDefault();
      if (typeof setActiveSkill === 'function') {
        setActiveSkill(null);
      }
      return;
    }

    if (showSlashMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashSelectedIndex((prev) => (prev + 1) % activeSlashMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashSelectedIndex((prev) => (prev - 1 + activeSlashMatches.length) % activeSlashMatches.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsSlashDismissed(true);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const selected = activeSlashMatches[slashSelectedIndex] || activeSlashMatches[0];
        if (selected) {
          if (selected.category !== 'System') {
            if (typeof setActiveSkill === 'function') {
              setActiveSkill({
                name: selected.label || selected.command.replace(/^\//, ''),
                command: selected.command,
                label: selected.label || selected.command.replace(/^\//, ''),
              });
            }
            setInput('');
            setIsSlashDismissed(true);
          } else {
            setInput(`${selected.command} `);
          }
        }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        // If the user hasn't typed arguments yet (e.g. single command like `/antislop`), convert to active skill pill
        const parts = input.trim().split(/\s+/);
        if (parts.length <= 1) {
          e.preventDefault();
          const selected = activeSlashMatches[slashSelectedIndex] || activeSlashMatches[0] || {
            label: input.trim().replace(/^\//, ''),
            command: input.trim(),
            category: 'Skill',
          };
          if (selected) {
            if (selected.category !== 'System') {
              if (typeof setActiveSkill === 'function') {
                setActiveSkill({
                  name: selected.label || selected.command.replace(/^\//, ''),
                  command: selected.command,
                  label: selected.label || selected.command.replace(/^\//, ''),
                });
              }
              setInput('');
              setIsSlashDismissed(true);
              return;
            } else {
              if (selected.command.toLowerCase() === input.trim().toLowerCase()) {
                setIsSlashDismissed(true);
                onSend();
                return;
              }
              setInput(`${selected.command} `);
              return;
            }
          }
        }
      }
    }

    if (isGenerating && e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      if ((input.trim() || attachments.length > 0 || activeSkill) && !isProcessingFiles) {
        setIsSlashDismissed(true);
        if (typeof onQueueMessage === 'function') {
          onQueueMessage();
        } else {
          onSend();
        }
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      const trimmed = input.trim();
      const parts = trimmed.split(/\s+/);
      // If user typed a single slash skill command without clicking menu and hits Enter
      if (parts.length === 1 && trimmed.startsWith('/') && trimmed.length > 1) {
        const cmdName = trimmed.replace(/^\//, '').toLowerCase();
        if (!SYSTEM_COMMAND_NAMES.has(cmdName)) {
          e.preventDefault();
          if (typeof setActiveSkill === 'function') {
            setActiveSkill({
              name: cmdName,
              command: `/${cmdName}`,
              label: cmdName,
            });
          }
          setInput('');
          setIsSlashDismissed(true);
          return;
        }
      }

      e.preventDefault();
      if ((input.trim() || attachments.length > 0 || activeSkill) && !isProcessingFiles) {
        setIsSlashDismissed(true);
        if (isGenerating && trimmed && attachments.length === 0 && !activeSkill && typeof onSteer === 'function') {
          onSteer();
        } else if (isGenerating && typeof onQueueMessage === 'function') {
          onQueueMessage();
        } else {
          onSend();
        }
      }
    }
  };

  const handleAddFiles = async (fileList) => {
    if (!fileList || fileList.length === 0 || isGenerating) return;
    setIsProcessingFiles(true);

    try {
      const remainingSlots = 10 - attachments.length;
      const filesToProcess = Array.from(fileList).slice(0, remainingSlots);

      const processed = await Promise.all(
        filesToProcess.map((f) => processFile(f))
      );

      setAttachments((prev) => [...prev, ...processed]);
    } catch (err) {
      console.error('Error processing files:', err);
    } finally {
      setIsProcessingFiles(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e) => {
    handleAddFiles(e.target.files);
  };

  const handleRemoveAttachment = (id) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  // Drag and Drop handlers
  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isGenerating) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (!isGenerating && e.dataTransfer?.files?.length > 0) {
      handleAddFiles(e.dataTransfer.files);
    }
  };

  // Paste handler for images and text files from clipboard
  const handlePaste = (e) => {
    if (isGenerating) return;
    const items = e.clipboardData?.items;
    if (!items) return;

    const filesToUpload = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) filesToUpload.push(file);
      }
    }

    if (filesToUpload.length > 0) {
      handleAddFiles(filesToUpload);
    }
  };

  const renderFileCategoryIcon = (category) => {
    switch (category) {
      case 'code':
        return <FileCode size={16} />;
      case 'spreadsheet':
        return <FileSpreadsheet size={16} />;
      case 'document':
        return <FileText size={16} />;
      default:
        return <File size={16} />;
    }
  };

  const renderCommandIcon = (item) => {
    if (item.category === 'System') {
      if (item.command === '/clear') return <Trash2 size={13} />;
      if (item.command === '/new') return <Plus size={13} />;
      if (item.command === '/help') return <HelpCircle size={13} />;
      return <Terminal size={13} />;
    }
    return (
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1.5" width="14" height="13" rx="3.5" stroke="currentColor" strokeWidth="1.2" opacity="0.8" />
        <path d="M5.5 5.5L3.5 8L5.5 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M10.5 5.5L12.5 8L10.5 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  };

  const hasDraft = input.trim().length > 0 || attachments.length > 0 || !!activeSkill;
  const canSend = hasDraft && !isGenerating && !isProcessingFiles;
  const canQueue = hasDraft && isGenerating && !isProcessingFiles;

  return (
    <div className={`chat-input-wrapper ${isCentered ? 'is-centered' : 'is-docked'} ${isHiddenDashboard ? 'is-hidden-dashboard' : ''}`}>
      {/* Antigravity-style Docked Question / Approval Panel right above the input bar */}
      {pendingPrompt && (
        <AgentPromptDock
          prompt={pendingPrompt}
          onApprove={onApprovePrompt}
          onReject={onRejectPrompt}
          onChooseOption={onChoosePromptOption}
        />
      )}

      {/* Antigravity-style Queued Messages Tray */}
      {queuedMessages.length > 0 && (
        <div className="ag-queue-tray">
          <button
            type="button"
            className="ag-queue-header"
            onClick={() => setIsQueueExpanded((prev) => !prev)}
            aria-expanded={isQueueExpanded}
          >
            <div className="ag-queue-header-left">
              <span className="ag-queue-title">Queued Messages</span>
              <span className="ag-queue-count">{queuedMessages.length}</span>
              <span className="ag-queue-sub">Sends after agent finishes working</span>
            </div>
            <span className="ag-queue-chevron">
              {isQueueExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </span>
          </button>

          {isQueueExpanded && (
            <div className="ag-queue-list">
              {queuedMessages.map((item, idx) => {
                const label =
                  item.text ||
                  (item.skill ? `/${item.skill.name || item.skill.label}` : 'Lampiran berkas');
                return (
                  <div key={item.id || `q-idx-${idx}`} className="ag-queue-item">
                    <div className="ag-queue-text-wrap">
                      <span className="ag-queue-text" title={label}>{label}</span>
                      {item.attachments?.length > 0 && (
                        <span className="ag-queue-att-badge">
                          <Paperclip size={11} />
                          {item.attachments.length}
                        </span>
                      )}
                    </div>
                    <div className="ag-queue-actions">
                      {typeof onPromoteQueued === 'function' ? (
                        <button
                          type="button"
                          className="ag-queue-btn"
                          onClick={() => onPromoteQueued(item, idx)}
                          title="Promosikan ke atas antrean"
                          aria-label="Promosikan pesan antrean"
                        >
                          <ArrowUp size={13} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ag-queue-btn"
                          onClick={() => onSendQueuedNow?.(item.id)}
                          title="Kirim sekarang (hentikan respons saat ini)"
                          aria-label="Kirim pesan ini sekarang"
                        >
                          <ArrowRight size={13} />
                        </button>
                      )}
                      {!item.fromServer && typeof onEditQueued === 'function' && (
                        <button
                          type="button"
                          className="ag-queue-btn"
                          onClick={() => {
                            onEditQueued?.(item.id);
                            setTimeout(() => textareaRef.current?.focus(), 10);
                          }}
                          title="Edit pesan di input"
                          aria-label="Edit pesan antrean"
                        >
                          <Pencil size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="ag-queue-btn is-danger"
                        onClick={() => onRemoveQueued?.(item.id, idx, item)}
                        title="Hapus dari antrean"
                        aria-label="Hapus pesan antrean"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Top Bar: Project Selector */}
      <div className={`chat-input-top-bar ${showSlashMenu ? 'is-dimmed' : ''}`}>
        <ProjectSelector
          projectPath={projectPath}
          projectName={projectName}
          onOpenModal={onOpenProjectModal}
          onClearProject={onClearProject}
          disabled={isGenerating}
        />
      </div>

      <div
        className={`chat-input-box ${isDragging ? 'is-drag-over' : ''} ${showSlashMenu ? 'has-slash-menu' : ''} ${reasoningTier === 'max' ? 'is-max-cosmic' : ''} ${isMultiline ? 'is-multiline' : ''}`}
        onClick={() => textareaRef.current?.focus()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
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
        {/* Attachment Previews Area */}
        {attachments.length > 0 && (
          <div className="input-attachments-container">
            {attachments.map((att) => (
              <div
                key={att.id}
                className={`attachment-chip ${att.type === 'image' ? 'chip-image' : 'chip-file'}`}
                onClick={(e) => e.stopPropagation()}
              >
                {att.type === 'image' && att.data ? (
                  <div className="chip-img-preview">
                    <img src={att.data} alt={att.name} />
                  </div>
                ) : (
                  <div className="chip-icon-box">
                    {renderFileCategoryIcon(att.category)}
                  </div>
                )}

                <div className="chip-details">
                  <span className="chip-filename" title={att.name}>{att.name}</span>
                  <span className="chip-filesize">{formatFileSize(att.size)}</span>
                </div>

                <button
                  type="button"
                  className="btn-remove-chip"
                  onClick={() => handleRemoveAttachment(att.id)}
                  title="Hapus lampiran"
                  aria-label={`Hapus ${att.name}`}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Floating Slash Commands Menu (Simple & Clean Solid) */}
        {showSlashMenu && (
          <div className="chat-slash-menu" ref={slashMenuRef} onClick={(e) => e.stopPropagation()}>
            <div className="slash-menu-list">
              {activeSlashMatches.length === 0 ? (
                <div className="slash-empty-state">
                  Tidak ada perintah yang cocok dengan <code>{input.trim()}</code>
                </div>
              ) : (
                activeSlashMatches.map((item, idx) => {
                  const isSelected = idx === slashSelectedIndex;
                  const label = item.label || item.command.replace(/^\//, '');

                  return (
                    <div
                      key={`${item.command}-${idx}`}
                      className={`slash-menu-row ${isSelected ? 'is-selected' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (item.category !== 'System') {
                          if (typeof setActiveSkill === 'function') {
                            setActiveSkill({
                              name: label,
                              command: item.command,
                              label: label,
                            });
                          }
                          setInput('');
                          setIsSlashDismissed(true);
                        } else {
                          setInput(`${item.command} `);
                        }
                        textareaRef.current?.focus();
                      }}
                      onMouseEnter={() => setSlashSelectedIndex(idx)}
                    >
                      <div className="slash-row-icon">
                        {renderCommandIcon(item)}
                      </div>
                      <span className="slash-row-cmd">{label}</span>
                      {item.description && (
                        <span className="slash-row-desc">{item.description}</span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Input Controls Row (Image 2 style) */}
        <div className="chat-input-controls-row">
          {/* Paperclip Attachment Button (Left) */}
          <button
            type="button"
            className="btn-attach-file"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            disabled={attachments.length >= 10}
            title="Lampirkan gambar atau berkas (Maks 10 berkas)"
            aria-label="Lampirkan berkas atau gambar"
          >
            {isProcessingFiles ? (
              <Loader2 size={17} className="animate-spin" />
            ) : (
              <Paperclip size={17} />
            )}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleFileInputChange}
            style={{ display: 'none' }}
            accept="image/*,.pdf,.txt,.md,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.sql,.doc,.docx"
          />

          {/* Chat Input Text Container (holds activeSkill pill + textarea) */}
          <div className="chat-input-text-container">
            {activeSkill && (
              <div className="active-command-pill">
                <span className="command-pill-icon-box" title="Skill">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <rect x="1" y="1.5" width="14" height="13" rx="3.5" stroke="currentColor" strokeWidth="1.2" opacity="0.75" />
                    <path d="M5.5 5.5L3.5 8L5.5 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M10.5 5.5L12.5 8L10.5 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className="command-pill-label">{activeSkill.name || activeSkill.label}</span>
                <button
                  type="button"
                  className="btn-remove-command-pill"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (typeof setActiveSkill === 'function') {
                      setActiveSkill(null);
                    }
                    textareaRef.current?.focus();
                  }}
                  title="Hapus skill"
                  aria-label="Hapus skill"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            <textarea
              ref={textareaRef}
              className="chat-textarea"
              placeholder={
                isGenerating
                  ? 'Arahkan agen (Enter) atau antrekan pesan (Shift+Alt+Enter)...'
                  : activeSkill
                  ? `Ketik instruksi untuk keahlian ${activeSkill.name || activeSkill.label}...`
                  : attachments.length > 0
                  ? 'Tambahkan instruksi untuk lampiran ini...'
                  : 'Tanyakan sesuatu atau ketik / untuk perintah...'
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onFocus={() => {
                if (input.startsWith('/')) {
                  setIsSlashDismissed(false);
                }
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              rows={1}
            />
          </div>


          {/* Model Selector Pill (Right, before Send Button) */}
          {setSelectedModel && (
            <ModelSelector
              selectedModel={selectedModel}
              reasoningTier={reasoningTier}
              customProviders={customProviders}
              combos={combos}
              onSelectModel={setSelectedModel}
              onSelectReasoningTier={setReasoningTier}
              onOpenManageProviders={onOpenManageProviders}
              disabled={isGenerating}
            />
          )}

          {/* Send, Steer/Queue, or Stop Button */}
          {isGenerating ? (
            <div className="chat-action-btn-group">
              {canQueue && input.trim().length > 0 && typeof onSteer === 'function' && (
                <button
                  type="button"
                  className="btn-inline-steer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSteer();
                  }}
                  title="Arahkan agen sekarang (Enter)"
                  aria-label="Steer agen"
                >
                  Steer
                </button>
              )}
              {canQueue && (
                <button
                  type="button"
                  className="btn-inline-queue"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (typeof onQueueMessage === 'function') {
                      onQueueMessage();
                    } else {
                      onSend();
                    }
                  }}
                  title="Masukkan ke antrean (Shift+Alt+Enter)"
                  aria-label="Antrekan pesan"
                >
                  Antrekan
                </button>
              )}
              <button
                type="button"
                className="btn-send-message btn-stop-active active"
                onClick={(e) => {
                  e.stopPropagation();
                  if (typeof onStop === 'function') onStop();
                }}
                title="Hentikan respon (Esc)"
                aria-label="Hentikan respon AI"
              >
                <Square size={12} fill="currentColor" stroke="none" />
              </button>
            </div>
          ) : canSend ? (
            <button
              type="button"
              className="btn-send-message active"
              onClick={(e) => {
                e.stopPropagation();
                onSend();
              }}
              title="Kirim (Enter)"
              aria-label="Kirim pesan"
            >
              <ArrowUp size={16} />
            </button>
          ) : (
            <button
              type="button"
              className="btn-send-message is-ai-calling active"
              onClick={(e) => {
                e.stopPropagation();
                if (typeof onStartVoiceCall === 'function') {
                  onStartVoiceCall();
                }
              }}
              title="Mulai AI Calling (Panggilan Suara)"
              aria-label="Mulai AI Calling"
            >
              <AudioWaveform size={17} className="ai-calling-waveform-icon" />
            </button>
          )}
        </div>

        {/* Drag and Drop Active Overlay Banner */}
        {isDragging && (
          <div className="drag-drop-overlay">
            <ImageIcon size={24} className="drag-icon-pulse" />
            <span>Lepaskan berkas di sini untuk melampirkan</span>
          </div>
        )}
      </div>

      <div className="input-keyboard-hint">
        <span>Tekan <strong>Enter</strong> untuk mengirim, <strong>Shift + Enter</strong> untuk baris baru. Mendukung tempel (Ctrl+V) & seret berkas.</span>
      </div>
    </div>
  );
}
