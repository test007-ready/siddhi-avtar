import { describe, it, expect } from 'vitest';
import { cosineSim, topK } from '../rag';

describe('rag cosine + topK', () => {
  it('cosine of identical vectors is 1', () => {
    expect(cosineSim([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
  });

  it('cosine of orthogonal vectors is 0', () => {
    expect(cosineSim([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 6);
  });

  it('cosine of opposite vectors is -1', () => {
    expect(cosineSim([1, 1], [-1, -1])).toBeCloseTo(-1, 6);
  });

  it('cosine handles near-zero vectors without NaN', () => {
    expect(cosineSim([0, 0, 0], [1, 2, 3])).toBe(0);
  });

  it('topK returns highest-similarity docs first, filtered by threshold', () => {
    const docs = [
      Float32Array.from([1, 0, 0]),   // 100% match
      Float32Array.from([0.9, 0.1, 0]), // strong-ish
      Float32Array.from([0, 1, 0]),   // orthogonal
      Float32Array.from([-1, 0, 0]),  // opposite — dropped
    ];
    const q = Float32Array.from([1, 0, 0]);
    const ranked = topK(q, docs, 4);
    expect(ranked.map((r) => r.index)).toEqual([0, 1]);
    expect(ranked[0].score).toBeCloseTo(1, 5);
  });

  it('topK respects k', () => {
    const docs = [
      Float32Array.from([1, 0]),
      Float32Array.from([0.95, 0.05]),
      Float32Array.from([0.8, 0.2]),
    ];
    const q = Float32Array.from([1, 0]);
    expect(topK(q, docs, 2)).toHaveLength(2);
  });
});
