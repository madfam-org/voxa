import { apiFetch } from './api-client';

/** What deleting one's data would take and leave (`GET /v1/me/data`). */
export interface PersonalDataSummary {
  boards: number;
  sharedBoards: number;
  organizationBoards: number;
  sharedWithThem: number;
}

export async function loadPersonalData(): Promise<PersonalDataSummary> {
  const res = await apiFetch('/v1/me/data', { cache: 'no-store' });
  if (!res.ok) throw new Error(`personal data ${res.status}`);
  return (await res.json()) as PersonalDataSummary;
}

/** Deletes everything Voxa's server keeps about the signed-in person. */
export async function deletePersonalData(): Promise<void> {
  const res = await apiFetch('/v1/me/data', { method: 'DELETE' });
  if (!res.ok) throw new Error(`delete personal data ${res.status}`);
}

/** The typed word, forgiving about case and spaces around it. */
export function isConfirmed(typed: string, word: string): boolean {
  return typed.trim().toUpperCase() === word.toUpperCase();
}
