# Fix notes: interview start failures + abandoned-link reuse

Branch: `fix/interview-start-abandoned-links` (nothing committed, pushed or deployed; `.env*` untouched).

## 1. Interview fails after pre-flight ("could not start" + Retry)

### Root causes found

1. **`POST /api/session/start` was not idempotent.** The first call sets `interviewBeganAt`. Any second call returned `409 expired`. That covers a lost or timed-out response, a transient error after the write committed, or the Retry button. So a single hiccup turned into "This link has expired" on retry.
2. **The start write was unchecked.** If the update failed, the route still answered `ok`. The interview then ran "not begun", so heartbeats were ignored for staleness. The preflight-idle check (30 min since `lastActivityAt`) later marked it ABANDONED mid-interview on the next `getByToken` / `getById` / list read.
3. **No heartbeat between the start request and success.** The link guard only started after a successful start. If the start landed but the client saw an error, the session went heartbeat-stale after 20 s and was abandoned. The Retry button then could not recover it.
4. **The Retry button did not retry.** It cleared the error and re-mounted onboarding at step 1 (camera, mic and screen share again), then called start again, which hit cause 1.
5. **Rate-limit responses crashed the page.** A `429` from `checkRateLimit` has the body `{ error: { code, message } }`. The page put that object into state and rendered it, which threw "Objects are not valid as a React child" and showed the global "Something went wrong / Try again" boundary, again on every reset. Start was also limited at 60/min **per IP**, and batch drives often have many candidates behind one NAT IP.
6. **AI key chain (production logs).**
   - `GEMINI_API_KEY` held six comma-joined keys. `credentials.ts` and `registry.ts` treated the whole string as one key, so it failed with a 400 "empty body". The Gemini Live relay (`server/gemini-voice-relay.ts`) reads the same env var directly and had the same bug.
   - When every key failed, the error showed the **last** failure (that misleading 400) even though the org keys had failed with 429 quota.
   - On the interview screen, this shows up as the voice relay sending `Gemini connection failed: …` and the "Start Voice Interview" retry failing every time. Batch generation (`batch.generateCandidate`) hit the same chain.
7. **Hypothesis checked: "batch interviews with lazily or partially generated questions". Not confirmed.** `batch.generateCandidate` generates questions synchronously (3 attempts) **before** inserting the candidate. It deletes the interview if the question insert fails, and never creates an invite without questions. Nothing generates questions at start. The batch link is the AI key chain failing during generation and voice connect, plus batch drives being concurrent (same IP) and scheduled. A candidate who opens the link early and comes back more than 30 min later was preflight-stale, then ABANDONED, then "expired" (see part 2).

### Fixes

- `src/lib/session-link.ts`
  - New pure `decideStart(session, { retry })`:
    - not begun → `start`
    - begun, heartbeat fresh, `retry: true`, within `START_RETRY_WINDOW_MS` (10 min) → `resume` (idempotent)
    - begun with a stale heartbeat → `abandon_stale`
    - anything else → `expired` with its status. A **fresh tab** on a running interview is still refused, so the link stays one-time for everyone else.
  - New client helper `startSessionWithRetry()`:
    - Backs off 1 s / 2 s / 4 s on network errors, 5xx and 429, honouring `Retry-After` (capped at 10 s).
    - Flags every call after the first as `retry`.
    - Turns nested error bodies into a string.
    - Stops on `expired` and other 4xx.
- `src/app/api/session/start/route.ts`
  - Uses `decideStart`.
  - The first write is conditional (`interviewBeganAt IS NULL`) and checked. On failure or a lost race it returns 503, and the client retry re-reads the state.
  - A `resume` refreshes the heartbeat.
  - A stale session is abandoned and reported as `expired: ABANDONED`, so the client restarts it through part 2.
  - Rate limit is now per session (20/min) plus a generous per-IP limit (600/min).
- `src/app/i/invite/[token]/session/page.tsx`
  - The heartbeat guard is active from the **first start request**.
  - Start goes through `startSessionWithRetry`.
  - "Try again" re-calls start for the **same session** with `retry: true` instead of going back to onboarding.
  - A start that comes back `expired: ABANDONED` goes to the invite page for a fresh attempt.
- `src/lib/ai/key-chain.ts` (new, pure): `splitKeyList` (split, trim, dedupe), `isQuotaError` (moved from `registry.ts`, still re-exported there), and `keyChainExhaustedError`.
- `src/lib/ai/credentials.ts`: `envKeys()` replaces `envKey()`. Each comma-separated key in env key vars (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `NVIDIA_API_KEY`, …) becomes its own chain entry. Same in `registry.ts`'s env-only resolver.
- `src/lib/ai/registry.ts`: `FailoverProvider` tracks quota failures per call. When the chain is exhausted and any key hit 429 / RESOURCE_EXHAUSTED, it throws `AI quota exhausted: …` with `status 429` instead of the last error.
- `server/gemini-voice-relay.ts`: env Gemini keys are split into separate failover entries. When Live connect exhausts the keys, it reports the same quota-aware message (`Gemini connection failed: AI quota exhausted …`).

## 2. Abandoned sessions: link stays usable

**Choice: restart cleanly, not resume.** Reopening the link creates a **fresh session for the same candidate record**:

- The abandoned session is kept for audit. It keeps `candidateId` and gets `supersededAt`, which is the same mechanism the recruiter's "Send new link" already uses.
- `candidates.sessionId` points at the new attempt.

Resume was rejected because the voice relay state, timer and transcript context are gone after an abandon. The abandoned attempt also already has its own (delayed) report scheduled.

The result:

- No duplicate candidate rows.
- The candidate shows the latest attempt's status everywhere (filters, batch counts, public API).
- The old attempt is still queryable by `candidateId`.

### Behaviour

| Linked session status | Before | After |
|---|---|---|
| ABANDONED (tab closed, heartbeat lost, idle during setup) | "This link has expired" | Same link starts a fresh attempt |
| COMPLETED | Thank-you / used | unchanged |
| DISQUALIFIED | Disqualified screen | unchanged |
| IN_PROGRESS and begun (another tab running) | "already used" | unchanged |
| Past recruiter `expiresAt` deadline (any non-completed status, including ABANDONED) | Expired | unchanged: deadline still applies |

### Fixes

- `src/lib/session-link.ts`: `canRestartFromLink(status)` (true only for ABANDONED) and `inviteSessionAction(status)` (`create` / `restart` / `reuse`). Header doc updated.
- `src/server/routers/session.ts` `createFromInvite`:
  - Runs `expireIfStale` on the linked session.
  - If it is ABANDONED, `supersedeAbandonedAttempt()` marks it `supersededAt` and clears `candidates.sessionId`. The clear is conditional on the old id, so two tabs can't both detach it.
  - The existing `create_invite_session` path then creates the new session, sets its media prefix and logs `link_opened`.
  - Every other status returns the existing session as before.
- `src/app/i/invite/[token]/page.tsx`: an ABANDONED session triggers `createFromInvite` instead of the expired screen. Past the deadline it shows the dated "expired" screen.
- `src/app/i/invite/[token]/session/page.tsx`: landing on an ABANDONED session (for example a reload after the pagehide abandon beacon) redirects to the invite page for a fresh attempt. An in-tab interruption shows "Your interview was interrupted" with a "Start the interview again" button.
- `src/components/session/candidate-end-screens.tsx`: optional `onRestart` on `LinkExpiredScreen`.
- `src/server/routers/candidate.ts` (org-wide candidates list): the walk-in query now excludes sessions with a `candidateId`. Superseded attempts (retakes and "Send new link") no longer appear as extra walk-in rows. The per-interview list already did this.

Not changed: recruiter "Send new link" still works for abandoned candidates (`needsFreshInviteLink` still returns true for ABANDONED). That is now optional, because the existing link also works.

## Tests and checks

- New `tests/session-start.test.ts` covers:
  - abandoned-link reuse vs. other statuses
  - `decideStart`: start, same-tab resume, fresh-tab refused, outside the window, stale, ended statuses
  - `startSessionWithRetry`: network/5xx retries with the retry flag, 429 with `Retry-After` and nested error text, expired stop, 4xx stop, Retry button
- New `tests/ai-env-keys.test.ts` covers:
  - `splitKeyList`
  - a six-key `GEMINI_API_KEY` becoming six env entries
  - the quota-aware exhaustion message
  - `FailoverProvider` over a 429 → 403 → 400 chain reporting quota with status 429
  - `isQuotaError`
- Both added to `test:web` in `package.json`.
- `npm run test:web`: **426 pass, 0 fail**.
- `npm run typecheck` (`tsc --noEmit`, includes `server/`): **clean**.
- `npm run lint`: **0 errors**. Only warnings that were already there in untouched code; touched files lint clean.

## Manual verification

1. **Multi-key env:** set `GEMINI_API_KEY=k1,k2,k3` locally. Start a generation (batch "Generate" or AI interview generator). Logs show `gemini/env#1 → #2 → #3` as separate chain entries. With quota-exhausted keys, the error reads `AI quota exhausted: …` and the Error Log shows status 429.
2. **Voice relay:** run `npm run dev:voice:gemini` with comma-joined env keys and an org with no Gemini key. Each env key is tried in order (`Gemini Live (env key) failed … trying next key`).
3. **Idempotent start:** in DevTools, set the network to Offline right after clicking "Start interview" at the end of onboarding, then go back Online.
   - The page retries automatically, or shows "Could not start interview". Clicking "Try again" enters the **same** session (same `sessionId` in the network tab, `resumed: true` if the first call had landed). It does not show "expired" and does not repeat onboarding.
4. **One-time link still holds:** while an interview runs in tab A, open the same invite link in tab B. Tab B shows "already been used".
5. **Abandoned reuse:**
   - Start an interview, answer a question, close the tab. The session becomes ABANDONED via the beacon or after 20 s without a heartbeat.
   - Reopen the link. Onboarding starts again on a new session.
   - In the DB, the old session has `status = ABANDONED`, `supersededAt` set and `candidateId` = the same candidate. `candidates.sessionId` = the new session, and there is still exactly one candidate row.
6. **Deadline still applies:** set the candidate's `expiresAt` in the past on an abandoned candidate and open the link. You get "This link has expired … expired on <date>".
7. **Admin:** the candidates page "Abandoned" / "In progress" filters, batch counts and the candidate drawer show the latest attempt. There are no duplicate walk-in rows for superseded attempts, and reports still open for both attempts.

---

# Pass 2: session status rules (pre-flight, abandon, quit)

Still nothing committed, pushed or deployed; `.env*` untouched.

## Rules now enforced

| Moment | Event | Result |
|---|---|---|
| Pre-flight (link opened, info, photo, mic / screen checks). No `interviewBeganAt`. | Leave, close tab, reload, network loss, idle for hours | Session stays `IN_PROGRESS`, `interviewBeganAt` null (pending). Never `ABANDONED`. Same link keeps working. |
| Interview begun (`/api/session/start` set `interviewBeganAt`) | Tab closed (`pagehide` beacon), heartbeat lost (20 s), idle sweep | `ABANDONED` (link reusable, previous pass) |
| Interview begun | Candidate presses End Interview | `COMPLETED` + `endReason = "QUIT"` (link not reusable) |

**Signal used for "interview started":** `sessions.interviewBeganAt` (migration 18, set once by `/api/session/start`). No new column.

## Changes

### Pre-flight can't abandon
- `src/lib/session-link.ts`: new `isInterviewBegun` and `canAbandon` (status `IN_PROGRESS` and begun).
- `src/lib/session-link-server.ts`:
  - `abandonSession()` now refuses a session that is not begun. Every caller (abandon beacon, heartbeat, start, lazy expiry) goes through it.
  - `expireIfStale()` no longer uses `isPreflightStale`. That check used to abandon a setup session after 30 minutes of quiet. That was the pre-flight → Abandoned path.
- `src/lib/session-report-server.ts` `closeIdleSessions()`:
  - The query only takes sessions with `interviewBeganAt` set. Quiet setup sessions also no longer fill the 50-row batch.
  - Per-row guard for old DBs without the column: skipped when there is no `interviewBeganAt` and no messages.
- `src/lib/preflight.ts`: a quiet setup session is labelled "Not Started" (was "Abandoned"). `isPreflightStale` is display-only now.
- `src/lib/session-link.ts` `needsFreshInviteLink`: a quiet setup session no longer needs a new link.
- `src/server/new-invite-link.ts`: "Send new link" only flips a session to `ABANDONED` when the interview had begun. A pre-flight session is just superseded.
- `src/app/i/invite/[token]/session/page.tsx`:
  - `isEnding` now also returns true until the start is confirmed.
  - No local "interrupted" cut-off and no abandon beacon before the interview is confirmed started. A start that landed with a lost response goes heartbeat-stale server-side and restarts cleanly.
- `src/app/(dashboard)/candidates/page.tsx`: the Not started / In progress / Abandoned filters use the displayed label.

### Quit
- **No migration.** `sessions.endReason` already exists (migration 18). Value `"QUIT"` on a `COMPLETED` session is the tag. `end_reason` is already exposed by the public API.
- Client (distinguishes quit from disconnect):
  - `voice-interface.tsx`: the End Interview dialog button calls `handleEndInterview("quit")`.
  - The timer expiry and the interviewer's goodbye (auto-close) call it without a reason, so they stay normal completions.
  - `use-voice.ts`: `completeSession("quit")` remembers the reason. Every completion path then carries `reason: "quit"`: `/api/voice/save`, the `/api/session/complete` fallback, the final beacon body, and the `pagehide` beacon.
  - `beaconBodies()` takes an optional `reason` and puts it on the final body only.
  - `beforeunload` / `pagehide` / heartbeat loss never send `quit`. They go to `/api/session/abandon` or the heartbeat path, which abandon only when begun.
- Server: `completionEndReason()` in `session-link.ts`. `/api/voice/save` (`logic.ts`) and `/api/session/complete` write `endReason: "QUIT"` for `reason: "quit"`.
  - If the interviewer had already said goodbye (`interviewReachedClosing`), it is stored as a normal `COMPLETED`.
  - A repeat completion can't overwrite an existing quit, because `COMPLETED` is terminal.
  - Reports: still scheduled via the same `scheduleSessionReport` path. `decideReport` is unchanged for `COMPLETED`, so a quit session gets a report from whatever was answered. No lines at all is skipped as before.
- Reviewer UI: new `QuitEarlyBadge` ("Quit early", `src/components/candidates/quit-early-badge.tsx`). It shows in:
  - candidates page status column (and the zh label)
  - interview candidate manager
  - candidate detail sheet
  - results/report header note (`sessionStatusNote` now takes `endReason`)
  - admin org activity list and detail
- Not shown on the batches page: its explicit session select doesn't include `endReason` and I didn't add a column that older DBs may lack.

## Left as is
- `expiresAt` deadline behaviour unchanged.
- Chat (non-voice) interviews have no End/Quit button, so no quit path there.
- Pre-flight sessions of a candidate whose link was rotated by "Send new link" stay `IN_PROGRESS` and orphaned. They are superseded and detached, and the sweep ignores them.
- `notifySessionCompleted` also fires for a quit session (it is `COMPLETED`).

## Tests and checks
- New `tests/session-statuses.test.ts` (added to `test:web`):
  - pre-flight leave / reload / idle does not abandon (`canAbandon`, heartbeat, label, link reuse, `decideStart`, `needsFreshInviteLink`)
  - started + heartbeat loss abandons
  - abandoned link reusable
  - explicit quit → `COMPLETED` + `QUIT`, report scheduled, normal completion untagged, quit after goodbye untagged, repeat completion doesn't overwrite
  - completed and quit links not reusable
  - quit tag on the final beacon body only
- Updated `tests/preflight.test.ts` (quiet setup is "Not Started" and needs no new link).
- `npm run test:web`: **441 pass, 0 fail**.
- `npx tsc --noEmit` / `npm run typecheck`: **clean**.
- `npm run lint`: **0 errors**, only warnings that were already there.
- The DB-touching sweep (`closeIdleSessions`) and API routes are not covered by automated tests (no DB harness); the guards are in the shared pure helpers they call.

## Manual verification
1. **Pre-flight leave:** open an invite link, get to the photo / mic step, close the tab. In the DB the session is `IN_PROGRESS`, `interviewBeganAt IS NULL`. Wait past 30 min (or set `lastActivityAt` back) and run the sweep. It stays `IN_PROGRESS`. The dashboard shows "Not Started" / "Setting up". Reopen the link: you continue and the interview starts normally. Same session id.
2. **Pre-flight offline / reload:** reload during the screen-share step, or toggle DevTools offline for 1 minute. No "interrupted" screen, no `ABANDONED`.
3. **Started + disconnect:** start the interview, then close the tab. Within ~20 s it becomes `ABANDONED`, `endReason TAB_CLOSED` or `DISCONNECTED`. Reopening the link starts a fresh attempt (previous pass).
4. **Quit:** during a voice interview click End Interview, then confirm.
   - The session is `COMPLETED`, `endReason = 'QUIT'`, and the link shows the thank-you / expired page, not a restart.
   - The candidates list, drawer, report header and admin org activity show a "Quit early" badge.
   - A report is generated if there are answers.
5. **Not a quit:** let the interviewer finish or the timer run out. `endReason = 'COMPLETED'`, no badge. Close the tab mid-interview. `ABANDONED`, no badge.

---

# Pass 3: left-interview WhatsApp follow-up review fixes (commit 9a3411e)

## Changes
1. **Timezone** — `followupExpiryParts(expiresAt, timeZone = "Asia/Kolkata")` in `src/lib/messaging/templates.ts`. No org/project timezone setting exists in DB or code (only per-request admin chart zones), so the default is `Asia/Kolkata`. Invalid zone falls back to the default. Narrow no-break space (U+202F) before AM/PM is replaced with a plain space. `followupBodyVariables(v, timeZone?)` passes it through. `2026-11-26T18:29:00Z` → `Nov 26, 2026` / `11:59 PM`.
2. **Wording** — body now says "Or you can restart your interview using this link: {{3}}". Same six variables, same order. **Template renamed to `left_interview_followup_v2`**: Meta delivers the text stored under the approved name, so sending the old name would still show "continue … where you left off". **Action: submit the new body to ResilioHub/Meta under `left_interview_followup_v2` and wait for approval before relying on the follow-up.** The Integrations page preview/copy text reads the constant, so it updates automatically.
3. **Dedupe** — new migration `db/init/37-followup-sent.sql` adds `candidates."followupSentAt"` and `"followupSentToken"`. New `src/server/followup-claim.ts`:
   - `claimFollowup`: one conditional `UPDATE … WHERE id AND inviteToken AND (followupSentToken IS NULL OR followupSentToken <> inviteToken) RETURNING id`. Only a returned row means "send". A rotated invite link has a new token, so it can get one more follow-up.
   - `releaseFollowup`: clears our claim when the send fails or throws, so a later abandon retries.
   - Old DB without the columns (`42703` / `PGRST204`): logs "apply 37-followup-sent.sql" and **skips the send** (chosen over sending un-deduped paid messages).
   - Claim runs after every other skip check (phone, contact number, expiry, ResilioHub config), so skipped cases never burn the claim.
4. **Phone normalisation** — `normalizeWhatsappPhone` in `templates.ts`: strip spaces/()/-; `00…` → `+…`; 10-digit `[6-9]…` → `+91…`; 12 digits starting `91` → `+…`; must end up `+` and 8-15 digits, else null (skip). Applied to candidate phone and `supportPhone` in the follow-up. `project.update` now validates and stores the normalised `supportPhone` (accepts e.g. `9876543210`). Settings page helper text: the follow-up is only sent when a contact number is set.
5. **Indentation** — fixed the misleading `.catch` in `abandonSession` (`src/lib/session-link-server.ts`).

## Migration
- Apply `db/init/37-followup-sent.sql` (idempotent, ends with `NOTIFY pgrst, 'reload schema'`). Not run by me.
- Until applied, the follow-up is skipped (logged), not sent.

## Tests and checks
- `tests/left-interview-followup.test.ts` updated: v2 name, restart wording (no "continue / left off"), Asia/Kolkata default, explicit/invalid zone, date rollover, `normalizeWhatsappPhone` cases.
- New `tests/left-interview-followup-claim.test.ts` (added to `test:web`): claim once, rotated token reclaim, release then retry, missing-column → unsupported, unsafe token refused.
- `npm run test:web` (run with `TZ=UTC`): **453 pass, 0 fail**.
- `npx tsc --noEmit`: **clean**.
- `npm run lint`: **0 errors**, only pre-existing warnings.
- Not covered: the DB-touching `notifyCandidateLeftInterview` itself (no DB harness); claim SQL semantics verified against a fake client only.

---

# Pass 4: parse-cv 504 / "Unexpected end of JSON input" (quota-exhausted AI keys)

## Root cause
- `extractCandidateProfile` looped **models × 3 prompt variants**, and every attempt was a `FailoverProvider` call that itself walked **every key**. With all Gemini keys at 429 that is keys × models × 3 calls, plus the OpenAI SDK's own 429 retries/backoff (default 2, honours `retry-after` up to 60s).
- Vision PDF extraction had a 120s fetch timeout per key, and the SDK clients had no timeout/`maxRetries` cap.
- Route `maxDuration = 120` > Caddy `response_header_timeout 90s` → Caddy sent an empty 504 → client `res.json()` threw.

## Changes
1. **Fail fast on quota/auth**
   - `src/lib/ai/key-chain.ts`: `isAuthError`, `classifyAiFailure` (→ `"quota" | "auth" | null`), `AI_QUOTA_MESSAGE` / `AI_AUTH_MESSAGE`. `keyChainExhaustedError(..., onlyQuotaOrAuth)` tags `code = AI_QUOTA_EXHAUSTED | AI_AUTH_FAILED` when **every** key failed with quota/auth (a mix with e.g. a 400 stays untagged, so retries that could help still happen).
   - `FailoverProvider` (`registry.ts`) computes that flag for `generateResponse` and `streamResponse`, and stops walking keys once the call's `signal` aborted.
   - `cv-profile.ts`: a classified quota/auth error is thrown immediately (no extra models/variants); calls pass `maxRetries: 0` + a per-call 40s signal.
   - `extract.ts`: vision clients use `maxRetries: 0`; one attempt per key; if every key was quota/auth it throws a tagged error. If a PDF has a text layer it still degrades to text + warning; with no text it throws so the route can report the real cause.
   - `resume-parse.ts` (`/api/ai/parse-resume`): a tagged exhausted chain skips the 2s/5s/10s backoff and reports `AI_QUOTA_MESSAGE`.
   - `batch.generateCandidate` (tRPC): stops its 3-attempt loop on quota/auth.
   - `GenerationParams` got `signal` and `maxRetries`; honoured by `CompatibleOpenAIProvider` and Anthropic (others ignore them, still bounded by between-attempt checks).
2. **Time budget**
   - `src/lib/ai/fail-fast.ts`: `PARSE_CV_BUDGET_MS = 75_000`, `AI_CALL_TIMEOUT_MS = 40_000`, `VISION_CALL_TIMEOUT_MS = 45_000`, `budgetSignal` (timeout + client-disconnect), `raceAbort` (response is sent at the budget even if something ignores the signal, e.g. pdf-parse), `describeAiFailure` (quota → **429**, auth → **503**, timeout → **504**, all JSON with `{ error, code, fileName }`).
   - `parse-cv/route.ts`: `maxDuration = 85`; whole file wrapped in the budget; unknown errors keep the old 502 JSON. The route takes **one file per request** (client pool = per-file isolation), so "partial results" = the other files' requests succeed independently and failed ones show their own error row.
3. **Client**: new `src/lib/fetch-json.ts` (`fetchJson`, `readJsonResponse`, `responseErrorMessage`, `HttpError`). Reads text first, tolerates empty/HTML bodies; 502/504/408 → "The server took too long…". Used in `bulk-cv-generator.tsx` (parse-cv, with "…process the CVs. Please try again with fewer files."), plus low-risk spots that did a bare `res.json()`: `ai-generator.tsx` (extract-text), `candidate-create-dialog.tsx` (parse-resume error path), `interview-results.tsx` (summarize error path).

## Other long routes behind the same proxy (noted)
- Caddy: only the `dev.` vhost sets `response_header_timeout 90s`; the main app block has no header timeout. Dev is where this showed.
- `/api/ai/generate`, `/api/ai/refine`, `/api/ai/parse-resume`: SSE, headers go out immediately → no proxy header timeout; no `maxDuration` set. Left as is.
- `/api/ai/summarize`: **mismatch remains** (`maxDuration = 300`, non-streaming JSON; `withReportTimeout` 5 min). On dev Caddy it would 504 after 90s while the report keeps generating (status polling already covers the UI; client now shows a readable message). Real fix = return 202 and generate in the background — not trivial, not done.
- `batch.generateCandidate` (tRPC, up to 3 generations of 8192 tokens): can also exceed 90s on slow providers; only the quota/auth fast-fail was added. Same for `session/retranscribe` (300).

## Tests / checks
- New `tests/ai-fail-fast.test.ts` (quota/auth classification, chain tagging incl. mixed cases, one-pass-over-chain with call counts, hung provider cut at budget → 504, signal-ignoring provider via `raceAbort`, parent abort, resume-parse no backoff) and `tests/fetch-json.test.ts` (empty 504, HTML 502, empty/non-JSON 200, server error/code, network failure). Both added to `test:web`.
- `npx tsc --noEmit`: clean. `npm run lint`: 0 errors (pre-existing warnings). `TZ=UTC npm run test:web`: 499 pass, 0 fail.
- Not covered automatically: `extractDocument` vision failover (`server-only` + sharp/pdf-parse imports) and the route itself (auth + DB).

## Known trade-offs
- Gemini quota is per model; the chain only tries the first model per key, so a key out of quota for `gemini-3.5-flash` is not retried on another Gemini model for this route (that retry was the main time sink).
- Vision quota/auth on a PDF with a text layer still returns text + warning, then profile extraction reports the quota error if it also fails.

---

# Pass 5 — Microphone VU meter (candidate voice interview)

UI-only feature on branch `feat/mic-vu-meter`. No change to transcription, recording, VAD/endpointing, interview flow, AI logic or scoring. No new dependency.

## Architecture findings (Step 0)
- **Candidate screens**: `src/components/session/voice-interface.tsx` (voice interview; bottom Zoom-like control bar, optional chat) and `interviewee-onboarding.tsx` (pre-flight: camera test + mic test with its own `getUserMedia`, level bar, Silero VAD, pass/fail via `lib/voice/mic-test-check.ts`).
- **Mic stream**: one `getUserMedia({audio:{sampleRate:16000, channelCount:1, echoCancellation, noiseSuppression, autoGainControl}})` in `useVoice.startListening()` (`src/hooks/use-voice.ts`). Stored in `mediaStreamRef`. The same stream feeds (a) a 16 kHz `AudioContext` + `ScriptProcessor` (4096) that converts float32 → PCM hex and sends `{type:"audio"}` over the relay WebSocket (Gemini/OpenAI live relay does the STT), (b) Silero VAD (`getStream: mediaStreamRef.current`), (c) `useInterviewRecording.attachMicStream` (own `AudioContext` → `MediaStreamDestination` → `MediaRecorder`), (d) `use-integrity-monitor` (passive analyser, precedent for this approach).
- **Mute** = `stopListening()`: stops the tracks, nulls `mediaStreamRef`, `isListening=false`. Unmute = a **new** `getUserMedia` (new stream object). So the meter must follow the stream identity, not hold one.
- **Turn state exposed**: `isSpeaking` (AI audio), `isProcessing`, `isTransitioning`, `isListening`. Used for "candidate is expected to speak".
- **Existing visuals** (mic-icon fill, onboarding level bar) use `voice.audioLevel` React state per audio chunk; left untouched.
- **Pre vs post processing**: there is no gain/resample node in the transcription chain besides the browser's own constraints (echo cancel / NS / AGC are applied inside `getUserMedia`, before the stream exists) and the ScriptProcessor float→PCM copy. The meter taps **the same `MediaStream`** via its own `AudioContext` + `createMediaStreamSource`. So it measures exactly what the transcription path receives (post-browser-processing). Tapping the ScriptProcessor output would have required editing `use-voice.ts` (forbidden here) and adds nothing since that node does not alter level. Consequence: with AGC on, "increase your microphone volume" advice has limited effect in browsers that auto-gain; the meter still shows the truth.
- **Stream is mono** (`channelCount: 1`), so the meter mirrors the single channel on both bars and shows a small `MONO` tag. A real stereo track (`getSettings().channelCount >= 2`) is split with `ChannelSplitterNode` (code path present; not reachable with the current constraints).
- Never a second `getUserMedia`: the component receives the existing stream by prop.

## Files changed
- New `src/lib/audio/level-thresholds.ts` — single exported `LEVEL_CONFIG` (bands, windows, ballistics, messages).
- New `src/lib/audio/level-math.ts` — `rmsToDbfs`, `measureBuffer`, `classifyLevel`, `classifyWithHysteresis`, `dbToFraction`, `formatDb`, `Ballistics`, `PeakHold`.
- New `src/lib/audio/level-guidance.ts` — pure `LevelGuidance` state machine (time injected, no DOM).
- New `src/hooks/use-microphone-level.ts` — Web Audio tap + rAF loop; per-frame data goes to `subscribe` listeners, React state only on coarse status/warning change.
- New `src/components/interview/MicrophoneLevelMeter.tsx` — segmented L/R bars drawn via direct style writes (CSS gradient + `clip-path`), dBFS scale, dB readout, peak-hold tick, status dot + label, `MONO` tag, warning pill.
- Edited `src/components/session/voice-interface.tsx` — mounts the meter (desktop: control bar left of the mic button; mobile: slim row above the control bar since the bar is full at 360px); tracks `micDenied` / `micWasOn` for status. No pipeline code touched.
- New `tests/mic-level-meter.test.ts` (15 tests), added to `test:web` in `package.json`.

## Where it appears
Voice interview, whenever connected and not in `preview`. Always visible, ~44px tall. Not mounted in the pre-flight mic test (that screen owns a separate stream/state and a pass/fail check; kept out as not low-risk). Chat-only interviews have no mic, so no meter.

## Behaviour and thresholds (`LEVEL_CONFIG`)
| Level (dBFS) | Band | Status |
|---|---|---|
| < -45 | too quiet | red, "Quiet" |
| -45 … -30 | very quiet | yellow, "Quiet" |
| -30 … -12 | good | green, "Good" |
| -12 … -6 | getting loud | yellow, "Loud" |
| ≥ -6 | may clip | red, "Loud" |

- Bar segments are FL-style: green up to -12, yellow to -6, red above. Band colours drive the status dot. A thin green line on the scale marks the -30…-12 target zone.
- dBFS = `20·log10(rms)` from `getFloatTimeDomainData` (fftSize 2048); `rms < 1e-8`/NaN → -90 floor; UI never sees NaN/Infinity.
- Ballistics: attack τ 25 ms, release 30 dB/s. Peak hold 1.5 s then 20 dB/s decay.
- Status uses the loudest level of the last 2.5 s with 2 dB hysteresis (no flicker between sentences).
- **Too quiet** warning: only while the candidate is expected to speak (`isListening && !isSpeaking && !isProcessing && !isTransitioning`; window restarts each turn); ≥15 % of frames voiced (> -55 dBFS) over 4 s and the 85th percentile of voiced frames < -30 dBFS. Clears when the median voiced level over 1 s is ≥ -30.
- **Too loud** warning: ≥50 % of voiced frames over 1.5 s have RMS ≥ -6 or sample peak ≥ -0.5 dBFS. A single peak never triggers. Clears after ~1 s.
- Total silence on the candidate's turn gives **no banner**; after 10 s only the label changes to "No signal" (thinking pauses are normal).
- Muted / disconnected / no permission: red status + pill immediately. Sources: app mute (stream gone), `track.enabled=false`, track `mute`/`unmute`/`ended`, `devicechange`, 250 ms poll for missed events, `getUserMedia` permission/NotAllowed error.
- AudioContext: own context, never connected to destination, closed on cleanup; shared tracks are never stopped/modified. `suspended` → resumed on statechange, tab visible, pointerdown, keydown. Background-tab gaps >1 s reset the guidance history.

## Test results
- `npx tsc --noEmit`: clean.
- `npm run lint`: 0 errors (pre-existing warnings only; none in touched files).
- `TZ=UTC npm run test:web`: 533 pass, 0 fail (15 new).
- New tests cover: `rmsToDbfs` silence/NaN/Infinity, band boundaries, hysteresis, peak hold/decay, ballistics, brief pauses don't warn, ~4 s quiet warns (not at 3 s), recovery clears (a short blip doesn't), no warning while AI talks, silence → no banner + subtle hint, sustained loud warns / single peak doesn't, near-clip peaks, muted/disconnected/no-permission immediate, background-tab gap reset.
- Not automated: the Web Audio hook and visual (no browser harness for the candidate screen in this repo). Not exercised in a real browser in this pass.

## Manual QA checklist
1. **Normal volume**: speak normally → bars mostly in green (-30…-12), status "Good", no pill, peak tick hangs ~1.5 s then falls.
2. **Very low**: speak quietly / mic far away on your turn → status "Quiet"; after ~4 s the amber "too low" pill; speak louder for ~1 s → pill clears.
3. **Very loud**: shout / mic gain up → red segments, "Loud"; "too loud" pill after ~1.5 s; a single clap/cough does not trigger it.
4. **Silence**: say nothing on your turn → no pill; label becomes "No signal" after ~10 s. While the AI speaks, no quiet warning.
5. **Pauses**: speak with 1–2 s gaps between sentences → no warning, no status flicker.
6. **Mute mid-interview**: press Mute → bars drop, red "Muted" + pill instantly; Unmute → meter returns (new stream attaches), recording/transcription continue as before.
7. **Unplug mic mid-interview**: unplug USB/headset → "Disconnected" + pill; plug back and press Unmute → recovers. Confirm the interview itself behaves exactly as before.
8. **Permission denied**: block mic in the browser, start interview → "No permission" + pill (existing error toast still shows).
9. **Headset mic**: switch device in OS → levels follow; Bluetooth headset shows mono tag and (often) low level with AGC.
10. **Mobile browser** (iOS Safari + Android Chrome, 360 px wide): meter in slim row above the control bar, nothing overlaps the buttons; pill readable; tab away and back → meter resumes (tap if it stays flat on iOS).
11. Dark and light theme; desktop width 1280 px; hardware mic-mute switch (track `mute` event) → "Muted".
12. Confirm DevTools shows no extra `getUserMedia` prompt and CPU stays low (no per-frame React renders).

## Known limitations
- Mono only in practice (constraints request `channelCount: 1`); the stereo splitter path is untested on hardware.
- Level is post-AGC/NS (browser constraints), so it reflects what STT receives, not the raw mic gain; with AGC the "increase mic volume" hint may not change much.
- Echo from AI playback during the candidate's turn can raise the level; guidance only runs while the AI is not speaking/thinking, with the usual ~500 ms tail.
- A very noisy room (> -55 dBFS noise floor) counts as "voice activity"; the 85th-percentile rule limits false "too quiet" warnings but a constant noise floor can still mask a quiet speaker.
- Muted state is shown only after the mic has been on once (avoids a "Muted" flash before auto-start).
- iOS Safari may keep a second AudioContext suspended until a tap; the meter then stays flat until the user touches the page.
- Pre-flight mic test not given the meter (separate stream and flow); would be a follow-up (pass its `micStreamRef` through state).
- `graphify` CLI/graph was not available in this environment, so exploration used grep.

---

# Pass 6 — Admin media storage

_(Note: the fix-notes file in this repo is `RESILIENCESOFT_INTERVIEW_AI_FIX_NOTES.md`, carrying Passes 1–5; appended Pass 6 here.)_

## Root causes

### 1. Why one interview produced dozens of audio cards
- **Mixed recording (`part-*` → `recording-{sid}.{ext}`)**: `src/hooks/use-interview-recording.ts` uploads ~10 s slices (`type="recording_part"`). On end, `/api/session/recording/finalize` (`src/lib/recording-parts-server.ts`) joins `part-*` into `recording-{sid}.{ext}` and deletes the `part-*` chunks.
- **Candidate-only mic track (`micpart-{sid}-{runId}-{seq}-{elapsedSec}.webm`)**: `createMicTrackRecorder()` (`src/lib/mic-track-recorder.ts`) uploads parallel ~10 s candidate-only slices (`type="mic_part"`) into the same `recordings/` folder for post-interview STT (`src/lib/transcript/retranscribe.ts`). By design `groupRecordingParts()` ignores `micpart-*`, so `micpart-*` chunks were **never merged and never cleaned up** — a 10-minute interview permanently left ~60 `micpart-*.webm` files.
- **Orphan bug in `src/lib/media-review.ts`**: `sessionOwnedMediaKeys()` matched `part-${sid}-` and `transcript-backup-${sid}-` in shared candidate folders, but omitted `micpart-${sid}-`, leaving mic chunks orphaned even when a session's media was cleared.
- **Misclassified `transcript-backup-*.json` shown as `audio/m4a`**: `retranscribe.ts` writes `transcript-backup-{sid}-{ts}.json` into `recordings/`. `storage-explorer.ts` classified everything under `recordings/` as `category: "recording"` without a `.json` MIME mapping, and `admin/storage/page.tsx` fell back to `{item.contentType || "audio/m4a"}` inside an `<audio>` element.

### 2. Why every audio player showed `0:00 / 0:00` and failed to play
- `<audio preload="none">` in `admin/storage/page.tsx` prevented browsers from fetching metadata on load, showing `0:00 / 0:00` for every card.
- Non-first `micpart-*` chunks (`seq >= 1`) are continuation WebM Cluster fragments without the EBML header (which only exists in `seq === 0`); browsers cannot play them standalone, and WebM MediaRecorder streams also report `duration === Infinity` unless remuxed.
- `transcript-backup-*.json` was rendered inside `<audio>` and failed decoding.
- `/api/files/[bucket]/[...path]/route.ts` did not run extension MIME fallback/normalization on local disk reads (`GET`/`HEAD`): files missing a `.meta` sidecar or stored as `application/octet-stream` / `audio/m4a` were served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, blocking `<audio>` playback.
- Signed URLs generated in `platform.storedFiles` only covered the first 800 items and prepended `NEXT_PUBLIC_APP_URL`, making admin playback vulnerable to expiry or origin/protocol mismatch. Admin playback now uses same-origin cookie-authenticated `/api/admin/media/...` routes.

## What changed
- **Pure media engine (`src/lib/admin-media.ts`) & STORE ZIP (`src/lib/zip-store.ts`)**:
  - MIME normalization (`audio/m4a` → `audio/mp4`, extension fallback, active-type XSS guard).
  - Recording role classification (`assembled`, `mic_part`, `recording_part`, `transcript_backup`, `other_audio`) and session UUID extraction.
  - Contiguous run selection (`selectSessionPartsForPlayback`), exact multi-part byte-offset Range planning (`planMultipartRange`), safe download filename builder (`<candidate>-<session>-recording.<ext>`), path-traversal key guard (`isValidAdminStorageKey`).
  - Session grouping (`groupFilesBySession`) yielding **exactly ONE primary audio per session** (preferring verified non-empty assembled recordings, falling back to merged `micpart-*`/`part-*`, with candidate-mic track switch when both exist), newest-first ordering, collapsed `micParts`/`recordingParts`, separated JSON transcript backups, orphan flags, and safe `findRedundantPartKeys()` (never flags parts when no non-empty assembled recording exists).
  - Minimal zero-dep STORE ZIP builder for session archive downloads.
- **Admin-only media routes & `/api/files` fix**:
  - `src/lib/admin-auth.ts`: superadmin cookie guard (`401` / `403`).
  - `src/lib/admin-media-server.ts`: single-object streaming, back-to-back multi-part streaming with Range/206 + exact `Content-Length`, and optional `ffmpeg -c copy` remux cache (when `ffmpeg` is available) for accurate WebM duration/seeking with transparent fallback to pure byte concatenation.
  - `GET/HEAD /api/admin/media/session/[sessionId]/audio`: unified single playable/downloadable session audio (`?source=auto|assembled|mic`, `?download=1&filename=...`).
  - `GET/HEAD /api/admin/media/file`: superadmin file stream/download with path-traversal check and Range/206.
  - `GET /api/admin/media/session/[sessionId]/archive`: superadmin `.zip` download of a session's primary audio + images + CVs + transcript backups.
  - `src/app/api/files/[bucket]/[...path]/route.ts`: fixed local disk MIME normalization/fallback on `GET`/`HEAD`, safe `decodeURIComponent`, and `?download=1`.
- **Storage snapshot & tRPC mutations (`src/server/storage-explorer.ts`, `src/server/routers/platform.ts`, `src/server/routers/platform-ops.ts`)**:
  - Fetch all DB sessions (not only `mediaStoragePrefix IS NOT NULL`) for accurate orphan detection and per-session attribution; classify `.json` backups as `raw`; never mutate cached `StorageSnapshot.items` in-place.
  - `platform.storedFiles` returns `sessionGroups`, `redundantSummary`, `orphanSummary`, search by candidate/email/sessionId/filename, and `offset`/`limit` pagination.
  - Added superadmin audited mutations (with path-traversal checks & stale DB media ref cleanup preserving scores/transcripts): `deleteStoredFilesByKeys`, `deleteSessionMedia`, `redundantPartsPreview`, `cleanupRedundantParts`.
  - `platformOps.sessionDetail` now includes `primaryAudio` so admin session inspect modals play the unified session recording too.
- **Admin UI (`src/components/admin/admin-audio-player.tsx`, `src/components/admin/session-media-card.tsx`, `src/app/(admin)/admin/storage/page.tsx`, `src/components/admin/org-activity.tsx`)**:
  - `AdminAudioPlayer` uses `<audio controls preload="metadata">`, handles WebM `duration === Infinity` by showing elapsed / estimated time, exposes Full vs. Mic Only track toggle when both exist, Download button (`<candidate>-<session>-recording.<ext>`), retry on error, and Delete Audio trigger.
  - Stored Files defaults to **By Session** (newest first) with ONE audio player per session, collapsed **Recording parts (N)** disclosure (marking `seq > 0` chunks honestly as non-standalone), JSON backups separated from audio, Orphan & Redundant filter chips, **Download All (.zip)**, **Delete Audio**, **Delete All**, single-file Delete, Flat Table bulk-select Delete + pagination, and **Clean up redundant parts** with dry-run count/MB confirmation dialog. All destructive actions require `ConfirmAction` and log to Audit Activity.
  - Candidate Dossiers and Folder Directory drill-downs also render `SessionMediaCard` (ONE audio per session).

## Admin pages audit findings

### Fixed in this pass (small, safe)
1. `src/lib/media-review.ts`: included `micpart-${sid}-` in `sessionOwnedMediaKeys()` so clearing a session's media no longer orphans candidate mic chunks.
2. `src/app/(admin)/admin/config/page.tsx` & `src/app/(admin)/admin/organizations/[id]/page.tsx`: added `e.stopPropagation()` on feature-flag `<input type="checkbox">` inside `<li onClick>` so clicking the checkbox itself doesn't double-toggle back.
3. `src/server/routers/platform.ts`: sanitized `,`, `(`, `)` in PostgREST `.or()` search filters (`listOrganizations`, `listPeople`) to prevent 400/500 errors on punctuation.
4. `src/server/routers/platform.ts`, `src/app/(admin)/admin/activity/page.tsx`, `src/lib/admin-actions.ts`: added `"storage"` (and other audit target types) to `recentAudit`, added Storage & Media scope filter + readable labels/metadata in Audit Activity.
5. `src/app/(admin)/admin/status/page.tsx`: fixed overall status banner indicator dot so it reflects `operational`/`degraded`/`down`/`unknown` instead of always green.
6. `src/app/(admin)/admin/organizations/[id]/page.tsx`: corrected Danger Zone copy (removal permanently purges org data & files rather than soft-preserving candidate records).
7. `src/components/admin/org-activity.tsx`: added `AdminAudioPlayer` inside the session detail modal.

### Listed for future follow-up (larger / non-blocking)
- `AdminAiPresetsPage` (`admin/ai-presets/page.tsx`) deletes AI presets without a confirmation modal; `AdminOrgAiPage` (`admin/organizations/[id]/ai/page.tsx`) "Purge Provider Keys" also lacks a confirmation modal.
- `AdminOrgAiPage` and `AdminOrgIntegrationsPage` do not display an error banner if their queries fail (only loading skeletons).
- `AdminOrganizationsPage` and `AdminPeoplePage` hardcode `limit: 50` without pagination controls.

## Test results
- `npx tsc --noEmit`: clean (0 errors).
- `npm run lint`: clean (0 errors; pre-existing warnings only).
- `TZ=UTC npm run test:web`: **1152 pass, 0 fail** (including 11 new tests in `tests/admin-media-storage.test.ts` + 5 existing in `tests/files-route-range.test.ts`).
- New tests verify: MIME mapping/normalization & active-content XSS blocking, `micpart-*` merge ordering & contiguous `seq=0` run selection, multi-part Range math (200, cross-part 206, suffix, open-ended, 416), disk-backed multipart HTTP streaming (`Content-Type`, summed `Content-Length`, 206 bytes, `Content-Disposition` download filename), `/api/files` MIME fallback on disk reads, session grouping/sorting (newest first, ONE audio per session, assembled preferred over merged parts, JSON backup excluded from audio, orphan detection), redundant-part safety invariant (never flags parts without a non-empty assembled recording), path-traversal guard, superadmin 401/403 authorization, and STORE ZIP integrity.

## Manual QA checklist
1. Open `/admin/storage` as superadmin → **By Session** view shows newest sessions first; candidate `dewashish` (`1a41de35...`) shows **ONE** audio player (assembled `recording-*.mp4`, with optional `Mic Only` switch), `Recording parts (N)` collapsed by default, and `transcript-backup-*.json` under Backups (not an `<audio>` card).
2. Play both an assembled recording and a micpart-only session → audio plays cleanly, seeking works (206 Range in DevTools Network), WebM elapsed time updates cleanly without stuck `0:00 / 0:00`.
3. Click **Download** on the audio player → downloads `<candidate>-<shortSession>-recording.<ext>` as one playable file.
4. Click **Download All (.zip)** → downloads `<candidate>-<shortSession>-media.zip` containing `audio/`, `images/`, `CV/`, `transcripts/`.
5. Expand **Recording parts (N)** → verify parts are ordered by sequence with `chunk (not standalone playable)` noted for `#1+`; test downloading a single part.
6. Test **Flat Table** bulk checkboxes + **Delete Selected**, single-file **Delete**, **Delete Audio**, and **Delete All** on a test session → verify confirmation dialog appears, files are removed, database scores/transcripts remain intact, and entries appear in `/admin/activity` under **Storage & Media Events**.
7. Click **Clean up redundant parts** → verify dry-run preview count & MB match redundant sessions only; confirm sessions without an assembled recording are NOT affected.
8. Open `/admin/organizations/<id>` → Sessions → **Inspect** → verify the single `AdminAudioPlayer` renders and plays in the modal.
9. Verify unauthenticated or non-admin requests to `/api/admin/media/...` return `401` / `403`, and `../` keys return `400`.

## Recommended follow-ups
- **Do NOT auto-delete `micpart-*` automatically yet** without verifying STT retranscription is finished; after reviewing dev/prod in `/admin/storage`, run the admin **"Clean up redundant parts"** action once to reclaim disk space from sessions that already have verified complete recordings.
- Consider adding a post-retranscription background job later that removes `micpart-*` only after BOTH `recording-{sid}.{ext}` is verified non-empty AND retranscription is complete/skipped.

---

# Pass 7 — Interview voice: greeting title + audio glitches

## Symptoms
1. **Greeting repeated candidate name twice**: e.g. `"...Sales Executive role at Anamika Ghosh, Anamika Ghosh"`.
2. **AI voice broke up / stuttered during replies and left silent gaps in saved recordings**: choppy network stalls (0.7–1.3 s) drained the browser playback buffer, tiny unpaced float32 frames amplified WebSocket overhead (2x bandwidth), and the recording mixer scheduled late TTS chunks at `Math.max(now, lastEnd)` with no pre-roll or fade-in.

## Root causes
1. **Greeting title**: `server/relay-security.ts` passed raw `iv.title` into `Topic: "${ctx.title}"`. Batch interviews saved `${generated.title} · ${contactName}` (`src/server/routers/batch.ts`), while the generator prompt included the candidate name so `generated.title` could already contain `"<role> at <name>"`.
2. **Audio glitches & recording gaps**:
   - `server/gemini-voice-relay.ts` forwarded every raw Gemini PCM chunk immediately as float32 (`sendBinary(int16ToFloat32(int16))`), doubling bandwidth and sending many tiny WS frames.
   - `src/lib/voice/playback-jitter-buffer.ts` used a 200 ms initial pre-roll, +60 ms step, and 450 ms adaptive cap, and `use-voice.ts` capped the flush timer at `JITTER_BUFFER_MAX_WAIT_MS` (250 ms) instead of scaling with the adaptive target.
   - `src/hooks/use-interview-recording.ts` created a default-sample-rate `AudioContext` and scheduled each TTS chunk with no gap pre-roll or fade-in.
   - Per-session underrun gap duration and aggregate telemetry were not tracked/reported under `stage: "audio_underrun"`.

## Files changed
- `src/lib/documents/candidate-name.ts`: added `spokenInterviewTitle(title, candidateName?)`.
- `server/relay-security.ts`: applied `spokenInterviewTitle` in `buildRelayInterviewContext`; allowed optional `audioFormat` on `init` frames in `parseClientMessage`.
- `server/gemini-voice-relay.ts`: added topic greeting rule (EN + ZH); negotiated `audioFormat: "pcm16" | "float32"` via `init`/`ready`; coalesced outgoing model audio with `Pcm16Coalescer` (80 ms / 40 ms timer, flush on `generationComplete`/`turnComplete`/`reconnect`, discard on `interrupted`/close).
- `server/openai-voice-relay.ts`: added topic greeting rule (EN + ZH).
- `src/server/routers/batch.ts`: instructed generator not to include candidate name in title; stripped candidate name via `spokenInterviewTitle` before saving `${cleanedTitle} · ${contactName}`.
- `src/lib/recording-tts-schedule.ts`: pure `nextTtsStart()` + `applyTtsFadeIn()` helper.
- `src/hooks/use-interview-recording.ts`: created mix `AudioContext` at 24 kHz where supported (fallback to default); scheduled TTS via `nextTtsStart()` with 0.18 s pre-roll and 4 ms fade-in after gaps.
- `src/lib/voice/playback-jitter-buffer.ts`: raised pre-roll bounds (initial 320 ms, step +80 ms, cap 1200 ms, max wait 400 ms scaled with target) and added `decayJitterTargetMs()` (-40 ms per 3 clean replies, floor = initial).
- `src/lib/voice/pcm16.ts`: shared `int16BytesToFloat32`, `float32ToInt16Bytes`, and `Pcm16Coalescer`.
- `src/lib/voice/underrun-stats.ts`: pure `UnderrunStatsTracker` (accumulates count, total/max gap ms, affected replies, jitter target; rate-limited to 1 report / 30 s, max 10 per session, final summary on end/unmount).
- `src/hooks/use-voice.ts`: negotiated `audioFormat: "pcm16"` in `init` / `ready` (fallback float32), decoded incoming PCM16 frames for playback + float32 recording callback, scaled flush timer with adaptive jitter target, decayed target on clean replies, and reported `audio_underrun` telemetry via `reportSessionError`.
- `package.json`: registered new tests in `test:web`.

## Tests
- `tests/interview-title.test.ts` (9 tests)
- `tests/recording-tts-schedule.test.ts` (4 tests)
- `tests/playback-jitter-buffer.test.ts` (8 tests, updated + new adaptive cap/max-wait/decay cases)
- `tests/pcm16.test.ts` (6 tests)
- `tests/underrun-stats.test.ts` (3 tests)

## How to verify on dev
1. **Greeting title**: Start a batch interview whose DB title is `"<Role> · <Candidate>"` (or `"<Role> at <Candidate> · <Candidate>"`). Confirm the AI greeting says the role once without reading `"·"` or repeating the candidate's name.
2. **PCM16 transport**: Open DevTools → Network → WS on the Gemini relay connection. Confirm the client `init` frame sends `"audioFormat":"pcm16"`, the server `ready` frame replies `"audioFormat":"pcm16"`, and binary frames are half-size int16 chunks (~3.8 KB per 80 ms instead of tiny float32 frames).
3. **Recording playback**: Complete a short voice interview, open `/admin/storage`, play the saved recording, and listen for smooth AI speech without mid-reply clicks or silent gaps.
4. **Underrun telemetry**: Throttle network briefly during an AI reply, then check Admin → Session Error Log for `category: "client"`, `severity: "warning"`, `context.stage === "audio_underrun"` entries with `count`, `totalGapMs`, `maxGapMs`, `jitterTargetMs`, and `replies`.




# Pass 8 — "Incomplete interview" WhatsApp sent to a candidate who finished (delayed follow-up)

Branch: `dev` (nothing committed or pushed). Migration `db/init/58-left-followup-pending.sql` (new).

## Incident (PROD, 3 Dec 2026, all times IST)
Candidate Shikha Tripathi, invite `1pb3khzfzaku`, "HR & Social Media Executive Interview". She finished the interview and saw the thank-you screen, but received `interview_incomplete_reminder` ("…is currently incomplete. Resume…"). PROD database + code showed:

| Time | Event |
|---|---|
| 1 Dec 11:44 | Invite sent, default 7-day expiry (matches "before 2026-12-08 at 11:44") |
| 3 Dec 13:45 | Attempt 1 `5d43f652…` began (mobile browser, proctor "looked away" notice) |
| 13:48–13:50 | AI audio/connectivity drop mid-question ("Kya aap mujhe sun pa rahe hain?"); last heartbeat 13:50:05; last saved line 13:50:22 |
| **13:50:32** | Attempt 1 flipped to ABANDONED (`DISCONNECTED`, closing line correctly not seen) → **follow-up WhatsApp sent at once** (`followupSentAt`, `decisionStatus = followup_sent`) |
| 13:51:17 | She reopened the same link: attempt 1 superseded, attempt 2 `6893af4a…` created |
| 13:53–13:54 | Attempt 2 began, greeting only, abandoned (`DISCONNECTED`), superseded (follow-up already claimed for the token, so nothing new sent) |
| 13:54 | Attempt 3 `94ac366b…` created, began 13:55:35 |
| **14:02:35** | Attempt 3 `COMPLETED` (goodbye line saved, report READY) |

Root cause: the follow-up fired **immediately and unconditionally** when any session went IN_PROGRESS → ABANDONED, and nothing re-checked or cancelled it when the same candidate reopened the (reusable) link and completed. It was not an end-of-interview race. 3 candidates on PROD had the same pattern (follow-up sent, then completed later).

## Changes
- **Delayed follow-up** (`src/server/left-followup-queue.ts`, `src/lib/left-followup-policy.ts`): abandoning a session (`abandonSession`, `closeIdleSessions`, platform-ops close) now only *records a pending follow-up* on the candidate (`followupDueAt`, `followupDueSessionId`, `followupDueToken`). `notifyCandidateLeftInterview` no longer sends. Delay is `LEFT_FOLLOWUP_DELAY_MINUTES` (default 30, clamped 0–10080).
- **Sweeper sends due follow-ups** (`sweepPendingReports` step 1c, existing 2-minute sweeper; no new infrastructure). Each due row is *taken* first (atomic clear of `followupDueAt` where it still holds the value read), so concurrent sweeps/processes send at most once; `claimFollowup` still enforces one send per invite token.
- **Re-validation before sending** (`decideDueFollowup`): skip, clear the pending state and log the reason when the latest session is COMPLETED / IN_PROGRESS / newer than the abandoned one, the abandoned session was superseded (candidate reopened the link) or has a heartbeat/activity after scheduling, the link expired, the token changed or was revoked ("Send new link"), `autoLeftFollowup` is now off, or a follow-up was already sent for this link. Reasons are logged and written to the session error log (source `left-followup`, severity info).
- **Cancel on completion** (all paths: voice save complete, `/api/session/complete`, manual end, `abandonSession` closing detection, idle sweep, late ABANDONED→COMPLETED, and a completion in a later session of the same candidate): clears the pending follow-up; and if `decisionStatus = followup_sent` **and** a follow-up WhatsApp was actually sent for the current link, it is reset to `none` (conditional update; never touches approved / rejected, or a manual `followup_sent` with no WhatsApp sent). Audit line on the session error log.
- **Manual "Follow up left early"** stays immediate but now refuses (clear message, no WhatsApp) when the candidate's latest session is COMPLETED or IN_PROGRESS, or a newer attempt exists. A re-check after the send claim releases the claim if a completion lands mid-send.
- **Closing detection** (`reachedClosing`): looks at the last 3 interviewer lines; adds Hindi/Hinglish farewells (`alvida`, `next week tak update`, `take care`, `dhanyavaad`, `thank you for joining …` with a next-steps/bye cue). Soft closers (`dhanyavaad`, `take care`) count only when the line has no question or next-question cue; "thank you for joining" alone (opening line) does not count; nothing after the goodbye may be a question.
- **Trace logging**: `abandonSession(sessionId, reason, source)` logs endReason + source (`api/session/abandon`, `api/session/heartbeat`, `api/session/start`, `platform-ops.closeSession`, `sweep:heartbeat-stale`, `sweep:idle`, `read:expireIfStale`) with heartbeat age and whether the closing line was seen, in the app log and as an info row in `session_error_logs` (source `session-lifecycle`).
- UI copy (batch page, interview settings, new interview, candidate action) now mentions the ~30 minute delay and cancel-on-finish.

## Migration (needed) and config
- `db/init/58-left-followup-pending.sql`: three nullable columns + a partial index on `candidates`. Idempotent; the production Deploy workflow runs `scripts/db-migrate.sh` automatically after `compose up`.
- Until it is applied, **no automatic follow-up is sent** (the code logs `apply db/init/58-…`); it never falls back to an immediate send. Completion/decision reset still works without it.
- `LEFT_FOLLOWUP_DELAY_MINUTES` (optional env, default 30). No `.env` was changed.

## Tests and checks
- New: `tests/left-followup-policy.test.ts` (delay parsing, manual guard, every skip reason), `tests/left-followup-queue.test.ts` (nothing sent on abandon; sent once when due; two racing sweeps send once; skip on later completion / newer session / revoked / expired / activity / auto off; missing migration sends nothing; cancel on late completion and on a later session's completion; `followup_sent` → `none` only when appropriate), `tests/session-activity.test.ts` (Hindi farewells, no false positives), helper `tests/helpers/fake-postgrest.ts`. Registered in `test:web`.
- `tsc --noEmit`: 0 errors. `npm run lint`: 0 errors (only pre-existing warnings). `npm run test:web`: 1202 passed, 0 failed.

## How to verify on dev
1. Deploy dev (applies migration 58). Start a batch interview, begin it, then close the tab. Within ~20 s the session is ABANDONED; check `session_error_logs` (`session-lifecycle`: endReason + source) and `select "followupDueAt","followupDueSessionId" from candidates where "inviteToken" = '<token>'` — a due time ~30 min ahead, and **no WhatsApp yet**.
2. Reopen the link and finish the interview: the pending columns clear (audit line "cancelled: the candidate completed"), and no WhatsApp arrives. Repeat leaving it alone with `LEFT_FOLLOWUP_DELAY_MINUTES=1` on dev: the WhatsApp arrives after the next sweep (≤ 2 min after due).
3. Manual: on a COMPLETED candidate the "Send follow-up" action returns "This candidate has already completed the interview…".

## Deploy notes
- Migration 58 runs with the normal deploy. Existing rows have no pending state, so nothing changes for them. Abandons that happen before the deploy have already (or never) sent.
- The 3 already-affected PROD candidates keep their sent follow-up; their `decisionStatus` is still `followup_sent`. The reset only runs on a future completion event, so reset those manually if wanted (candidates with `followupSentAt` set and a COMPLETED current session).

---

# Pass 9 — Round 2: plan chat errors (TLPS-5) + live transcript lag (TLPS-6)

Round 2 only, plus additive changes to shared AI files. Round 1 voice relays and its transcript are unchanged.

## Symptoms (dev, 4 Dec 2026, times IST)
- Round 2 plan chat: "AI request failed" / 500 when every Gemini key was out of quota (even after new keys were added).
- Round 2 live transcript fell 16 s → 40 s → 2½ min behind. The panel still showed question 1 after the interview had moved on. Candidate lines were labelled "Interviewer". Some lines were out of order and some words were dropped. The Round 1 transcript was instant.

## Root causes
1. **The hidden LiveKit agent never joined.** Next 14's data cache stored the `/api/round-two/agent/rooms` PostgREST GET (`status=eq.live`) as `[]` with a 1-year revalidate, even under `force-dynamic`. The cache file was `.next/cache/fetch-cache/a5f1…515f` in `skillmark-dev-app-1`, written 3 Dec. The agent therefore logged `rooms count=0`, and the per-speaker, identity-based path was dead.
2. **Everything ran through browser-part STT instead.** Each ~10 s `cand`/`panel` upload went through ffmpeg and then Gemini, with **2 global slots** and a **45 s budget**. Per-minute 429 retries slept inside the slots. Measured lag per part: 11, 13, 51, 55, 64, 83, 93, 105, 135, 158 s.
3. **Quota.** The org's only effective key was a Free Gemini key, saved twice. `gemini-3.5-transcribe` allows 25 requests/day ("retry in 31m51s") and `gemini-3.6-flash` allows 20/day. A part that failed on 429 was logged "silent/empty" and marked done, so its words were lost.
4. **Wrong speaker.** Part labels come from the track. The `panel` track is everything the candidate hears, so a panel mic in the same room carries the candidate's voice and it was saved as "Interviewer". There was no cross-role dedupe.
5. **planChat.** Every failure was thrown as `INTERNAL_SERVER_ERROR`. The 429 wrapper in `compatible.ts` also dropped Google's retry hint.

## Changes
- `src/app/api/round-two/agent/rooms/route.ts`: `fetchCache = "force-no-store"`, `revalidate = 0`.
- `src/lib/round-two/live-part-retry.ts` (new, pure):
  - queue size (default 5, `ROUND2_LIVE_STT_CONCURRENCY` 1–8);
  - 15 s STT budget per part;
  - failure classifier and retry-hint parser;
  - backoff 5 s → 15 s → 45 s, or the provider's hint, capped at 60 s, max 4 attempts;
  - outcome rules: silence/empty are final, 429/transient failures re-queue, bad keys and daily quotas (hint > 2 min) give up.
- `src/server/round-two/live-part-stt.ts`:
  - `MAX_INFLIGHT` 2 → 5.
  - Rate-limited parts are re-queued on a timer, so they no longer hold a slot while waiting. At most 120 retries are pending.
  - `res.failures` is now logged ("re-queued" / "gave up — words in this part are missing"). Partial failures are logged too.
  - After a quota give-up, the org gets a 2-min cooldown so a dead key isn't hammered.
  - Part STT is skipped for a role when the LiveKit agent wrote a line for that role in the last 60 s, so the agent is the source of truth and parts are the fallback.
  - Cross-role dedupe:
    - an interviewer part copy of a candidate line is skipped;
    - a candidate part line replaces an interviewer part copy;
    - an agent line wins over any part line.
    - Copies must be within ±1.5 s, so a later echo-back question is kept.
  - Logs `sttMs` and `lagMs` per saved part.
- `src/lib/round-two/transcript-sources.ts` (new, pure): `isAgentParticipant`, `planPartRowInsert`, `crossRolePartCopies`, `compareBySpeechTime`.
- `src/app/api/round-two/agent/transcript/route.ts`: nearby rows are fetched for both roles. Same-role upgrade logic is unchanged. Other-role `part:` copies of an agent line (mic bleed) are deleted.
- `src/server/routers/roundTwo.ts`:
  - `live`: transcript sorted by speech time (start, end, id).
  - `planChat`: errors mapped by `plan-chat-errors.ts` and logged.
- `src/server/round-two/plan-chat-errors.ts` (new):
  - quota → `TOO_MANY_REQUESTS`, e.g. "The AI quota for your keys is used up for today. Try again in about 32 minutes, or add a backup key … in Settings → AI";
  - auth → `PRECONDITION_FAILED`;
  - anything else → 500 with its message;
  - TRPCErrors pass through.
- `src/components/round-two/plan-chat.tsx`: toast title "AI quota used up" / "AI key needs attention" / "AI request failed".
- **Shared files, backward-compatible:**
  - `src/lib/ai/providers/compatible.ts`: the 429 error now also carries `retryAfterMs` (Retry-After header, `retryDelay`, or "retry in …") and `quotaScope: "day"`. The message is unchanged.
  - `src/lib/ai/key-chain.ts`: `keyChainExhaustedError` copies `retryAfterMs` from the last error. Message and code are unchanged.
  - `src/lib/ai/credentials.ts` + `src/server/routers/aiSettings.ts`: the new `duplicateProviderKeyError` makes `saveProviderKeys` reject the same key saved twice for one provider, with BAD_REQUEST "Key #N is the same as key #M…". The key is never echoed.
    - Note: dev's Gemini list currently holds a duplicate. Remove it the next time Gemini keys are saved.

## Backup provider (OpenCode)
- **Text (plan chat, copilot, scoring, report): works today, no code needed.**
  - Use Settings → AI → **Custom (OpenAI-compatible)**:
    - Base URL: `https://opencode.ai/inference/openai/v1`
    - Key: the OpenCode Console API key
    - Text model: a paid chat-completions model, e.g. `deepseek-v4.1-flash`, `qwen3.8-flash` or `glm-5.3-flash`. OpenCode's free models only work inside the OpenCode client.
  - Any org provider with a key joins every task's failover chain after the routed ones. Putting Custom second under the Round 2 tasks also makes the order explicit.
- **Transcription: OpenCode cannot back it up.**
  - OpenCode has no `/audio/transcriptions` endpoint.
  - Also, a tenant-supplied Custom base URL is never used for STT (SSRF rule in `selectSttCandidates`).
  - For Round 2 transcript backup, add a **Groq** key (`whisper-large-v3`, fast, generous free tier) or an **OpenAI** key (`gpt-4o-mini-transcribe` / `gpt-transcribe`). Then list it under Settings → AI → Round 2 transcript (e.g. Groq first, Gemini second).

## Tests and checks
- New: `tests/round-two-live-latency.test.ts` covers:
  - rooms route uncached;
  - queue size;
  - retry hints;
  - 429 requeue, give-up and silence;
  - speaker from identity;
  - cross-role dedupe;
  - ordering.
- New: `tests/round-two-plan-chat-errors.test.ts` covers the quota/auth/other mapper, the retry hint and duplicate keys.
- Both are added to `test:web`.
- `tsc --noEmit` is clean, `test:web` passes 1227/1227, and ESLint on the changed files is clean.

## Deploy notes
- Needs a dev deploy/restart of `skillmark-dev-app-1` (and the agent container to pick up rooms).
- The stale rooms cache entry is cleared when the container/`.next` is rebuilt on deploy. The new route config stops it from coming back.
- PROD: the round-2 agent container is crash-looping because `ROUND2_AGENT_SECRET` (16+ chars) is missing from its env. This needs a separate env fix; it was not touched.

## How to verify on dev
1. After deploy, `docker logs skillmark-dev-round2-agent` (or the agent container) should show `liveRooms=1` and the app `agent rooms count=1` once a round goes live.
2. App logs should show `live part saved … sttMs=… lagMs=…`, `re-queued`, `gave up` or `skipped: LiveKit agent is transcribing`. There should be no `silent/empty` for parts with speech.
3. With a Groq/OpenAI STT key added, the lag should stay at ~2–5 s on agent lines, or ~10–20 s on part lines.
4. Plan chat with exhausted keys should show the toast "AI quota used up" with a wait time.

## Pass 10 — Round 2 interviewer scorecard beside AI analysis (TLPS-7)

Round 2 only. Round 1, the shared AI registry, STT and the live-scoring engine are unchanged; live AI scores are only passed through and are never written into a human scorecard.

**What changed**
- New scorecard UI (`src/components/round-two/scorecard-panel.tsx`, shadcn): one row per rubric criterion (1–5) with the AI's live score, reason and verified quote beside the interviewer's own mark ("Use N" copies the AI mark), plus an optional per-criterion note. Overall: AI recommendation/confidence/summary beside the interviewer's star rating and recommendation; strengths, concerns, overall notes. Stacked layout in the live sidebar, two columns on wide pages.
- Drafts autosave 2 s after the last change (Saving / Saved / Retry). Submitting stays explicit and needs a recommendation; a submitted card is not autosaved — edits go through "Update submission" (re-queues a ready report). Observers can't save (server FORBIDDEN unchanged). After submit, a "you vs AI" comparison shows.
- Live room: still opens on Copilot. The Score tab shows an `n/5` badge until complete; Copilot has an "Open Score →" shortcut. End screen (after leaving) shows the wide scorecard with the last live AI rubric.
- `/round-two/[id]`: "Give/Your scorecard" card (live or ended, non-observers) and "Panel marks vs AI analysis" card when other scorecards are visible.
- `saveScorecard`: optional `criterionNotes` (sanitised to rubric keys, ≤2000 chars; omitted = keep saved notes); rubric scores sanitised; returns `savedAt`/`submittedAt`.
- Report: payload + `report.panel` now carry rubric `scores` and `criterionNotes`; `report.liveRubric` = last live AI `scores` event. Report view shows two blocks: "Panel rubric · 1–5" (panel vs last live AI) and "Job Skills · 1–10" (final AI report).
- Helpers: `src/lib/round-two/scorecard.ts`.

**Migration**: `db/init/59-round-two-scorecard-criterion-notes.sql` — `criterionNotes jsonb NOT NULL DEFAULT '{}'` + object CHECK, RLS on, service_role grants, `NOTIFY pgrst`. Idempotent; `scripts/db-migrate.sh` picks it up (applies all numbered files except 00/01).

**Tests**: `tests/round-two-scorecard.test.ts` (added to `test:web`). tsc clean; `test:web` 1239/1239; eslint clean on changed files.

**Deploy**: run migration 59 BEFORE the new app build is live (the new client sends `criterionNotes`; without the column, scorecard saves fail). Then deploy/restart the dev app. Reports generated before this have no panel rubric/liveRubric block until regenerated.

## Pass 11 — Session details: Round N model, Round 1 approve state, decision locks (2026-12-04)

Not committed or deployed. These are edits in place on `dev` (base `955c624`).

**Glitches fixed**
- After "Approve & create Round 2", Round 1 still showed Approve. Approve and create now happen in one server call: `roundTwo.createDraft({ approveRound1: true })` approves Round 1 silently (`approveRound1Silently`: session review plus candidate decision, no WhatsApp or email) before inserting the draft. The Round 1 rail now reads the candidate's decision from `rounds.timeline` as well as `mediaReviewStatus`. The shortlist notice is an explicit button on the scheduled screen.
- Round 2 showed "approve and create Round 3" at the bottom. The session screen is now built from `rounds.timeline` (Round 1…N tabs, `src/lib/rounds/session-rounds.ts`). Each round's decision sits in the sticky rail (DecisionActions/useRoundDecision, with Undo/Reopen and a confirm on Reject). "Add round N+1" only shows on the newest round, and only when `canAddNextRound` allows it.
- Rounds 2 and up need the previous round approved. The order of checks is state first (draft, active, expired, did not finish), then decision. A removed manual round is replaced in place (`replaces: true`, manual or AI). There is no round limit.
- An earlier round's decision is locked once a later, non-cancelled round exists (`decisionLockReason`). The server enforces this in `rounds.decide`, `session.setMediaReview` (anything other than approve) and `session.reopenReview`, and the UI shows the lock reason.
- Manual drafts get Continue and Remove. `rounds.removeManualDraft` cancels (status update), never deletes.
- The screen has one stable root (`SessionRoundsProvider`). The planner sheets (AddNextRoundDialog / CreateRoundTwoSheet / AiRoundSheet) render outside the swapped round content, so a refetch can't unmount them. NextRoundsPanel keeps its dialog mounted after a draft flips `canAdd`.
- `?round=` is no longer dropped on first load, in both the session screen and the candidate sheet (`prevCandidate` ref).
- One `useRefreshRounds()` invalidates every rounds/roundTwo/session query. Polling covers scheduled/invited/live rounds and pending reports.
- Error UI: rounds failing to load (tabs + Retry), the report failing to load (Retry), manual round loading/error, and NextRoundsPanel no longer returns null.
- Layout: the rail stays sticky with the CV open (`lg:` 13rem column), and the round tabs scroll sideways.
- The disabled Add button now shows its reason first and reads "Add next round" (no wrong number).
- Legacy round_two lookups (`forCandidate`, `roundsForCandidate`) ignore round 3+ attempts, so the candidate sheet and sessions table still show Round 2.

**Dev data cleanup (skillmark_dev, one transaction, 2026-12-04 18:29 IST)**: drafts cancelled, nothing deleted, decisionStatus untouched.
- round_two_interviews `960e695f…`, `b9189228…`: draft → cancelled
- candidate_rounds `31f22e62…` (R3, candidate 4713ea9e) and `4e7d277e…` (R2, candidate 25201252): cancelledAt set
