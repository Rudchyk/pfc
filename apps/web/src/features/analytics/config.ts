export const DUMMY_MEASUREMENT_ID = 'G-PFCDEMO01';

export type AnalyticsConfig =
  { mode: 'disabled' } | { mode: 'demo' | 'live'; measurementId: string };

export function resolveAnalyticsConfig(mode: unknown, measurementId: unknown): AnalyticsConfig {
  if (mode === 'demo' && measurementId === DUMMY_MEASUREMENT_ID) {
    return { mode, measurementId };
  }
  if (
    mode === 'live' &&
    typeof measurementId === 'string' &&
    /^G-[A-Z0-9]{5,20}$/.test(measurementId) &&
    measurementId !== DUMMY_MEASUREMENT_ID
  ) {
    return { mode, measurementId };
  }
  return { mode: 'disabled' };
}
