'use client';
import { useLocale, useTranslations } from './i18n-client';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Globe2, Menu, UserRound, X } from 'lucide-react';
import { useRef } from 'react';
import { languageCookie } from './locale';
import { profiles } from './clinic';
const routes = {
  home: '',
  digital: '/consultation',
  contact: '/contact',
};
const footerRoutes = {
  ...routes,
  education: '/education',
  chart: '/chart',
  about: '/about',
};
function returnToTop(event: { preventDefault(): void }) {
  event.preventDefault();
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}
function Brand() {
  const locale = useLocale();
  const home = '/' + locale;
  const path = usePathname();
  return (
    <Link className="brand" href={home} onNavigate={path === home ? returnToTop : undefined}>
      <Image width={50} height={54} src="/art/mark.svg" alt="" unoptimized />
      <span>
        {profiles[locale].name}
        <small lang={locale === 'fa' ? 'en' : 'fa'}>
          {profiles[locale === 'fa' ? 'en' : 'fa'].name}
        </small>
      </span>
    </Link>
  );
}
function Links({ onGo, footer = false }: { onGo?: () => void; footer?: boolean }) {
  const t = useTranslations(),
    l = useLocale(),
    path = usePathname();
  return (
    <nav aria-label={t('navigation')}>
      {Object.entries(footer ? footerRoutes : routes).map(([key, route]) => {
        const url = '/' + l + route;
        return (
          <Link
            key={key}
            href={url}
            onClick={onGo}
            onNavigate={key === 'home' && path === url ? returnToTop : undefined}
            aria-current={path === url ? 'page' : undefined}
          >
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}
export function Header() {
  const t = useTranslations(),
    l = useLocale(),
    path = usePathname();
  const alt = l === 'fa' ? 'en' : 'fa';
  const menu = useRef<HTMLDialogElement>(null);
  const close = () => menu.current?.close();
  return (
    <header className={path === '/' + l ? 'home-header' : undefined}>
      <div className="wrap bar">
        <Brand />
        <Links />
        <div className="tools">
          <Link
            className="lang"
            href={path.replace(/^\/(fa|en)/, '/' + alt)}
            hrefLang={alt}
            lang={alt}
            dir="ltr"
            aria-label={alt === 'en' ? 'English' : 'فارسی'}
            onClick={() => {
              document.cookie =
                languageCookie +
                '=' +
                alt +
                '; Path=/; SameSite=Lax; Max-Age=31536000' +
                (window.location.protocol === 'https:' ? '; Secure' : '');
            }}
          >
            <Globe2 size={18} />
            {alt === 'en' ? 'EN' : 'فا'}
          </Link>
          <button
            className="icon hamburger"
            aria-label={t('menu')}
            onClick={() => menu.current?.showModal()}
          >
            <Menu />
          </button>
        </div>
        <dialog
          className="menu"
          aria-label={t('menu')}
          ref={menu}
          onClick={(e) => {
            if (e.target === menu.current) close();
          }}
        >
          <div className="grid gap-4">
            <div className="lineup">
              <span>{t('menu')}</span>
              <button className="icon" onClick={close} aria-label={t('close')}>
                <X />
              </button>
            </div>
            <Links onGo={close} />
          </div>
        </dialog>
      </div>
    </header>
  );
}
export function Footer() {
  const t = useTranslations();
  return (
    <footer>
      <div className="wrap">
        <Brand />
        <Links footer />
        {/* The clinic app is another document with its own styles, so this is a plain link. */}
        <a className="foot-pin" href="/sign-in">
          <UserRound size={18} />
          {t('staff')}
        </a>
      </div>
    </footer>
  );
}
