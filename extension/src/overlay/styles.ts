/** The panel's styles, adopted by its shadow root: the game's CSS can't reach in, ours can't leak out. */
export const PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.root { position: fixed; bottom: 16px; right: 16px; z-index: 2147483647; font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #e6e6e6; }
.root.left { right: auto; left: 16px; }
button, input, textarea, select { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid #7cb7ff; outline-offset: 1px; }
.panel { width: min(360px, calc(100vw - 32px)); max-height: min(600px, calc(100vh - 32px)); display: flex; flex-direction: column; background: rgb(21 23 28 / 0.95); border: 1px solid #343944; border-radius: 12px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.45); backdrop-filter: blur(6px); overflow: hidden; }
.header { display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 12px; border-bottom: 1px solid #2c3038; }
.title { font-weight: 600; letter-spacing: 0.01em; }
.agent { min-width: 0; flex: 1; display: flex; align-items: center; gap: 6px; color: #aab1bd; }
.agent select { min-width: 0; max-width: 100%; background: #1d2027; border: 1px solid #343944; border-radius: 6px; padding: 2px 4px; }
.agent-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: #6b7280; }
.dot.playing { background: #34d399; } .dot.seated { background: #60a5fa; } .dot.waiting { background: #fbbf24; } .dot.error { background: #f87171; }
.icon { display: inline-grid; place-items: center; width: 26px; height: 26px; border: 0; border-radius: 6px; background: transparent; color: #aab1bd; font-size: 15px; line-height: 1; }
.icon:hover { background: #2a2e37; color: #fff; }
.latest { padding: 8px 12px; border-bottom: 1px solid #2c3038; background: #191c22; }
.latest .meta { color: #8b93a1; font-size: 12px; }
.latest .rationale { margin-top: 2px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.thread { flex: 1; min-height: 120px; overflow-y: auto; overscroll-behavior: contain; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.line { max-width: 85%; display: flex; flex-direction: column; gap: 2px; }
.line.user { align-self: flex-end; align-items: flex-end; }
.line.agent { align-self: flex-start; }
.bubble { padding: 6px 10px; border-radius: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.user .bubble { background: #2f5fb3; color: #fff; border-bottom-right-radius: 4px; }
.agent .bubble { background: #262a33; border-bottom-left-radius: 4px; }
.line .meta { font-size: 11px; color: #8b93a1; }
.empty { color: #aab1bd; display: flex; flex-direction: column; gap: 8px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { border: 1px solid #3a404c; background: #1d2027; border-radius: 999px; padding: 3px 10px; font-size: 12px; }
.chip:hover { border-color: #7cb7ff; }
.composer { display: flex; gap: 6px; align-items: flex-end; padding: 8px; border-top: 1px solid #2c3038; }
.composer textarea { flex: 1; resize: none; min-height: 36px; max-height: 120px; padding: 7px 10px; border-radius: 8px; border: 1px solid #343944; background: #111318; }
.primary { border: 0; border-radius: 8px; padding: 8px 12px; background: #3b82f6; color: #fff; font-weight: 600; }
.primary:disabled { opacity: 0.5; cursor: default; }
.error { color: #fca5a5; padding: 0 12px 8px; font-size: 12px; }
.notice { color: #fcd34d; padding: 6px 12px; font-size: 12px; border-bottom: 1px solid #2c3038; }
.form { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.form p { margin: 0; color: #aab1bd; }
.form input { padding: 7px 10px; border-radius: 8px; border: 1px solid #343944; background: #111318; font-family: ui-monospace, monospace; font-size: 12px; }
a { color: #7cb7ff; }
.footer { display: flex; justify-content: space-between; gap: 8px; padding: 6px 12px; border-top: 1px solid #2c3038; color: #8b93a1; font-size: 11px; }
.footer button { border: 0; background: none; color: #7cb7ff; padding: 0; font-size: 11px; }
.pill { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 999px; border: 1px solid #343944; background: rgb(21 23 28 / 0.95); box-shadow: 0 6px 20px rgb(0 0 0 / 0.4); }
.badge { min-width: 18px; padding: 0 5px; border-radius: 999px; background: #3b82f6; color: #fff; font-size: 11px; text-align: center; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (prefers-reduced-motion: no-preference) { .panel, .pill { transition: opacity 120ms ease; } }
`;
