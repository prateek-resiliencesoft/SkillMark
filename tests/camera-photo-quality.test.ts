import assert from "node:assert/strict";
import test from "node:test";
import { assessCameraFrame, photoQualityMessage } from "../src/lib/camera-photo-quality";

function rgba(w: number, h: number, fill: [number, number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = fill[0];
    out[i + 1] = fill[1];
    out[i + 2] = fill[2];
    out[i + 3] = fill[3];
  }
  return out;
}

test("rejects solid black / near-black frames", () => {
  const r = assessCameraFrame(rgba(64, 48, [0, 0, 0, 255]), { sampleStep: 4 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "black");
});

test("rejects uniform gray blank frames", () => {
  const r = assessCameraFrame(rgba(64, 48, [128, 128, 128, 255]), { sampleStep: 4 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "blank");
});

test("accepts a varied face-like frame", () => {
  const data = rgba(64, 48, [40, 30, 25, 255]);
  // Paint a brighter face region so mean + variance rise.
  for (let y = 10; y < 38; y++) {
    for (let x = 16; x < 48; x++) {
      const i = (y * 64 + x) * 4;
      data[i] = 200;
      data[i + 1] = 170;
      data[i + 2] = 150;
    }
  }
  const r = assessCameraFrame(data, { sampleStep: 4 });
  assert.equal(r.ok, true);
});

test("photoQualityMessage tells the candidate what to do", () => {
  assert.match(photoQualityMessage("black"), /Uncover|camera/i);
  assert.match(photoQualityMessage("blank"), /face/i);
  assert.match(photoQualityMessage("too_dark"), /light/i);
});
