import type { DocArticle } from "./types";
import { DocCallout } from "@/components/docs/doc-callout";
import { DocImage } from "@/components/docs/doc-image";

export const teamsOrganizationsArticles: DocArticle[] = [
  {
    slug: "organizations-members-and-roles",
    categorySlug: "teams-organizations",
    title: "Organizations, Projects, and Members",
    description: "Organizations, projects, inviting team members, and the organization picker",
    audience: "creators",
    order: 1,
    content: () => (
      <>
        <h2>Organizations</h2>
        <p>
          An organization is the top-level account that owns all interviews, batches, questions, sessions and AI keys. When you sign up, ResilienceSoft Interview AI asks you to <strong>Name your organization</strong>. You can create more (for example one per company) from <strong>Organizations &gt; New Organization</strong>.
        </p>

        <h3>Choosing an Organization After Login</h3>
        <p>
          Every fresh login shows <strong>Choose an organization</strong>. Your last-used organization is highlighted, and each card shows the number of members, projects and interviews. Click a card to continue to the dashboard. With more than four organizations a search box appears. You can switch at any time from <strong>Organizations</strong> in the sidebar.
        </p>

        <h3>Pending Invites</h3>
        <p>
          Invitations to other organizations appear under <strong>Pending invites</strong> on the Organizations page. Choose <strong>Accept</strong> or <strong>Decline</strong>.
        </p>

        <h2>Projects</h2>
        <p>
          Each organization can have multiple <strong>projects</strong>. A project groups interviews, batches, sessions and questions under a common scope, such as a department, role family, or hiring wave. Create one with <strong>New project</strong> and switch projects from the breadcrumb at the top of the sidebar. A <strong>Default</strong> project is created with each new organization.
        </p>

        <DocCallout variant="tip" title="Example">
          Organization &quot;Acme Corp&quot; might have projects &quot;Engineering Q1&quot; and &quot;Product Internships.&quot;
        </DocCallout>

        <h3>Project Settings</h3>
        <p>
          <strong>Project Settings &gt; General</strong> edits the project name, description and <strong>Contact number (WhatsApp)</strong>. The contact number is required to send WhatsApp follow-ups to candidates who leave an interview. You can also <strong>Delete Project</strong> from the Danger Zone.
        </p>

        <hr />

        <h2>Organization Members</h2>
        <p>
          Go to <strong>Organizations &gt; Settings &gt; Members</strong> to see who has access.
        </p>
        <DocImage src="/images/docs/org-members.webp" alt="Organization Members page with member table and invite option" />
        <p>
          Enter the person&apos;s email address and choose a role. If they don&apos;t have an account yet, they receive an invitation link that stays valid for 14 days (if email is not configured you can copy the link). Pending invitations are listed under <strong>Waiting to join</strong>. Change a member&apos;s role or remove them from the same table. The last Owner cannot be removed, and Admins cannot change Owners or other Admins.
        </p>

        <h3>Project Members</h3>
        <p>
          <strong>Project Settings &gt; Members</strong> controls who can see a single project. By default everyone in the organization can access every project. The first time you add, edit or remove a project member, access becomes restricted to the people listed (Owners always keep access). A project role can raise a person&apos;s permissions inside that project.
        </p>

        <h3>Leaving, Exporting and Closing</h3>
        <ul>
          <li><strong>Leave Organization</strong> is available to members who are not Owners or Admins.</li>
          <li><strong>Organization &gt; Settings &gt; Export data</strong> downloads a JSON export (requires the data export permission).</li>
          <li><strong>Close organization</strong> is available to Owners only.</li>
        </ul>
      </>
    ),
  },
  {
    slug: "access-and-permissions",
    categorySlug: "teams-organizations",
    title: "Access and Permissions",
    description: "Roles, permission presets, and per-member overrides managed by the organization owner",
    audience: "creators",
    order: 2,
    content: () => (
      <>
        <p>
          Every member has a <strong>role</strong>. The organization Owner can fine-tune what each role, and each individual, may do on <strong>Project Settings &gt; Access</strong>. Members who are not owners see a read-only <strong>Your access</strong> view.
        </p>

        <DocImage src="/images/docs/access.webp" alt="Access page with permission presets and per-member access" />

        <h2>Roles and Presets</h2>
        <ul>
          <li><strong>Owner</strong> — all 22 permissions. Fixed, cannot be customized.</li>
          <li><strong>Admin</strong> — manages interviews, batches, members and settings.</li>
          <li><strong>Member</strong> — creates and edits interviews and works with candidates.</li>
          <li><strong>Recruiter / Batch operator</strong> — a Member preset that can view, create and edit interviews, use the question bank, view and manage batches, manage candidates and monitor sessions, but cannot make decisions, delete, or change settings.</li>
          <li><strong>Viewer</strong> — read-only: view interviews, batches and sessions.</li>
        </ul>

        <h2>The 22 Permissions</h2>
        <h3>Interviews</h3>
        <ul>
          <li><code>interviews.view</code>, <code>interviews.create</code>, <code>interviews.edit</code>, <code>interviews.edit_any</code>, <code>interviews.delete</code></li>
          <li><code>questions.manage</code></li>
        </ul>
        <h3>Batches and candidates</h3>
        <ul>
          <li><code>batches.view</code>, <code>batches.manage</code>, <code>batches.delete</code></li>
          <li><code>candidates.manage</code>, <code>candidates.delete</code></li>
        </ul>
        <h3>Sessions and decisions</h3>
        <ul>
          <li><code>sessions.view</code>, <code>sessions.delete</code></li>
          <li><code>decisions.manage</code> — approve, reject or put candidates aside</li>
          <li><code>round2.manage</code> — create and run Round 2 interviews</li>
          <li><code>reports.customize</code> — customize the PDF report template</li>
        </ul>
        <h3>Organization</h3>
        <ul>
          <li><code>projects.manage</code>, <code>members.manage</code>, <code>settings.manage</code></li>
          <li><code>ai_keys.manage</code>, <code>data.export</code>, <code>billing.manage</code></li>
        </ul>

        <h2>Customizing Access</h2>
        <ul>
          <li>Open an <strong>Access levels</strong> tab to change what a preset allows for the whole organization, or use <strong>Reset to default</strong>.</li>
          <li>Click <strong>Customize</strong> next to a member to switch their preset or grant and revoke individual permissions. Customized members get a <strong>custom</strong> badge.</li>
        </ul>

        <DocCallout variant="info">
          The AI Assistant respects these permissions. It only offers tools you are allowed to use, and every action that changes data waits for your approval.
        </DocCallout>
      </>
    ),
  },
  {
    slug: "plan-and-usage",
    categorySlug: "teams-organizations",
    title: "Plan, Usage, and System Status",
    description: "Plan limits, usage charts, and service status",
    audience: "creators",
    order: 3,
    content: () => (
      <>
        <h2>Plan and Billing</h2>
        <p>
          <strong>Organization &gt; Settings &gt; Plan &amp; billing</strong> shows your <strong>Current plan</strong> and limits for <strong>People</strong>, <strong>Interviews</strong> and <strong>Projects</strong>. Seats count members plus pending invites. Owners can upgrade, or manage payment methods when online payments are enabled; otherwise your plan is managed by the platform team.
        </p>

        <h2>Usage</h2>
        <p>
          The <strong>Usage</strong> page charts interview templates, session time and people for <strong>This month</strong>, the last 7, 30 or 90 days, with a project filter and expandable <strong>Session History</strong> and <strong>Template History</strong> tables. AI token and cost usage is under <strong>AI Settings &gt; Usage</strong> (see <em>AI Studio and Usage</em>).
        </p>

        <h2>System Status</h2>
        <p>
          <strong>Status</strong> shows whether the platform is <strong>All systems operational</strong>, has <strong>Degraded performance</strong>, or a <strong>Service disruption</strong>, with 30-day uptime, average response time and latency charts per service. It refreshes every minute.
        </p>
      </>
    ),
  },
];
