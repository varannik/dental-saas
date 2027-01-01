'use client';
import { useState } from 'react';
import { useLocale, useTranslations } from './i18n-client';
import { location } from './clinic';
import Image from 'next/image';
import { Map } from 'lucide-react';
export function ClinicMap() {
  const t = useTranslations(),
    locale = useLocale();
  const [show, setShow] = useState(false);
  return (
    <div className="map">
      {show ? (
        <iframe
          referrerPolicy="no-referrer"
          title={t('clinic')}
          allowFullScreen
          src={location.embed(locale)}
        />
      ) : (
        <div className="grid justify-items-center gap-4">
          <Image src="/art/location.webp" alt="" width={144} height={144} unoptimized />
          <button onClick={() => setShow(true)} className="btn solid">
            <Map />
            {t('loadMap')}
          </button>
          <small>{t('googleNotice')}</small>
        </div>
      )}
    </div>
  );
}
