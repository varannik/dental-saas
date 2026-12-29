'use client';

import type { ActivityEntry } from '@dental/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, COMMAND_EVENT } from '../lib/api';
import { useSession } from '../lib/session';
import messages from '../messages/en.json';

/**
 * The activity panel (spec section K), opened from the menu: the signed-in user's last ten executed commands, newest
 * first, refreshed after every command. Undo arrives with the voice layer (V6).
 */

const t = messages.activity;

export function ActivityPanel() {
  const { authed } = useSession();
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);

  const load = useCallback(() => {
    void authed((token) => api.activity(token))
      .then((result) => setEntries(result.entries))
      .catch(() => setEntries([]));
  }, [authed]);

  useEffect(() => {
    load();
    window.addEventListener(COMMAND_EVENT, load);
    return () => window.removeEventListener(COMMAND_EVENT, load);
  }, [load]);

  return (
    <aside
      aria-label={t.title}
      className="card-up w-full shrink-0 self-start p-4 xl:sticky xl:top-26 xl:max-h-[calc(100dvh-(--spacing(30)))] xl:w-64 xl:overflow-y-auto"
    >
      <h2 className="mb-2 px-2 text-lg font-semibold">{t.title}</h2>
      <ol className="flex flex-col divide-y divide-line">
        {entries === null ? (
          <li className="px-2 text-sm text-soft">{messages.shell.loading}</li>
        ) : entries.length === 0 ? (
          <li className="px-2 text-sm text-soft">{t.none}</li>
        ) : (
          entries.map((entry) => <Entry key={entry.id} entry={entry} />)
        )}
      </ol>
    </aside>
  );
}

function Entry({ entry }: { entry: ActivityEntry }) {
  const label = t.types[entry.type as keyof typeof t.types] ?? entry.type;
  const href = entry.sessionId
    ? `/sessions/${entry.sessionId}`
    : entry.patientId
      ? `/patients/${entry.patientId}`
      : null;
  const body = (
    <>
      <span className="block font-medium">{label}</span>
      <span className="block text-sm text-soft">
        {new Date(entry.at).toLocaleTimeString('en-GB', { timeStyle: 'short' })}
        {entry.tooth && ` · ${t.tooth.replace('{tooth}', entry.tooth)}`}
        {entry.source === 'voice' && ` · ${t.voice}`}
      </span>
    </>
  );
  return (
    <li>
      {href ? (
        <Link
          href={href}
          className="block min-h-11 rounded-2xl px-2 py-2 text-sm hover:bg-brand-100"
        >
          {body}
        </Link>
      ) : (
        <div className="min-h-11 px-2 py-2 text-sm">{body}</div>
      )}
    </li>
  );
}
