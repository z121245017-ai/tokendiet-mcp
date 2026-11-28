/**
 * tokendiet-mcp — Model Context Protocol (MCP) Stdio Server
 * Zero external dependencies, dual NDJSON + Content-Length stdio framing, non-root Docker ready.
 */

import {
  MODEL_PRICING_TIERS,
  auditMcpSchemaTokens,
  simulateAgentSessionCost,
  findOptimalCompactTurn,
  auditInstructionBloat,
} from './engine.mjs';

export const SERVER_VERSION = '1.0.0';

export const SERVER_INSTRUCTIONS =
  'TokenDiet Open-Core MCP server for auditing MCP JSON Schema token weight, simulating multi-turn O(T^2) prompt-cache TTL cliffs across 9 LLM pricing tiers, computing optimal /compact checkpoints, and catching CLAUDE.md / AGENTS.md / .cursorrules instruction bloat. Start with audit_mcp_schema_tokens or audit_instruction_bloat on workspace configuration files, then run simulate_agent_session_cost and find_optimal_compact_turn to minimize multi-turn spend.';

const MODEL_IDS = Object.keys(MODEL_PRICING_TIERS);

const READ_ONLY_SAFETY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const TOOLS = [
  {
    name: 'audit_mcp_schema_tokens',
    description:
      'Break down MCP tools[] or .mcp.json configuration JSON Schema token weight per server and per tool, compute multi-turn cumulative prefix cost, and flag additionalProperties: true schemas, verbose tool descriptions, and wildcard eager mounts.',
    annotations: {
      title: 'Audit MCP JSON Schema Token Weight & Flags',
      ...READ_ONLY_SAFETY_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      required: ['mcpJson'],
      properties: {
        mcpJson: {
          type: 'string',
          minLength: 2,
          description:
            'JSON string containing an MCP tools[] array, { tools: [...] } payload, or .mcp.json / claude_desktop_config.json { mcpServers: { ... } } configuration.',
        },
        turns: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 30,
          description: 'Session turn count used to compute cumulative prefix token spend (default: 30).',
        },
        modelId: {
          type: 'string',
          enum: MODEL_IDS,
          default: 'claude_sonnet_4_5',
          description: 'Reference LLM pricing tier ID used to calculate uncached, 5m TTL miss, and warm-cache USD cost.',
        },
        verboseDescriptionChars: {
          type: 'integer',
          minimum: 120,
          maximum: 2000,
          default: 320,
          description: 'Character length threshold above which a tool description is flagged as VERBOSE_TOOL_DESCRIPTION.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'simulate_agent_session_cost',
    description:
      'Simulate 1..100 turn O(T^2) coding agent session and monthly token spend across 5m/1h prompt-cache TTLs, pause gaps, and mid-session screenshot cache-bust cliffs across 9 published LLM pricing tiers.',
    annotations: {
      title: 'Simulate Multi-Turn Agent Session & Cache Cliff Cost',
      ...READ_ONLY_SAFETY_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        modelId: {
          type: 'string',
          enum: MODEL_IDS,
          default: 'claude_sonnet_4_5',
          description: 'Reference LLM pricing tier ID (comparing baseline vs pruned/warm-cache trajectories across all 9 models).',
        },
        turns: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 32,
          description: 'Number of turns per coding session (1..100).',
        },
        sessionsPerMonth: {
          type: 'integer',
          minimum: 1,
          maximum: 5000,
          default: 20,
          description: 'Monthly coding session count used for monthly USD/CNY budget projections.',
        },
        systemRulesTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 500000,
          default: 6800,
          description: 'Baseline static instruction tokens per turn (CLAUDE.md, AGENTS.md, .cursorrules).',
        },
        mcpSchemaTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 500000,
          default: 25000,
          description: 'Baseline eager MCP JSON Schema tokens injected on every turn.',
        },
        prunedRulesTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 500000,
          description: 'Optional target rules token count after deduplication and moving code blocks to on-demand docs.',
        },
        prunedMcpSchemaTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 500000,
          description: 'Optional target MCP schema token count after disabling unused eager MCP servers.',
        },
        avgTurnGrowthTokens: {
          type: 'integer',
          minimum: 50,
          maximum: 100000,
          default: 2400,
          description: 'Average new user prompt + tool output context added per turn.',
        },
        avgOutputTokens: {
          type: 'integer',
          minimum: 20,
          maximum: 64000,
          default: 900,
          description: 'Average assistant output tokens generated per turn.',
        },
        cacheTtlMode: {
          type: 'string',
          enum: ['5m', '1h', 'none'],
          default: '5m',
          description: 'Prompt-cache retention window (5m standard ephemeral cache, 1h extended cache, or none).',
        },
        avgTurnGapMinutes: {
          type: 'number',
          minimum: 0.1,
          maximum: 240,
          default: 6.5,
          description: 'Average idle pause between turns in minutes (>5m triggers 5m cache TTL expiration).',
        },
        optimizedGapMinutes: {
          type: 'number',
          minimum: 0.1,
          maximum: 240,
          description: 'Target turn pause in minutes for the optimized trajectory (defaults to <=2.8m warm window).',
        },
        imageInjectionTurn: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          default: 0,
          description: 'Turn number (1..100) where screenshots/images are pasted mid-session (0 = no image cliff).',
        },
        imageTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 100000,
          default: 3500,
          description: 'Token weight of mid-session visual attachments injected at imageInjectionTurn.',
        },
        compactTurn: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Optional explicit /compact turn for the optimized trajectory (auto-computed when omitted).',
        },
        includeTurnLog: {
          type: 'boolean',
          default: false,
          description: 'When true, includes turn-by-turn accounting arrays for both baseline and optimized runs.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'find_optimal_compact_turn',
    description:
      'Scan every candidate /compact checkpoint turn across a multi-turn coding session to compute the exact compaction turn that minimizes total session and monthly token spend.',
    annotations: {
      title: 'Find Cost-Minimizing /compact Checkpoint Turn',
      ...READ_ONLY_SAFETY_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        modelId: {
          type: 'string',
          enum: MODEL_IDS,
          default: 'claude_sonnet_4_5',
          description: 'Reference LLM pricing tier ID.',
        },
        turns: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 34,
          description: 'Total coding session length in turns (1..100).',
        },
        sessionsPerMonth: {
          type: 'integer',
          minimum: 1,
          maximum: 5000,
          default: 20,
          description: 'Monthly session count used to project monthly savings.',
        },
        systemRulesTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 500000,
          default: 6000,
          description: 'Static rules token weight per turn.',
        },
        mcpSchemaTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 500000,
          default: 20000,
          description: 'Eager MCP schema token weight per turn.',
        },
        avgTurnGrowthTokens: {
          type: 'integer',
          minimum: 50,
          maximum: 100000,
          default: 2400,
          description: 'Average context delta added per turn.',
        },
        avgOutputTokens: {
          type: 'integer',
          minimum: 20,
          maximum: 64000,
          default: 900,
          description: 'Average assistant output tokens per turn.',
        },
        cacheTtlMode: {
          type: 'string',
          enum: ['5m', '1h', 'none'],
          default: '5m',
          description: 'Prompt-cache TTL mode (5m, 1h, or none).',
        },
        avgTurnGapMinutes: {
          type: 'number',
          minimum: 0.1,
          maximum: 240,
          default: 3.5,
          description: 'Average minutes elapsed between turns.',
        },
        imageInjectionTurn: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          default: 0,
          description: 'Optional turn where visual screenshots are injected mid-session.',
        },
        imageTokens: {
          type: 'integer',
          minimum: 0,
          maximum: 100000,
          default: 3500,
          description: 'Token count of visual attachments when imageInjectionTurn > 0.',
        },
        compactKeepRatio: {
          type: 'number',
          minimum: 0.08,
          maximum: 0.65,
          default: 0.2,
          description: 'Fraction of accumulated conversation history retained after /compact summarization (default: 0.20).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'audit_instruction_bloat',
    description:
      'Audit CLAUDE.md, AGENTS.md, .cursorrules, .windsurfrules, and optional .mcp.json sections for 30-turn cumulative token cost, embedded code-fence bloat, and cross-file duplicate instructions.',
    annotations: {
      title: 'Audit CLAUDE.md / AGENTS.md / .cursorrules Token Bloat',
      ...READ_ONLY_SAFETY_ANNOTATIONS,
    },
    inputSchema: {
      type: 'object',
      properties: {
        claudeMd: {
          type: 'string',
          description: 'Raw markdown content of CLAUDE.md.',
        },
        agentsMd: {
          type: 'string',
          description: 'Raw markdown content of AGENTS.md.',
        },
        cursorRules: {
          type: 'string',
          description: 'Raw content of .cursorrules.',
        },
        windsurfRules: {
          type: 'string',
          description: 'Raw content of .windsurfrules.',
        },
        mcpJson: {
          type: 'string',
          description: 'Optional .mcp.json string included alongside instruction files for unified static-prefix ranking.',
        },
        files: {
          type: 'array',
          description: 'Optional array of { path, content } objects for custom rule or MCP config files.',
          items: {
            type: 'object',
            required: ['path', 'content'],
            properties: {
              path: {
                type: 'string',
                minLength: 1,
                description: 'Relative file path such as "CLAUDE.md", ".cursor/rules/api.mdc", or ".mcp.json".',
              },
              content: {
                type: 'string',
                description: 'Raw UTF-8 text content of the file.',
              },
            },
            additionalProperties: false,
          },
        },
        turns: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 30,
          description: 'Session turn count used for cumulative section ranking (default: 30).',
        },
        sessionsPerMonth: {
          type: 'integer',
          minimum: 1,
          maximum: 5000,
          default: 20,
          description: 'Monthly session count used for savings projections.',
        },
        modelId: {
          type: 'string',
          enum: MODEL_IDS,
          default: 'claude_sonnet_4_5',
          description: 'Reference LLM pricing tier ID.',
        },
      },
      additionalProperties: false,
    },
  },
];

export const PROMPTS = [
  {
    name: 'audit-agent-workspace-tokens',
    description:
      'Audit a repository CLAUDE.md, AGENTS.md, and .mcp.json for static prefix bloat, cross-file duplicate instructions, and optimal /compact checkpoints.',
    arguments: [
      {
        name: 'claudeMd',
        description: 'Contents of CLAUDE.md or AGENTS.md to audit.',
        required: true,
      },
      {
        name: 'mcpJson',
        description: 'Optional .mcp.json configuration JSON.',
        required: false,
      },
    ],
  },
  {
    name: 'diagnose-cache-ttl-cliff',
    description:
      'Simulate why 5-minute pause gaps and mid-session screenshots inflate multi-turn LLM coding agent bills and recommend an optimal compaction schedule.',
    arguments: [
      {
        name: 'modelId',
        description: 'Model ID such as claude_sonnet_4_5, claude_opus_4_5, or gpt_5.',
        required: false,
      },
    ],
  },
];

export const RESOURCES = [
  {
    uri: 'tokendiet://reference/model-pricing-tiers',
    name: 'Published LLM Prompt-Cache & Token Pricing Reference (9 Tiers)',
    description:
      'Reference pricing table ($ per 1M tokens) covering input, output, warm cache read, 5m cache write, and 1h cache write rates across Anthropic, OpenAI, Google, DeepSeek, and Qwen.',
    mimeType: 'application/json',
  },
  {
    uri: 'tokendiet://guides/github-action-setup',
    name: 'GitHub Action Token Budget Gate Setup (z121245017-ai/tokendiet-mcp@v1)',
    description:
      'Copy-paste .github/workflows YAML for blocking CLAUDE.md / AGENTS.md / .mcp.json static prefix bloat in pull requests.',
    mimeType: 'text/markdown',
  },
];

const RESOURCE_CONTENTS = {
  'tokendiet://reference/model-pricing-tiers': JSON.stringify(MODEL_PRICING_TIERS, null, 2),
  'tokendiet://guides/github-action-setup': [
    '# GitHub Action Setup (`z121245017-ai/tokendiet-mcp@v1`)',
    '',
    '```yaml',
    'name: Agent Token Budget Gate',
    'on: [pull_request, push]',
    'jobs:',
    '  tokendiet-gate:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: z121245017-ai/tokendiet-mcp@v1',
    '        with:',
    "          workspace: '.'",
    "          max-baseline-tokens: '12000'",
    "          fail-on-duplicates: 'true'",
    '```',
  ].join('\n'),
};

export async function executeTool(name, args = {}) {
  const cleanArgs = args && typeof args === 'object' ? args : {};

  if (name === 'audit_mcp_schema_tokens') {
    if (cleanArgs.mcpJson === undefined || cleanArgs.mcpJson === null || String(cleanArgs.mcpJson).trim() === '') {
      throw new Error('Missing required non-empty mcpJson string.');
    }
    const res = auditMcpSchemaTokens(cleanArgs.mcpJson, {
      turns: cleanArgs.turns,
      modelId: cleanArgs.modelId,
      verboseDescriptionChars: cleanArgs.verboseDescriptionChars,
    });
    if (!res.validJson) {
      throw new Error(`Invalid JSON in mcpJson: ${res.error}`);
    }
    return res;
  }

  if (name === 'simulate_agent_session_cost') {
    return simulateAgentSessionCost(cleanArgs);
  }

  if (name === 'find_optimal_compact_turn') {
    return findOptimalCompactTurn(cleanArgs);
  }

  if (name === 'audit_instruction_bloat') {
    const hasAnyInput =
      (typeof cleanArgs.claudeMd === 'string' && cleanArgs.claudeMd.trim().length > 0) ||
      (typeof cleanArgs.agentsMd === 'string' && cleanArgs.agentsMd.trim().length > 0) ||
      (typeof cleanArgs.cursorRules === 'string' && cleanArgs.cursorRules.trim().length > 0) ||
      (typeof cleanArgs.windsurfRules === 'string' && cleanArgs.windsurfRules.trim().length > 0) ||
      (typeof cleanArgs.mcpJson === 'string' && cleanArgs.mcpJson.trim().length > 0) ||
      (Array.isArray(cleanArgs.files) && cleanArgs.files.length > 0);
    if (!hasAnyInput) {
      throw new Error(
        'Provide at least one non-empty instruction or MCP config input (claudeMd, agentsMd, cursorRules, windsurfRules, mcpJson, or files[]).'
      );
    }
    return auditInstructionBloat(cleanArgs);
  }

  throw new Error(`Unknown tool: ${name}`);
}

export function createJsonRpcHandler() {
  return async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || !msg.method) return null;
    const { id, method, params } = msg;

    if (id === undefined || id === null) {
      return null;
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2024-11-05',
            capabilities: { tools: {}, prompts: {}, resources: {} },
            serverInfo: { name: 'tokendiet-mcp', version: SERVER_VERSION },
            instructions: SERVER_INSTRUCTIONS,
          },
        };
      }
      if (method === 'ping' || method === 'logging/setLevel') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      }
      if (method === 'prompts/list') {
        return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };
      }
      if (method === 'prompts/get') {
        const promptName = params?.name;
        const found = PROMPTS.find((p) => p.name === promptName);
        if (!found) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown prompt: ${promptName}` },
          };
        }
        const userText =
          promptName === 'audit-agent-workspace-tokens'
            ? `Run audit_instruction_bloat and audit_mcp_schema_tokens on these workspace files, then compute the optimal /compact turn:\n\nRules:\n${params?.arguments?.claudeMd || '<paste CLAUDE.md / AGENTS.md>'}\n\nMCP:\n${params?.arguments?.mcpJson || '{}'}`
            : `Run simulate_agent_session_cost and find_optimal_compact_turn for model "${params?.arguments?.modelId || 'claude_sonnet_4_5'}" and explain how to eliminate 5m cache TTL misses and eager MCP schema waste.`;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: found.description,
            messages: [{ role: 'user', content: { type: 'text', text: userText } }],
          },
        };
      }
      if (method === 'resources/list') {
        return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
      }
      if (method === 'resources/read') {
        const uri = params?.uri;
        const meta = RESOURCES.find((r) => r.uri === uri);
        if (!meta || !(uri in RESOURCE_CONTENTS)) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown resource URI: ${uri}` },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri: meta.uri,
                mimeType: meta.mimeType,
                text: RESOURCE_CONTENTS[uri],
              },
            ],
          },
        };
      }
      if (method === 'resources/templates/list') {
        return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
      }
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        const output = await executeTool(toolName, toolArgs);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err?.message || String(err) },
      };
    }
  };
}

export function startStdioServer(stdin = process.stdin, stdout = process.stdout) {
  const handle = createJsonRpcHandler();
  let buffer = Buffer.alloc(0);
  let processing = false;

  async function processBuffer() {
    if (processing) return;
    processing = true;
    try {
      while (buffer.length > 0) {
        let trimIdx = 0;
        while (
          trimIdx < buffer.length &&
          (buffer[trimIdx] === 13 || buffer[trimIdx] === 10 || buffer[trimIdx] === 32)
        ) {
          trimIdx += 1;
        }
        if (trimIdx > 0) {
          buffer = buffer.subarray(trimIdx);
          if (buffer.length === 0) return;
        }

        const headPreview = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8');
        if (/^Content-Length:/i.test(headPreview)) {
          const sepIdx = buffer.indexOf('\r\n\r\n');
          if (sepIdx === -1) return;
          const headerText = buffer.subarray(0, sepIdx).toString('utf8');
          const m = headerText.match(/Content-Length:\s*(\d+)/i);
          if (!m) {
            buffer = Buffer.alloc(0);
            return;
          }
          const len = Number(m[1]);
          const bodyStart = sepIdx + 4;
          if (buffer.length < bodyStart + len) return;
          const bodyBuf = buffer.subarray(bodyStart, bodyStart + len);
          buffer = buffer.subarray(bodyStart + len);
          const msg = JSON.parse(bodyBuf.toString('utf8'));
          const reply = await handle(msg);
          if (reply) {
            const payload = Buffer.from(JSON.stringify(reply), 'utf8');
            stdout.write(`Content-Length: ${payload.length}\r\n\r\n`);
            stdout.write(payload);
          }
        } else {
          const nlIdx = buffer.indexOf(10);
          if (nlIdx === -1) return;
          const line = buffer.subarray(0, nlIdx).toString('utf8').trim();
          buffer = buffer.subarray(nlIdx + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          const reply = await handle(msg);
          if (reply) {
            stdout.write(`${JSON.stringify(reply)}\n`);
          }
        }
      }
    } finally {
      processing = false;
    }
  }

  stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    processBuffer().catch((err) => {
      process.stderr.write(`tokendiet-mcp error: ${err?.stack || err}\n`);
    });
  });
}
