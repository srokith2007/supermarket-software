export type ScaleFormat = 'unit-suffix' | 'status-prefixed';

export interface ParsedScaleLine {
  weightGrams: number;
  stableHint: boolean | null;
}

export function parseScaleLine(
  line: string,
  format: ScaleFormat
): ParsedScaleLine | null {
  if (format !== 'unit-suffix' && format !== 'status-prefixed') return null;

  const trimmed = line.trim();
  const pattern = format === 'status-prefixed'
    ? /^(ST|US)(?:\s*,\s*(?:GS|NT|GROSS|NET))?\s*,\s*([+-]?\d+(?:\.\d+)?)\s*(kg|g)$/i
    : /^([+-]?\d+(?:\.\d+)?)\s*(kg|g)$/i;
  const match = trimmed.match(pattern);
  if (!match) return null;

  const isStatusPrefixed = format === 'status-prefixed';
  const value = Number(match[isStatusPrefixed ? 2 : 1]);
  const unit = match[isStatusPrefixed ? 3 : 2].toLowerCase();
  if (!Number.isFinite(value) || value <= 0) return null;

  return {
    weightGrams: unit === 'kg' ? value * 1000 : value,
    stableHint: isStatusPrefixed ? match[1].toUpperCase() === 'ST' : null,
  };
}

export function createStableWeightTracker(
  sampleCount = 5,
  toleranceGrams = 1
): (weightGrams: number, stableHint?: boolean | null) => boolean {
  let samples: number[] = [];

  return (weightGrams, stableHint = null) => {
    if (!Number.isFinite(weightGrams) || weightGrams <= 0 || stableHint === false) {
      samples = [];
      return false;
    }

    samples = [...samples, weightGrams].slice(-sampleCount);
    if (samples.length < sampleCount) return false;

    return Math.max(...samples) - Math.min(...samples) <= toleranceGrams;
  };
}
