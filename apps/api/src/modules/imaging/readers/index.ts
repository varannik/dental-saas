import type { XrayReaderStatus } from '@dental/contracts';
import { ClaudeXrayReader } from './claude.js';
import type { XrayReader } from './types.js';

/**
 * The switch between X-ray readers (XRAY_READER). To add one, write its adapter, list it here
 * and give it a case below; the queue, the checks and the screens stay the same.
 */
export const XRAY_READER_IDS = ['claude', 'manual'] as const;
export type XrayReaderId = (typeof XRAY_READER_IDS)[number];

export interface XrayReaderSettings {
  XRAY_READER: XrayReaderId;
  XRAY_MODEL: string;
  ANTHROPIC_API_KEY?: string;
}

export interface XrayReaderChoice {
  reader: XrayReader | null;
  /** Why there is none. */
  reason: Extract<XrayReaderStatus['reason'], 'manual' | 'not_configured'> | null;
}

export function readerFromConfig(config: XrayReaderSettings): XrayReaderChoice {
  switch (config.XRAY_READER) {
    // Dentists chart what they see themselves; no image leaves the server.
    case 'manual':
      return { reader: null, reason: 'manual' };
    case 'claude':
      return config.ANTHROPIC_API_KEY
        ? {
            reader: new ClaudeXrayReader({
              apiKey: config.ANTHROPIC_API_KEY,
              model: config.XRAY_MODEL,
            }),
            reason: null,
          }
        : { reader: null, reason: 'not_configured' };
  }
}
