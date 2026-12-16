// Decides whether a recorded chunk was silent, from the tablet's level meter.
// The meter can be unreliable (e.g. Android starts the AudioContext "suspended" until a tap,
// which makes it read zeros). Only call a chunk silent when the meter was really running for
// most of the chunk; otherwise send it for transcription.

export const SILENCE_LEVEL = 0.015;   // peak RMS below this = nobody talking
export const MIN_COVERAGE = 0.8;      // meter must have been live for 80% of the samples

export function decideSilent({ peak, runningSamples, totalSamples }, level = SILENCE_LEVEL) {
  if (!totalSamples || totalSamples <= 0) return false;
  if (!Number.isFinite(peak)) return false;
  const coverage = runningSamples / totalSamples;
  if (coverage < MIN_COVERAGE) return false; // meter not trustworthy -> transcribe
  return peak < level;
}
