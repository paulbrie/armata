/** #772, #931: the sides played by a script of ours (`script.ts`: each a doctrine), by name: a pool's entries, a job's `rivalScript`. */
export const LITE_SCRIPTS = ["sentinel", "phalanx", "battery", "column"] as const;
export type LiteScript = (typeof LITE_SCRIPTS)[number];
export const isLiteScript = (entry: string): entry is LiteScript => (LITE_SCRIPTS as readonly string[]).includes(entry);

/** #945, deterministic experts a side's units of a kind may play by (`experts.ts`), by name: a setting's `experts`. */
export const LITE_EXPERTS = ["apache"] as const;
export type LiteExpert = (typeof LITE_EXPERTS)[number];
