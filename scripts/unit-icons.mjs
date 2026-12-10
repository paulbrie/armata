/**
 * Armata's unit icons, as its site ships them (a script of its own: each icon an SVG in a template string, and a table
 * from "…/assets/icons/units/<unit key>.svg" to it), read without running that script: the battle replay's units overlay
 * shows them (`npm run armata:fetch` writes them to public/armata-icons/units/<unit key>.svg, gitignored).
 * Third-party artwork: fetched from the site, never committed.
 */

/**
 * The icons script's path on the site (`assets/icons-<hash>.js`), named by its main script; null: not found.
 * @param {string} mainScript
 * @returns {string | null}
 */
export function iconsScriptOf(mainScript) {
  return /assets\/icons-[\w-]+\.js/.exec(mainScript)?.[0] ?? null;
}

/**
 * The site's main script (`/assets/index-<hash>.js`), named by its page; null: not found.
 * @param {string} page
 * @returns {string | null}
 */
export function mainScriptOf(page) {
  return /\/assets\/index-[\w-]+\.js/.exec(page)?.[0] ?? null;
}

/** A unit key as the battle names its kinds (`us_m1e3_abrams`): letters, digits and underscores. */
const KEY = /^[a-z0-9_]+$/;

/** the elements and attributes a plain drawing is made of (anything else, an icon is refused: an allowlist) */
const ELEMENTS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "title", "desc"]);
const ATTRIBUTES = new Set([
  "xmlns", "viewBox", "width", "height", "fill", "fill-rule", "fill-opacity", "clip-rule", "stroke", "stroke-width", "stroke-linecap",
  "stroke-linejoin", "stroke-opacity", "opacity", "transform", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "points",
]);

/** a tag, read whole: its name, then `name="value"` attributes (double-quoted, no < or > inside), then > or /> */
const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[A-Za-z][\w:-]*\s*=\s*"[^"<>]*")*)\s*(\/?)>/y;
const ATTRIBUTE = /([A-Za-z][\w:-]*)\s*=\s*"[^"<>]*"/g;

/**
 * An SVG that is only a drawing: read from end to end as tags and nothing else (whitespace between them), each tag
 * whole, its element and attributes all from the allowlists. No script, handler, link, animation or foreign content
 * (whatever its prefix), no comment, CDATA, text or processing instruction: anything the reading can't account for
 * refuses the icon.
 */
const plainSvg = (/** @type {string} */ svg) => {
  if (!svg.startsWith("<svg")) return false;
  let at = 0;
  while (at < svg.length) {
    const space = /\s*/y;
    space.lastIndex = at;
    space.exec(svg);
    at = space.lastIndex;
    if (at >= svg.length) break;
    TAG.lastIndex = at;
    const tag = TAG.exec(svg);
    if (!tag) return false;
    if (!ELEMENTS.has(tag[2])) return false;
    for (const [, name] of tag[3].matchAll(ATTRIBUTE)) if (!ATTRIBUTES.has(name)) return false;
    at = TAG.lastIndex;
  }
  return true;
};

/**
 * The unit icons in the icons script: `{ "<unit key>": "<svg …>" }`. Each icon is a template string bound to a short
 * name (`t=\`<svg …>\``), and the table maps each file to its name; an icon that isn't a plain drawing is left out.
 * @param {string} script
 * @returns {Record<string, string>}
 */
export function unitIconsOf(script) {
  /** @type {Map<string, string>} */
  const svgs = new Map();
  for (const match of script.matchAll(/([A-Za-z_$][\w$]*)=`(<svg[^`]*?<\/svg>)\s*`/g)) svgs.set(match[1], match[2]);
  /** @type {Record<string, string>} */
  const icons = {};
  for (const match of script.matchAll(/"(?:\.\.\/)*assets\/icons\/units\/([^"/]+)\.svg":([A-Za-z_$][\w$]*)/g)) {
    const [, key, name] = match;
    const svg = svgs.get(name);
    if (KEY.test(key) && svg && plainSvg(svg)) icons[key] = svg;
  }
  return icons;
}
