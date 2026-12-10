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

/** An SVG that is only a drawing: no script, no event handler, no link out. */
const plainSvg = (/** @type {string} */ svg) => svg.startsWith("<svg") && !/<script|<foreignObject|\son\w+\s*=|href\s*=\s*["']?(?!#)/i.test(svg);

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
