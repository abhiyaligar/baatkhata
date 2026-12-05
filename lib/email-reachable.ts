const RESERVED_EMAIL_TLDS = new Set(["invalid", "test", "example", "localhost"]);
const RESERVED_EMAIL_DOMAINS = new Set(["example.com", "example.org", "example.net"]);

/** True for a well-formed address whose domain can actually receive mail (not .invalid/.test/.example/.localhost or example.com/org/net). */
export function isReachableEmail(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const email = value.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 1 || email.includes(" ")) return false;
  const domain = email.slice(at + 1);
  if (!domain.includes(".") || domain.startsWith(".") || domain.endsWith(".")) return false;
  if (RESERVED_EMAIL_DOMAINS.has(domain) || [...RESERVED_EMAIL_DOMAINS].some((d) => domain.endsWith(`.${d}`))) return false;
  return !RESERVED_EMAIL_TLDS.has(domain.split(".").pop()!);
}
