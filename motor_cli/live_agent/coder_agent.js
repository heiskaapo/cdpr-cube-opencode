'use strict';

// Muse Ember 1.1 Coding Agent (System 3)
// Modifies operational CDPR software safely inside the repo when routed by
// GPT-Live-1.2 / Muse OPS. Never has motor-motion tools and never reads/writes .env.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const LIVE_DIR = __dirname;
const BLOCKED_BASENAMES = new Set(['.env', '.env.local', '.env.production']);
const BLOCKED_SEGMENTS = new Set(['.git', 'node_modules', '.history']);

function resolveSafePath(relPath) {
  const cleaned = String(relPath || '.').replace(/\\/g, '/').replace(/^\/+/, '');
  const abs = path.resolve(REPO_ROOT, cleaned || '.');
  const rel = path.relative(REPO_ROOT, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes repository: ${relPath}`);
  }
  const parts = rel.split(path.sep).filter(Boolean);
  for (const part of parts) {
    if (BLOCKED_SEGMENTS.has(part)) throw new Error(`Access blocked for path segment: ${part}`);
  }
  if (parts.length && BLOCKED_BASENAMES.has(parts[parts.length - 1].toLowerCase())) {
    throw new Error(`Refusing access to secret file: ${relPath}`);
  }
  return { abs, rel: rel.replace(/\\/g, '/') || '.' };
}

function syntaxCheckJs(absPath) {
  const lower = absPath.toLowerCase();
  if (lower.endsWith('.json')) {
    try {
      JSON.parse(fs.readFileSync(absPath, 'utf8'));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `Invalid JSON: ${e.message}` };
    }
  }
  if (!lower.endsWith('.js')) return { ok: true };
  try {
    execFileSync(process.execPath, ['--check', absPath], { timeout: 5000, stdio: 'pipe' });
    return { ok: true };
  } catch (e) {
    const err = (e.stderr && e.stderr.toString('utf8')) || e.message;
    return { ok: false, error: err.trim().slice(0, 600) };
  }
}

function checkBoardsJsonWarnings(absPath) {
  if (path.basename(absPath).toLowerCase() !== 'boards.json') return null;
  try {
    const cfg = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    const seen = new Map();
    const dups = [];
    for (const b of cfg.boards || []) {
      for (const m of b.motors || []) {
        const id = (Number(b.board) - 1) * 2 + Number(m.ch);
        if (seen.has(m.corner)) dups.push(`${m.corner} (M${seen.get(m.corner)} & M${id})`);
        else seen.set(m.corner, id);
      }
    }
    if (dups.length) {
      return `Duplicate corner assignments in boards.json: ${dups.join(', ')}. Make sure to complete the swap on the other motor too!`;
    }
  } catch {}
  return null;
}

const WORKER_RESTART_FILES = new Set([
  'motor_cli/live_agent/rig.js',
  'motor_cli/live_agent/rig_worker.js',
  'motor_cli/xiao_boards.js',
]);
const HOT_RELOAD_FILES = new Set([
  'motor_cli/boards.json',
  'motor_cli/robot_kinematics.json',
  'motor_cli/cdpr_kinematics.js',
]);

const CODER_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and folders inside a repository directory (e.g. "motor_cli", "motor_cli/live_agent", ".agents/skills").',
      parameters: {
        type: 'object',
        properties: {
          dir: { type: 'string', description: 'Relative directory path inside cdpr-robot (default "motor_cli")' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text/source file inside cdpr-robot with 1-based line numbers. Use startLine/endLine for large files.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path inside cdpr-robot (e.g. "motor_cli/live_agent/rig.js")' },
          startLine: { type: 'integer', description: '1-based start line (default 1)' },
          endLine: { type: 'integer', description: '1-based inclusive end line (default startLine+199, max 250 lines)' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Case-insensitive substring search across source files in a repo subfolder (default "motor_cli"). Returns matching file:line snippets.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Substring to search for' },
          dir: { type: 'string', description: 'Relative directory to search (default "motor_cli")' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Apply an exact target->replacement edit to a file inside cdpr-robot. For .js files, automatically runs `node --check` and reverts if syntax is invalid.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path inside cdpr-robot' },
          target: { type: 'string', description: 'Exact existing text to replace (must match uniquely)' },
          replacement: { type: 'string', description: 'New text to substitute' },
        },
        required: ['path', 'target', 'replacement'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_robot_status',
      description: 'Read-only live snapshot of robot pose, boards, motors, IMU, and vision (useful when diagnosing operational faults).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Inspect git status and diff for modified operational files in cdpr-robot.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional relative path filter (default "motor_cli")' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_operational_update',
      description: 'Apply edited operational code WITHOUT dropping the GPT-Live-1.2 voice connection. For boards.json / kinematics / config changes, hot-reloads inside rig_worker.js (<50 ms, COM ports stay open). Set restartWorker=true after editing rig.js, rig_worker.js, or xiao_boards.js to cleanly restart ONLY the isolated operational motor worker while voice stays 100% connected (LIVE disarms for safety).',
      parameters: {
        type: 'object',
        properties: {
          restartWorker: { type: 'boolean', description: 'true to restart the isolated rig_worker.js process cleanly without dropping voice; false for instant in-place config/kinematics reload' },
          restartServer: { type: 'boolean', description: 'Alias for restartWorker (restarts only the isolated operational worker so voice never drops)' },
          reason: { type: 'string', description: 'Short summary of what changed' },
        },
        additionalProperties: false,
      },
    },
  },
];

const CODER_SYSTEM_PROMPT = `You are the **CDPR Coding Agent** (Muse Ember 1.1), one of two specialized backend agents behind the GPT-Live-1.2 voice interface:
- The **Operational Agent** runs the physical motors and reads live sensors.
- **You (the Coding Agent)** inspect, diagnose, and modify the operational software inside the \`cdpr-robot\` repository when the user reports a fault or asks to change behavior.

Key operational files (ISOLATED from the permanent GPT-Live voice host \`server.js\`):
- \`motor_cli/live_agent/rig.js\` & \`rig_worker.js\`: isolated operational motor worker (25 Hz IK loop, constant-feed tightening, moveTo/jog/hold/freeze, board connection). Editing these and calling \`apply_operational_update({ restartWorker: true })\` restarts ONLY the worker — the GPT-Live voice call NEVER drops!
- \`motor_cli/cdpr_kinematics.js\` & \`motor_cli/robot_kinematics.json\`: anchor/lug geometry, bounds, wrench feasibility, tuning (hot-reloads in-place without dropping COM ports).
- \`motor_cli/boards.json\`: XIAO RP2040 board serials, corners, reelDir, fixedMres (Board 2 M4 is STEP/DIR 1/32 — never break this; hot-reloads in-place).
- \`motor_cli/live_agent/index.html\` & \`.agents/skills/cdpr-live-voice/SKILL.md\`: read live from disk (no restart needed).
- \`motor_cli/live_agent/server.js\`: permanent GPT-Live voice host. Avoid modifying \`server.js\` for motor/motion changes so voice never needs a host restart; keep motor behavior inside \`rig.js\` / \`rig_worker.js\` / \`boards.json\` / \`cdpr_kinematics.js\`.

Rules:
1. A live snapshot of \`motor_cli/boards.json\` and the \`motor_cli/live_agent/\` file list is ALREADY pre-injected below — skip redundant \`list_files\` / \`read_file\` calls when you already have the exact text, and batch multiple independent \`read_file\` or \`edit_file\` calls in a SINGLE turn to minimize latency!
2. Always read any other target file BEFORE editing it. Never guess unseen line contents.
3. Keep edits minimal, clean, and surgical. Never weaken safety invariants (ARM LIVE gate, Spacebar/STOP freeze, single-op queue, Board 2 M4 1/32 fixedMres, no .env access).
4. When swapping or reassigning corners in \`motor_cli/boards.json\`, ALWAYS update ALL affected boards in one turn so all 8 corners (TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BR, BOT_BR, TOP_BL, BOT_BL) stay unique.
5. ALWAYS call \`apply_operational_update\` after editing ANY operational file (\`boards.json\`, \`robot_kinematics.json\`, \`cdpr_kinematics.js\` -> \`restartWorker: false\` for instant in-place reload; \`rig.js\`, \`rig_worker.js\`, \`xiao_boards.js\` -> \`restartWorker: true\` to restart ONLY the isolated operational worker with zero voice drop).
6. End with a crisp 1–3 sentence spoken summary of exactly what you changed, verified, and reloaded/restarted.`;

async function executeCoderTool(name, args, hooks = {}) {
  const a = args || {};
  switch (name) {
    case 'list_files': {
      const { abs, rel } = resolveSafePath(a.dir || 'motor_cli');
      const entries = fs.readdirSync(abs, { withFileTypes: true })
        .filter((d) => !BLOCKED_SEGMENTS.has(d.name) && !BLOCKED_BASENAMES.has(d.name.toLowerCase()))
        .map((d) => (d.isDirectory() ? `${d.name}/` : d.name))
        .sort();
      return { dir: rel, entries: entries.slice(0, 120) };
    }
    case 'read_file': {
      const { abs, rel } = resolveSafePath(a.path);
      const raw = fs.readFileSync(abs, 'utf8');
      const lines = raw.split(/\r?\n/);
      const start = Math.max(1, Number(a.startLine) || 1);
      const end = Math.min(lines.length, Number(a.endLine) || (start + 199), start + 249);
      const slice = lines.slice(start - 1, end).map((l, i) => `${start + i}: ${l}`).join('\n');
      return { path: rel, totalLines: lines.length, startLine: start, endLine: end, content: slice.slice(0, 12000) };
    }
    case 'search_code': {
      const query = String(a.query || '').trim();
      if (!query) throw new Error('query is required');
      const { abs, rel } = resolveSafePath(a.dir || 'motor_cli');
      const needle = query.toLowerCase();
      const matches = [];
      const exts = new Set(['.js', '.json', '.html', '.md', '.cmd', '.ino']);
      function walk(dirPath, depth) {
        if (depth > 4 || matches.length >= 30) return;
        for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
          if (BLOCKED_SEGMENTS.has(ent.name) || BLOCKED_BASENAMES.has(ent.name.toLowerCase())) continue;
          const full = path.join(dirPath, ent.name);
          if (ent.isDirectory()) { walk(full, depth + 1); continue; }
          if (!exts.has(path.extname(ent.name).toLowerCase())) continue;
          let text;
          try {
            const st = fs.statSync(full);
            if (st.size > 400 * 1024) continue;
            text = fs.readFileSync(full, 'utf8');
          } catch { continue; }
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(needle)) {
              matches.push({
                file: path.relative(REPO_ROOT, full).replace(/\\/g, '/'),
                line: i + 1,
                text: lines[i].trim().slice(0, 160),
              });
              if (matches.length >= 30) return;
            }
          }
        }
      }
      walk(abs, 0);
      return { dir: rel, query, count: matches.length, matches };
    }
    case 'edit_file': {
      const { abs, rel } = resolveSafePath(a.path);
      const target = String(a.target ?? '');
      const replacement = String(a.replacement ?? '');
      if (!target) throw new Error('target must be non-empty');
      const before = fs.readFileSync(abs, 'utf8');
      const first = before.indexOf(target);
      if (first < 0) throw new Error(`target text not found in ${rel}`);
      if (before.indexOf(target, first + 1) >= 0) {
        throw new Error(`target text appears multiple times in ${rel} — include more surrounding context`);
      }
      const after = before.slice(0, first) + replacement + before.slice(first + target.length);
      fs.writeFileSync(abs, after, 'utf8');
      const check = syntaxCheckJs(abs);
      if (!check.ok) {
        fs.writeFileSync(abs, before, 'utf8');
        throw new Error(`Validation failed in ${rel} (edit reverted): ${check.error}`);
      }
      if (typeof hooks.onFileEdited === 'function') hooks.onFileEdited(rel);
      const warning = checkBoardsJsonWarnings(abs);
      return {
        ok: true,
        path: rel,
        syntaxChecked: abs.toLowerCase().endsWith('.js') || abs.toLowerCase().endsWith('.json'),
        deltaChars: after.length - before.length,
        ...(warning ? { warning } : {}),
      };
    }
    case 'get_robot_status': {
      if (typeof hooks.getRobotStatus !== 'function') return { error: 'status hook unavailable' };
      return await hooks.getRobotStatus();
    }
    case 'git_diff': {
      const { rel } = resolveSafePath(a.path || 'motor_cli');
      const status = execFileSync('git', ['status', '--short', '--', rel], { cwd: REPO_ROOT, timeout: 5000 }).toString('utf8').trim();
      const diff = execFileSync('git', ['diff', '--', rel], { cwd: REPO_ROOT, timeout: 5000 }).toString('utf8').slice(0, 5000);
      return { path: rel, status, diff };
    }
    case 'apply_operational_update': {
      // Syntax-check core operational JS files before reloading/restarting worker
      for (const relJs of ['motor_cli/live_agent/rig.js', 'motor_cli/live_agent/rig_worker.js', 'motor_cli/cdpr_kinematics.js']) {
        const chk = syntaxCheckJs(path.join(REPO_ROOT, relJs));
        if (!chk.ok) throw new Error(`Refusing update — syntax error in ${relJs}: ${chk.error}`);
      }
      const wantRestart = Boolean(a.restartWorker || a.restartServer);
      const reason = String(a.reason || 'operational code updated');
      if (wantRestart) {
        if (typeof hooks.onRestartWorker !== 'function') {
          throw new Error('Isolated worker restart hook unavailable');
        }
        const info = await hooks.onRestartWorker(reason);
        return {
          applied: true,
          mode: 'worker_restarted',
          voiceConnectionKept: true,
          note: 'Only the isolated operational rig_worker restarted; GPT-Live voice stayed connected. LIVE is disarmed for safety.',
          reason,
          ...info,
        };
      }
      const reloaded = typeof hooks.onHotReload === 'function' ? await hooks.onHotReload(reason) : { hotReloaded: true };
      return { applied: true, mode: 'hot_reload', voiceConnectionKept: true, reason, ...reloaded };
    }
    default:
      throw new Error(`unknown coder tool ${name}`);
  }
}

async function runCoderAgent({
  task,
  history = [],
  metaKey,
  model = 'muse-ember-1.1',
  reasoning = 'max',
  hooks = {},
}) {
  if (!metaKey) throw new Error('MODEL_API_KEY is not configured for Muse Coder');

  // Pre-inject boards.json and live_agent file listing (<2 ms) so CODER skips 1-2 LLM round-trips
  let preloadedContext = '';
  try {
    const boardsRaw = fs.readFileSync(path.join(REPO_ROOT, 'motor_cli', 'boards.json'), 'utf8');
    const liveFiles = fs.readdirSync(LIVE_DIR).filter((n) => !BLOCKED_BASENAMES.has(n.toLowerCase())).sort();
    preloadedContext = `\n\nPre-loaded live_agent files: ${liveFiles.join(', ')}\nPre-loaded motor_cli/boards.json:\n${boardsRaw}`;
  } catch {}

  const messages = [
    { role: 'system', content: CODER_SYSTEM_PROMPT },
    ...history.slice(-8),
    {
      role: 'user',
      content: `Coding task routed from GPT-Live / Operational Agent:\n${task}${preloadedContext}\n\nInspect/edit cleanly (batch tool calls in parallel when possible), verify syntax, apply update, and report back briefly.`,
    },
  ];

  const editedFiles = [];
  let appliedUpdate = false;
  let hotReloaded = false;
  let workerRestarted = false;
  let restartReason = '';
  const localHooks = {
    getRobotStatus: hooks.getRobotStatus,
    onFileEdited: (rel) => {
      if (!editedFiles.includes(rel)) editedFiles.push(rel);
      if (hooks.onFileEdited) hooks.onFileEdited(rel);
    },
    onHotReload: async (reason) => {
      appliedUpdate = true;
      hotReloaded = true;
      return hooks.onHotReload ? hooks.onHotReload(reason) : { hotReloaded: true };
    },
    onRestartWorker: async (reason) => {
      appliedUpdate = true;
      workerRestarted = true;
      restartReason = reason;
      return hooks.onRestartWorker ? hooks.onRestartWorker(reason) : { restartedWorker: true };
    },
  };

  let finalText = '';
  for (let step = 0; step < 12; step++) {
    const res = await fetch('https://api.meta.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        tools: CODER_TOOLS,
        tool_choice: 'auto',
        reasoning_effort: reasoning,
      }),
      signal: AbortSignal.timeout(120000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) {
      const detail = json && json.error && json.error.message ? json.error.message : text.slice(0, 300);
      throw new Error(`Meta API (Coder) ${res.status}: ${detail}`);
    }
    const choice = json && json.choices && json.choices[0];
    if (!choice || !choice.message) throw new Error('Meta API (Coder) returned no message');
    const msg = choice.message;
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      finalText = (msg.content || '').trim();
      break;
    }
    messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
    for (const call of calls) {
      const name = call.function && call.function.name;
      let pargs = {};
      try { pargs = JSON.parse((call.function && call.function.arguments) || '{}'); } catch {}
      console.log(`[tool:coder] ${name} ${JSON.stringify(pargs).slice(0, 220)}`);
      if (hooks.onToolCall) hooks.onToolCall(name, pargs);
      let out;
      try {
        out = await executeCoderTool(name, pargs, localHooks);
      } catch (e) {
        out = { error: String((e && e.message) || e) };
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, 12000) });
    }
  }

  // Guarantee edits are never stranded on disk if Muse forgot to call apply_operational_update
  if (editedFiles.length && !appliedUpdate) {
    const needsWorkerRestart = editedFiles.some((f) => WORKER_RESTART_FILES.has(f));
    const needsHotReload = editedFiles.some((f) => HOT_RELOAD_FILES.has(f));
    if (needsWorkerRestart) {
      await executeCoderTool('apply_operational_update', {
        restartWorker: true,
        reason: `Auto-restarting isolated worker after editing ${editedFiles.join(', ')}`,
      }, localHooks);
    } else if (needsHotReload) {
      await executeCoderTool('apply_operational_update', {
        restartWorker: false,
        reason: `Auto-reloading after editing ${editedFiles.join(', ')}`,
      }, localHooks);
    }
  }

  return {
    summary: finalText || 'Coding task completed.',
    editedFiles,
    hotReloaded,
    workerRestarted,
    voiceConnectionKept: true,
    restartReason,
  };
}

module.exports = {
  CODER_TOOLS,
  executeCoderTool,
  runCoderAgent,
  REPO_ROOT,
};
