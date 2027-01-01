import { expect, test, type Locator, type Page } from '@playwright/test';
import { chapter, opening } from '../src/site/molar/scroll';

/** The public website: the scroll story, the map's consent and the OPG form. */

/** A changed label alone must not pass: reads a small copy of what WebGL drew. */
async function frame(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const small = document.createElement('canvas');
    small.height = small.width = 80;
    const paint = small.getContext('2d')!;
    paint.drawImage(element, 0, 0, 80, 80);
    const pixels = paint.getImageData(0, 0, 80, 80).data;
    let visible = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 150) visible += 1;
    if (visible < 700) throw new Error('The model did not render');
    return Array.from(pixels);
  });
}
async function difference(canvas: Locator, reference: number[]) {
  const pixels = await frame(canvas);
  return pixels.reduce((sum, v, i) => sum + Math.abs(v - reference[i]!), 0) / pixels.length;
}

/** One unit of the story is 52% of the window's height, within limits (story.module.css). */
const distance = (page: Page, position: number) =>
  Math.round(position * Math.min(620, Math.max(330, page.viewportSize()!.height * 0.52)));

const png = (page: Page, width: number, height: number) =>
  page
    .evaluate(
      ([w, h]) => {
        const canvas = document.createElement('canvas');
        canvas.width = w!;
        canvas.height = h!;
        canvas.getContext('2d')!.fillRect(0, 0, w!, h!);
        return canvas.toDataURL('image/png').split(',')[1]!;
      },
      [width, height]
    )
    .then((data) => Buffer.from(data, 'base64'));

test('the root opens in Persian, or in the language chosen before', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/fa$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole('link', { name: 'Staff sign-in' })).toHaveAttribute(
    'href',
    '/sign-in'
  );
  expect((await page.goto('/nothing-here'))!.status()).toBe(404);
});

test('scrolling centres the tooth, opens it, then treats and decays every stage', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/en');
  const story = page.locator('[data-stage]');
  const canvas = story.locator('[data-surface="live"] canvas');
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const centre = async () => {
    const { x, width } = (await canvas.boundingBox())!;
    return x + width / 2;
  };
  expect(await centre()).toBeGreaterThan(840);
  const initial = await frame(canvas);
  let last = 0;
  async function scroll(position: number, phase: string) {
    const to = distance(page, position);
    await page.mouse.wheel(0, to - last);
    last = to;
    await expect(story).toHaveAttribute('data-phase', phase);
  }
  await scroll(0.65, 'center');
  await expect.poll(centre).toBeCloseTo(640, 0);
  await scroll(1, 'reveal');
  await scroll(opening + 0.25, 'current');
  await expect.poll(() => difference(canvas, initial)).toBeGreaterThan(2);
  for (let index = 0; index <= 7; index += 1) {
    const start = opening + chapter * index;
    if (index) await scroll(start + 0.25, 'current');
    await expect(story).toHaveAttribute('data-stage', String(index));
    const before = await frame(canvas);
    await scroll(start + 1.76, 'treated');
    await expect(story).toContainText(index ? 'Treatment plan' : 'Prevention');
    if (index) await expect.poll(() => difference(canvas, before)).toBeGreaterThan(0.3);
    await scroll(start + 2.87, 'untreated');
    await expect(story).toContainText('Cost at next stage');
  }
  // And back up again.
  await scroll(opening + chapter * 4 + 0.25, 'current');
  await expect(story).toHaveAttribute('data-stage', '4');
  await story.getByRole('link', { name: 'Open the full 3D guide' }).click();
  await expect(page).toHaveURL(/\/en\/education#stage-4$/);
  await expect(page.getByRole('heading', { name: 'Deep decay', exact: true })).toBeInViewport();
  await expect(page.locator('[data-mode="live"] canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a phone with reduced motion and no WebGL, still images tell the story', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value: function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
        return kind === 'webgl2' ? null : Reflect.apply(original, this, [kind, ...rest]);
      },
    });
  });
  await page.goto('/fa');
  const story = page.locator('[data-stage]');
  const image = story.locator('[data-surface="static"] img[src^="/molar/"]');
  await expect(image).toHaveAttribute('src', '/molar/0.webp');
  for (const [step, poster] of [
    [0.2, '7'],
    [1.1, '7-care'],
    [2.2, '8'],
    [0.1, '7'],
  ] as const) {
    await page.evaluate((y) => window.scrollTo(0, y), distance(page, opening + 7 * chapter + step));
    await expect(image).toHaveAttribute('src', `/molar/${poster}.webp`);
    await expect(image).toBeInViewport({ ratio: 1 });
  }
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

test('the contact page has the clinic numbers and asks before loading Google Maps', async ({
  page,
}) => {
  const google: string[] = [];
  await page.route(/google\.com/, (route) => {
    google.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<p>map</p>' });
  });
  await page.goto('/en/contact');
  await expect(page.locator('a[href="tel:+989376441842"]')).toBeVisible();
  await expect(page.locator('a[href^="tel:+9821"]')).toHaveCount(2);
  expect(google).toEqual([]);
  await page.getByRole('button', { name: 'Load interactive map' }).click();
  await expect(page.frameLocator('iframe').getByText('map')).toBeVisible();
  expect(google).toHaveLength(1);
});

test('the OPG form checks its fields and sends each form once', async ({ page }) => {
  const sent: string[] = [];
  let answer = 500;
  await page.route('**/v1/site', (route) =>
    route.fulfill({ json: { open: true, retentionDays: 30 } })
  );
  await page.route('**/v1/site/opg-requests', (route) => {
    sent.push(route.request().postDataBuffer()!.toString('latin1'));
    return route.fulfill({ status: answer, json: {} });
  });
  await page.goto('/fa/consultation');
  await page.getByRole('button', { name: 'درخواست OPG' }).click();
  const id = page.locator('[name=nationalId]');
  const submit = page.locator('button[type=submit]');
  await id.fill('۰۰۱۲۳۴۵۶۷');
  await page.locator('[name=phone]').fill('۰۹۱۰ ۰۰۰ ۰۰۰۰');
  await page.locator('[name=consent]').check();
  await submit.click();
  await expect(page.locator('[name=nationalId]:invalid')).toBeVisible();
  expect(sent).toEqual([]);
  await id.fill('۰۰۱۲۳۴۵۶۷۸');
  await submit.click();
  await expect(page.locator('main').getByRole('alert')).toBeVisible();
  answer = 201;
  await submit.click();
  await expect(page.getByRole('status')).toContainText('درخواست');
  const ids = sent.map((body) => /name="id"\r\n\r\n(\S+)/.exec(body)![1]);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);

  await page.goto('/en/consultation');
  const image = page.locator('[name=image]');
  const wrong = { name: 'opg.png', mimeType: 'image/png', buffer: Buffer.from('not an image') };
  await image.setInputFiles(wrong);
  await expect(page.getByText('The image could not be read.')).toBeVisible();
  await image.setInputFiles({ ...wrong, buffer: await png(page, 200, 90) });
  await expect(page.getByText('too small or too large')).toBeVisible();
  await image.setInputFiles({ ...wrong, buffer: await png(page, 1600, 800) });
  await expect(page.getByRole('img', { name: 'Image preview' })).toBeVisible();
  await page.locator('[name=phone]').fill('09100000000');
  await page.locator('[name=consent]').check();
  await submit.click();
  await expect(page.getByText('OPG image received')).toBeVisible();
  expect(sent).toHaveLength(3);
});
