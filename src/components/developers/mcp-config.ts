/** Copy-paste MCP client configs. Always uses a placeholder, never a real key. */
export const MCP_KEY_PLACEHOLDER = "rsi_live_YOUR_KEY";

export function mcpConfigs(serverUrl: string) {
  const header = `Bearer ${MCP_KEY_PLACEHOLDER}`;
  const name = "resiliencesoft-interview-ai";
  const cursor = JSON.stringify(
    {
      mcpServers: {
        [name]: {
          url: serverUrl,
          headers: { Authorization: header },
        },
      },
    },
    null,
    2,
  );
  const vscode = JSON.stringify(
    {
      servers: {
        [name]: {
          type: "http",
          url: serverUrl,
          headers: { Authorization: header },
        },
      },
    },
    null,
    2,
  );
  // Claude Desktop / Antigravity / other stdio-only clients → mcp-remote bridge.
  const claude = JSON.stringify(
    {
      mcpServers: {
        [name]: {
          command: "npx",
          args: ["-y", "mcp-remote", serverUrl, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: header },
        },
      },
    },
    null,
    2,
  );
  const windsurf = JSON.stringify(
    {
      mcpServers: {
        [name]: {
          serverUrl,
          headers: { Authorization: header },
        },
      },
    },
    null,
    2,
  );
  const claudeCode = `claude mcp add --transport http ${name} ${serverUrl} --header "Authorization: ${header}"`;
  const inspector = `npx @modelcontextprotocol/inspector --cli ${serverUrl} --transport http --header "Authorization: ${header}" --method tools/list`;
  const curlInit = `curl -X POST "${serverUrl}" \\\n  -H "Authorization: ${header}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
  const chatgptUrl = `${serverUrl}?key=${MCP_KEY_PLACEHOLDER}`;
  return { cursor, vscode, claude, claudeCode, windsurf, inspector, curlInit, chatgptUrl };
}
