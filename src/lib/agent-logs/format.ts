/** #448: a log line's data as the agent's page shows it: `key=value` pairs, strings bare, the rest as JSON, each cut short. */
export const MAX_VALUE_CHARS = 200;

export function formatLogData(data: Record<string, unknown>): { key: string; value: string }[] {
  return Object.entries(data)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
      return { key, value: text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text };
    });
}
