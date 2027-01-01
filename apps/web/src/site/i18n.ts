import type { Metadata } from 'next';
import en from '../messages/site/en.json';
import fa from '../messages/site/fa.json';
import { profiles } from './clinic';
import { language, locales, translator, type Locale, type Messages } from './locale';

/** Texts and page titles for server components. Client components use i18n-client.tsx. */

const messages: Record<Locale, Messages> = { fa, en };
export const messagesFor = (locale: Locale) => messages[locale];

export const getTranslations = (locale: Locale) => translator(messages[locale]);

export interface PageProps {
  params: Promise<{ locale: string }>;
}

/** `path` is the page's address below the language, such as "/contact". */
export const meta =
  (path: string, title: string, options: { hidden?: boolean } = {}) =>
  async ({ params }: PageProps): Promise<Metadata> => {
    const locale = language((await params).locale);
    const t = getTranslations(locale);
    const base = process.env.SITE_URL;
    // Addresses as text: Next.js puts the current path into URL objects.
    return {
      title: `${t(title)} | ${profiles[locale].name}`,
      description: t('description'),
      icons: '/art/mark.svg',
      robots: options.hidden ? { index: false, follow: false } : undefined,
      alternates:
        base && !options.hidden
          ? {
              canonical: new URL(`/${locale}${path}`, base).href,
              languages: Object.fromEntries(
                locales.map((each) => [each, new URL(`/${each}${path}`, base).href])
              ),
            }
          : undefined,
    };
  };
