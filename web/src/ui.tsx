import { cloneElement, isValidElement, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';

export const Star = ({ size = 40 }: { size?: number }) => (
  <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
    <rect width="64" height="64" rx="16" fill="#14213d" />
    <path d="M32 12l5.6 13.2 14.4 1.2-10.9 9.4 3.3 14L32 42.4 19.6 49.8l3.3-14L12 26.4l14.4-1.2z" fill="#e0625b" />
  </svg>
);

/** Hash routes like #/inbox/form/123 → { screen: 'inbox', params: ['form', '123'] }. */
export function useHashRoute() {
  const read = () => {
    const parts = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'home').split('/').filter(Boolean).map(decodeURIComponent);
    return { screen: parts[0] || 'home', params: parts.slice(1) };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
export const go = (route: string) => { location.hash = '/' + route; };

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <span className="switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </span>
  );
}

export function SourcePill({ kind, name }: { kind: string; name: string }) {
  return kind === 'patient'
    ? <span className="src"><span className="pill pill-warn">Patient-provided</span> {name}</span>
    : <span className="src"><span className="pill pill-good">Imported</span> {name}</span>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const control = isValidElement(children) ? cloneElement(children as ReactElement<{ id?: string }>, { id }) : children;
  return <div className="field"><label className="field-label" htmlFor={id}>{label}</label>{control}</div>;
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? <div className="error" role="alert">{error}</div> : null;
}

const ICONS: Record<string, string> = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  record: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm3 8h6m-6 4h6m-6 4h4',
  share: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2v2h-2zM18 14h2v2h-2z',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  inbox: 'M3 6h18v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 0l9 7 9-7'
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
);

export function Badge({ n, label }: { n: number; label?: string }) {
  if (!n) return null;
  return <span className="badge" aria-label={label ? `${n} ${label}` : undefined}>{n > 99 ? '99+' : n}</span>;
}

export function ViewOnlyNote({ name }: { name: string }) {
  return <div className="notice-muted">You have view-only access to {name}'s record. Ask them for full access to add information, share or sign forms.</div>;
}
