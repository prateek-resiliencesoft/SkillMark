import { DocCallout } from "@/components/docs/doc-callout";
import { DocImage } from "@/components/docs/doc-image";
import type { DocArticle } from "./types";

export const integrationsArticles: DocArticle[] = [
  {
    slug: "integrations-overview",
    categorySlug: "integrations",
    title: "Integrations & API Overview",
    description: "Connect ResilienceSoft Interview AI with email, WhatsApp, ATS platforms, webhooks, and AI automation tools",
    audience: "creators",
    order: 1,
    content: () => (
      <>
        <h2>Overview</h2>
        <p>
          ResilienceSoft Interview AI integrates with email and WhatsApp providers for invites, applicant tracking systems (ATS), automation platforms like Zapier and Make, custom backend systems, and external AI agents.
        </p>

        <h3>Available Integration Channels</h3>
        <ul>
          <li>
            <strong>Email providers</strong> — connect <strong>Resend</strong> or <strong>Brevo</strong> to send interview and Round 2 invites.
          </li>
          <li>
            <strong>WhatsApp</strong> — connect <strong>ResilioHub</strong> for invites, completion messages and left-interview reminders.
          </li>
          <li>
            <strong>API Keys</strong> — authenticate REST requests using <code>Bearer rsi_...</code> tokens to ingest candidates and trigger interview sessions.
          </li>
          <li>
            <strong>Interview Forms</strong> — generate shareable applicant application forms connected directly to specific interview pipelines.
          </li>
          <li>
            <strong>Inbound &amp; Outbound Webhooks</strong> — receive real-time HMAC-signed events when candidates are invited or complete their interviews.
          </li>
          <li>
            <strong>Model Context Protocol (MCP)</strong> — connect any AI agent to the full product surface (forms, invites, interviews, sessions, results, search, deep links) via <code>/api/mcp</code>. Start with <code>list_capabilities</code>.
          </li>
        </ul>

        <DocImage src="/images/docs/integrations.webp" alt="Integrations page with email, WhatsApp and webhook channel sections" />
      </>
    ),
  },
  {
    slug: "email-whatsapp-and-webhooks",
    categorySlug: "integrations",
    title: "Email, WhatsApp, and Webhooks",
    description: "Connect Resend, Brevo, ResilioHub and webhooks on the Integrations page",
    audience: "creators",
    order: 2,
    content: () => (
      <>
        <p>
          Open <strong>Integrations</strong> in the sidebar. Each channel is an expandable section, and a <strong>Test connections</strong> console checks your setup.
        </p>

        <h2>Email Providers</h2>
        <ul>
          <li>Connect <strong>Resend</strong> and/or <strong>Brevo</strong>, and choose <strong>Set as default</strong> when both are connected.</li>
          <li>Edit the shared <strong>Email invite template</strong>. Placeholders such as <code>{"{{name}}"}</code> show a live preview.</li>
        </ul>

        <h2>WhatsApp (ResilioHub)</h2>
        <ul>
          <li>Enter your ResilioHub API key and URL.</li>
          <li>Set the <strong>Invite</strong>, <strong>Completion</strong> and <strong>Incomplete-interview reminder</strong> templates.</li>
          <li>Candidates need a phone number with a <code>+</code> country code, and a project contact number must be set under <strong>Project Settings &gt; General</strong> for follow-ups.</li>
        </ul>

        <h2>Webhooks</h2>
        <ul>
          <li><strong>Outbound webhook</strong> — receives <code>candidate.invited</code>, <code>session.started</code> and <code>session.completed</code>, signed with HMAC SHA-256.</li>
          <li><strong>Inbound webhook</strong> — lets another system create candidates. Authenticate with the <code>X-Webhook-Secret</code> header; a cURL example is shown on the page.</li>
        </ul>
        <DocCallout variant="info">
          Sending invites from a batch warns you with <strong>Open Integrations</strong> when a channel is not configured.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "api-keys-forms-and-mcp",
    categorySlug: "integrations",
    title: "API Keys, Interview Forms, and MCP",
    description: "Developer API, hosted application forms and the MCP server",
    audience: "creators",
    order: 3,
    content: () => (
      <>
        <h2>API</h2>
        <p>
          The <strong>API</strong> page in the sidebar (<code>/developers</code>) has four tabs:
        </p>
        <DocImage src="/images/docs/developers.webp" alt="Developers page with API reference, API keys, Connect via MCP and Requests tabs" />
        <ul>
          <li><strong>API reference</strong> — every endpoint with required scope and examples</li>
          <li><strong>API keys</strong> — Owners and Admins create <strong>Live</strong> or <strong>Test</strong> keys (<code>rsi_live_…</code> / <code>rsi_test_…</code>) with scopes, then <strong>Rotate</strong>, <strong>Revoke</strong> or <strong>Delete</strong> them. A key is shown only once when created.</li>
          <li><strong>Connect via MCP</strong> — ready-made config for Cursor, VS Code, Claude, Windsurf and curl</li>
          <li><strong>Requests</strong> — the last 24 hours of API requests</li>
        </ul>

        <h2>Interview Forms</h2>
        <p>
          <strong>Interview Form Integration</strong> creates hosted application forms tied to an interview. Create, duplicate and edit forms, then connect them from <strong>Connect</strong>:
        </p>
        <DocImage src="/images/docs/interview-forms.webp" alt="Interview forms list with create and connect options" />
        <ul>
          <li><strong>REST API</strong> for submitting applications</li>
          <li><strong>Hosted form &amp; embed</strong> at <code>/f/&lt;form id&gt;</code></li>
          <li><strong>Backend / CRM code</strong> samples in Node, Python and PHP</li>
          <li><strong>MCP (AI assistants)</strong> and an <strong>API usage log</strong> of the latest requests</li>
        </ul>

        <h2>MCP</h2>
        <p>
          Connect an AI agent to <code>/api/mcp</code> (Streamable HTTP) with an API key. Start with the <code>list_capabilities</code> tool to discover everything it can do: forms, invites, interviews, sessions, results, search and deep links.
        </p>
      </>
    ),
  },
];
