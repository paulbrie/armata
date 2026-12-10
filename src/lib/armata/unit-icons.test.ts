import { describe, expect, it } from "vitest";
import { iconsScriptOf, mainScriptOf, unitIconsOf } from "../../../scripts/unit-icons.mjs";

/** The shape of Armata's icons script: template strings bound to short names, a table of files to them. */
const SCRIPT = [
  'import{t as e}from"./jsx-runtime-BWRPWl8p.js";var t=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 8"><path d="M8 4z"/></svg>\n`,',
  'n=`<svg viewBox="0 0 162 50" fill="currentColor"><path d="M24.5 48.7L107.5 48.8z"/></svg>\n`,',
  'r=`<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>`,',
  'o=`<svg viewBox="0 0 10 10" onload="x()"><path d="M0 0z"/></svg>`,',
  // past a denylist: a prefixed script, an animated link, a comment
  'p=`<svg viewBox="0 0 10 10"><x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script></svg>`,',
  'q=`<svg viewBox="0 0 10 10"><a><set attributeName="href" to="javascript:alert(1)"/><path d="M0 0z"/></a></svg>`,',
  's=`<svg viewBox="0 0 10 10"><!-- --><path d="M0 0z"/></svg>`,',
  // a ">" inside a quoted value, to hide the attributes after it; text between tags
  'u=`<svg viewBox="0 0 10 10" fill=">" onload="alert(1)"><path d="M0 0z"/></svg>`,',
  'w=`<svg viewBox="0 0 10 10">alert<path d="M0 0z"/></svg>`,',
  'ci=Object.assign({"../../../../assets/icons/hud/eye.svg":t,"../../../../assets/icons/units/us_m1e3_abrams.svg":n,',
  '"../../../../assets/icons/units/bad.svg":r,"../../../../assets/icons/units/worse.svg":o,"../../../../assets/icons/units/../x.svg":n,',
  '"../../../../assets/icons/units/prefixed.svg":p,"../../../../assets/icons/units/animated.svg":q,"../../../../assets/icons/units/commented.svg":s,',
  '"../../../../assets/icons/units/hidden.svg":u,"../../../../assets/icons/units/texted.svg":w});',
].join("");

describe("Armata's unit icons, read from its site's script", () => {
  it("finds the main script in the page, and the icons script in it", () => {
    expect(mainScriptOf('<script type="module" crossorigin src="/assets/index-CEGtXmGS.js"></script>')).toBe("/assets/index-CEGtXmGS.js");
    expect(iconsScriptOf('import("./x.js");const m=["assets/AppShell-D5RuLKUi.js","assets/icons-CfbjLrVI.js"]')).toBe("assets/icons-CfbjLrVI.js");
    expect(mainScriptOf("<html></html>")).toBeNull();
    expect(iconsScriptOf("nothing here")).toBeNull();
  });

  it("keeps each unit's icon by its key, and only plain drawings (allowlisted elements and attributes, no odd key)", () => {
    const icons = unitIconsOf(SCRIPT);
    expect(Object.keys(icons)).toEqual(["us_m1e3_abrams"]);
    expect(icons.us_m1e3_abrams).toMatch(/^<svg viewBox="0 0 162 50" fill="currentColor">.*<\/svg>$/);
  });
});
