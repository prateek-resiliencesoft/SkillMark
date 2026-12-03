import { DocCallout } from "@/components/docs/doc-callout";
import { DocFeature, DocFeatureGrid } from "@/components/docs/doc-feature-grid";
import { DocImage } from "@/components/docs/doc-image";
import { DocStep, DocSteps } from "@/components/docs/doc-steps";
import type { DocArticle } from "./types";

export const takingAnInterviewArticles: DocArticle[] = [
  {
    slug: "accessing-your-interview",
    categorySlug: "taking-an-interview",
    title: "Accessing Your Interview",
    description: "Open the link, verify your identity, set up your microphone, and start",
    audience: "interviewees",
    order: 1,
    content: () => (
      <>
        <h2>Before You Begin</h2>
        <p>
          You will receive an interview link from the person who invited you. Use a desktop or laptop with <strong>Chrome, Edge, Firefox or Safari</strong>, a working microphone and a camera. Chrome is recommended.
        </p>

        <DocCallout variant="warning" title="Invite links work once">
          A personal invite link can only be used for one live attempt. Once you start, the interview cannot be paused, restarted or reopened on purpose. If your connection drops, see <strong>If You Get Disconnected</strong> below.
        </DocCallout>

        <DocCallout variant="warning" title="Open the link in a real browser">
          Links opened inside LinkedIn, WhatsApp, Instagram, Facebook or similar in-app browsers may not allow the camera or microphone. If you see the amber warning, tap <strong>Copy link</strong> and paste it into Chrome or Safari. If you see <strong>This interview needs a computer</strong>, switch to a laptop or desktop.
        </DocCallout>

        <h2>Getting Into Your Interview</h2>
        <DocSteps>
          <DocStep step={1} title="Open the Link">
            <p>Click the interview link. Public links ask for your full name and email, then <strong>Begin Interview</strong> (or <strong>Continue Interview</strong> / <strong>Start New</strong> if you already have a session). Personal invite links skip this form because your details are already on file. You can choose your language here when the interview offers more than one.</p>
            <DocImage src="/images/docs/interviewee-landing.webp" alt="Interviewee welcome screen with name and email fields" />
          </DocStep>
          <DocStep step={2} title="Complete the Checklist">
            <p>Every interview requires three checks, and none can be skipped:</p>
            <ul>
              <li><strong>Collect photo</strong> — click <strong>Start Collecting</strong>, then <strong>Capture</strong> (or <strong>Retake</strong>). The photo must be clear, not blank or dark.</li>
              <li><strong>Test speaker &amp; mic</strong> — you hear a prompt, say the sample phrase, and play it back. A live level meter shows <strong>Good</strong>, <strong>Quiet</strong>, <strong>Loud</strong> or <strong>Muted</strong>.</li>
              <li><strong>Share your entire screen</strong> — choose <strong>Entire Screen</strong>. Sharing a single window or tab is rejected. On phones and tablets this step is replaced by Mobile Browser Mode.</li>
            </ul>
            <p>Then click <strong>Start</strong>. A short guided tour (<strong>Take a quick tour</strong> / <strong>Skip for now</strong>) introduces the interview screen.</p>
            <DocImage src="/images/docs/interviewee-checklist.webp" alt="Pre-interview checklist with photo, microphone test, and screen capture authorization" />
          </DocStep>
          <DocStep step={3} title="Start the Interview">
            <p>Click <strong>Start Voice Interview</strong> (or the equivalent button for your interview type). The AI interviewer will introduce itself and begin asking questions.</p>
            <DocImage src="/images/docs/interview-start.webp" alt="Interview start screen with Start Voice Interview button and empty transcript panel" />
          </DocStep>
        </DocSteps>

        <DocCallout variant="tip" title="Tip">
          Close other apps that might be using your microphone (e.g., Zoom, Teams) before starting.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "during-your-interview",
    categorySlug: "taking-an-interview",
    title: "During Your Interview",
    description: "Voice, chat, video modes, code editor, whiteboard, and navigation",
    audience: "interviewees",
    order: 2,
    content: () => (
      <>
        <h2>How the Interview Works</h2>
        <p>
          The AI interviewer asks questions one at a time and responds to your answers. Depending on the interview setup, you may use voice, text chat, video, or a combination.
        </p>

        <DocImage src="/images/docs/interview-session.webp" alt="Interview session with voice, chat, and video modes active — transcript on the right, camera preview at bottom left" />

        <h3>Voice Mode</h3>
        <p>
          Speak your answers naturally. The AI listens and responds with speech in real time — like a phone conversation. Wait for the AI to finish speaking before you answer.
        </p>
        <ul>
          <li><strong>Speak clearly</strong> at a moderate pace for the best transcription</li>
          <li><strong>Pause briefly</strong> before answering to avoid cutting off the AI</li>
          <li><strong>Use a quiet environment</strong> to reduce background noise</li>
        </ul>
        <p>
          If the microphone goes quiet you will see <strong>We can&apos;t hear you.</strong> Check that the right microphone is allowed in the browser and that it is not muted.
        </p>

        <h3>Chat Mode</h3>
        <p>
          Type your answers in the text box and press <strong>Enter</strong> to send. Chat is useful in noisy environments, for carefully phrased technical answers, or if you simply prefer typing.
        </p>

        <DocCallout variant="info">
          When the interviewer enabled chat, a <strong>Chat</strong> button lets you switch from voice to typing at any time. Both your spoken and typed responses are captured in the transcript.
        </DocCallout>

        <h3>Video Mode</h3>
        <p>
          Video interviews record your audio and capture camera and screen snapshots about once a minute. A small draggable <strong>Camera</strong> preview with a <strong>REC</strong> badge shows when you are being recorded. Position your camera so your face is clearly visible with good lighting.
        </p>

        <hr />

        <h2>Interactive Tools</h2>

        <h3>Code Editor</h3>
        <p>
          For coding questions, a Monaco-based editor (the same engine behind VS Code) appears on screen. Select your language from the dropdown, write your solution, and click <strong>Run</strong> to test it. The AI can see your code and may ask you to explain your approach.
        </p>

        <DocImage src="/images/docs/interview-coding.webp" alt="Coding question screen — Monaco editor with Java code, language selector, and transcript panel" />

        <DocCallout variant="tip" title="Tip">
          Think out loud (or type your reasoning in chat) while coding. The AI evaluates both your code and your problem-solving approach.
        </DocCallout>

        <h3>Whiteboard</h3>
        <p>
          For design questions, an Excalidraw-based whiteboard lets you draw flowcharts, architecture diagrams, and sketches. The AI uses vision to observe your whiteboard in real time and can ask follow-up questions about your design. Label components clearly.
        </p>

        <DocImage src="/images/docs/interview-whiteboard.webp" alt="Whiteboard question screen — Excalidraw canvas with architecture diagram and transcript panel" />

        <hr />

        <h2>Navigating Questions</h2>
        <p>
          The AI typically advances automatically after your response. You can also control the flow:
        </p>
        <DocFeatureGrid>
          <DocFeature title="Next Question">
            Say &quot;next question&quot; or click <strong>Next</strong> to move forward.
          </DocFeature>
          <DocFeature title="Previous Question">
            Say &quot;previous question&quot; or click <strong>Prev</strong> (voice) or the back arrow (chat) to revisit an answer.
          </DocFeature>
          <DocFeature title="End Interview">
            Click <strong>End</strong> and confirm in the <strong>End Interview</strong> dialog when you are finished.
          </DocFeature>
        </DocFeatureGrid>

        <hr />

        <h2>Ending the Interview</h2>
        <p>
          After all questions are answered, the AI wraps up the session. You can also end early by clicking <strong>End Interview</strong> or saying &quot;end interview.&quot; Once you confirm, your session is submitted and cannot be edited.
        </p>
        <p>
          After submission, you&apos;ll see a confirmation screen. The interviewing team will review your AI-generated analysis and follow up with next steps.
        </p>

        <h3>If You Get Disconnected</h3>
        <p>
          Your answers are saved as you go. If your connection is lost for about 20 seconds, the attempt is marked as interrupted and you see <strong>Your interview was interrupted</strong>. For a personal invite link, <strong>Start the interview again</strong> begins a fresh attempt, unless the interview is already completed, you were disqualified, or the link expired (<strong>This link has expired</strong>, ask the recruiter for a new one). Public links let you <strong>Continue Interview</strong> from the welcome screen.
        </p>

        <h3>Mobile Browser Mode</h3>
        <p>
          On a phone or tablet you can still take the interview, but screen capture is not available. Instead the page runs in <strong>Mobile Browser Mode (Tab/Focus Proctoring Active)</strong>: copy and the context menu are blocked and leaving the app, splitting the screen or pausing the camera counts as a violation. The third violation ends the interview, so keep the page open and in front.
        </p>

        <h3>If You Are Disqualified</h3>
        <p>
          Repeated violations (switching tabs or apps, looking away, extra screens, pasting) end the interview and show <strong>Interview Ended — Disqualified</strong>. If this was a mistake, contact the recruiter who invited you.
        </p>

        <h3>After the Interview</h3>
        <p>
          You see <strong>Interview Completed</strong> with what happens next. You can rate your experience from 1 to 5 stars, add tags and a comment (optionally click <strong>Enhance with AI</strong> to polish it), then <strong>Send feedback</strong>.
        </p>

        <DocCallout variant="tip" title="To avoid interruptions">
          Use a stable network, keep the browser tab active, and close unnecessary apps before starting.
        </DocCallout>
      </>
    ),
  },
];
