'use client';

import type { ImageBox } from '@dental/contracts';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import messages from '../messages/en.json';
import { Icon } from './icons';

const t = messages.studio;

/** The original, fetched with the access token and shown from memory. */
export function useImageUrl(imageId: string): { url: string | null; failed: boolean } {
  const { authed } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let created: string | null = null;
    authed((token) => api.imageFile(token, imageId))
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
  }, [authed, imageId]);
  return { url, failed };
}

export interface XrayMark {
  key: string;
  tooth: string;
  box: ImageBox;
}

const LOOK = { invert: false, brightness: 100, contrast: 100, zoom: 100 };
const SLIDERS = [
  { name: 'brightness', min: 50, max: 200 },
  { name: 'contrast', min: 50, max: 250 },
  { name: 'zoom', min: 100, max: 400 },
] as const;

/** The X-ray with viewing tools. They change the view only, never the stored image. */
export function XrayViewer({
  url,
  failed,
  marks,
  selected,
  onSelect,
}: {
  url: string | null;
  failed: boolean;
  marks: XrayMark[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  const [look, setLook] = useState(LOOK);
  return (
    // The picture itself lies on plain black: tinted glass over it could change what is seen.
    <section aria-label={t.xray} className="card flex min-w-0 flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <h2 className="mr-auto text-xl font-semibold">{t.xray}</h2>
        <button
          type="button"
          aria-pressed={look.invert}
          onClick={() => setLook({ ...look, invert: !look.invert })}
          className={`flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium ${
            look.invert ? 'btn-main' : 'btn-quiet'
          }`}
        >
          <Icon name="invert" />
          {t.tools.invert}
        </button>
        {SLIDERS.map(({ name, min, max }) => (
          <label key={name} className="flex items-center gap-2 text-sm">
            {t.tools[name]}
            <input
              type="range"
              className="w-24"
              min={min}
              max={max}
              step={10}
              value={look[name]}
              onChange={(event) => setLook({ ...look, [name]: Number(event.target.value) })}
            />
          </label>
        ))}
        <button
          type="button"
          onClick={() => setLook(LOOK)}
          className="flex h-11 items-center gap-2 rounded-full btn-quiet px-4 text-sm font-medium"
        >
          <Icon name="reset" />
          {t.tools.reset}
        </button>
      </div>
      {failed ? (
        <p>{messages.xrays.imageFailed}</p>
      ) : !url ? (
        <p>{messages.shell.loading}</p>
      ) : (
        <div className="max-h-[36rem] overflow-auto rounded-2xl bg-black">
          <div className="relative" style={{ width: `${look.zoom}%` }}>
            {/* A blob made from an authorised download; next/image cannot load it. */}
            <img
              src={url}
              alt={messages.xrays.imageAlt}
              className="block w-full"
              style={{
                filter: `invert(${look.invert ? 1 : 0}) brightness(${look.brightness}%) contrast(${look.contrast}%)`,
              }}
            />
            {marks.map(({ key, tooth, box }) => (
              // The list beside the image offers the same choice to the keyboard.
              <button
                key={key}
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                onClick={() => onSelect(key)}
                className={`absolute rounded-md border-2 ${
                  selected === key
                    ? 'border-brand-400 bg-brand-400/25'
                    : 'border-white/70 hover:border-brand-400'
                }`}
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
                }}
              >
                <span
                  className={`absolute bottom-full left-0 mb-1 rounded-full px-2 text-xs font-semibold ${
                    selected === key ? 'bg-brand-400 text-ink' : 'bg-brand-900/85 text-white'
                  }`}
                >
                  {tooth}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
