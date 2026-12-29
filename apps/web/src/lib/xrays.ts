import {
  IMAGE_LIMITS,
  IMAGE_TYPES,
  readingSize,
  type ImageBox,
  type PatientImage,
} from '@dental/contracts';
import messages from '../messages/en.json';

/** How often a page asks again while the AI reads. */
export const READING_POLL_MS = 5000;

export const isWaiting = ({ reading }: PatientImage) =>
  reading?.status === 'queued' || reading?.status === 'running';

export const imageName = ({ takenOn, uploadedAt }: PatientImage) =>
  takenOn
    ? messages.xrays.takenOnDate.replace('{date}', takenOn)
    : messages.xrays.uploadedOnDate.replace('{date}', uploadedAt.slice(0, 10));

/** Why a chosen file cannot be uploaded, or null. The server checks the content again. */
export function fileProblem(file: { size: number; type: string }): 'tooLarge' | 'wrongType' | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'wrongType';
  return file.size > IMAGE_LIMITS.originalBytes ? 'tooLarge' : null;
}

/** The rectangle between two corners, as shares of the image; null for a click without a drag. */
export function coverBetween(
  from: { x: number; y: number },
  to: { x: number; y: number }
): ImageBox | null {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const [x1, x2] = [clamp(from.x), clamp(to.x)].sort((a, b) => a - b) as [number, number];
  const [y1, y2] = [clamp(from.y), clamp(to.y)].sort((a, b) => a - b) as [number, number];
  if (x2 - x1 < 0.004 || y2 - y1 < 0.004) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Whole pixels that contain the rectangle, so no edge of a letter stays visible. */
export function coverPixels(cover: ImageBox, width: number, height: number) {
  const left = Math.floor(cover.x * width);
  const top = Math.floor(cover.y * height);
  return {
    left,
    top,
    width: Math.ceil((cover.x + cover.width) * width) - left,
    height: Math.ceil((cover.y + cover.height) * height) - top,
  };
}

/**
 * Draws the copy for the AI reader: at the size it sees, with the covers painted into the
 * pixels. A new drawing carries none of the original file's metadata.
 */
export async function makeCopy(image: HTMLImageElement, covers: ImageBox[]): Promise<Blob> {
  const { width, height } = readingSize(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser cannot draw the copy.');
  context.fillStyle = '#000';
  // Transparent PNG areas would otherwise depend on the browser.
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  for (const cover of covers) {
    const area = coverPixels(cover, width, height);
    context.fillRect(area.left, area.top, area.width, area.height);
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The browser cannot make a JPEG.'))),
      'image/jpeg',
      0.92
    )
  );
}
