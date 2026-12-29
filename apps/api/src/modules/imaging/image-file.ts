import { createHash } from 'node:crypto';
import type { ImageType } from '@dental/contracts';

export const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export interface ImageInfo {
  contentType: ImageType;
  width: number;
  height: number;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** What the bytes themselves say they are; a file name or header proves nothing. */
export function inspectImage(bytes: Buffer): ImageInfo | null {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG)) {
    if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
    return sized('image/png', bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return inspectJpeg(bytes);
  return null;
}

const sized = (contentType: ImageType, width: number, height: number): ImageInfo | null =>
  width > 0 && height > 0 ? { contentType, width, height } : null;

function inspectJpeg(bytes: Buffer): ImageInfo | null {
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    // Start of frame, except the tables that share the range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return sized('image/jpeg', bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
    }
    if (marker === 0xda || marker === 0xd9) return null;
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/**
 * Whether a JPEG carries text or metadata, where devices put names and dates. The browser draws
 * the copy anew, which leaves none; this checks that nobody sent the original instead.
 */
export function hasMetadata(jpeg: Buffer): boolean {
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) return false;
    // APP1 to APP15 except the ICC colour profile (APP2) and Adobe (APP14), and comments.
    if (
      (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee) ||
      marker === 0xfe
    ) {
      return true;
    }
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  return false;
}
