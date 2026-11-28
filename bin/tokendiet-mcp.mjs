#!/usr/bin/env node
import { SERVER_VERSION, TOOLS, executeTool, startStdioServer } from '../src/mcpServer.mjs';
import { runGitHubAction } from './github-action.mjs';

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(
    [
      `tokendiet-mcp v${SERVER_VERSION} — Open-Core MCP Server & CLI for AI Agent Token & Cache FinOps`,
      '',
      'Usage:',
      '  tokendiet-mcp                                               Start MCP stdio server (NDJSON + Content-Length)',
      '  tokendiet-mcp --list                                        List available MCP tools & JSON schemas',
      '  tokendiet-mcp --cli <tool> [json-args]                      Invoke one MCP tool directly and print JSON',
      '  tokendiet-mcp --audit [--workspace <dir>] [--max-baseline-tokens <n>] [--json]',
      '                                                              Audit repository CLAUDE.md/AGENTS.md/.mcp.json',
      '  tokendiet-mcp --version                                     Print version',
    ].join('\n')
  );
  process.exit(0);
}

if (args.includes('--version') || args.includes('-v')) {
  console.log(SERVER_VERSION);
  process.exit(0);
}

if (args.includes('--list')) {
  console.log(JSON.stringify(TOOLS, null, 2));
  process.exit(0);
}

if (args.includes('--audit')) {
  const filtered = args.filter((a) => a !== '--audit');
  const code = runGitHubAction({ argv: filtered });
  process.exit(code);
}

const cliIdx = args.indexOf('--cli');
if (cliIdx !== -1) {
  const toolName = args[cliIdx + 1];
  const rawJson = args[cliIdx + 2] || '{}';
  if (!toolName) {
    console.error('Missing tool name after --cli');
    process.exit(1);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    console.error(`Invalid JSON arguments: ${err.message}`);
    process.exit(1);
  }
  executeTool(toolName, parsed)
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error(err?.message || String(err));
      process.exit(1);
    });
} else {
  startStdioServer();
}
