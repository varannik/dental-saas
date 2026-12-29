'use client';

import { PATIENT_SEX } from '@dental/contracts';
import type { FormEvent, ReactNode } from 'react';
import messages from '../messages/en.json';
import type { PatientForm } from '../lib/patients';

/** The patient details form, shared by registration and editing. */

const t = messages.patients;

export const inputClass =
  'h-12 w-full rounded-2xl border border-field bg-white/85 px-4 text-base text-ink outline-none focus:border-brand-700 focus:bg-white focus:ring-3 focus:ring-brand-700/25 aria-[invalid=true]:border-2 aria-[invalid=true]:border-stop';
export const primaryButton =
  'h-12 rounded-full btn-main px-6 text-base font-semibold disabled:cursor-not-allowed';
/** For what writes to the patient's record for good: saving a review, signing. */
export const finalButton =
  'h-12 rounded-full btn-final px-6 text-base font-semibold disabled:cursor-not-allowed';
export const secondaryButton = 'h-12 rounded-full btn-quiet px-5 font-medium disabled:opacity-50';

export function PatientFormFields({
  form,
  onChange,
  errors,
  nationalIdMasked,
}: {
  form: PatientForm;
  onChange: (form: PatientForm) => void;
  errors: Record<string, string>;
  /** The stored, masked national ID when editing. */
  nationalIdMasked?: string | null;
}) {
  const field = (key: keyof PatientForm) => ({
    value: form[key],
    'aria-invalid': errors[key] ? true : undefined,
    onChange: (event: { target: { value: string } }) =>
      onChange({ ...form, [key]: event.target.value }),
  });

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label={t.givenName} error={errors.givenName}>
        <input className={inputClass} autoComplete="off" required {...field('givenName')} />
      </Field>
      <Field label={t.familyName} error={errors.familyName}>
        <input className={inputClass} autoComplete="off" required {...field('familyName')} />
      </Field>
      <Field label={t.birthDate} error={errors.birthDate}>
        <input className={inputClass} type="date" required {...field('birthDate')} />
      </Field>
      <Field label={t.sex} error={errors.sex}>
        <select className={inputClass} required {...field('sex')}>
          <option value="" disabled>
            {t.choose}
          </option>
          {PATIENT_SEX.map((sex) => (
            <option key={sex} value={sex}>
              {t.sexOptions[sex]}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.phone} optional error={errors.phone}>
        <input className={inputClass} type="tel" autoComplete="off" {...field('phone')} />
      </Field>
      <Field label={t.email} optional error={errors.email}>
        <input className={inputClass} type="email" autoComplete="off" {...field('email')} />
      </Field>
      <Field
        label={t.nationalId}
        optional
        error={errors.nationalId}
        hint={nationalIdMasked ? `${nationalIdMasked} · ${t.nationalIdReplace}` : t.nationalIdHint}
      >
        <input className={inputClass} autoComplete="off" {...field('nationalId')} />
      </Field>
    </div>
  );
}

function Field({
  label,
  optional,
  error,
  hint,
  children,
}: {
  label: string;
  optional?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">
        {label}
        {optional && <span className="ml-1 font-normal text-soft">({t.optional})</span>}
      </span>
      {children}
      {error ? (
        <span className="text-sm text-stop">{error}</span>
      ) : (
        hint && <span className="text-sm text-soft">{hint}</span>
      )}
    </label>
  );
}

export function FormActions({
  busy,
  onCancel,
  saveLabel = t.save,
}: {
  busy: boolean;
  onCancel?: () => void;
  saveLabel?: string;
}) {
  return (
    <div className="flex flex-wrap gap-3">
      <button type="submit" className={primaryButton} disabled={busy}>
        {busy ? t.saving : saveLabel}
      </button>
      {onCancel && (
        <button type="button" className={secondaryButton} onClick={onCancel} disabled={busy}>
          {t.cancel}
        </button>
      )}
    </div>
  );
}

export type FormSubmit = (event: FormEvent) => void;
