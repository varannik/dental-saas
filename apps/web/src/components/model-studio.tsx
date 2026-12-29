'use client';

import {
  PERMANENT_TEETH,
  type PatientChart,
  type PatientImage,
  type PatientImages,
} from '@dental/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { newIdempotencyKey } from '../lib/patients';
import {
  draftFrom,
  lineProblem,
  linesOf,
  previewEntries,
  previewPositions,
  reviewBody,
  type Draft,
  type FindingLine,
  type PositionLine,
} from '../lib/review';
import { useSession } from '../lib/session';
import { imageName, isWaiting } from '../lib/xrays';
import messages from '../messages/en.json';
import { shortName } from './finding-select';
import { Icon } from './icons';
import { finalButton } from './patient-form';
import { lineName, positionText, ReviewLine } from './review-lines';
import { ReviewLog } from './review-log';
import { modelGrid, ToothChart3D, type Callout } from './tooth-chart-3d';
import { XrayCopy } from './xray-copy';
import { useImageUrl, XrayViewer } from './xray-viewer';

/**
 * Where an X-ray becomes the patient's 3D model (ADR 0012): the AI's draft on the model and on
 * the image, the dentist's answer to each line, and, once submitted, the log of both.
 */

const t = messages.studio;
const STEPS = ['xray', 'draft', 'review', 'record'] as const;

export function ModelStudio({
  image,
  data,
  chart,
  onChanged,
}: {
  image: PatientImage;
  data: PatientImages;
  chart: PatientChart;
  /** Resolves when the image and the chart are loaded again. */
  onChanged: () => Promise<void>;
}) {
  const { state, authed } = useSession();
  const permissions = state.status === 'signed_in' ? state.session.permissions : [];
  const { review } = image;
  const waiting = isWaiting(image);
  const reading = image.reading?.status === 'done' ? image.reading : null;
  const canAsk = permissions.includes('session.write') && !review && !waiting && !reading;
  const editable = permissions.includes('diagnosis.write') && !review && !waiting;

  const picture = useImageUrl(image.id);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(reading));
  const [tooth, setTooth] = useState<string | null>(null);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // A draft that arrives joins what the dentist already added by hand.
  const readingId = reading?.id ?? null;
  const [drafted, setDrafted] = useState(readingId);
  if (drafted !== readingId) {
    setDrafted(readingId);
    const fresh = draftFrom(reading);
    setDraft((before) => ({
      findings: [...fresh.findings, ...before.findings.filter((line) => !line.suggestion)],
      positions: [...fresh.positions, ...before.positions.filter((line) => !line.suggestion)],
    }));
    setChecked(false);
  }

  const lines = [...draft.findings, ...draft.positions];
  const left = lines.filter((line) => lineProblem(line, draft)).length;
  const dirty = editable && lines.some((line) => !line.suggestion || line.status !== 'open');
  useLeaveWarning(dirty);

  /** Every edit asks for a new look at the whole mouth. */
  const edit = useCallback((change: (draft: Draft) => Draft) => {
    setChecked(false);
    setDraft(change);
  }, []);
  const changeLine = (key: string, change: Partial<FindingLine> & Partial<PositionLine>) => {
    if (change.tooth) setTooth(change.tooth);
    edit((before) => ({
      findings: before.findings.map((line) => (line.key === key ? { ...line, ...change } : line)),
      positions: before.positions.map((line) => (line.key === key ? { ...line, ...change } : line)),
    }));
  };
  const removeLine = (key: string) =>
    edit((before) => ({
      findings: before.findings.filter((line) => line.key !== key),
      positions: before.positions.filter((line) => line.key !== key),
    }));

  const show = useCallback(
    (key: string | null) => {
      setOpenLine(key);
      const line = [...draft.findings, ...draft.positions].find((each) => each.key === key);
      if (line) setTooth(line.tooth);
    },
    [draft]
  );
  const pickTooth = useCallback(
    (picked: string) => {
      setTooth(picked);
      const line = [...draft.findings, ...draft.positions].find((each) => each.tooth === picked);
      setOpenLine(line?.key ?? null);
    },
    [draft]
  );

  function add(kind: 'finding' | 'position') {
    if (!tooth) return;
    const own = { key: crypto.randomUUID(), suggestion: null, status: 'kept' as const, tooth };
    edit((before) =>
      kind === 'finding'
        ? {
            ...before,
            findings: [...before.findings, { ...own, code: 'caries', surfaces: [], note: '' }],
          }
        : { ...before, positions: [...before.positions, { ...own, tip: 0, level: 'in_line' }] }
    );
    setOpenLine(own.key);
  }

  async function run(work: (token: string) => Promise<unknown>, failed: string): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    try {
      await authed(work);
      await onChanged();
      return true;
    } catch (error) {
      setNotice(error instanceof ApiError && error.status === 422 ? error.message : failed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const [layer, setLayer] = useState<keyof typeof t.layers.hints>('analysis');
  const model = useMemo(() => {
    // A finished review is shown from the record, like the lines it was made of.
    const { findings, positions }: Draft = review ? linesOf(review) : draft;
    const lines = {
      findings: layer === 'analysis' ? findings : [],
      positions: layer === 'health' ? [] : positions,
    };
    const placed = previewPositions({ findings, positions: lines.positions });
    const moved = new Set(placed.map((each) => each.tooth));
    const callouts = new Map<string, Callout>();
    const say = (line: FindingLine | PositionLine, text: string, state: string | null) => {
      if (line.status === 'rejected') return;
      const before = callouts.get(line.tooth);
      callouts.set(line.tooth, {
        tooth: line.tooth,
        text: before ? `${before.text}, ${text}` : text,
        state: before?.state ?? state,
        ...(!review && {
          answer: line.status === 'open' || before?.answer === 'open' ? 'open' : 'kept',
        }),
      });
    };
    lines.findings.forEach((line) => say(line, shortName(lineName(line)), line.code));
    lines.positions.forEach((line) =>
      say(line, layer === 'alignment' ? positionText(line) : t.position, null)
    );
    return {
      entries: review ? chart.entries : previewEntries(chart.entries, lines.findings),
      positions: [...chart.positions.filter((each) => !moved.has(each.tooth)), ...placed],
      // The chart itself says what it holds.
      callouts: layer === 'health' ? undefined : [...callouts.values()],
    };
  }, [review, chart, draft, layer]);

  const marks = draft.findings.flatMap((line) =>
    line.suggestion?.box && line.status !== 'rejected'
      ? [{ key: line.key, tooth: line.tooth, box: line.suggestion.box }]
      : []
  );
  const obstacle = !data.reader.available
    ? data.reader.reason && messages.xrays.reasons[data.reader.reason]
    : data.consents.ai_image_analysis?.granted
      ? null
      : messages.xrays.needsConsent;
  const becomesExample =
    reading !== null &&
    data.consents.ai_image_analysis?.granted === true &&
    data.consents.ai_training?.granted === true;
  const step = review ? 4 : reading || dirty ? 2 : 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-semibold">{t.title}</h1>
          <p className="text-soft">{imageName(image)}</p>
        </div>
        <ol aria-label={t.steps.label} className="flex flex-wrap gap-2">
          {STEPS.map((each, index) => (
            <li
              key={each}
              aria-current={index === step ? 'step' : undefined}
              className={`flex h-9 items-center gap-2 rounded-full px-4 text-sm font-medium ${
                index === step
                  ? 'btn-main'
                  : index < step && !(each === 'draft' && !reading && !review?.readingId)
                    ? 'bg-brand-200 text-brand-800'
                    : 'bg-white/60 text-soft'
              }`}
            >
              {index + 1}. {t.steps[each]}
            </li>
          ))}
        </ol>
      </div>

      {notice && (
        <p role="alert" className="rounded-2xl bg-wait-bg px-5 py-3 text-wait">
          {notice}
        </p>
      )}
      <div aria-live="polite" className="empty:hidden">
        {waiting && <p className="well px-5 py-3 font-medium">{messages.xrays.waiting}</p>}
      </div>

      {preparing && picture.url ? (
        <section className="card p-6">
          <XrayCopy
            url={picture.url}
            label={data.reader.label ?? ''}
            busy={busy}
            onCancel={() => setPreparing(false)}
            onSend={async (copy) => {
              const sent = await run(
                (token) => api.requestReading(token, image.id, copy, newIdempotencyKey()),
                messages.xrays.failed
              );
              if (sent) setPreparing(false);
            }}
          />
        </section>
      ) : (
        <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_21rem] @6xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_20rem]">
          {/* Side by side with the X-ray where there is room, so one is checked against the other. */}
          <div className="flex min-w-0 flex-col gap-4 @6xl:contents">
            <section
              aria-label={t.model}
              className="card @container flex min-w-0 flex-col p-5 lg:min-h-[calc(100dvh-(--spacing(57)))]"
            >
              <div className={modelGrid}>
                <h2 className="self-center text-xl font-semibold">{t.model}</h2>
                <ToothChart3D
                  entries={model.entries}
                  positions={model.positions}
                  callouts={model.callouts}
                  draft={!review && layer !== 'health' && lines.length > 0}
                  tabs={
                    <div className="w-full">
                      <div
                        role="group"
                        aria-label={t.layers.label}
                        className="flex flex-wrap gap-1 pb-1"
                      >
                        {(['analysis', 'health', 'alignment'] as const).map((each) => (
                          <button
                            key={each}
                            type="button"
                            aria-pressed={layer === each}
                            onClick={() => setLayer(each)}
                            className={`flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium ${
                              layer === each ? 'btn-main' : 'text-soft hover:bg-white'
                            }`}
                          >
                            {layer === each && <Icon name="tooth" />}
                            {each === 'analysis' && !reading && !review?.readingId
                              ? t.layers.byHand
                              : t.layers[each]}
                          </button>
                        ))}
                      </div>
                      <p className="text-sm text-soft">{t.layers.hints[layer]}</p>
                    </div>
                  }
                  selected={tooth}
                  onSelect={pickTooth}
                />
              </div>
            </section>
            <XrayViewer
              url={picture.url}
              failed={picture.failed}
              marks={review ? [] : marks}
              selected={openLine}
              onSelect={show}
            />
          </div>

          {review ? (
            <ReviewLog review={review} />
          ) : (
            <section
              aria-labelledby="lines-title"
              className="card flex flex-col gap-3 p-5 lg:max-h-[calc(100dvh-(--spacing(57)))] lg:overflow-y-auto"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="lines-title" className="text-xl font-semibold">
                  {editable ? t.lines : t.linesReadOnly}
                </h2>
                {editable && lines.length > 0 && (
                  <span className="text-sm text-soft tabular-nums">
                    {t.answered
                      .replace('{done}', String(lines.length - left))
                      .replace('{total}', String(lines.length))}
                  </span>
                )}
              </div>

              {canAsk && (
                <div className="flex flex-col well gap-3 p-4">
                  {image.reading?.status === 'failed' && (
                    <p>
                      {messages.xrays.readingFailed[image.reading.error ?? 'provider_unavailable']}
                    </p>
                  )}
                  {obstacle ? (
                    <p>{obstacle}</p>
                  ) : (
                    <button
                      type="button"
                      className="h-12 rounded-full btn-main px-6 font-semibold disabled:opacity-60"
                      disabled={busy || !picture.url}
                      onClick={() => setPreparing(true)}
                    >
                      {messages.xrays.askAi}
                    </button>
                  )}
                </div>
              )}
              {reading && (
                <p className="text-sm text-soft">
                  {messages.xrays.suggestionsHint.replace(
                    '{model}',
                    reading.model ?? reading.reader
                  )}
                </p>
              )}
              {reading?.quality && reading.quality !== 'good' && (
                <p className="font-medium text-wait">{messages.xrays.quality[reading.quality]}</p>
              )}
              {reading && reading.quality !== 'unusable' && reading.suggestions.length === 0 && (
                <p>{messages.xrays.noSuggestions}</p>
              )}
              {!editable && !waiting && (
                <p className="rounded-2xl bg-wait-bg px-4 py-3 text-wait">{t.viewOnly}</p>
              )}

              {editable && (
                <div className="flex flex-col gap-3 well p-4">
                  <p className="text-sm text-soft">{reading ? t.pickTooth : t.handOnly}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={t.toAdd}
                      className="h-11 flex-1 rounded-full border border-line bg-white px-3 font-semibold"
                      value={tooth ?? ''}
                      onChange={(event) => pickTooth(event.target.value)}
                    >
                      <option value="" disabled>
                        {t.chooseTooth}
                      </option>
                      {[...PERMANENT_TEETH.upper, ...PERMANENT_TEETH.lower].map((each) => (
                        <option key={each} value={each}>
                          {t.selected.replace('{tooth}', each)}
                        </option>
                      ))}
                    </select>
                    {(['finding', 'position'] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        disabled={!tooth}
                        onClick={() => add(kind)}
                        className="flex h-11 items-center gap-1 rounded-full btn-quiet px-4 text-sm font-semibold"
                      >
                        <Icon name="plus" className="size-4" />
                        {kind === 'finding' ? t.addFinding : t.addPosition}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {lines.length > 0 && (
                <ul className="flex flex-col gap-3">
                  {lines.map((line) => (
                    <ReviewLine
                      key={line.key}
                      line={line}
                      draft={draft}
                      open={openLine === line.key}
                      editable={editable}
                      onOpen={(open) => show(open ? line.key : null)}
                      onChange={(change) => changeLine(line.key, change)}
                      onRemove={() => removeLine(line.key)}
                    />
                  ))}
                </ul>
              )}

              {editable && (
                <div className="flex flex-col gap-3 border-t border-line pt-4">
                  <label className="flex items-start gap-3 font-medium">
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0"
                      checked={checked}
                      onChange={(event) => setChecked(event.target.checked)}
                    />
                    {t.wholeMouth}
                  </label>
                  {left > 0 && (
                    <p className="text-sm font-medium text-wait">
                      {left === 1 ? t.leftOne : t.left.replace('{count}', String(left))}
                    </p>
                  )}
                  <button
                    type="button"
                    className={finalButton}
                    disabled={busy || !checked || left > 0}
                    onClick={() =>
                      void run(
                        (token) =>
                          api.reviewImage(
                            token,
                            image.id,
                            reviewBody(readingId, draft),
                            newIdempotencyKey()
                          ),
                        t.failed
                      )
                    }
                  >
                    {busy ? t.submitting : t.submit}
                  </button>
                  <p className="text-sm text-soft">{t.submitHint}</p>
                  <p className="text-sm text-soft">
                    {becomesExample ? t.example.yes : t.example.no}
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/** Asks before unsaved work is lost: closing the tab, or a link inside the app. */
function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const closing = (event: BeforeUnloadEvent) => event.preventDefault();
    const leaving = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.('a[href]');
      if (link && !window.confirm(t.leave)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', closing);
    document.addEventListener('click', leaving, true);
    return () => {
      window.removeEventListener('beforeunload', closing);
      document.removeEventListener('click', leaving, true);
    };
  }, [dirty]);
}
