-- Organization access control: owner-managed permission presets and per-member overrides.
-- Idempotent: safe to re-run. Defaults keep today's behaviour (nothing customised = role hierarchy).
--   organizations."rolePermissions"            per-org preset customisation, e.g. {"MEMBER": ["interviews.view", ...]}
--                                              ({} = built-in presets; OWNER is never customisable)
--   organization_members."accessPreset"        optional preset replacing the role preset (e.g. 'BATCH_OPERATOR')
--   organization_members."permissionOverrides" per-member {"grant": [...], "revoke": [...]}
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS "rolePermissions" jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_role_permissions_check;
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_role_permissions_check CHECK (jsonb_typeof("rolePermissions") = 'object');

ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS "accessPreset"        text  NULL,
  ADD COLUMN IF NOT EXISTS "permissionOverrides" jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS organization_members_access_preset_check;
ALTER TABLE public.organization_members
  ADD CONSTRAINT organization_members_access_preset_check
  CHECK ("accessPreset" IS NULL OR "accessPreset" IN ('ADMIN', 'MEMBER', 'VIEWER', 'BATCH_OPERATOR'));
ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS organization_members_permission_overrides_check;
ALTER TABLE public.organization_members
  ADD CONSTRAINT organization_members_permission_overrides_check CHECK (jsonb_typeof("permissionOverrides") = 'object');

COMMENT ON COLUMN public.organizations."rolePermissions" IS
  'Owner-customised permission presets per role (see src/lib/org-permissions.ts). Empty = built-in defaults.';
COMMENT ON COLUMN public.organization_members."accessPreset" IS
  'Optional permission preset replacing the role preset (e.g. BATCH_OPERATOR). Set by the owner only.';
COMMENT ON COLUMN public.organization_members."permissionOverrides" IS
  'Per-member {"grant": [...], "revoke": [...]} on top of the preset. Set by the owner only.';

NOTIFY pgrst, 'reload schema';
