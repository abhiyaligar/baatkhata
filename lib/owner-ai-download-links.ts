/** Finds signed download links in an Owner AI reply so the chat can show them as links. Client-safe (no server imports). */
const DOWNLOAD_LINK_RE = /\/api\/owner\/connectors\/download\?token=[A-Za-z0-9_.-]+/g;

export function splitDownloadLinks(text: string): Array<{ text: string; href?: string }> {
  const parts: Array<{ text: string; href?: string }> = [];
  let last = 0;
  for (const match of text.matchAll(DOWNLOAD_LINK_RE)) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ text: "Download file", href: match[0] });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
