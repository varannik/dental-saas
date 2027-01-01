import type { View } from './renderer';
import type { Copy } from './explorer';
import styles from './explorer.module.css';

type Part = keyof Copy['parts'];
type Point = [number, number, number];
type Label = [Part, Point, 'left' | 'right', number, string?];

function markers({ stage: s, treated, section }: View) {
  const dark = '#546982',
    warm = '#cb5340',
    cool = '#068584';
  const result: Label[] = [];
  const implant = treated && s === 7;
  const canalWork = treated && s >= 5;
  const damage = s >= 6 && !treated;
  if (implant) {
    result.push(
      ['newCrown', [-3.2, 3.7, section ? 0.08 : 3.8], 'left', 21, cool],
      ['implant', [1.1, -6.7, section ? 0.08 : 1.45], 'right', 58, cool]
    );
    if (section) result.push(['connector', [1.31, 1.48, 0.07], 'left', 44, cool]);
  } else if (section) {
    if (!damage) {
      if (s === 4 && treated) result.push(['fill', [-5.09, 3.28, 0.15], 'left', 19, cool]);
      else
        result.push([
          canalWork ? 'newCrown' : 'enamel',
          s === 5 && !treated ? [-3.52, 5.78, 0.14] : [-4.87, 4.57, 0.14],
          'left',
          16,
          canalWork ? cool : dark,
        ]);
      if (s > 0 && !canalWork) {
        const repair: Part = s === 1 ? 'seal' : s === 4 ? 'onlay' : 'fill';
        result.push([
          treated ? repair : s === 1 ? 'spot' : 'decay',
          [s < 3 ? -0.36 : 0.51, s === 1 && treated ? 5.47 : s < 3 ? 5.08 : 4.61, 0.1],
          'right',
          11,
          treated ? cool : warm,
        ]);
      }
    }
    if (!canalWork)
      result.push([
        'dentin',
        [-3.36, damage ? -1.7 : 1.51, 0.08],
        'left',
        damage ? 40 : 34,
        '#b7762e',
      ]);
    if (s < 6 && !canalWork) result.push(['pulp', [0.76, 0.22, 0.37], 'right', 43, '#d3454e']);
    if (canalWork) {
      result.push(['sealed', [-3.75, -7.67, 0.28], 'left', 65, cool]);
      if (s === 6) result.push(['post', [3.37, -4.8, 0.3], 'right', 42, cool]);
    } else {
      result.push(['canal', [-3.75, -7.67, 0.28], 'left', 65, '#cc5152']);
    }
  } else {
    if (!damage) result.push([canalWork ? 'newCrown' : 'crown', [-3.4, 3.26, 4.14], 'left', 23]);
    result.push(['root', [-2.95, -7.3, 2.03], 'left', 68]);
  }
  if (!section || damage || canalWork || !s)
    result.push(['gum', [6.29, -0.68, -0.79], 'right', 30, '#b6576f']);
  result.push(['bone', [5.85, -9.38, -1.21], 'right', 71]);
  if (damage)
    result.push([s === 8 ? 'infection' : 'abscess', [-4.05, -14.69, 0.08], 'left', 86, warm]);
  return result;
}

// Project landmarks with the identical camera basis used in the fragment shader.
function project([x, y, z]: Point, { yaw, pitch, zoom }: View) {
  const right = x * Math.cos(yaw) - (z + 0.6) * Math.sin(yaw);
  const depth = x * Math.sin(yaw) + (z + 0.6) * Math.cos(yaw);
  const up = (y + 4.06) * Math.cos(pitch) - depth * Math.sin(pitch);
  return [50 + (right * zoom * 100) / 28, 50 - (up * zoom * 100) / 28];
}

export function labelsVisible({ yaw, pitch, zoom }: View) {
  return Math.cos(yaw) >= 0.76 && pitch <= 0.62 && pitch >= -0.2 && zoom <= 1.18;
}
export function Annotations({
  view,
  parts,
  focus,
}: {
  view: View;
  parts: Copy['parts'];
  focus: number;
}) {
  return (
    <div className={styles.annotations} aria-hidden="true">
      {markers(view).map(([key, p, side, endY, color]) => {
        const [x, baseY] = project(p, view);
        const y = baseY + (50 - focus) * Math.max(0, view.zoom - 1);
        if (y > 97 || y < 3) return null;
        const endX = side === 'left' ? 16 : 84;
        const elbow = side === 'left' ? 22 : 78;
        return (
          <div key={key}>
            <svg viewBox="0 0 100 100">
              <path d={`M${x},${y} L${elbow},${endY} H${endX}`} vectorEffect="non-scaling-stroke" />
              <circle
                cx={x}
                cy={y}
                r=".94"
                fill={color ?? '#546982'}
                stroke="white"
                strokeWidth=".36"
              />
            </svg>
            <span
              style={{
                [side === 'left' ? 'right' : 'left']: '86%',
                top: endY + '%',
              }}
            >
              {parts[key]}
            </span>
          </div>
        );
      })}
    </div>
  );
}
