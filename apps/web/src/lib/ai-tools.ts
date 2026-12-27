/**
 * The AI tools the Studio explains, with the steps of each. The steps follow what each maker publishes; which of them were
 * tried with a Studio is in docs/api-and-mcp.md. A tool that is missing here can connect too: see "other".
 */
export type ToolStep = {
  text: string;
  /** The page of the tool where the step happens. */
  open?: { href: string; label: string };
  /** Shows the tool's own line, with the address and the code in it. */
  line?: true;
  /** A command that is the same for everybody. */
  command?: { label: string; value: string };
  note?: string;
  /** What to do when the step fails because of an older entry. */
  retry?: { ask: string; text: string; label: string; value: string };
};

export type AiTool = {
  id: string;
  name: string;
  /** Where the connection comes from: this decides whether a Studio without a public address can be reached. */
  from: "computer" | "servers" | "either";
  /** What a person copies, and how many rows it takes. */
  kind: "command" | "address" | "message" | "entry";
  line: (address: string) => string;
  rows: number;
  steps: readonly ToolStep[];
};

const asAddress = { kind: "address", line: (address: string) => address, rows: 1 } as const;
const asCommand = (line: (address: string) => string) => ({ kind: "command", line, rows: 2 }) as const;

export const AI_TOOLS = [
  {
    id: "claude-code",
    name: "Claude Code",
    from: "computer",
    ...asCommand((address) => `claude mcp add --transport http pressizo ${address}`),
    steps: [
      {
        text: "Run this in a terminal:",
        line: true,
        retry: {
          ask: "Claude Code says that pressizo exists already",
          text: "Run this first. It removes the old entry on this computer. Then run the line above again:",
          label: "Command that removes the old entry",
          value: "claude mcp remove pressizo",
        },
      },
      { text: "In Claude Code, type /mcp, choose pressizo and sign in to the Studio." },
    ],
  },
  {
    id: "claude",
    name: "Claude apps",
    from: "servers",
    ...asAddress,
    steps: [
      {
        text: "In Claude's settings, open Connectors, add a custom connector and paste this address:",
        line: true,
        note: "On a Team or Enterprise plan, an Owner of that Claude organization adds it first, in its organization settings.",
      },
      { text: "Choose Connect and sign in to the Studio." },
    ],
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    from: "servers",
    ...asAddress,
    steps: [
      {
        text: "Open Plugins in ChatGPT on the web, choose the plus button, then Add custom MCP server.",
        open: { href: "https://chatgpt.com/plugins", label: "Open Plugins in ChatGPT" },
        note: "In a company workspace, an administrator may have to allow this first.",
      },
      { text: "Enter Pressizo as the name and paste this as the Server URL:", line: true },
      { text: "Choose OAuth as the authentication, confirm the notice and choose Create as a plugin." },
      { text: "Install the plugin and sign in to the Studio. In a chat, type @ and choose Pressizo." },
    ],
  },
  {
    id: "codex",
    name: "Codex",
    from: "computer",
    ...asCommand((address) => `codex mcp add pressizo --url ${address}`),
    steps: [
      { text: "Run this in a terminal:", line: true },
      {
        text: "Codex opens the browser. Sign in to the Studio there.",
        note: "The Codex extension for editors uses the same entry.",
        retry: {
          ask: "The browser did not open",
          text: "Run this to sign in:",
          label: "Command to sign in",
          value: "codex mcp login pressizo",
        },
      },
    ],
  },
  {
    id: "grok",
    name: "Grok",
    from: "servers",
    ...asAddress,
    steps: [
      {
        text: "Open Connectors in Grok, choose New Connector, then Custom.",
        open: { href: "https://grok.com/connectors", label: "Open Connectors in Grok" },
        note: "On a Business or Enterprise plan, an administrator of the team adds it first.",
      },
      { text: "Paste this address:", line: true },
      { text: "Sign in to the Studio when Grok asks." },
    ],
  },
  {
    id: "grok-build",
    name: "Grok Build",
    from: "computer",
    ...asCommand((address) => `grok mcp add --transport http pressizo ${address}`),
    steps: [
      { text: "Run this in a terminal:", line: true },
      {
        text: "Then run this and sign in to the Studio in the browser:",
        command: { label: "Command to sign in", value: "grok mcp login pressizo" },
      },
    ],
  },
  {
    id: "muse",
    name: "Muse",
    from: "servers",
    kind: "message",
    line: (address) => `Help me connect the Pressizo MCP server at ${address} using OAuth 2.0`,
    rows: 2,
    steps: [
      {
        text: "Send this to Muse in a chat, on the web or in the app:",
        line: true,
        open: { href: "https://muse.ai", label: "Open Muse" },
      },
      { text: "Sign in to the Studio when Muse asks." },
    ],
  },
  {
    id: "antigravity",
    name: "Antigravity",
    from: "computer",
    ...asAddress,
    steps: [
      { text: "In Antigravity, open Plugins, Installed, MCP Servers. Choose Add MCP Server, then Custom." },
      { text: "Paste this as the Server URL and continue:", line: true },
      { text: "Leave the OAuth client on Automatic, choose Add, then Authenticate." },
      { text: "Sign in to the Studio, copy the code you get back into Antigravity and submit it." },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    from: "computer",
    kind: "entry",
    line: (address) => JSON.stringify({ mcpServers: { pressizo: { url: address } } }, null, 2),
    rows: 7,
    steps: [
      {
        text: "Put this in the file ~/.cursor/mcp.json:",
        line: true,
        note: "If the file lists other servers already, add only the pressizo part to them.",
      },
      { text: "Sign in to the Studio when Cursor asks." },
    ],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    from: "computer",
    ...asCommand((address) => `gemini mcp add --scope user --transport http pressizo ${address}`),
    steps: [
      { text: "Run this in a terminal:", line: true },
      {
        text: "Start Gemini CLI, enter this and sign in to the Studio in the browser:",
        command: { label: "Command to sign in", value: "/mcp auth pressizo" },
      },
    ],
  },
  {
    id: "manus",
    name: "Manus",
    from: "servers",
    ...asAddress,
    steps: [
      { text: "In the settings of Manus, open Connectors, choose Create, then Custom MCP." },
      {
        text: "Enter Pressizo as the name, choose HTTP as the transport, paste this as the Server URL and save:",
        line: true,
      },
      { text: "Sign in to the Studio when Manus asks, the first time it uses the connection." },
    ],
  },
  {
    id: "notion",
    name: "Notion agents",
    from: "servers",
    ...asAddress,
    steps: [
      { text: "In the settings of Notion, open Connections, then Manage, and turn on Custom MCP servers." },
      { text: "Open the settings of a custom agent, choose Add connection, then Add custom MCP." },
      { text: "Enter Pressizo as the name, choose OAuth and paste this as the Server URL:", line: true },
      { text: "Choose Connect and sign in to the Studio." },
    ],
  },
  {
    id: "perplexity",
    name: "Perplexity",
    from: "servers",
    ...asAddress,
    steps: [
      {
        text: "In Perplexity, open Plugins, choose Add custom, Add MCP connector, then Remote.",
        note: "In an organization, an administrator may have to allow this first.",
      },
      { text: "Enter Pressizo as the name and paste this as the MCP server URL:", line: true },
      {
        text: "Under Advanced, choose OAuth and Streamable HTTP. Confirm the notice and choose Add as plugin.",
      },
      { text: "Choose Connect and sign in to the Studio." },
    ],
  },
  {
    id: "raycast",
    name: "Raycast",
    from: "computer",
    ...asAddress,
    steps: [
      { text: "In Raycast, search for Install MCP Server and open it.", note: "This needs Raycast Pro." },
      {
        text: "Enter Pressizo as the name, choose HTTP as the transport, paste this as the URL and install it:",
        line: true,
      },
      { text: "Sign in to the Studio when Raycast asks." },
    ],
  },
  {
    id: "vs-code",
    name: "VS Code",
    from: "computer",
    ...asAddress,
    steps: [
      { text: "Open the Command Palette, run MCP: Add Server and choose HTTP." },
      { text: "Paste this address and enter pressizo as the name:", line: true },
      { text: "Trust the server and sign in to the Studio when VS Code asks." },
    ],
  },
  {
    id: "other",
    name: "Another tool",
    from: "either",
    ...asAddress,
    steps: [
      {
        text: "Look for MCP servers, connectors or plugins in the tool's settings and add this address:",
        line: true,
      },
      {
        text: "If the tool asks, the transport is Streamable HTTP and the authentication is OAuth. Leave the client ID and secret empty.",
      },
      { text: "Sign in to the Studio when the tool asks." },
    ],
  },
] as const satisfies readonly AiTool[];

export type AiToolId = (typeof AI_TOOLS)[number]["id"];

export const toolById = (id: string): AiTool => AI_TOOLS.find((tool) => tool.id === id) ?? AI_TOOLS[0];
