'use client';

import type { ImageReview, ReviewDecision } from '@dental/contracts';
import Link from 'next/link';
import messages from '../messages/en.json';
import { codeName } from './finding-select';
import { positionText } from './review-lines';

const t = messages.studio;

export function reviewSummary(review: ImageReview): string {
  const all = [...review.findings, ...review.positions];
  return (['approved', 'corrected', 'rejected', 'added'] as const).reduce(
    (text, decision) =>
      text.replace(`{${decision}}`, String(all.filter((e) => e.decision === decision).length)),
    t.summary
  );
}

const CHIP: Record<ReviewDecision, string> = {
  approved: 'bg-emerald-100 text-emerald-900',
  corrected: 'bg-amber-100 text-amber-900',
  rejected: 'bg-slate-200 text-slate-700',
  added: 'bg-brand-100 text-brand-700',
};

/** What the AI drafted and what the dentist made of it, as it is kept in the record. */
export function ReviewLog({ review }: { review: ImageReview }) {
  const lines = [
    ...review.findings.map((each) => ({
      ...each,
      text: `${codeName(each.code)} ${each.surfaces.join('')}`.trim(),
      was: each.suggested && `${each.suggested.tooth} ${codeName(each.suggested.code)}`,
    })),
    ...review.positions.map((each) => ({
      ...each,
      note: null,
      text: positionText(each),
      was: each.suggested && `${each.suggested.tooth} ${positionText(each.suggested)}`,
    })),
  ];
  return (
    <section aria-labelledby="log-title" className="card p-5">
      <h2 id="log-title" className="text-xl font-semibold">
        {t.log}
      </h2>
      <p className="text-sm text-neutral-600">
        {t.logHint.replace(
          '{date}',
          new Date(review.reviewedAt).toLocaleString('en-GB', {
            dateStyle: 'medium',
            timeStyle: 'short',
          })
        )}
      </p>
      <p className="mt-2 font-medium">{reviewSummary(review)}</p>
      {lines.length === 0 && <p className="mt-3">{t.logEmpty}</p>}
      <ul className="mt-4 flex flex-col gap-2">
        {lines.map((line) => (
          <li key={line.id} className="flex items-start gap-3 rounded-2xl bg-slate-50 p-3">
            <span className="rounded-xl bg-brand-100 px-2.5 py-1.5 font-semibold text-brand-700 tabular-nums">
              {line.tooth}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={`font-medium ${line.decision === 'rejected' ? 'line-through' : ''}`}>
                {line.text}
              </span>
              {line.decision === 'corrected' && line.was && (
                <span className="text-sm text-neutral-600">
                  {t.was.replace('{draft}', line.was)}
                </span>
              )}
              {line.note && <span className="text-sm text-neutral-600">{line.note}</span>}
            </span>
            <span
              className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${CHIP[line.decision]}`}
            >
              {t.statuses[line.decision]}
            </span>
          </li>
        ))}
      </ul>
      {review.sessionId && (
        <Link
          href={`/sessions/${review.sessionId}`}
          className="mt-4 flex h-12 items-center justify-center rounded-full bg-brand-600 font-semibold text-white hover:bg-brand-700"
        >
          {t.openVisit}
        </Link>
      )}
    </section>
  );
}
