'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { translator, type Locale, type Messages } from './locale';

/** Hands the page's language to client components. Only that language's texts are sent. */

const SiteLanguage = createContext<{ locale: Locale; messages: Messages } | null>(null);

export function SiteLanguageProvider({
  locale,
  messages,
  children,
}: {
  locale: Locale;
  messages: Messages;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ locale, messages }), [locale, messages]);
  return <SiteLanguage.Provider value={value}>{children}</SiteLanguage.Provider>;
}

function useSiteLanguage() {
  const value = useContext(SiteLanguage);
  if (!value) throw new Error('Use this inside SiteLanguageProvider.');
  return value;
}

export const useLocale = () => useSiteLanguage().locale;

export function useTranslations() {
  const { messages } = useSiteLanguage();
  return useMemo(() => translator(messages), [messages]);
}
