import { z } from 'zod';
import { IMAGE_LIMITS, type ImageType } from './imaging.js';

/** Requests that visitors send from the public website (ADR 0016). */

/** A visitor either sends an OPG they have, or asks the clinic to arrange one. */
export const OPG_REQUEST_KINDS = ['upload', 'request'] as const;
export type OpgRequestKind = (typeof OPG_REQUEST_KINDS)[number];

export const SITE_LOCALES = ['fa', 'en'] as const;

/** Names the consent text that the visitor saw. Change it together with that text. */
export const SITE_CONSENT_VERSION = 'assessment-v1';

/** Smaller than what staff may upload, because anyone can send one. */
export const SITE_IMAGE_BYTES = 8 * 1024 * 1024;

/** Persian and Arabic-Indic digits as Western ones. */
export const westernDigits = (value: string) =>
  value.replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) % 16));

const digits = z.string().trim().max(40).transform(westernDigits);

/** Format only; leading zeros are kept. */
export const siteNationalId = digits.pipe(z.string().regex(/^[0-9]{10}$/));

export const callbackPhone = digits
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?[0-9]{7,15}$/));

const common = {
  /** Made by the browser, so sending the same form again cannot make a second request. */
  id: z.string().uuid(),
  phone: callbackPhone,
  locale: z.enum(SITE_LOCALES),
  consent: z.literal(SITE_CONSENT_VERSION),
};

/** The text fields of POST /v1/site/opg-requests; an upload also carries `image`. */
export const siteOpgForm = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('request'), nationalId: siteNationalId }).strict(),
  z.object({ ...common, kind: z.literal('upload') }).strict(),
]);

/** GET /v1/site. Closed until the server is told which clinic the site belongs to. */
export type SiteStatus = { open: true; retentionDays: number } | { open: false };

export const fitsImageLimits = (width: number, height: number) =>
  width >= IMAGE_LIMITS.minWidth &&
  height >= IMAGE_LIMITS.minHeight &&
  Math.max(width, height) <= IMAGE_LIMITS.maxSide;

/** One waiting request in the clinic's inbox. */
export interface OpgRequest {
  id: string;
  kind: OpgRequestKind;
  phone: string;
  /** Only with a request for an OPG. */
  nationalId: string | null;
  locale: (typeof SITE_LOCALES)[number];
  image: { contentType: ImageType; width: number; height: number } | null;
  receivedAt: string;
  /** Deleted after this moment, as the consent text promises. */
  expiresAt: string;
}

/** GET /v1/opg-requests: open requests, oldest first. */
export interface OpgRequestList {
  requests: OpgRequest[];
}
