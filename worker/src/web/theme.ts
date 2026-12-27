import type { UserRow } from "../types";

export function esc(input: unknown): string {
  return String(input ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Garmin-inspired geometric Delta mark + wordmark.
 */
export function renderBrandMark(compact = false): string {
  return `<span class="gc-brand">
    <svg class="gc-delta" width="22" height="20" viewBox="0 0 24 22" fill="none" aria-hidden="true">
      <path d="M12 1.5L23 20.5H1L12 1.5Z" fill="#11A9ED"/>
    </svg>
    <span class="gc-brand-text">
      <span class="gc-brand-name">GARMIN</span>
      ${compact ? "" : '<span class="gc-brand-sub">CONNECT MCP</span>'}
    </span>
  </span>`;
}

export const ICONS = {
  home: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg>`,
  watch: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="6"/><polyline points="12 9 12 12 14 13.5"/><path d="M9.5 6.3 10.2 3h3.6l.7 3.3"/><path d="M14.5 17.7 13.8 21h-3.6l-.7-3.3"/></svg>`,
  sparkles: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/></svg>`,
  shield: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  users: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  link: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  sync: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
  history: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>`,
  logout: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  menu: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
  sunMoon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`,
  copy: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  heart: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
  activity: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
  moon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  bolt: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  key: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`,
  lock: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  check: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  bell: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`,
};

/**
 * Garmin Connect-style circular metric ring gauge.
 */
export function renderGaugeRing(
  value: number | null,
  max: number,
  color: string,
  displayText: string,
  subText = "",
): string {
  const r = 30;
  const c = 2 * Math.PI * r;
  const ratio = value != null && max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const dashOffset = c * (1 - ratio);

  return `<div class="gc-ring-wrap">
    <svg class="gc-ring" width="76" height="76" viewBox="0 0 76 76" aria-hidden="true">
      <circle class="gc-ring-track" cx="38" cy="38" r="${r}" stroke-width="6" fill="none"/>
      <circle cx="38" cy="38" r="${r}" stroke="${esc(color)}" stroke-width="6" fill="none"
        stroke-linecap="round"
        stroke-dasharray="${c.toFixed(2)}"
        stroke-dashoffset="${dashOffset.toFixed(2)}"
        transform="rotate(-90 38 38)"/>
    </svg>
    <div class="gc-ring-center">
      <div class="gc-ring-val">${esc(displayText)}</div>
      ${subText ? `<div class="gc-ring-sub">${esc(subText)}</div>` : ""}
    </div>
  </div>`;
}

export const GARMIN_DESIGN_SYSTEM_CSS = `
:root {
  /* Garmin Connect Web Light Theme (Classic Garmin Dark Sidebar + Clean Light Canvas) */
  --gc-bg: #F4F5F7;
  --gc-surface: #FFFFFF;
  --gc-surface-subtle: #F8F9FB;
  --gc-surface-hover: #F0F3F7;
  --gc-border: #E2E5EB;
  --gc-border-strong: #C9D0DA;
  --gc-text: #101010;
  --gc-text-secondary: #555B64;
  --gc-text-muted: #767E8A;

  /* Official Garmin Brand & Telemetry Palette */
  --gc-blue: #007CC3;
  --gc-blue-hover: #0066A2;
  --gc-blue-active: #005282;
  --gc-sky: #11A9ED;
  --gc-blue-soft: rgba(0, 124, 195, 0.10);
  --gc-sky-soft: rgba(17, 169, 237, 0.14);

  --gc-green: #1E9E49;
  --gc-green-soft: rgba(30, 158, 73, 0.12);
  --gc-orange: #E67E00;
  --gc-orange-soft: rgba(230, 126, 0, 0.13);
  --gc-red: #D32F2F;
  --gc-red-hover: #B71C1C;
  --gc-red-soft: rgba(211, 47, 47, 0.10);
  --gc-purple: #7E57C2;
  --gc-teal: #00A59E;
  --gc-heart: #E53935;

  /* Signature Garmin Dark Navigation Chrome */
  --gc-sidebar-bg: #101114;
  --gc-sidebar-surface: #1A1D22;
  --gc-sidebar-border: #252930;
  --gc-sidebar-text: #C5CBD4;
  --gc-sidebar-text-active: #FFFFFF;

  --gc-ring-track: #E6E9EF;
  --gc-shadow-sm: 0 1px 2px rgba(16, 17, 20, 0.05);
  --gc-shadow-md: 0 4px 14px rgba(16, 17, 20, 0.08);
  --gc-radius-sm: 4px;
  --gc-radius-md: 8px;
  --gc-radius-lg: 10px;
  --gc-font: "Open Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --gc-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
}

html[data-theme="dark"] {
  --gc-bg: #0D0E11;
  --gc-surface: #181A1F;
  --gc-surface-subtle: #20232A;
  --gc-surface-hover: #262A33;
  --gc-border: #2B303A;
  --gc-border-strong: #3C4352;
  --gc-text: #F2F4F8;
  --gc-text-secondary: #A9B1BD;
  --gc-text-muted: #7C8594;

  --gc-blue: #11A9ED;
  --gc-blue-hover: #33B8F3;
  --gc-blue-active: #0E8EC8;
  --gc-blue-soft: rgba(17, 169, 237, 0.16);

  --gc-green: #2EBD59;
  --gc-green-soft: rgba(46, 189, 89, 0.16);
  --gc-orange: #FFA726;
  --gc-orange-soft: rgba(255, 167, 38, 0.16);
  --gc-red: #EF5350;
  --gc-red-hover: #D32F2F;
  --gc-red-soft: rgba(239, 83, 80, 0.16);

  --gc-ring-track: #2B303A;
  --gc-shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.35);
  --gc-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.45);
}

*, *::before, *::after { box-sizing: border-box; }
html { font-size: 14px; scroll-behavior: smooth; }
body {
  margin: 0;
  font-family: var(--gc-font);
  background: var(--gc-bg);
  color: var(--gc-text);
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  min-height: 100vh;
}
a { color: var(--gc-blue); text-decoration: none; }
a:hover { text-decoration: underline; }
code, pre { font-family: var(--gc-mono); }
code {
  background: var(--gc-surface-subtle);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-sm);
  padding: 0.12rem 0.4rem;
  font-size: 0.88em;
  color: var(--gc-blue);
  word-break: break-all;
}

/* Brand Mark */
.gc-brand { display: inline-flex; align-items: center; gap: 0.65rem; user-select: none; }
.gc-delta { display: block; flex-shrink: 0; }
.gc-brand-text { display: flex; flex-direction: column; line-height: 1.05; }
.gc-brand-name {
  font-size: 1.05rem;
  font-weight: 800;
  letter-spacing: 0.18em;
  color: #FFFFFF;
}
.gc-brand-sub {
  font-size: 0.64rem;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: #8D96A5;
  margin-top: 2px;
}

/* ========= APP SHELL (GARMIN CONNECT WEB SIDEBAR + WORKSPACE) ========= */
.gc-app { display: flex; min-height: 100vh; }

.gc-sidebar {
  width: 244px;
  flex-shrink: 0;
  background: var(--gc-sidebar-bg);
  border-right: 1px solid var(--gc-sidebar-border);
  display: flex;
  flex-direction: column;
  position: sticky;
  top: 0;
  height: 100vh;
  z-index: 40;
}
.gc-sidebar-header {
  height: 60px;
  padding: 0 1.25rem;
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--gc-sidebar-border);
}
.gc-sidebar-header a:hover { text-decoration: none; }

.gc-nav {
  flex: 1;
  padding: 0.9rem 0;
  overflow-y: auto;
}
.gc-nav-group-title {
  padding: 0.65rem 1.25rem 0.35rem;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #6B7280;
}
.gc-nav-item {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  padding: 0.68rem 1.25rem;
  color: var(--gc-sidebar-text);
  font-size: 0.94rem;
  font-weight: 500;
  border-left: 3px solid transparent;
  transition: background 0.15s ease, color 0.15s ease;
}
.gc-nav-item:hover {
  background: var(--gc-sidebar-surface);
  color: #FFFFFF;
  text-decoration: none;
}
.gc-nav-item.active {
  background: var(--gc-sidebar-surface);
  color: var(--gc-sidebar-text-active);
  border-left-color: var(--gc-sky);
  font-weight: 600;
}
.gc-nav-item.active svg { color: var(--gc-sky); }

.gc-sidebar-footer {
  padding: 0.9rem 1.15rem;
  border-top: 1px solid var(--gc-sidebar-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}
.gc-user-mini {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-width: 0;
}
.gc-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: linear-gradient(135deg, #007CC3, #11A9ED);
  color: #FFFFFF;
  font-weight: 700;
  font-size: 0.88rem;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.gc-user-meta { min-width: 0; }
.gc-user-name {
  color: #FFFFFF;
  font-size: 0.88rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gc-user-sub {
  color: #8A93A2;
  font-size: 0.75rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.gc-main-col { flex: 1; min-width: 0; display: flex; flex-direction: column; }

.gc-topbar {
  height: 60px;
  background: var(--gc-surface);
  border-bottom: 1px solid var(--gc-border);
  padding: 0 1.75rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  position: sticky;
  top: 0;
  z-index: 30;
}
.gc-topbar-left { display: flex; align-items: center; gap: 0.85rem; min-width: 0; }
.gc-page-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--gc-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gc-topbar-right { display: flex; align-items: center; gap: 0.6rem; flex-shrink: 0; }

.gc-mobile-toggle {
  display: none;
  background: none;
  border: 1px solid var(--gc-border);
  color: var(--gc-text);
  border-radius: var(--gc-radius-sm);
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.gc-content {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 1.5rem 1.75rem 3.5rem;
}

/* ========= AUTH / SSO SHELL (MIRRORS SSO.GARMIN.COM) ========= */
.gc-auth-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--gc-bg);
}
.gc-auth-bar {
  height: 58px;
  background: #101114;
  border-bottom: 2px solid #11A9ED;
  padding: 0 1.5rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.gc-auth-bar a:hover { text-decoration: none; }
.gc-auth-center {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 2rem 1rem 3rem;
}
.gc-auth-card {
  width: 100%;
  max-width: 460px;
  background: var(--gc-surface);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-md);
  box-shadow: var(--gc-shadow-md);
  overflow: hidden;
}
.gc-auth-card-head {
  padding: 1.5rem 1.75rem 1.15rem;
  border-bottom: 1px solid var(--gc-border);
}
.gc-auth-card-head h1 {
  margin: 0 0 0.35rem;
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--gc-text);
}
.gc-auth-card-body { padding: 1.4rem 1.75rem 1.75rem; }
.gc-auth-footer {
  text-align: center;
  padding: 1rem;
  font-size: 0.78rem;
  color: var(--gc-text-muted);
}

/* ========= GARMIN CONNECT CARDS & TYPOGRAPHY ========= */
.gc-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  margin: 1.45rem 0 0.75rem;
}
.gc-section-head:first-child { margin-top: 0; }
.gc-section-kicker {
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--gc-text-muted);
}

.gc-card {
  background: var(--gc-surface);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-md);
  box-shadow: var(--gc-shadow-sm);
  margin-bottom: 1.15rem;
  overflow: hidden;
}
.gc-card-head {
  padding: 1rem 1.35rem;
  border-bottom: 1px solid var(--gc-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}
.gc-card-title {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 700;
  color: var(--gc-text);
  display: flex;
  align-items: center;
  gap: 0.55rem;
}
.gc-card-body { padding: 1.25rem 1.35rem; }
.gc-card-danger { border-color: rgba(211, 47, 47, 0.45); }
.gc-card-danger .gc-card-head { background: var(--gc-red-soft); border-bottom-color: rgba(211, 47, 47, 0.25); }

.gc-muted { color: var(--gc-text-secondary); font-size: 0.92rem; margin: 0 0 0.85rem; }
.gc-small { color: var(--gc-text-muted); font-size: 0.82rem; }

/* ========= METRIC TILES & AT A GLANCE GRID ========= */
.gc-grid-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1rem;
  margin-bottom: 1.15rem;
}
.gc-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}
.gc-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.15rem;
}

.gc-glance-card {
  background: var(--gc-surface);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-md);
  padding: 1.05rem 1.15rem;
  box-shadow: var(--gc-shadow-sm);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.7rem;
  border-top: 3px solid var(--accent, var(--gc-sky));
}
.gc-glance-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.gc-glance-label {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--gc-text-secondary);
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.gc-glance-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.gc-metric-num {
  font-size: 1.8rem;
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  color: var(--gc-text);
}
.gc-metric-unit {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--gc-text-muted);
  margin-left: 0.25rem;
}
.gc-metric-foot {
  font-size: 0.8rem;
  color: var(--gc-text-muted);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

/* Ring Gauge */
.gc-ring-wrap { position: relative; width: 76px; height: 76px; flex-shrink: 0; }
.gc-ring { display: block; }
.gc-ring-track { stroke: var(--gc-ring-track); }
.gc-ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.gc-ring-val {
  font-size: 1.15rem;
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  color: var(--gc-text);
}
.gc-ring-sub {
  font-size: 0.66rem;
  color: var(--gc-text-muted);
  font-weight: 600;
}

/* Compact KPI Strip */
.gc-kpi-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: var(--gc-surface);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-md);
  box-shadow: var(--gc-shadow-sm);
  margin-bottom: 1.15rem;
  overflow: hidden;
}
.gc-kpi-cell {
  padding: 0.95rem 1.2rem;
  border-right: 1px solid var(--gc-border);
}
.gc-kpi-cell:last-child { border-right: none; }
.gc-kpi-label { font-size: 0.76rem; font-weight: 600; color: var(--gc-text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
.gc-kpi-value { font-size: 1.45rem; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--gc-text); margin-top: 0.2rem; }
.gc-kpi-sub { font-size: 0.78rem; color: var(--gc-text-secondary); margin-top: 0.15rem; }

/* Activity Feed */
.gc-activity-list { display: flex; flex-direction: column; }
.gc-activity-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.85rem 1.35rem;
  border-bottom: 1px solid var(--gc-border);
}
.gc-activity-item:last-child { border-bottom: none; }
.gc-activity-item:hover { background: var(--gc-surface-subtle); }
.gc-activity-left { display: flex; align-items: center; gap: 0.85rem; min-width: 0; }
.gc-sport-dot {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--gc-sky-soft);
  color: var(--gc-blue);
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.gc-activity-name {
  font-weight: 600;
  color: var(--gc-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gc-activity-meta { font-size: 0.8rem; color: var(--gc-text-muted); }
.gc-activity-stats {
  display: flex;
  align-items: center;
  gap: 1.25rem;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.gc-activity-stat { text-align: right; }
.gc-activity-stat-v { font-weight: 700; font-size: 0.95rem; color: var(--gc-text); }
.gc-activity-stat-k { font-size: 0.72rem; color: var(--gc-text-muted); text-transform: uppercase; }

/* ========= MATERIAL / GARMIN FORM CONTROLS & BUTTONS ========= */
.gc-field { margin-bottom: 1rem; }
.gc-field:last-child { margin-bottom: 0; }
.gc-label {
  display: block;
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--gc-text-secondary);
  margin-bottom: 0.38rem;
}
.gc-input, .gc-select {
  width: 100%;
  height: 40px;
  padding: 0 0.8rem;
  font-family: inherit;
  font-size: 0.95rem;
  color: var(--gc-text);
  background: var(--gc-surface);
  border: 1px solid var(--gc-border-strong);
  border-radius: var(--gc-radius-sm);
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.gc-input:focus, .gc-select:focus {
  border-color: var(--gc-blue);
  box-shadow: 0 0 0 3px var(--gc-blue-soft);
}
.gc-input::placeholder { color: var(--gc-text-muted); }

.gc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  height: 38px;
  padding: 0 1.15rem;
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 600;
  border-radius: var(--gc-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
  text-decoration: none;
  white-space: nowrap;
}
.gc-btn:hover { text-decoration: none; }
.gc-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.gc-btn-sm { height: 32px; padding: 0 0.8rem; font-size: 0.82rem; }
.gc-btn-block { width: 100%; height: 42px; font-size: 0.95rem; }

.gc-btn-primary { background: var(--gc-blue); color: #FFFFFF; }
.gc-btn-primary:hover { background: var(--gc-blue-hover); color: #FFFFFF; }

.gc-btn-outlined {
  background: transparent;
  border-color: var(--gc-border-strong);
  color: var(--gc-text);
}
.gc-btn-outlined:hover { background: var(--gc-surface-hover); border-color: var(--gc-blue); color: var(--gc-blue); }

.gc-btn-ghost {
  background: transparent;
  color: var(--gc-text-secondary);
  padding: 0 0.65rem;
}
.gc-btn-ghost:hover { background: var(--gc-surface-hover); color: var(--gc-text); }

.gc-btn-danger { background: var(--gc-red); color: #FFFFFF; }
.gc-btn-danger:hover { background: var(--gc-red-hover); color: #FFFFFF; }

.gc-btn-danger-outline {
  background: transparent;
  border-color: rgba(211, 47, 47, 0.5);
  color: var(--gc-red);
}
.gc-btn-danger-outline:hover { background: var(--gc-red-soft); }

.gc-actions { display: flex; align-items: center; gap: 0.65rem; flex-wrap: wrap; }

/* ========= STATUS PILLS & ALERTS ========= */
.gc-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.16rem 0.6rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.gc-pill-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.gc-pill-ok { background: var(--gc-green-soft); color: var(--gc-green); }
.gc-pill-blue { background: var(--gc-blue-soft); color: var(--gc-blue); }
.gc-pill-warn { background: var(--gc-orange-soft); color: var(--gc-orange); }
.gc-pill-err { background: var(--gc-red-soft); color: var(--gc-red); }
.gc-pill-neutral { background: var(--gc-surface-subtle); color: var(--gc-text-secondary); border: 1px solid var(--gc-border); }

.gc-alert {
  border-radius: var(--gc-radius-sm);
  padding: 0.9rem 1.1rem;
  margin-bottom: 1.1rem;
  font-size: 0.9rem;
  border: 1px solid var(--gc-border);
  border-left: 4px solid var(--gc-blue);
  background: var(--gc-surface);
  box-shadow: var(--gc-shadow-sm);
}
.gc-alert-ok { border-left-color: var(--gc-green); background: var(--gc-green-soft); border-color: rgba(30, 158, 73, 0.25); }
.gc-alert-err { border-left-color: var(--gc-red); background: var(--gc-red-soft); border-color: rgba(211, 47, 47, 0.25); color: var(--gc-text); }
.gc-alert-warn { border-left-color: var(--gc-orange); background: var(--gc-orange-soft); border-color: rgba(230, 126, 0, 0.28); }
.gc-alert-info { border-left-color: var(--gc-blue); background: var(--gc-blue-soft); border-color: rgba(0, 124, 195, 0.25); }

/* Copyable Code Box */
.gc-copy-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  background: var(--gc-surface-subtle);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-sm);
  padding: 0.55rem 0.75rem;
  margin-top: 0.5rem;
}
.gc-copy-box code {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 0.86rem;
  user-select: all;
}

/* Data Tables (Garmin Connect Reports Style) */
.gc-table-wrap { width: 100%; overflow-x: auto; }
.gc-table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
.gc-table th {
  text-align: left;
  padding: 0.75rem 1rem;
  font-size: 0.74rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--gc-text-muted);
  background: var(--gc-surface-subtle);
  border-bottom: 1px solid var(--gc-border);
  white-space: nowrap;
}
.gc-table td {
  padding: 0.82rem 1rem;
  border-bottom: 1px solid var(--gc-border);
  vertical-align: middle;
}
.gc-table tbody tr:last-child td { border-bottom: none; }
.gc-table tbody tr:hover { background: var(--gc-surface-subtle); }

/* OAuth Consent Summary Box */
.gc-info-panel {
  background: var(--gc-surface-subtle);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-sm);
  padding: 0.95rem 1.05rem;
  margin-bottom: 1.15rem;
}
.gc-info-row {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--gc-border);
}
.gc-info-row:first-child { padding-top: 0; }
.gc-info-row:last-child { padding-bottom: 0; border-bottom: none; }
.gc-info-k { font-size: 0.74rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gc-text-muted); }

/* Stepper / Guide List */
.gc-steps { display: flex; flex-direction: column; gap: 0.9rem; }
.gc-step { display: flex; gap: 0.85rem; align-items: flex-start; }
.gc-step-num {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--gc-blue);
  color: #FFFFFF;
  font-size: 0.78rem;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 0.1rem;
}

/* Dot / Agent Prompt Builder */
.gc-event-card {
  background: var(--gc-surface-subtle);
  border: 1px solid var(--gc-border);
  border-radius: var(--gc-radius-sm);
  padding: 0.85rem 0.95rem;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}
.gc-event-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.gc-event-card-title {
  font-weight: 700;
  font-size: 0.92rem;
  color: var(--gc-text);
}
.gc-prompt-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-top: 1.1rem;
  margin-bottom: 0.65rem;
}
.gc-seg-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
}
.gc-seg-btn {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 0.8rem;
  font-family: inherit;
  font-size: 0.82rem;
  font-weight: 600;
  border-radius: 999px;
  border: 1px solid var(--gc-border-strong);
  background: var(--gc-surface);
  color: var(--gc-text-secondary);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.gc-seg-btn:hover {
  border-color: var(--gc-blue);
  color: var(--gc-blue);
}
.gc-seg-btn.active {
  background: var(--gc-blue);
  border-color: var(--gc-blue);
  color: #FFFFFF;
}
.gc-prompt-textarea {
  width: 100%;
  min-height: 340px;
  padding: 0.95rem 1.05rem;
  font-family: var(--gc-font);
  font-size: 0.9rem;
  line-height: 1.65;
  color: var(--gc-text);
  background: var(--gc-surface-subtle);
  border: 1px solid var(--gc-border-strong);
  border-radius: var(--gc-radius-sm);
  outline: none;
  resize: vertical;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.gc-prompt-textarea:focus {
  border-color: var(--gc-blue);
  box-shadow: 0 0 0 3px var(--gc-blue-soft);
  background: var(--gc-surface);
}

/* Mobile Backdrop & Responsive */
.gc-backdrop {
  display: none;
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  z-index: 35;
}
.gc-backdrop.open { display: block; }

@media (max-width: 980px) {
  .gc-grid-4, .gc-kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gc-kpi-cell:nth-child(2) { border-right: none; }
  .gc-kpi-cell:nth-child(1), .gc-kpi-cell:nth-child(2) { border-bottom: 1px solid var(--gc-border); }
  .gc-grid-3 { grid-template-columns: 1fr; }
  .gc-grid-2 { grid-template-columns: 1fr; }
}

@media (max-width: 780px) {
  .gc-sidebar {
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    transform: translateX(-100%);
    transition: transform 0.2s ease;
  }
  .gc-sidebar.open { transform: translateX(0); }
  .gc-mobile-toggle { display: inline-flex; }
  .gc-topbar { padding: 0 1rem; }
  .gc-content { padding: 1.1rem 1rem 3rem; }
  .gc-activity-stats { gap: 0.75rem; }
}

@media (max-width: 520px) {
  .gc-grid-4, .gc-kpi-strip { grid-template-columns: 1fr; }
  .gc-kpi-cell { border-right: none; border-bottom: 1px solid var(--gc-border); }
  .gc-kpi-cell:last-child { border-bottom: none; }
  .gc-activity-item { flex-direction: column; align-items: flex-start; }
  .gc-activity-stats { width: 100%; justify-content: flex-start; }
  .gc-activity-stat { text-align: left; }
}
`;

const THEME_INIT_SCRIPT = `<script>
(function(){
  try {
    var t = localStorage.getItem('gc_theme');
    if (t === 'dark' || t === 'light') {
      document.documentElement.setAttribute('data-theme', t);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  } catch (e) {}
})();
</script>`;

const UI_ENHANCE_SCRIPT = `<script>
(function(){
  document.addEventListener('click', function(e){
    var themeBtn = e.target.closest('[data-gc-theme-toggle]');
    if (themeBtn) {
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      var next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('gc_theme', next); } catch (err) {}
      return;
    }

    var menuBtn = e.target.closest('[data-gc-menu-toggle]');
    if (menuBtn) {
      var sb = document.getElementById('gc-sidebar');
      var bd = document.getElementById('gc-backdrop');
      if (sb) sb.classList.toggle('open');
      if (bd) bd.classList.toggle('open');
      return;
    }

    if (e.target.id === 'gc-backdrop' || e.target.closest('.gc-nav-item')) {
      var sb2 = document.getElementById('gc-sidebar');
      var bd2 = document.getElementById('gc-backdrop');
      if (sb2) sb2.classList.remove('open');
      if (bd2) bd2.classList.remove('open');
    }

    var presetBtn = e.target.closest('[data-prompt-preset]');
    if (presetBtn) {
      var presetId = presetBtn.getAttribute('data-prompt-preset');
      var dataEl = document.getElementById('dot-prompt-presets');
      var area = document.getElementById('dot-agent-prompt');
      var summaryEl = document.getElementById('dot-prompt-summary');
      if (dataEl && area && presetId) {
        try {
          var presets = JSON.parse(dataEl.textContent || '[]');
          var matched = presets.find(function(item){ return item.id === presetId; });
          if (matched) {
            area.value = matched.prompt;
            if (summaryEl) summaryEl.textContent = matched.summary || '';
            document.querySelectorAll('[data-prompt-preset]').forEach(function(btn){
              var active = btn.getAttribute('data-prompt-preset') === presetId;
              btn.classList.toggle('active', active);
              btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
          }
        } catch (err) {}
      }
      return;
    }

    var copyBtn = e.target.closest('[data-copy-text], [data-copy-target]');
    if (copyBtn) {
      var txt = '';
      var targetId = copyBtn.getAttribute('data-copy-target');
      if (targetId) {
        var targetEl = document.getElementById(targetId);
        if (targetEl) {
          txt = 'value' in targetEl ? String(targetEl.value || '') : String(targetEl.textContent || '');
        }
      } else {
        txt = copyBtn.getAttribute('data-copy-text') || '';
      }
      if (!txt) return;

      var markCopied = function(){
        if (!copyBtn.dataset.origHtml) {
          copyBtn.dataset.origHtml = copyBtn.innerHTML;
        }
        if (copyBtn._copyTimer) clearTimeout(copyBtn._copyTimer);
        copyBtn.textContent = '已复制';
        copyBtn._copyTimer = setTimeout(function(){
          if (copyBtn.dataset.origHtml) copyBtn.innerHTML = copyBtn.dataset.origHtml;
        }, 1600);
      };

      var fallbackCopy = function(){
        try {
          var tmp = document.createElement('textarea');
          tmp.value = txt;
          tmp.setAttribute('readonly', '');
          tmp.style.position = 'fixed';
          tmp.style.opacity = '0';
          document.body.appendChild(tmp);
          tmp.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(tmp);
          if (ok) markCopied();
        } catch (err) {}
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(markCopied).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }
    }
  });

  document.addEventListener('submit', function(e){
    var form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    var btn = form.querySelector('[data-loading-text]');
    if (btn && btn instanceof HTMLButtonElement) {
      btn.disabled = true;
      btn.textContent = btn.getAttribute('data-loading-text') || '处理中...';
    }
  });
})();
</script>`;

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#101114"/>
  <path d="M32 13L54 50H10L32 13Z" fill="#11A9ED"/>
</svg>`;

function renderHead(title: string): string {
  return `<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="theme-color" content="#101114" />
  <title>${esc(title)} · Garmin Connect MCP</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="shortcut icon" href="/favicon.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700;800&display=swap" rel="stylesheet" />
  ${THEME_INIT_SCRIPT}
  <style>${GARMIN_DESIGN_SYSTEM_CSS}</style>
</head>`;
}

export function renderAppShell(options: {
  title: string;
  pageHeading: string;
  activeNav: "portal" | "admin";
  user: UserRow;
  topbarActionsHtml?: string;
  bodyHtml: string;
}): Response {
  const { title, pageHeading, activeNav, user, topbarActionsHtml = "", bodyHtml } = options;
  const initials = (user.display_name || user.username || "U").trim().slice(0, 1).toUpperCase();
  const regionBadge = user.garmin_is_cn === 0 ? "Global" : "CN";

  const html = `<!doctype html>
<html lang="zh-CN">
${renderHead(title)}
<body>
  <div id="gc-backdrop" class="gc-backdrop"></div>
  <div class="gc-app">
    <aside id="gc-sidebar" class="gc-sidebar" aria-label="主导航">
      <div class="gc-sidebar-header">
        <a href="/portal">${renderBrandMark()}</a>
      </div>
      <nav class="gc-nav">
        <div class="gc-nav-group-title">运动与连接</div>
        <a class="gc-nav-item ${activeNav === "portal" ? "active" : ""}" href="/portal">
          ${ICONS.home}<span>今日概览</span>
        </a>
        <a class="gc-nav-item" href="/portal#garmin-link">
          ${ICONS.watch}<span>绑定 Garmin</span>
        </a>
        <a class="gc-nav-item" href="/portal#ai-connect">
          ${ICONS.sparkles}<span>接入 AI / MCP</span>
        </a>
        <a class="gc-nav-item" href="/portal#dot-prompt">
          ${ICONS.bell}<span>Dot 指令模板</span>
        </a>
        <a class="gc-nav-item" href="/portal#privacy">
          ${ICONS.shield}<span>数据与隐私</span>
        </a>
        ${
          user.role === "owner"
            ? `<div class="gc-nav-group-title" style="margin-top:.75rem">网关管理</div>
               <a class="gc-nav-item ${activeNav === "admin" ? "active" : ""}" href="/admin">
                 ${ICONS.link}<span>亲友邀请</span>
               </a>
               <a class="gc-nav-item" href="/admin#members">
                 ${ICONS.users}<span>成员管理</span>
               </a>`
            : ""
        }
      </nav>
      <div class="gc-sidebar-footer">
        <div class="gc-user-mini">
          <div class="gc-avatar" aria-hidden="true">${esc(initials)}</div>
          <div class="gc-user-meta">
            <div class="gc-user-name">${esc(user.display_name)}</div>
            <div class="gc-user-sub">${esc(user.username)} · ${regionBadge}</div>
          </div>
        </div>
        <form method="POST" action="/logout" style="margin:0">
          <button class="gc-btn gc-btn-ghost gc-btn-sm" type="submit" title="退出登录" style="color:#9AA3B2">
            ${ICONS.logout}
          </button>
        </form>
      </div>
    </aside>

    <div class="gc-main-col">
      <header class="gc-topbar">
        <div class="gc-topbar-left">
          <button class="gc-mobile-toggle" type="button" data-gc-menu-toggle aria-label="打开导航">
            ${ICONS.menu}
          </button>
          <h1 class="gc-page-title">${esc(pageHeading)}</h1>
        </div>
        <div class="gc-topbar-right">
          ${topbarActionsHtml}
          <button class="gc-btn gc-btn-outlined gc-btn-sm" type="button" data-gc-theme-toggle title="切换明暗主题">
            ${ICONS.sunMoon}<span>主题</span>
          </button>
        </div>
      </header>
      <main class="gc-content">
        ${bodyHtml}
      </main>
    </div>
  </div>
  ${UI_ENHANCE_SCRIPT}
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function renderAuthShell(options: {
  title: string;
  heading: string;
  subtitle?: string;
  bodyHtml: string;
  footerHtml?: string;
  status?: number;
  rightActionHtml?: string;
}): Response {
  const { title, heading, subtitle, bodyHtml, footerHtml, status = 200, rightActionHtml = "" } = options;

  const html = `<!doctype html>
<html lang="zh-CN">
${renderHead(title)}
<body>
  <div class="gc-auth-page">
    <header class="gc-auth-bar">
      <a href="/">${renderBrandMark()}</a>
      <div class="gc-actions">
        ${rightActionHtml}
        <button class="gc-btn gc-btn-ghost gc-btn-sm" type="button" data-gc-theme-toggle style="color:#C5CBD4" title="切换明暗主题">
          ${ICONS.sunMoon}<span>主题</span>
        </button>
      </div>
    </header>
    <main class="gc-auth-center">
      <section class="gc-auth-card">
        <div class="gc-auth-card-head">
          <h1>${esc(heading)}</h1>
          ${subtitle ? `<p class="gc-muted" style="margin:0">${subtitle}</p>` : ""}
        </div>
        <div class="gc-auth-card-body">
          ${bodyHtml}
        </div>
      </section>
    </main>
    <footer class="gc-auth-footer">
      ${footerHtml || "Garmin Connect MCP · 私有亲友共享运动健康网关 · AES-256-GCM 加密与多租户隔离"}
    </footer>
  </div>
  ${UI_ENHANCE_SCRIPT}
</body>
</html>`;

  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
