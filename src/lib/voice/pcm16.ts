export const PCM16_SAMPLE_RATE = 24_000;
export const PCM16_COALESCE_TARGET_MS = 80;
export const PCM16_COALESCE_MAX_DELAY_MS = 40;

/** Decode little-endian signed 16-bit PCM bytes into float32 samples in [-1, 1). */
export function int16BytesToFloat32(input: ArrayBuffer | Uint8Array): Float32Array {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  if (sampleCount === 0) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/** Encode float32 samples in [-1, 1] into little-endian signed 16-bit PCM bytes. */
export function float32ToInt16Bytes(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i]!;
    const clamped = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    const int16 = Math.max(-32768, Math.min(32767, Math.round(clamped * 32768)));
    view.setInt16(i * 2, int16, true);
  }
  return out;
}

export interface Pcm16CoalescerOptions {
  targetMs?: number;
  maxDelayMs?: number;
  sampleRate?: number;
  onFlush: (chunk: Uint8Array) => void;
}

/**
 * Coalesces tiny PCM16 audio chunks into ~60–100 ms frames before sending over
 * WebSocket. Flushes immediately when the byte threshold is reached or after
 * `maxDelayMs`, and supports immediate `flush()` (turn end) and `discard()`
 * (barge-in interrupt).
 */
export class Pcm16Coalescer {
  private readonly targetBytes: number;
  private readonly maxDelayMs: number;
  private readonly onFlush: (chunk: Uint8Array) => void;
  private chunks: Uint8Array[] = [];
  private queuedBytes = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: Pcm16CoalescerOptions) {
    const sampleRate = opts.sampleRate ?? PCM16_SAMPLE_RATE;
    const targetMs = opts.targetMs ?? PCM16_COALESCE_TARGET_MS;
    this.targetBytes = Math.max(2, Math.ceil((sampleRate * targetMs) / 1000) * 2);
    this.maxDelayMs = opts.maxDelayMs ?? PCM16_COALESCE_MAX_DELAY_MS;
    this.onFlush = opts.onFlush;
  }

  get pendingBytes(): number {
    return this.queuedBytes;
  }

  push(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.chunks.push(chunk);
    this.queuedBytes += chunk.byteLength;
    if (this.queuedBytes >= this.targetBytes) {
      this.flush();
      return;
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.flush();
      }, this.maxDelayMs);
    }
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.queuedBytes === 0) return;
    let merged: Uint8Array;
    if (this.chunks.length === 1) {
      merged = this.chunks[0]!;
    } else {
      merged = new Uint8Array(this.queuedBytes);
      let offset = 0;
      for (const c of this.chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
    }
    this.chunks = [];
    this.queuedBytes = 0;
    this.onFlush(merged);
  }

  discard(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chunks = [];
    this.queuedBytes = 0;
  }
}
