'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const parser = require('./parser.js');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 8767;
const REPO_ROOT = path.resolve(__dirname, '..');
const PCB_ROOT = path.join(REPO_ROOT, 'pcb');

const BOARD_METADATA = {
  'driver_4ch_1s/kicad/cdpr_driver_4ch_1s.kicad_pcb': {
    title: '4-Ch TMC2208 Driver (1-Sided FR2)',
    subtitle: 'Modular 94.6×66 mm · B.Cu + 14 jumpers',
    order: 1,
  },
  'esp32s3_controller_1s/kicad/cdpr_esp32s3_controller_1s.kicad_pcb': {
    title: 'ESP32-S3 8-Ch Controller (1-Sided FR2)',
    subtitle: 'Modular 78×60 mm · B.Cu + 6 jumpers',
    order: 2,
  },
  'compact_1sided/kicad/cdpr_driver_compact_1s.kicad_pcb': {
    title: 'Compact 4-Ch + 2×XIAO (1-Sided)',
    subtitle: '102×65 mm · B.Cu + 7 jumpers',
    order: 3,
  },
  'compact_2sided/kicad/cdpr_driver_compact_2s.kicad_pcb': {
    title: 'Compact 4-Ch + 2×XIAO (2-Sided)',
    subtitle: '76×64 mm · F.Cu + B.Cu + 26 vias',
    order: 4,
  },
  'kicad/cdpr_driver_board.kicad_pcb': {
    title: 'Original Rev 2.0 Driver (1-Sided)',
    subtitle: '120×92 mm · B.Cu + 7 jumpers',
    order: 5,
  },
};

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/parser.js', ['parser.js', 'text/javascript; charset=utf-8']],
]);

function discoverBoards() {
  const found = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.kicad_pcb')) {
        const rel = path.relative(PCB_ROOT, full).replace(/\\/g, '/');
        const meta = BOARD_METADATA[rel] || {
          title: entry.name.replace(/\.kicad_pcb$/, ''),
          subtitle: rel,
          order: 99,
        };
        const id = rel.replace(/[^a-zA-Z0-9_-]/g, '_');
        found.push({
          id,
          relPath: `pcb/${rel}`,
          fullPath: full,
          title: meta.title,
          subtitle: meta.subtitle,
          order: meta.order,
        });
      }
    }
  }
  walk(PCB_ROOT);
  found.sort((a, b) => a.order - b.order || a.relPath.localeCompare(b.relPath));
  return found;
}

function loadParsedBoard(boardEntry) {
  const pcbText = fs.readFileSync(boardEntry.fullPath, 'utf8');
  const dir = path.dirname(boardEntry.fullPath);
  const symPath = path.join(dir, 'parts.kicad_sym');
  const schPath = boardEntry.fullPath.replace(/\.kicad_pcb$/, '.kicad_sch');
  const symText = fs.existsSync(symPath) ? fs.readFileSync(symPath, 'utf8') : '';
  const schText = fs.existsSync(schPath) ? fs.readFileSync(schPath, 'utf8') : '';
  const parsed = parser.parseBoard(pcbText, { symText, schText });
  return {
    id: boardEntry.id,
    title: boardEntry.title,
    subtitle: boardEntry.subtitle,
    relPath: boardEntry.relPath,
    ...parsed,
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const urlPath = url.pathname;

  if (req.method === 'GET' && STATIC_FILES.has(urlPath)) {
    const [fileName, contentType] = STATIC_FILES.get(urlPath);
    const fullPath = path.join(__dirname, fileName);
    fs.readFile(fullPath, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Failed to read static file');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/boards') {
    try {
      const boards = discoverBoards().map(({ id, title, subtitle, relPath }) => ({
        id,
        title,
        subtitle,
        relPath,
      }));
      sendJson(res, 200, { boards });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/board') {
    try {
      const boards = discoverBoards();
      const reqId = url.searchParams.get('id');
      const target = reqId ? boards.find((b) => b.id === reqId) : boards[0];
      if (!target) {
        sendJson(res, 404, { error: 'Board not found' });
        return;
      }
      const data = loadParsedBoard(target);
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`PCB Current Path Explorer listening on http://${HOST}:${PORT}/`);
});
