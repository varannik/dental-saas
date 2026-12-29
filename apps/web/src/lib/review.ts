import {
  entriesAfter,
  findingProblem,
  findingsConflict,
  inRecordingOrder,
  isGap,
  stateOf,
  type ChartEntry,
  type ImageReading,
  type ImageReview,
  type ImageSuggestion,
  type PositionSuggestion,
  type FindingCode,
  type ReviewDecision,
  type Surface,
  type ToothLevel,
  type ToothPosition,
} from '@dental/contracts';

/**
 * The 3D model while a dentist works on it: the AI's draft and the dentist's own lines, each
 * open, kept or rejected. Nothing is stored until the dentist submits.
 */

export type LineStatus = 'open' | 'kept' | 'rejected';

export interface FindingLine {
  key: string;
  suggestion: ImageSuggestion | null;
  status: LineStatus;
  tooth: string;
  code: FindingCode;
  surfaces: Surface[];
  note: string;
}

export interface PositionLine {
  key: string;
  suggestion: PositionSuggestion | null;
  status: LineStatus;
  tooth: string;
  tip: number;
  level: ToothLevel;
}

export interface Draft {
  findings: FindingLine[];
  positions: PositionLine[];
}

export function draftFrom(reading: ImageReading | null): Draft {
  if (reading?.status !== 'done') return { findings: [], positions: [] };
  return {
    findings: reading.suggestions.map((suggestion) => ({
      key: suggestion.id,
      suggestion,
      status: 'open',
      tooth: suggestion.tooth,
      code: suggestion.code,
      surfaces: [],
      note: '',
    })),
    positions: reading.positions.map((suggestion) => ({
      key: suggestion.id,
      suggestion,
      status: 'open',
      tooth: suggestion.tooth,
      tip: suggestion.tip,
      level: suggestion.level,
    })),
  };
}

/** The lines of a finished review, to show them the same way. */
export function linesOf(review: ImageReview): Draft {
  const line = ({ id, decision }: { id: string; decision: ReviewDecision }) => ({
    key: id,
    suggestion: null,
    status: decision === 'rejected' ? ('rejected' as const) : ('kept' as const),
  });
  return {
    findings: review.findings.map((each) => ({
      ...line(each),
      tooth: each.tooth,
      code: each.code,
      surfaces: each.surfaces,
      note: each.note ?? '',
    })),
    positions: review.positions.map((each) => ({
      ...line(each),
      tooth: each.tooth,
      tip: each.tip,
      level: each.level,
    })),
  };
}

/** A line the dentist refused, or one of their own that they took back. */
const stands = (line: { status: LineStatus }) => line.status !== 'rejected';

/** The model as it would look: the chart so far with the standing lines on top. */
export function previewEntries(chart: ChartEntry[], findings: FindingLine[]): ChartEntry[] {
  let entries = chart;
  for (const line of inRecordingOrder(findings.filter(stands))) {
    const state = stateOf(line.code);
    if (!state) continue;
    // Until its surfaces are chosen, a surface finding colours the whole crown.
    for (const surface of line.surfaces.length ? line.surfaces : [null]) {
      const place = { tooth: line.tooth, surface, state };
      entries = [
        ...entriesAfter(entries, place),
        { ...place, note: line.note.trim() || null, findingId: line.key, updatedAt: '' },
      ];
    }
  }
  return entries;
}

export function previewPositions({ findings, positions }: Draft): ToothPosition[] {
  const missing = new Set(
    findings.filter((line) => stands(line) && isGap(line.code)).map((line) => line.tooth)
  );
  return positions
    .filter((line) => stands(line) && !missing.has(line.tooth))
    .map(({ tooth, tip, level }) => ({ tooth, tip, level }));
}

export type Problem = 'open' | 'surfaces' | 'surface' | 'note' | 'twice' | 'missing' | 'conflict';

/** What still keeps a line from being submitted. */
export function lineProblem(line: FindingLine | PositionLine, draft: Draft): Problem | null {
  if (line.status === 'rejected') return null;
  const kept = draft.findings.filter(stands);
  if ('code' in line) {
    const surfaces = line.surfaces.length ? line.surfaces : undefined;
    if (line.code === 'other' && !line.note.trim()) return 'note';
    if (findingProblem({ tooth: line.tooth, code: line.code, surfaces, note: line.note })) {
      return surfaces ? 'surface' : 'surfaces';
    }
    if (kept.some((o) => o.key !== line.key && o.tooth === line.tooth && o.code === line.code)) {
      return 'twice';
    }
    const against = kept.filter((o) => o.tooth === line.tooth && findingsConflict(line, o));
    if (against.length > 0) {
      return [line, ...against].some((each) => isGap(each.code)) ? 'missing' : 'conflict';
    }
  } else {
    if (draft.positions.some((o) => stands(o) && o.key !== line.key && o.tooth === line.tooth)) {
      return 'twice';
    }
    if (kept.some((o) => o.tooth === line.tooth && isGap(o.code))) return 'missing';
  }
  return line.status === 'open' ? 'open' : null;
}

/** The dentist's decision so far, in the words the record uses. */
export function lineDecision(line: FindingLine | PositionLine) {
  if (line.status !== 'kept') return line.status;
  if (!line.suggestion) return 'added' as const;
  const same =
    line.tooth === line.suggestion.tooth &&
    ('code' in line
      ? line.code === (line.suggestion as ImageSuggestion).code
      : line.tip === (line.suggestion as PositionSuggestion).tip &&
        line.level === (line.suggestion as PositionSuggestion).level);
  return same ? ('approved' as const) : ('corrected' as const);
}

/** The body of POST /v1/images/:id/review. */
export function reviewBody(readingId: string | null, draft: Draft): Record<string, unknown> {
  const base = (line: FindingLine | PositionLine) => ({
    ...(line.suggestion ? { suggestionId: line.suggestion.id } : {}),
    ...(line.status === 'rejected' ? { rejected: true } : {}),
    tooth: line.tooth,
  });
  // A line of the dentist's own that was taken back never existed.
  const real = (line: FindingLine | PositionLine) => line.suggestion !== null || stands(line);
  return {
    ...(readingId ? { readingId } : {}),
    findings: draft.findings.filter(real).map((line) => ({
      ...base(line),
      code: line.code,
      ...(stands(line) && line.surfaces.length ? { surfaces: line.surfaces } : {}),
      ...(stands(line) && line.note.trim() ? { note: line.note.trim() } : {}),
    })),
    positions: draft.positions
      .filter(real)
      .map((line) => ({ ...base(line), tip: line.tip, level: line.level })),
    wholeMouthChecked: true,
  };
}
