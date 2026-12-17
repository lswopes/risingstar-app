import { useMemo, useState, type ReactNode } from 'react';
import { categoryOf, noteText, sourceOf, summarize } from '../lib/fhir';
import { toHl7v2 } from '../lib/hl7';

const ORDER = ['Allergies', 'Medications', 'Conditions', 'Lab results', 'Vital signs', 'Immunizations', 'Procedures', 'Insurance', 'Visit summaries', 'Provider notes'];

export interface Entry { fullUrl?: string; resource: any }

export function download(name: string, type: string, body: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const patientName = (p: any) => (p ? `${p.name?.[0]?.given?.join(' ') ?? ''} ${p.name?.[0]?.family ?? ''}`.trim() : 'Unknown patient');

/** Splits a bundle into its Patient entry and the rest. */
export function splitBundle(bundles: any[]) {
  const all: Entry[] = bundles.flatMap((b) => b.entry ?? []);
  const patientEntry = all.find((e) => e.resource?.resourceType === 'Patient');
  return { patientEntry, entries: all.filter((e) => e.resource && e.resource.resourceType !== 'Patient') };
}

/**
 * Items grouped by category with source labels; staff accept or reject each, then export the
 * accepted ones. New items (since the clinic last pulled) are flagged and can be filtered.
 */
export function RecordReview({ patientEntry, entries, receiver, newUrls, onExported, extraActions }: {
  patientEntry?: Entry; entries: Entry[]; receiver: string; newUrls?: Set<string>;
  onExported?: () => void; extraActions?: ReactNode;
}) {
  const [decision, setDecision] = useState<Record<number, boolean>>(() => Object.fromEntries(entries.map((_, i) => [i, true])));
  const [onlyNew, setOnlyNew] = useState(!!newUrls?.size);
  const isNew = (e: Entry) => !!(e.fullUrl && newUrls?.has(e.fullUrl));

  const groups = useMemo(() => {
    const m = new Map<string, { e: Entry; i: number }[]>();
    entries.forEach((e, i) => {
      if (onlyNew && !isNew(e)) return;
      const c = categoryOf(e.resource); m.set(c, [...(m.get(c) ?? []), { e, i }]);
    });
    return [...m.entries()].sort((a, b) => (ORDER.indexOf(a[0]) + 99) % 99 - (ORDER.indexOf(b[0]) + 99) % 99);
  }, [entries, onlyNew, newUrls]);

  const chosen = entries.map((e, i) => ({ e, i })).filter(({ e, i }) => decision[i] && (!onlyNew || isNew(e))).map(({ e }) => e);
  const exportBundle = () => ({ resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(), entry: [patientEntry, ...chosen].filter(Boolean) });
  const exported = (fn: () => void) => { fn(); onExported?.(); };
  const newCount = entries.filter(isNew).length;

  return (
    <>
      {newUrls && (
        <div className="card no-print">
          <div className="row">
            <span>{newCount ? <><span className="pill pill-coral">{newCount} new</span> since your last download</> : 'Nothing new since your last download.'}</span>
            {newCount > 0 && (
              <div className="choice" role="group" aria-label="Which items to show">
                <button className="ok" aria-pressed={onlyNew} onClick={() => setOnlyNew(true)}>New only</button>
                <button className="ok" aria-pressed={!onlyNew} onClick={() => setOnlyNew(false)}>Everything</button>
              </div>
            )}
          </div>
        </div>
      )}

      {groups.map(([cat, items]) => (
        <div key={cat} className="card">
          <h2>{cat}</h2>
          <div>
            {items.map(({ e, i }) => {
              const s = summarize(e.resource); const src = sourceOf(e.resource);
              return (
                <div key={i} className={`desk-item${decision[i] ? '' : ' rejected'}`}>
                  <div>
                    <strong>{s.title}</strong>{s.detail && <span className="muted"> · {s.detail}</span>}{isNew(e) && <span className="pill pill-coral" style={{ marginLeft: 8 }}>New</span>}
                    <div className="src"><span className={`pill ${src.kind === 'patient-provided' ? 'pill-warn' : 'pill-good'}`}>{src.kind === 'patient-provided' ? 'Patient-provided' : 'Imported'}</span> {src.label}</div>
                    {e.resource.resourceType === 'DocumentReference' && noteText(e.resource) && (
                      <details className="note-details"><summary>Read {categoryOf(e.resource) === 'Provider notes' ? 'note' : 'summary'}</summary><div className="note-text">{noteText(e.resource)}</div></details>
                    )}
                  </div>
                  <div className="choice no-print" role="group" aria-label={`Decision for ${s.title}`}>
                    <button className="ok" aria-pressed={!!decision[i]} onClick={() => setDecision({ ...decision, [i]: true })}>Accept</button>
                    <button className="no" aria-pressed={!decision[i]} onClick={() => setDecision({ ...decision, [i]: false })}>Reject</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {!groups.length && <div className="card"><p className="muted">No items to show.</p></div>}

      <div className="card no-print">
        <h2>Send to your EHR</h2>
        <p className="muted small">{chosen.length} item{chosen.length === 1 ? '' : 's'} accepted{onlyNew ? ' (new items only)' : ''}. In a pilot, RisingStar delivers these straight into your EHR in the format it accepts. Here you can download them.</p>
        <div className="actions">
          <button className="btn btn-primary" onClick={() => exported(() => download('risingstar-accepted.fhir.json', 'application/fhir+json', JSON.stringify(exportBundle(), null, 2)))}>Download FHIR R4</button>
          <button className="btn btn-ghost" onClick={() => exported(() => download('risingstar-accepted.hl7', 'text/plain', toHl7v2(patientEntry?.resource, chosen.map((e) => e.resource), receiver)))}>Download HL7 v2 (preview)</button>
          <button className="btn btn-ghost" onClick={() => window.print()}>Print summary</button>
          {extraActions}
        </div>
      </div>
    </>
  );
}
