import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { Ctx } from '../App';
import { ErrorBox, Field, ViewOnlyNote, go } from '../ui';

type Kind = 'medication' | 'allergy' | 'condition' | 'insurance';
const KINDS: { id: Kind; label: string }[] = [
  { id: 'medication', label: 'Medication' }, { id: 'allergy', label: 'Allergy' },
  { id: 'condition', label: 'Condition' }, { id: 'insurance', label: 'Insurance' }
];

export function AddScreen({ ctx }: { ctx: Ctx }) {
  const [kind, setKind] = useState<Kind>('medication');
  const [f, setF] = useState<Record<string, string>>({});
  const [severe, setSevere] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function addItem(e: FormEvent) {
    e.preventDefault(); setError(null); setBusy('intake');
    const item =
      kind === 'medication' ? { kind, name: f.name, dose: f.dose, frequency: f.frequency } :
      kind === 'allergy' ? { kind, substance: f.substance, reaction: f.reaction, severe } :
      kind === 'condition' ? { kind, name: f.cname, since: f.since } :
      { kind, payer: f.payer, memberId: f.memberId };
    try {
      await api.post(`/api/profiles/${ctx.profileId}/intake`, { items: [item] });
      ctx.toast('Added to your record');
      setF({}); setSevere(false);
    } catch (err: any) { setError(err.message); } finally { setBusy(null); }
  }

  async function connect(sourceId: string, name: string) {
    setError(null); setBusy(sourceId);
    try {
      const r = await api.post<{ added: number }>(`/api/profiles/${ctx.profileId}/import`, { sourceId });
      ctx.toast(`${r.added} records imported from ${name}`);
    } catch (err: any) { setError(err.message); } finally { setBusy(null); }
  }

  async function upload(file: File) {
    setError(null); setBusy('upload');
    try {
      const bundle = JSON.parse(await file.text());
      const r = await api.post<{ added: number }>(`/api/profiles/${ctx.profileId}/import`, { sourceName: file.name, bundle });
      ctx.toast(`${r.added} records imported from ${file.name}`);
    } catch (err: any) { setError(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message); } finally { setBusy(null); }
  }

  if (ctx.profile.access === 'view') return <ViewOnlyNote name={ctx.profile.givenName} />;
  return (
    <>
      <ErrorBox error={error} />
      <form className="card" onSubmit={addItem}>
        <h2>Add it yourself</h2>
        <p className="muted small">Items you enter are labelled “patient-provided” so the clinic knows to confirm them.</p>
        <div className="seg" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }} role="group" aria-label="Type of item">
          {KINDS.map((k) => <button type="button" key={k.id} aria-pressed={kind === k.id} onClick={() => { setKind(k.id); setF({}); }}>{k.label}</button>)}
        </div>
        {kind === 'medication' && <>
          <Field label="Medication name"><input value={f.name ?? ''} onChange={set('name')} required placeholder="e.g. Lisinopril" /></Field>
          <div className="row" style={{ alignItems: 'start' }}>
            <Field label="Dose"><input value={f.dose ?? ''} onChange={set('dose')} placeholder="10 mg" /></Field>
            <Field label="How often"><input value={f.frequency ?? ''} onChange={set('frequency')} placeholder="Once a day" /></Field>
          </div>
        </>}
        {kind === 'allergy' && <>
          <Field label="Allergic to"><input value={f.substance ?? ''} onChange={set('substance')} required placeholder="e.g. Penicillin" /></Field>
          <Field label="Reaction"><input value={f.reaction ?? ''} onChange={set('reaction')} placeholder="Hives" /></Field>
          <label className="row small" style={{ justifyContent: 'start' }}><input type="checkbox" checked={severe} onChange={(e) => setSevere(e.target.checked)} /> Severe or life-threatening</label>
        </>}
        {kind === 'condition' && <>
          <Field label="Condition"><input value={f.cname ?? ''} onChange={set('cname')} required placeholder="e.g. Asthma" /></Field>
          <Field label="Since (year)"><input value={f.since ?? ''} onChange={set('since')} inputMode="numeric" placeholder="2019" /></Field>
        </>}
        {kind === 'insurance' && <>
          <Field label="Insurance company"><input value={f.payer ?? ''} onChange={set('payer')} required placeholder="e.g. SoonerCare" /></Field>
          <Field label="Member ID"><input value={f.memberId ?? ''} onChange={set('memberId')} /></Field>
        </>}
        <button className="btn btn-primary" disabled={busy === 'intake'}>Add to record</button>
      </form>

      <div className="card">
        <h2>Connect a provider</h2>
        <p className="muted small">In the real app this signs in to the provider's patient portal (SMART on FHIR) or a TEFCA network. These are fictional demo providers.</p>
        <div className="list">
          {ctx.meta.sources.map((s) => (
            <div key={s.id} className="item">
              <div className="row">
                <div><strong>{s.name}</strong><br /><span className="muted small">{s.ehr} · {s.description}</span></div>
                <button className="btn btn-ghost" style={{ padding: '8px 14px' }} disabled={!!busy} onClick={() => connect(s.id, s.name)}>{busy === s.id ? '…' : 'Import'}</button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Upload a FHIR file</h2>
        <p className="muted small">A FHIR R4 Bundle in JSON, such as an export from a patient portal.</p>
        <input type="file" accept=".json,application/json,application/fhir+json" disabled={busy === 'upload'} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      </div>

      <button className="btn btn-ghost" onClick={() => go('record')}>Done, view record</button>
    </>
  );
}
