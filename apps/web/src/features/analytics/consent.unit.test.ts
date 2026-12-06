import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DUMMY_MEASUREMENT_ID, resolveAnalyticsConfig } from './config.ts';
import { CONSENT_TTL, consentKey, consentRecord, consentSignals, parseConsent } from './consent.ts';

const now = 1_800_000_000_000;

test('analytics is opt-in and the dummy ID can only select network-free demo mode', () => {
  const disabled = { mode: 'disabled' };
  for (const [mode, id] of [
    [undefined, undefined],
    ['disabled', DUMMY_MEASUREMENT_ID],
    ['demo', 'G-UNKNOWN123'],
    ['live', DUMMY_MEASUREMENT_ID],
    ['live', 'javascript:bad'],
    ['unknown', DUMMY_MEASUREMENT_ID],
    ['live', undefined],
  ])
    assert.deepEqual(resolveAnalyticsConfig(mode, id), disabled);
  assert.deepEqual(resolveAnalyticsConfig('demo', DUMMY_MEASUREMENT_ID), {
    mode: 'demo',
    measurementId: DUMMY_MEASUREMENT_ID,
  });
  assert.deepEqual(resolveAnalyticsConfig('live', 'G-SYNTHETIC123'), {
    mode: 'live',
    measurementId: 'G-SYNTHETIC123',
  });
});

test('consent persists for exactly 180 days and rejects invalid, old or future records', () => {
  for (const choice of ['granted', 'denied'] as const) {
    const record = consentRecord(choice, now);
    assert.equal(parseConsent(JSON.stringify(record), now), choice);
    assert.equal(parseConsent(JSON.stringify(record), now + CONSENT_TTL - 1), choice);
    assert.equal(parseConsent(JSON.stringify(record), now + CONSENT_TTL), null);
    assert.equal(parseConsent(JSON.stringify(record), now - 1), null);
  }
  for (const value of [
    null,
    '{',
    '{}',
    'true',
    JSON.stringify({ version: 2, choice: 'granted', expiresAt: now + 1 }),
    JSON.stringify({ version: 1, choice: 'unknown', expiresAt: now + 1 }),
  ])
    assert.equal(parseConsent(value, now), null);
});

test('the storage namespace separates demo consent and live properties; advertising always denied', () => {
  const demo = { mode: 'demo', measurementId: DUMMY_MEASUREMENT_ID } as const;
  const live = { mode: 'live', measurementId: 'G-SYNTHETIC123' } as const;
  assert.notEqual(consentKey(demo), consentKey(live));
  assert.notEqual(consentKey(live), consentKey({ ...live, measurementId: 'G-OTHER123' }));
  for (const choice of ['granted', 'denied'] as const) {
    assert.deepEqual(consentSignals(choice), {
      analytics_storage: choice,
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  }
});
