import { DocCallout } from "@/components/docs/doc-callout";
import { DocImage } from "@/components/docs/doc-image";
import type { DocArticle } from "./types";

export const aiSettingsArticles: DocArticle[] = [
  {
    slug: "ai-providers-keys-and-failover",
    categorySlug: "ai-settings",
    title: "AI Providers, Keys and Failover",
    description: "Bring your own AI keys, order backups, and mark keys Free or Paid",
    audience: "creators",
    order: 1,
    content: () => (
      <>
        <p>
          ResilienceSoft Interview AI runs on your organization&apos;s own AI keys. Open <strong>Project Settings &gt; AI Settings</strong> (<strong>Providers</strong> tab) to add them. Editing needs the <code>ai_keys.manage</code> permission, which Owners and Admins have by default.
        </p>

        <DocImage src="/images/docs/ai-settings.webp" alt="AI Settings Providers tab with provider key slots and failover order" />

        <h2>Providers</h2>
        <ul>
          <li><strong>Voice and text</strong> — <strong>OpenAI</strong>, <strong>Google Gemini</strong> and <strong>Custom / Local Endpoint</strong> (a public HTTPS OpenAI-compatible URL, with an optional voice model for realtime use)</li>
          <li><strong>Text only</strong> — <strong>Anthropic</strong>, <strong>NVIDIA</strong> and <strong>Groq</strong></li>
        </ul>
        <p>
          Live voice interviews need a voice-capable provider (Gemini Live or OpenAI Realtime). Round 2 speech-to-text can use Gemini, OpenAI, Groq or a custom endpoint.
        </p>

        <h2>Several Keys per Provider</h2>
        <p>
          Add up to five keys per provider: <strong>Primary</strong> and <strong>Backup 1</strong> to <strong>Backup 4</strong>. Drag the handle to change the order. When a key hits a rate limit or error, the next key is tried automatically, then the next provider in <strong>Provider priority</strong>. Use <strong>Test · fetch models</strong> to check a key and list its models.
        </p>

        <h2>Free or Paid</h2>
        <p>
          Mark each key <strong>Free</strong> (the default) or <strong>Paid</strong>. Usage on Free keys is counted in tokens only. Usage on Paid keys is priced in INR using the model catalog, and the badge also changes how past usage is shown. The AI Assistant defaults to a model from a Free key when you have one.
        </p>
        <DocCallout variant="tip" title="Rate limited?">
          A Gemini 429 error means that key&apos;s quota is exhausted. Add backup keys, or add another provider, so interviews and reports fail over instead of stopping.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "ai-studio-and-usage",
    categorySlug: "ai-settings",
    title: "AI Studio and Usage",
    description: "Choose models per feature, preview cost, and track AI spend",
    audience: "creators",
    order: 2,
    content: () => (
      <>
        <h2>AI Studio</h2>
        <p>
          <strong>AI Settings &gt; Studio</strong> lets you choose which provider and model handles each part of the product.
        </p>
        <DocImage src="/images/docs/ai-studio.webp" alt="AI Studio with workload playground and model assignment by feature" />
        <ul>
          <li><strong>Workload playground</strong> — pick a module, provider and model to preview the <strong>estimated cost per run</strong> in ₹ and $. Use <strong>Test &amp; refresh</strong> to check the model.</li>
          <li><strong>Quick-start templates</strong> — one-click presets published by the platform that fill in models and routing.</li>
          <li><strong>Assign models by feature</strong> — build an ordered failover chain (Primary, then Backup 1, 2, and so on, up to 12 hops) for each module. Suggestion chips mark options as <strong>Cheap</strong>, <strong>Balanced</strong> or <strong>Best</strong>.</li>
        </ul>
        <p>Modules you can assign:</p>
        <ul>
          <li>Round 1 voice, Round 1 chat and follow-ups, Round 1 report</li>
          <li>Round 2 live copilot, live scoring and final report</li>
          <li>Transcribe / speech-to-text, resume and CV parsing, question generation</li>
          <li><strong>Advanced · follow-up depth models</strong> for Screening (light), Standard and Heavy / multi-level interviews</li>
        </ul>
        <p>Leave a feature empty to use the platform defaults.</p>

        <h2>Usage</h2>
        <p>
          <strong>AI Settings &gt; Usage</strong> shows <strong>This month</strong>, <strong>7 days</strong> or <strong>30 days</strong>:
        </p>
        <DocImage src="/images/docs/ai-usage.webp" alt="AI usage dashboard with paid cost, tokens, runs and charts" />
        <ul>
          <li>KPIs: <strong>Paid ₹ cost</strong> (input and output), <strong>Tokens</strong> (Paid versus Free), <strong>AI runs</strong> and <strong>Errors</strong></li>
          <li>Charts: <strong>Daily burn</strong>, <strong>Where tokens went</strong>, <strong>What AI is doing</strong> (by workflow) and <strong>Which AI gets used</strong> (by model)</li>
          <li><strong>Latest AI runs</strong> — Owners and Admins also get trace links when tracing is enabled</li>
        </ul>
        <p>
          Cost is shown only for Paid keys. If all of a provider&apos;s keys are Free, its usage appears as tokens without a cost.
        </p>
      </>
    ),
  },
];
