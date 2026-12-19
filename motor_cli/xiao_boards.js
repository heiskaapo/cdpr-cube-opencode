'use strict';

// Shared Seeed XIAO RP2040 board detection for all CDPR motor apps.
//
// HARD RULE: a motor's global ID is ALWAYS (board - 1) * 2 + channel, derived
// from the board's identity (boards.json serial / fallbackPort), NEVER from
// its position in the detected-device list. Detection order shifts whenever
// a board is missing or replugged on a different hub port, which previously
// silently remapped every motor after the gap (e.g. Board 2 was labelled
// M1/M2 when Board 1 was unplugged).
//
// COM numbers and Board 4's hub-path serial change whenever a board is moved
// to another USB hub port. See .agents/skills/cdpr-motor-bringup/SKILL.md.

const { execFileSync } = require('node:child_process');

const EXPECTED_BOARDS = [1, 2, 3, 4];

function detectXiaoDevices(boardMap = []) {
  const ps =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | ' +
    'Select-Object @{N=\'Name\';E={$_.Name}},@{N=\'Id\';E={$_.DeviceID}}; ' +
    'if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  const parsed = JSON.parse(raw.trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set();
  const found = [];
  for (const d of list) {
    const m = /\b(COM[1-9]\d*)\b/i.exec(d?.Name || '');
    const id = String(d?.Id || '');
    if (m && /VID_2E8A&PID_(000A|8042|010A|800A|810A)/i.test(id)) {
      const port = m[1].toUpperCase();
      if (seen.has(port)) continue;
      seen.add(port);
      const serial = id.split('\\').pop().toUpperCase();
      const entry =
        boardMap.find((e) => e.serial && e.serial.toUpperCase() === serial) ||
        boardMap.find((e) => e.fallbackPort && e.fallbackPort.toUpperCase() === port);
      found.push({
        port,
        serial,
        boardNum: entry ? Number(entry.board) : null,
        cfgEntry: entry || null,
      });
    }
  }
  found.sort((a, b) => {
    const ao = a.boardNum ?? 999;
    const bo = b.boardNum ?? 999;
    if (ao !== bo) return ao - bo;
    return Number(a.port.slice(3)) - Number(b.port.slice(3));
  });
  return found;
}

// Explicit --ports=COMx,COMy mode: identity comes from boards.json
// fallbackPort, not from the order the user typed the ports in.
function explicitDevices(ports, boardMap = []) {
  return ports.map((rawPort, i) => {
    const port = String(rawPort).trim().toUpperCase();
    const cfgEntry =
      boardMap.find((e) => e.fallbackPort && e.fallbackPort.toUpperCase() === port) || null;
    return {
      port,
      serial: '',
      boardNum: cfgEntry ? Number(cfgEntry.board) : i + 1,
      cfgEntry,
    };
  });
}

// Board number for a detected device. Mapped devices keep their identity;
// an unmapped device (e.g. Board 4 after a hub move changed its serial)
// takes the lowest expected board number no other device claimed.
function resolveBoardNum(device, fallbackIndex = 0, devices = []) {
  if (device && device.boardNum) return Number(device.boardNum);
  const claimed = new Set(
    (devices || []).map((d) => d && d.boardNum).filter(Boolean).map(Number)
  );
  for (const n of EXPECTED_BOARDS) {
    if (!claimed.has(n)) return n;
  }
  return fallbackIndex + 1;
}

function motorIdsForBoard(boardNum) {
  const n = Number(boardNum);
  return [(n - 1) * 2 + 1, (n - 1) * 2 + 2];
}

function motorIdFor(boardNum, ch) {
  return (Number(boardNum) - 1) * 2 + Number(ch);
}

function expectedBoardNums(boardMap = []) {
  const fromCfg = (boardMap || []).map((b) => Number(b.board)).filter((n) => n > 0);
  return (fromCfg.length ? fromCfg : EXPECTED_BOARDS).slice().sort((a, b) => a - b);
}

function missingBoardNums(devices = [], boardMap = []) {
  const present = new Set((devices || []).map((d) => d && d.boardNum).filter(Boolean).map(Number));
  return expectedBoardNums(boardMap).filter((n) => !present.has(n));
}

function missingBoardsMessage(devices = [], boardMap = []) {
  const missing = missingBoardNums(devices, boardMap);
  if (!missing.length) return null;
  const expected = expectedBoardNums(boardMap);
  return `WARNING: missing XIAO board(s) ${missing.join(', ')} — expected ${expected.length} boards / ${expected.length * 2} motors, found ${(devices || []).length}. Check USB hub/cables (see .agents/skills/cdpr-motor-bringup/SKILL.md).`;
}

module.exports = {
  EXPECTED_BOARDS,
  detectXiaoDevices,
  explicitDevices,
  resolveBoardNum,
  motorIdsForBoard,
  motorIdFor,
  expectedBoardNums,
  missingBoardNums,
  missingBoardsMessage,
};
