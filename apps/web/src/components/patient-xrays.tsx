'use client';

import {
  CONSENT_PURPOSES,
  type ConsentPurpose,
  type ImageReading,
  type PatientImage,
  type PatientImages,
} from '@dental/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, COMMAND_EVENT } from '../lib/api';
import { newIdempotencyKey } from '../lib/patients';
import { useSession } from '../lib/session';
import { fileProblem } from '../lib/xrays';
import messages from '../messages/en.json';
import { inputClass, primaryButton, secondaryButton } from './patient-form';
import { XrayCopy } from './xray-copy';

/**
 * The patient's X-rays (ADR 0011): consent, upload, and what an AI suggests. Suggestions are a
 * draft beside the record; recording a finding still happens in a session.
 */

const t = messages.xrays;
const POLL_MS = 5000;
const codes: Record<string, string> = messages.sessions.codes;

const isWaiting = (image: PatientImage) =>
  image.reading?.status === 'queued' || image.reading?.status === 'running';

export function PatientXrays({ patientId, canWrite }: { patientId: string; canWrite: boolean }) {
  const { authed } = useSession();
  const [data, setData] = useState<PatientImages | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    () =>
      authed((token) => api.listImages(token, patientId))
        .then((loaded) => {
          setData(loaded);
          setLoadFailed(false);
        })
        .catch(() => setLoadFailed(true)),
    [authed, patientId]
  );
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener(COMMAND_EVENT, refresh);
    return () => window.removeEventListener(COMMAND_EVENT, refresh);
  }, [load]);

  const waiting = data?.images.some(isWaiting) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  /** Runs one change; the list reloads through COMMAND_EVENT. */
  async function change(work: (token: string) => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    try {
      await authed(work);
      return true;
    } catch (error) {
      setNotice(error instanceof ApiError && error.status === 422 ? error.message : t.failed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="xrays-title"
      className="rounded-2xl border border-neutral-200 bg-white p-6"
    >
      <h2 id="xrays-title" className="mb-4 text-xl font-semibold">
        {t.title}
      </h2>
      {notice && (
        <p role="alert" className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-amber-900">
          {notice}
        </p>
      )}
      {!data ? (
        <p className="text-neutral-500">{loadFailed ? t.loadFailed : messages.shell.loading}</p>
      ) : (
        <div className="flex flex-col gap-6">
          {canWrite && (
            <>
              <fieldset disabled={busy} className="flex flex-col gap-2">
                <legend className="mb-2 font-medium">{t.consentTitle}</legend>
                {CONSENT_PURPOSES.map((purpose: ConsentPurpose) => (
                  <label key={purpose} className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0"
                      checked={data.consents[purpose]?.granted ?? false}
                      onChange={(event) => {
                        const granted = event.target.checked;
                        void change((token) =>
                          api.recordConsent(
                            token,
                            patientId,
                            { purpose, granted },
                            newIdempotencyKey()
                          )
                        );
                      }}
                    />
                    {t.consents[purpose]}
                  </label>
                ))}
              </fieldset>
              <UploadForm
                busy={busy}
                onUpload={(file, takenOn) =>
                  change((token) =>
                    api.uploadImage(
                      token,
                      patientId,
                      { id: crypto.randomUUID(), file, takenOn },
                      newIdempotencyKey()
                    )
                  )
                }
              />
            </>
          )}
          {data.images.length === 0 && <p className="text-neutral-500">{t.none}</p>}
          {data.images.map((image) => (
            <XrayImage
              key={image.id}
              image={image}
              data={data}
              canWrite={canWrite}
              busy={busy}
              change={change}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function UploadForm({
  busy,
  onUpload,
}: {
  busy: boolean;
  onUpload: (file: File, takenOn: string) => Promise<boolean>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [takenOn, setTakenOn] = useState('');
  const problem = file ? fileProblem(file) : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || problem) return;
    const form = event.currentTarget;
    if (await onUpload(file, takenOn)) {
      form.reset();
      setFile(null);
      setTakenOn('');
    }
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="flex min-w-64 flex-1 flex-col gap-1.5">
        <span className="font-medium">{t.file}</span>
        <input
          type="file"
          accept="image/jpeg,image/png"
          aria-describedby="xray-file-hint"
          className="h-12 rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">{t.takenOn}</span>
        <input
          type="date"
          className={inputClass}
          value={takenOn}
          onChange={(event) => setTakenOn(event.target.value)}
        />
      </label>
      <button type="submit" className={primaryButton} disabled={busy || !file || problem !== null}>
        {busy ? t.uploading : t.upload}
      </button>
      <p
        id="xray-file-hint"
        className={`w-full text-sm ${problem ? 'text-red-700' : 'text-neutral-500'}`}
      >
        {problem ? t[problem] : t.fileHint}
      </p>
    </form>
  );
}

function XrayImage({
  image,
  data,
  canWrite,
  busy,
  change,
}: {
  image: PatientImage;
  data: PatientImages;
  canWrite: boolean;
  busy: boolean;
  change: (work: (token: string) => Promise<unknown>) => Promise<boolean>;
}) {
  const { authed } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [marked, setMarked] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    authed((token) => api.imageFile(token, image.id))
      .then((file) => {
        if (!active) return;
        created = URL.createObjectURL(file);
        setUrl(created);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [authed, image.id]);

  const { reading } = image;
  const canAsk = canWrite && (!reading || reading.status === 'failed');
  const { reader, consents } = data;
  const obstacle = !reader.available
    ? reader.reason && t.reasons[reader.reason]
    : consents.ai_image_analysis?.granted
      ? null
      : t.needsConsent;
  const name = image.takenOn
    ? t.takenOnDate.replace('{date}', image.takenOn)
    : t.uploadedOnDate.replace('{date}', image.uploadedAt.slice(0, 10));

  if (preparing && url) {
    return (
      <XrayCopy
        url={url}
        label={reader.label ?? ''}
        busy={busy}
        onCancel={() => setPreparing(false)}
        onSend={async (copy) => {
          const sent = await change((token) =>
            api.requestReading(token, image.id, copy, newIdempotencyKey())
          );
          if (sent) setPreparing(false);
        }}
      />
    );
  }

  return (
    <article aria-label={name} className="flex flex-col gap-3 border-t border-neutral-200 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{name}</h3>
        {canWrite && (
          <div className="flex flex-wrap gap-3">
            {canAsk && !obstacle && (
              <button
                type="button"
                className={primaryButton}
                disabled={busy || !url}
                onClick={() => setPreparing(true)}
              >
                {t.askAi}
              </button>
            )}
            <button
              type="button"
              className={secondaryButton}
              disabled={busy || isWaiting(image)}
              onClick={() => {
                const reason = window.prompt(t.removePrompt)?.trim();
                if (reason) {
                  void change((token) =>
                    api.removeImage(token, image.id, reason, newIdempotencyKey())
                  );
                }
              }}
            >
              {t.remove}
            </button>
          </div>
        )}
      </div>
      {canAsk && obstacle && <p className="text-neutral-600">{obstacle}</p>}
      {failed ? (
        <p className="text-red-700">{t.imageFailed}</p>
      ) : url ? (
        <div className="relative overflow-hidden rounded-xl bg-black">
          {/* A blob made from an authorised download; next/image cannot load it. */}
          <img src={url} alt={t.imageAlt} className="block w-full" />
          {reading?.suggestions.map(
            ({ id, tooth, box }) =>
              box && (
                <div
                  key={id}
                  aria-hidden="true"
                  className={`absolute rounded-sm border-2 border-dashed ${
                    marked === id ? 'border-yellow-300 bg-yellow-300/25' : 'border-violet-400'
                  }`}
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.width * 100}%`,
                    height: `${box.height * 100}%`,
                  }}
                >
                  <span className="absolute bottom-full left-0 bg-black/70 px-1 text-xs text-white">
                    {tooth}
                  </span>
                </div>
              )
          )}
        </div>
      ) : (
        <p className="text-neutral-500">{messages.shell.loading}</p>
      )}
      <div aria-live="polite">
        {reading && <Reading reading={reading} marked={marked} onMark={setMarked} />}
      </div>
    </article>
  );
}

function Reading({
  reading,
  marked,
  onMark,
}: {
  reading: ImageReading;
  marked: string | null;
  onMark: (id: string | null) => void;
}) {
  if (reading.status === 'queued' || reading.status === 'running') {
    return <p className="rounded-lg bg-sky-50 px-4 py-3 text-sky-900">{t.waiting}</p>;
  }
  if (reading.status === 'failed') {
    return (
      <p className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900">
        {t.readingFailed[reading.error ?? 'provider_unavailable']}
      </p>
    );
  }
  return (
    <div className="rounded-xl border-2 border-dashed border-violet-300 bg-violet-50 p-4">
      <h4 className="font-semibold text-violet-950">{t.suggestions}</h4>
      <p className="mb-3 text-sm text-violet-900">
        {t.suggestionsHint.replace('{model}', reading.model ?? reading.reader)}
      </p>
      {reading.quality && reading.quality !== 'good' && (
        <p className="mb-3 font-medium text-amber-900">{t.quality[reading.quality]}</p>
      )}
      {reading.quality !== 'unusable' && reading.suggestions.length === 0 && (
        <p>{t.noSuggestions}</p>
      )}
      <ul className="grid gap-2 sm:grid-cols-2">
        {reading.suggestions.map((each) => (
          <li key={each.id}>
            <button
              type="button"
              aria-pressed={marked === each.id}
              onClick={() => onMark(marked === each.id ? null : each.id)}
              className={`w-full rounded-lg border bg-white px-3 py-2 text-left ${
                marked === each.id
                  ? 'border-violet-600 ring-1 ring-violet-600'
                  : 'border-violet-200'
              }`}
            >
              <span className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">
                  {t.tooth
                    .replace('{tooth}', each.tooth)
                    .replace('{finding}', codes[each.code] ?? each.code)}
                </span>
                <span className="text-sm text-neutral-600">{t.certainty[each.certainty]}</span>
              </span>
              {each.note && <span className="block text-sm text-neutral-600">{each.note}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
