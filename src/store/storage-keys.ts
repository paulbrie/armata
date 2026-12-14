/**
 * Keys of what pages keep in the visitor's browser, apart from the modules that write them so a page can read another's
 * without loading it (#945: the home page reads the rule sets Training keeps, not Training's workers).
 */

/** Training's networks, settings and chart (`actions/lite.ts`: a `LiteSave`) */
export const LITE_STORAGE_KEY = "armata_lite";
