/**
 * tsx often loads TS modules as CJS (`{ default: { namedExports… } }`).
 * Named destructure then yields undefined — use this when dynamically importing from the agent.
 */
export function exportFrom<T>(mod: Record<string, unknown>, name: string): T {
  const bag = mod.default && typeof mod.default === "object" ? (mod.default as Record<string, unknown>) : mod;
  const v = bag[name] ?? mod[name];
  if (v == null) throw new Error(`Missing export ${name}`);
  return v as T;
}
