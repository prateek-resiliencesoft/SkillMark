import assert from "node:assert/strict";
import test from "node:test";
import {
  Pcm16Coalescer,
  float32ToInt16Bytes,
  int16BytesToFloat32,
} from "../src/lib/voice/pcm16";

test("float32 <-> int16 round trip is accurate within 1 LSB and half the byte size", () => {
  const samples = new Float32Array([0, 0.25, -0.25, 0.5, -0.5, 0.999, -1.0]);
  const encoded = float32ToInt16Bytes(samples);
  assert.equal(encoded.byteLength, samples.byteLength / 2);

  const decoded = int16BytesToFloat32(encoded);
  assert.equal(decoded.length, samples.length);
  const oneLsb = 1 / 32768 + 1e-6;
  for (let i = 0; i < samples.length; i++) {
    assert.ok(
      Math.abs(decoded[i]! - samples[i]!) <= oneLsb,
      `sample ${i}: expected ~${samples[i]}, got ${decoded[i]}`,
    );
  }
});

test("float32ToInt16Bytes clamps out-of-range values", () => {
  const encoded = float32ToInt16Bytes(new Float32Array([2.5, -3.0, Number.NaN]));
  const decoded = int16BytesToFloat32(encoded);
  assert.ok(decoded[0]! > 0.999 && decoded[0]! <= 1.0);
  assert.equal(decoded[1], -1.0);
  assert.equal(decoded[2], 0);
});

test("int16BytesToFloat32 safely ignores a trailing odd byte", () => {
  const bytes = new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0xff]);
  const decoded = int16BytesToFloat32(bytes);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0], 0.5);
  assert.equal(decoded[1], -0.5);
});

test("Pcm16Coalescer flushes when target byte threshold is reached", () => {
  const flushed: Uint8Array[] = [];
  // 80ms @ 24kHz * 2 bytes = 3840 bytes
  const coalescer = new Pcm16Coalescer({
    targetMs: 80,
    maxDelayMs: 40,
    sampleRate: 24_000,
    onFlush: (chunk) => flushed.push(chunk),
  });

  coalescer.push(new Uint8Array(2000).fill(1));
  assert.equal(flushed.length, 0);
  assert.equal(coalescer.pendingBytes, 2000);

  coalescer.push(new Uint8Array(2000).fill(2));
  assert.equal(flushed.length, 1);
  assert.equal(flushed[0]!.byteLength, 4000);
  assert.equal(flushed[0]![0], 1);
  assert.equal(flushed[0]![2000], 2);
  assert.equal(coalescer.pendingBytes, 0);
  coalescer.discard();
});

test("Pcm16Coalescer flushes on timer if threshold not met", async () => {
  const flushed: Uint8Array[] = [];
  const coalescer = new Pcm16Coalescer({
    targetMs: 80,
    maxDelayMs: 20,
    sampleRate: 24_000,
    onFlush: (chunk) => flushed.push(chunk),
  });

  coalescer.push(new Uint8Array(480).fill(7));
  assert.equal(flushed.length, 0);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(flushed.length, 1);
  assert.equal(flushed[0]!.byteLength, 480);
  assert.equal(coalescer.pendingBytes, 0);
});

test("Pcm16Coalescer flush emits immediately on end and discard drops on interrupt", async () => {
  const flushed: Uint8Array[] = [];
  const coalescer = new Pcm16Coalescer({
    targetMs: 80,
    maxDelayMs: 30,
    sampleRate: 24_000,
    onFlush: (chunk) => flushed.push(chunk),
  });

  coalescer.push(new Uint8Array(500).fill(3));
  coalescer.flush();
  assert.equal(flushed.length, 1);
  assert.equal(flushed[0]!.byteLength, 500);

  coalescer.push(new Uint8Array(500).fill(4));
  coalescer.discard();
  assert.equal(coalescer.pendingBytes, 0);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(flushed.length, 1);
});
