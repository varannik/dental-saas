'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { ImageUp } from 'lucide-react';
import { useTranslations } from './i18n-client';
import { fitsImageLimits, SITE_IMAGE_BYTES } from '@dental/contracts';
import styles from './intake.module.css';

export function FileField() {
  const t = useTranslations();
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string>();
  const [bad, setBad] = useState<'badFile' | 'imageSize'>();

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  function reject(reason: 'badFile' | 'imageSize') {
    if (input.current) {
      input.current.value = '';
      input.current.setCustomValidity('');
    }
    setBad(reason);
    setUrl(undefined);
  }
  return (
    <div className="grid gap-3">
      <label className={styles.file}>
        <input
          ref={input}
          type="file"
          required
          name="image"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (
              file &&
              (!file.size ||
                file.size > SITE_IMAGE_BYTES ||
                !['image/png', 'image/jpeg'].includes(file.type))
            )
              return reject('badFile');
            // Keep the form invalid until the browser decodes the image.
            e.currentTarget.setCustomValidity(file ? t('working') : '');
            setBad(undefined);
            setUrl(file ? URL.createObjectURL(file) : undefined);
          }}
        />
        {url ? (
          <Image
            key={url}
            alt={t('previewFile')}
            loading="eager"
            onLoad={(e) => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              if (!fitsImageLimits(naturalWidth, naturalHeight)) reject('imageSize');
              else input.current?.setCustomValidity('');
            }}
            onError={() => reject('badFile')}
            unoptimized
            width={580}
            height={320}
            className={styles.preview}
            src={url}
          />
        ) : (
          <ImageUp size={28} />
        )}
        <span>{t(url ? 'changeImage' : 'chooseImage')}</span>
        <small>{t('fileHint')}</small>
      </label>
      {bad && <p role="alert">{t(bad)}</p>}
    </div>
  );
}
