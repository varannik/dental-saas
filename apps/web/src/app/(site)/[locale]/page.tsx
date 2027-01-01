import { ArrowLeft, ScanLine } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import en from '../../../messages/molar/en.json';
import fa from '../../../messages/molar/fa.json';
import { ToothStory } from '../../../site/molar/story';
import { language } from '../../../site/locale';
import { getTranslations, meta, type PageProps } from '../../../site/i18n';
import { profiles } from '../../../site/clinic';
export const generateMetadata = meta('', 'digital');
const shortcuts = [
  ['assessment', 'assessmentHint', 'assessment', 'consultation'],
  ['learn', 'learnHint', 'education', 'education'],
  ['location', 'locationHint', 'location', 'contact'],
];
export default async function Home({ params }: PageProps) {
  const l = language((await params).locale);
  const t = getTranslations(l);
  const copy = l === 'fa' ? fa : en;
  return (
    <div className="landing">
      <ToothStory copy={copy}>
        <div className="copy">
          <p className="eyebrow">{t('digital')}</p>
          <h1>{profiles[l].name}</h1>
          <p className="lead">{t('description')}</p>
          <div className="actions">
            <Link href={`/${l}/consultation`} className="btn solid">
              <ScanLine />
              {t('opgAction')}
            </Link>
          </div>
        </div>
      </ToothStory>
      <section id="quick-links" className="wrap shortcuts" aria-label={t('services')}>
        {shortcuts.map(([title, hint, icon, path]) => (
          <Link href={`/${l}/${path}`} key={path} className="shortcut">
            <div>
              <h2>{t(title)}</h2>
              <p>{t(hint)}</p>
              <ArrowLeft className="forward" size={23} />
            </div>
            <Image src={`/art/${icon}.webp`} alt="" width={180} height={180} unoptimized />
          </Link>
        ))}
      </section>
    </div>
  );
}
