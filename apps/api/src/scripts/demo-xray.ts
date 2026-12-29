import { crc32, deflateSync } from 'node:zlib';

/**
 * A drawing in the shape of an OPG, for the demo patient. It is computed, not a photograph of
 * anyone, and says so in the picture. It exists so that the X-ray screens have something to show.
 */

const WIDTH = 1600;
const HEIGHT = 800;

export interface DemoTooth {
  gap?: true;
  /** Lies deep in the jaw, leaning forward. */
  buried?: true;
  filling?: true;
  decay?: true;
  rootFilling?: true;
  /** A dark area at the root tip. */
  lesion?: true;
}

// 5 x 7 letters, one string of bits a row.
const LETTERS: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
};

const step = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** 1 inside, 0 outside, with a soft edge. */
const ellipse = (x: number, y: number, rx: number, ry: number) =>
  1 - step(0.8, 1.1, Math.hypot(x / rx, y / ry));

/** Crown half-width by position from the midline: incisors, canine, premolars, molars. */
const HALF_WIDTH = [25, 23, 25, 25, 25, 37, 36, 33];
const ROOT = [120, 115, 145, 125, 125, 115, 110, 95];

export function drawDemoXray(teeth: Record<string, DemoTooth>): Buffer {
  const light = new Float32Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const across = (x - WIDTH / 2) / (WIDTH / 2);
      const bite = 400 - 62 * across * across;
      const jaw = 1 - step(195, 330, Math.abs(y - bite));
      const sides = 1 - step(0.8, 1, Math.abs(across));
      const grain = Math.sin(x * 0.9 + y * 0.35) * Math.sin(y * 0.8 - x * 0.22);
      const edge = Math.exp(-(((y - bite - 270) / 14) ** 2));
      light[y * WIDTH + x] =
        18 +
        sides * (62 * jaw + 5 * grain * jaw + 50 * edge) -
        26 * ellipse(x - 800, y - 60, 90, 70);
    }
  }

  const paint = (cx: number, cy: number, reach: number, at: (x: number, y: number) => number) => {
    for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(HEIGHT, cy + reach); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(WIDTH, cx + reach); x += 1) {
        light[y * WIDTH + x]! += at(x - cx, y - cy);
      }
    }
  };

  for (const [upper, right, left] of [
    [true, 1, 2],
    [false, 4, 3],
  ] as const) {
    for (const [quadrant, side] of [
      [right, -1],
      [left, 1],
    ] as const) {
      let offset = 3;
      for (let position = 1; position <= 8; position += 1) {
        const half = HALF_WIDTH[position - 1]! * (upper || position > 2 ? 1 : 0.8);
        const x = WIDTH / 2 + side * (offset + half);
        offset += 2 * half + 5;
        const tooth = teeth[`${quadrant}${position}`] ?? {};
        if (tooth.gap) continue;
        const across = (x - WIDTH / 2) / (WIDTH / 2);
        const biteY = 400 - 62 * across * across;
        const up = upper ? -1 : 1;
        const cy = biteY + up * (tooth.buried ? 125 : 40);
        const angle = tooth.buried ? side * up * -1.1 : 0;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const length = ROOT[position - 1]!;
        const roots = position >= 6 ? [-0.5, 0.5] : [0];

        paint(x, cy, length + 90, (dx, dy) => {
          // u runs across the tooth, v from the crown to the root tips.
          const u = dx * cos + dy * sin;
          const v = (-dx * sin + dy * cos) * up;
          const crown = ellipse(u, v, half, 40);
          let root = 0;
          let canal = 0;
          let dark = 0;
          for (const place of roots) {
            const middle = place * half * (1 + 0.25 * step(0, length, v));
            const width =
              (roots.length > 1 ? half * 0.52 : half * 0.78) * (1 - 0.68 * step(0, length, v));
            const along = step(-10, 10, v) * (1 - step(length - 10, length + 4, v));
            root = Math.max(
              root,
              along * (1 - step(width * 0.8, width * 1.1, Math.abs(u - middle)))
            );
            const inside = step(4, 16, v) * (1 - step(length - 22, length - 10, v));
            canal = Math.max(canal, inside * (1 - step(1.5, 5, Math.abs(u - middle * 0.95))));
            dark = Math.max(dark, ellipse(u - middle, v - length - 6, 22, 20));
          }
          const body = Math.max(crown, root * 0.86);
          const enamel = crown * step(0.62, 0.92, Math.hypot(u / half, v / 40)) * (v < 8 ? 1 : 0);
          let value = 78 * body + 38 * enamel;
          value -= 30 * ellipse(u, v - 4, half * 0.36, 13);
          value += canal * (tooth.rootFilling ? 105 : -34);
          if (tooth.filling) value += 95 * ellipse(u - half * 0.1, v + 24, half * 0.55, 13) * crown;
          if (tooth.decay) value -= 88 * ellipse(u - half * 0.62, v + 14, half * 0.38, 17) * crown;
          if (tooth.lesion) value -= 58 * dark * (1 - root);
          return value;
        });
      }
    }
  }

  const words = 'DEMO DRAWING';
  const size = 4;
  [...words].forEach((letter, index) => {
    LETTERS[letter]?.forEach((bits, row) => {
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < 5 * size; x += 1) {
          if (bits[Math.floor(x / size)] !== '1') continue;
          light[(28 + row * size + y) * WIDTH + 28 + index * 6 * size + x] = 215;
        }
      }
    });
  });
  return greyPng(light);
}

function greyPng(light: Float32Array): Buffer {
  const rows = Buffer.alloc((WIDTH + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      rows[y * (WIDTH + 1) + 1 + x] = Math.min(255, Math.max(0, Math.round(light[y * WIDTH + x]!)));
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8; // bits a pixel; colour type 0 is grey
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
