/**
 * tokendiet-mcp — Open-Core Token & Prompt-Cache Budget Engine
 * Pure, deterministic, zero-dependency ESM module (Node >= 20).
 */

import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_USD_TO_CNY = 7.25;

export const MODEL_PRICING_TIERS = {
  claude_sonnet_4_5: {
    id: 'claude_sonnet_4_5',
    provider: 'Anthropic',
    labelEn: 'Claude Sonnet 4.5 (Coding Default)',
    inputPerM: 3.0,
    outputPerM: 15.0,
    cacheReadPerM: 0.3,
    cacheWrite5mPerM: 3.75,
    cacheWrite1hPerM: 6.0,
    supportsExplicitTtl: true,
  },
  claude_opus_4_5: {
    id: 'claude_opus_4_5',
    provider: 'Anthropic',
    labelEn: 'Claude Opus 4.5 (Deep Architecture)',
    inputPerM: 5.0,
    outputPerM: 25.0,
    cacheReadPerM: 0.5,
    cacheWrite5mPerM: 6.25,
    cacheWrite1hPerM: 10.0,
    supportsExplicitTtl: true,
  },
  gpt_5: {
    id: 'gpt_5',
    provider: 'OpenAI',
    labelEn: 'GPT-5 (Auto Prefix Cache)',
    inputPerM: 1.25,
    outputPerM: 10.0,
    cacheReadPerM: 0.125,
    cacheWrite5mPerM: 1.25,
    cacheWrite1hPerM: 1.25,
    supportsExplicitTtl: false,
  },
  openai_o3: {
    id: 'openai_o3',
    provider: 'OpenAI',
    labelEn: 'OpenAI o3 (Reasoning)',
    inputPerM: 2.0,
    outputPerM: 8.0,
    cacheReadPerM: 0.5,
    cacheWrite5mPerM: 2.0,
    cacheWrite1hPerM: 2.0,
    supportsExplicitTtl: false,
  },
  gemini_2_5_pro: {
    id: 'gemini_2_5_pro',
    provider: 'Google',
    labelEn: 'Gemini 2.5 Pro (<=200k Tier)',
    inputPerM: 1.25,
    outputPerM: 10.0,
    cacheReadPerM: 0.31,
    cacheWrite5mPerM: 1.25,
    cacheWrite1hPerM: 1.25,
    supportsExplicitTtl: true,
  },
  gemini_2_5_flash: {
    id: 'gemini_2_5_flash',
    provider: 'Google',
    labelEn: 'Gemini 2.5 Flash (Fast Subagent)',
    inputPerM: 0.3,
    outputPerM: 2.5,
    cacheReadPerM: 0.075,
    cacheWrite5mPerM: 0.3,
    cacheWrite1hPerM: 0.3,
    supportsExplicitTtl: true,
  },
  deepseek_v3: {
    id: 'deepseek_v3',
    provider: 'DeepSeek',
    labelEn: 'DeepSeek V3 (Context Cache)',
    inputPerM: 0.27,
    outputPerM: 1.1,
    cacheReadPerM: 0.07,
    cacheWrite5mPerM: 0.27,
    cacheWrite1hPerM: 0.27,
    supportsExplicitTtl: false,
  },
  deepseek_r1: {
    id: 'deepseek_r1',
    provider: 'DeepSeek',
    labelEn: 'DeepSeek R1 (Reasoning)',
    inputPerM: 0.55,
    outputPerM: 2.19,
    cacheReadPerM: 0.14,
    cacheWrite5mPerM: 0.55,
    cacheWrite1hPerM: 0.55,
    supportsExplicitTtl: false,
  },
  qwen_max: {
    id: 'qwen_max',
    provider: 'Alibaba Cloud',
    labelEn: 'Qwen-Max (Flagship)',
    inputPerM: 1.6,
    outputPerM: 6.4,
    cacheReadPerM: 0.32,
    cacheWrite5mPerM: 1.6,
    cacheWrite1hPerM: 1.6,
    supportsExplicitTtl: false,
  },
};

export const CANDIDATE_WORKSPACE_FILES = [
  'CLAUDE.md',
  'CLAUDE.local.md',
  'AGENTS.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
  '.roorules',
  '.github/copilot-instructions.md',
  '.mcp.json',
  'mcp.json',
  '.cursor/mcp.json',
  '.vscode/mcp.json',
];

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function round4(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}

/**
 * Deterministic CJK + Code/JSON BPE token estimator.
 */
export function analyzeTokenDensity(input) {
  if (input === null || input === undefined) {
    return {
      tokens: 0,
      chars: 0,
      cjkChars: 0,
      codePunctCount: 0,
      asciiAlphaNumChars: 0,
      newlineCount: 0,
    };
  }
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  if (text.length === 0) {
    return {
      tokens: 0,
      chars: 0,
      cjkChars: 0,
      codePunctCount: 0,
      asciiAlphaNumChars: 0,
      newlineCount: 0,
    };
  }

  let cjkChars = 0;
  let codePunctCount = 0;
  let asciiAlphaNumChars = 0;
  let otherNonSpaceChars = 0;
  let newlineCount = 0;
  let spaceCount = 0;

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 10) {
      newlineCount += 1;
    } else if (code === 32 || code === 9 || code === 13) {
      spaceCount += 1;
    } else if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0xf900 && code <= 0xfaff)
    ) {
      cjkChars += 1;
    } else if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95 ||
      code === 45
    ) {
      asciiAlphaNumChars += 1;
    } else if (
      code === 123 || code === 125 ||
      code === 91 || code === 93 ||
      code === 40 || code === 41 ||
      code === 58 || code === 59 ||
      code === 44 || code === 34 ||
      code === 39 || code === 96 ||
      code === 60 || code === 62 ||
      code === 61 || code === 47 ||
      code === 92 || code === 124
    ) {
      codePunctCount += 1;
    } else {
      otherNonSpaceChars += 1;
    }
  }

  const cjkTokens = cjkChars * 1.38;
  const asciiWordTokens = asciiAlphaNumChars / 3.95;
  const codePunctTokens = codePunctCount * 0.42;
  const otherSymbolTokens = otherNonSpaceChars * 0.65;
  const formattingTokens = newlineCount * 0.35 + Math.floor(spaceCount / 8) * 0.25;

  const rawEstimate = cjkTokens + asciiWordTokens + codePunctTokens + otherSymbolTokens + formattingTokens;
  const tokens = Math.max(1, Math.ceil(rawEstimate));

  return {
    tokens,
    chars: text.length,
    cjkChars,
    codePunctCount,
    asciiAlphaNumChars,
    newlineCount,
  };
}

export function estimateTokens(input) {
  return analyzeTokenDensity(input).tokens;
}

export function resolvePricingRates(modelId = 'claude_sonnet_4_5', customRates = null) {
  const base = MODEL_PRICING_TIERS[modelId] || MODEL_PRICING_TIERS.claude_sonnet_4_5;
  const ov = customRates && typeof customRates === 'object' ? customRates : {};
  return {
    id: base.id,
    provider: base.provider,
    labelEn: base.labelEn,
    supportsExplicitTtl: base.supportsExplicitTtl,
    inputPerM: clampNum(ov.inputPerM, 0.001, 500, base.inputPerM),
    outputPerM: clampNum(ov.outputPerM, 0.001, 1000, base.outputPerM),
    cacheReadPerM: clampNum(ov.cacheReadPerM, 0, 500, base.cacheReadPerM),
    cacheWrite5mPerM: clampNum(ov.cacheWrite5mPerM, 0.001, 1000, base.cacheWrite5mPerM),
    cacheWrite1hPerM: clampNum(ov.cacheWrite1hPerM, 0.001, 1000, base.cacheWrite1hPerM),
  };
}

function hasAnyAdditionalPropertiesTrue(schemaNode) {
  if (!schemaNode || typeof schemaNode !== 'object') return false;
  if (schemaNode.additionalProperties === true) return true;
  if (schemaNode.properties && typeof schemaNode.properties === 'object') {
    for (const child of Object.values(schemaNode.properties)) {
      if (hasAnyAdditionalPropertiesTrue(child)) return true;
    }
  }
  if (schemaNode.items) {
    if (Array.isArray(schemaNode.items)) {
      if (schemaNode.items.some((item) => hasAnyAdditionalPropertiesTrue(item))) return true;
    } else if (hasAnyAdditionalPropertiesTrue(schemaNode.items)) {
      return true;
    }
  }
  return false;
}

/**
 * Breaks down MCP `tools[]` & `mcpServers` JSON Schema token weight per server/tool,
 * flagging `additionalProperties: true`, verbose descriptions, wide parameter surfaces, and wildcard mounts.
 */
export function auditMcpSchemaTokens(mcpInput, options = {}) {
  const turns = Math.round(clampNum(options.turns, 1, 100, 30));
  const rates = resolvePricingRates(options.modelId || 'claude_sonnet_4_5', options.customRates);
  const verboseThresholdChars = Math.round(clampNum(options.verboseDescriptionChars, 120, 2000, 320));

  if (mcpInput === null || mcpInput === undefined || String(mcpInput).trim() === '') {
    return {
      validJson: true,
      modelId: rates.id,
      turns,
      totalSchemaTokens: 0,
      cumulativeTokensAcrossTurns: 0,
      uncachedSessionUsd: 0,
      ttlMissSessionUsd: 0,
      cachedWarmSessionUsd: 0,
      serverCount: 0,
      toolCount: 0,
      unpinnedAdditionalPropertiesCount: 0,
      verboseDescriptionCount: 0,
      tools: [],
      servers: [],
      issues: [],
    };
  }

  let parsed = mcpInput;
  if (typeof mcpInput === 'string') {
    try {
      parsed = JSON.parse(mcpInput.replace(/^\uFEFF/, '').trim());
    } catch (err) {
      const rawTokens = estimateTokens(mcpInput);
      return {
        validJson: false,
        error: err.message,
        modelId: rates.id,
        turns,
        totalSchemaTokens: rawTokens,
        cumulativeTokensAcrossTurns: rawTokens * turns,
        uncachedSessionUsd: round4(((rawTokens * turns) / 1_000_000) * rates.inputPerM),
        ttlMissSessionUsd: round4(((rawTokens * turns) / 1_000_000) * rates.cacheWrite5mPerM),
        cachedWarmSessionUsd: round4(
          (rawTokens / 1_000_000) * rates.cacheWrite5mPerM +
            ((rawTokens * Math.max(0, turns - 1)) / 1_000_000) * rates.cacheReadPerM
        ),
        serverCount: 0,
        toolCount: 0,
        unpinnedAdditionalPropertiesCount: 0,
        verboseDescriptionCount: 0,
        tools: [],
        servers: [],
        issues: [
          {
            severity: 'high',
            code: 'INVALID_MCP_JSON',
            message: `MCP config JSON could not be parsed (${err.message}); estimated as raw text.`,
          },
        ],
      };
    }
  }

  const tools = [];
  const servers = [];
  const issues = [];

  function inspectTool(serverName, toolObj, idx) {
    const name = String(toolObj?.name || `tool_${idx + 1}`);
    const serialized = JSON.stringify(toolObj);
    const toolEnvelopeOverhead = 14;
    const schemaTokens = estimateTokens(serialized) + toolEnvelopeOverhead;
    const desc = String(toolObj?.description || '');
    const descTokens = desc ? estimateTokens(desc) : 0;
    const schema = toolObj?.inputSchema || toolObj?.parameters || {};
    const props =
      schema?.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties) : [];
    const hasUnpinnedAdditional = hasAnyAdditionalPropertiesTrue(schema);
    const isVerboseDescription = desc.length > verboseThresholdChars;
    const missingSchemaProps = (schema?.type === 'object' || !schema?.type) && props.length === 0 && !schema?.$ref;

    const flags = [];
    if (hasUnpinnedAdditional) flags.push('UNPINNED_ADDITIONAL_PROPERTIES');
    if (isVerboseDescription) flags.push('VERBOSE_TOOL_DESCRIPTION');
    if (props.length >= 12) flags.push('WIDE_PARAMETER_SURFACE');
    if (missingSchemaProps && schemaTokens > 80) flags.push('UNCONSTRAINED_OBJECT_SCHEMA');

    const cumulativeTokens = schemaTokens * turns;
    const record = {
      server: serverName,
      name,
      tokens: schemaTokens,
      cumulativeTokens,
      descriptionChars: desc.length,
      descriptionTokens: descTokens,
      propertyCount: props.length,
      hasUnpinnedAdditional,
      isVerboseDescription,
      uncachedSessionUsd: round4((cumulativeTokens / 1_000_000) * rates.inputPerM),
      ttlMissSessionUsd: round4((cumulativeTokens / 1_000_000) * rates.cacheWrite5mPerM),
      cachedWarmSessionUsd: round4(
        (schemaTokens / 1_000_000) * rates.cacheWrite5mPerM +
          ((schemaTokens * Math.max(0, turns - 1)) / 1_000_000) * rates.cacheReadPerM
      ),
      flags,
    };
    tools.push(record);
    return record;
  }

  if (Array.isArray(parsed)) {
    let sum = 0;
    parsed.forEach((t, idx) => {
      const rec = inspectTool('default_mcp', t, idx);
      sum += rec.tokens;
    });
    if (parsed.length > 0) {
      servers.push({
        server: 'default_mcp',
        toolCount: parsed.length,
        tokens: sum,
        cumulativeTokens: sum * turns,
        estimatedFromConfigOnly: false,
      });
    }
  } else if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.tools)) {
      const srvLabel = String(parsed.serverName || 'mcp_tools');
      let sum = 0;
      parsed.tools.forEach((t, idx) => {
        const rec = inspectTool(srvLabel, t, idx);
        sum += rec.tokens;
      });
      servers.push({
        server: srvLabel,
        toolCount: parsed.tools.length,
        tokens: sum,
        cumulativeTokens: sum * turns,
        estimatedFromConfigOnly: false,
      });
    }

    const serverMap = parsed.mcpServers || parsed.servers;
    if (serverMap && typeof serverMap === 'object' && !Array.isArray(serverMap)) {
      for (const [srvName, srvCfg] of Object.entries(serverMap)) {
        if (!srvCfg || typeof srvCfg !== 'object' || srvCfg.disabled === true) continue;

        if (Array.isArray(srvCfg.tools) && srvCfg.tools.length > 0) {
          let srvSum = 0;
          srvCfg.tools.forEach((t, idx) => {
            const rec = inspectTool(srvName, t, idx);
            srvSum += rec.tokens;
          });
          servers.push({
            server: srvName,
            toolCount: srvCfg.tools.length,
            tokens: srvSum,
            cumulativeTokens: srvSum * turns,
            estimatedFromConfigOnly: false,
          });
        } else {
          const argsText = Array.isArray(srvCfg.args) ? srvCfg.args.join(' ') : '';
          const lowerHint = `${srvName} ${srvCfg.command || ''} ${argsText}`.toLowerCase();
          const hasWildcard = /(\*|--all|--enable-all|enablealltools)/i.test(lowerHint);

          let estToolCount = 8;
          let avgTokensPerTool = 260;
          if (
            /(github|linear|jira|notion|slack|atlassian|playwright|puppeteer|devtools|postgres|supabase|cloudflare|stripe)/.test(
              lowerHint
            )
          ) {
            estToolCount = 18;
            avgTokensPerTool = 290;
          } else if (/(filesystem|git|fetch|memory|time|sqlite)/.test(lowerHint)) {
            estToolCount = 7;
            avgTokensPerTool = 210;
          }
          if (Number.isFinite(Number(srvCfg.estimatedToolCount))) {
            estToolCount = Math.max(1, Math.round(Number(srvCfg.estimatedToolCount)));
          }
          if (hasWildcard) {
            estToolCount = Math.round(estToolCount * 1.4);
          }

          const configLiteralTokens = estimateTokens(srvCfg);
          const runtimeMountTokens = Math.max(configLiteralTokens, estToolCount * avgTokensPerTool);
          const cumulativeTokens = runtimeMountTokens * turns;

          servers.push({
            server: srvName,
            toolCount: estToolCount,
            tokens: runtimeMountTokens,
            cumulativeTokens,
            estimatedFromConfigOnly: true,
            hasWildcard,
          });

          tools.push({
            server: srvName,
            name: `${srvName}/* (eager runtime mount ~${estToolCount} tools)`,
            tokens: runtimeMountTokens,
            cumulativeTokens,
            descriptionChars: 0,
            descriptionTokens: 0,
            propertyCount: estToolCount * 4,
            hasUnpinnedAdditional: hasWildcard,
            isVerboseDescription: false,
            uncachedSessionUsd: round4((cumulativeTokens / 1_000_000) * rates.inputPerM),
            ttlMissSessionUsd: round4((cumulativeTokens / 1_000_000) * rates.cacheWrite5mPerM),
            cachedWarmSessionUsd: round4(
              (runtimeMountTokens / 1_000_000) * rates.cacheWrite5mPerM +
                ((runtimeMountTokens * Math.max(0, turns - 1)) / 1_000_000) * rates.cacheReadPerM
            ),
            flags: hasWildcard ? ['WILDCARD_EAGER_MOUNT', 'RUNTIME_EAGER_SERVER'] : ['RUNTIME_EAGER_SERVER'],
          });
        }
      }
    }
  }

  tools.sort((a, b) => b.tokens - a.tokens);
  servers.sort((a, b) => b.tokens - a.tokens);

  const totalSchemaTokens = tools.reduce((acc, t) => acc + t.tokens, 0);
  const cumulativeTokensAcrossTurns = totalSchemaTokens * turns;
  const unpinnedTools = tools.filter(
    (t) => t.hasUnpinnedAdditional || t.flags.includes('WILDCARD_EAGER_MOUNT')
  );
  const verboseTools = tools.filter((t) => t.isVerboseDescription);

  if (servers.length >= 4 || totalSchemaTokens >= 8000) {
    issues.push({
      severity: 'high',
      code: 'EAGER_MCP_SCHEMA_TAX',
      message: `Detected ${servers.length} eager MCP server(s) (~${totalSchemaTokens.toLocaleString()} tokens/turn) billed across every turn even when idle.`,
    });
  }

  if (unpinnedTools.length > 0) {
    issues.push({
      severity: 'medium',
      code: 'UNPINNED_MCP_SCHEMAS',
      message: `${unpinnedTools.length} tool definition(s) expose additionalProperties: true or wildcard eager mounts (${unpinnedTools.map((t) => t.name).join(', ')}).`,
    });
  }

  if (verboseTools.length > 0) {
    issues.push({
      severity: 'low',
      code: 'VERBOSE_TOOL_DESCRIPTIONS',
      message: `${verboseTools.length} tool description(s) exceed ${verboseThresholdChars} chars (${verboseTools.map((t) => t.name).join(', ')}); trim inline prose to cut static prefix weight.`,
    });
  }

  return {
    validJson: true,
    modelId: rates.id,
    turns,
    totalSchemaTokens,
    cumulativeTokensAcrossTurns,
    uncachedSessionUsd: round4((cumulativeTokensAcrossTurns / 1_000_000) * rates.inputPerM),
    ttlMissSessionUsd: round4((cumulativeTokensAcrossTurns / 1_000_000) * rates.cacheWrite5mPerM),
    cachedWarmSessionUsd: round4(
      (totalSchemaTokens / 1_000_000) * rates.cacheWrite5mPerM +
        ((totalSchemaTokens * Math.max(0, turns - 1)) / 1_000_000) * rates.cacheReadPerM
    ),
    serverCount: servers.length,
    toolCount:
      tools.reduce((acc, s) => acc + (s.name.includes('/*') ? 0 : 1), 0) ||
      servers.reduce((a, s) => a + s.toolCount, 0),
    unpinnedAdditionalPropertiesCount: unpinnedTools.length,
    verboseDescriptionCount: verboseTools.length,
    tools,
    servers,
    issues,
  };
}

/**
 * Simulates a single multi-turn agent trajectory (`1..100` turns) with exact turn-by-turn accounting.
 */
export function simulateSingleTrajectory(rawParams = {}) {
  const rates = resolvePricingRates(rawParams.modelId, rawParams.customRates);
  const usdToCny = clampNum(rawParams.usdToCny, 1, 50, DEFAULT_USD_TO_CNY);
  const turns = Math.round(clampNum(rawParams.turns, 1, 100, 30));
  const sessionsPerMonth = Math.round(clampNum(rawParams.sessionsPerMonth, 1, 5000, 20));

  const systemRulesTokens = Math.round(clampNum(rawParams.systemRulesTokens, 0, 500000, 6000));
  const mcpSchemaTokens = Math.round(clampNum(rawParams.mcpSchemaTokens, 0, 500000, 20000));
  const staticPrefixTokens = systemRulesTokens + mcpSchemaTokens;

  const avgTurnGrowthTokens = Math.round(clampNum(rawParams.avgTurnGrowthTokens, 50, 100000, 2400));
  const avgOutputTokens = Math.round(clampNum(rawParams.avgOutputTokens, 20, 64000, 900));

  const cacheTtlMode =
    rawParams.cacheTtlMode === '1h' ? '1h' : rawParams.cacheTtlMode === 'none' ? 'none' : '5m';
  const ttlMinutes = cacheTtlMode === '1h' ? 60 : cacheTtlMode === '5m' ? 5 : 0;
  const avgTurnGapMinutes = clampNum(rawParams.avgTurnGapMinutes, 0.1, 240, 4.0);
  const baseHitProbability = clampNum(rawParams.cacheHitProbability, 0, 1, 0.94);

  const imageInjectionTurn = Math.round(clampNum(rawParams.imageInjectionTurn, 0, 100, 0));
  const imageTokens =
    imageInjectionTurn > 0 ? Math.round(clampNum(rawParams.imageTokens, 0, 100000, 3500)) : 0;
  const imageInvalidatesPrefix = rawParams.imageInvalidatesPrefix !== false;

  const compactTurn = Math.round(clampNum(rawParams.compactTurn, 0, 100, 0));
  const compactKeepRatio = clampNum(rawParams.compactKeepRatio, 0.08, 0.65, 0.2);

  const cacheWriteRatePerM = cacheTtlMode === '1h' ? rates.cacheWrite1hPerM : rates.cacheWrite5mPerM;

  let historyTokens = 0;
  let cachedPrefixAvailable = 0;
  let activeImageTokens = 0;
  let cumulativeCostUsd = 0;
  let totalInputTokens = 0;
  let totalCachedReadTokens = 0;
  let totalCacheWriteTokens = 0;
  let totalUncachedInputTokens = 0;
  let totalOutputTokens = 0;
  let hitAccumulator = 0;
  let cacheMissTurns = 0;
  let cacheHitTurns = 0;

  const turnLog = [];

  for (let t = 1; t <= turns; t += 1) {
    let compactedThisTurn = false;
    let imageInjectedThisTurn = false;
    let extraCompactOutputTokens = 0;

    if (compactTurn >= 2 && t === compactTurn && historyTokens > 0) {
      const priorContext = historyTokens + activeImageTokens;
      historyTokens = Math.max(1100, Math.round(priorContext * compactKeepRatio));
      activeImageTokens = 0;
      cachedPrefixAvailable = staticPrefixTokens;
      extraCompactOutputTokens = 550;
      compactedThisTurn = true;
    }

    if (imageInjectionTurn >= 1 && t === imageInjectionTurn && imageTokens > 0) {
      activeImageTokens += imageTokens;
      imageInjectedThisTurn = true;
      if (imageInvalidatesPrefix) {
        cachedPrefixAvailable = 0;
      }
    }

    const newTurnDeltaTokens =
      t === 1 ? Math.max(300, Math.round(avgTurnGrowthTokens * 0.6)) : avgTurnGrowthTokens;
    const totalTurnInput = staticPrefixTokens + historyTokens + activeImageTokens + newTurnDeltaTokens;

    let cachedReadTokens = 0;
    let cacheWriteTokens = 0;
    let uncachedInputTokens = 0;
    let cacheStatus = 'cold_write';

    if (cacheTtlMode === 'none') {
      uncachedInputTokens = totalTurnInput;
      cachedPrefixAvailable = 0;
      cacheStatus = 'uncached';
      cacheMissTurns += 1;
    } else if (t === 1) {
      cacheWriteTokens = totalTurnInput;
      cachedPrefixAvailable = totalTurnInput;
      cacheStatus = 'initial_write';
    } else {
      const ttlExpired = avgTurnGapMinutes > ttlMinutes;
      let isCacheHit = false;
      if (!ttlExpired && cachedPrefixAvailable > 0) {
        hitAccumulator += baseHitProbability;
        if (hitAccumulator >= 1.0 - 1e-9) {
          isCacheHit = true;
          hitAccumulator -= 1.0;
        }
      }

      if (imageInjectedThisTurn && imageInvalidatesPrefix) {
        isCacheHit = false;
      }

      if (isCacheHit) {
        cachedReadTokens = Math.min(cachedPrefixAvailable, totalTurnInput);
        cacheWriteTokens = Math.max(0, totalTurnInput - cachedReadTokens);
        cachedPrefixAvailable = totalTurnInput;
        cacheStatus = compactedThisTurn ? 'compact_warm' : 'cache_hit';
        cacheHitTurns += 1;
      } else {
        cacheWriteTokens = totalTurnInput;
        cachedPrefixAvailable = totalTurnInput;
        cacheStatus = imageInjectedThisTurn
          ? 'image_cliff_miss'
          : ttlExpired
            ? 'ttl_expired_miss'
            : 'cache_miss';
        cacheMissTurns += 1;
      }
    }

    const turnOutput = avgOutputTokens + extraCompactOutputTokens;
    const inputCostUsd =
      (cachedReadTokens / 1_000_000) * rates.cacheReadPerM +
      (cacheWriteTokens / 1_000_000) * cacheWriteRatePerM +
      (uncachedInputTokens / 1_000_000) * rates.inputPerM;
    const outputCostUsd = (turnOutput / 1_000_000) * rates.outputPerM;
    const turnCostUsd = inputCostUsd + outputCostUsd;

    cumulativeCostUsd += turnCostUsd;
    totalInputTokens += totalTurnInput;
    totalCachedReadTokens += cachedReadTokens;
    totalCacheWriteTokens += cacheWriteTokens;
    totalUncachedInputTokens += uncachedInputTokens;
    totalOutputTokens += turnOutput;

    turnLog.push({
      turn: t,
      staticPrefixTokens,
      historyTokens,
      imageTokensInContext: activeImageTokens,
      totalInputTokens: totalTurnInput,
      cachedReadTokens,
      cacheWriteTokens,
      uncachedInputTokens,
      outputTokens: turnOutput,
      turnCostUsd: round4(turnCostUsd),
      cumulativeCostUsd: round4(cumulativeCostUsd),
      cacheStatus,
      compactedThisTurn,
      imageInjectedThisTurn,
    });

    historyTokens += newTurnDeltaTokens + Math.round(avgOutputTokens * 0.55);
  }

  const sessionCostUsd = round4(cumulativeCostUsd);
  const sessionCostCny = round2(sessionCostUsd * usdToCny);
  const monthlyCostUsd = round2(cumulativeCostUsd * sessionsPerMonth);
  const monthlyCostCny = round2(monthlyCostUsd * usdToCny);

  return {
    rates,
    turns,
    sessionsPerMonth,
    usdToCny,
    cacheTtlMode,
    ttlMinutes,
    avgTurnGapMinutes,
    staticPrefixTokens,
    compactTurn,
    imageInjectionTurn,
    sessionCostUsd,
    sessionCostCny,
    monthlyCostUsd,
    monthlyCostCny,
    totalInputTokens,
    totalCachedReadTokens,
    totalCacheWriteTokens,
    totalUncachedInputTokens,
    totalOutputTokens,
    cacheHitTurns,
    cacheMissTurns,
    turnLog,
  };
}

/**
 * Computes exact `/compact` turn checkpoint minimizing total session spend across `4..T-2`.
 */
export function findOptimalCompactTurn(params = {}) {
  const turns = Math.round(clampNum(params.turns, 1, 100, 30));
  const noCompactSim = simulateSingleTrajectory({ ...params, compactTurn: 0 });

  if (turns < 8) {
    return {
      modelId: noCompactSim.rates.id,
      turns,
      bestTurn: 0,
      noCompactSessionUsd: noCompactSim.sessionCostUsd,
      bestSessionUsd: noCompactSim.sessionCostUsd,
      noCompactMonthlyUsd: noCompactSim.monthlyCostUsd,
      bestMonthlyUsd: noCompactSim.monthlyCostUsd,
      savingsPerSessionUsd: 0,
      savingsPct: 0,
      recommendation: `Session length (${turns} turns) is under 8 turns; compaction overhead is unnecessary.`,
      candidates: [
        {
          turn: 0,
          sessionCostUsd: noCompactSim.sessionCostUsd,
          monthlyCostUsd: noCompactSim.monthlyCostUsd,
          totalInputTokens: noCompactSim.totalInputTokens,
        },
      ],
    };
  }

  const candidates = [
    {
      turn: 0,
      sessionCostUsd: noCompactSim.sessionCostUsd,
      monthlyCostUsd: noCompactSim.monthlyCostUsd,
      totalInputTokens: noCompactSim.totalInputTokens,
    },
  ];

  let bestTurn = 0;
  let bestSim = noCompactSim;

  for (let cand = 4; cand <= turns - 2; cand += 1) {
    const sim = simulateSingleTrajectory({ ...params, compactTurn: cand });
    candidates.push({
      turn: cand,
      sessionCostUsd: sim.sessionCostUsd,
      monthlyCostUsd: sim.monthlyCostUsd,
      totalInputTokens: sim.totalInputTokens,
    });
    if (sim.sessionCostUsd < bestSim.sessionCostUsd - 1e-6) {
      bestTurn = cand;
      bestSim = sim;
    }
  }

  const savingsPerSessionUsd = round4(Math.max(0, noCompactSim.sessionCostUsd - bestSim.sessionCostUsd));
  const savingsPct =
    noCompactSim.sessionCostUsd > 0
      ? round2((savingsPerSessionUsd / noCompactSim.sessionCostUsd) * 100)
      : 0;

  return {
    modelId: noCompactSim.rates.id,
    turns,
    bestTurn,
    noCompactSessionUsd: noCompactSim.sessionCostUsd,
    bestSessionUsd: bestSim.sessionCostUsd,
    noCompactMonthlyUsd: noCompactSim.monthlyCostUsd,
    bestMonthlyUsd: bestSim.monthlyCostUsd,
    savingsPerSessionUsd,
    savingsPct,
    recommendation:
      bestTurn > 0
        ? `Run /compact before Turn ${bestTurn} to cut session cost from $${noCompactSim.sessionCostUsd.toFixed(4)} to $${bestSim.sessionCostUsd.toFixed(4)} (-${savingsPct.toFixed(1)}%).`
        : 'Keep single-pass history without compaction under current parameters.',
    candidates,
  };
}

/**
 * Simulates Baseline vs Optimized multi-turn session cost across 9 LLM pricing tiers.
 */
export function simulateAgentSessionCost(params = {}) {
  const usdToCny = clampNum(params.usdToCny, 1, 50, DEFAULT_USD_TO_CNY);
  const turns = Math.round(clampNum(params.turns, 1, 100, 32));
  const sessionsPerMonth = Math.round(clampNum(params.sessionsPerMonth, 1, 5000, 20));
  const systemRulesTokens = Math.round(clampNum(params.systemRulesTokens, 0, 500000, 6800));
  const mcpSchemaTokens = Math.round(clampNum(params.mcpSchemaTokens, 0, 500000, 25000));

  const prunedRulesTokens =
    params.prunedRulesTokens !== undefined
      ? Math.round(clampNum(params.prunedRulesTokens, 0, 500000, systemRulesTokens))
      : Math.round(systemRulesTokens * 0.52);

  const prunedMcpSchemaTokens =
    params.prunedMcpSchemaTokens !== undefined
      ? Math.round(clampNum(params.prunedMcpSchemaTokens, 0, 500000, mcpSchemaTokens))
      : Math.min(mcpSchemaTokens, 2600);

  const optimizedGapMinutes =
    params.optimizedGapMinutes !== undefined
      ? clampNum(params.optimizedGapMinutes, 0.1, 240, 2.5)
      : Math.min(clampNum(params.avgTurnGapMinutes, 0.1, 240, 6.5), 2.8);

  const baseline = simulateSingleTrajectory({
    ...params,
    turns,
    sessionsPerMonth,
    usdToCny,
    systemRulesTokens,
    mcpSchemaTokens,
    compactTurn: params.baselineCompactTurn || 0,
  });

  const optimalCompactOnOptimized = findOptimalCompactTurn({
    ...params,
    turns,
    sessionsPerMonth,
    usdToCny,
    systemRulesTokens: prunedRulesTokens,
    mcpSchemaTokens: prunedMcpSchemaTokens,
    avgTurnGapMinutes: optimizedGapMinutes,
    cacheHitProbability: 0.96,
    imageInjectionTurn: 0,
    imageTokens: 0,
  });

  const effectiveCompactTurn =
    params.compactTurn !== undefined
      ? Math.round(clampNum(params.compactTurn, 0, 100, optimalCompactOnOptimized.bestTurn))
      : optimalCompactOnOptimized.bestTurn;

  const optimized = simulateSingleTrajectory({
    ...params,
    turns,
    sessionsPerMonth,
    usdToCny,
    systemRulesTokens: prunedRulesTokens,
    mcpSchemaTokens: prunedMcpSchemaTokens,
    avgTurnGapMinutes: optimizedGapMinutes,
    cacheHitProbability: 0.96,
    imageInjectionTurn: params.keepImageInOptimized ? params.imageInjectionTurn : 0,
    imageTokens: params.keepImageInOptimized ? params.imageTokens : 0,
    compactTurn: effectiveCompactTurn,
  });

  const monthlySavedUsd = round2(Math.max(0, baseline.monthlyCostUsd - optimized.monthlyCostUsd));
  const monthlySavedCny = round2(monthlySavedUsd * usdToCny);
  const perSessionSavedUsd = round4(Math.max(0, baseline.sessionCostUsd - optimized.sessionCostUsd));
  const savingsPct =
    baseline.monthlyCostUsd > 0 ? round2((monthlySavedUsd / baseline.monthlyCostUsd) * 100) : 0;
  const tokenReductionPct =
    baseline.totalInputTokens > 0
      ? round2(((baseline.totalInputTokens - optimized.totalInputTokens) / baseline.totalInputTokens) * 100)
      : 0;

  const modelComparison = Object.keys(MODEL_PRICING_TIERS).map((mId) => {
    const mBase = simulateSingleTrajectory({
      ...params,
      modelId: mId,
      customRates: mId === params.modelId ? params.customRates : null,
      turns,
      sessionsPerMonth,
      usdToCny,
      systemRulesTokens,
      mcpSchemaTokens,
      compactTurn: 0,
    });
    const mOpt = simulateSingleTrajectory({
      ...params,
      modelId: mId,
      customRates: mId === params.modelId ? params.customRates : null,
      turns,
      sessionsPerMonth,
      usdToCny,
      systemRulesTokens: prunedRulesTokens,
      mcpSchemaTokens: prunedMcpSchemaTokens,
      avgTurnGapMinutes: optimizedGapMinutes,
      cacheHitProbability: 0.96,
      imageInjectionTurn: 0,
      imageTokens: 0,
      compactTurn: effectiveCompactTurn,
    });
    const saved = round2(Math.max(0, mBase.monthlyCostUsd - mOpt.monthlyCostUsd));
    return {
      modelId: mId,
      provider: mBase.rates.provider,
      labelEn: mBase.rates.labelEn,
      inputPerM: mBase.rates.inputPerM,
      outputPerM: mBase.rates.outputPerM,
      cacheReadPerM: mBase.rates.cacheReadPerM,
      baselineMonthlyUsd: mBase.monthlyCostUsd,
      optimizedMonthlyUsd: mOpt.monthlyCostUsd,
      monthlySavedUsd: saved,
      savingsPct: mBase.monthlyCostUsd > 0 ? round2((saved / mBase.monthlyCostUsd) * 100) : 0,
    };
  });

  const compactLabelEn =
    effectiveCompactTurn > 0 ? `compacting at Turn ${effectiveCompactTurn}` : 'lean turn hygiene';
  const headlineEn = `Pruning unused MCP schemas + ${compactLabelEn} + staying inside ${baseline.ttlMinutes || 5}m cache TTL cuts ${sessionsPerMonth}-session monthly spend from $${baseline.monthlyCostUsd.toFixed(2)} -> $${optimized.monthlyCostUsd.toFixed(2)}, saving ${savingsPct.toFixed(1)}%.`;

  const includeTurnLog = Boolean(params.includeTurnLog);
  const stripLog = (simObj) => {
    if (includeTurnLog) return simObj;
    const { turnLog, ...summaryOnly } = simObj;
    return { ...summaryOnly, turnCountSimulated: turnLog.length };
  };

  return {
    baseline: stripLog(baseline),
    optimized: stripLog(optimized),
    savings: {
      perSessionSavedUsd,
      monthlySavedUsd,
      monthlySavedCny,
      savingsPct,
      tokenReductionPct,
      effectiveCompactTurn,
      headlineEn,
    },
    optimalCompactTurn: optimalCompactOnOptimized.bestTurn,
    modelComparison,
  };
}

function parseMarkdownRuleSections(filePath, content) {
  const lines = String(content || '').split(/\r?\n/);
  const sections = [];
  let curTitle = '(Top Preamble)';
  let curLines = [];
  let curStartLine = 1;

  function flush(endLine) {
    const body = curLines.join('\n').trim();
    if (!body) return;
    const tokens = estimateTokens(body);

    let fenceChars = 0;
    let inFence = false;
    const fenceLines = [];
    for (const ln of curLines) {
      if (/^\s*```/.test(ln)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        fenceChars += ln.length;
        fenceLines.push(ln);
      }
    }
    const codeFenceTokens = fenceLines.length > 0 ? estimateTokens(fenceLines.join('\n')) : 0;

    sections.push({
      kind: 'rule_section',
      file: filePath,
      name: `${filePath} :: ${curTitle}`,
      sectionTitle: curTitle,
      startLine: curStartLine,
      endLine,
      tokens,
      codeFenceTokens,
      hasCodeBloat: codeFenceTokens >= 220 && fenceChars > 500,
    });
  }

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(ln);
    if (headingMatch) {
      flush(i);
      curTitle = headingMatch[2].trim();
      curLines = [ln];
      curStartLine = i + 1;
    } else {
      curLines.push(ln);
    }
  }
  flush(lines.length);

  if (sections.length === 0 && String(content || '').trim()) {
    sections.push({
      kind: 'rule_section',
      file: filePath,
      name: `${filePath} :: (Full File)`,
      sectionTitle: '(Full File)',
      startLine: 1,
      endLine: lines.length,
      tokens: estimateTokens(content),
      codeFenceTokens: 0,
      hasCodeBloat: false,
    });
  }

  return sections;
}

function normalizeInstructionFingerprint(line) {
  return String(line || '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
    .replace(/[`*_>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Audits `CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `.windsurfrules`, and `.mcp.json`
 * for 30-turn cumulative token cost, inline code-fence bloat, and cross-file duplicates.
 */
export function auditInstructionBloat(payload = {}) {
  const turns = Math.round(clampNum(payload.turns, 1, 100, 30));
  const sessionsPerMonth = Math.round(clampNum(payload.sessionsPerMonth, 1, 5000, 20));
  const rates = resolvePricingRates(payload.modelId || 'claude_sonnet_4_5', payload.customRates);
  const usdToCny = clampNum(payload.usdToCny, 1, 50, DEFAULT_USD_TO_CNY);

  const normalizedFiles = [];
  if (Array.isArray(payload.files)) {
    for (const f of payload.files) {
      if (f && f.path && typeof f.content === 'string' && f.content.trim().length > 0) {
        normalizedFiles.push({ path: String(f.path), content: f.content });
      }
    }
  }
  if (typeof payload.claudeMd === 'string' && payload.claudeMd.trim()) {
    normalizedFiles.push({ path: 'CLAUDE.md', content: payload.claudeMd });
  }
  if (typeof payload.agentsMd === 'string' && payload.agentsMd.trim()) {
    normalizedFiles.push({ path: 'AGENTS.md', content: payload.agentsMd });
  }
  if (typeof payload.cursorRules === 'string' && payload.cursorRules.trim()) {
    normalizedFiles.push({ path: '.cursorrules', content: payload.cursorRules });
  }
  if (typeof payload.windsurfRules === 'string' && payload.windsurfRules.trim()) {
    normalizedFiles.push({ path: '.windsurfrules', content: payload.windsurfRules });
  }
  if (payload.mcpJson !== undefined && payload.mcpJson !== null && String(payload.mcpJson).trim() !== '') {
    const contentStr =
      typeof payload.mcpJson === 'string' ? payload.mcpJson : JSON.stringify(payload.mcpJson, null, 2);
    normalizedFiles.push({ path: '.mcp.json', content: contentStr });
  }

  const ruleSections = [];
  const mcpBreakdowns = [];
  const findings = [];
  const seenLines = new Map();
  const duplicateInstructions = [];

  let totalRulesTokens = 0;
  let totalMcpTokens = 0;

  for (const fileObj of normalizedFiles) {
    const lowerPath = fileObj.path.toLowerCase();
    const isMcpConfig = lowerPath.endsWith('.json') || lowerPath.includes('mcp');

    if (isMcpConfig) {
      const mcpRes = auditMcpSchemaTokens(fileObj.content, { turns, modelId: rates.id });
      totalMcpTokens += mcpRes.totalSchemaTokens;
      mcpBreakdowns.push({ file: fileObj.path, ...mcpRes });
      for (const iss of mcpRes.issues) {
        findings.push({
          severity: iss.severity,
          category: iss.code,
          file: fileObj.path,
          line: 1,
          savedTokensEst:
            iss.code === 'EAGER_MCP_SCHEMA_TAX'
              ? Math.round(mcpRes.totalSchemaTokens * 0.78)
              : Math.round(mcpRes.totalSchemaTokens * 0.15),
          messageEn: iss.message,
        });
      }
    } else {
      const secs = parseMarkdownRuleSections(fileObj.path, fileObj.content);
      for (const s of secs) {
        totalRulesTokens += s.tokens;
        ruleSections.push(s);
        if (s.hasCodeBloat) {
          findings.push({
            severity: 'medium',
            category: 'INLINE_CODE_EXAMPLE_BLOAT',
            file: fileObj.path,
            line: s.startLine,
            savedTokensEst: Math.round(s.codeFenceTokens * 0.85),
            messageEn: `Section "${s.sectionTitle}" embeds ~${s.codeFenceTokens} tokens of inline code examples; move reference snippets out of always-on rules.`,
          });
        }
      }

      const rawLines = fileObj.content.split(/\r?\n/);
      let inCodeFence = false;
      for (let idx = 0; idx < rawLines.length; idx += 1) {
        const raw = rawLines[idx];
        if (/^\s*```/.test(raw)) {
          inCodeFence = !inCodeFence;
          continue;
        }
        if (inCodeFence) continue;
        const fp = normalizeInstructionFingerprint(raw);
        const hasCjk = /[\u4e00-\u9fff]/.test(fp);
        if ((hasCjk && fp.length >= 12) || (!hasCjk && fp.length >= 28)) {
          const prev = seenLines.get(fp);
          const lineTokens = estimateTokens(raw);
          if (prev) {
            duplicateInstructions.push({
              fingerprint: fp.slice(0, 80),
              firstFile: prev.file,
              firstLine: prev.line,
              duplicateFile: fileObj.path,
              duplicateLine: idx + 1,
              wastedTokens: lineTokens,
            });
          } else {
            seenLines.set(fp, { file: fileObj.path, line: idx + 1 });
          }
        }
      }
    }
  }

  const totalDuplicateTokens = duplicateInstructions.reduce((a, d) => a + d.wastedTokens, 0);
  if (duplicateInstructions.length > 0) {
    findings.push({
      severity: 'high',
      category: 'DUPLICATE_RULES_ACROSS_FILES',
      file: duplicateInstructions[0].duplicateFile,
      line: duplicateInstructions[0].duplicateLine,
      savedTokensEst: totalDuplicateTokens,
      messageEn: `Detected ${duplicateInstructions.length} duplicated rule statement(s) across config files (~${totalDuplicateTokens} redundant tokens/turn); keep one canonical file and reference it.`,
    });
  }

  const rankedItems = [];
  for (const s of ruleSections) {
    const cumulativeTokens = s.tokens * turns;
    rankedItems.push({
      kind: 'rule_section',
      file: s.file,
      line: s.startLine,
      label: s.name,
      tokensPerTurn: s.tokens,
      cumulativeTokens,
      uncachedSessionUsd: round4((cumulativeTokens / 1_000_000) * rates.inputPerM),
      ttlMissSessionUsd: round4((cumulativeTokens / 1_000_000) * rates.cacheWrite5mPerM),
      cachedWarmSessionUsd: round4(
        (s.tokens / 1_000_000) * rates.cacheWrite5mPerM +
          ((s.tokens * Math.max(0, turns - 1)) / 1_000_000) * rates.cacheReadPerM
      ),
      flags: s.hasCodeBloat ? ['INLINE_CODE_BLOAT'] : [],
    });
  }

  for (const m of mcpBreakdowns) {
    for (const t of m.tools) {
      rankedItems.push({
        kind: 'mcp_tool',
        file: m.file,
        line: 1,
        label: `[MCP] ${t.server} :: ${t.name}`,
        tokensPerTurn: t.tokens,
        cumulativeTokens: t.cumulativeTokens,
        uncachedSessionUsd: t.uncachedSessionUsd,
        ttlMissSessionUsd: t.ttlMissSessionUsd,
        cachedWarmSessionUsd: t.cachedWarmSessionUsd,
        flags: t.flags || [],
      });
    }
  }

  rankedItems.sort((a, b) => b.tokensPerTurn - a.tokensPerTurn);

  const currentBaselineTokens = totalRulesTokens + totalMcpTokens;
  const codeBloatSavable = ruleSections.reduce(
    (a, s) => a + (s.hasCodeBloat ? Math.round(s.codeFenceTokens * 0.85) : 0),
    0
  );
  const mcpSavable =
    totalMcpTokens > 3000 ? Math.round(totalMcpTokens * 0.78) : Math.round(totalMcpTokens * 0.25);
  const savableTokensPerTurn = Math.min(
    Math.max(0, currentBaselineTokens - 900),
    totalDuplicateTokens + codeBloatSavable + mcpSavable
  );
  const recommendedSlimTokens = Math.max(0, currentBaselineTokens - savableTokensPerTurn);

  const baseline30TurnMissUsd = round4(
    ((currentBaselineTokens * turns) / 1_000_000) * rates.cacheWrite5mPerM
  );
  const baseline30TurnUncachedUsd = round4(
    ((currentBaselineTokens * turns) / 1_000_000) * rates.inputPerM
  );
  const slim30TurnWarmUsd = round4(
    (recommendedSlimTokens / 1_000_000) * rates.cacheWrite5mPerM +
      ((recommendedSlimTokens * Math.max(0, turns - 1)) / 1_000_000) * rates.cacheReadPerM
  );

  const monthlyPrefixMissUsd = round2(baseline30TurnMissUsd * sessionsPerMonth);
  const monthlyPrefixSlimWarmUsd = round2(slim30TurnWarmUsd * sessionsPerMonth);
  const monthlyPrefixSavedUsd = round2(Math.max(0, monthlyPrefixMissUsd - monthlyPrefixSlimWarmUsd));
  const monthlyPrefixSavedCny = round2(monthlyPrefixSavedUsd * usdToCny);

  return {
    modelId: rates.id,
    turns,
    sessionsPerMonth,
    scannedFileCount: normalizedFiles.length,
    totalRulesTokens,
    totalMcpTokens,
    currentBaselineTokens,
    recommendedSlimTokens,
    savableTokensPerTurn,
    duplicateCount: duplicateInstructions.length,
    duplicateInstructions,
    baseline30TurnUncachedUsd,
    baseline30TurnMissUsd,
    slim30TurnWarmUsd,
    monthlyPrefixMissUsd,
    monthlyPrefixSlimWarmUsd,
    monthlyPrefixSavedUsd,
    monthlyPrefixSavedCny,
    rankedItems,
    findings,
  };
}

export function collectWorkspaceAgentFiles(workspaceDir) {
  const absDir = path.resolve(workspaceDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Workspace directory not found: ${workspaceDir}`);
  }

  const found = [];
  const seenRel = new Set();

  for (const relCandidate of CANDIDATE_WORKSPACE_FILES) {
    const full = path.join(absDir, relCandidate);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const normalizedRel = relCandidate.replace(/\\/g, '/');
      if (!seenRel.has(normalizedRel)) {
        seenRel.add(normalizedRel);
        found.push({
          path: normalizedRel,
          content: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  }

  const cursorRulesDir = path.join(absDir, '.cursor', 'rules');
  if (fs.existsSync(cursorRulesDir) && fs.statSync(cursorRulesDir).isDirectory()) {
    for (const ent of fs.readdirSync(cursorRulesDir, { withFileTypes: true })) {
      if (ent.isFile() && /\.(md|mdc|txt)$/i.test(ent.name)) {
        const rel = `.cursor/rules/${ent.name}`;
        if (!seenRel.has(rel)) {
          seenRel.add(rel);
          found.push({
            path: rel,
            content: fs.readFileSync(path.join(cursorRulesDir, ent.name), 'utf8'),
          });
        }
      }
    }
  }

  return found.sort((a, b) => a.path.localeCompare(b.path));
}
