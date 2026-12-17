// Readable summaries of FHIR resources for the front-desk view (mirrors server/src/fhir.ts).
const text = (cc: any): string => cc?.text || cc?.coding?.[0]?.display || cc?.coding?.[0]?.code || 'Unnamed';
const day = (d?: string) => (d ? d.slice(0, 10) : '');

export const CATEGORY_OF: Record<string, string> = {
  MedicationStatement: 'Medications', MedicationRequest: 'Medications', AllergyIntolerance: 'Allergies',
  Condition: 'Conditions', Immunization: 'Immunizations', Procedure: 'Procedures', Coverage: 'Insurance'
};

const AUDIENCE_SYSTEM = 'https://risingstar.health/fhir/CodeSystem/document-audience';
export const isPatientFacing = (r: any) => (r.category || []).some((c: any) => (c.coding || []).some((x: any) => x.system === AUDIENCE_SYSTEM && x.code === 'patient'));

/** The plain-text body of a note (an inline text attachment), if any. */
export function noteText(r: any): string {
  const att = r.content?.[0]?.attachment;
  if (!att?.data || !String(att.contentType || '').startsWith('text/')) return '';
  try { return new TextDecoder().decode(Uint8Array.from(atob(att.data), (c) => c.charCodeAt(0))); } catch { return ''; }
}

/** How many provider notes the hub held back because the reader isn't a signed-in clinic. */
export const withheldNotes = (bundle: any) => Number(bundle?.meta?.tag?.find((t: any) => t.system?.includes('withheld-provider-notes'))?.code ?? 0);

export function categoryOf(r: any): string {
  if (r.resourceType === 'DocumentReference') return isPatientFacing(r) ? 'Visit summaries' : 'Provider notes';
  if (r.resourceType === 'Observation') {
    const codes = (r.category || []).flatMap((c: any) => (c.coding || []).map((x: any) => x.code));
    return codes.includes('vital-signs') ? 'Vital signs' : 'Lab results';
  }
  return CATEGORY_OF[r.resourceType] || r.resourceType;
}

export function summarize(r: any): { title: string; detail: string } {
  switch (r.resourceType) {
    case 'MedicationStatement': return { title: text(r.medicationCodeableConcept), detail: r.dosage?.[0]?.text || '' };
    case 'MedicationRequest': return { title: text(r.medicationCodeableConcept), detail: r.dosageInstruction?.[0]?.text || '' };
    case 'AllergyIntolerance': return { title: text(r.code), detail: [r.reaction?.[0]?.manifestation?.map(text).join(', '), r.criticality === 'high' ? 'High risk' : ''].filter(Boolean).join(' · ') };
    case 'Condition': return { title: text(r.code), detail: r.onsetDateTime ? `Since ${r.onsetDateTime.slice(0, 4)}` : '' };
    case 'Observation': {
      const v = r.valueQuantity ? `${r.valueQuantity.value} ${r.valueQuantity.unit ?? ''}`.trim() : r.valueString || '';
      return { title: text(r.code), detail: [v, day(r.effectiveDateTime)].filter(Boolean).join(' · ') };
    }
    case 'Immunization': return { title: text(r.vaccineCode), detail: day(r.occurrenceDateTime) };
    case 'Procedure': return { title: text(r.code), detail: day(r.performedDateTime) };
    case 'Coverage': return { title: r.payor?.[0]?.display || text(r.type), detail: r.subscriberId ? `Member ID ${r.subscriberId}` : '' };
    case 'DocumentReference': return { title: r.description || text(r.type), detail: [text(r.type) !== (r.description || '') ? text(r.type) : '', day(r.date), r.author?.[0]?.display].filter(Boolean).join(' · ') };
    default: return { title: r.resourceType, detail: '' };
  }
}

export function sourceOf(r: any): { kind: 'patient-provided' | 'imported' | 'unknown'; label: string } {
  const tag = r.meta?.tag?.find((t: any) => t.system?.includes('source-kind'));
  if (!tag) return { kind: 'unknown', label: 'Source not stated' };
  return { kind: tag.code, label: String(tag.display || '').replace(/^(Imported from|Patient-provided:)\s*/, '') };
}
