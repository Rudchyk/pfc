import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resolveMeasurementId } from './config.ts';
import { CONSENT_TTL, consentKey, consentRecord, consentSignals, parseConsent } from './consent.ts';

const DUMMY_MEASUREMENT_ID = 'G-PFCDEMO01';
const now = 1_800_000_000_000;

test('one runtime ID controls analytics; missing or malformed values disable it', () => {
  for (const id of [undefined, null, '', ' ', 'javascript:bad', 'UA-123456', 'G-123', 'G-abc123'])
    assert.equal(resolveMeasurementId(id), null);
  assert.equal(resolveMeasurementId(DUMMY_MEASUREMENT_ID), DUMMY_MEASUREMENT_ID);
  assert.equal(resolveMeasurementId('G-SYNTHETIC123'), 'G-SYNTHETIC123');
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
  const demo = DUMMY_MEASUREMENT_ID;
  const live = 'G-SYNTHETIC123';
  assert.notEqual(consentKey(demo), consentKey(live));
  assert.notEqual(consentKey(live), consentKey('G-OTHER123'));
  for (const choice of ['granted', 'denied'] as const) {
    assert.deepEqual(consentSignals(choice), {
      analytics_storage: choice,
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  }
});
