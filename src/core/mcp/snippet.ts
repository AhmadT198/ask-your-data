// What the "Connect via MCP" page shows. Claude Desktop's config file can't reach a remote server by itself,
// so it starts the small mcp-remote bridge. The token goes in an environment variable: a space inside an
// argument ("Bearer x") breaks on Windows.
export const MCP_REMOTE = "mcp-remote@0.17.2"; // pinned: this is the version tested in tests/mcp.test.ts and by hand

export function desktopConfig(endpoint: string, token: string, name = "ask-your-data"): string {
  const args = ["-y", MCP_REMOTE, endpoint, "--header", "Authorization:${AUTH_HEADER}"];
  if (endpoint.startsWith("http://")) args.push("--allow-http"); // local development only
  return JSON.stringify({ mcpServers: { [name]: { command: "npx", args, env: { AUTH_HEADER: `Bearer ${token}` } } } }, null, 2);
}
