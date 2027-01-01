import type en from '../messages/site/en.json';

/** The public site's two languages. Persian is the default, and reads from right to left. */

export const locales = ['fa', 'en'] as const;
export type Locale = (typeof locales)[number];
export type Messages = typeof en;
export type Translate = (key: string, values?: Record<string, string>) => string;

/** Remembers a language that the visitor chose, for the redirect at "/". */
export const languageCookie = 'dm-language';

export const isLocale = (value?: string): value is Locale =>
  (locales as readonly (string | undefined)[]).includes(value);
export const language = (value?: string): Locale => (isLocale(value) ? value : 'fa');
export const dir = (locale: Locale) => (locale === 'fa' ? 'rtl' : 'ltr');

export function translator(from: Messages): Translate {
  return (key, values = {}) => {
    const text = (from as Record<string, string>)[key];
    if (text === undefined) throw new Error(`The site has no message "${key}".`);
    return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
  };
}
