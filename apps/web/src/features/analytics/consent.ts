import type { AnalyticsConfig } from './config';

export function consentKey(config: Exclude<AnalyticsConfig, { mode: 'disabled' }>) {
  return `pfc-analytics-consent:${config.mode}:${config.measurementId}`;
}
export const CONSENT_TTL = 180 * 24 * 60 * 60 * 1000;
const VERSION = 1;

export type ConsentChoice = 'granted' | 'denied';

export function consentRecord(choice: ConsentChoice, now: number) {
  return { version: VERSION, choice, expiresAt: now + CONSENT_TTL };
}

export function parseConsent(value: string | null, now: number): ConsentChoice | null {
  try {
    const record = JSON.parse(value ?? 'null');
    if (
      record?.version === VERSION &&
      (record.choice === 'granted' || record.choice === 'denied') &&
      Number.isSafeInteger(record.expiresAt) &&
      record.expiresAt > now &&
      record.expiresAt <= now + CONSENT_TTL
    ) {
      return record.choice;
    }
  } catch {
    // Corrupt or inaccessible consent is not consent.
  }
  return null;
}

export function consentSignals(choice: ConsentChoice) {
  return {
    analytics_storage: choice,
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  } as const;
}
