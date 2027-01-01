'use client';

import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { useLocale, useTranslations } from './i18n-client';
import { ArrowLeft, Check, CircleCheck, FilePlus2, FlaskConical, ImageUp } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import {
  callbackPhone,
  SITE_CONSENT_VERSION,
  siteNationalId,
  type SiteStatus,
} from '@dental/contracts';
import { sendOpgRequest, siteStatus } from './requests';
import { FileField } from './opg-file';
import styles from './intake.module.css';

const choices = { upload: ImageUp, request: FilePlus2 };
type Mode = keyof typeof choices;

/**
 * Sending an OPG, or asking for one. It is open when the API says so. During development it can
 * also be tried without a clinic: the form is then checked and nothing leaves the browser.
 */
export function Intake() {
  const [status, setStatus] = useState<SiteStatus | null>(null);
  const [mode, change] = useState<Mode>('upload');
  const [result, setResult] = useState('');
  const [pending, start] = useTransition();
  const t = useTranslations();
  const locale = useLocale();
  // Sending the same form again keeps its id, so it is never received twice.
  const requestId = useRef('');

  useEffect(() => {
    const controller = new AbortController();
    siteStatus(controller.signal)
      .then(setStatus)
      .catch(() => {
        if (!controller.signal.aborted) setStatus({ open: false });
      });
    return () => controller.abort();
  }, []);
  const ready = status?.open === true;
  const preview = status?.open === false && process.env.NODE_ENV === 'development';

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (preview) {
      setResult('previewed');
      return;
    }
    if (!ready) return;
    const data = new FormData(event.currentTarget);
    requestId.current ||= crypto.randomUUID();
    data.set('id', requestId.current);
    data.set('kind', mode);
    data.set('locale', locale);
    setResult('');
    start(async () => setResult(await sendOpgRequest(data)));
  }

  if (preview && result === 'previewed')
    return (
      <div className={'panel ' + styles.success} role="status">
        <CircleCheck size={52} />
        <h2>{t('previewComplete')}</h2>
        <p>{t('previewResult')}</p>
        <button type="button" className="btn solid" onClick={() => setResult('')}>
          {t('previewAgain')}
        </button>
      </div>
    );

  if (result === 'received')
    return (
      <div className={'panel ' + styles.success} role="status">
        <CircleCheck size={52} />
        <h2>{t(mode === 'upload' ? 'receivedImage' : 'receivedRequest')}</h2>
        <p>{t('contactSoon')}</p>
        <Link className="btn solid" href={`/${locale}`}>
          {t('returnHome')}
          <ArrowLeft className="forward" />
        </Link>
      </div>
    );

  return (
    <div className={'split ' + styles.layout}>
      <section className={styles.options}>
        <Image alt="" src="/art/assessment.webp" unoptimized width={116} height={116} />
        <h2 id="opg-options">{t('opgQuestion')}</h2>
        <div className={styles.choices} role="group" aria-labelledby="opg-options">
          {(Object.keys(choices) as Mode[]).map((key) => {
            const Icon = choices[key];
            return (
              <button
                type="button"
                key={key}
                disabled={pending}
                aria-label={t(key)}
                aria-pressed={mode === key}
                aria-describedby={key + '-help'}
                onClick={() => {
                  requestId.current = '';
                  change(key);
                  setResult('');
                }}
              >
                <Icon size={22} />
                <span>
                  <strong>{t(key)}</strong>
                  <small id={key + '-help'}>{t(key + 'Help')}</small>
                </span>
                <span className={styles.tick}>{mode === key && <Check size={14} />}</span>
              </button>
            );
          })}
        </div>
      </section>
      <section className={'panel stack ' + styles.panel}>
        <h2>{t(mode)}</h2>
        {preview && (
          <aside className={styles.previewNote}>
            <FlaskConical size={20} />
            <div>
              <strong>{t('localPreview')}</strong>
              <p>{t('previewHint')}</p>
            </div>
          </aside>
        )}
        {!status ? (
          <p role="status">{t('checking')}</p>
        ) : !ready && !preview ? (
          <>
            <p>{t('offline')}</p>
            <Link href={`/${locale}/contact`} className="btn solid">
              {t('contact')}
            </Link>
          </>
        ) : (
          <form
            autoComplete={preview ? 'off' : undefined}
            onSubmit={send}
            aria-busy={pending}
            onChange={() => {
              requestId.current = '';
              setResult('');
            }}
          >
            <fieldset className={styles.form} disabled={pending}>
              {mode === 'upload' ? (
                <FileField />
              ) : (
                <label>
                  {t('nationalId')}
                  <input
                    name="nationalId"
                    type="text"
                    required
                    inputMode="numeric"
                    dir="ltr"
                    minLength={10}
                    pattern="[0-9۰-۹٠-٩]{10}"
                    autoComplete="off"
                    aria-describedby="national-id-hint"
                    onInput={(e) =>
                      e.currentTarget.setCustomValidity(
                        siteNationalId.safeParse(e.currentTarget.value).success
                          ? ''
                          : t('invalidNationalId')
                      )
                    }
                  />
                  <small id="national-id-hint">{t('idHint')}</small>
                </label>
              )}
              <label>
                {t('phone')}
                <input
                  name="phone"
                  required
                  dir="ltr"
                  type="tel"
                  maxLength={28}
                  autoComplete={preview ? 'off' : 'tel'}
                  onInput={(e) =>
                    e.currentTarget.setCustomValidity(
                      callbackPhone.safeParse(e.currentTarget.value).success
                        ? ''
                        : t('invalidPhone')
                    )
                  }
                />
              </label>
              <label className={'check ' + styles.consent}>
                <input type="checkbox" required name="consent" value={SITE_CONSENT_VERSION} />
                {preview
                  ? t('previewConsent')
                  : t('consent', {
                      days: (status.open ? status.retentionDays : 0).toLocaleString(locale),
                    })}
              </label>
              {result && <p role="alert">{t(result)}</p>}
              <button className="btn solid" type="submit">
                {t(
                  preview
                    ? 'previewSubmit'
                    : pending
                      ? 'working'
                      : mode === 'request'
                        ? 'submit'
                        : 'sendImage'
                )}
                <ArrowLeft className="forward" />
              </button>
            </fieldset>
          </form>
        )}
      </section>
    </div>
  );
}
