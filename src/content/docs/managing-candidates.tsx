import type { DocArticle } from "./types";
import { DocCallout } from "@/components/docs/doc-callout";
import { DocFeatureGrid, DocFeature } from "@/components/docs/doc-feature-grid";
import { DocImage } from "@/components/docs/doc-image";
import { DocSteps, DocStep } from "@/components/docs/doc-steps";

export const managingCandidatesArticles: DocArticle[] = [
  {
    slug: "candidates-links-and-tracking",
    categorySlug: "managing-candidates",
    title: "Candidates, Links, and Tracking",
    description: "Add candidates, share links, track session status, and handle retakes",
    audience: "creators",
    order: 1,
    content: () => (
      <>
        <h2>Adding Candidates</h2>
        <p>
          Open your interview, go to the <strong>Sessions</strong> tab, and click the <strong>+ Add</strong> button. A dropdown menu offers three ways to add candidates:
        </p>

        <DocImage src="/images/docs/sessions-add-dropdown.webp" alt="Sessions tab with the Add dropdown showing Create individually, Import by Excel, and Import by resumes" />

        <DocSteps>
          <DocStep step={1} title="Create Individually">
            <p>Enter a candidate&apos;s name, email, and optional details like phone, school, or work experience. You can also upload a resume to auto-fill the fields.</p>
            <DocImage src="/images/docs/create-individually.webp" alt="Create individually dialog with name, email, phone, school, and resume upload fields" />
          </DocStep>
          <DocStep step={2} title="Import by Excel">
            <p>Download the template, fill in session details, and upload the file. Name is required for each row.</p>
            <DocImage src="/images/docs/import-excel.webp" alt="Import Sessions dialog with template download link and file upload area" />
          </DocStep>
          <DocStep step={3} title="Import by Resumes">
            <p>Upload PDF resumes and let AI extract candidate information automatically.</p>
            <DocImage src="/images/docs/import-resumes.webp" alt="Import by Resumes dialog with uploaded PDF files and Parse resumes button" />
          </DocStep>
        </DocSteps>

        <hr />

        <h2>Link Types</h2>
        <DocFeatureGrid>
          <DocFeature title="Public Link">
            Anyone with the URL can start a session. Use for job postings or broad distribution. Enable this on the <strong>Settings</strong> tab under <strong>Shareable Link</strong>.
          </DocFeature>
          <DocFeature title="Invite-Only Link">
            Each candidate gets a unique link tied to their email. Best when you need to control exactly who participates. Copy each link from the Sessions tab.
          </DocFeature>
        </DocFeatureGrid>

        <hr />

        <h2>Session States</h2>
        <ul>
          <li><strong>Not Started</strong> — the candidate has not opened the link yet</li>
          <li><strong>In Progress</strong> — the candidate is actively taking the interview</li>
          <li><strong>Completed</strong> — the session is finished and AI analysis is available</li>
        </ul>
        <p>
          Filter the Sessions tab by status to focus on active or completed sessions.
        </p>

        <h2>Resuming and Retaking</h2>
        <p>
          If a candidate leaves before finishing, they can return to the same link and continue where they left off. To start a completely new session (e.g., after technical issues), use the <strong>Retake</strong> option — the previous session is kept for comparison.
        </p>

        <DocCallout variant="info">
          Each retake creates an independent session with its own transcript and scores.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "batches-and-bulk-cv-imports",
    categorySlug: "managing-candidates",
    title: "Batches and Bulk CV Imports",
    description: "Turn up to 200 CVs into tailored interviews, check duplicates, and track a hiring cohort",
    audience: "creators",
    order: 2,
    content: () => (
      <>
        <p>
          A <strong>batch</strong> is a hiring cohort. You describe the role once, upload CVs, and ResilienceSoft Interview AI creates one tailored interview per candidate. Open <strong>Batches</strong> in the sidebar to see all batches with candidates, invited, completed and pending counts.
        </p>

        <DocImage src="/images/docs/batches-list.webp" alt="Batches page listing hiring batches with candidate, invited, completed and pending counts" />

        <h2>Create a Batch</h2>
        <DocSteps>
          <DocStep step={1} title='Open "New batch"'>
            <p>Click <strong>New batch</strong> on the Batches page (or go to <strong>Interviews &gt; New Interview &gt; Bulk from CVs</strong>).</p>
          </DocStep>
          <DocStep step={2} title="1. Batch & role">
            <p>Set the <strong>Batch name</strong>, <strong>Duration</strong> (5–120 minutes), <strong>Default country code</strong>, and describe <strong>Role &amp; what to assess</strong> (required). Optionally paste a <strong>Job description</strong>. Choose channels (Chat, Voice, Video), Anti-cheating, Head movement, interview type, interviewer gender, tone, follow-up depth and language.</p>
            <DocImage src="/images/docs/batch-new.webp" alt="Bulk from CVs tab with batch and role settings, CV upload area and generate button" />
          </DocStep>
          <DocStep step={3} title="2. Upload CVs">
            <p>Drop up to 200 files. PDF, DOCX, TXT, MD and image files (PNG, JPG, WEBP) work, so scanned CVs and photos are fine. Each CV is read automatically: name, email, phone, tech stack and years of experience appear in the row and can be edited.</p>
          </DocStep>
          <DocStep step={4} title="3. Generate & send">
            <p>Click <strong>Create batch &amp; generate N interview(s)</strong>. When it finishes choose <strong>Send to all N</strong>, <strong>Send one by one</strong>, or <strong>Don&apos;t send now</strong>.</p>
          </DocStep>
        </DocSteps>

        <DocCallout variant="info" title="Before you can generate">
          Scanning must be finished, every row needs a name and a valid email, and each row needs an email or a phone number. Rows flagged <strong>Needs review</strong> show which fields the AI was unsure about. Use <strong>Retry</strong> if a CV <em>Couldn&apos;t be read</em>, or the eye icon to view the original CV.
        </DocCallout>

        <h2>Phone Numbers and WhatsApp</h2>
        <p>
          WhatsApp needs a number with a <code>+</code> country code. Use <strong>Apply to N without +</strong> to add the default country code to local numbers in one click. Numbers without a country code are skipped for WhatsApp.
        </p>

        <h2>Duplicate Detection</h2>
        <p>
          Candidates are matched by email or phone across your organization, and repeats within the same upload are caught too. A duplicate row turns red and explains the match, for example that the person already completed an interview and what the Round 1 decision was. Duplicates are not added.
        </p>

        <hr />

        <h2>Batch Detail Page</h2>
        <DocImage src="/images/docs/batch-detail.webp" alt="Batch detail page with stat filters, candidate table, and send actions" />
        <ul>
          <li><strong>Stat filters</strong> — Candidates, Completed, In progress, Not started, Left early, Link expired, Not finished. Click one to filter the table.</li>
          <li><strong>Search</strong> — by name, email or skill. The table shows 50 rows per page; columns can be resized and <strong>Reset column widths</strong> restores them.</li>
          <li><strong>Add candidates</strong> — upload more CVs using the same batch settings.</li>
          <li><strong>Send to unsent</strong>, <strong>Send to all</strong>, <strong>Send to N selected</strong> — see <em>Sending Invites by Email and WhatsApp</em>.</li>
          <li><strong>Follow up left early</strong> — sends the WhatsApp follow-up to everyone who left before finishing.</li>
          <li><strong>Export</strong> — downloads an XLSX of the batch.</li>
          <li><strong>Edit batch</strong> — changes the name and defaults for new candidates. Interviews already generated are not rewritten.</li>
        </ul>

        <h3>Row Actions</h3>
        <p>Use the <strong>…</strong> menu on a candidate: <strong>Send link</strong>, <strong>Send new link</strong> (the old link stops working), <strong>Copy link</strong>, <strong>Extend expiry</strong>, <strong>View results</strong>, <strong>Review / refine questions</strong>, <strong>Edit contact</strong>, and <strong>Remove from batch</strong> (only for candidates who have not started).</p>

        <h2>Automatic Follow-Up When Candidates Leave</h2>
        <p>
          Turn on <strong>Auto follow-up on abandon</strong> to send a WhatsApp reminder with the resume link, plus an email, when a candidate leaves the interview unfinished. The row shows <strong>Reminder sent</strong>, or a <strong>Send manually</strong> link if it was not sent.
        </p>
        <ul>
          <li>A <strong>Contact number (WhatsApp)</strong> must be set under <strong>Project Settings &gt; General</strong>.</li>
          <li>ResilioHub WhatsApp must be configured under <strong>Integrations</strong>.</li>
          <li>The candidate needs a WhatsApp number with a <code>+</code> country code.</li>
          <li>One reminder is sent per invite link. An expired link must be extended first when sending from the batch page.</li>
        </ul>
        <p>
          <strong>Completion alerts</strong> lets you add recipients who are notified when sessions complete; click <strong>Save alert recipients</strong> after editing.
        </p>

        <h2>Deleting a Batch</h2>
        <p>
          <strong>Delete batch</strong> removes the batch and all of its interviews, sessions and results. This cannot be undone and requires delete permission.
        </p>
      </>
    ),
  },
  {
    slug: "sending-invites-email-whatsapp",
    categorySlug: "managing-candidates",
    title: "Sending Invites by Email and WhatsApp",
    description: "Delivery channels, link validity, scheduling and per-candidate status",
    audience: "creators",
    order: 3,
    content: () => (
      <>
        <p>
          From a batch (or a candidate row) choose <strong>Send to all</strong>, <strong>Send to N selected</strong> or <strong>Send link</strong> to open the invite dialog.
        </p>

        <DocImage src="/images/docs/send-invites.webp" alt="Send interview invites dialog with delivery channel, link validity and schedule options" />

        <h2>Delivery Channel</h2>
        <ul>
          <li><strong>Email</strong> — choose <strong>Resend</strong> or <strong>Brevo</strong> when both are connected</li>
          <li><strong>WhatsApp</strong> — sent through ResilioHub</li>
          <li><strong>Both</strong> — sends on each channel the candidate has contact details for</li>
        </ul>
        <DocCallout variant="warning" title="Channel not set up?">
          If a channel is missing, the dialog shows a warning with <strong>Open Integrations</strong>. Connect Resend, Brevo or ResilioHub under <strong>Integrations</strong> first.
        </DocCallout>

        <h2>Interview Schedule and Link Validity</h2>
        <ul>
          <li><strong>Schedule for specific date &amp; time</strong> — puts the date and time in the message</li>
          <li><strong>Link validity</strong> — <strong>Whole week (7d)</strong> (default), <strong>Single day (24h)</strong>, <strong>Custom date</strong>, or <strong>No expiration</strong></li>
          <li><strong>Customize per candidate</strong> — override the schedule for individual people, or click <strong>Apply batch defaults</strong></li>
        </ul>

        <h2>Sending and Status</h2>
        <ul>
          <li>Tick <strong>Skip candidates already sent on that channel</strong> to avoid duplicates.</li>
          <li>Click <strong>Send Invite</strong> or <strong>Send to N</strong>. Up to 1000 candidates can be sent in one go.</li>
          <li>Each row shows <strong>Sent</strong>, <strong>Failed</strong>, <strong>Skipped</strong> or <strong>Not sent</strong> for Email and WhatsApp, and a failed send shows its error.</li>
          <li>People without an email are skipped for email; people without a phone (or without a <code>+</code> country code) are skipped for WhatsApp.</li>
        </ul>

        <h2>Expired and Replaced Links</h2>
        <p>
          When a link expires, use <strong>Extend expiry</strong> (+1, +3, +7 days or a custom date) or <strong>Send new link</strong>. A new link invalidates the old one, and the old attempt stays in your records.
        </p>
      </>
    ),
  },
  {
    slug: "sessions-decisions-and-rescheduling",
    categorySlug: "managing-candidates",
    title: "Sessions, Decisions and Round 2 Scheduling",
    description: "Search and filter all sessions, approve or reject candidates, and schedule Round 2",
    audience: "creators",
    order: 4,
    content: () => (
      <>
        <h2>The Sessions Page</h2>
        <p>
          <strong>Sessions</strong> lists every session across your interviews. Search by interview, name or email, then filter by status, time range (today up to 90 days) and round.
        </p>
        <DocImage src="/images/docs/sessions-list.webp" alt="Sessions page with search, filters, status badges, scores and decision columns" />

        <h3>Statuses</h3>
        <ul>
          <li><strong>Not started</strong>, <strong>Opened link</strong>, <strong>Setting up</strong>, <strong>In progress</strong></li>
          <li><strong>Completed</strong>, <strong>Abandoned</strong>, <strong>Left in setup</strong>, <strong>Quit early</strong></li>
          <li><strong>Disqualified</strong> (anti-cheating) and <strong>Link expired</strong></li>
          <li>Decision filters: <strong>R1 Approved</strong>, <strong>R1 Rejected</strong>, <strong>R1 Put aside</strong>, <strong>Pending review</strong>, and follow-up filters</li>
        </ul>

        <h3>Columns and Export</h3>
        <p>
          The gear icon shows or hides columns (Role, Phone, Education, Experience, Notes, Follow-up and more), drag to reorder, and <strong>Reset column widths</strong> restores defaults. <strong>Export</strong> downloads an XLSX of everything that matches your filters. Only the newest 5,000 sessions are searched.
        </p>

        <h2>Round 1 Decisions</h2>
        <p>Open a session report and choose one of:</p>
        <ul>
          <li><strong>Approve</strong> — pick <strong>Create Round 2 now</strong> or <strong>Later — inform only</strong>. Each option previews the WhatsApp message the candidate receives.</li>
          <li><strong>Put aside</strong> — keeps the candidate on hold; their media is cleared automatically after 15 days.</li>
          <li><strong>Reject</strong> — add an optional reason (up to 1000 characters) and tags such as Cheating, Low score, Incomplete, Integrity, Culture fit or Other. Click <strong>AI draft</strong> to polish your notes into a respectful message, then <strong>Confirm reject</strong>. You can also choose to delete media files.</li>
        </ul>
        <p>
          You can also <strong>Mark doubtful</strong> with a remark for your team; this is informational only.
        </p>
        <DocCallout variant="info">
          Making decisions requires the <strong>decisions.manage</strong> permission (see <em>Access and Permissions</em>).
        </DocCallout>

        <h2>Candidate Feedback</h2>
        <p>
          After an interview candidates can rate their experience from 1 to 5, pick tags (for example Audio quality or Technical issues) and leave a comment. It appears in the candidate detail panel as <strong>Candidate feedback</strong>.
        </p>

        <h2>Scheduling and Rescheduling Round 2</h2>
        <p>
          In the candidate detail panel, the <strong>Round 2 live interview</strong> section lets you <strong>Schedule round 2</strong>, <strong>Continue scheduling</strong> a draft, or <strong>Open round 2</strong>. For a round that has ended, been cancelled or was a no-show, <strong>Reschedule Round 2</strong> creates a new attempt and keeps the old report, recording and transcript. For a scheduled round, <strong>Change time</strong> keeps the same round and issues a new candidate link. A live round must be ended first. See <em>Round 2 Live Panel Interviews</em> for the full flow.
        </p>
      </>
    ),
  },
];
