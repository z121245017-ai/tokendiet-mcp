import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  SERVER_VERSION,
  SERVER_INSTRUCTIONS,
  TOOLS,
  PROMPTS,
  RESOURCES,
  executeTool,
  createJsonRpcHandler,
} from '../src/mcpServer.mjs';
import { MODEL_PRICING_TIERS } from '../src/engine.mjs';
import { runGitHubAction } from '../bin/github-action.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const binPath = path.join(projectRoot, 'bin', 'tokendiet-mcp.mjs');

function runStdioProbe(framing, requests) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binPath], {
      cwd: projectRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let outBuf = Buffer.alloc(0);
    let stderr = '';
    const responses = new Map();
    const expectedIds = requests.filter((r) => r.id !== undefined).map((r) => r.id);

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Stdio probe timed out (${framing}). stderr=${stderr}`));
    }, 4000);

    function tryParse() {
      while (outBuf.length > 0) {
        let trim = 0;
        while (trim < outBuf.length && (outBuf[trim] === 13 || outBuf[trim] === 10 || outBuf[trim] === 32)) {
          trim += 1;
        }
        if (trim > 0) outBuf = outBuf.subarray(trim);
        if (outBuf.length === 0) break;

        if (/^Content-Length:/i.test(outBuf.subarray(0, 32).toString('utf8'))) {
          const sep = outBuf.indexOf('\r\n\r\n');
          if (sep === -1) break;
          const m = outBuf.subarray(0, sep).toString('utf8').match(/Content-Length:\s*(\d+)/i);
          const len = Number(m[1]);
          if (outBuf.length < sep + 4 + len) break;
          const payload = JSON.parse(outBuf.subarray(sep + 4, sep + 4 + len).toString('utf8'));
          outBuf = outBuf.subarray(sep + 4 + len);
          if (payload.id !== undefined) responses.set(payload.id, payload);
        } else {
          const nl = outBuf.indexOf(10);
          if (nl === -1) break;
          const line = outBuf.subarray(0, nl).toString('utf8').trim();
          outBuf = outBuf.subarray(nl + 1);
          if (!line) continue;
          const payload = JSON.parse(line);
          if (payload.id !== undefined) responses.set(payload.id, payload);
        }
      }

      if (expectedIds.every((id) => responses.has(id))) {
        clearTimeout(timer);
        child.stdin.end();
        child.kill('SIGTERM');
        resolve({ responses, stderr });
      }
    }

    child.stdout.on('data', (chunk) => {
      outBuf = Buffer.concat([outBuf, chunk]);
      tryParse();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    for (const req of requests) {
      const json = JSON.stringify(req);
      if (framing === 'content-length') {
        const b = Buffer.from(json, 'utf8');
        child.stdin.write(`Content-Length: ${b.length}\r\n\r\n`);
        child.stdin.write(b);
      } else {
        child.stdin.write(`${json}\n`);
      }
    }
  });
}

test('1. Open-core boundary: repository excludes paid GUI index.html', () => {
  assert.equal(fs.existsSync(path.join(projectRoot, 'index.html')), false);
  assert.equal(SERVER_VERSION, '1.0.0');
  assert.ok(SERVER_INSTRUCTIONS.length >= 40);
});

test('2. All 4 MCP tools enforce strict additionalProperties: false, >=40-char descriptions & boolean safety annotations', () => {
  assert.equal(TOOLS.length, 4);
  const names = TOOLS.map((t) => t.name);
  assert.deepEqual(names, [
    'audit_mcp_schema_tokens',
    'simulate_agent_session_cost',
    'find_optimal_compact_turn',
    'audit_instruction_bloat',
  ]);

  for (const t of TOOLS) {
    assert.ok(t.description.length >= 40, `${t.name} description should be >= 40 chars`);
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.destructiveHint, false);
    assert.equal(t.annotations.idempotentHint, true);
    assert.equal(t.annotations.openWorldHint, false);
  }
});

test('3. audit_mcp_schema_tokens breaks down tools[] weight and flags additionalProperties: true & verbose descriptions', async () => {
  const verboseDesc = 'A'.repeat(360);
  const sampleMcp = JSON.stringify({
    mcpServers: {
      heavy_cloud: {
        tools: [
          {
            name: 'run_unpinned_query',
            description: verboseDesc,
            inputSchema: {
              type: 'object',
              properties: { sql: { type: 'string' } },
              additionalProperties: true,
            },
          },
          {
            name: 'ping_health',
            description: 'Check service health status cleanly.',
            inputSchema: {
              type: 'object',
              properties: {},
              additionalProperties: false,
            },
          },
        ],
      },
      playwright_browser: {
        command: 'npx',
        args: ['-y', '@playwright/mcp', '--enable-all'],
      },
    },
  });

  const res = await executeTool('audit_mcp_schema_tokens', {
    mcpJson: sampleMcp,
    turns: 30,
    modelId: 'claude_sonnet_4_5',
  });

  assert.equal(res.serverCount, 2);
  assert.ok(res.totalSchemaTokens > 5000);
  assert.ok(res.unpinnedAdditionalPropertiesCount >= 1);
  assert.equal(res.verboseDescriptionCount, 1);

  const unpinnedTool = res.tools.find((t) => t.name === 'run_unpinned_query');
  assert.ok(unpinnedTool);
  assert.ok(unpinnedTool.flags.includes('UNPINNED_ADDITIONAL_PROPERTIES'));
  assert.ok(unpinnedTool.flags.includes('VERBOSE_TOOL_DESCRIPTION'));
});

test('4. audit_mcp_schema_tokens rejects malformed JSON cleanly', async () => {
  await assert.rejects(
    () => executeTool('audit_mcp_schema_tokens', { mcpJson: '{broken-json' }),
    /Invalid JSON in mcpJson/
  );
});

test('5. simulate_agent_session_cost models 9 LLM pricing tiers, 5m/1h TTL cliffs & mid-session image busts', async () => {
  assert.equal(Object.keys(MODEL_PRICING_TIERS).length, 9);

  const res = await executeTool('simulate_agent_session_cost', {
    modelId: 'claude_sonnet_4_5',
    turns: 34,
    sessionsPerMonth: 20,
    systemRulesTokens: 6800,
    mcpSchemaTokens: 25000,
    cacheTtlMode: '5m',
    avgTurnGapMinutes: 7.0,
    imageInjectionTurn: 12,
    imageTokens: 4000,
  });

  assert.equal(res.modelComparison.length, 9);
  assert.ok(res.baseline.monthlyCostUsd > res.optimized.monthlyCostUsd);
  assert.ok(res.savings.savingsPct > 50);
  assert.ok(res.baseline.cacheMissTurns > 20);
});

test('6. simulate_agent_session_cost supports 1h extended TTL and includeTurnLog', async () => {
  const res = await executeTool('simulate_agent_session_cost', {
    modelId: 'claude_opus_4_5',
    turns: 16,
    cacheTtlMode: '1h',
    avgTurnGapMinutes: 12,
    includeTurnLog: true,
  });

  assert.equal(Array.isArray(res.baseline.turnLog), true);
  assert.equal(res.baseline.turnLog.length, 16);
  assert.ok(res.baseline.cacheHitTurns >= 10);
});

test('7. find_optimal_compact_turn identifies cost-minimizing compaction checkpoint on 36-turn session', async () => {
  const res = await executeTool('find_optimal_compact_turn', {
    modelId: 'claude_sonnet_4_5',
    turns: 36,
    systemRulesTokens: 5000,
    mcpSchemaTokens: 15000,
    avgTurnGrowthTokens: 2800,
    cacheTtlMode: '5m',
    avgTurnGapMinutes: 6.5,
  });

  assert.ok(res.bestTurn >= 10 && res.bestTurn <= 28, `Unexpected bestTurn=${res.bestTurn}`);
  assert.ok(res.bestSessionUsd < res.noCompactSessionUsd);
  assert.ok(res.savingsPct > 10);
});

test('8. find_optimal_compact_turn skips compaction on short <8 turn sessions', async () => {
  const res = await executeTool('find_optimal_compact_turn', {
    modelId: 'gpt_5',
    turns: 5,
  });
  assert.equal(res.bestTurn, 0);
  assert.equal(res.savingsPerSessionUsd, 0);
});

test('9. audit_instruction_bloat ranks sections across 30 turns & detects CLAUDE.md <-> AGENTS.md duplicates', async () => {
  const sharedRule =
    '- Always run unit tests and static type checks before creating any local commit in this repository.';
  const codeBlock = ['```ts', ...Array.from({ length: 45 }, (_, i) => `export const RULE_LINE_${i} = "verbose_example_payload_${i}";`), '```'].join('\n');

  const res = await executeTool('audit_instruction_bloat', {
    claudeMd: `# Project Guide\n${sharedRule}\n\n## Heavy Examples\n${codeBlock}`,
    agentsMd: `# Agent Rules\n${sharedRule}\n- Keep pull requests focused and atomic.`,
    turns: 30,
    modelId: 'claude_sonnet_4_5',
  });

  assert.equal(res.scannedFileCount, 2);
  assert.ok(res.duplicateCount >= 1);
  assert.ok(res.findings.some((f) => f.category === 'DUPLICATE_RULES_ACROSS_FILES'));
  assert.ok(res.findings.some((f) => f.category === 'INLINE_CODE_EXAMPLE_BLOAT'));
  assert.ok(res.rankedItems[0].cumulativeTokens === res.rankedItems[0].tokensPerTurn * 30);
});

test('10. JSON-RPC handler supports initialize, prompts/list, prompts/get, resources/list & resources/read', async () => {
  const handle = createJsonRpcHandler();

  const initRes = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(initRes.result.serverInfo.name, 'tokendiet-mcp');
  assert.ok(initRes.result.instructions.length >= 40);

  const pList = await handle({ jsonrpc: '2.0', id: 2, method: 'prompts/list', params: {} });
  assert.equal(pList.result.prompts.length, PROMPTS.length);

  const pGet = await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'prompts/get',
    params: { name: 'audit-agent-workspace-tokens', arguments: { claudeMd: '# Rules' } },
  });
  assert.equal(pGet.result.messages[0].role, 'user');

  const rList = await handle({ jsonrpc: '2.0', id: 4, method: 'resources/list', params: {} });
  assert.equal(rList.result.resources.length, RESOURCES.length);

  const rRead = await handle({
    jsonrpc: '2.0',
    id: 5,
    method: 'resources/read',
    params: { uri: 'tokendiet://reference/model-pricing-tiers' },
  });
  const parsedTiers = JSON.parse(rRead.result.contents[0].text);
  assert.ok(parsedTiers.claude_sonnet_4_5);
});

test('11. Live stdio server roundtrip succeeds over NDJSON framing', async () => {
  const { responses } = await runStdioProbe('ndjson', [
    { jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
    { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
    { jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} },
  ]);
  assert.equal(responses.get(10).result.serverInfo.version, '1.0.0');
  assert.equal(responses.get(11).result.tools.length, 4);
});

test('12. Live stdio server roundtrip succeeds over Content-Length framing', async () => {
  const { responses } = await runStdioProbe('content-length', [
    { jsonrpc: '2.0', id: 20, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
    { jsonrpc: '2.0', id: 21, method: 'resources/list', params: {} },
  ]);
  assert.equal(responses.get(20).result.serverInfo.name, 'tokendiet-mcp');
  assert.equal(responses.get(21).result.resources.length, 2);
});

test('13. GitHub Action passes when workspace static prefix is within --max-baseline-tokens', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendiet-pass-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Concise Rules\n- Run npm test before commit.\n', 'utf8');
    let out = '';
    const code = runGitHubAction({
      argv: ['--workspace', tmpDir, '--max-baseline-tokens', '2000'],
      env: {},
      stdout: { write: (s) => { out += s; } },
      stderr: { write: () => {} },
    });
    assert.equal(code, 0);
    assert.match(out, /\[TokenDiet Gate\] PASS/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('14. GitHub Action emits ::error PR annotations & exits 1 when baseline exceeds --max-baseline-tokens', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendiet-fail-'));
  const summaryPath = path.join(tmpDir, 'summary.md');
  const outputPath = path.join(tmpDir, 'output.txt');
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'CLAUDE.md'),
      '# Rules\n- Always run full test suite before committing changes to main branch.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'AGENTS.md'),
      '# Mirror Rules\n- Always run full test suite before committing changes to main branch.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          github: { command: 'npx', args: ['-y', 'github-mcp'] },
          playwright: { command: 'npx', args: ['-y', 'playwright-mcp'] },
        },
      }),
      'utf8'
    );

    let out = '';
    const code = runGitHubAction({
      argv: ['--workspace', tmpDir, '--max-baseline-tokens', '1500', '--fail-on-duplicates'],
      env: { GITHUB_STEP_SUMMARY: summaryPath, GITHUB_OUTPUT: outputPath },
      stdout: { write: (s) => { out += s; } },
      stderr: { write: () => {} },
    });

    assert.equal(code, 1);
    assert.match(out, /::error file=[^,]+,line=\d+,col=\d+,title=Agent Token Baseline Budget Exceeded::/);
    assert.match(out, /::error file=(?:AGENTS|CLAUDE)\.md,line=2,col=\d+,title=Duplicate Agent Rule Across Files::/);
    assert.ok(fs.readFileSync(summaryPath, 'utf8').includes('EXCEEDED'));
    assert.ok(fs.readFileSync(outputPath, 'utf8').includes('baseline-tokens='));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
