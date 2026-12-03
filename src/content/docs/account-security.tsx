import { DocImage } from "@/components/docs/doc-image";
import type { DocArticle } from "./types";

export const accountSecurityArticles: DocArticle[] = [
  {
    slug: "account-and-security",
    categorySlug: "account-security",
    title: "Account and Security",
    description: "Profile settings, password management, and data privacy",
    audience: "both",
    order: 1,
    content: () => (
      <>
        <h2>Account Settings</h2>
        <p>Open <strong>Account Settings</strong> from the account menu (or go to <code>/account</code>) to manage:</p>
        <ul>
          <li><strong>Language</strong> — switch the app language</li>
          <li><strong>Email</strong> — shown for reference and used to sign in (read-only)</li>
          <li><strong>Display Name</strong> — shown in the dashboard and to your teammates</li>
          <li><strong>WhatsApp number</strong> — in international format; a 10-digit Indian number is prefixed with +91 automatically</li>
        </ul>

        <DocImage src="/images/docs/account-settings.webp" alt="Account Settings page showing email, display name, password, and delete account sections" />

        <hr />

        <h2>Password Management</h2>
        <p>
          Go to <strong>Account Settings</strong>, open <strong>Change Password</strong>, and enter a new password of at least 8 characters. Use a strong password with a mix of letters, numbers, and symbols.
        </p>

        <hr />

        <h2>Deleting Your Account</h2>
        <p>
          <strong>Delete your account</strong> at the bottom of Account Settings permanently removes your account. This cannot be undone.
        </p>

        <hr />

        <h2>Data Privacy and Security</h2>
        <ul>
          <li><strong>Encryption</strong> — data is encrypted in transit (TLS) and at rest. Passwords are hashed and third-party API keys are stored encrypted.</li>
          <li><strong>Access control</strong> — organization roles, permission presets and project membership decide who can see and change data. See <em>Access and Permissions</em>.</li>
          <li><strong>Audit trail</strong> — administrative actions are recorded.</li>
          <li><strong>Your data</strong> — organization owners can export organization data and close the organization from <strong>Organization &gt; Settings</strong>.</li>
        </ul>
        <p>
          Learn more: <a href="/privacy">Privacy Policy</a> · <a href="/security">Security</a> · <a href="/cookies">Cookie Policy</a>
        </p>
      </>
    ),
  },
];
