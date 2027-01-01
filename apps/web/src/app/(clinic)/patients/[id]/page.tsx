'use client';

import type { HistoryEntry, Patient, PatientChart, PatientHistory } from '@dental/contracts';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AppFrame } from '../../../../components/app-frame';
import {
  FormActions,
  PatientFormFields,
  secondaryButton,
} from '../../../../components/patient-form';
import { PatientBanner } from '../../../../components/patient-banner';
import { PatientHistorySection } from '../../../../components/patient-history';
import { PatientSessions } from '../../../../components/patient-sessions';
import { PatientXrays } from '../../../../components/patient-xrays';
import { Icon, type IconName } from '../../../../components/icons';
import { RequireSession } from '../../../../components/require-session';
import { ToothChart } from '../../../../components/tooth-chart';
import { TreatmentPlanCard } from '../../../../components/treatment-plan';
import { api, ApiError, COMMAND_EVENT } from '../../../../lib/api';
import { statesOf } from '../../../../lib/chart';
import {
  fieldErrors,
  formFrom,
  newIdempotencyKey,
  updateBody,
  type PatientForm,
} from '../../../../lib/patients';
import { useSession } from '../../../../lib/session';
import messages from '../../../../messages/en.json';

const t = messages.patients;
const p = messages.profile;

type Tab = keyof typeof p.tabs;
const TABS: { tab: Tab; icon: IconName }[] = [
  { tab: 'overview', icon: 'overview' },
  { tab: 'xrays', icon: 'xray' },
  { tab: 'plan', icon: 'plan' },
  { tab: 'history', icon: 'history' },
  { tab: 'details', icon: 'person' },
];

export default function PatientPage() {
  return (
    <RequireSession>
      <PatientProfile />
    </RequireSession>
  );
}

function PatientProfile() {
  const { id } = useParams<{ id: string }>();
  const asked = useSearchParams().get('tab');
  const { state, authed } = useSession();
  const [patient, setPatient] = useState<Patient | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<PatientForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const permissions = state.status === 'signed_in' ? state.session.permissions : [];
  const canEdit = permissions.includes('patient.write');
  // History is clinical content: receptionists cannot see it (ADR 0002).
  const canReadHistory = permissions.includes('session.read');
  const canWriteHistory = permissions.includes('history.write');
  const [history, setHistory] = useState<PatientHistory | null>(null);
  const [activeAllergies, setActiveAllergies] = useState<HistoryEntry[] | null>(null);
  const [includeEnded, setIncludeEnded] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!canReadHistory) return;
    try {
      const loaded = await authed((token) => api.getHistory(token, id, includeEnded));
      setHistory(loaded);
      setActiveAllergies(loaded.allergies.filter((entry) => entry.status === 'active'));
    } catch {
      setHistory(null);
    }
  }, [authed, canReadHistory, id, includeEnded]);

  // A command confirmed by voice may change the plan, the history or the chart: reload them.
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    void loadHistory();
    const refresh = () => {
      setRefreshKey((key) => key + 1);
      void loadHistory();
    };
    window.addEventListener(COMMAND_EVENT, refresh);
    return () => window.removeEventListener(COMMAND_EVENT, refresh);
  }, [loadHistory]);

  const load = useCallback(
    () =>
      authed((token) => api.getPatient(token, id))
        .then((loaded) => {
          setPatient(loaded);
          setLoadError(null);
          return loaded;
        })
        .catch((error: unknown) => {
          setLoadError(
            error instanceof ApiError && error.status === 404
              ? t.notFound
              : error instanceof ApiError && error.status === 403
                ? t.noPermission
                : t.failed
          );
          return null;
        }),
    [authed, id]
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function save(body: Record<string, unknown>) {
    if (!patient) return;
    setBusy(true);
    setNotice(null);
    try {
      const updated = await authed((token) =>
        api.updatePatient(token, patient.id, body, newIdempotencyKey())
      );
      setPatient(updated);
      setEditing(false);
      setErrors({});
    } catch (error) {
      setErrors(fieldErrors(error));
      if (error instanceof ApiError && error.code === 'version_conflict') {
        const latest = await load();
        if (latest) setForm(formFrom(latest));
        setNotice(t.conflict);
      } else if (!(error instanceof ApiError && error.code === 'validation_failed')) {
        setNotice(t.failed);
      }
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <AppFrame focus={{ patientId: null }}>
        <p className="text-stop">{loadError}</p>
        <Link href="/patients" className="mt-4 inline-block text-soft underline">
          {t.back}
        </Link>
      </AppFrame>
    );
  }
  if (!patient) {
    return (
      <AppFrame>
        <p className="text-soft">{messages.shell.loading}</p>
      </AppFrame>
    );
  }

  const archived = patient.status === 'archived';
  // Without clinical access only the details are there to see.
  const tabs = TABS.filter(({ tab }) => canReadHistory || tab === 'details');
  const tab = tabs.find((each) => each.tab === asked)?.tab ?? tabs[0]!.tab;
  return (
    <AppFrame
      focus={{ patientId: patient.id }}
      patientBanner={
        <PatientBanner patient={patient} allergies={canReadHistory ? activeAllergies : null} />
      }
    >
      <div className="flex flex-col gap-4">
        <nav aria-label={p.sections} className="card flex gap-1 overflow-x-auto rounded-full! p-1">
          {tabs.map(({ tab: each, icon }) => (
            <Link
              key={each}
              href={`/patients/${patient.id}?tab=${each}`}
              scroll={false}
              aria-current={tab === each ? 'page' : undefined}
              className={`flex h-10 shrink-0 items-center gap-2 rounded-full border border-transparent px-5 font-medium ${
                tab === each ? 'bg-white shadow-sm' : 'hover:bg-white/60'
              }`}
            >
              <Icon name={icon} />
              {p.tabs[each]}
            </Link>
          ))}
        </nav>

        {notice && (
          <p role="alert" className="rounded-2xl bg-wait-bg px-4 py-3 text-wait">
            {notice}
          </p>
        )}

        {tab === 'details' && (
          <section className="card p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">{t.details}</h2>
              {canEdit && !editing && (
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => {
                      setForm(formFrom(patient));
                      setErrors({});
                      setEditing(true);
                    }}
                  >
                    {t.edit}
                  </button>
                  <button
                    type="button"
                    className={secondaryButton}
                    disabled={busy}
                    onClick={() => {
                      if (archived || window.confirm(t.archiveConfirm)) {
                        void save({
                          version: patient.version,
                          status: archived ? 'active' : 'archived',
                        });
                      }
                    }}
                  >
                    {archived ? t.restore : t.archive}
                  </button>
                </div>
              )}
            </div>

            {editing && form ? (
              <form
                className="flex flex-col gap-4"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  void save(updateBody(patient, form));
                }}
              >
                <PatientFormFields
                  form={form}
                  onChange={setForm}
                  errors={errors}
                  nationalIdMasked={patient.nationalId}
                />
                <FormActions busy={busy} onCancel={() => setEditing(false)} />
              </form>
            ) : (
              <dl className="grid gap-5 sm:grid-cols-3">
                <Detail label={t.birthDate}>{patient.birthDate}</Detail>
                <Detail label={t.sex}>
                  {t.sexOptions[patient.sex as keyof typeof t.sexOptions] ?? patient.sex}
                </Detail>
                <Detail label={t.fileNumber}>#{patient.fileNumber}</Detail>
                <Detail label={t.phone}>{patient.phone ?? t.notSet}</Detail>
                <Detail label={t.email}>{patient.email ?? t.notSet}</Detail>
                <Detail label={t.nationalId}>
                  <span className="font-mono">{patient.nationalId ?? t.notSet}</span>
                </Detail>
              </dl>
            )}
          </section>
        )}

        {tab === 'overview' && (
          <>
            <PatientChartCards key={`chart-${refreshKey}`} patientId={patient.id}>
              <PatientSessions
                patientId={patient.id}
                canStart={permissions.includes('session.write') && !archived}
              />
            </PatientChartCards>
          </>
        )}
        {tab === 'xrays' && (
          <PatientXrays
            patientId={patient.id}
            canWrite={permissions.includes('session.write') && !archived}
          />
        )}
        {tab === 'plan' && (
          <TreatmentPlanCard
            key={`plan-${refreshKey}`}
            patientId={patient.id}
            canEdit={permissions.includes('plan.write') && !archived}
          />
        )}

        {tab === 'history' && history && (
          <PatientHistorySection
            patientId={patient.id}
            history={history}
            canWrite={canWriteHistory && !archived}
            includeEnded={includeEnded}
            onIncludeEndedChange={setIncludeEnded}
            onChanged={() => void loadHistory()}
          />
        )}
      </div>
    </AppFrame>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-soft">{label}</dt>
      <dd className="text-xl">{children}</dd>
    </div>
  );
}

/** The chart as it stands, read-only; it changes only within a session or an X-ray review. */
function PatientChartCards({ patientId, children }: { patientId: string; children: ReactNode }) {
  const { authed } = useSession();
  const [chart, setChart] = useState<PatientChart | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    authed((token) => api.getChart(token, patientId))
      .then((loaded) => active && setChart(loaded))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [authed, patientId]);

  const states = statesOf(chart?.entries ?? []);
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_18rem]">
      <section className="card @container flex min-w-0 flex-col p-5 lg:min-h-[calc(100dvh-(--spacing(48)))]">
        <h2 className="sr-only">{t.chartTitle}</h2>
        {!chart ? (
          <p className="text-soft">{failed ? t.chartFailed : messages.shell.loading}</p>
        ) : (
          <>
            <ToothChart entries={chart.entries} positions={chart.positions} first="model" />
          </>
        )}
      </section>
      <div className="flex flex-col gap-4 lg:@3xl:max-h-[calc(100dvh-(--spacing(48)))]">
        {children}
        {chart && (
          // A long list scrolls in its own card, so the page itself stays still.
          <section className="card flex min-h-40 flex-col p-5">
            <h2 className="text-xl font-semibold">{p.states}</h2>
            <p className="mb-3 text-sm text-soft">{p.statesHint}</p>
            {states.length === 0 && <p className="text-soft">{p.noStates}</p>}
            <ul className="-mr-2 flex flex-col gap-3 overflow-y-auto pr-2" tabIndex={0}>
              {states.map(({ state, teeth }) => (
                <li key={state} title={teeth.join(', ')}>
                  <span className="flex justify-between gap-3">
                    <span className="font-medium">
                      {messages.sessions.codes[state as keyof typeof messages.sessions.codes] ??
                        state}
                    </span>
                    <span className="text-sm text-soft tabular-nums">
                      {p.teeth.replace('{count}', String(teeth.length))}
                    </span>
                  </span>
                  <span
                    className="mt-1.5 block h-2.5 rounded-full bg-brand-800/15"
                    aria-hidden="true"
                  >
                    <span
                      className="block h-full rounded-full bg-brand-700"
                      style={{ width: `${(teeth.length / 32) * 100}%` }}
                    />
                  </span>
                  <span className="mt-1 block text-sm text-soft">{teeth.join(', ')}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
