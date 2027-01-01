'use client';

import { useTranslations, useLocale } from './i18n-client';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';

export function Page({ title, children }: { title: string; children: React.ReactNode }) {
  const t = useTranslations(),
    l = useLocale();
  return (
    <section className="wrap interior">
      <Link href={`/${l}`} className="back">
        <ChevronRight className="forward" size={18} />
        {t('home')}
      </Link>
      <h1>{title}</h1>
      {children}
    </section>
  );
}
export function ConsultationLink() {
  const t = useTranslations(),
    l = useLocale();
  return (
    <Link href={`/${l}/consultation`} className="btn solid">
      {t('start')}
      <ArrowLeft size={19} className="forward" />
    </Link>
  );
}
