import { env } from "@/lib/env";
import { redactCredentials } from "@/lib/armata/mask-ids";

const sensitive = /^(?:password(?:hash)?|(?:access|refresh|csrf|id)?token|authorization|(?:set)?cookie|(?:jwt|cron|client)?secret|databaseurl|smtpurl|lobby|armatalobbyurl|credential|xplayer|x?apikey|(?:armata)?session(?:id)?|armatacsrf)$/i;
const mask = "[REDACTED]";

export function redactText(text: string): string {
  return redactCredentials(text.replaceAll(env.ARMATA_LOBBY_URL, mask))
    .replace(/(?:postgres(?:ql)?|smtps?):\/\/[^\s"'<>]+|https?:\/\/[^\s"'<>/]*@[^\s"'<>]*/gi, mask)
    .replace(/\bbearer\s+[^\s"',;]+/gi, mask)
    .replace(/(?:\bak_|apk_|aop_|armata_ext_|alb_)[\w-]+|[\w-]{43,}/gi, mask)
    .replace(/[^\s<>"',;:@=]{1,128}@[^\s<>"',;:@]+/g, mask)
    .replace(/\b(?:set-cookie|cookie|authorization|password(?:hash)?|[\w-]{0,64}secret|(?:armata[_-]?)?(?:session(?:[_ -]?id)?|csrf)|[\w-]{0,64}token|x-player|credential|(?:x-)?api[_-]?key)\b["']?\s*[:=]\s*[^\r\n]*/gi, mask);
}

/** Apply before truncation and again on read, including arbitrary game summary fields. */
export function redactOps(value: unknown, depth = 0): unknown {
  if (depth > 16) return mask;
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactOps(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const field = redactText(key);
    if (typeof item !== "boolean" && (sensitive.test(key.replace(/[-_ ]/g, "")) || /token$|secret$|^armata_key$/i.test(key))) {
      return [field, mask];
    }
    if (key === "line" && typeof item === "string" && item.startsWith("{")) {
      try {
        return [field, JSON.stringify(redactOps(JSON.parse(item), depth + 1))];
      } catch {
        // Clipped lines still need the free-text pass.
      }
    }
    return [field, redactOps(item, depth + 1)];
  }));
}
