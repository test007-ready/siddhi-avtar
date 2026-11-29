/**
 * RagStore — Rahu's on-device memory (RAG over the owner's own data).
 *
 * Bundled stack:
 *   • nomic-embed-text v1.5 (768-dim, int8, ~84 MB, GGUF — MIT/Apache-2.0)
 *     already ships in the APK; llama.cpp (MIT) computes the embeddings with
 *     llama_get_embeddings_seq (see rahu_llama.cpp).
 *   • No vector database: at ≤ a few thousand short memories, brute-force
 *     cosine in JS is single-digit-millisecond on this chip. Zero native
 *     modules, zero sync, zero APK growth.
 *   • Persistence: JSONL in filesDir via RagPlugin (atomic rewrite on del/clear).
 *
 * Sources indexed automatically: every completed agent turn (user + answer),
 * plus "remember …" notes. Nothing leaves the phone; nothing is uploaded.
 */

import { registerPlugin } from '@capacitor/core';
import { Inference } from './inference';

export interface RagDoc {
  id: string;
  text: string;
  source: string;
  ts: number;
  embedding: number[];
}

interface RagNative {
  add(opts: { id: string; text: string; source?: string; embedding: number[] }): Promise<{ ok: boolean; id: string }>;
  docs(): Promise<{ docs: Array<{ id: string; text: string; source: string; ts: number; embedding: number[] }> }>;
  del(opts: { id: string }): Promise<{ removed: boolean }>;
  clear(): Promise<{ cleared: boolean }>;
}

const Rag = registerPlugin<RagNative>('Rag');

/** Cosine similarity over plain number arrays. Unit vectors in → dot product out. */
export function cosineSim(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-8 ? dot / denom : 0;
}

/** Top-k indices by cosine similarity, highest first. */
export function topK(query: ArrayLike<number>, docs: Float32Array[], k: number): Array<{ index: number; score: number }> {
  const scored = docs.map((doc, index) => ({ index, score: cosineSim(query, doc) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score > 0.25).slice(0, k);
}

class RagStore {
  private docs: RagDoc[] = [];
  private vectors: Float32Array[] = [];
  private loading: Promise<void> | null = null;

  async load(): Promise<void> {
    if (!this.loading) {
      this.loading = (async () => {
        try {
          const { docs } = await Rag.docs();
          // Keep only docs with real vectors; tolerate partial/corrupt lines.
          this.docs = (docs ?? []).filter((d) => Array.isArray(d.embedding) && d.embedding.length > 0);
          this.vectors = this.docs.map((d) => Float32Array.from(d.embedding));
        } catch (e) {
          // RAG is best-effort — never block the agent on it.
          console.warn('[rag] load failed', e);
          this.docs = [];
          this.vectors = [];
        }
      })();
    }
    return this.loading;
  }

  async ensureLoaded(): Promise<void> {
    await this.load();
  }

  /** Embed and index a document. Best-effort — failures are logged, not thrown. */
  async index(text: string, source: string, id?: string): Promise<boolean> {
    const clean = text.trim();
    if (clean.length < 12) return false;
    try {
      await this.load();
      const res = await Inference.embed({ text: clean });
      const embedding = res?.vector ?? [];
      if (embedding.length === 0) return false;
      const idFinal = id ?? `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await Rag.add({ id: idFinal, text: clean.slice(0, 2000), source, embedding });
      this.docs.push({ id: idFinal, text: clean.slice(0, 2000), source, ts: Date.now(), embedding });
      this.vectors.push(Float32Array.from(embedding));
      // Mirror the memory file into Download/Rahu/ for uninstall survival
      void import('./persist').then((m) => m.scheduleSnapshot()).catch(() => undefined);
      return true;
    } catch (e) {
      console.warn('[rag] index failed', e);
      return false;
    }
  }

  /** Top-k relevant documents for a query, formatted for prompt injection. */
  async search(query: string, k: number = 4): Promise<RagDoc[]> {
    const q = query.trim();
    if (q.length < 4) return [];
    try {
      await this.load();
      if (this.vectors.length === 0) return [];
      const res = await Inference.embed({ text: q });
      const embedding = res?.vector ?? [];
      if (embedding.length === 0) return [];
      const qArr = Float32Array.from(embedding);
      const ranked = topK(qArr, this.vectors, k);
      return ranked.map(({ index }) => this.docs[index]);
    } catch (e) {
      console.warn('[rag] search failed', e);
      return [];
    }
  }

  /** One-line rendering for the system prompt. */
  formatForPrompt(docs: RagDoc[]): string {
    if (docs.length === 0) return '';
    const lines = docs.map((d, i) => {
      const date = new Date(d.ts).toISOString().slice(0, 10);
      return `  [${i + 1}] (${d.source}, ${date}) ${d.text.replace(/\s+/g, ' ').slice(0, 220)}`;
    });
    return `\nRELEVANT MEMORY (the owner's own notes and chats, newest facts included):\n${lines.join('\n')}\n`;
  }

  stats(): { docs: number } {
    return { docs: this.docs.length };
  }
}

export const ragStore = new RagStore();
