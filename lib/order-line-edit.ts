/**
 * Chat text for editing a bill line. These go through the existing mid-order
 * edit path (mergeFollowUp: "N name" sets qty, 0 or "remove name" drops the line).
 */

export function qtyEditText(name: string, qty: number): string | null {
  const label = name.trim();
  if (!label || !Number.isFinite(qty)) return null;
  const whole = Math.floor(qty);
  if (whole < 0 || whole > 999) return null;
  return whole === 0 ? `remove ${label}` : `${whole} ${label}`;
}

export function removeLineText(name: string): string | null {
  const label = name.trim();
  return label ? `remove ${label}` : null;
}
