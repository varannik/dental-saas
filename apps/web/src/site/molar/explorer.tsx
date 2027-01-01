'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useTranslations, useLocale } from '../i18n-client';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  Hourglass,
  Info,
  ScanEye,
  ShieldPlus,
  TriangleAlert,
  X,
} from 'lucide-react';
import type en from '../../messages/molar/en.json';
import { costLevels } from './costs';
import { MolarViewer } from './viewer';
import { states, type Scenario, type Selection } from './motion';
import styles from './explorer.module.css';

export type Copy = typeof en;
const icons = { current: ScanEye, treated: ShieldPlus, untreated: Clock3 };
const references = [
  ['NCBI · Tooth anatomy', 'https://www.ncbi.nlm.nih.gov/books/NBK279619/'],
  [
    'Mt. Hood Community College · Lower first molar',
    'https://mhcc.pressbooks.pub/app/uploads/sites/33/2021/09/4.15-Drawing-mandibular-1st-molar.pdf#page=4',
  ],
  ['Journal of Endodontics · Molar canals', 'https://pubmed.ncbi.nlm.nih.gov/21092807/'],
  ['NIDCR · Tooth decay', 'https://www.nidcr.nih.gov/health-info/tooth-decay'],
  ['ICCMS · Recognizing decay', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4580843/'],
  [
    'MSD Manual · Progression through enamel and dentin',
    'https://www.msdmanuals.com/home/mouth-and-dental-disorders/tooth-disorders/cavities',
  ],
  [
    'Journal of Dental Research · Four-year study in children',
    'https://pubmed.ncbi.nlm.nih.gov/22821238/',
  ],
  ['Caries Research · Dentin decay in adolescents', 'https://pubmed.ncbi.nlm.nih.gov/18446024/'],
  [
    'Healthline · How long cavities take to form',
    'https://www.healthline.com/health/how-long-it-takes-for-a-cavity-to-form',
  ],
  [
    'Cleveland Clinic · Spread of a dental abscess',
    'https://my.clevelandclinic.org/health/diseases/10943-abscessed-tooth',
  ],
  [
    'ADA · Sealants',
    'https://www.ada.org/resources/ada-library/oral-health-topics/dental-sealants',
  ],
  ['ADA · Restoring cavities', 'https://pubmed.ncbi.nlm.nih.gov/37380250/'],
  [
    'NHS · Inlays and onlays',
    'https://www.nhsbsa.nhs.uk/sites/default/files/2021-04/Article_2_Inlays_And_Onlays_Guidance_Final_V4.pdf',
  ],
  [
    'AAE · Root canal treatment',
    'https://www.aae.org/patients/root-canal-treatment/what-is-a-root-canal/root-canal-explained/',
  ],
  ['NHS · Dental abscess', 'https://www.nhs.uk/conditions/dental-abscess/'],
  [
    'FDA · Dental implants',
    'https://www.fda.gov/medical-devices/dental-devices/dental-implants-what-you-should-know',
  ],
];
function Anatomy({ copy }: { copy: Copy }) {
  const guide = useRef<HTMLDialogElement>(null);
  const t = useTranslations();
  return (
    <>
      <button
        className={styles.guideButton}
        aria-label={copy.anatomy}
        onClick={() => guide.current?.showModal()}
      >
        <BookOpen size={18} />
        {copy.anatomy}
      </button>
      <dialog
        className={styles.guide}
        ref={guide}
        aria-labelledby="guide-title"
        onClick={(e) => {
          if (e.target === guide.current) guide.current.close();
        }}
      >
        <div>
          <div className={styles.guideTop}>
            <h2 id="guide-title">{copy.anatomy}</h2>
            <button onClick={() => guide.current?.close()} aria-label={t('close')}>
              <X size={21} />
            </button>
          </div>
          <div className={styles.guideIntro}>
            <Image
              width={150}
              height={150}
              alt={copy.stages[0].title}
              src="/molar/0.webp"
              unoptimized
            />
            <p>{copy.about}</p>
          </div>
          <dl>
            {Object.entries(copy.definitions).map(([part, definition]) => (
              <div key={part}>
                <dt>{copy.parts[part as keyof typeof copy.definitions]}</dt>
                <dd>{definition}</dd>
              </div>
            ))}
          </dl>
          <p>{copy.key}</p>
          <details>
            <summary>{copy.sources}</summary>
            <div dir="ltr" lang="en">
              {references.map(([name, url]) => (
                <a key={name} href={url} target="_blank" rel="noopener noreferrer">
                  {name}
                  <ExternalLink size={14} />
                </a>
              ))}
            </div>
          </details>
        </div>
      </dialog>
    </>
  );
}

function Cost({ index, next, copy }: { index: number; next: boolean; copy: Copy }) {
  const level = costLevels[index + Number(next)];
  return (
    <span className={styles.cost} id={next ? 'later-cost' : 'now-cost'}>
      {next ? copy.nextCost : copy.nowCost}
      {level > 0 && (
        <span aria-hidden="true" className={styles.meter}>
          {[1, 2, 3, 4, 5].map((n) => (
            <span key={n} data-filled={n <= level} />
          ))}
        </span>
      )}
      <b>{copy.levels[level] ?? copy.variable}</b>
    </span>
  );
}

export function Explorer({ copy }: { copy: Copy }) {
  const t = useTranslations(),
    locale = useLocale();
  const [selection, select] = useState<Selection>({
    index: 3,
    state: 'current',
    animate: false,
  });
  const comparison = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // Stage links from the homepage also work on an already open guide.
  useEffect(() => {
    const openStage = () => {
      const match = /^#stage-(\d+)$/.exec(window.location.hash);
      if (!match || Number(match[1]) >= copy.stages.length) return;
      select({ index: Number(match[1]), state: 'current', animate: false });
      comparison.current?.scrollIntoView({
        block: 'start',
        behavior: 'instant',
      });
    };
    const initial = requestAnimationFrame(openStage);
    window.addEventListener('hashchange', openStage);
    return () => {
      cancelAnimationFrame(initial);
      window.removeEventListener('hashchange', openStage);
    };
  }, [copy.stages.length]);
  const { index, state } = selection;
  const current = copy.stages[index];
  const local = (n: number) => n.toLocaleString(locale);
  const title = (n: number) => (n ? t('stage') + ' ' + local(n) : copy.baseline);
  const choices = {
    current: t('current'),
    treated: index ? copy.plan : copy.healthyPlan,
    untreated: index ? t('untreated') : copy.healthyRisk,
  };
  function compare(next: Scenario, step = index) {
    const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    select({ index: step, state: next, animate });
    // The stage strip can be a full screen below the model on phones.
    const row = comparison.current;
    if (row && row.getBoundingClientRect().top < -20) {
      row.scrollIntoView({
        block: 'start',
        behavior: animate ? 'smooth' : 'instant',
      });
    }
  }
  function choose(n: number) {
    compare('current', n);
  }
  useEffect(() => {
    const row = strip.current;
    const tile = row?.children[index];
    if (tile && row) {
      const { left, right } = tile.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      if (left < bounds.left || right > bounds.right)
        row.scrollBy({ left: (left + right - bounds.left - bounds.right) / 2 });
    }
  }, [index]);
  // An untreated view illustrates a possible subsequent condition. Keep the
  // selected stage fixed so the patient can return to the same starting point.
  const displayed = index + (state === 'untreated' ? 1 : 0);
  return (
    <div className={styles.page}>
      <div className={'wrap ' + styles.shell}>
        <div className={styles.intro}>
          <div>
            <h1>{copy.heading}</h1>
            <p>{copy.intro}</p>
          </div>
          <Anatomy copy={copy} />
        </div>
        <div className={styles.main} ref={comparison}>
          <MolarViewer
            copy={copy}
            selection={selection}
            description={`${current.title} · ${choices[state]}. ${current[state]}`}
          />
          <section className={styles.side} aria-label={copy.compare}>
            <div className={styles.stepHead}>
              <span>{index ? copy.of.replace('{n}', local(index)) : copy.baseline}</span>
              <div>
                <button
                  aria-label={copy.before}
                  disabled={!index}
                  onClick={() => choose(index - 1)}
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  aria-label={copy.after}
                  disabled={index === copy.stages.length - 1}
                  onClick={() => choose(index + 1)}
                >
                  <ChevronRight size={20} />
                </button>
              </div>
            </div>
            <h2>{current.title}</h2>
            <div className={styles.choices}>
              {states.map((key) => {
                const Icon = icons[key];
                return (
                  <button
                    key={key}
                    data-state={key}
                    aria-label={
                      key === 'treated' && index ? copy.plan + ' · ' + t(key) : choices[key]
                    }
                    aria-describedby={
                      key +
                      '-copy' +
                      (key === 'current'
                        ? ''
                        : key === 'treated'
                          ? ' now-cost'
                          : ' later-cost timing')
                    }
                    aria-pressed={state === key}
                    onClick={() => compare(key)}
                  >
                    <span className={styles.symbol}>
                      <Icon size={21} />
                    </span>
                    <span>
                      <strong>{choices[key]}</strong>
                      <span id={key + '-copy'}>{current[key]}</span>
                      {key !== 'current' && (
                        <Cost copy={copy} index={index} next={key === 'untreated'} />
                      )}
                    </span>
                    <i>{state === key && <Check size={12} strokeWidth={3} />}</i>
                  </button>
                );
              })}
            </div>
            <div className={styles.timing} id="timing">
              <Hourglass size={17} />
              <div>
                <strong>{copy.timing}</strong> {current.timing}
              </div>
            </div>
            <div className={'scenario ' + styles.announcement} role="status" aria-live="polite">
              {title(index)} · {index ? t(state) : choices[state]}. {current[state]}
            </div>
          </section>
        </div>
        {displayed >= 6 && (
          <aside className={styles.emergency}>
            <TriangleAlert size={19} />
            {copy.urgent}
          </aside>
        )}
        <section className={styles.timeline} aria-labelledby="progress-title">
          <h2 id="progress-title">{copy.progression}</h2>
          <div className={styles.rail} ref={strip} role="group" aria-label={t('stages')}>
            {copy.stages.map(({ short }, i) => (
              <button
                key={i}
                aria-label={i ? title(i) + ' · ' + short : short}
                aria-pressed={index === i}
                onClick={() => choose(i)}
              >
                {i > 0 && <span>{local(i)}</span>}
                <Image
                  width={90}
                  height={90}
                  alt=""
                  src={`/molar/thumb-${i}.webp`}
                  unoptimized
                  draggable={false}
                />
                <strong>{short}</strong>
              </button>
            ))}
          </div>
        </section>
        <div className={styles.note}>
          <p>
            <Info size={17} />
            <span>
              {copy.note} {copy.costNote}
            </span>
          </p>
          <Link href={`/${locale}/consultation`}>
            {t('start')} <ArrowRight size={17} />
          </Link>
        </div>
      </div>
    </div>
  );
}
