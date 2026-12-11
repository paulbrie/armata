/**
 * The panel's styles, adopted by its shadow root: the game's CSS can't reach in, ours can't leak out.
 *
 * It wears the game's own HUD (armata.game's `.hud-panel`, its menus and settings): the theme the game sets on
 * its root at run time (accent 115 219 255, text 230 245 255, dim 143 173 194, glass 5 15 23, a 5 px glow,
 * the system monospace), square edges, a thin accent border, glass with a blur, and two glowing corner
 * brackets; uppercase, letter-spaced labels; tabs with a diamond and a glowing underline. Copied as values,
 * not linked: the panel must look the same over any page.
 */
export const PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  --hud-font: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  --hud-accent: 115 219 255;
  --hud-text: 230 245 255;
  --hud-dim: 143 173 194;
  --hud-glass: 5 15 23;
  --hud-good: 140 242 158;
  --hud-bad: 255 115 102;
  --hud-warn: 255 204 102;
  --hud-glow: 5px;
  --hud-halo: 0 0 2px #000000f2, 0 0 5px #000000b3;
  /* the Battle tab's figures: the dataviz palette's dark steps, validated on the panel's glass (#08121a): ours and
     theirs (blue, red), and what a unit does (aqua, orange, violet: all pairs; holding is the neutral dim) */
  --viz-surface: #08121a;
  --viz-ours: #3987e5;
  --viz-theirs: #e66767;
  --viz-none: rgb(var(--hud-dim));
  --viz-moving: #199e70;
  --viz-engaging: #d95926;
  --viz-withdrawing: #9085e9;
  --viz-holding: rgb(var(--hud-dim));
  position: fixed; bottom: 16px; right: 16px; z-index: 2147483647;
  font: 11.5px/1.45 var(--hud-font); color: rgb(var(--hud-text)); letter-spacing: 0.02em;
}
.root.left { right: auto; left: 16px; }
/* #918: moved anywhere and resized (its place and size inline); the head drags it, the corner grip resizes it */
.root.dragging { user-select: none; -webkit-user-select: none; }
.header { cursor: grab; touch-action: none; }
.root.dragging .header { cursor: grabbing; }
.header button, .header select { cursor: pointer; }
.grip {
  position: absolute; right: 0; bottom: 0; width: 12px; height: 12px; z-index: 2; cursor: nwse-resize; touch-action: none;
  background: linear-gradient(135deg, transparent 0 55%, rgb(var(--hud-accent) / 0.55) 55% 62%, transparent 62% 72%, rgb(var(--hud-accent) / 0.55) 72% 79%, transparent 79%);
}
.grip:hover { background: linear-gradient(135deg, transparent 0 55%, rgb(var(--hud-accent)) 55% 62%, transparent 62% 72%, rgb(var(--hud-accent)) 72% 79%, transparent 79%); }
button, input, textarea, select { font: inherit; color: inherit; letter-spacing: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 1px solid rgb(var(--hud-accent)); outline-offset: 2px; }

/* scrollbars: a thin accent thumb on a transparent track */
* { scrollbar-width: thin; scrollbar-color: rgb(var(--hud-accent) / 0.35) transparent; }
@supports not (scrollbar-color: auto) {
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgb(var(--hud-accent) / 0.35); }
}

/* the game's .hud-panel: glass, a thin accent border, a soft glow, two corner brackets */
.panel, .pill {
  position: relative;
  background: linear-gradient(180deg, rgb(var(--hud-glass) / 0.9), rgb(var(--hud-glass) / 0.78));
  -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
  border: 1px solid rgb(var(--hud-accent) / 0.28);
  box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.18), inset 0 0 18px rgb(var(--hud-accent) / 0.05), 0 10px 30px rgb(0 0 0 / 0.45);
  border-radius: 0;
}
.panel::before, .panel::after, .pill::before, .pill::after {
  content: ""; position: absolute; width: 12px; height: 12px; pointer-events: none; z-index: 1;
  border: 0 solid rgb(var(--hud-accent) / 0.9); filter: drop-shadow(0 0 3px rgb(var(--hud-accent) / 0.8));
}
.panel::before, .pill::before { top: -1px; left: -1px; border-top-width: 2px; border-left-width: 2px; }
.panel::after, .pill::after { bottom: -1px; right: -1px; border-bottom-width: 2px; border-right-width: 2px; }
.panel { width: min(380px, calc(100vw - 32px)); max-height: min(620px, calc(100vh - 32px)); display: flex; flex-direction: column; }

/* head: the title as the game's page heads (accent, wide-spaced capitals), square icon buttons */
.header { display: flex; align-items: center; gap: 6px; margin: 0 12px; padding: 10px 0 9px; border-bottom: 1px solid rgb(var(--hud-accent) / 0.22); }
.title { font-weight: 700; font-size: 13px; letter-spacing: 0.26em; text-transform: uppercase; color: rgb(var(--hud-accent)); text-shadow: var(--hud-halo); }
.agent { min-width: 0; flex: 1; display: flex; align-items: center; gap: 6px; color: rgb(var(--hud-dim)); }
.agent-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: uppercase; letter-spacing: 0.08em; font-size: 10.5px; }
.agent select {
  appearance: none; min-width: 0; max-width: 100%; text-transform: uppercase; letter-spacing: 0.06em; font-size: 10.5px;
  color: rgb(var(--hud-text)); background-color: rgb(var(--hud-glass) / 0.6); border: 1px solid rgb(var(--hud-accent) / 0.32); border-radius: 0;
  padding: 3px 20px 3px 7px;
  background-image: linear-gradient(45deg, transparent 50%, rgb(var(--hud-accent)) 50%), linear-gradient(135deg, rgb(var(--hud-accent)) 50%, transparent 50%);
  background-position: calc(100% - 11px) 55%, calc(100% - 7px) 55%; background-size: 4px 4px; background-repeat: no-repeat;
}
.agent select option { background: rgb(var(--hud-glass)); }
.agent select:focus-visible { border-color: rgb(var(--hud-accent)); box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.5); outline: none; }
.dot { width: 7px; height: 7px; flex: none; transform: rotate(45deg); background: rgb(var(--hud-dim) / 0.6); }
.dot.playing { background: rgb(var(--hud-good)); box-shadow: 0 0 5px rgb(var(--hud-good)); }
.dot.seated { background: rgb(var(--hud-accent)); box-shadow: 0 0 5px rgb(var(--hud-accent)); }
.dot.waiting { background: rgb(var(--hud-warn)); }
.dot.error { background: rgb(var(--hud-bad)); box-shadow: 0 0 5px rgb(var(--hud-bad)); }
.icon {
  display: inline-grid; place-items: center; width: 24px; height: 24px; padding: 0; flex: none; font-size: 13px; line-height: 1;
  color: rgb(var(--hud-accent)); background: rgb(var(--hud-accent) / 0.05); border: 1px solid rgb(var(--hud-accent) / 0.4); border-radius: 0;
  transition: border-color 80ms, box-shadow 80ms;
}
.icon:hover { border-color: rgb(var(--hud-accent) / 0.85); box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.45); color: #fff; }

/* the latest decision */
.latest { margin: 0 12px; padding: 8px 0; border-bottom: 1px solid rgb(var(--hud-accent) / 0.22); }
.latest .meta, .orders .meta, .orders .summary, .line .meta, .general .count, .footer {
  color: rgb(var(--hud-dim)); font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; font-variant-numeric: tabular-nums;
}
.latest .rationale { margin-top: 3px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }

/* tabs: the game's menu tabs (a diamond, wide capitals, a glowing underline when selected); six fit the panel's width
   (a narrower window scrolls them). Never shrunk: scrolling sideways, the strip has no minimum height in the panel's
   column, and a long tab (the Orders of a whole battle) squeezed it to its diamonds (#909) */
.tabs { flex: none; display: flex; gap: 0; margin: 0 12px; padding-top: 6px; border-bottom: 1px solid rgb(var(--hud-accent) / 0.22); overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tab {
  position: relative; flex: none; padding: 7px 5px 7px 16px; border: 0; border-radius: 0; background: none;
  color: rgb(var(--hud-dim)); font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase;
}
.tab::before {
  content: ""; position: absolute; left: 6px; top: 50%; width: 5px; height: 5px; margin-top: -1px;
  border: 1px solid rgb(var(--hud-accent) / 0.6); transform: translateY(-50%) rotate(45deg);
}
.tab:hover { color: rgb(var(--hud-text)); }
.tab:hover::after { content: ""; position: absolute; left: 6px; right: 6px; bottom: -1px; height: 1px; background: rgb(var(--hud-accent) / 0.55); }
.tab[aria-selected="true"] {
  color: #fff; font-weight: 700; text-shadow: var(--hud-halo);
  background: linear-gradient(180deg, rgb(var(--hud-accent) / 0.04), rgb(var(--hud-accent) / 0.18));
}
.tab[aria-selected="true"]::before { background: rgb(var(--hud-accent)); border-color: rgb(var(--hud-accent)); box-shadow: 0 0 5px rgb(var(--hud-accent)); }
.tab[aria-selected="true"]::after { content: ""; position: absolute; left: 6px; right: 6px; bottom: -1px; height: 2px; background: rgb(var(--hud-accent)); box-shadow: 0 0 6px rgb(var(--hud-accent) / 0.8); }
.tab:focus-visible { outline-offset: -2px; }
.tabpanel { flex: 1; min-height: 0; display: flex; flex-direction: column; }

/* the chat */
.thread { flex: 1; min-height: 120px; overflow-y: auto; overscroll-behavior: contain; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.line { max-width: 88%; display: flex; flex-direction: column; gap: 2px; }
.line.user { align-self: flex-end; align-items: flex-end; }
.line.agent { align-self: flex-start; align-items: flex-start; }
.bubble { padding: 6px 9px; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 0; }
.user .bubble { background: rgb(var(--hud-accent) / 0.12); border: 1px solid rgb(var(--hud-accent) / 0.5); border-right-width: 2px; color: #fff; }
.agent .bubble { background: rgb(var(--hud-glass) / 0.6); border: 1px solid rgb(var(--hud-accent) / 0.2); border-left: 2px solid rgb(var(--hud-accent) / 0.8); }
.empty { color: rgb(var(--hud-dim)); display: flex; flex-direction: column; gap: 10px; border-left: 1px solid rgb(var(--hud-accent) / 0.45); padding-left: 10px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip, .footer button {
  border: 1px solid rgb(var(--hud-accent) / 0.32); background: rgb(var(--hud-accent) / 0.05); border-radius: 0;
  padding: 4px 9px; font-size: 10.5px; letter-spacing: 0.06em; color: rgb(var(--hud-text)); text-align: left;
  transition: border-color 80ms, box-shadow 80ms;
}
.chip:hover, .footer button:hover { border-color: rgb(var(--hud-accent) / 0.85); box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.45); }

/* fields and buttons: square, outlined, glowing on focus */
.composer { display: flex; gap: 6px; align-items: flex-end; margin: 0 12px; padding: 9px 0; border-top: 1px solid rgb(var(--hud-accent) / 0.22); }
.composer textarea, .general textarea, .form input {
  color: rgb(var(--hud-text)); background: rgb(var(--hud-glass) / 0.6); border: 1px solid rgb(var(--hud-accent) / 0.32); border-radius: 0; padding: 7px 9px;
}
.composer textarea { flex: 1; resize: none; min-height: 34px; max-height: 120px; }
.composer textarea:focus-visible, .general textarea:focus-visible, .form input:focus-visible {
  border-color: rgb(var(--hud-accent)); box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.5); outline: none;
}
::placeholder { color: rgb(var(--hud-dim) / 0.7); }
.primary {
  border: 1px solid rgb(var(--hud-accent) / 0.85); border-radius: 0; padding: 7px 14px; min-height: 34px;
  background: rgb(var(--hud-accent) / 0.14); color: #fff; font-weight: 700; font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase;
  text-shadow: var(--hud-halo); box-shadow: inset 0 0 8px rgb(var(--hud-accent) / 0.12); transition: border-color 80ms, box-shadow 80ms, background 80ms;
}
.primary:hover:not(:disabled) { background: rgb(var(--hud-accent) / 0.22); box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.45); }
.primary:disabled { opacity: 0.45; cursor: default; }
.error { color: rgb(var(--hud-bad)); margin: 0 12px; padding: 0 0 8px; font-size: 11px; }
.notice { color: rgb(var(--hud-warn)); margin: 6px 12px 0; padding: 2px 0 2px 10px; border-left: 1px solid rgb(var(--hud-warn) / 0.6); font-size: 11px; }
.form { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.form p { margin: 0; color: rgb(var(--hud-dim)); }
.form label { font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: rgb(var(--hud-dim)); }
.form input { font-size: 11px; }
.form .error { margin: 0; padding: 0; color: rgb(var(--hud-bad)); }
.form .saved { color: rgb(var(--hud-good)); font-size: 11px; }
a { color: rgb(var(--hud-accent)); text-decoration: none; border-bottom: 1px solid rgb(var(--hud-accent) / 0.4); }
a:hover { border-bottom-color: rgb(var(--hud-accent)); }

/* the orders */
.orders ol, .orders ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.orders ol { gap: 10px; }
.orders ul { gap: 2px; margin-top: 3px; }
.orders .summary { margin: 0; }
.orders .group { border-left: 1px solid rgb(var(--hud-accent) / 0.3); padding-left: 8px; }

/* #463: whose AIs are listed */
.scope { margin: 6px 12px 0; color: rgb(var(--hud-dim)); font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; }
.form .hint { color: rgb(var(--hud-dim)); font-size: 11px; }
/* #768: the Command tab, as /lite's Commander card: a time, then tagged lines and their reasons */
.thread.command { list-style: none; gap: 0; padding-top: 4px; }
.command .entry { display: flex; gap: 10px; padding: 7px 0; border-bottom: 1px solid rgb(var(--hud-accent) / 0.14); }
.command .entry:first-child { background: rgb(var(--hud-accent) / 0.05); }
.command .entry:last-child { border-bottom: 0; }
.command .time { width: 36px; flex: none; padding-top: 1px; color: rgb(var(--hud-dim)); font-size: 10.5px; font-variant-numeric: tabular-nums; }
.command .body { min-width: 0; flex: 1; }
.command ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; }
.command .note { display: flex; flex-direction: column; gap: 1px; overflow-wrap: anywhere; }
.command .because { color: rgb(var(--hud-dim)); font-size: 10.5px; }
.command details { margin-top: 4px; }
.command summary { cursor: pointer; color: rgb(var(--hud-dim)); font-size: 10.5px; letter-spacing: 0.1em; text-transform: uppercase; }
.command .prose { margin: 3px 0 0; white-space: pre-line; overflow-wrap: anywhere; }
.chip-tag {
  display: inline-block; margin-right: 6px; padding: 0 4px; font-size: 10px; letter-spacing: 0.06em; line-height: 1.5;
  --tag: var(--hud-accent); color: rgb(var(--tag)); background: rgb(var(--tag) / 0.14); border: 1px solid rgb(var(--tag) / 0.35);
}
.chip-tag.zone, .chip-tag.unsent { --tag: var(--hud-warn); }
.chip-tag.stance { --tag: 190 165 255; }
.chip-tag.buy, .chip-tag.admitted { --tag: var(--hud-good); }
.chip-tag.resell, .chip-tag.refused, .chip-tag.error { --tag: var(--hud-bad); }
.chip-tag.says { --tag: var(--hud-dim); }
.order { display: flex; gap: 6px; align-items: flex-start; overflow-wrap: anywhere; }
.order .mark { width: 12px; flex: none; text-align: center; font-weight: 700; }
.order.admitted .mark { color: rgb(var(--hud-good)); }
.order.refused .mark, .order .why { color: rgb(var(--hud-bad)); }
.order.refused:not(:has(.mark)) { color: rgb(var(--hud-bad)); }
.order.unsent { color: rgb(var(--hud-dim)); }
.order.unsent .mark { color: rgb(var(--hud-warn)); }
.order .units { display: block; color: rgb(var(--hud-dim)); font-size: 10.5px; }

/* army: the battle as it stands (money, zones, units, the enemy, orders) */
.army .summary { color: rgb(var(--hud-dim)); font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; font-variant-numeric: tabular-nums; }
.army .stale, .army .warn { color: rgb(var(--hud-warn)); }
.army section { display: flex; flex-direction: column; gap: 4px; }
.army h3 { margin: 0; font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: rgb(var(--hud-accent)); text-shadow: var(--hud-halo); }
.army .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 8px; margin: 0; }
.army .stats div { border-left: 1px solid rgb(var(--hud-accent) / 0.3); padding-left: 6px; min-width: 0; }
.army .stats dt { color: rgb(var(--hud-dim)); font-size: 9.5px; letter-spacing: 0.1em; text-transform: uppercase; }
.army .stats dd { margin: 0; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.army .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.army .row { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; border-left: 1px solid rgb(var(--hud-accent) / 0.25); padding-left: 6px; }
.army .row .name { font-weight: 700; }
.army .dim, .army .note { color: rgb(var(--hud-dim)); }
.army .note { margin: 0; font-size: 10.5px; overflow-wrap: anywhere; }
.army .zone.us { border-left-color: rgb(var(--hud-good)); }
.army .zone.them { border-left-color: rgb(var(--hud-bad)); }
.army .unit { flex-direction: column; align-items: stretch; }
.army .unit .head { display: flex; align-items: center; gap: 6px; }
.army .unit .head .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.army .unit .num { width: 34px; text-align: right; font-variant-numeric: tabular-nums; }
.army .bar { width: 64px; height: 5px; flex: none; background: rgb(var(--hud-accent) / 0.12); }
.army .bar span { display: block; height: 100%; }
.army .bar.good span { background: rgb(var(--hud-good)); }
.army .bar.warn span { background: rgb(var(--hud-warn)); }
.army .bar.bad span { background: rgb(var(--hud-bad)); }
.army .detail { display: flex; flex-wrap: wrap; gap: 0 6px; color: rgb(var(--hud-dim)); font-size: 10.5px; }
.army .detail .part + .part::before { content: "· "; color: rgb(var(--hud-dim) / 0.6); }
.army .lines { margin: 0; padding-left: 14px; font-size: 10.5px; }

/* the Battle tab's figures (plain SVG, as wide as the panel) */
.viz-figure { margin: 0; display: flex; flex-direction: column; gap: 4px; }
.viz-svg { display: block; width: 100%; height: auto; overflow: visible; font-family: var(--hud-font); }
.viz-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; color: rgb(var(--hud-dim)); font-size: 10px; }
.viz-legend > span { display: inline-flex; align-items: center; gap: 4px; }
.viz-readout { margin-left: auto; color: rgb(var(--hud-text)); font-variant-numeric: tabular-nums; }
.viz-field { fill: rgb(var(--hud-accent) / 0.03); stroke: rgb(var(--hud-accent) / 0.16); stroke-width: 1; }
.viz-route { stroke: var(--viz-ours); stroke-opacity: 0.4; stroke-width: 1; }
.viz-mark { stroke: var(--viz-surface); stroke-width: 1.5; paint-order: stroke; }
.viz-contested { fill: none; stroke: rgb(var(--hud-text)); stroke-width: 1; stroke-dasharray: 2 2; }
.viz-label, .viz-tick { fill: rgb(var(--hud-dim)); font-size: 9px; }
.viz-tick { font-variant-numeric: tabular-nums; }
.viz-text { fill: rgb(var(--hud-text)); font-size: 9.5px; font-variant-numeric: tabular-nums; }
.viz-grid { stroke: rgb(var(--hud-accent) / 0.1); stroke-width: 1; }
.viz-axis { stroke: rgb(var(--hud-accent) / 0.3); stroke-width: 1; }
.viz-line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.viz-link { fill: none; stroke: rgb(var(--hud-accent) / 0.25); stroke-width: 1; }
.viz-flow { fill: none; stroke: var(--viz-ours); stroke-opacity: 0.45; stroke-linecap: round; }
.viz-node { fill: rgb(var(--hud-glass) / 0.85); stroke: rgb(var(--hud-accent) / 0.3); stroke-width: 1; }
.viz-commander { fill: rgb(var(--hud-accent) / 0.12); stroke: rgb(var(--hud-accent)); stroke-width: 1.5; }
.viz-crown { fill: rgb(var(--hud-accent)); }
.viz .lines { color: rgb(var(--hud-dim)); }

/* general instructions */
.general label { font-weight: 700; color: rgb(var(--hud-accent)); }
.general textarea { resize: vertical; min-height: 96px; max-height: 260px; }
.general .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }

.footer { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin: 0 12px; padding: 7px 0 9px; border-top: 1px solid rgb(var(--hud-accent) / 0.22); }
.footer span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: none; letter-spacing: 0.04em; }
.footer button { padding: 3px 8px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.12em; }

/* folded: a small HUD plate */
.pill {
  display: flex; align-items: center; gap: 9px; padding: 9px 14px; color: rgb(var(--hud-text));
  font-size: 10.5px; letter-spacing: 0.16em; text-transform: uppercase; font-weight: 700;
}
.pill:hover { border-color: rgb(var(--hud-accent) / 0.85); box-shadow: 0 0 var(--hud-glow) rgb(var(--hud-accent) / 0.45), 0 10px 30px rgb(0 0 0 / 0.45); }
.badge {
  min-width: 18px; padding: 1px 5px; background: rgb(var(--hud-accent)); color: rgb(var(--hud-glass));
  font-size: 10px; letter-spacing: 0; text-align: center; box-shadow: 0 0 5px rgb(var(--hud-accent));
}
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (prefers-reduced-motion: no-preference) { .panel, .pill { transition: opacity 120ms ease; } }
`;
