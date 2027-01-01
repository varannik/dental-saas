'use client';
import { useState } from 'react';
import { useTranslations, useLocale } from './i18n-client';
import { arch, toothInfo } from './teeth';

type ChartProps = {
  initial?: number;
  affected?: number[];
  onSelect?: (id: number) => void;
  label?: (id: number) => string;
};
export function Chart({ initial = 11, affected = [], onSelect, label }: ChartProps) {
  const [selected, select] = useState(initial);
  const t = useTranslations(),
    l = useLocale();
  const number = (n: number) => label?.(n) ?? n.toLocaleString(l);
  const info = toothInfo(selected),
    d = info.dentition;
  function choose(id: number) {
    select(id);
    onSelect?.(id);
  }
  return (
    <div className="split chart">
      <div className="panel">
        <div className="switch">
          {(['permanent', 'primary'] as const).map((v) => (
            <button
              type="button"
              key={v}
              aria-pressed={d === v}
              onClick={() => choose(v === 'primary' ? 51 : 11)}
            >
              {t(v)}
            </button>
          ))}
        </div>
        <div className="arches" dir="ltr">
          {(['upper', 'lower'] as const).map((jaw) => {
            const teeth = arch(d, jaw),
              half = teeth.length / 2;
            return (
              <div key={jaw} className={jaw}>
                <div className="arch" role="group" aria-label={t(jaw)}>
                  {teeth.map((id, i) => {
                    const sign = i < half ? -1 : 1;
                    const offset = Math.abs(i - half + 0.5) - 0.5;
                    const x = [0.5, 1.45, 2.27, 2.78, 3, 3.1, 3.15, 3.18][offset];
                    const y = [0, 0.16, 0.62, 1.37, 2.25, 3.15, 4.06, 4.97][offset];
                    const marked = affected.includes(id);
                    return (
                      <button
                        key={id}
                        value={id}
                        className={'pick' + (marked ? ' marked' : '')}
                        type="button"
                        style={{
                          left: 50 + sign * x * 13.3 + '%',
                          [jaw === 'upper' ? 'top' : 'bottom']: y * (half === 5 ? 30 : 15.5) + '%',
                        }}
                        aria-label={
                          t('tooth') + ' ' + number(id) + (marked ? ', ' + t('marked') : '')
                        }
                        aria-pressed={selected === id}
                        onClick={() => choose(id)}
                      >
                        {number(id)}
                      </button>
                    );
                  })}
                  <span>{t(jaw)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="stack">
        <p>{t('chartHint')}</p>
        <div aria-live="polite" className="panel">
          <div className="lineup">
            <h2>{t('type' + info.type)}</h2>
            <strong dir="ltr" className="tooth-id">
              {label ? '' : 'FDI '}
              {number(selected)}
            </strong>
          </div>
          <p>
            {t(info.jaw)} · {t(info.side)} · {t(d)}
          </p>
          {affected.includes(selected) && <strong>{t('marked')}</strong>}
        </div>
        <p className="note">{t('schematic')}</p>
      </div>
    </div>
  );
}
