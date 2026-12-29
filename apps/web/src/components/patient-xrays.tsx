'use client';

import {
  CONSENT_PURPOSES,
  type ConsentPurpose,
  type PatientImage,
  type PatientImages,
} from '@dental/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, COMMAND_EVENT } from '../lib/api';
import { newIdempotencyKey } from '../lib/patients';
import { useSession } from '../lib/session';
import { fileProblem, imageName, isWaiting, READING_POLL_MS } from '../lib/xrays';
import messages from '../messages/en.json';
import { inputClass, primaryButton, secondaryButton } from './patient-form';
import { Icon } from './icons';
import { reviewSummary } from './review-log';
import { useImageUrl } from './xray-viewer';

/**
 * The patient's X-rays (ADR 0011): consent, upload, and where each one stands. Reading and
 * reviewing one happens on its own page (model-studio.tsx).
 */

const t = messages.xrays;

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
    const timer = setInterval(() => void load(), READING_POLL_MS);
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
    <section aria-labelledby="xrays-title" className="card p-6">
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
          <div className="grid gap-4 lg:grid-cols-2">
            {data.images.map((image) => (
              <XrayCard
                key={image.id}
                image={image}
                patientId={patientId}
                canWrite={canWrite}
                busy={busy}
                onRemove={(reason) =>
                  void change((token) =>
                    api.removeImage(token, image.id, reason, newIdempotencyKey())
                  )
                }
              />
            ))}
          </div>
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

function XrayCard({
  image,
  patientId,
  canWrite,
  busy,
  onRemove,
}: {
  image: PatientImage;
  patientId: string;
  canWrite: boolean;
  busy: boolean;
  onRemove: (reason: string) => void;
}) {
  const { url, failed } = useImageUrl(image.id);
  const { reading, review } = image;
  const status = review
    ? 'reviewed'
    : !reading
      ? 'none'
      : isWaiting(image)
        ? 'waiting'
        : reading.status === 'done'
          ? 'ready'
          : 'failed';
  const name = imageName(image);
  return (
    <article aria-label={name} className="flex flex-col gap-3 rounded-2xl bg-slate-50 p-4">
      <div className="flex aspect-[2/1] items-center justify-center overflow-hidden rounded-xl bg-brand-950 text-sm text-white">
        {url ? (
          // A blob made from an authorised download; next/image cannot load it.
          <img src={url} alt={t.imageAlt} className="size-full object-cover" />
        ) : failed ? (
          t.imageFailed
        ) : (
          messages.shell.loading
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{name}</h3>
        <span
          className={`rounded-full px-3 py-1 text-sm font-medium ${
            review ? 'bg-emerald-100 text-emerald-900' : 'bg-brand-100 text-brand-700'
          }`}
        >
          {t.status[status]}
        </span>
      </div>
      {review && <p className="text-sm text-neutral-600">{reviewSummary(review)}</p>}
      <div className="flex flex-wrap gap-3">
        <Link
          href={`/patients/${patientId}/xrays/${image.id}`}
          className={`${primaryButton} inline-flex items-center gap-2`}
        >
          <Icon name="tooth" />
          {review ? t.seeModel : t.openStudio}
        </Link>
        {canWrite && (
          <button
            type="button"
            className={secondaryButton}
            disabled={busy || isWaiting(image)}
            onClick={() => {
              const reason = window.prompt(t.removePrompt)?.trim();
              if (reason) onRemove(reason);
            }}
          >
            {t.remove}
          </button>
        )}
      </div>
    </article>
  );
}
