import { Navigation, ExternalLink, MapPin, Phone, Smartphone } from 'lucide-react';
import { ClinicMap } from '../../../../site/clinic-map';
import { Page } from '../../../../site/page';
import { language } from '../../../../site/locale';
import { getTranslations, meta, type PageProps } from '../../../../site/i18n';
import { contact, profiles, location } from '../../../../site/clinic';
import styles from './contact.module.css';

function PhoneLink({ number, persian }: { number: string; persian: boolean }) {
  const text = persian ? number.replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]) : number;
  return (
    <a className={styles.number} href={'tel:' + number.replaceAll(' ', '')}>
      <bdi dir="ltr">{text}</bdi>
    </a>
  );
}

export const generateMetadata = meta('/contact', 'contact');
export default async function Contact({ params }: PageProps) {
  const l = language((await params).locale);
  const t = getTranslations(l),
    profile = profiles[l];
  return (
    <Page title={t('contact')}>
      <div className="split">
        <article className={'panel stack ' + styles.details}>
          <h2>{t('clinic')}</h2>
          <div className={styles.address}>
            <section>
              <MapPin size={20} />
              <div>
                <h3>{t('address')}</h3>
                <address>{profile.address}</address>
              </div>
            </section>
            <section>
              <Smartphone size={20} />
              <div>
                <h3>{t('appointments')}</h3>
                <PhoneLink number={contact.appointments} persian={l === 'fa'} />
              </div>
            </section>
            <section>
              <Phone size={20} />
              <div>
                <h3>{t('landlines')}</h3>
                {contact.landlines.map((number) => (
                  <PhoneLink key={number} number={number} persian={l === 'fa'} />
                ))}
              </div>
            </section>
          </div>
          <div className="row">
            <a className="btn solid" href={location.directions} target="_blank" rel="noreferrer">
              <Navigation />
              {t('directions')}
            </a>
            <a className="btn outline" href={location.url} target="_blank" rel="noreferrer">
              {t('openMap')}
              <ExternalLink />
            </a>
          </div>
          {contact.email && <a href={'mailto:' + contact.email}>{contact.email}</a>}
          {profile.hours && <p>{profile.hours}</p>}
          {contact.booking && (
            <a href={contact.booking} className="btn solid">
              {t('appointment')}
            </a>
          )}
        </article>
        <ClinicMap />
      </div>
    </Page>
  );
}
