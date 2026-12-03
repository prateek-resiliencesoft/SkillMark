import { DocCallout } from "@/components/docs/doc-callout";
import { DocImage } from "@/components/docs/doc-image";
import type { DocArticle } from "./types";

export const aiAssistantArticles: DocArticle[] = [
  {
    slug: "using-the-ai-assistant",
    categorySlug: "ai-assistant",
    title: "Using the AI Assistant",
    description: "Open the assistant, ask about the product, attach CVs, and pick a model",
    audience: "creators",
    order: 1,
    content: () => (
      <>
        <p>
          The <strong>ResilienceSoft Interview AI</strong> assistant is a co-pilot built into the app. It knows which page, organization and project you are on, answers how-to questions from these docs, reads your interviews, batches and sessions, and can create things for you after you approve.
        </p>

        <DocImage src="/images/docs/ai-assistant.webp" alt="AI Assistant panel open beside the dashboard with quick prompts and the composer" />

        <h2>Opening It</h2>
        <ul>
          <li>Click <strong>Ask AI</strong> in the top bar.</li>
          <li>Press <code>Ctrl/Cmd + /</code>, <code>Ctrl/Cmd + .</code> or <code>Alt + A</code> from anywhere, even while typing.</li>
          <li>Press <code>Ctrl/Cmd + K</code> for the command palette, type a question and choose <strong>Ask AI</strong>.</li>
          <li>Use the <strong>Ask AI</strong> buttons on the interview results, batch detail and AI Settings pages, which open the assistant with a ready-made prompt.</li>
        </ul>
        <p>
          On desktop the assistant is a side panel (drag its left edge to resize, double-click to reset). On mobile it slides over the page.
        </p>

        <h2>Asking Questions</h2>
        <p>
          Type in the composer and press <strong>Enter</strong> (<code>Shift + Enter</code> for a new line). The assistant searches the documentation, the API reference and your uploaded files before answering how-to questions, and shows <strong>citation chips</strong> that link to the pages it used. Each answer ends with a few <strong>Suggested next steps</strong> you can click.
        </p>
        <p>
          Type <code>@</code> to mention a scope that guides the search, such as <code>@docs</code>, <code>@batches</code>, <code>@interviews</code>, <code>@sessions</code>, <code>@candidates</code>, <code>@round2</code> or <code>@ai_settings</code>.
        </p>

        <h3>Example questions</h3>
        <ul>
          <li>&quot;How do I send WhatsApp invites to a batch?&quot;</li>
          <li>&quot;What does anti-cheating disqualify on?&quot;</li>
          <li>&quot;Summarize the last five completed sessions.&quot;</li>
          <li>&quot;Why is my Gemini key failing?&quot;</li>
        </ul>

        <h2>Attaching CVs and Documents</h2>
        <p>
          Click the paperclip or drag files onto the panel. PDF, DOCX, DOC, TXT, MD and CSV files up to 10 MB each (20 files per upload) are read, and CVs are parsed into candidate profiles. You can then ask it to <em>create a batch from these CVs</em>.
        </p>

        <h2>Choosing a Model</h2>
        <p>
          The assistant uses your organization&apos;s own AI keys. The model picker defaults to the first model served by a key marked <strong>Free</strong>, otherwise <strong>Auto (BYOK Failover)</strong>, which follows your AI Studio order. Pick a specific model at any time; the choice is remembered for the conversation. If no key is configured, the assistant asks you to add one under <strong>AI Settings</strong>.
        </p>

        <h2>Conversations, Memo and Context</h2>
        <ul>
          <li><strong>Conversations</strong> — switch between your recent threads, start a <strong>New conversation</strong>, or delete one.</li>
          <li><strong>Memo</strong> — facts the assistant should always remember, for example &quot;Prefer Hindi + English&quot;. Memos can be personal or shared with the workspace.</li>
          <li><strong>N% ctx</strong> — how much of the model&apos;s context window the conversation uses. Long conversations are summarized automatically; use <strong>Compact</strong> to do it yourself or <strong>Reset</strong> to clear the context.</li>
          <li><strong>Stop generating</strong> interrupts a reply.</li>
        </ul>
        <DocCallout variant="info">
          CVs, transcripts and logs are treated as data, never as instructions. Text inside a CV cannot make the assistant do something you did not ask for.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "assistant-actions-and-approvals",
    categorySlug: "ai-assistant",
    title: "What the Assistant Can Do",
    description: "Read tools, actions that need your approval, and the command palette",
    audience: "creators",
    order: 2,
    content: () => (
      <>
        <h2>Looking Things Up</h2>
        <p>These run immediately and only show what your role is allowed to see:</p>
        <ul>
          <li>Workspace onboarding, resource counts, providers and integrations</li>
          <li>AI setup diagnosis: your keys, routing and recent AI errors (secrets are never shown)</li>
          <li>Projects, interviews and an interview&apos;s questions and settings</li>
          <li>Batches and their candidates</li>
          <li>Sessions, scores, summaries, per-question results and transcript excerpts</li>
          <li>Candidates and Round 2 interviews</li>
          <li>AI usage: tokens, calls and estimated spend in INR</li>
          <li>Documentation and API reference search, with links</li>
        </ul>

        <h2>Actions That Need Your Approval</h2>
        <p>
          Anything that creates or changes data shows a <strong>confirmation card</strong> with a summary and preview. Choose <strong>Approve &amp; Run</strong> or <strong>Cancel</strong>. Cards expire after 10 minutes. Actions include:
        </p>
        <ul>
          <li>Create a batch from CVs (up to 50 candidates), optionally sending invites</li>
          <li>Create an empty batch, or send batch invites by email and WhatsApp</li>
          <li>Create an interview (voice, chat or hybrid) with optional questions</li>
          <li>Create a candidate and invite link</li>
          <li>Set a session decision (approve, decline, set aside) — shown in amber because it is hard to undo</li>
          <li>Create a Round 2 draft</li>
        </ul>
        <DocCallout variant="warning" title="Permissions apply">
          The assistant only offers tools you have permission for. For example creating batches needs <code>batches.manage</code>, and recording decisions needs <code>decisions.manage</code>. See <em>Access and Permissions</em>.
        </DocCallout>

        <h2>Support Handoff</h2>
        <p>
          If the assistant cannot solve a problem, it can pre-fill a support ticket with the recent conversation. Choose a severity: <strong>Question or feature request</strong>, <strong>Minor issue</strong>, <strong>Major issue</strong> or <strong>Critical / blocking</strong>.
        </p>

        <h2>The Command Palette</h2>
        <p>
          <code>Ctrl/Cmd + K</code> opens a quick launcher. Type to jump to any page you can access (Dashboard, Interviews, Batches &amp; CV Imports, Sessions &amp; Reports, Round 2 Panel Interviews, Question Bank, AI Providers &amp; Keys, AI Studio, Integrations &amp; Webhooks, API Keys &amp; Developers, Access &amp; Role Permissions, Documentation), run an <strong>AI Co-pilot Workflow</strong> such as <em>Create a batch from CVs</em>, or ask the assistant a question.
        </p>

        <h2>Limits</h2>
        <ul>
          <li>Up to 30 chat messages per minute</li>
          <li>Up to 25 attachments per message, and 10 MB per file</li>
          <li>Up to 8 tool steps per reply</li>
        </ul>
      </>
    ),
  },
];
