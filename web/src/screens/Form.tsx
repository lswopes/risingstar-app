import { useEffect, useState, type FormEvent } from 'react';
import { api, type FormDetail } from '../api';
import type { Ctx } from '../App';
import { ErrorBox, Field, go } from '../ui';
import { canEdit, when } from '../lib/format';

export function FormScreen({ ctx, formId }: { ctx: Ctx; formId: string }) {
  const [form, setForm] = useState<FormDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [agreed, setAgreed] = useState<boolean[]>([]);
  const [signature, setSignature] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edit = canEdit(ctx.profile.access);

  useEffect(() => {
    api.get<FormDetail>(`/api/forms/${formId}`).then((f) => {
      setForm(f);
      setAnswers(f.answers ?? {});
      setAgreed(f.template.acknowledgements.map(() => f.status === 'signed'));
    }).catch((e) => setError(e.message));
  }, [formId]);

  async function sign(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.post(`/api/forms/${formId}/sign`, { answers, signature, agreed });
      ctx.toast(`Signed. ${form!.clinicName} can see it now, and you can open a copy any time.`);
      await ctx.reloadMe();
      go('inbox');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  if (!form) return error ? <ErrorBox error={error} /> : <p className="muted">Loading…</p>;
  const t = form.template;
  const signedView = form.status === 'signed';
  const readOnly = signedView || !edit;
  const toggleChoice = (id: string, opt: string, on: boolean) => {
    const cur = (answers[id] as string[] | undefined) ?? [];
    setAnswers({ ...answers, [id]: on ? [...cur, opt] : cur.filter((x) => x !== opt) });
  };

  return (
    <form className="stack" onSubmit={sign} style={{ gap: 14 }}>
      <a href="#/inbox" className="link-btn small" style={{ textDecoration: 'none' }}>‹ Inbox</a>
      <div className="stack" style={{ gap: 4 }}>
        <p className="eyebrow">{form.clinicName}</p>
        <h2 style={{ fontSize: 24 }}>{t.title}</h2>
        <span className="muted small">For {form.patientName} · requested by {form.assignedBy} · {when(form.assignedAt)}</span>
      </div>
      {signedView && <div className="notice">Signed by {form.signedByName} ({form.signerRole}) on {when(form.signedAt!)}</div>}

      <div className="card">{t.body.map((p, i) => <p key={i} style={{ marginBottom: 8 }}>{p}</p>)}</div>

      {t.fields.length > 0 && (
        <div className="card">
          {t.fields.map((f) => f.type === 'choices' ? (
            <fieldset key={f.id} style={{ border: 0, padding: 0, margin: 0 }} className="stack">
              <legend className="field-label" style={{ marginBottom: 6 }}>{f.label}{f.required && ' *'}</legend>
              {f.help && <span className="muted small">{f.help}</span>}
              <div className="choice-list">
                {f.options!.map((o) => (
                  <label key={o}><input type="checkbox" disabled={readOnly} checked={((answers[f.id] as string[]) ?? []).includes(o)} onChange={(e) => toggleChoice(f.id, o, e.target.checked)} />{o}</label>
                ))}
              </div>
            </fieldset>
          ) : (
            <Field key={f.id} label={f.label + (f.required ? ' *' : '')}>
              {f.type === 'textarea'
                ? <textarea className="input" disabled={readOnly} value={(answers[f.id] as string) ?? ''} onChange={(e) => setAnswers({ ...answers, [f.id]: e.target.value })} />
                : <input type={f.type === 'date' ? 'date' : 'text'} disabled={readOnly} value={(answers[f.id] as string) ?? ''} onChange={(e) => setAnswers({ ...answers, [f.id]: e.target.value })} placeholder={f.help} />}
            </Field>
          ))}
        </div>
      )}

      <div className="card">
        <div className="choice-list">
          {t.acknowledgements.map((a, i) => (
            <label key={i}><input type="checkbox" disabled={readOnly} checked={!!agreed[i]} onChange={(e) => setAgreed(agreed.map((v, j) => (j === i ? e.target.checked : v)))} />{a}</label>
          ))}
        </div>
        {signedView ? (
          <div className="stack" style={{ gap: 2 }}><span className="signature" style={{ fontSize: 26 }}>{form.signature}</span><span className="muted small">Electronic signature</span></div>
        ) : edit ? (
          <Field label={`Type your full name to sign${ctx.profile.access !== 'owner' || ctx.profile.relationship !== 'self' ? ` on behalf of ${ctx.profile.givenName}` : ''}`}>
            <input className="signature" value={signature} onChange={(e) => setSignature(e.target.value)} autoComplete="name" />
          </Field>
        ) : <div className="notice-muted">Only someone with full access can sign this form.</div>}
      </div>

      <ErrorBox error={error} />
      {!readOnly && <button className="btn btn-primary btn-big" disabled={busy}>{busy ? 'Signing…' : 'Sign form'}</button>}
      <a className="btn btn-ghost" href={`/api/forms/${formId}/pdf`} target="_blank" rel="noopener">{signedView ? 'Open signed copy (PDF)' : 'Open a copy (PDF)'}</a>
      <p className="muted small">Sample form wording for the prototype. Each clinic supplies its own legal text.</p>
    </form>
  );
}
