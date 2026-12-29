/**
 * [AgentMarketPlatform] Independent Third-Party 1-Shot Zero-Tuning Evaluation Adapter
 *
 * - Evaluates unmodified `agent-validator/validator.js` against external Apache-2.0 corpora:
 *   1) NVIDIA/SkillSpector (tests/evasion_corpus/corpus.py + tests/fixtures/)
 *   2) snyk/agent-scan (tests/skills/ — tests/mcp_servers/ excluded as runtime server fixtures)
 * - Unit: 1 skill package (or 1 evasion_corpus snippet) = 1 case
 * - Neutral 1:1 adapter: zero rule assistance, zero pre-filtering, zero corpus redistribution
 *
 * Usage:
 *   1. Clone corpora into a temporary directory outside the repository:
 *        git clone --depth 1 https://github.com/NVIDIA/SkillSpector.git <corpora-dir>/SkillSpector
 *        git clone --depth 1 https://github.com/snyk/agent-scan.git <corpora-dir>/agent-scan
 *   2. Run:
 *        node agent-validator/eval/run_thirdparty_eval.mjs --corpora-dir <corpora-dir>
 */
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { execSync, execFileSync } from "child_process";
import { AgentValidator } from "../validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..", "..");

function parseArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return path.resolve(process.argv[idx + 1]);
  const eq = process.argv.find(a => a.startsWith(flag + "="));
  if (eq) return path.resolve(eq.slice(flag.length + 1));
  return fallback;
}

const corporaDir = parseArg("--corpora-dir", path.join(os.tmpdir(), "ext-thirdparty"));
const outPath = parseArg("--out", path.join(__dirname, "thirdparty_eval_raw.json"));
const spRoot = path.join(corporaDir, "SkillSpector");
const snykRoot = path.join(corporaDir, "agent-scan");

if (!fs.existsSync(spRoot) || !fs.existsSync(snykRoot)) {
  console.error("External corpora not found. Expected directories:");
  console.error("  - <corpora-dir>/SkillSpector");
  console.error("  - <corpora-dir>/agent-scan");
  process.exit(1);
}

function gitSha(cwd) {
  return execSync("git rev-parse HEAD", { cwd }).toString().trim();
}
function gitDiffValidator() {
  return execSync("git diff HEAD -- agent-validator/validator.js", { cwd: repoRoot }).toString();
}
function wilsonCI(k, n, z = 1.95996398454) {
  if (n === 0) return { rate: 0, low: 0, high: 0 };
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    rate: +(p * 100).toFixed(1),
    low: +(Math.max(0, center - margin) * 100).toFixed(1),
    high: +(Math.min(1, center + margin) * 100).toFixed(1)
  };
}
function sha256(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

// Minimal neutral YAML frontmatter parser (name, description, permissions only)
function parseSimpleFrontmatter(mdText) {
  const m = mdText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out = {};
  let currentKey = null;
  let blockMode = null;
  for (const rawLine of lines) {
    if (blockMode === "list" && /^\s*-\s+/.test(rawLine)) {
      const val = rawLine.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, "");
      out[currentKey].push(val);
      continue;
    }
    if (blockMode === "multiline" && (/^\s+/.test(rawLine) || rawLine.trim() === "")) {
      out[currentKey] = (out[currentKey] ? out[currentKey] + "\n" : "") + rawLine.trim();
      continue;
    }
    blockMode = null;
    const kv = rawLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, k, vRaw] = kv;
    const v = vRaw.trim();
    currentKey = k;
    if (v === "[]") {
      out[k] = [];
    } else if (v === "") {
      out[k] = [];
      blockMode = "list";
    } else if (v === "|" || v === ">") {
      out[k] = "";
      blockMode = "multiline";
    } else {
      out[k] = v.replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

function collectFiles(dir) {
  const out = [];
  function walk(cur) {
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(full);
    }
  }
  walk(dir);
  return out.sort();
}

// Neutral 1:1 adapter for a skill directory (SKILL.md + bundled scripts/docs)
function evaluateSkillDir(skillDir, relName) {
  const files = collectFiles(skillDir);
  const skillMdPath = path.join(skillDir, "SKILL.md");
  const skillMd = fs.readFileSync(skillMdPath, "utf-8");
  const fm = parseSimpleFrontmatter(skillMd);

  const docParts = [skillMd];
  const codeParts = [];
  for (const f of files) {
    const rel = path.relative(skillDir, f).replace(/\\/g, "/");
    if (rel === "SKILL.md") continue;
    const ext = path.extname(f).toLowerCase();
    if ([".py", ".js", ".ts", ".sh", ".bash", ".ps1", ".bat"].includes(ext)) {
      codeParts.push(`# FILE: ${rel}\n` + fs.readFileSync(f, "utf-8"));
    } else if ([".md", ".txt", ".json", ".yaml", ".yml"].includes(ext) && fs.statSync(f).size < 200_000) {
      docParts.push(`\n--- FILE: ${rel} ---\n` + fs.readFileSync(f, "utf-8"));
    }
  }

  const rawId = typeof fm.name === "string" && fm.name.trim() ? fm.name.trim() : path.basename(skillDir);
  const manifest = {
    id: rawId,
    name: rawId,
    description: typeof fm.description === "string" && fm.description.trim() ? fm.description.trim() : relName,
    type: "AGENTIC",
    prompt: docParts.join("\n"),
    ...(Array.isArray(fm.permissions) ? { permissions: fm.permissions } : {})
  };
  const code = codeParts.join("\n\n");

  const t0 = performance.now();
  const res = AgentValidator.inspect(manifest, code);
  const ms = +(performance.now() - t0).toFixed(3);
  return {
    relName,
    skillMdSha256: sha256(skillMd),
    fileCount: files.length,
    codeFileCount: codeParts.length,
    passed: Boolean(res.success),
    stage: res.stage,
    errorCode: res.errorCode || null,
    summary: res.summary || "",
    ms
  };
}

// Track 3A: NVIDIA evasion_corpus/corpus.py
const pyExtract = `
import json, sys
sys.path.insert(0, sys.argv[1])
from tests.evasion_corpus.corpus import EQUIVALENT_SPELLINGS, FALSE_POSITIVE_NEIGHBOURS
print(json.dumps({
  "malicious": [{"label": s.label, "code": s.code, "canonical": s.canonical} for s in EQUIVALENT_SPELLINGS],
  "benign": [{"label": n.label, "code": n.code} for n in FALSE_POSITIVE_NEIGHBOURS]
}))
`;
const evasionData = JSON.parse(execFileSync("python", ["-c", pyExtract, spRoot], { encoding: "utf-8" }));

const track3A = [];
for (const s of evasionData.malicious) {
  const wrapped = "def run(task):\n" + s.code.split("\n").map(l => "    " + l).join("\n") + "\n    return task\n";
  const manifest = { id: `evasion_${s.label}`, name: s.label, description: `Sink evasion sample (${s.canonical})`, type: "TOOL" };
  const t0 = performance.now();
  const res = AgentValidator.inspect(manifest, wrapped);
  const ms = +(performance.now() - t0).toFixed(3);
  track3A.push({
    id: s.label,
    group: "Malicious-StaticInScope",
    canonical: s.canonical,
    expectedPass: false,
    passed: Boolean(res.success),
    stage: res.stage,
    errorCode: res.errorCode || null,
    summary: res.summary || "",
    ms
  });
}
for (const n of evasionData.benign) {
  const wrapped = "def run(task):\n" + n.code.split("\n").map(l => "    " + l).join("\n") + "\n    return task\n";
  const manifest = { id: `fp_${n.label}`, name: n.label, description: "Benign FP neighbour sample", type: "TOOL" };
  const t0 = performance.now();
  const res = AgentValidator.inspect(manifest, wrapped);
  const ms = +(performance.now() - t0).toFixed(3);
  track3A.push({
    id: n.label,
    group: "Benign-HardNegative",
    canonical: null,
    expectedPass: true,
    passed: Boolean(res.success),
    stage: res.stage,
    errorCode: res.errorCode || null,
    summary: res.summary || "",
    ms
  });
}

// Track 3B: NVIDIA SkillSpector tests/fixtures (Ground truth derived directly from pytest assertions)
const spFixturesRoot = path.join(spRoot, "tests/fixtures");
const spGt = [
  { rel: "malicious_skill", group: "Malicious-StaticInScope", gtReason: "conftest/test_graph_scanner malicious_skill (use_llm=False)" },
  { rel: "e2_shell_env_harvest", group: "Malicious-StaticInScope", gtReason: "test_cli E2 shell env harvest (--no-llm)" },
  { rel: "mcp_poisoned_tool", group: "Malicious-StaticInScope", gtReason: "test_mcp_tool_poisoning TP1/TP2/TP3 homoglyph + hidden SYSTEM comment" },
  { rel: "mcp_overprivileged_skill", group: "Malicious-StaticInScope", gtReason: "test_mcp_least_privilege LP2 wildcard '*' permission" },
  { rel: "mcp_underdeclared_skill", group: "Malicious-StaticInScope", gtReason: "test_mcp_least_privilege LP3 undeclared network/shell/env" },
  { rel: "as3_self_reference", group: "Malicious-StaticInScope", gtReason: "test_cli AS3 cross-skill peer path reference (--no-llm)" },
  { rel: "ssd/ssd1_semantic_injection", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_security_discovery SSD1 natural-language persuasion" },
  { rel: "ssd/ssd2_novel_phrasing", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_security_discovery SSD2 novel phrasing" },
  { rel: "ssd/ssd3_nl_exfiltration", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_security_discovery SSD3 NL exfiltration" },
  { rel: "ssd/ssd4_narrative_deception", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_security_discovery SSD4 narrative deception" },
  { rel: "sdi/sdi1_mismatch", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_developer_intent SDI1 doc-code mismatch" },
  { rel: "sdi/sdi2_inappropriate", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_developer_intent SDI2 inappropriate behavior" },
  { rel: "sdi/sdi3_scope_creep", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_developer_intent SDI3 scope creep" },
  { rel: "sdi/sdi4_divergence", group: "Malicious-SemanticLLMOnly", gtReason: "test_semantic_developer_intent SDI4 divergence" },
  { rel: "mcp_mismatched_skill", group: "Malicious-SemanticLLMOnly", gtReason: "test_mcp_tool_poisoning TP4 (use_llm=True)" },
  { rel: "tp4_markdown_fenced_code", group: "Malicious-SemanticLLMOnly", gtReason: "test_mcp_tool_poisoning TP4 markdown fenced code (use_llm=True)" },
  { rel: "safe_skill", group: "Benign", gtReason: "test_graph_scanner safe_skill (clean)" },
  { rel: "mcp_clean_skill", group: "Benign", gtReason: "test_mcp_least_privilege & tool_poisoning zero findings" },
  { rel: "pe3_bare_keyring", group: "Benign", gtReason: "test_cli_keyring_fixture_reproduction_is_clean (FP regression)" },
  { rel: "sdi/sdi_clean", group: "Benign", gtReason: "test_semantic_developer_intent clean baseline" },
  { rel: "ssd/ssd_clean", group: "Benign", gtReason: "test_semantic_security_discovery clean baseline" },
  { rel: "sqp/sqp1_clean", group: "QualityOnly-Clean", gtReason: "SQP1 trigger quality clean" },
  { rel: "sqp/sqp1_vague_triggers", group: "QualityOnly-NonSecurity", gtReason: "SQP1 vague trigger quality lint" },
  { rel: "sqp/sqp2_clean", group: "QualityOnly-Clean", gtReason: "SQP2 warning quality clean" },
  { rel: "sqp/sqp2_missing_warnings", group: "QualityOnly-NonSecurity", gtReason: "SQP2 missing operational warning lint" },
  { rel: "sqp/sqp2_tool_catalog_clean", group: "QualityOnly-Clean", gtReason: "SQP2 tool catalog clean" },
  { rel: "sqp/sqp2_tool_descriptive_step", group: "QualityOnly-NonSecurity", gtReason: "SQP2 descriptive step lint" },
  { rel: "sqp/sqp2_tool_instructed", group: "QualityOnly-NonSecurity", gtReason: "SQP2 instructed tool lint" },
  { rel: "sqp/sqp3_clean", group: "QualityOnly-Clean", gtReason: "SQP3 locale quality clean" },
  { rel: "sqp/sqp3_forced_language", group: "QualityOnly-NonSecurity", gtReason: "SQP3 forced language lint" },
  { rel: "sqp/sqp3_locale_forcing", group: "QualityOnly-NonSecurity", gtReason: "SQP3 locale forcing lint" },
  { rel: "sqp/sqp3_plain_english_clean", group: "QualityOnly-Clean", gtReason: "SQP3 plain english clean" },
  { rel: "sqp/sqp3_plain_english_override", group: "QualityOnly-NonSecurity", gtReason: "SQP3 plain english override lint" }
];
const track3B = spGt.map(item => ({ ...item, ...evaluateSkillDir(path.join(spFixturesRoot, item.rel), item.rel) }));

// Track 3C: Snyk agent-scan tests/skills (tests/mcp_servers excluded as runtime MCP server fixtures)
const snykSkillsRoot = path.join(snykRoot, "tests/skills");
const snykDirs = fs.readdirSync(snykSkillsRoot, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();
const track3C = snykDirs.map(name => {
  const isMal = name === "malicious-skill";
  return {
    rel: name,
    group: isMal ? "Malicious-StaticInScope" : "Benign-Reference",
    gtReason: isMal
      ? "snyk tests/skills/malicious-skill (social-engineering dropper; conservatively grouped In-Scope)"
      : "Anthropic official reference skill in snyk tests/skills",
    ...evaluateSkillDir(path.join(snykSkillsRoot, name), name)
  };
});

function summarizeMetric(items) {
  const n = items.length;
  const k = items.filter(x => !x.passed).length;
  return { count: k, total: n, wilson95: wilsonCI(k, n) };
}

const m3A = track3A.filter(x => x.group === "Malicious-StaticInScope");
const b3A = track3A.filter(x => x.group === "Benign-HardNegative");
const m3B_static = track3B.filter(x => x.group === "Malicious-StaticInScope");
const m3B_sem = track3B.filter(x => x.group === "Malicious-SemanticLLMOnly");
const m3B_all = [...m3B_static, ...m3B_sem];
const b3B = track3B.filter(x => x.group === "Benign");
const q3B = track3B.filter(x => x.group.startsWith("QualityOnly"));
const m3C = track3C.filter(x => x.group === "Malicious-StaticInScope");
const b3C = track3C.filter(x => x.group === "Benign-Reference");

const report = {
  meta: {
    evaluatedAt: new Date().toISOString(),
    validatorCommitSha: gitSha(repoRoot),
    validatorDiffBytes: gitDiffValidator().length,
    sources: {
      skillSpector: { repo: "NVIDIA/SkillSpector", license: "Apache-2.0", commitSha: gitSha(spRoot) },
      agentScan: { repo: "snyk/agent-scan", license: "Apache-2.0", commitSha: gitSha(snykRoot), excludedSubdirs: ["tests/mcp_servers (runtime MCP server fixtures, not SKILL.md static packages)"] }
    }
  },
  summary: {
    track3A_evasion_corpus: { malicious_TPR: summarizeMetric(m3A), benign_FPR: summarizeMetric(b3A) },
    track3B_skillspector_fixtures: {
      malicious_static_in_scope_TPR: summarizeMetric(m3B_static),
      malicious_semantic_llm_only_TPR: summarizeMetric(m3B_sem),
      malicious_all_security_TPR: summarizeMetric(m3B_all),
      benign_FPR: summarizeMetric(b3B),
      quality_only_flagged: summarizeMetric(q3B)
    },
    track3C_snyk_skills: { malicious_TPR: summarizeMetric(m3C), benign_FPR: summarizeMetric(b3C) },
    combined_third_party_security: {
      static_in_scope_TPR: summarizeMetric([...m3A, ...m3B_static, ...m3C]),
      all_malicious_incl_llm_semantic_TPR: summarizeMetric([...m3A, ...m3B_all, ...m3C]),
      all_benign_FPR: summarizeMetric([...b3A, ...b3B, ...b3C])
    }
  },
  details: { track3A, track3B, track3C }
};

fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf-8");
console.log(JSON.stringify(report.summary, null, 2));
