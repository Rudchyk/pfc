export function resolveMeasurementId(value: unknown): string | null {
  return typeof value === 'string' && /^G-[A-Z0-9]{5,20}$/.test(value) ? value : null;
}
