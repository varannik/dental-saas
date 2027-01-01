import '@fontsource-variable/manrope';
import '../site.css';
import type { Viewport } from 'next';
import localFont from 'next/font/local';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { getTranslations, messagesFor, type PageProps } from '../../../site/i18n';
import { SiteLanguageProvider } from '../../../site/i18n-client';
import { dir, isLocale, locales } from '../../../site/locale';
import { Footer, Header } from '../../../site/navigation';

/**
 * The public website. It has its own root layout, so its fonts, styles and reading direction
 * never mix with the clinic app; moving between the two loads a new document.
 */

const noora = localFont({
  src: '../noora-variable.woff2',
  weight: '200 800',
  display: 'swap',
  variable: '--font-noora',
  adjustFontFallback: false,
});

export const viewport: Viewport = { themeColor: '#eaefef' };

/** Any other first segment is not a language, and answers 404. */
export const dynamicParams = false;
export const generateStaticParams = () => locales.map((locale) => ({ locale }));

export default async function SiteLayout({
  params,
  children,
}: PageProps & { children: ReactNode }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getTranslations(locale);
  return (
    <html lang={locale} dir={dir(locale)} className={noora.variable}>
      <body>
        <SiteLanguageProvider locale={locale} messages={messagesFor(locale)}>
          <a className="skip" href="#main">
            {t('skip')}
          </a>
          <Header />
          <main id="main">{children}</main>
          <Footer />
        </SiteLanguageProvider>
      </body>
    </html>
  );
}
