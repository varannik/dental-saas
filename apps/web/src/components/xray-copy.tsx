'use client';

import type { ImageBox } from '@dental/contracts';
import { useRef, useState, type PointerEvent } from 'react';
import { coverBetween, makeCopy } from '../lib/xrays';
import messages from '../messages/en.json';
import { primaryButton, secondaryButton } from './patient-form';

/**
 * Prepares the only thing that leaves the clinic: a copy with patient details painted over.
 * X-ray machines often print the name into the picture, where no program removes it reliably.
 */

const t = messages.xrays;

export function XrayCopy({
  url,
  label,
  busy,
  onCancel,
  onSend,
}: {
  url: string;
  label: string;
  busy: boolean;
  onCancel: () => void;
  onSend: (copy: Blob) => Promise<void>;
}) {
  const image = useRef<HTMLImageElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [covers, setCovers] = useState<ImageBox[]>([]);
  const [draft, setDraft] = useState<ImageBox | null>(null);
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState(false);

  const at = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  };

  async function send() {
    if (!image.current) return;
    setFailed(false);
    try {
      await onSend(await makeCopy(image.current, covers));
    } catch {
      setFailed(true);
    }
  }

  return (
    <div role="group" aria-label={t.prepareTitle} className="flex flex-col gap-4 border-t pt-5">
      <div>
        <h3 className="font-semibold">{t.prepareTitle}</h3>
        <p className="text-neutral-600">{t.prepareHint}</p>
      </div>
      <div
        data-testid="xray-copy"
        className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-xl bg-black"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          from.current = at(event);
        }}
        onPointerMove={(event) => {
          if (from.current) setDraft(coverBetween(from.current, at(event)));
        }}
        onPointerUp={(event) => {
          const cover = from.current && coverBetween(from.current, at(event));
          if (cover) setCovers((all) => [...all, cover]);
          from.current = null;
          setDraft(null);
        }}
        onPointerCancel={() => {
          from.current = null;
          setDraft(null);
        }}
      >
        <img ref={image} src={url} alt={t.imageAlt} draggable={false} className="block w-full" />
        {[...covers, ...(draft ? [draft] : [])].map((cover, index) => (
          <div
            key={index}
            className="absolute bg-black outline outline-1 outline-white/70"
            style={{
              left: `${cover.x * 100}%`,
              top: `${cover.y * 100}%`,
              width: `${cover.width * 100}%`,
              height: `${cover.height * 100}%`,
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={secondaryButton}
          disabled={covers.length === 0}
          onClick={() => {
            setCovers((all) => all.slice(0, -1));
            // Something is visible again, so it has to be looked at again.
            setChecked(false);
          }}
        >
          {t.undo}
        </button>
        <span className="text-sm text-neutral-600">
          {t.covers.replace('{count}', String(covers.length))}
        </span>
      </div>
      <label className="flex items-start gap-3 font-medium">
        <input
          type="checkbox"
          className="mt-1 size-5 shrink-0"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
        />
        {t.checked}
      </label>
      {failed && <p className="text-red-700">{t.failed}</p>}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={primaryButton}
          disabled={busy || !checked}
          onClick={() => void send()}
        >
          {busy ? t.sending : t.send.replace('{label}', label)}
        </button>
        <button type="button" className={secondaryButton} disabled={busy} onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </div>
  );
}
