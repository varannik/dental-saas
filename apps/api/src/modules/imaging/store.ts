import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { SecretBox } from '../../platform/secret-box.js';
import { sha256Of } from './image-file.js';

/**
 * Where image files live. Files are named by clinic, image and content, and never change, so a
 * backup can copy them while the API runs. Another store, such as S3, fits behind this too.
 */
export interface ImageStore {
  put(ref: ImageRef, bytes: Buffer): Promise<void>;
  /** Null when there is no such file. Throws when it was changed. */
  get(ref: ImageRef): Promise<Buffer | null>;
  remove(ref: ImageRef): Promise<void>;
}

export interface ImageRef {
  clinicId: string;
  imageId: string;
  sha256: string;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

function pathOf({ clinicId, imageId, sha256 }: ImageRef): string {
  if (!UUID.test(clinicId) || !UUID.test(imageId) || !SHA256.test(sha256)) {
    throw new Error('Not an image reference.');
  }
  return join(clinicId, imageId, sha256);
}

/** Encrypted files in a private folder. */
export class FileImageStore implements ImageStore {
  constructor(
    private readonly root: string,
    private readonly box: SecretBox
  ) {}

  async put(ref: ImageRef, bytes: Buffer): Promise<void> {
    if (sha256Of(bytes) !== ref.sha256) throw new Error('The content does not match its name.');
    const name = pathOf(ref);
    const path = join(this.root, name);
    if (await stat(path).catch(() => null)) return;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // Written beside its place and renamed, so a half-written file never has the real name.
    const temporary = `${path}.${randomUUID()}.partial`;
    try {
      const file = await open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(this.box.encryptBytes(bytes, name));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async get(ref: ImageRef): Promise<Buffer | null> {
    const name = pathOf(ref);
    let sealed: Buffer;
    try {
      sealed = await readFile(join(this.root, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    return this.box.decryptBytes(sealed, name);
  }

  async remove(ref: ImageRef): Promise<void> {
    await rm(join(this.root, pathOf(ref)), { force: true });
  }
}
