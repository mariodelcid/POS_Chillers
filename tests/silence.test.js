import { describe, it, expect } from 'vitest';
import { decideSilent } from '../shared/silence.js';

describe('silence decision', () => {
  it('a suspended meter (all zeros, never running) is NOT silent', () => {
    expect(decideSilent({ peak: 0, runningSamples: 0, totalSamples: 600 })).toBe(false);
  });
  it('a meter that ran only part of the chunk is not trusted', () => {
    expect(decideSilent({ peak: 0.001, runningSamples: 300, totalSamples: 600 })).toBe(false);
  });
  it('a running meter with very low level is silent', () => {
    expect(decideSilent({ peak: 0.004, runningSamples: 590, totalSamples: 600 })).toBe(true);
  });
  it('loud audio is never silent (Dec 15 levels: peaks ~0.5)', () => {
    expect(decideSilent({ peak: 0.5, runningSamples: 600, totalSamples: 600 })).toBe(false);
    expect(decideSilent({ peak: 0.13, runningSamples: 600, totalSamples: 600 })).toBe(false);
  });
  it('no samples or bad numbers -> transcribe', () => {
    expect(decideSilent({ peak: 0, runningSamples: 0, totalSamples: 0 })).toBe(false);
    expect(decideSilent({ peak: NaN, runningSamples: 600, totalSamples: 600 })).toBe(false);
  });
});
