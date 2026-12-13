/** Pure rules of the workshop screens: how states read, how tags are tidied, and what a form needs before it may be sent. */
import type { WorkshopStatus } from '../platform/index.ts';

export const TAG_MAX = 8;
export const TAG_LEN = 24;
export const NAME_MAX = 60;
export const DESCRIPTION_MAX = 1000;
export const REASON_MIN = 10;
export const REASON_MAX = 2000;

export type Tone = 'danger' | 'default' | 'success' | 'warning';

const STATUS: Record<WorkshopStatus, Tone> = { needs_changes: 'warning', pending: 'default', published: 'success', rejected: 'danger', taken_down: 'danger', withdrawn: 'default' };

export const statusLabelKey = (status: string): string => (status in STATUS ? `ws.status.${status}` : 'ws.status.unknown');
export const statusTone = (status: string): Tone => STATUS[status as WorkshopStatus] ?? 'default';
/** The author's own reason is only worth showing where the reviewer asked for something or refused. */
export const showsReason = (status: string, reason: string): boolean => (status === 'needs_changes' || status === 'rejected') && !!reason.trim();
/** The server lets an author take back anything but what is already withdrawn or taken down. */
export const canWithdraw = (status: string): boolean => ['needs_changes', 'pending', 'published', 'rejected'].includes(status);

/** Splits what the author typed into tags (commas, Chinese commas, 、, line breaks), lower-cased and without repeats. */
export const parseTags = (input: string): string[] => {
  const tags: string[] = [];
  for (const raw of input.split(/[,，、\n\r;；]+/)) {
    const tag = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
};
export const tagsError = (tags: string[]): 'ws.err.tagCount' | 'ws.err.tagLen' | null => (tags.length > TAG_MAX ? 'ws.err.tagCount' : tags.some((x) => x.length > TAG_LEN) ? 'ws.err.tagLen' : null);

export interface SubmitForm {
  agreed: boolean;
  description: string;
  name: string;
  original: boolean;
  projectId: string;
  tags: string;
  termsVersion: string | null;
  version: number | null;
}

/** The first thing wrong with a submission (an i18n key), or null when it may be sent. */
export const validateSubmission = (f: SubmitForm): string | null => {
  if (!f.projectId) return 'ws.err.project';
  if (!f.name.trim()) return 'ws.err.name';
  if (f.name.trim().length > NAME_MAX) return 'ws.err.nameLong';
  if (f.description.trim().length > DESCRIPTION_MAX) return 'ws.err.descLong';
  const e = tagsError(parseTags(f.tags));
  if (e) return e;
  if (!f.termsVersion) return 'ws.err.termsMissing';
  if (!f.original) return 'ws.err.original';
  if (!f.agreed) return 'ws.err.agree';
  return null;
};

export const validateReport = (f: { contact: string; reason: string; signedIn: boolean }): string | null => {
  if (f.reason.trim().length < REASON_MIN) return 'ws.err.reasonShort';
  if (f.reason.trim().length > REASON_MAX) return 'ws.err.reasonLong';
  if (!f.signedIn && !f.contact.trim()) return 'ws.err.contact';
  return null;
};
