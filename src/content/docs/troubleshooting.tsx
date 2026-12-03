import type { DocArticle } from "./types";
import { DocCallout } from "@/components/docs/doc-callout";

export const troubleshootingArticles: DocArticle[] = [
  {
    slug: "audio-and-connection",
    categorySlug: "troubleshooting",
    title: "Audio and Connection",
    description: "Microphone setup, network requirements, and reconnection",
    audience: "both",
    order: 1,
    content: () => (
      <>
        <h2>Microphone Not Working</h2>
        <ol>
          <li>Check that the browser has permission to use your microphone (look for the mic icon in the address bar)</li>
          <li>Make sure the correct microphone is selected in your operating system or browser settings, then redo <strong>Test speaker &amp; mic</strong></li>
          <li>Watch the level meter: <strong>No permission</strong> means the browser blocked the mic, <strong>No signal</strong> or <strong>Muted</strong> means it is silent or switched off, and <strong>Quiet</strong> or <strong>Loud</strong> means move closer or further away</li>
          <li>Close other apps that might be using the microphone (Zoom, Teams, etc.)</li>
          <li>Verify your mic works in your OS sound settings</li>
          <li>Try a different microphone or restart the browser</li>
        </ol>

        <DocCallout variant="tip" title="Tip">
          The <strong>Test speaker &amp; mic</strong> step is required before every interview. If you see <strong>We can&apos;t hear you.</strong> during the interview, check the mic permission and mute switch.
        </DocCallout>

        <hr />

        <h2>Network and Connection</h2>
        <h3>Requirements</h3>
        <ul>
          <li>Stable internet (2 Mbps or higher recommended)</li>
          <li>WebSocket support (wss://) — most networks allow this by default</li>
          <li>Low latency for real-time voice</li>
        </ul>

        <h3>Firewall and VPN</h3>
        <p>
          Corporate firewalls or VPNs may block WebSocket connections. Try switching to a different network (e.g., mobile hotspot) or ask your IT team to allow WebSocket traffic.
        </p>

        <h3>If You Get Disconnected</h3>
        <p>
          Your answers are saved as you go. For personal invite links a lost connection of about 20 seconds ends the attempt and shows <strong>Your interview was interrupted</strong>; use <strong>Start the interview again</strong> if it appears. If it says <strong>This link has expired</strong> or the interview is already completed, ask the recruiter for a new link. On public links use <strong>Continue Interview</strong>.
        </p>
        <ul>
          <li>Use a stable network — avoid switching Wi-Fi mid-session</li>
          <li>Keep the browser tab active (some browsers throttle background tabs)</li>
          <li>Close unnecessary apps to free bandwidth</li>
        </ul>
      </>
    ),
  },
  {
    slug: "browser-and-video",
    categorySlug: "troubleshooting",
    title: "Browser and Video",
    description: "Browser compatibility, camera, and screen sharing issues",
    audience: "both",
    order: 2,
    content: () => (
      <>
        <h2>Browser Compatibility</h2>
        <p>
          <strong>Google Chrome (desktop)</strong> is recommended for full voice, video, code editor, and whiteboard support. Microsoft Edge, Firefox and Safari are also supported on desktop.
        </p>
        <ul>
          <li><strong>In-app browsers</strong> (LinkedIn, WhatsApp, Instagram, Facebook and similar) can block the camera and microphone. Use <strong>Copy link</strong> on the warning and open the link in Chrome or Safari.</li>
          <li><strong>This interview needs a computer</strong> — the interview requires screen capture that your browser or device cannot provide. Open the link on a laptop or desktop.</li>
          <li><strong>Mobile browsers</strong> — phones and tablets run in <strong>Mobile Browser Mode</strong> without screen capture. Staying on the page matters: leaving the app, splitting the screen or the OS pausing the camera counts as a violation, and the third one ends the interview.</li>
        </ul>

        <DocCallout variant="info">
          Keep your browser up to date. Older versions may lack WebRTC and audio API fixes that ResilienceSoft Interview AI depends on.
        </DocCallout>

        <hr />

        <h2>Camera and Screen Sharing</h2>
        <h3>Camera Not Working</h3>
        <ol>
          <li>Check that the browser has camera permission (address bar icon or site settings)</li>
          <li>Make sure no other app is using the camera exclusively</li>
          <li>Try selecting a different camera device if you have multiple</li>
        </ol>

        <h3>Screen Sharing</h3>
        <p>
          When prompted, you must choose <strong>Entire Screen</strong>. A single window or tab is rejected. If you stop sharing during the interview, it is paused behind a <strong>Screen sharing stopped</strong> prompt until you share again. If the picker doesn&apos;t appear, click anywhere on the page first and retry.
        </p>

        <h3>Common Errors</h3>
        <ul>
          <li><strong>Permission denied</strong> — reset camera/screen permissions in browser settings</li>
          <li><strong>Black screen</strong> — ensure the camera is uncovered and the correct device is selected</li>
          <li><strong>Screen share not starting</strong> — close and retry; a page refresh may be needed</li>
        </ul>
      </>
    ),
  },
];
