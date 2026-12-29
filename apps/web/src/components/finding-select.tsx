'use client';

import { FINDING_CODES, FINDING_GROUPS, FINDINGS, type FindingCode } from '@dental/contracts';
import messages from '../messages/en.json';

const t = messages.sessions;

export const codeName = (code: string) => t.codes[code as keyof typeof t.codes] ?? code;

/** Without the explanation in brackets, for a small label. */
export const shortName = (name: string) => name.replace(/ \(.*\)$/, '');

/** Every finding, in groups. */
export function FindingSelect({
  value,
  onChange,
  withSound = false,
  className,
}: {
  value: FindingCode;
  onChange: (code: FindingCode) => void;
  /** Offer "sound", which clears the place. */
  withSound?: boolean;
  className?: string;
}) {
  return (
    <select
      className={className}
      value={value}
      onChange={(event) => onChange(event.target.value as FindingCode)}
    >
      {FINDING_GROUPS.map((group) => (
        <optgroup key={group} label={t.groups[group]}>
          {FINDING_CODES.filter(
            (code) => FINDINGS[code].group === group && (withSound || code !== 'sound')
          ).map((code) => (
            <option key={code} value={code}>
              {code === 'sound' ? t.soundOption : codeName(code)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
