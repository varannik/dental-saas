'use client';

import Link from 'next/link';
import { AssistantOrb } from '../components/assistant-orb';
import { Icon, type IconName } from '../components/icons';
import { useSession } from '../lib/session';
import messages from '../messages/en.json';

/**
 * The public landing page. A placeholder: it says what the product does today and leads to
 * sign-in. Its real content is still to come from the product owner.
 */

const t = messages.landing;
const POINTS: { key: keyof typeof t.points; icon: IconName }[] = [
  { key: 'voice', icon: 'person' },
  { key: 'model', icon: 'tooth' },
  { key: 'control', icon: 'check' },
];

export default function LandingPage() {
  const { state } = useSession();
  const signedIn = state.status === 'signed_in';
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <span className="text-lg font-semibold">{messages.app.name}</span>
        <Link
          href={signedIn ? '/dashboard' : '/sign-in'}
          className="flex h-11 items-center rounded-full btn-quiet px-5 font-medium"
        >
          {signedIn ? t.open : t.signIn}
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 pb-6">
        <section className="card grid items-center gap-8 p-8 sm:p-12 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-5">
            <h1 className="max-w-3xl text-4xl font-semibold text-balance tracking-tight sm:text-5xl">
              {t.title}
            </h1>
            <p className="max-w-2xl text-lg text-soft">{t.lead}</p>
            <Link
              href={signedIn ? '/dashboard' : '/sign-in'}
              className="flex h-12 w-fit items-center gap-2 rounded-full btn-main px-6 font-semibold"
            >
              {signedIn ? t.open : t.signIn}
              <Icon name="arrow" />
            </Link>
          </div>
          <AssistantOrb className="mx-auto w-full max-w-sm" />
        </section>
        <ul className="grid gap-6 md:grid-cols-3">
          {POINTS.map(({ key, icon }) => (
            <li key={key} className="card flex flex-col gap-2 p-6">
              <Icon name={icon} className="size-7 text-brand-800" />
              <h2 className="text-lg font-semibold">{t.points[key].title}</h2>
              <p className="text-soft">{t.points[key].text}</p>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
