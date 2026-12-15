import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COUNTRY_CODES,
  joinPhone,
  nationalDigitRange,
  validateCandidateForm,
  type CandidateFormState,
} from "@/components/interview/candidate-form";

const base = (): CandidateFormState => ({
  name: "Test",
  email: "",
  phone: "",
  gender: "",
  birthdayYear: "",
  birthdayMonth: "",
  education: "",
  school: "",
  major: "",
  graduationYear: "",
  workExperience: "",
  notes: "",
  skills: [],
  tailor: true,
});

describe("national digit rules by country code", () => {
  it("India (+91) requires exactly 10 national digits", () => {
    assert.deepEqual(nationalDigitRange("+91"), { min: 10, max: 10 });
    assert.equal(validateCandidateForm({ ...base(), phone: joinPhone("+91", "9876543210") }).phone, undefined);
    assert.match(validateCandidateForm({ ...base(), phone: joinPhone("+91", "987654321") }).phone ?? "", /10/);
    assert.match(validateCandidateForm({ ...base(), phone: joinPhone("+91", "98765432101") }).phone ?? "", /10/);
  });

  it("US/CA (+1) requires 10 national digits", () => {
    assert.deepEqual(nationalDigitRange("+1"), { min: 10, max: 10 });
    assert.equal(validateCandidateForm({ ...base(), phone: joinPhone("+1", "4155552671") }).phone, undefined);
    assert.ok(validateCandidateForm({ ...base(), phone: joinPhone("+1", "415555267") }).phone);
  });

  it("every listed country has a digit range", () => {
    for (const c of COUNTRY_CODES) {
      const r = nationalDigitRange(c.code);
      assert.ok(r, c.code);
      assert.ok(r!.min >= 7 && r!.max <= 14, `${c.code} range ${r!.min}-${r!.max}`);
      assert.ok(r!.min <= r!.max);
    }
  });

  it("empty phone is allowed (optional field)", () => {
    assert.equal(validateCandidateForm(base()).phone, undefined);
  });
});
