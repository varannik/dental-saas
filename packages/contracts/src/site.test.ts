import { describe, expect, it } from 'vitest';
import { opgRequestSubmit } from './commands.js';
import { callbackPhone, siteNationalId, siteOpgForm } from './site.js';

const id = '0192f3a1-7c1e-7d7a-9b0e-3d2a4c5e6f70';
const form = { id, locale: 'fa', consent: 'assessment-v1', phone: '۰۹۱۰ ۰۰۰ ۰۰۰۰' };

describe('website requests', () => {
  it('reads Persian, Arabic and Western digits and keeps leading zeros', () => {
    expect(siteNationalId.parse('۰۰۱۲۳۴۵۶۷۸')).toBe('0012345678');
    expect(siteNationalId.parse('٠٠١٢٣٤٥٦٧٨')).toBe('0012345678');
    expect(siteNationalId.safeParse('001234567').success).toBe(false);
    expect(callbackPhone.parse('+98 (910) 000-0000')).toBe('+989100000000');
    expect(callbackPhone.safeParse('0000').success).toBe(false);
  });

  it('asks for a national ID only when the visitor needs an OPG', () => {
    expect(siteOpgForm.parse({ ...form, kind: 'upload' }).phone).toBe('09100000000');
    expect(siteOpgForm.safeParse({ ...form, kind: 'request' }).success).toBe(false);
    expect(
      siteOpgForm.safeParse({ ...form, kind: 'upload', nationalId: '0012345678' }).success
    ).toBe(false);
    expect(siteOpgForm.safeParse({ ...form, kind: 'upload', consent: '' }).success).toBe(false);
  });

  it('keeps contact details out of the command log', () => {
    const payload = {
      requestId: id,
      kind: 'request' as const,
      locale: 'fa' as const,
      consentVersion: 'assessment-v1' as const,
      retentionDays: 30,
      contactEncrypted: 'v1.sealed',
      phoneIndex: 'a'.repeat(64),
    };
    expect(opgRequestSubmit.payload.safeParse(payload).success).toBe(true);
    expect(opgRequestSubmit.payload.safeParse({ ...payload, kind: 'upload' }).success).toBe(false);
    const logged = JSON.stringify(opgRequestSubmit.redact!(payload));
    expect(logged).not.toContain('v1.sealed');
    expect(logged).not.toContain('a'.repeat(64));
  });
});
