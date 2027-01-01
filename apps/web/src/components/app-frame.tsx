'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import messages from '../messages/en.json';
import type { VoiceFocusUpdate } from '@dental/contracts';
import { useSession } from '../lib/session';
import { useVoice, useVoiceFocus } from '../lib/voice/voice-provider';
import { ActivityPanel } from './activity-panel';
import { AssistantButton, AssistantPanel, useSpaceToTalk } from './assistant-panel';
import { Icon } from './icons';

/**
 * The persistent frame every clinical screen shares (spec section K): the menu on the left, a bar
 * that stays at the top with the open patient and their alerts (outlined while a session is
 * open) and who is signed in, the session strip and the workspace. The assistant is the sphere at the top right; clicking it
 * opens its panel on the right. The menu shows icons, or icons with text; on a phone it is a bar
 * at the bottom.
 */

const t = messages.shell;

const NAV = [
  { href: '/dashboard', label: t.nav.home, permission: null, icon: 'home' },
  { href: '/patients', label: t.nav.patients, permission: 'patient.read', icon: 'patients' },
  {
    href: '/requests',
    label: t.nav.requests,
    permission: 'patient.write',
    icon: 'inbox',
  },
  { href: '/learning', label: t.nav.learning, permission: 'session.read', icon: 'learning' },
] as const;

const MENU_KEY = 'dental.menu';

/** The choice made on this device; otherwise open where there is room for it. */
function readMenuOpen() {
  if (typeof window === 'undefined') return false;
  try {
    const kept = window.localStorage.getItem(MENU_KEY);
    if (kept) return kept === 'open';
  } catch {
    // Without storage the size of the window decides.
  }
  return window.innerWidth >= 1280;
}

const menuItem =
  'flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-[1.1rem] border border-transparent text-xs font-semibold md:h-13 md:w-full md:flex-none md:flex-row md:justify-start md:gap-3.5 md:px-3.5 md:text-[0.95rem]';

export function AppFrame({
  children,
  patientBanner,
  sessionStrip,
  sessionOpen = false,
  focus,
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
}) {
  const { state, signOut } = useSession();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(readMenuOpen);
  const [activityOpen, setActivityOpen] = useState(false);
  useVoiceFocus(focus);

  const voice = useVoice();
  const { panelOpen } = voice;
  // Every page has its own frame, so a panel that stays open must not slide in again.
  const [openAtFirst, setOpenAtFirst] = useState(panelOpen);
  const headerSphere = useRef<HTMLButtonElement>(null);
  const panelSphere = useRef<HTMLButtonElement>(null);
  /** The sphere moves between the bar and the panel, and the keyboard goes with it. */
  const moveFocus = useRef(false);
  const followSphere = useCallback(() => {
    moveFocus.current = true;
  }, []);
  useSpaceToTalk(followSphere);
  useEffect(() => {
    // One panel at a time beside the page.
    if (panelOpen) setActivityOpen(false);
    else setOpenAtFirst(false);
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (panelOpen ? panelSphere : headerSphere).current?.focus({ preventScroll: true });
  }, [panelOpen]);

  if (state.status !== 'signed_in') return null;
  const { session } = state;
  // Closed, the text stays for screen readers and as the tooltip.
  const label = `truncate transition-opacity duration-200 ${menuOpen ? 'md:opacity-100' : 'md:opacity-0'}`;

  function toggleActivity() {
    if (!activityOpen) voice.closePanel();
    setActivityOpen(!activityOpen);
  }

  function toggleMenu() {
    const next = !menuOpen;
    setMenuOpen(next);
    try {
      window.localStorage.setItem(MENU_KEY, next ? 'open' : 'closed');
    } catch {
      // Remembering the choice is a convenience only.
    }
  }

  return (
    <div className="flex min-h-screen flex-col gap-3 p-3 text-base md:flex-row md:gap-4 md:p-4">
      <nav
        aria-label={t.navigation}
        className={`card sticky bottom-2 z-30 order-last flex shrink-0 gap-1 overflow-hidden p-1.5 transition-[width] duration-300 md:top-4 md:bottom-auto md:order-none md:h-[calc(100dvh-(--spacing(8)))] md:flex-col md:gap-1.5 md:p-3 ${
          menuOpen ? 'md:w-56' : 'md:w-20'
        }`}
      >
        <button
          type="button"
          onClick={toggleMenu}
          aria-expanded={menuOpen}
          title={menuOpen ? t.closeMenu : t.openMenu}
          className={`${menuItem} hidden! hover:bg-white/65 md:flex!`}
        >
          <Icon
            name="fold"
            className={`size-5.5 transition-transform duration-300 ${menuOpen ? '' : 'rotate-180'}`}
          />
          <span className={label}>{menuOpen ? t.closeMenu : t.openMenu}</span>
        </button>
        <hr className="my-1 hidden border-line md:block" />
        {NAV.filter(
          (item) => !item.permission || session.permissions.includes(item.permission)
        ).map((item) => {
          const active = pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              className={`${menuItem} ${active ? 'btn-main' : 'hover:bg-white/65'}`}
            >
              <Icon name={item.icon} className="size-5.5" />
              <span className={label}>{item.label}</span>
            </Link>
          );
        })}
        <span className="hidden flex-1 md:block" />
        <button
          type="button"
          onClick={toggleActivity}
          aria-pressed={activityOpen}
          title={messages.activity.title}
          className={`${menuItem} ${activityOpen ? 'bg-white/85' : 'hover:bg-white/65'}`}
        >
          <Icon name="activity" className="size-5.5" />
          <span className={label}>{messages.activity.title}</span>
        </button>
        <button
          type="button"
          onClick={() => void signOut()}
          title={t.signOut}
          className={`${menuItem} hover:bg-white/65`}
        >
          <Icon name="signOut" className="size-5.5" />
          <span className={label}>{t.signOut}</span>
        </button>
      </nav>

      {/* Below the wide layout the panel covers the lower part, so the page can scroll past it. */}
      <div
        className={`flex min-w-0 flex-1 flex-col gap-4 ${panelOpen ? 'pb-[62dvh] lg:pb-0' : ''}`}
      >
        <header
          className={`card-up sticky top-3 z-20 flex min-h-19 items-center gap-4 rounded-[2.4rem]! py-2 pr-2 pl-3 md:top-4 ${
            sessionOpen ? 'ring-2 ring-brand-700' : ''
          }`}
        >
          {/* Name, age, file number and alerts: in sight however far the page is scrolled. */}
          {patientBanner && (
            <section
              aria-label="Patient"
              className="max-h-[30dvh] min-w-0 flex-1 overflow-y-auto md:max-h-none"
            >
              {patientBanner}
            </section>
          )}
          <div
            className={
              patientBanner
                ? 'hidden max-w-80 min-w-0 pr-2 text-right lg:block'
                : 'min-w-0 flex-1 pl-3'
            }
          >
            <p className="truncate leading-tight font-semibold">{session.clinic.name}</p>
            <p className="truncate text-sm text-soft">
              {session.user.email} · <span className="capitalize">{session.role}</span>
            </p>
          </div>
          {voice.available && !panelOpen && (
            <AssistantButton onOpen={followSphere} buttonRef={headerSphere} />
          )}
        </header>

        {/* Session strip: time, active procedure, tooth and running material cost. */}
        {sessionStrip && (
          <section
            aria-label="Session"
            className="rounded-full border border-white bg-good-bg px-5 py-1.5 text-sm text-good"
          >
            {sessionStrip}
          </section>
        )}

        {/* Beside the page, or above it on narrow screens: it never covers the patient's alerts. */}
        <div className="flex flex-1 flex-col-reverse justify-end gap-4 xl:flex-row xl:justify-start">
          <main className="@container mx-auto w-full max-w-[110rem] min-w-0 xl:flex-1">
            {children}
          </main>
          {activityOpen && <ActivityPanel />}
        </div>
      </div>

      {voice.panelOpen && (
        <AssistantPanel
          onClose={() => {
            moveFocus.current = true;
            voice.closePanel();
          }}
          sphereRef={panelSphere}
          arriving={!openAtFirst}
        />
      )}
    </div>
  );
}
