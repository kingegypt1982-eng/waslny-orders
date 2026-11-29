/**
 * Railway/`.env` values sometimes arrive wrapped in matching quotes. `.trim()`
 * alone keeps those quotes, which silently turns `ors` into `"ors"` and sends
 * a quoted API key in the Authorization header. Normalise once, centrally.
 */
export function routingEnv(name: string, fallback = ''): string {
  const raw = process.env[name];
  if (typeof raw !== 'string') return fallback;
  let value = raw.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      value = value.slice(1, -1).trim();
    }
  }
  return value;
}
