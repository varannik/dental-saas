import type { SiteStatus } from '@dental/contracts';
import { API_URL } from '../lib/api';

/** The public form's two calls. No sign-in and no cookies. */

/** Any failure counts as closed: the page then asks the visitor to call. */
export async function siteStatus(signal?: AbortSignal): Promise<SiteStatus> {
  const response = await fetch(`${API_URL}/v1/site`, { credentials: 'omit', signal });
  return response.ok ? ((await response.json()) as SiteStatus) : { open: false };
}

/** What happened, as the key of the message to show. */
export type SendResult =
  | 'received'
  | 'invalidNationalId'
  | 'invalidPhone'
  | 'badFile'
  | 'invalidIntake'
  | 'limit'
  | 'submissionError';

export async function sendOpgRequest(form: FormData): Promise<SendResult> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1/site/opg-requests`, {
      method: 'POST',
      body: form,
      credentials: 'omit',
    });
  } catch {
    return 'submissionError';
  }
  if (response.ok) return 'received';
  if (response.status === 429) return 'limit';
  if (response.status === 413) return 'badFile';
  if (response.status !== 400) return 'submissionError';
  const problem = (await response.json().catch(() => null)) as {
    issues?: { path: string }[];
  } | null;
  switch (problem?.issues?.[0]?.path) {
    case 'nationalId':
      return 'invalidNationalId';
    case 'phone':
      return 'invalidPhone';
    case 'image':
      return 'badFile';
    default:
      return 'invalidIntake';
  }
}
