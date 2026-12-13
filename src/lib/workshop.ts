import { apiRequest, apiSend, ProjectError } from './projects.ts';

export type WorkshopStatus = 'needs_changes' | 'pending' | 'published' | 'rejected' | 'taken_down' | 'withdrawn';

export interface WorkshopItem {
  authorId: string;
  createdAt: string;
  description: string;
  id: string;
  name: string;
  parts: number;
  publishedAt: string | null;
  rejectReason: string;
  status: WorkshopStatus;
  tags: string[];
  termsVersion: string;
  thumb: string;
}
export interface WorkshopTerms { bodyEn: string; bodyZh: string; publishedAt: string; version: string }
export interface SubmitInput { description: string; name: string; original: true; projectId: string; projectVersion?: number; tags: string[]; termsVersion: string }

/** An upload refused because the account is switched off (the reason is the one the reviewers wrote). */
export class UploadBannedError extends ProjectError {
  constructor(message: string, readonly reason: string) {
    super(message, 403);
  }
}

export const listWorkshop = async (tag?: string): Promise<WorkshopItem[]> => (await apiRequest<{ items: WorkshopItem[] }>(`/api/workshop${tag ? `?${new URLSearchParams({ tag })}` : ''}`)).items;
export const getWorkshopItem = async (id: string): Promise<WorkshopItem> => (await apiRequest<{ item: WorkshopItem }>(`/api/workshop?${new URLSearchParams({ id })}`)).item;
export const listMine = async (): Promise<WorkshopItem[]> => (await apiRequest<{ items: WorkshopItem[] }>('/api/workshop?mine=1')).items;
export const getTerms = async (): Promise<WorkshopTerms> => (await apiRequest<{ terms: WorkshopTerms }>('/api/workshop?terms=1')).terms;
export const withdrawItem = (id: string): Promise<void> => apiRequest(`/api/workshop?${new URLSearchParams({ id })}`, { method: 'DELETE' });
export const reportItem = (input: { contact?: string; itemId: string; reason: string }): Promise<void> => apiSend('/api/workshop-report', input);

export const submitItem = async (input: SubmitInput): Promise<WorkshopItem> => {
  const res = await fetch('/api/workshop', { body: JSON.stringify(input), credentials: 'same-origin', headers: { 'content-type': 'application/json' }, method: 'POST' });
  const body = (await res.json().catch(() => null)) as { code?: string; error?: string; item?: WorkshopItem; reason?: string } | null;
  if (res.ok && body?.item) return body.item;
  if (body?.code === 'upload_banned') throw new UploadBannedError(body.error ?? 'upload_banned', body.reason ?? '');
  throw new ProjectError(body?.error ?? `request failed (${res.status})`, res.status);
};

/** A picture link for an image tag: the thumbnail, or one layer of a model by its file name. */
export const workshopFileUrl = (id: string, what: { kind: 'thumb' } | { name: string }): string => {
  return `/api/workshop-file?${new URLSearchParams({ id, ...('kind' in what ? { kind: what.kind } : { name: what.name })})}`;
};
