export const initials = (given: string, family: string) => ((given[0] || '') + (family[0] || '')).toUpperCase() || '?';

export function when(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function timeLeft(iso: string, now = Date.now()) {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return 'Expired';
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3), s = Math.floor((ms % 60e3) / 1e3);
  if (h >= 48) return `${Math.floor(h / 24)} days left`;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} left`;
}

export const relationshipLabel: Record<string, string> = {
  self: 'You', child: 'Your child', parent: 'Your parent', spouse: 'Your spouse', other: 'Someone you care for'
};
