'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';
import type { VoiceFocusUpdate } from '@dental/contracts';
import { useSession } from '../lib/session';
import { useVoiceFocus } from '../lib/voice/voice-provider';
import { ActivityRail } from './activity-rail';
import { Icon } from './icons';
import { VoiceBar } from './voice-bar';

/**
 * The persistent frame every clinical screen shares (spec section K): who is signed in and
 * where, the patient banner (coloured while a session is open), the session strip, the
 * workspace, the activity rail, and the voice bar, which the voice milestones fill.
 */

const t = messages.shell;

const NAV = [
  { href: '/dashboard', label: t.nav.home, permission: null, icon: 'home' },
  { href: '/patients', label: t.nav.patients, permission: 'patient.read', icon: 'patients' },
  { href: '/learning', label: t.nav.learning, permission: 'session.read', icon: 'learning' },
] as const;

export function AppFrame({
  children,
  patientBanner,
  sessionStrip,
  sessionOpen = false,
  focus,
  activity = true,
}: {
  children: ReactNode;
  /** The open patient, shown in the banner on every screen of that patient. */
  patientBanner?: ReactNode;
  /** The open session: time, chief complaint, later the active procedure and running cost. */
  sessionStrip?: ReactNode;
  /** Colours the patient banner, so an open session is never missed. */
  sessionOpen?: boolean;
  /** What voice commands refer to on this screen; undefined leaves the focus as it was. */
  focus?: VoiceFocusUpdate;
  /** Off on screens that need the whole width. */
  activity?: boolean;
}) {
  const { state, signOut } = useSession();
  const pathname = usePathname();
  useVoiceFocus(focus);
  if (state.status !== 'signed_in') return null;
  const { session } = state;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-base">
      <div className="flex flex-1 flex-col lg:flex-row">
        <nav
          aria-label={t.navigation}
          className="flex shrink-0 gap-1 bg-white/80 px-3 py-2 lg:sticky lg:top-0 lg:h-screen lg:w-24 lg:flex-col lg:items-center lg:gap-3 lg:px-2 lg:py-6"
        >
          <span
            aria-hidden="true"
            className="mr-2 size-11 shrink-0 rounded-full border-[11px] border-brand-600 lg:mr-0 lg:mb-6"
          />
          {NAV.filter(
            (item) => !item.permission || session.permissions.includes(item.permission)
          ).map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-12 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2 text-xs font-medium lg:w-20 lg:flex-none ${
                  active ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-brand-50'
                }`}
              >
                <Icon name={item.icon} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-4 lg:px-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-3">
              <span className="text-lg font-semibold">{session.clinic.name}</span>
              <span className="hidden text-sm text-slate-600 sm:inline">{messages.app.name}</span>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-slate-600">
                {session.user.email} · <span className="capitalize">{session.role}</span>
              </span>
              <button
                type="button"
                onClick={() => void signOut()}
                className="h-11 rounded-full bg-white px-4 text-sm font-medium hover:bg-brand-50"
              >
                {t.signOut}
              </button>
            </div>
          </header>

          {/* Patient banner: name, age, file number and alerts once a patient is open. */}
          {patientBanner && (
            <section
              aria-label="Patient"
              className={`card px-5 py-4 ${sessionOpen ? 'ring-2 ring-brand-500' : ''}`}
            >
              {patientBanner}
            </section>
          )}
          {/* Session strip: time, active procedure, tooth and running material cost. */}
          {sessionStrip && (
            <section
              aria-label="Session"
              className="rounded-2xl bg-emerald-100 px-5 py-2.5 text-sm text-emerald-950"
            >
              {sessionStrip}
            </section>
          )}
          <main className="mx-auto w-full max-w-[96rem] min-w-0 flex-1 py-2">{children}</main>
        </div>
        {activity && <ActivityRail />}
      </div>

      {/* Voice bar: microphone state, live transcript and the last acknowledgement. */}
      <footer
        aria-label="Voice"
        className="sticky bottom-0 z-10 border-t border-slate-200 bg-white px-4 py-3 text-sm text-slate-600"
      >
        <VoiceBar />
      </footer>
    </div>
  );
}
