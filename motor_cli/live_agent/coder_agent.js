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
  if (!absPath.toLowerCase().endsWith('.js')) return { ok: true };
  try {
    execFileSync(process.execPath, ['--check', absPath], { timeout: 5000, stdio: 'pipe' });
    return { ok: true };
  } catch (e) {
    const err = (e.stderr && e.stderr.toString('utf8')) || e.message;
    return { ok: false, error: err.trim().slice(0, 600) };
  }
}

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
      description: 'Apply edited operational code. For kinematics/config changes, reloads in-place without dropping COM ports. Set restartServer=true after editing rig.js or server.js so cdpr-live cleanly restarts with the new code (motors stay safely frozen and disarmed).',
      parameters: {
        type: 'object',
        properties: {
          restartServer: { type: 'boolean', description: 'true if rig.js or server.js was edited and needs a clean process reload; false for index.html, SKILL.md, or kinematics reload' },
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

Key operational files:
- \`motor_cli/live_agent/rig.js\`: 25 Hz IK control loop, StepSynchronizer, moveTo/jog/tighten/hold/freeze, board connection.
- \`motor_cli/live_agent/server.js\`: GPT-Live bridge, 11 operational tools, clamps/limits, safety gates, sideband delegation.
- \`motor_cli/live_agent/index.html\`: 50/50 3D simulation + camera console UI.
- \`motor_cli/cdpr_kinematics.js\` & \`motor_cli/robot_kinematics.json\`: anchor/lug geometry, bounds, wrench feasibility, tuning.
- \`motor_cli/boards.json\`: XIAO RP2040 board serials, corners, reelDir, fixedMres (Board 2 M4 is STEP/DIR 1/32 — never break this).
- \`.agents/skills/cdpr-live-voice/SKILL.md\`: operational instructions fed to the Operational Agent.

Rules:
1. Always read the relevant code BEFORE editing. Never guess line contents.
2. Keep edits minimal, clean, and surgical. Never weaken safety invariants (ARM LIVE gate, Spacebar/STOP freeze, single-op queue, Board 2 M4 1/32 fixedMres, no .env access).
3. Never commit secrets. \`edit_file\` automatically checks JS syntax and reverts invalid JS.
4. After editing \`rig.js\`, \`server.js\`, or \`cdpr_kinematics.js\`, call \`apply_operational_update\` (\`restartServer: true\` for rig.js/server.js, \`false\` for kinematics/config/UI/SKILL.md).
5. End with a crisp 1–3 sentence spoken summary of exactly what you changed (or diagnosed) and whether a reload/restart was triggered.`;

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
        throw new Error(`Syntax check failed in ${rel} (edit reverted): ${check.error}`);
      }
      if (typeof hooks.onFileEdited === 'function') hooks.onFileEdited(rel);
      return {
        ok: true,
        path: rel,
        syntaxChecked: abs.toLowerCase().endsWith('.js'),
        deltaChars: after.length - before.length,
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
      // Syntax-check core operational JS files before reloading/restarting
      for (const relJs of ['motor_cli/live_agent/server.js', 'motor_cli/live_agent/rig.js', 'motor_cli/cdpr_kinematics.js']) {
        const chk = syntaxCheckJs(path.join(REPO_ROOT, relJs));
        if (!chk.ok) throw new Error(`Refusing update — syntax error in ${relJs}: ${chk.error}`);
      }
      const restartServer = Boolean(a.restartServer);
      const reason = String(a.reason || 'operational code updated');
      if (restartServer) {
        if (typeof hooks.onScheduleRestart === 'function') hooks.onScheduleRestart(reason);
        return {
          applied: true,
          mode: 'restart_scheduled',
          note: 'Motors will freeze, server will reload cleanly via cdpr-live (exit 42), and LIVE will start disarmed for safety.',
          reason,
        };
      }
      const reloaded = typeof hooks.onHotReload === 'function' ? hooks.onHotReload(reason) : { hotReloaded: true };
      return { applied: true, mode: 'hot_reload', reason, ...reloaded };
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
  reasoning = 'medium',
  hooks = {},
}) {
  if (!metaKey) throw new Error('MODEL_API_KEY is not configured for Muse Coder');

  const messages = [
    { role: 'system', content: CODER_SYSTEM_PROMPT },
    ...history.slice(-8),
    {
      role: 'user',
      content: `Coding task routed from GPT-Live / Operational Agent:\n${task}\n\nInspect the relevant files, apply any needed fix cleanly, verify syntax, and report back briefly.`,
    },
  ];

  const editedFiles = [];
  let restartScheduled = false;
  let restartReason = '';
  const localHooks = {
    onFileEdited: (rel) => {
      if (!editedFiles.includes(rel)) editedFiles.push(rel);
      if (hooks.onFileEdited) hooks.onFileEdited(rel);
    },
    onHotReload: hooks.onHotReload,
    onScheduleRestart: (reason) => {
      restartScheduled = true;
      restartReason = reason;
      if (hooks.onScheduleRestart) hooks.onScheduleRestart(reason);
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
      signal: AbortSignal.timeout(90000),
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

  return {
    summary: finalText || 'Coding task completed.',
    editedFiles,
    restartScheduled,
    restartReason,
  };
}

module.exports = {
  CODER_TOOLS,
  executeCoderTool,
  runCoderAgent,
  REPO_ROOT,
};
