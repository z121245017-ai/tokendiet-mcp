#!/usr/bin/env node
/**
 * tokendiet-mcp — GitHub Action & CI Token Budget Gate
 * Audits repository CLAUDE.md, AGENTS.md, .cursorrules, .windsurfrules, and .mcp.json
 * against `--max-baseline-tokens` and emits GitHub Actions `::error` PR annotations.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  MODEL_PRICING_TIERS,
  auditInstructionBloat,
  auditMcpSchemaTokens,
  collectWorkspaceAgentFiles,
  simulateAgentSessionCost,
} from '../src/engine.mjs';

function parseBool(val, defaultVal = false) {
  if (val === undefined || val === null || String(val).trim() === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return defaultVal;
}

function escapeCommandData(str) {
  return String(str ?? '')
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

function escapeCommandProp(str) {
  return escapeCommandData(str).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function formatGitHubError({ file, line = 1, col = 1, title, message }) {
  const props = [];
  if (file) props.push(`file=${escapeCommandProp(file)}`);
  props.push(`line=${Math.max(1, Number(line) || 1)}`);
  if (col && Number(col) > 0) props.push(`col=${Number(col)}`);
  if (title) props.push(`title=${escapeCommandProp(title)}`);
  return `::error ${props.join(',')}::${escapeCommandData(message)}`;
}

function readActionInput(env, hyphenName, fallback = '') {
  const upperHyphen = `INPUT_${hyphenName.toUpperCase()}`;
  const upperUnderscore = `INPUT_${hyphenName.toUpperCase().replace(/-/g, '_')}`;
  if (env[upperHyphen] !== undefined && env[upperHyphen] !== '') return env[upperHyphen];
  if (env[upperUnderscore] !== undefined && env[upperUnderscore] !== '') return env[upperUnderscore];
  return fallback;
}

function writeGitHubOutput(outputFile, kvMap) {
  if (!outputFile) return;
  const lines = [];
  for (const [k, v] of Object.entries(kvMap)) {
    const str = String(v ?? '');
    if (str.includes('\n')) {
      const delim = 'EOF_TOKENDIET_MCP';
      lines.push(`${k}<<${delim}`, str, delim);
    } else {
      lines.push(`${k}=${str}`);
    }
  }
  fs.appendFileSync(outputFile, `${lines.join('\n')}\n`, 'utf8');
}

function writeStepSummary(summaryFile, report) {
  if (!summaryFile) return;
  const md = [];
  md.push(`## TokenDiet Agent & MCP Prefix Budget Gate (${report.passed ? 'PASSED' : 'EXCEEDED'})`);
  md.push('');
  md.push('| Metric | Value |');
  md.push('| :--- | ---: |');
  md.push(`| Scanned Config Files | ${report.scannedFiles.length} |`);
  md.push(`| Static Prefix Tokens / Turn | ${report.baselineTokens.toLocaleString()} |`);
  md.push(`| Max Allowed Baseline Tokens | ${report.maxBaselineTokens.toLocaleString()} |`);
  md.push(`| Recommended Slim Prefix | ${report.recommendedSlimTokens.toLocaleString()} |`);
  md.push(`| Optimal \`/compact\` Checkpoint | Turn ${report.optimalCompactTurn} |`);
  md.push('');

  if (report.audit.rankedItems.length > 0) {
    md.push('### Top Static-Prefix Contributors (30-Turn Cumulative Weight)');
    md.push('');
    md.push('| Rank | Source / Tool | Tokens / Turn | 30-Turn Tokens | 5m-Miss Session Cost |');
    md.push('| ---: | :--- | ---: | ---: | ---: |');
    report.audit.rankedItems.slice(0, 8).forEach((item, idx) => {
      md.push(
        `| ${idx + 1} | \`${item.label}\` | ${item.tokensPerTurn.toLocaleString()} | ${item.cumulativeTokens.toLocaleString()} | $${item.ttlMissSessionUsd.toFixed(4)} |`
      );
    });
    md.push('');
  }

  fs.appendFileSync(summaryFile, `${md.join('\n')}\n`, 'utf8');
}

export function runGitHubAction({
  argv = process.argv.slice(2),
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  let workspaceDir = env.GITHUB_WORKSPACE ? path.resolve(env.GITHUB_WORKSPACE) : process.cwd();
  const inputWorkspace = readActionInput(env, 'workspace', '');
  if (inputWorkspace && inputWorkspace !== '.') {
    workspaceDir = path.resolve(workspaceDir, inputWorkspace);
  }

  let maxBaselineTokens = Number(readActionInput(env, 'max-baseline-tokens', '12000'));
  let turns = Number(readActionInput(env, 'turns', '30'));
  let sessionsPerMonth = Number(readActionInput(env, 'sessions-per-month', '20'));
  let modelId = readActionInput(env, 'model', 'claude_sonnet_4_5');
  let failOnDuplicates = parseBool(readActionInput(env, 'fail-on-duplicates', 'false'), false);
  let failOnUnpinnedMcp = parseBool(readActionInput(env, 'fail-on-unpinned-mcp', 'false'), false);
  let jsonOnly = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      stdout.write(
        'Usage: tokendiet-action [--workspace <dir>] [--max-baseline-tokens <N>] [--turns <N>] [--model <id>] [--fail-on-duplicates] [--fail-on-unpinned-mcp] [--json]\n'
      );
      return 0;
    }
    if ((arg === '--workspace' || arg === '--dir') && argv[i + 1]) {
      workspaceDir = path.resolve(argv[++i]);
    } else if (arg === '--max-baseline-tokens' && argv[i + 1]) {
      maxBaselineTokens = Number(argv[++i]);
    } else if (arg === '--turns' && argv[i + 1]) {
      turns = Number(argv[++i]);
    } else if (arg === '--sessions' && argv[i + 1]) {
      sessionsPerMonth = Number(argv[++i]);
    } else if (arg === '--model' && argv[i + 1]) {
      modelId = argv[++i];
    } else if (arg === '--fail-on-duplicates') {
      failOnDuplicates = true;
    } else if (arg === '--fail-on-unpinned-mcp') {
      failOnUnpinnedMcp = true;
    } else if (arg === '--json') {
      jsonOnly = true;
    } else {
      stderr.write(`Unknown argument: ${arg}\n`);
      return 1;
    }
  }

  if (!Number.isFinite(maxBaselineTokens) || maxBaselineTokens < 0) {
    stderr.write('Invalid --max-baseline-tokens: expected a non-negative number.\n');
    return 1;
  }
  if (!MODEL_PRICING_TIERS[modelId]) {
    stderr.write(`Unsupported --model "${modelId}".\n`);
    return 1;
  }

  let files;
  try {
    files = collectWorkspaceAgentFiles(workspaceDir);
  } catch (err) {
    stderr.write(`ERROR: ${err.message}\n`);
    return 1;
  }

  const audit = auditInstructionBloat({
    files,
    turns,
    sessionsPerMonth,
    modelId,
  });

  const simulation = simulateAgentSessionCost({
    modelId,
    turns,
    sessionsPerMonth,
    systemRulesTokens: audit.totalRulesTokens,
    mcpSchemaTokens: audit.totalMcpTokens,
  });

  let unpinnedMcpCount = 0;
  const annotations = [];

  for (const f of files) {
    if (f.path.toLowerCase().endsWith('.json') || f.path.toLowerCase().includes('mcp')) {
      const mcpCheck = auditMcpSchemaTokens(f.content, { turns, modelId });
      unpinnedMcpCount += mcpCheck.unpinnedAdditionalPropertiesCount;
      if (failOnUnpinnedMcp && mcpCheck.unpinnedAdditionalPropertiesCount > 0) {
        annotations.push(
          formatGitHubError({
            file: f.path,
            line: 1,
            title: 'Unpinned MCP JSON Schema',
            message: `${f.path} defines ${mcpCheck.unpinnedAdditionalPropertiesCount} tool(s) with additionalProperties: true or wildcard eager mounts.`,
          })
        );
      }
    }
  }

  const budgetExceeded = audit.currentBaselineTokens > maxBaselineTokens;
  if (budgetExceeded) {
    const heaviest = audit.rankedItems[0];
    const primaryFile = heaviest?.file || files[0]?.path || 'CLAUDE.md';
    const primaryLine = heaviest?.line || 1;
    const delta = audit.currentBaselineTokens - maxBaselineTokens;
    annotations.push(
      formatGitHubError({
        file: primaryFile,
        line: primaryLine,
        title: 'Agent Token Baseline Budget Exceeded',
        message: `Static prefix is ${audit.currentBaselineTokens} tokens/turn (exceeds max-baseline-tokens ${maxBaselineTokens} by +${delta}). Heaviest item: ${heaviest ? `${heaviest.label} (${heaviest.tokensPerTurn} tokens/turn)` : primaryFile}. Target slim budget: ${audit.recommendedSlimTokens} tokens/turn.`,
      })
    );
  }

  const duplicateFailed = failOnDuplicates && audit.duplicateInstructions.length > 0;
  if (duplicateFailed) {
    for (const dup of audit.duplicateInstructions) {
      annotations.push(
        formatGitHubError({
          file: dup.duplicateFile,
          line: dup.duplicateLine,
          title: 'Duplicate Agent Rule Across Files',
          message: `Instruction duplicates ${dup.firstFile}:L${dup.firstLine} (+${dup.wastedTokens} redundant tokens/turn). Keep one canonical rules file.`,
        })
      );
    }
  }

  const unpinnedFailed = failOnUnpinnedMcp && unpinnedMcpCount > 0;
  const passed = !budgetExceeded && !duplicateFailed && !unpinnedFailed;

  const report = {
    passed,
    workspaceDir: path.basename(workspaceDir) || '.',
    scannedFiles: files.map((f) => f.path),
    baselineTokens: audit.currentBaselineTokens,
    maxBaselineTokens,
    recommendedSlimTokens: audit.recommendedSlimTokens,
    savableTokensPerTurn: audit.savableTokensPerTurn,
    duplicateCount: audit.duplicateCount,
    unpinnedMcpCount,
    optimalCompactTurn: simulation.optimalCompactTurn,
    monthlyBaselineUsd: simulation.baseline.monthlyCostUsd,
    monthlyOptimizedUsd: simulation.optimized.monthlyCostUsd,
    annotations,
    audit,
  };

  writeGitHubOutput(env.GITHUB_OUTPUT, {
    'scanned-files': String(report.scannedFiles.length),
    'baseline-tokens': String(report.baselineTokens),
    'recommended-slim-tokens': String(report.recommendedSlimTokens),
    'optimal-compact-turn': String(report.optimalCompactTurn),
    'report-json': JSON.stringify({
      passed: report.passed,
      scannedFiles: report.scannedFiles,
      baselineTokens: report.baselineTokens,
      maxBaselineTokens: report.maxBaselineTokens,
      recommendedSlimTokens: report.recommendedSlimTokens,
      optimalCompactTurn: report.optimalCompactTurn,
    }),
  });

  writeStepSummary(env.GITHUB_STEP_SUMMARY, report);

  if (jsonOnly) {
    stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const ann of annotations) {
      stdout.write(`${ann}\n`);
    }
    stdout.write(
      `[TokenDiet Gate] ${passed ? 'PASS' : 'FAIL'} — scanned=${report.scannedFiles.length} file(s), baseline=${report.baselineTokens} tokens/turn (max=${maxBaselineTokens}), recommended=${report.recommendedSlimTokens}, optimalCompact=Turn ${report.optimalCompactTurn}\n`
    );
  }

  return passed ? 0 : 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const code = runGitHubAction();
  process.exit(code);
}
