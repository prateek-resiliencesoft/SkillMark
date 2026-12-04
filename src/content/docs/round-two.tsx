import { DocCallout } from "@/components/docs/doc-callout";
import { DocImage } from "@/components/docs/doc-image";
import { DocStep, DocSteps } from "@/components/docs/doc-steps";
import type { DocArticle } from "./types";

export const roundTwoArticles: DocArticle[] = [
  {
    slug: "scheduling-round-two",
    categorySlug: "round-two",
    title: "Scheduling a Round 2 Interview",
    description: "Approve a candidate, plan the questions, invite the panel and share the join link",
    audience: "creators",
    order: 1,
    content: () => (
      <>
        <p>
          Round 2 is a live video interview between your panel and a candidate who did well in Round 1. It needs the <code>round2.manage</code> permission (Members and above by default).
        </p>

        <h2>Where to Start</h2>
        <ul>
          <li>On a Round 1 result, click <strong>Approve</strong> and choose <strong>Create Round 2 now</strong>, or use <strong>Create Round 2</strong> on the report.</li>
          <li>Open <strong>Next Rounds</strong> with <code>Ctrl/Cmd + K</code>. The <strong>Awaiting next round</strong> tab lists approved candidates, and the <strong>Interviews</strong> tab lists scheduled, live and ended rounds.</li>
        </ul>

        <DocImage src="/images/docs/round-two-list.webp" alt="Round 2 page with Watchlist of approved candidates and the Interviews tab" />

        <h2>More Rounds After Round 2</h2>
        <p>
          The <strong>Next rounds</strong> page lets you chain rounds per candidate. Round 1 is the AI interview. After you approve a round, use <strong>Add round N</strong> to add another: a <strong>Manual</strong> live panel (this guide), or an <strong>AI</strong> round where you choose the questions (write them, draft with AI, reuse an interview, or let the AI decide live). AI rounds send the candidate a new link with an expiry, and the AI sees all earlier rounds. Each round gets its own score, plus a combined average and a cross-round summary. Decide each round: approve, hold or reject (reject ends the chain).
        </p>

        <h2>Plan the Round</h2>
        <DocSteps>
          <DocStep step={1} title="Create or continue the draft">
            <p>A draft is created automatically and imports the candidate&apos;s Round 1 score, weaknesses, claims, skills and CV.</p>
          </DocStep>
          <DocStep step={2} title="Set the time">
            <p>Choose a <strong>Title</strong>, <strong>Date and time</strong> and <strong>Minutes</strong> (10 to 240, default 45).</p>
          </DocStep>
          <DocStep step={3} title="Add the panel">
            <p>Enter each panelist&apos;s email and choose <strong>Interviewer</strong> or <strong>Observer</strong>. Leave <strong>Email the candidate their join link</strong> on to notify the candidate.</p>
          </DocStep>
          <DocStep step={4} title="Build the question plan">
            <p>Click <strong>Add question</strong> and pick a category (Technical, Behavioral, Round 1 probe, CV claim, Culture, Other), or ask the <strong>AI question builder</strong> to <em>Draft the round 2 plan</em> from Round 1. A plan can hold up to 40 questions.</p>
          </DocStep>
          <DocStep step={5} title="Save or schedule">
            <p>Click <strong>Save as draft</strong> or <strong>Schedule and send invites</strong>.</p>
          </DocStep>
        </DocSteps>

        <h2>Links</h2>
        <p>On the round&apos;s page click <strong>Show links</strong>:</p>
        <ul>
          <li><strong>Candidate</strong> — a personal link that needs no login. <strong>Rotate candidate link</strong> invalidates the old one.</li>
          <li><strong>Partner / panelist</strong> — a shared link for panel members, who must sign in with Google or email. Personal panel invites only work for the invited email.</li>
        </ul>
        <p>If an email could not be delivered you are told to share the link manually.</p>

        <h2>Rescheduling</h2>
        <ul>
          <li><strong>Change time</strong> — for draft and scheduled rounds. Edits the time, duration, panel and links in place.</li>
          <li><strong>Reschedule Round 2</strong> — for ended, cancelled or no-show rounds. Creates a new attempt, keeps the old report, recording and transcript, and copies the plan and panel. Use the <strong>Attempts</strong> switcher to compare.</li>
        </ul>
        <DocCallout variant="info">
          A candidate cannot have two scheduled or live Round 2 interviews at the same time.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "running-the-live-room",
    categorySlug: "round-two",
    title: "Running the Live Panel Room",
    description: "Admitting the candidate, tasks, the AI Copilot, notes and scorecards",
    audience: "creators",
    order: 2,
    content: () => (
      <>
        <h2>Joining</h2>
        <p>
          Panelists open the room from the round&apos;s page, test their camera and microphone on the pre-join screen, then click <strong>Join interview</strong>. The first panelist to join makes the round <strong>live</strong>. Observers can only join once it is live and use camera and microphone only.
        </p>

        <h2>Host Controls</h2>
        <ul>
          <li><strong>Admit</strong> — the candidate waits in a lobby until a host admits them.</li>
          <li><strong>Give coding task</strong> — pick from the <strong>Question bank</strong>, <strong>Write one</strong>, or have <strong>AI</strong> generate one, then <strong>Send to candidate</strong>. The candidate gets a Monaco editor and can run code.</li>
          <li><strong>Give drawing task</strong> — opens a shared Excalidraw whiteboard.</li>
          <li><strong>End task</strong> locks the task. <strong>View answers</strong> shows everything submitted.</li>
          <li><strong>Ask candidate to share</strong> their screen, or use <strong>Share screen</strong> yourself (share a window rather than your whole screen so the Copilot stays private).</li>
          <li><strong>End for all</strong> closes the round for everyone.</li>
        </ul>

        <h2>The Panel Sidebar</h2>
        <p>Only the panel sees these tabs:</p>
        <ul>
          <li><strong>Copilot</strong> — ask the AI questions about the candidate, see a <strong>Live summary</strong>, <strong>How they answered</strong> (covered and gaps), <strong>Say next</strong> suggestions (follow up, cross check, new topic, clarify), <strong>Live AI scores</strong> (1 to 5, refreshable) and <strong>Signals</strong> such as contradiction, vague, possible assistance, red flag or strength.</li>
          <li><strong>Plan</strong> — tick off covered questions (X of Y covered).</li>
          <li><strong>Round 1</strong> and <strong>CV</strong> — the candidate&apos;s previous score, summary, claims and resume.</li>
          <li><strong>Transcript</strong> — a live, speaker-tagged transcript.</li>
          <li><strong>Notes</strong> — timestamped notes, private or shared, plus a <strong>Panel chat</strong>.</li>
          <li><strong>Compare</strong> — Round 1 versus Round 2 style and contradictions.</li>
          <li><strong>Score</strong> — a five-criterion rubric (Technical depth, Problem solving, Communication, Ownership, Culture fit), an overall rating, a recommendation from Strong no to Strong yes, strengths, concerns and notes. <strong>Save draft</strong> or <strong>Submit</strong>. Other panelists&apos; scorecards stay hidden until you submit yours.</li>
        </ul>

        <DocCallout variant="warning" title="Keep the Copilot private">
          The sidebar is only visible to the panel. When sharing your screen, share a single window rather than the whole screen.
        </DocCallout>

        <h2>Automatic Close</h2>
        <p>
          A round closes automatically shortly after the room has been empty, and a live round that is left open is closed after its planned duration plus 90 minutes.
        </p>
      </>
    ),
  },
  {
    slug: "round-two-candidate-and-report",
    categorySlug: "round-two",
    title: "Candidate Experience and the Round 2 Report",
    description: "What the candidate sees, what is recorded, and the AI report produced afterwards",
    audience: "creators",
    order: 3,
    content: () => (
      <>
        <h2>What the Candidate Sees</h2>
        <ul>
          <li>The join link opens in the browser with no login. In-app browsers show a warning with <strong>Copy link</strong>.</li>
          <li>The candidate agrees to a consent notice: a live call, audio recording, AI transcription and periodic camera photos. Basic device details (browser, operating system, screen, timezone) are recorded and shown to your team.</li>
          <li>The candidate waits in a lobby (<em>Waiting for the interviewer to let you in</em>) until a host admits them.</li>
          <li>During the call they see the panel video, can be asked to share their screen, and receive coding tasks (<strong>Your code</strong>, run with <code>Ctrl/Cmd + Enter</code>) or drawing tasks (<strong>Your whiteboard</strong>). <strong>Submit answer</strong> locks the task.</li>
          <li>Afterwards they can rate the experience and leave feedback.</li>
        </ul>

        <h2>What Is Recorded</h2>
        <ul>
          <li>Audio of the candidate, the panel and a mix of both, uploaded in short parts.</li>
          <li>Camera snapshots shortly after the candidate is admitted and then about once a minute.</li>
          <li>A live transcript, replaced by a more accurate one rebuilt from the recording when the round ends.</li>
        </ul>

        <h2>The Report</h2>
        <p>
          When the round ends, an AI report is generated and the host receives an email when it is ready. On the round&apos;s page you find:
        </p>
        <ul>
          <li>A score from 0 to 10, a recommendation, confidence and a summary</li>
          <li><strong>Skills</strong>, <strong>Strengths</strong>, <strong>Concerns</strong> and <strong>Questions</strong></li>
          <li><strong>Coding (shared editor)</strong> and <strong>Whiteboard</strong> evaluations</li>
          <li><strong>Insights</strong>, <strong>Round 1 vs round 2</strong> and <strong>Speaking style</strong></li>
          <li><strong>Panel</strong> scorecards and <strong>Integrity and evidence</strong></li>
          <li>The recording and snapshots, and the transcript</li>
        </ul>
        <p>
          Scorecards submitted late trigger a refreshed report. Managers can use <strong>Regenerate report</strong> or <strong>Retry</strong> if generation failed.
        </p>
        <DocCallout variant="info">
          The whiteboard is evaluated from its text and shapes. The drawing itself is not viewed by the AI.
        </DocCallout>
      </>
    ),
  },
];
