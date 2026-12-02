import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanInterviewTitle,
  firstPlausibleNameFromSource,
  isJunkStoredName,
  isPlausiblePersonName,
  nameFromEmailLocalPart,
  nameFromFileName,
  resolveCandidateName,
  sanitizeContactName,
  stripPageDecorations,
} from "../src/lib/documents/candidate-name";

test("stripPageDecorations drops HTML page comments and page-number lines", () => {
  const raw = `<!-- page 1 -->\nPage 1\nDewashish Hatekar\nSoftware Engineer\n\n<!-- page 2 -->\nPage 2 of 2\nExperience`;
  const cleaned = stripPageDecorations(raw);
  assert.doesNotMatch(cleaned, /<!--/);
  assert.doesNotMatch(cleaned, /^Page /m);
  assert.match(cleaned, /Dewashish Hatekar/);
});

test("stripPageDecorations drops bangless <--page1--> markers", () => {
  const cleaned = stripPageDecorations(`<--page1-->\nShubham Verma\nAI Engineer`);
  assert.doesNotMatch(cleaned, /page1/i);
  assert.match(cleaned, /Shubham Verma/);
});

test("isPlausiblePersonName rejects page markers, titles, and filenames", () => {
  for (const junk of [
    "Page 1",
    "page 1",
    "<!-- page 1 -->",
    "<--page1-->",
    "Page 1 of 2",
    "1 of 2",
    "-- 1 of 2 --",
    "Resume",
    "CV",
    "Curriculum Vitae",
    "Untitled",
    "Microsoft Word - John.pdf",
    "john-resume.pdf",
    "Software Engineer",
    "Contact Information",
  ]) {
    assert.equal(isPlausiblePersonName(junk), false, junk);
    assert.equal(isJunkStoredName(junk), true, junk);
  }
  for (const ok of ["Dewashish Hatekar", "R K Sharma", "A. Kumar", "Rajesh Kumar", "O'Brien", "Mary-Jane"]) {
    assert.equal(isPlausiblePersonName(ok), true, ok);
  }
});

test("firstPlausibleNameFromSource skips <!-- page 1 --> and Page 1 headers", () => {
  const md = `<!-- page 1 -->\nPage 1\nDewashish Hatekar\nSoftware Engineer\ndewashish@example.com\n`;
  assert.equal(firstPlausibleNameFromSource(md), "Dewashish Hatekar");
});

test("name falls back to email local part, then filename", () => {
  const fromEmail = resolveCandidateName({
    candidate: "Page 1",
    source: "<!-- page 1 -->\nResume\npriya.nair@example.com\n",
    email: "priya.nair@example.com",
    fileName: "scan.pdf",
  });
  assert.equal(fromEmail.name, "Priya Nair");
  assert.equal(fromEmail.source, "email");

  const fromFile = resolveCandidateName({
    candidate: "Page 1",
    source: "<!-- page 1 -->\nResume\n",
    email: "info@example.com",
    fileName: "John_Smith_Resume.pdf",
  });
  assert.equal(fromFile.name, "John Smith");
  assert.equal(fromFile.source, "fileName");
});

test("nameFromEmailLocalPart and nameFromFileName ignore generic labels", () => {
  assert.equal(nameFromEmailLocalPart("info@example.com"), null);
  assert.equal(nameFromEmailLocalPart("dewashish.h@example.com"), "Dewashish H");
  assert.equal(nameFromFileName("Resume.pdf"), null);
  assert.equal(nameFromFileName("Microsoft Word - Priya_Nair_CV.pdf"), "Priya Nair");
  // Storage uploads often append a uuid after the person name — strip for any name.
  assert.equal(
    nameFromFileName("Shubham-5b977094-d6b4-44c4-872d-4eeafdaca2e1.pdf"),
    "Shubham",
  );
  assert.equal(
    nameFromFileName("Priya_Nair-a1b2c3d4-e5f6-7890-abcd-ef1234567890.pdf"),
    "Priya Nair",
  );
  assert.equal(
    nameFromFileName("Rajesh-Kumar-9f8e7d6c-5b4a-3210-ffff-000011112222.pdf"),
    "Rajesh Kumar",
  );
});

test("cleanInterviewTitle strips PDF page-marker suffixes from batch titles", () => {
  assert.equal(
    cleanInterviewTitle("HR & Social Media Executive Screening - Vyom Sahu · <!-- page 1 -->"),
    "HR & Social Media Executive Screening - Vyom Sahu",
  );
  assert.equal(
    cleanInterviewTitle("HR Recruiter Screening Interview · AASTHA JAIN"),
    "HR Recruiter Screening Interview · AASTHA JAIN",
  );
  assert.equal(cleanInterviewTitle("Role · Page 1"), "Role");
});

test("sanitizeContactName never returns page markers", () => {
  const name = sanitizeContactName({
    name: "<!-- page 1 -->",
    source: "<!-- page 1 -->\nShriya Yadav\nshriya@example.com\n",
    email: "shriya@example.com",
    fileName: "Shriya_Yadav_CV.pdf",
  });
  assert.equal(name, "Shriya Yadav");
});

test("rejects occupation, case-study, and project titles seen in production CVs", () => {
  for (const bad of [
    "Home Tuitior",
    "Home Tutor",
    "E-commerce Growth Case Study",
    "Social Media Marketing",
    "HR Recruiter",
    "Digital Marketing Specialist",
    "Work From Home",
    "Bachelor of Technology",
    "Acme Solutions Pvt Ltd",
  ]) {
    assert.equal(isPlausiblePersonName(bad), false, bad);
    assert.equal(isJunkStoredName(bad), true, bad);
  }
  // Real production candidate names must still pass.
  for (const real of [
    "Akash Yadav",
    "Deepika Yadav",
    "Priti Sahu",
    "Mohan Lal Chauhan",
    "Roshan M",
    "Kundan Das Manikpuri",
    "Priyanka Salunke",
    "Abhishek Das",
    "Bhavesh Sharma",
  ]) {
    assert.equal(isPlausiblePersonName(real), true, real);
  }
});

test("firstPlausibleNameFromSource handles multi-column headers, inline phones, Name: labels, and email hints", () => {
  // Phone + email on same line with column separator (joinPdfTextLine format)
  const twoCol = `SKILLS  |  Abhishek Das  |  +91 9131201682  |  adas7918@gmail.com\nHome Tuitior\nMechanical Engineering`;
  assert.equal(
    firstPlausibleNameFromSource(twoCol, { email: "adas7918@gmail.com" }),
    "Abhishek Das",
  );

  // Labelled name line after junk heading
  const labelled = `E-commerce Growth Case Study\nName: Bhavesh Sharma\nbhaveshhubbazzar@gmail.com`;
  assert.equal(
    firstPlausibleNameFromSource(labelled, { email: "bhaveshhubbazzar@gmail.com" }),
    "Bhavesh Sharma",
  );

  // Wrapped untrusted CV envelope must not eat the top lines
  const wrapped = `UNTRUSTED DOCUMENT RULES (mandatory):\n- rule 1\n- rule 2\n<<<BEGIN_UNTRUSTED_CV>>>\nPriya Nair\npriya@example.com\n<<<END_UNTRUSTED_CV>>>`;
  assert.equal(firstPlausibleNameFromSource(wrapped), "Priya Nair");
});

test("resolveCandidateName prefers filename matching email over unrelated text phrase", () => {
  const res = resolveCandidateName({
    candidate: "E-commerce Growth Case Study",
    source: "E-commerce Growth Case Study\nRaipur\nbhaveshhubbazzar@gmail.com\n",
    email: "bhaveshhubbazzar@gmail.com",
    fileName: "Bhavesh_Resume.pdf",
  });
  assert.equal(res.name, "Bhavesh");
  assert.equal(res.source, "fileName");
});
