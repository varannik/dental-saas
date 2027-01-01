'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useLocale, useTranslations } from '../i18n-client';
import { ArrowDown, ArrowUpRight, Clock3, ShieldCheck, TrendingDown } from 'lucide-react';
import { Pearl, Waves } from '../art';
import type { Copy } from './explorer';
import { costLevels } from './costs';
import { useMolarSurface } from './hooks';
import { chapter, clamp01, finalHold, opening, scrollFrame } from './scroll';
import styles from './story.module.css';

function useStoryScroll(count: number) {
  const root = useRef<HTMLElement>(null);
  const unit = useRef(1);
  const [scroll, setScroll] = useState({
    position: 0,
    moving: false,
    reduced: false,
  });
  useEffect(() => {
    const node = root.current!;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0,
      settle = 0,
      previous = 0,
      position = 0;
    function paint(now: number) {
      const reduced = media.matches;
      const target = clamp01(window.scrollY / (unit.current * count)) * count;
      const delta = target - position;
      const instant = reduced || Math.abs(delta) < 0.001 || Math.abs(delta) > chapter;
      const elapsed = previous ? Math.min(48, now - previous) : 16;
      previous = instant ? 0 : now;
      // Give the centered artwork a moment on screen even on a fast swipe.
      // Large jumps like Home and End go directly to their destination.
      const maxStep = elapsed / (position < opening ? 365 : 230);
      const step = delta * (1 - Math.exp(-elapsed / 45));
      position = instant ? target : position + Math.max(-maxStep, Math.min(step, maxStep));
      const next = { position, moving: !reduced && delta !== 0, reduced };
      setScroll((last) =>
        last.position === next.position &&
        last.moving === next.moving &&
        last.reduced === next.reduced
          ? last
          : next
      );
      raf = instant ? 0 : requestAnimationFrame(paint);
      if (instant && next.moving) {
        settle = window.setTimeout(() => setScroll({ ...next, moving: false }), 100);
      }
    }
    function update() {
      window.clearTimeout(settle);
      if (!raf) raf = requestAnimationFrame(paint);
    }
    function measure() {
      // The sticky viewport sits directly below the fixed-height header.
      const pin = node.firstElementChild as HTMLElement;
      unit.current = Math.max(1, (node.offsetHeight - pin.offsetHeight) / (count + finalHold));
      update();
    }
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    resize.observe(node.firstElementChild!);
    measure();
    window.addEventListener('scroll', update, { passive: true });
    media.addEventListener('change', update);
    return () => {
      window.removeEventListener('scroll', update);
      media.removeEventListener('change', update);
      resize.disconnect();
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
    };
  }, [count]);
  return { root, ...scroll };
}

export function ToothStory({ copy, children }: { copy: Copy; children: ReactNode }) {
  const locale = useLocale();
  const t = useTranslations();
  const count = opening + chapter * copy.stages.length;
  const { root, position, moving, reduced } = useStoryScroll(count);
  const { index, state, caption, phase, progress, view, arrive, scan, show, file } = useMemo(
    () => scrollFrame(position, reduced, copy),
    [position, reduced, copy]
  );
  const { canvas, mode } = useMolarSurface(view, moving, false);
  const current = copy.stages[index];
  const intro = arrive < 0.6;
  const visible = show >= 0.5;
  const untreated = state === 'untreated';
  const level = costLevels[index + Number(untreated)];
  const number = (n: number) => n.toLocaleString(locale);
  const scenarios = {
    current: t('current'),
    treated: index ? copy.plan : copy.healthyPlan,
    untreated: index ? t('untreated') : copy.healthyRisk,
  };
  const scenario = scenarios[state];
  const next =
    state === 'current'
      ? scenarios.treated
      : state === 'treated'
        ? scenarios.untreated
        : (copy.stages[index + 1]?.short ?? t('services'));
  const Icon = {
    current: Clock3,
    treated: ShieldCheck,
    untreated: TrendingDown,
  }[state];
  const subtitle =
    state === 'treated' && !index
      ? t('dailyCare')
      : mode !== 'live' && state === 'treated'
        ? current.phases.at(-1)
        : mode !== 'live' && untreated
          ? current.changes.at(-1)
          : caption;
  const layout = {
    '--stops': count + finalHold,
    '--offset': (locale === 'fa' ? -25 : 25) * (1 - arrive) + '%',
    '--intro': 1 - clamp01(arrive * 1.65),
    '--upper': 1 - arrive + 'fr',
    '--lower': show + 'fr',
    '--lift': -100 * arrive + '%',
    '--scan': scan * 114 - 7 + '%',
    '--scale': 1 + 0.045 * arrive + 0.13 * scan,
    '--show': show,
    '--angle': progress * 360 + 'deg',
  } as CSSProperties;
  return (
    <section ref={root} className={styles.story} style={layout} aria-label={copy.heading}>
      <div
        className={'hero ' + styles.pin}
        data-stage={visible ? index : 'intro'}
        data-phase={phase}
      >
        <Waves />
        <a className={'skip ' + styles.skip} href="#quick-links">
          {t('skipGuide')}
        </a>
        <div className={'wrap ' + styles.grid}>
          <div className={styles.intro} inert={!intro}>
            <div>{children}</div>
          </div>
          <div className={styles.visual} data-surface={mode}>
            <div className={styles.halo} style={{ opacity: scan }} aria-hidden="true">
              <div className={styles.orbit} />
            </div>
            <div
              className={styles.model}
              role="img"
              aria-label={current.title + ' · ' + scenario}
              aria-hidden={!visible}
            >
              {mode !== 'live' && <Image src={file} width={840} height={840} alt="" unoptimized />}
              <canvas ref={canvas} aria-hidden="true" />
            </div>
            <div className={styles.pearl} inert={!intro}>
              <Pearl />
            </div>
          </div>
          <div className={styles.condition} inert={!visible}>
            <div key={index}>
              <div className={styles.count}>
                {index ? copy.of.replace('{n}', number(index)) : copy.baseline}
              </div>
              <h2>{current.title}</h2>
              <p>{current.current}</p>
            </div>
          </div>
          <div className={styles.outcome} inert={!visible} aria-live="polite" aria-atomic="true">
            <div key={index + state}>
              <div className={styles.kicker}>
                <Icon size={18} />
                {scenario}
              </div>
              <h3 key={subtitle}>{subtitle}</h3>
              <p>{state === 'current' ? current.timing : current[state]}</p>
              <div className={styles.cost}>
                <span>{untreated ? copy.nextCost : copy.nowCost}</span>
                <strong>{copy.levels[level] ?? copy.variable}</strong>
                {level > 0 && (
                  <span className={styles.meter} aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <i key={n} data-filled={n <= level} />
                    ))}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className={'wrap ' + styles.foot}>
          <div className={styles.scroll} style={{ opacity: 1 - show }} aria-hidden={visible}>
            <ArrowDown size={18} />
            {t('scrollGuide')}
          </div>
          <div className={styles.progress} inert={!visible}>
            <div className={styles.trail} role="list" aria-label={copy.progression}>
              {copy.stages.map(({ short }, i) => (
                <div key={short} role="listitem" aria-current={index === i ? 'step' : undefined}>
                  <div className={styles.line}>
                    <div
                      style={{
                        width: 100 * clamp01(progress * copy.stages.length - i) + '%',
                      }}
                    />
                  </div>
                  <span>{short}</span>
                </div>
              ))}
            </div>
            <div className={styles.next}>
              <ArrowDown size={15} />
              {t('storyNext')} · <span>{next}</span>
            </div>
            <Link
              className={styles.guide}
              href={`/${locale}/education#stage-${index}`}
              aria-label={t('openGuide')}
            >
              <span>{t('openGuide')}</span>
              <span>{t('shortGuide')}</span> <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
