import Image from 'next/image';
import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { ConsultationLink, Page } from '../../../../site/page';
import { language } from '../../../../site/locale';
import { getTranslations, meta, type PageProps } from '../../../../site/i18n';
import { contact, profiles } from '../../../../site/clinic';
export const generateMetadata = meta('/about', 'about');
export default async function About({ params }: PageProps) {
  const l = language((await params).locale);
  const t = getTranslations(l),
    p = profiles[l];
  const details = [
    [t('qualifications'), p.qualifications],
    [t('educationHistory'), p.education],
    [t('specialties'), p.specialties],
    [t('experience'), p.experience],
    [t('dentalServices'), p.services],
  ];
  return (
    <Page title={t('profile')}>
      <article className="split panel">
        <div className="portrait">
          {contact.portrait ? (
            <Image src={contact.portrait} alt={p.name} width={444} height={555} />
          ) : (
            <Image src="/art/mark.svg" width={125} height={133} alt="" unoptimized />
          )}
          <div>
            <h2>{p.name}</h2>
            <p>{t('bio')}</p>
          </div>
        </div>
        <div className="stack">
          <h2>{t('about')}</h2>
          <p>{p.biography || t('bioHint')}</p>
          {details.map(
            ([k, v]) =>
              v && (
                <div key={k}>
                  <h3>{k}</h3>
                  <p>{v}</p>
                </div>
              )
          )}
          {!p.biography && <p>{t('profilePending')}</p>}
          <div className="row">
            {contact.booking ? (
              <a className="btn solid" href={contact.booking}>
                {t('appointment')}
              </a>
            ) : (
              <ConsultationLink />
            )}
            <Link href={`/${l}/contact`} className="btn outline">
              <MapPin />
              {t('contact')}
            </Link>
          </div>
        </div>
      </article>
    </Page>
  );
}
