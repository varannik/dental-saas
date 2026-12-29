'use client';

import type { LearningOverview } from '@dental/contracts';
import { useEffect, useState } from 'react';
import { AppFrame } from '../../components/app-frame';
import { RequireSession } from '../../components/require-session';
import { codeName } from '../../components/finding-select';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import messages from '../../messages/en.json';

/** What the dentists' corrections give back to the AI (ADR 0012). Numbers only, no patients. */

const t = messages.learning;
const COLUMNS = ['approved', 'corrected', 'rejected', 'added'] as const;

export default function LearningPage() {
  return (
    <RequireSession>
      <AppFrame focus={{ patientId: null }}>
        <Learning />
      </AppFrame>
    </RequireSession>
  );
}

function Learning() {
  const { authed } = useSession();
  const [data, setData] = useState<LearningOverview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    authed((token) => api.learning(token))
      .then((loaded) => active && setData(loaded))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [authed]);

  return (
    <div className="flex flex-col gap-6">
      <section className="panel-deep flex flex-col gap-4 p-6 sm:p-8">
        <h1 className="text-3xl font-semibold">{t.title}</h1>
        <p className="max-w-3xl text-brand-100">{t.lead}</p>
        {data && (
          <dl className="mt-2 flex flex-wrap gap-x-10 gap-y-3">
            {(
              [
                [t.reviews, data.reviews],
                [t.examples, data.examples],
                [t.perReading, data.examplesPerReading],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="text-sm text-brand-100">{label}</dt>
                <dd className="text-3xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="text-sm text-brand-100">{t.examplesHint}</p>
      </section>
      {!data ? (
        <p className="text-neutral-600">{failed ? t.loadFailed : messages.shell.loading}</p>
      ) : (
        <>
          <section className="card p-6">
            <h2 className="text-xl font-semibold">{t.agreement}</h2>
            <p className="mb-5 text-sm text-neutral-600">{t.agreementHint}</p>
            <dl className="flex max-w-2xl flex-col gap-5">
              {(['withExamples', 'withoutExamples'] as const).map((group) => {
                const { kept, drafted } = data.agreement[group];
                const share = drafted ? Math.round((kept / drafted) * 100) : 0;
                return (
                  <div key={group}>
                    <div className="flex justify-between gap-3">
                      <dt className="font-medium">{t[group]}</dt>
                      <dd className="text-neutral-600 tabular-nums">
                        {drafted
                          ? `${share}% · ${t.share
                              .replace('{kept}', String(kept))
                              .replace('{drafted}', String(drafted))}`
                          : t.noData}
                      </dd>
                    </div>
                    <div aria-hidden="true" className="mt-1.5 h-2 rounded-full bg-brand-100">
                      <div
                        className="h-full rounded-full bg-brand-600"
                        style={{ width: `${share}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </dl>
          </section>
          <section className="card overflow-x-auto p-6">
            <h2 className="mb-4 text-xl font-semibold">{t.findings}</h2>
            {data.findings.length === 0 ? (
              <p className="text-neutral-600">{t.none}</p>
            ) : (
              <table className="w-full min-w-[32rem] text-left">
                <thead className="text-sm text-neutral-600">
                  <tr>
                    <th className="py-2 font-medium">{t.columns.finding}</th>
                    {COLUMNS.map((column) => (
                      <th key={column} className="py-2 text-right font-medium">
                        {t.columns[column]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.findings.map((row) => (
                    <tr key={row.code} className="border-t border-neutral-200">
                      <th scope="row" className="py-3 font-medium">
                        {codeName(row.code)}
                      </th>
                      {COLUMNS.map((column) => (
                        <td key={column} className="py-3 text-right tabular-nums">
                          {row[column]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
