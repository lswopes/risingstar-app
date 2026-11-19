// FHIR R4 helpers: sorting resources into categories, readable summaries,
// turning intake answers into resources, and building the bundle a share sends.
import crypto from 'node:crypto';

export type Resource = { resourceType: string; id?: string; [k: string]: any };

export interface Category {
  id: string;
  label: string;
  sensitive?: boolean; // left off by default when sharing
}

export const CATEGORIES: Category[] = [
  { id: 'medications', label: 'Medications' },
  { id: 'allergies', label: 'Allergies' },
  { id: 'conditions', label: 'Conditions' },
  { id: 'labs', label: 'Lab results' },
  { id: 'vitals', label: 'Vital signs' },
  { id: 'immunizations', label: 'Immunizations' },
  { id: 'procedures', label: 'Procedures' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'notes', label: 'Visit notes', sensitive: true }
];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

export const SOURCE_TAG_SYSTEM = 'https://risingstar.health/fhir/CodeSystem/source-kind';

/** Which category a resource belongs to, or null if we don't keep it. */
export function categorize(r: Resource): string | null {
  switch (r.resourceType) {
    case 'MedicationStatement':
    case 'MedicationRequest':
      return 'medications';
    case 'AllergyIntolerance':
      return 'allergies';
    case 'Condition':
      return 'conditions';
    case 'Immunization':
      return 'immunizations';
    case 'Procedure':
      return 'procedures';
    case 'Coverage':
      return 'insurance';
    case 'DocumentReference':
      return 'notes';
    case 'Observation': {
      const cats = (r.category || []).flatMap((c: any) => (c.coding || []).map((x: any) => x.code));
      if (cats.includes('vital-signs')) return 'vitals';
      return 'labs';
    }
    default:
      return null;
  }
}

const text = (cc: any): string => cc?.text || cc?.coding?.[0]?.display || cc?.coding?.[0]?.code || 'Unnamed';
const year = (d?: string) => (d ? d.slice(0, 4) : '');
const day = (d?: string) => (d ? d.slice(0, 10) : '');

/** A short title and detail line for showing a resource to people. */
export function summarize(r: Resource): { title: string; detail: string } {
  switch (r.resourceType) {
    case 'MedicationStatement':
      return { title: text(r.medicationCodeableConcept), detail: r.dosage?.[0]?.text || '' };
    case 'MedicationRequest':
      return { title: text(r.medicationCodeableConcept), detail: r.dosageInstruction?.[0]?.text || '' };
    case 'AllergyIntolerance': {
      const reaction = r.reaction?.[0]?.manifestation?.map(text).join(', ');
      const crit = r.criticality === 'high' ? 'High risk' : '';
      return { title: text(r.code), detail: [reaction, crit].filter(Boolean).join(' · ') };
    }
    case 'Condition':
      return { title: text(r.code), detail: r.onsetDateTime ? `Since ${year(r.onsetDateTime)}` : '' };
    case 'Observation': {
      const v = r.valueQuantity ? `${r.valueQuantity.value} ${r.valueQuantity.unit ?? ''}`.trim() : r.valueString || '';
      return { title: text(r.code), detail: [v, day(r.effectiveDateTime)].filter(Boolean).join(' · ') };
    }
    case 'Immunization':
      return { title: text(r.vaccineCode), detail: day(r.occurrenceDateTime) };
    case 'Procedure':
      return { title: text(r.code), detail: day(r.performedDateTime) };
    case 'Coverage': {
      const id = r.subscriberId ? `Member ID ending ${String(r.subscriberId).slice(-4)}` : '';
      return { title: r.payor?.[0]?.display || text(r.type), detail: id };
    }
    case 'DocumentReference': {
      const body = noteText(r);
      const snippet = body.length > 140 ? body.slice(0, 137) + '…' : body;
      return { title: r.description || text(r.type), detail: [day(r.date), snippet].filter(Boolean).join(' · ') };
    }
    default:
      return { title: r.resourceType, detail: '' };
  }
}

/** The plain-text body of a note (DocumentReference with an inline text attachment). */
export function noteText(r: Resource): string {
  const att = r.content?.[0]?.attachment;
  if (!att?.data || !String(att.contentType || '').startsWith('text/')) return '';
  try { return Buffer.from(att.data, 'base64').toString('utf8'); } catch { return ''; }
}

// ---------- Intake ----------

export type IntakeItem =
  | { kind: 'medication'; name: string; dose?: string; frequency?: string }
  | { kind: 'allergy'; substance: string; reaction?: string; severe?: boolean }
  | { kind: 'condition'; name: string; since?: string }
  | { kind: 'insurance'; payer: string; memberId?: string }
  | { kind: 'lab'; name: string; value: string; unit?: string; date?: string }
  | { kind: 'note'; title: string; text: string; date?: string };

const clean = (s: unknown, max = 200) => String(s ?? '').trim().slice(0, max);

/** Turn one intake answer into a FHIR resource. Throws on missing required fields. */
export function intakeToResource(item: IntakeItem): Resource {
  switch (item.kind) {
    case 'medication': {
      const name = clean(item.name);
      if (!name) throw new Error('Medication name is required.');
      const label = [name, clean(item.dose, 60)].filter(Boolean).join(' ');
      return {
        resourceType: 'MedicationStatement',
        status: 'active',
        medicationCodeableConcept: { text: label },
        ...(item.frequency ? { dosage: [{ text: clean(item.frequency, 100) }] } : {})
      };
    }
    case 'allergy': {
      const substance = clean(item.substance);
      if (!substance) throw new Error('Allergy substance is required.');
      return {
        resourceType: 'AllergyIntolerance',
        clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical', code: 'active' }] },
        code: { text: substance },
        ...(item.severe ? { criticality: 'high' } : {}),
        ...(item.reaction ? { reaction: [{ manifestation: [{ text: clean(item.reaction, 100) }] }] } : {})
      };
    }
    case 'condition': {
      const name = clean(item.name);
      if (!name) throw new Error('Condition name is required.');
      const since = clean(item.since, 4);
      return {
        resourceType: 'Condition',
        clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }] },
        code: { text: name },
        ...(/^\d{4}$/.test(since) ? { onsetDateTime: since } : {})
      };
    }
    case 'insurance': {
      const payer = clean(item.payer);
      if (!payer) throw new Error('Insurance plan name is required.');
      return {
        resourceType: 'Coverage',
        status: 'active',
        payor: [{ display: payer }],
        ...(item.memberId ? { subscriberId: clean(item.memberId, 40) } : {})
      };
    }
    case 'lab': {
      const name = clean(item.name);
      const value = clean(item.value, 40);
      if (!name || !value) throw new Error('Lab test name and result are required.');
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(item.date)) ? String(item.date) : new Date().toISOString().slice(0, 10);
      const num = Number(value);
      return {
        resourceType: 'Observation',
        status: 'final',
        category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
        code: { text: name },
        effectiveDateTime: date,
        ...(Number.isFinite(num) && value !== '' ? { valueQuantity: { value: num, ...(clean(item.unit, 20) ? { unit: clean(item.unit, 20) } : {}) } } : { valueString: [value, clean(item.unit, 20)].filter(Boolean).join(' ') })
      };
    }
    case 'note': {
      const title = clean(item.title, 120);
      const body = clean(item.text, 4000);
      if (!title || !body) throw new Error('A visit summary needs a title and text.');
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(item.date)) ? String(item.date) : new Date().toISOString().slice(0, 10);
      return {
        resourceType: 'DocumentReference',
        status: 'current',
        type: { coding: [{ system: 'http://loinc.org', code: '34133-9', display: 'Summary of episode note' }] },
        description: title,
        date: `${date}T12:00:00Z`,
        content: [{ attachment: { contentType: 'text/plain', data: Buffer.from(body, 'utf8').toString('base64'), title } }]
      };
    }
    default:
      throw new Error('Unknown item type.');
  }
}

// ---------- Share bundle ----------

export interface ProfileRow { id: string; given_name: string; family_name: string; birth_date: string | null }
export interface ResourceRow { id: string; category: string; json: string; source_name: string; source_kind: 'imported' | 'patient' }

const urn = () => `urn:uuid:${crypto.randomUUID()}`;

/** Source names are stored from the patient's point of view; recipients see them from theirs. */
export const forRecipient = (name: string) => (name === 'Entered by you' ? 'Entered by the patient' : name);

/**
 * Build the FHIR Bundle a facility receives. Every resource is tagged with where it
 * came from (imported from a provider, or provided by the patient) so clinicians can
 * tell them apart, and points at the bundle's Patient.
 */
export function buildShareBundle(profile: ProfileRow, rows: ResourceRow[], note: { facility: string; sharedAt: string }): Resource {
  const patientUrl = urn();
  const patient: Resource = {
    resourceType: 'Patient',
    name: [{ family: profile.family_name, given: [profile.given_name] }],
    ...(profile.birth_date ? { birthDate: profile.birth_date } : {})
  };
  const entries = rows.map((row) => {
    const r: Resource = JSON.parse(row.json);
    delete r.id;
    const ref = { reference: patientUrl };
    if (['AllergyIntolerance', 'Immunization'].includes(r.resourceType)) r.patient = ref;
    else if (r.resourceType === 'Coverage') r.beneficiary = ref;
    else r.subject = ref;
    r.meta = {
      ...(r.meta || {}),
      tag: [
        {
          system: SOURCE_TAG_SYSTEM,
          code: row.source_kind === 'patient' ? 'patient-provided' : 'imported',
          display: row.source_kind === 'patient' ? `Patient-provided: ${forRecipient(row.source_name)}` : `Imported from ${row.source_name}`
        }
      ]
    };
    return { fullUrl: urn(), resource: r };
  });
  return {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: note.sharedAt,
    meta: { tag: [{ system: 'https://risingstar.health/fhir/CodeSystem/share', code: 'shared-at-check-in', display: `Shared with ${note.facility}` }] },
    entry: [{ fullUrl: patientUrl, resource: patient }, ...entries]
  };
}
