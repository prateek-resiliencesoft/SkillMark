import type { DocArticle } from "./types";

export const faqArticles: DocArticle[] = [
  {
    slug: "general",
    categorySlug: "faq",
    title: "General FAQ",
    description: "Common questions about ResilienceSoft Interview AI",
    audience: "both",
    order: 1,
    content: () => (
      <>
        <h2>General Questions</h2>

        <h3>What AI providers do I need?</h3>
        <p>
          ResilienceSoft Interview AI uses your organization&apos;s own AI keys (bring your own key). Add keys for OpenAI, Google Gemini, Groq, Anthropic, NVIDIA or a custom OpenAI-compatible endpoint under <strong>Project Settings &gt; AI Settings</strong>. Live voice interviews need a voice-capable provider (Gemini Live or OpenAI Realtime). You can add up to five keys per provider for automatic failover. See <em>AI Providers, Keys and Failover</em>.
        </p>

        <h3>What languages are supported?</h3>
        <p>
          When creating an interview you can choose <strong>English</strong>, <strong>Hindi</strong> (Roman-script Hinglish), or <strong>Multi-language (Hindi + English)</strong>. The AI conducts the session and evaluates responses in the selected language.
        </p>

        <h3>What is the maximum interview duration?</h3>
        <p>
          Interviews generated in a batch can be 5 to 120 minutes. You can set any duration when designing an interview, or leave it empty for no limit. Round 2 live interviews can be 10 to 240 minutes.
        </p>

        <h3>What browsers and devices are supported?</h3>
        <p>
          Candidates can use Chrome, Edge, Firefox or Safari on a desktop or laptop; Chrome is recommended. Phones and tablets can take interviews in <strong>Mobile Browser Mode</strong> without screen capture. In-app browsers (LinkedIn, WhatsApp and similar) may block the camera or microphone; candidates should use <strong>Copy link</strong> and open the link in a regular browser.
        </p>

        <h3>What does a candidate have to do before an interview?</h3>
        <p>
          Capture a clear photo, pass the speaker and microphone test, and share their entire screen (desktop). These checks are mandatory for every interview, even when Anti-Cheating Mode is off.
        </p>

        <h3>What happens if a candidate is disqualified?</h3>
        <p>
          With Anti-Cheating Mode on, the fourth violation (tab switch, focus loss, looking away, extra screen, paste, and so on) ends the interview and marks the session <strong>Disqualified</strong>. On mobile the third focus violation does. See <em>Anti-Cheating Mode</em>.
        </p>

        <h3>What happens if I lose connection during an interview?</h3>
        <p>
          Answers are saved as you go. For personal invite links, a connection lost for about 20 seconds ends the attempt, and the candidate can <strong>Start the interview again</strong> as a fresh attempt unless the interview is completed, disqualified or the link expired. You can also send a new link from the batch or Sessions page.
        </p>

        <h3>Can the AI Assistant answer questions about the product?</h3>
        <p>
          Yes. Press <code>Ctrl/Cmd + /</code> (or click <strong>Ask AI</strong>) and ask. The assistant searches these docs and the API reference, and cites the pages it used. See <em>Using the AI Assistant</em>.
        </p>

        <h3>Is my data secure?</h3>
        <p>
          Yes. Data is encrypted in transit and at rest, access is checked per organization, project and permission, and passwords are hashed. Third-party API keys are stored encrypted. See the <a href="/privacy">Privacy Policy</a> and <a href="/security">Security</a> pages.
        </p>

        <h3>How long is my data retained?</h3>
        <p>
          Interview data is kept until you delete it. You can delete a batch, a session or a candidate&apos;s media, and organization owners can export organization data (<strong>Organization &gt; Settings &gt; Export data</strong>) or close the organization. Put-aside candidates&apos; media is cleared automatically after 15 days.
        </p>
      </>
    ),
  },
];
