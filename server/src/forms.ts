// Consent and release forms. A clinic assigns a form to a patient; the patient (or their
// parent, guardian or full-access caregiver) fills it in and signs in the app, and both
// sides can open a PDF copy. The wording here is sample text for the prototype only:
// each clinic's counsel supplies the real forms.
import PDFDocument from 'pdfkit';
import { nowIso, type DB } from './db.ts';
import { AppError, logEvent, newId, type Actor, type FullProfile } from './store.ts';

export interface FormField {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'date' | 'choices';
  options?: string[];
  required?: boolean;
  help?: string;
}

export interface FormTemplate {
  id: string;
  title: string;
  summary: string;
  body: string[];
  fields: FormField[];
  acknowledgements: string[];
}

export const TEMPLATES: FormTemplate[] = [
  {
    id: 'consent-to-treat',
    title: 'Consent to treatment',
    summary: 'Permission for the clinic to examine and treat you.',
    body: [
      'I consent to examination, diagnostic tests and treatment by the clinicians and staff of this clinic that they consider necessary for my care.',
      'I understand that I may ask questions about any treatment and that I may refuse or stop treatment at any time, except where the law requires otherwise.',
      'This consent stays in effect for ongoing care at this clinic until I withdraw it in writing.'
    ],
    fields: [
      { id: 'emergencyContact', label: 'Emergency contact name and phone', type: 'text', required: true },
      { id: 'pharmacy', label: 'Preferred pharmacy', type: 'text' }
    ],
    acknowledgements: ['I have read this consent and had the chance to ask questions.']
  },
  {
    id: 'hipaa-notice',
    title: 'Notice of Privacy Practices acknowledgment',
    summary: "Confirms you received the clinic's privacy notice.",
    body: [
      "I acknowledge that I have received, or been offered, this clinic's Notice of Privacy Practices, which explains how my health information may be used and shared and what my rights are.",
      'I understand I may ask for a paper copy at any time.'
    ],
    fields: [
      { id: 'contactPreference', label: 'How may we contact you about appointments?', type: 'choices', options: ['Phone call', 'Text message', 'Email', 'Mail'], required: true },
      { id: 'messageOk', label: 'May we leave a detailed voicemail?', type: 'choices', options: ['Yes', 'No'] }
    ],
    acknowledgements: ['I received the Notice of Privacy Practices.']
  },
  {
    id: 'release-of-information',
    title: 'Authorization to release health information',
    summary: 'Lets the clinic send your records to someone you name.',
    body: [
      'I authorize this clinic to release the health information described below to the person or organization I name.',
      'I understand I may revoke this authorization in writing at any time, except for information already released. My treatment does not depend on whether I sign it.',
      'Information released may be re-disclosed by the recipient and may no longer be protected by federal privacy law.'
    ],
    fields: [
      { id: 'recipient', label: 'Release to (person or organization)', type: 'text', required: true },
      { id: 'recipientContact', label: 'Their address, fax or email', type: 'text' },
      { id: 'information', label: 'Information to release', type: 'choices', options: ['Visit notes', 'Lab results', 'Medications', 'Immunizations', 'Imaging reports', 'Entire record'], required: true, help: 'Choose all that apply.' },
      { id: 'purpose', label: 'Purpose', type: 'text', required: true, help: 'For example: continuing care, insurance, personal records.' },
      { id: 'expires', label: 'This authorization ends on', type: 'date', required: true }
    ],
    acknowledgements: [
      'I understand I can revoke this authorization in writing.',
      'I understand released information may be re-disclosed by the recipient.'
    ]
  },
  {
    id: 'financial-policy',
    title: 'Financial policy and assignment of benefits',
    summary: 'Billing, insurance and payment responsibilities.',
    body: [
      'I authorize payment of insurance benefits directly to this clinic for services I receive.',
      'I understand I am responsible for co-payments, deductibles and any charges my insurance does not cover.',
      'I authorize the clinic to release information needed to process my insurance claims.'
    ],
    fields: [{ id: 'responsibleParty', label: 'Person responsible for the bill', type: 'text', required: true }],
    acknowledgements: ['I have read and agree to the financial policy.']
  }
];

export const getTemplate = (id: string) => TEMPLATES.find((t) => t.id === id);

export interface FormRow {
  id: string; profile_id: string; clinic_id: string; template_id: string; status: 'assigned' | 'signed'; assigned_by: string; assigned_at: string;
  answers: string | null; signature: string | null; signer_role: string | null; signed_by_user_id: string | null; signed_at: string | null;
}

export function assignForm(db: DB, clinic: { id: string; name: string }, staffName: string, profileId: string, templateId: string) {
  const t = getTemplate(templateId);
  if (!t) throw new AppError(400, 'Unknown form.');
  const open = db.prepare("SELECT 1 FROM forms WHERE profile_id = ? AND clinic_id = ? AND template_id = ? AND status = 'assigned'").get(profileId, clinic.id, templateId);
  if (open) throw new AppError(409, 'This form is already waiting for the patient.');
  const id = newId();
  db.prepare("INSERT INTO forms (id, profile_id, clinic_id, template_id, status, assigned_by, assigned_at) VALUES (?, ?, ?, ?, 'assigned', ?, ?)")
    .run(id, profileId, clinic.id, templateId, `${staffName}, ${clinic.name}`, nowIso());
  logEvent(db, profileId, 'form', `${clinic.name} sent you a form to sign: ${t.title}`);
  return { id };
}

export function formView(db: DB, f: FormRow, opts: { withTemplate?: boolean } = {}) {
  const t = getTemplate(f.template_id)!;
  const clinic = db.prepare('SELECT name FROM clinics WHERE id = ?').get(f.clinic_id) as { name: string };
  const signer = f.signed_by_user_id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(f.signed_by_user_id) as { name: string } | undefined) : undefined;
  return {
    id: f.id,
    profileId: f.profile_id,
    templateId: f.template_id,
    title: t.title,
    summary: t.summary,
    clinicId: f.clinic_id,
    clinicName: clinic.name,
    status: f.status,
    assignedBy: f.assigned_by,
    assignedAt: f.assigned_at,
    signedAt: f.signed_at,
    signature: f.signature,
    signerRole: f.signer_role,
    signedByName: signer?.name ?? null,
    answers: f.answers ? JSON.parse(f.answers) : null,
    ...(opts.withTemplate ? { template: t } : {})
  };
}

export function getForm(db: DB, id: string) {
  return db.prepare('SELECT * FROM forms WHERE id = ?').get(id) as FormRow | undefined;
}

export function listForms(db: DB, profileId: string, clinicId?: string) {
  const rows = clinicId
    ? db.prepare('SELECT * FROM forms WHERE profile_id = ? AND clinic_id = ? ORDER BY assigned_at DESC').all(profileId, clinicId)
    : db.prepare('SELECT * FROM forms WHERE profile_id = ? ORDER BY assigned_at DESC').all(profileId);
  return (rows as unknown as FormRow[]).map((f) => formView(db, f));
}

/** Validate answers against the template and record the signature. */
export function signForm(db: DB, f: FormRow, signer: Actor, role: string, input: { answers: Record<string, unknown>; signature: string; agreed: boolean[] }) {
  if (f.status === 'signed') throw new AppError(409, 'This form is already signed.');
  const t = getTemplate(f.template_id)!;
  const answers: Record<string, string | string[]> = {};
  for (const field of t.fields) {
    const raw = input.answers?.[field.id];
    let value: string | string[];
    if (field.type === 'choices') {
      const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String).filter((v) => field.options!.includes(v));
      value = list;
      if (field.required && !list.length) throw new AppError(400, `Answer: ${field.label}`);
    } else {
      value = String(raw ?? '').trim().slice(0, field.type === 'textarea' ? 2000 : 300);
      if (field.type === 'date' && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AppError(400, `Enter a valid date for: ${field.label}`);
      if (field.required && !value) throw new AppError(400, `Answer: ${field.label}`);
    }
    answers[field.id] = value;
  }
  if (t.acknowledgements.some((_, i) => !input.agreed?.[i])) throw new AppError(400, 'Check each statement to confirm you agree.');
  const signature = String(input.signature ?? '').trim().slice(0, 120);
  if (signature.length < 2) throw new AppError(400, 'Type your full name to sign.');
  db.prepare("UPDATE forms SET status = 'signed', answers = ?, signature = ?, signer_role = ?, signed_by_user_id = ?, signed_at = ? WHERE id = ?")
    .run(JSON.stringify(answers), signature, role, signer.id, nowIso(), f.id);
  logEvent(db, f.profile_id, 'form', `${signer.name} signed "${t.title}" for ${(db.prepare('SELECT name FROM clinics WHERE id = ?').get(f.clinic_id) as { name: string }).name}`);
}

/** A PDF of the form: blank (with the request details) until signed, then with answers and signature. */
export function formPdf(db: DB, f: FormRow, profile: FullProfile): Promise<Buffer> {
  const t = getTemplate(f.template_id)!;
  const v = formView(db, f);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 60, info: { Title: t.title } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const ink = '#14213d', muted = '#56647c', coral = '#c8463f', W = 492;

    doc.fillColor(coral).fontSize(10).text(v.clinicName.toUpperCase(), { characterSpacing: 1 });
    doc.moveDown(0.3).fillColor(ink).fontSize(19).text(t.title);
    doc.moveDown(0.3).fillColor(muted).fontSize(10)
      .text(`Patient: ${profile.given_name} ${profile.family_name}${profile.birth_date ? `   ·   Date of birth: ${profile.birth_date}` : ''}`)
      .text(`Requested by ${v.assignedBy} on ${v.assignedAt.slice(0, 10)}`);
    doc.moveDown(0.8).fillColor(ink).fontSize(10.5);
    for (const p of t.body) { doc.text(p, { width: W }); doc.moveDown(0.5); }

    const answers = v.answers ?? {};
    if (t.fields.length) {
      doc.moveDown(0.4).fillColor(coral).fontSize(11.5).text('Details');
      doc.moveDown(0.3);
      for (const field of t.fields) {
        const a = answers[field.id];
        const shown = Array.isArray(a) ? a.join(', ') : a;
        doc.fillColor(muted).fontSize(9).text(field.label);
        doc.fillColor(ink).fontSize(11).text(shown || (v.status === 'signed' ? '—' : '______________________________'));
        doc.moveDown(0.35);
      }
    }
    doc.moveDown(0.4).fillColor(coral).fontSize(11.5).text('Acknowledgments');
    doc.moveDown(0.3).fillColor(ink).fontSize(10.5);
    for (const a of t.acknowledgements) doc.text(`${v.status === 'signed' ? '[x]' : '[  ]'}  ${a}`, { width: W });

    doc.moveDown(1.2);
    if (v.status === 'signed') {
      doc.fillColor(ink).fontSize(16).font('Times-Italic').text(v.signature ?? '').font('Helvetica');
      doc.moveTo(60, doc.y + 2).lineTo(360, doc.y + 2).strokeColor('#dbe2ec').stroke();
      doc.moveDown(0.4).fillColor(muted).fontSize(9)
        .text(`Signed electronically by ${v.signedByName} (${v.signerRole}) on ${new Date(v.signedAt!).toUTCString()} through RisingStar.`);
    } else {
      doc.fillColor(muted).fontSize(10).text('Not signed yet.');
    }
    doc.moveDown(2).fillColor(muted).fontSize(8)
      .text('RisingStar prototype. Sample form wording and fictional data; not for clinical or legal use.', { align: 'center' });
    doc.end();
  });
}
