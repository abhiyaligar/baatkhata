export const PRODUCTION_SITE_URL = "https://baatkhata.onrender.com";

/** Public origin: NEXT_PUBLIC_SITE_URL, then RENDER_EXTERNAL_URL, then the production URL. Null when none parses. */
export function envSiteUrl(): URL | null {
  for (const raw of [process.env.NEXT_PUBLIC_SITE_URL, process.env.RENDER_EXTERNAL_URL]) {
    const value = raw?.trim();
    if (!value) continue;
    try {
      return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/** Public base URL without a trailing slash, used for webhook registration. */
export function publicBaseUrl(): string {
  return (envSiteUrl()?.origin ?? PRODUCTION_SITE_URL).replace(/\/+$/, "");
}
