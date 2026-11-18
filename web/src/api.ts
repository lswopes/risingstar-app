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
export interface Profile { id: string; givenName: string; familyName: string; birthDate: string | null; relationship: string }
export interface Me { user: { id: string; name: string; email: string; identityVerified: boolean }; profiles: Profile[] }
export interface Category { id: string; label: string; sensitive?: boolean }
export interface Meta { categories: Category[]; facilities: string[]; sources: { id: string; name: string; ehr: string; description: string }[] }
export interface RecordItem { id: string; title: string; detail: string; sourceName: string; sourceKind: 'imported' | 'patient'; addedAt: string }
export interface HealthRecord { categories: (Category & { items: RecordItem[] })[]; sources: string[] }
export interface Share {
  id: string; facility: string; categories: string[]; isCard: boolean; createdAt: string; expiresAt: string;
  revokedAt: string | null; firstOpenedAt: string | null; active: boolean; link: string | null; qrPng: string | null;
}
export interface ActivityEvent { id: number; at: string; kind: string; text: string }
