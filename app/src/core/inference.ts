import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface GenerateOptions {
  stop?: string[];
  maxTokens?: number;
  signal?: AbortSignal;
  temperature?: number;
  topP?: number;
  topK?: number;
  thinkingBudget?: number;
  streamBatchThreshold?: number;
}

export interface InferenceEngine {
  load(): Promise<void>;
  generate(prompt: string, opts?: GenerateOptions): AsyncGenerator<string>;
  isLoaded(): boolean;
  getMetrics(): PerformanceMetrics;
}

interface InferenceNative {
  loadModel(): Promise<{ loaded: boolean }>;
  generate(opts: {
    prompt: string;
    maxTokens: number;
    stop: string[];
    temperature?: number;
    topP?: number;
    topK?: number;
    thinkingBudget?: number;
  }): Promise<{ text: string }>;
  stop(): Promise<void>;
  warmUp(opts?: { prompt?: string; maxTokens?: number }): Promise<{ ok: boolean }>;
  addListener(event: 'token', cb: (e: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'finished', cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'failed', cb: (e: { message: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'firstToken', cb: (e: { latency: number }) => void): Promise<PluginListenerHandle>;
}

const NativeInference = registerPlugin<InferenceNative>('Inference');

/** Embedding bridge to the same native lib (nomic-embed-text, llama_get_embeddings_seq). */
const EmbedNative = registerPlugin<{
  loadEmbedModel(): Promise<{ loaded: boolean; alreadyLoaded?: boolean }>;
  embed(opts: { text: string }): Promise<{ vector: number[]; dims: number }>;
}>('Inference');

export const Inference = {
  /** Warm up the embedding session. Best-effort; safe to call repeatedly. */
  loadEmbedModel: () => EmbedNative.loadEmbedModel(),
  embed: (opts: { text: string }) => EmbedNative.embed(opts),
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface PerformanceMetrics {
  timeToFirstToken: number;
  tokensPerSecond: number;
  totalTokens: number;
  totalTime: number;
  acceptedSpeculativeTokens: number;
  kvCacheSize: number;
}



/**
 * Token buffer with backpressure handling.
 * Accumulates tokens and yields them in batches to reduce UI recomposition.
 * Implements bounded channel semantics for memory safety.
 */
class TokenBuffer {
  private queue: string[] = [];
  private readonly maxBufferSize: number;
  private readonly flushInterval: number;
  private lastFlush: number = 0;

  constructor(maxBufferSize = 16, flushInterval = 50) {
    this.maxBufferSize = maxBufferSize;
    this.flushInterval = flushInterval;
  }

  push(token: string): string[] | null {
    this.queue.push(token);
    const now = Date.now();
    const shouldFlush =
      this.queue.length >= this.maxBufferSize ||
      now - this.lastFlush >= this.flushInterval;

    if (shouldFlush) {
      const batch = this.queue.splice(0, this.queue.length);
      this.lastFlush = now;
      return batch;
    }
    return null;
  }

  flush(): string[] {
    const batch = this.queue.splice(0, this.queue.length);
    if (batch.length > 0) this.lastFlush = Date.now();
    return batch;
  }

  get size(): number {
    return this.queue.length;
  }
}

export class NativeEngine implements InferenceEngine {
  private warmedUp = false;
  private embedWarming = false;
  private loaded = false;
  private tokenCount = 0;
  private startTime = 0;
  private firstTokenTime = 0;
  private metrics: PerformanceMetrics = {
    timeToFirstToken: 0,
    tokensPerSecond: 0,
    totalTokens: 0,
    totalTime: 0,
    acceptedSpeculativeTokens: 0,
    kvCacheSize: 0,
  };

  async load() {
    let lastError: string | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await NativeInference.loadModel();
        this.loaded = true;
        // Fire warm-up in the BACKGROUND — never block the UI on "loading brain".
        // With the KV prefix cache live, background warm-up still primes turn 1.
        void this.warmUp().catch(() => undefined);
        // Embed model warm-up is independent and non-blocking — failure never
        // affects generation.
        if (!this.embedWarming) {
          this.embedWarming = true;
          void Inference.loadEmbedModel().catch(() => undefined);
        }
        return;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        await sleep(1000 * attempt);
      }
    }
    throw new Error(lastError || 'Model load failed after retries');
  }

  async warmUp(): Promise<void> {
    if (this.warmedUp) return;
    try {
      // Prime the prefix KV-cache with the EXACT ChatML prefix the agent
      // loop builds every turn, so turn one decodes instantly.
      const { TOOLS } = await import('./mcp-client');
      const { buildGemma4SystemPrompt } = await import('./gemma4-formatter');
      const prompt = `<|im_start|>system\n${buildGemma4SystemPrompt(TOOLS, true, 'auto')}<|im_end|>\n`;
      await NativeInference.warmUp({ prompt, maxTokens: 6 });
    } catch {
      // Ignore — warm-up is best-effort only.
    }
    this.warmedUp = true;
  }

  private async ensureLoaded() {
    if (!this.loaded) {
      await this.load();
    }
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  getMetrics(): PerformanceMetrics {
    return { ...this.metrics };
  }

  resetMetrics() {
    this.tokenCount = 0;
    this.startTime = 0;
    this.firstTokenTime = 0;
    this.metrics = {
      timeToFirstToken: 0,
      tokensPerSecond: 0,
      totalTokens: 0,
      totalTime: 0,
      acceptedSpeculativeTokens: 0,
      kvCacheSize: 0,
    };
  }

  async *generate(prompt: string, opts: GenerateOptions = {}): AsyncGenerator<string> {
    await this.ensureLoaded();
    this.resetMetrics();
    this.startTime = Date.now();

    // Retry generation up to 3 times if it fails.
    for (let attempt = 1; attempt <= 3; attempt++) {
      const queue: string[] = [];
      let finished = false;
      let failure: string | null = null;
      this.tokenCount = 0;

      // Fresh buffer per attempt so stale tokens from a failed run are never re-yielded
      const streamBuffer = new TokenBuffer(
        opts.streamBatchThreshold ?? 8,
        30, // flush every 30ms for responsive UI
      );

      const subs: PluginListenerHandle[] = [
        await NativeInference.addListener('token', (e) => {
          if (this.tokenCount === 0) {
            this.firstTokenTime = Date.now();
            this.metrics.timeToFirstToken = this.firstTokenTime - this.startTime;
          }
          queue.push(e.text);
          this.tokenCount++;
        }),
        await NativeInference.addListener('finished', () => { finished = true; }),
        await NativeInference.addListener('failed', (e) => { failure = e.message; finished = true; }),
        await NativeInference.addListener('firstToken', (e) => {
          this.metrics.timeToFirstToken = e.latency;
        }),
      ];

      try {
        NativeInference.generate({
          prompt,
          maxTokens: opts.maxTokens ?? 512,
          stop: opts.stop ?? [],
          temperature: opts.temperature ?? 0,
          topP: opts.topP ?? 0.95,
          topK: opts.topK ?? 40,
          thinkingBudget: opts.thinkingBudget ?? 256,
        }).catch((e) => { failure = e instanceof Error ? e.message : String(e); finished = true; });

        while (!finished || queue.length > 0) {
          if (opts.signal?.aborted) {
            NativeInference.stop().catch(() => undefined);
            return;
          }

          const next = queue.shift();
          if (next !== undefined) {
            const batch = streamBuffer.push(next);
            if (batch) {
              yield batch.join('');
            }
          } else {
            await sleep(10); // Shorter sleep for faster response
          }
        }

        // Flush remaining buffered tokens
        const remaining = streamBuffer.flush();
        if (remaining.length > 0) {
          yield remaining.join('');
        }

        if (failure) throw new Error(failure);

        // Update final metrics
        this.metrics.totalTokens = this.tokenCount;
        this.metrics.totalTime = Date.now() - this.startTime;
        this.metrics.tokensPerSecond =
          this.metrics.totalTime > 0
            ? (this.tokenCount / this.metrics.totalTime) * 1000
            : 0;

        return; // Success — exit retry loop.
      } catch (e) {
        await sleep(300 * attempt);
      } finally {
        for (const s of subs) void s.remove();
      }
    }

    // All retries exhausted — surface the real failure instead of a fake reply.
    throw new Error('The on-device AI model did not respond after 3 attempts. Close other apps to free memory and try again.');
  }
}
