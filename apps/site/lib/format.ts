export const credits = (n: number | string | null | undefined) =>
  n === null || n === undefined ? '-' : Number(n).toLocaleString('en-IN');

export function when(d: string | Date | null | undefined): string {
  if (!d) return '-';
  return new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
}

export function ago(d: string | Date | null | undefined): string {
  if (!d) return 'never';
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
