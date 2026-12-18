export type ValidationResult = 'Pass' | 'Fail' | 'Pending';

function extractNumber(value: string): number | null {
  const match = value.match(/[\d,]+(?:\.\d+)?/);
  if (!match) return null;
  return Number(match[0].replace(/,/g, ''));
}

export function calculateValidationResult(required: string, tolerance: string, observed: string): ValidationResult {
  if (!required.trim() || !observed.trim()) return 'Pending';
  if (!tolerance.trim()) return observed.trim().toLowerCase() === 'yes' ? 'Pass' : observed.trim().toLowerCase() === 'no' ? 'Fail' : 'Pending';
  const target = extractNumber(required);
  const allowedDeviation = extractNumber(tolerance);
  const measured = extractNumber(observed);
  if (target === null || allowedDeviation === null || measured === null || allowedDeviation < 0) return 'Pending';
  return Math.abs(measured - target) <= allowedDeviation ? 'Pass' : 'Fail';
}
