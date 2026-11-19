// Simulated provider record sources for the prototype. In the real product these
// records would come from each provider's patient-access FHIR API (SMART on FHIR)
// or TEFCA. Everything here is fictional.
import type { Resource } from './fhir.ts';

export interface DemoSource {
  id: string;
  name: string;
  ehr: string;
  description: string;
  resources: Resource[];
}

const rx = (code: string, display: string) => ({ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code, display });
const sct = (code: string, display: string) => ({ system: 'http://snomed.info/sct', code, display });
const loinc = (code: string, display: string) => ({ system: 'http://loinc.org', code, display });
const obsCat = (code: string) => [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code }] }];
const active = (system: string) => ({ coding: [{ system, code: 'active' }] });
const condActive = active('http://terminology.hl7.org/CodeSystem/condition-clinical');
const allergyActive = active('http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical');

export const DEMO_SOURCES: DemoSource[] = [
  {
    id: 'county-hospital',
    name: 'County Hospital',
    ehr: 'Epic',
    description: 'Hospital and clinic records (simulated Epic patient-access API)',
    resources: [
      { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { coding: [rx('861007', 'metformin hydrochloride 500 MG Oral Tablet')], text: 'Metformin 500 mg' }, dosageInstruction: [{ text: 'Twice daily with meals' }] },
      { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { coding: [rx('314076', 'lisinopril 10 MG Oral Tablet')], text: 'Lisinopril 10 mg' }, dosageInstruction: [{ text: 'Once daily' }] },
      { resourceType: 'AllergyIntolerance', clinicalStatus: allergyActive, code: { coding: [sct('91936005', 'Allergy to penicillin')], text: 'Penicillin' }, criticality: 'high', reaction: [{ manifestation: [{ text: 'Hives' }] }] },
      { resourceType: 'Condition', clinicalStatus: condActive, code: { coding: [sct('44054006', 'Diabetes mellitus type 2')], text: 'Type 2 diabetes' }, onsetDateTime: '2021-03-02' },
      { resourceType: 'Condition', clinicalStatus: condActive, code: { coding: [sct('38341003', 'Hypertensive disorder')], text: 'High blood pressure' }, onsetDateTime: '2020-06-15' },
      { resourceType: 'Observation', status: 'final', category: obsCat('laboratory'), code: { coding: [loinc('4548-4', 'Hemoglobin A1c/Hemoglobin.total in Blood')], text: 'Hemoglobin A1c' }, effectiveDateTime: '2026-08-14', valueQuantity: { value: 7.2, unit: '%', system: 'http://unitsofmeasure.org', code: '%' } },
      { resourceType: 'Observation', status: 'final', category: obsCat('laboratory'), code: { coding: [loinc('2093-3', 'Cholesterol [Mass/volume] in Serum or Plasma')], text: 'Total cholesterol' }, effectiveDateTime: '2026-08-14', valueQuantity: { value: 212, unit: 'mg/dL', system: 'http://unitsofmeasure.org', code: 'mg/dL' } },
      { resourceType: 'Observation', status: 'final', category: obsCat('vital-signs'), code: { coding: [loinc('85354-9', 'Blood pressure panel')], text: 'Blood pressure' }, effectiveDateTime: '2026-08-14', valueString: '138/86 mmHg' },
      { resourceType: 'Procedure', status: 'completed', code: { coding: [sct('73761001', 'Colonoscopy')], text: 'Colonoscopy' }, performedDateTime: '2024-05-20' },
      { resourceType: 'DocumentReference', status: 'current', type: { text: 'Counseling visit summary' }, description: 'Behavioral health counseling summary', date: '2026-06-03T15:00:00Z' }
    ]
  },
  {
    id: 'town-pharmacy',
    name: 'Town Pharmacy',
    ehr: 'Pharmacy system',
    description: 'Prescriptions filled and vaccines given (simulated)',
    resources: [
      { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { coding: [rx('617311', 'atorvastatin 20 MG Oral Tablet')], text: 'Atorvastatin 20 mg' }, dosageInstruction: [{ text: 'Once daily at night' }] },
      { resourceType: 'Immunization', status: 'completed', vaccineCode: { text: 'Influenza vaccine' }, occurrenceDateTime: '2026-10-02' },
      { resourceType: 'Immunization', status: 'completed', vaccineCode: { text: 'COVID-19 vaccine (2026-2027)' }, occurrenceDateTime: '2026-10-02' }
    ]
  },
  {
    id: 'regional-medical',
    name: 'Regional Medical Center',
    ehr: 'MEDITECH',
    description: 'Hospital records (simulated MEDITECH patient-access API)',
    resources: [
      { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { coding: [rx('855332', 'warfarin sodium 5 MG Oral Tablet')], text: 'Warfarin 5 mg' }, dosageInstruction: [{ text: 'Once daily' }] },
      { resourceType: 'Condition', clinicalStatus: condActive, code: { coding: [sct('49436004', 'Atrial fibrillation')], text: 'Atrial fibrillation' }, onsetDateTime: '2018-01-10' },
      { resourceType: 'Condition', clinicalStatus: condActive, code: { text: 'Early-stage dementia' }, onsetDateTime: '2024-09-01' },
      { resourceType: 'Observation', status: 'final', category: obsCat('laboratory'), code: { coding: [loinc('6301-6', 'INR in Platelet poor plasma by Coagulation assay')], text: 'INR' }, effectiveDateTime: '2026-10-21', valueQuantity: { value: 2.4, unit: '{INR}', system: 'http://unitsofmeasure.org', code: '{INR}' } }
    ]
  },
  {
    id: 'valley-clinic',
    name: 'Prairie Valley Clinic',
    ehr: 'TruBridge',
    description: 'Family clinic records (simulated TruBridge patient-access API)',
    resources: [
      { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { text: 'Albuterol inhaler 90 mcg' }, dosageInstruction: [{ text: '2 puffs as needed for wheezing' }] },
      { resourceType: 'Condition', clinicalStatus: condActive, code: { coding: [sct('195967001', 'Asthma')], text: 'Asthma' }, onsetDateTime: '2022-04-11' },
      { resourceType: 'Immunization', status: 'completed', vaccineCode: { text: 'DTaP-IPV (school entry)' }, occurrenceDateTime: '2021-08-03' }
    ]
  }
];

/** Demo clinics on RisingStar, each with a front desk sign-in (password: risingstar-demo). */
export const DEMO_CLINICS = [
  { name: 'Prairie Valley Clinic', email: 'desk@prairievalley.example', staff: 'Maria Lopez' },
  { name: 'County Hospital Emergency Room', email: 'desk@countyer.example', staff: 'Front desk' },
  { name: 'Regional Medical Center', email: 'desk@regional.example', staff: 'Front desk' },
  { name: 'Town Family Practice', email: 'desk@townfamily.example', staff: 'Front desk' },
  { name: 'Lakeside Urgent Care', email: 'desk@lakeside.example', staff: 'Front desk' }
];

export function getDemoSource(id: string) {
  return DEMO_SOURCES.find((s) => s.id === id);
}
