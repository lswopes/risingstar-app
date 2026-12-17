// Small fetch wrapper for the RisingStar API. Errors carry the server's message.
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  del: <T>(url: string) => request<T>('DELETE', url)
};

// ---------- Types shared by the screens ----------
export type Access = 'owner' | 'full' | 'view';
export interface Badges { unreadMessages: number; formsToSign: number; updatesToReview: number }
export interface Profile {
  id: string; givenName: string; familyName: string; birthDate: string | null; relationship: string;
  access: Access; ownerName: string | null; badges: Badges;
}
export interface Me { user: { id: string; name: string; email: string; identityVerified: boolean }; profiles: Profile[]; pendingConnections: number }
export interface Category { id: string; label: string; restricted?: boolean }
export interface Clinic { id: string; name: string }
export interface Meta {
  categories: Category[]; clinics: Clinic[]; durations: { hours: number | null; label: string }[];
  sources: { id: string; name: string; ehr: string; description: string }[]; walletEnabled: boolean;
}
export type NoteStatus = 'locked' | 'requested' | 'released' | 'declined' | 'unavailable';
export interface RecordItem {
  id: string; title: string; detail: string; sourceName: string; sourceKind: 'imported' | 'patient'; addedAt: string;
  // Provider notes only
  noteStatus?: NoteStatus; noteClinic?: string | null; requestedAt?: string | null; respondedAt?: string | null; declineReason?: string | null;
}
export interface NoteText { id: string; title: string; type: string; date: string; author: string | null; source: string; text: string; releasedAt: string; releasedBy: string }
export interface HealthRecord { categories: (Category & { items: RecordItem[] })[]; sources: string[] }
export interface Share {
  id: string; facility: string; clinicId: string | null; categories: string[]; isCard: boolean; createdAt: string; expiresAt: string | null;
  revokedAt: string | null; firstOpenedAt: string | null; active: boolean; link: string | null; qrPng: string | null;
}
export interface ActivityEvent { id: number; at: string; kind: string; text: string }
export interface Connections {
  selfProfileId: string | null;
  requestsToApprove: { id: string; fromName: string; fromEmail: string; relationship: string; createdAt: string }[];
  invitesToAccept: { id: string; fromName: string; personName: string; level: 'view' | 'full'; createdAt: string }[];
  sentRequests: { id: string; toEmail: string; relationship: string; createdAt: string }[];
  caregivers: { id: string; profileId: string; personName: string; level: 'view' | 'full'; status: 'pending' | 'active'; name: string | null; email: string; createdAt: string }[];
}
export interface Thread { clinicId: string; clinicName: string; canReply: boolean; unread: number; lastMessage: { body: string; sender: string; createdAt: string } | null }
export interface Message { id: string; sender: 'clinic' | 'patient'; senderName: string; body: string; createdAt: string; readAt: string | null }
export interface FormField { id: string; label: string; type: 'text' | 'textarea' | 'date' | 'choices'; options?: string[]; required?: boolean; help?: string }
export interface FormSummary {
  id: string; profileId: string; templateId: string; title: string; summary: string; clinicId: string; clinicName: string; status: 'assigned' | 'signed';
  assignedBy: string; assignedAt: string; signedAt: string | null; signature: string | null; signerRole: string | null; signedByName: string | null;
  answers: Record<string, string | string[]> | null;
}
export interface FormDetail extends FormSummary {
  patientName: string;
  template: { id: string; title: string; summary: string; body: string[]; fields: FormField[]; acknowledgements: string[] };
}
export interface InboundItem {
  id: string; clinicId: string; clinicName: string; senderName: string; status: 'pending' | 'accepted' | 'declined';
  createdAt: string; decidedAt: string | null; category: string; title: string; detail: string;
}
