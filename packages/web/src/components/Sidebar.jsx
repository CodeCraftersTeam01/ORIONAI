import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Plus,
  MessageSquare,
  Trash2,
  Settings,
  Volume2,
  VolumeX,
  X,
  ArrowLeft,
  Cpu,
  Sparkles,
  LayoutDashboard,
  Terminal,
  LogOut,
  Boxes,
  ArrowUpCircle,
  Server,
  Workflow,
  Clock,
  Radio,
  PanelLeft,
  Folder,
  FolderOpen,
  ChevronDown,
  ChevronRight,
  MoreVertical,
  Copy,
} from 'lucide-react';
import OrionLogo from './OrionLogo';

function isDefaultScratchPath(projectPath) {
  if (!projectPath || typeof projectPath !== 'string') return true;
  const trimmed = projectPath.trim();
  if (!trimmed) return true;
  return /[\\/]\.orion(?:[\\/]workspace|-workspace)\/?$/i.test(trimmed);
}

function getBasename(p) {
  const cleaned = String(p || '').replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned || 'Project';
}

function getSessionTimestampMs(s) {
  const raw = s?.updatedAt || s?.createdAt;
  if (!raw) return 0;
  if (typeof raw === 'number') return raw;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function formatCompactAge(rawTs) {
  if (!rawTs) return '';
  const ms = typeof rawTs === 'number' ? rawTs : new Date(rawTs).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
  return `${Math.floor(diffSec / 604800)}w`;
}

export default function Sidebar({
  currentView = 'dashboard',
  onNavigate,
  onOpenProviders,
  sessions,
  activeSessionId,
  hasUpdate = false,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onDeleteProject,
  onShowToast,
  onOpenSettings,
  soundEnabled,
  onToggleSound,
  isOpen,
  onCloseMobile,
  isCollapsed = false,
  onToggleCollapse,
  authUser,
  onLogout,
}) {
  const { projectGroups, generalSessions } = useMemo(() => {
    const groupsMap = new Map();
    const general = [];

    (sessions || []).forEach((s) => {
      if (!s) return;
      if (!isDefaultScratchPath(s.projectPath)) {
        const key = s.projectPath.replace(/[\\/]+$/, '');
        if (!groupsMap.has(key)) {
          groupsMap.set(key, {
            key,
            name: s.projectName || getBasename(key),
            latestMs: 0,
            sessions: [],
          });
        }
        const g = groupsMap.get(key);
        g.sessions.push(s);
        const ms = getSessionTimestampMs(s);
        if (ms > g.latestMs) g.latestMs = ms;
      } else {
        general.push(s);
      }
    });

    const sortedGroups = Array.from(groupsMap.values())
      .map((g) => ({
        ...g,
        sessions: [...g.sessions].sort((a, b) => getSessionTimestampMs(b) - getSessionTimestampMs(a)),
      }))
      .sort((a, b) => b.latestMs - a.latestMs);

    const sortedGeneral = [...general].sort((a, b) => getSessionTimestampMs(b) - getSessionTimestampMs(a));
    return { projectGroups: sortedGroups, generalSessions: sortedGeneral };
  }, [sessions]);

  const [expandedProjects, setExpandedProjects] = useState({});
  const [isConversationsExpanded, setIsConversationsExpanded] = useState(true);
  const [projectMenu, setProjectMenu] = useState(null); // { group, top, left }
  const projectMenuRef = useRef(null);

  useEffect(() => {
    if (!projectMenu) return;
    const handleOutside = (e) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target)) {
        setProjectMenu(null);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setProjectMenu(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [projectMenu]);

  const handleOpenProjectMenu = (e, group) => {
    e.stopPropagation();
    if (projectMenu?.group?.key === group.key) {
      setProjectMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuHeight = 128;
    const top = Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 12);
    const left = Math.min(rect.left, window.innerWidth - 208);
    setProjectMenu({ group, top, left });
  };

  const handleCopyProjectName = async (group) => {
    setProjectMenu(null);
    try {
      await navigator.clipboard.writeText(group.name);
      onShowToast?.(`Disalin: "${group.name}"`);
    } catch {
      onShowToast?.('Gagal menyalin nama project.');
    }
  };

  const handleRevealProject = async (group) => {
    setProjectMenu(null);
    try {
      const res = await fetch('/api/workspace/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: group.key }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        onShowToast?.(err?.message || 'Folder tidak ditemukan.');
      }
    } catch {
      onShowToast?.('Gagal membuka folder di Finder.');
    }
  };

  const handleDeleteProjectGroup = (group) => {
    setProjectMenu(null);
    onDeleteProject?.(
      group.key,
      group.name,
      group.sessions.map((s) => s.id)
    );
  };

  useEffect(() => {
    if (projectGroups.length === 0) return;
    setExpandedProjects((prev) => {
      const next = { ...prev };
      let changed = false;
      // Auto-expand the project containing the active session (or the most recent project on initial load)
      const activeGroup = projectGroups.find((g) => g.sessions.some((s) => s.id === activeSessionId));
      if (activeGroup && next[activeGroup.key] === undefined) {
        next[activeGroup.key] = true;
        changed = true;
      } else if (Object.keys(next).length === 0 && projectGroups[0]) {
        next[projectGroups[0].key] = true;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [projectGroups, activeSessionId]);

  const toggleProjectFolder = (key) => {
    setExpandedProjects((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const renderSessionRow = (session, nested = false) => {
    const age = formatCompactAge(session.updatedAt || session.createdAt);
    return (
      <div
        key={session.id}
        className={`ag-session-row ${nested ? 'is-nested' : ''} ${session.id === activeSessionId ? 'active' : ''}`}
        onClick={() => {
          onSelectSession(session.id);
          if (window.innerWidth < 821) onCloseMobile();
        }}
      >
        {!nested && <MessageSquare size={12} className="ag-session-icon" />}
        <span className="ag-session-title" title={session.title}>
          {session.title || 'Percakapan Tanpa Judul'}
        </span>
        {age && <span className="ag-session-age">{age}</span>}
        {sessions.length > 1 && (
          <button
            type="button"
            className="session-delete-btn"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteSession(session.id);
            }}
            title="Hapus obrolan"
            aria-label="Hapus obrolan"
          >
            <Trash2 size={11} />
          </button>
        )}
      </div>
    );
  };
  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside className={`chat-sidebar ${isOpen ? 'open' : ''} ${isCollapsed ? 'is-collapsed' : ''}`}>
        {/* Brand Header */}
        <div className="sidebar-brand">
          <div
            className="brand-header-left"
            onClick={() => onNavigate?.('dashboard')}
            style={{ cursor: 'pointer' }}
            title="Kembali ke Dashboard Utama"
          >
            <OrionLogo size="sm" showRings={false} />
            <div className="brand-text-block">
              <span className="brand-name">Orion Agent</span>
              <span className="brand-beta-badge">BETA</span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
            <button
              type="button"
              className={`sidebar-collapse-btn ${isCollapsed ? 'is-flipped' : ''}`}
              onClick={() => onToggleCollapse?.()}
              aria-expanded={!isCollapsed}
              title={isCollapsed ? 'Buka sidebar' : 'Tutup sidebar'}
              aria-label={isCollapsed ? 'Buka sidebar' : 'Tutup sidebar'}
            >
              <PanelLeft size={15} />
            </button>

            <button
              type="button"
              className="mobile-close-btn"
              onClick={onCloseMobile}
              aria-label="Tutup sidebar"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Content depending on currentView */}
        {currentView !== 'chat' ? (
          /* ================= DASHBOARD & GENERAL NAVIGATION MENU ================= */
          <div className="sidebar-nav-section animate-sidebar-nav">
            <div className="section-label">Navigasi</div>
            <nav className="sidebar-nav-menu">
              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'chat' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('chat');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <MessageSquare size={14} className="nav-item-icon" />
                <span className="nav-item-label">Chat</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'providers' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('providers');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Cpu size={14} className="nav-item-icon" />
                <span className="nav-item-label">Provider</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'models' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('models');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Sparkles size={14} className="nav-item-icon" />
                <span className="nav-item-label">Models</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'skills' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('skills');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Boxes size={14} className="nav-item-icon" />
                <span className="nav-item-label">Skills Hub</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'mcp' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('mcp');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Server size={14} className="nav-item-icon" />
                <span className="nav-item-label">MCP Server</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'channels' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('channels');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Radio size={14} className="nav-item-icon" />
                <span className="nav-item-label">Channels</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'jobs' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('jobs');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Workflow size={14} className="nav-item-icon" />
                <span className="nav-item-label">Job & Task</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'cron' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('cron');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Clock size={14} className="nav-item-icon" />
                <span className="nav-item-label">Cron Job AI</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'logs' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('logs');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Terminal size={14} className="nav-item-icon" />
                <span className="nav-item-label">Logs</span>
              </button>

              <button
                type="button"
                className={`sidebar-nav-item ${currentView === 'updates' ? 'active' : ''}`}
                onClick={() => {
                  onNavigate?.('updates');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <ArrowUpCircle size={14} className="nav-item-icon" />
                <span className="nav-item-label">Pembaruan</span>
                {hasUpdate && (
                  <span
                    className="ml-auto w-1.5 h-1.5 rounded-full bg-amber-400"
                    title="Pembaruan tersedia"
                  />
                )}
              </button>
            </nav>
          </div>
        ) : (
          /* ================= CHAT VIEW SIDEBAR ================= */
          <div className="sidebar-chat-mode-wrap animate-sidebar-chat">
            {/* Back to Dashboard Button (Di atas Chat Baru) */}
            <div className="sidebar-back-wrap">
              <button
                type="button"
                className="btn-back-dashboard"
                onClick={() => {
                  onNavigate?.('dashboard');
                  if (window.innerWidth < 768) onCloseMobile();
                }}
                title="Kembali ke Dashboard Utama"
              >
                <ArrowLeft size={13} className="back-arrow-icon" />
                <span>Kembali ke Dashboard</span>
              </button>
            </div>

            {/* New Chat Button */}
            <div className="sidebar-action-wrap">
              <button
                type="button"
                className="btn-new-chat"
                onClick={() => {
                  onNewSession();
                  if (window.innerWidth < 768) onCloseMobile();
                }}
              >
                <Plus size={13} />
                <span>Chat Baru</span>
              </button>
            </div>

            {/* Antigravity-Style Projects & Conversations List */}
            <div className="sidebar-history-section">
              {projectGroups.length > 0 && (
                <div className="ag-sidebar-group">
                  <div className="ag-sidebar-section-head">
                    <span>Projects</span>
                  </div>
                  <div className="ag-project-list">
                    {projectGroups.map((group) => {
                      const isOpenGroup = Boolean(expandedProjects[group.key]);
                      const isMenuOpen = projectMenu?.group?.key === group.key;
                      return (
                        <div key={group.key} className="ag-project-group">
                          <div className={`ag-project-row-wrap ${isMenuOpen ? 'is-menu-open' : ''}`}>
                            <button
                              type="button"
                              className={`ag-project-row ${isOpenGroup ? 'is-expanded' : ''}`}
                              onClick={() => toggleProjectFolder(group.key)}
                              title={group.key}
                            >
                              {isOpenGroup ? (
                                <FolderOpen size={13} className="ag-project-icon" />
                              ) : (
                                <Folder size={13} className="ag-project-icon" />
                              )}
                              <span className="ag-project-name">{group.name}</span>
                            </button>

                            <div className="ag-project-actions">
                              <button
                                type="button"
                                className={`ag-project-action-btn ${isMenuOpen ? 'is-active' : ''}`}
                                onClick={(e) => handleOpenProjectMenu(e, group)}
                                title="Opsi project"
                                aria-label={`Opsi project ${group.name}`}
                              >
                                <MoreVertical size={12} />
                              </button>
                              <button
                                type="button"
                                className="ag-project-action-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onNewSession({ path: group.key, name: group.name });
                                  if (window.innerWidth < 821) onCloseMobile();
                                }}
                                title={`Chat baru di ${group.name}`}
                                aria-label={`Chat baru di ${group.name}`}
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          </div>

                          {isOpenGroup && (
                            <div className="ag-project-sessions">
                              {group.sessions.map((s) => renderSessionRow(s, true))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="ag-sidebar-group">
                <div className="ag-sidebar-section-head">
                  <button
                    type="button"
                    className="ag-section-toggle-btn"
                    onClick={() => setIsConversationsExpanded((prev) => !prev)}
                  >
                    <span>Conversations</span>
                    {isConversationsExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  </button>
                  <button
                    type="button"
                    className="ag-section-add-btn"
                    onClick={() => {
                      onNewSession();
                      if (window.innerWidth < 821) onCloseMobile();
                    }}
                    title="Percakapan Baru"
                    aria-label="Percakapan Baru"
                  >
                    <Plus size={12} />
                  </button>
                </div>

                {isConversationsExpanded && (
                  <div className="sessions-scroll-list">
                    {generalSessions.length === 0 ? (
                      <div className="no-sessions-hint">Belum ada obrolan</div>
                    ) : (
                      generalSessions.map((session) => renderSessionRow(session, false))
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Footer with User Profile & Quick Actions */}
        <div className="sidebar-footer">
          <div
            className="sidebar-user-card"
            role="button"
            tabIndex={0}
            onClick={() => {
              onNavigate?.('settings');
              if (window.innerWidth < 768) onCloseMobile?.();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate?.('settings');
                if (window.innerWidth < 768) onCloseMobile?.();
              }
            }}
            title={`${authUser || 'Arjuna'}: Profil dan Pengaturan`}
          >
            <div className="sidebar-user-avatar">
              <span className="user-initials">
                {(authUser || 'Arjuna').charAt(0).toUpperCase()}
              </span>
              <span className="user-online-pip" title="Status: Online" />
            </div>

            <div className="sidebar-user-meta">
              <span className="sidebar-user-name">{authUser || 'Arjuna'}</span>
              <span className="sidebar-user-email">Pengelola Sistem</span>
            </div>
          </div>

          <div className="footer-actions-row">
            <button
              type="button"
              className={`footer-icon-btn ${soundEnabled ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSound();
              }}
              title={soundEnabled ? 'Audio Respon: Aktif' : 'Audio Respon: Senyap'}
              aria-label="Toggle Sound"
            >
              {soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </button>

            <button
              type="button"
              className={`footer-icon-btn ${currentView === 'logs' ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onNavigate?.('logs');
                if (window.innerWidth < 768) onCloseMobile?.();
              }}
              title="Log Sistem dan Gateway"
              aria-label="Logs"
            >
              <Terminal size={13} />
            </button>

            <button
              type="button"
              className={`footer-icon-btn ${currentView === 'settings' ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onNavigate?.('settings');
                if (window.innerWidth < 768) onCloseMobile?.();
              }}
              title="Pengaturan Aplikasi"
              aria-label="Settings"
            >
              <Settings size={13} />
            </button>

            {onLogout && (
              <button
                type="button"
                className="footer-icon-btn footer-logout-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onLogout();
                }}
                title="Keluar dari Akun"
                aria-label="Logout"
              >
                <LogOut size={13} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {projectMenu && (
        <div
          ref={projectMenuRef}
          className="ag-project-context-menu"
          style={{ top: `${projectMenu.top}px`, left: `${projectMenu.left}px` }}
          role="menu"
        >
          <button
            type="button"
            className="ag-project-menu-item"
            role="menuitem"
            onClick={() => handleCopyProjectName(projectMenu.group)}
          >
            <Copy size={13} />
            <span>Copy Project Name</span>
          </button>
          <button
            type="button"
            className="ag-project-menu-item"
            role="menuitem"
            onClick={() => handleRevealProject(projectMenu.group)}
          >
            <FolderOpen size={13} />
            <span>Reveal in Finder</span>
          </button>
          <div className="ag-project-menu-sep" />
          <button
            type="button"
            className="ag-project-menu-item is-danger"
            role="menuitem"
            onClick={() => handleDeleteProjectGroup(projectMenu.group)}
          >
            <Trash2 size={13} />
            <span>Delete Project</span>
          </button>
        </div>
      )}
    </>
  );
}
