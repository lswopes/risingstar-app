// A small HL7 v2.5.1 ADT^A08 (update patient information) message built from
// accepted FHIR items: PID, AL1 (allergies), DG1 (conditions), IN1 (insurance).
// Illustrative only; real interfaces are mapped per facility with the EHR vendor.
import { summarize } from './fhir';

const esc = (s: string) => String(s ?? '').replace(/\\/g, '\\E\\').replace(/\|/g, '\\F\\').replace(/\^/g, '\\S\\').replace(/~/g, '\\R\\').replace(/&/g, '\\T\\').replace(/[\r\n]+/g, ' ');
const ts = (d = new Date()) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
const code = (cc: any) => cc?.coding?.[0] ?? {};

export function toHl7v2(patient: any, resources: any[], receiver: string): string {
  const name = patient?.name?.[0] ?? {};
  const segs = [
    `MSH|^~\\&|RISINGSTAR|RISINGSTAR|${esc(receiver)}|${esc(receiver)}|${ts()}||ADT^A08^ADT_A01|RS${Date.now()}|T|2.5.1`,
    `EVN|A08|${ts()}`,
    `PID|1||${esc(patient?.id ?? '')}^^^RISINGSTAR||${esc(name.family ?? '')}^${esc((name.given ?? []).join(' '))}||${(patient?.birthDate ?? '').replace(/-/g, '')}`,
    'PV1|1|O'
  ];
  let al = 0, dg = 0, ins = 0;
  for (const r of resources) {
    const s = summarize(r);
    if (r.resourceType === 'AllergyIntolerance') {
      const c = code(r.code);
      segs.push(`AL1|${++al}|DA|${esc(c.code ?? '')}^${esc(s.title)}^${c.system?.includes('rxnorm') ? 'RXNORM' : 'L'}|${r.criticality === 'high' ? 'SV' : 'MO'}|${esc(r.reaction?.[0]?.manifestation?.[0]?.text ?? '')}`);
    } else if (r.resourceType === 'Condition') {
      const c = code(r.code);
      segs.push(`DG1|${++dg}||${esc(c.code ?? '')}^${esc(s.title)}^${c.system?.includes('icd-10') ? 'I10' : 'L'}||${ts()}|F`);
    } else if (r.resourceType === 'Coverage') {
      const f: string[] = []; // IN1-1 set ID, IN1-4 company name, IN1-36 policy number
      f[1] = String(++ins); f[4] = esc(s.title); f[36] = esc(r.subscriberId ?? '');
      segs.push('IN1|' + Array.from({ length: 36 }, (_, k) => f[k + 1] ?? '').join('|'));
    }
  }
  return segs.join('\r') + '\r';
}
