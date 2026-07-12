/**
 * AR Food Viewer — Local Network Server with CRUD API
 *
 * Zero-dependency Node.js server.
 * Binds to 0.0.0.0 so any device on your LAN can connect.
 *
 * Static files + REST API for managing 3D food models.
 *
 * Usage:  node server.js
 *         npm start
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = '0.0.0.0';

const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const MODELS_DIR = path.join(ROOT_DIR, 'models');
const DB_PATH = path.join(DATA_DIR, 'models.json');
const USERS_DB_PATH = path.join(DATA_DIR, 'users.json');

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR, { recursive: true });
if (!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH, '[]', 'utf-8');
if (!fs.existsSync(USERS_DB_PATH)) fs.writeFileSync(USERS_DB_PATH, '[]', 'utf-8');

// Basic Session Store (In-Memory)
const sessions = new Map();

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// MIME types
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.usdz': 'model/vnd.usdz+zip',
  '.bin': 'application/octet-stream',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/* ──────────────────────────────────────────────
   Database helpers (JSON file)
   ────────────────────────────────────────────── */

function readUsersDB() {
  try {
    return JSON.parse(fs.readFileSync(USERS_DB_PATH, 'utf-8'));
  } catch {
    return [];
  }
}

function writeUsersDB(data) {
  fs.writeFileSync(USERS_DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function readDB() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
  } catch {
    return [];
  }
}

function writeDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

/* ──────────────────────────────────────────────
   Multipart form parser (zero-dependency)
   ────────────────────────────────────────────── */

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const boundaryMatch = contentType.match(/boundary=(?:"([^"]*)"|([^\s;]+))/);
    if (!boundaryMatch) return reject(new Error('No boundary found'));

    const boundary = (boundaryMatch[1] || boundaryMatch[2]).trim();
    const chunks = [];

    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const buffer = Buffer.concat(chunks);
      const parts = {};
      const boundaryBuffer = Buffer.from('--' + boundary);

      // Split by boundary
      let start = 0;
      const positions = [];
      while (true) {
        const idx = buffer.indexOf(boundaryBuffer, start);
        if (idx === -1) break;
        positions.push(idx);
        start = idx + boundaryBuffer.length;
      }

      for (let i = 0; i < positions.length - 1; i++) {
        const partStart = positions[i] + boundaryBuffer.length + 2; // skip \r\n
        const partEnd = positions[i + 1] - 2; // skip \r\n before next boundary
        const partBuffer = buffer.slice(partStart, partEnd);

        // Find header/body separator
        const headerEnd = partBuffer.indexOf(Buffer.from('\r\n\r\n'));
        if (headerEnd === -1) continue;

        const headerStr = partBuffer.slice(0, headerEnd).toString('utf-8');
        const body = partBuffer.slice(headerEnd + 4);

        const nameMatch = headerStr.match(/name="([^"]+)"/);
        const filenameMatch = headerStr.match(/filename="([^"]+)"/);

        if (nameMatch) {
          const fieldName = nameMatch[1];
          if (filenameMatch) {
            parts[fieldName] = {
              filename: filenameMatch[1],
              data: body,
            };
          } else {
            parts[fieldName] = body.toString('utf-8');
          }
        }
      }

      resolve(parts);
    });
    req.on('error', reject);
  });
}

/* ──────────────────────────────────────────────
   Read JSON body helper
   ────────────────────────────────────────────── */

function readJSONBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

/* ──────────────────────────────────────────────
   JSON response helpers
   ────────────────────────────────────────────── */

function jsonResponse(res, statusCode, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    ...headers
  });
  res.end(body);
}

/* ──────────────────────────────────────────────
   Auth helper
   ────────────────────────────────────────────── */

function getSessionUser(req) {
  const cookies = req.headers.cookie;
  if (!cookies) return null;
  const match = cookies.match(/session_token=([^;]+)/);
  if (!match) return null;
  const token = match[1];
  return sessions.get(token) || null;
}

/* ──────────────────────────────────────────────
   API Router
   ────────────────────────────────────────────── */

async function handleAPI(req, res) {
  const url = req.url.split('?')[0];
  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Credentials': 'true'
    });
    res.end();
    return;
  }

  // Auth Routes
  if (url === '/api/auth/signup' && method === 'POST') {
    const body = await readJSONBody(req);
    const { username, password } = body;
    if (!username || !password) return jsonResponse(res, 400, { error: 'Username and password required' });

    const users = readUsersDB();
    if (users.find(u => u.username === username)) {
      return jsonResponse(res, 400, { error: 'Username already taken' });
    }

    const newUser = {
      id: crypto.randomBytes(16).toString('hex'),
      username,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString()
    };
    users.push(newUser);
    writeUsersDB(users);

    const token = generateToken();
    sessions.set(token, { id: newUser.id, username: newUser.username });

    return jsonResponse(res, 201, { success: true, user: { username } }, {
      'Set-Cookie': `session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
    });
  }

  if (url === '/api/auth/signin' && method === 'POST') {
    const body = await readJSONBody(req);
    const { username, password } = body;
    if (!username || !password) return jsonResponse(res, 400, { error: 'Username and password required' });

    const users = readUsersDB();
    const user = users.find(u => u.username === username);

    if (!user || user.passwordHash !== hashPassword(password)) {
      return jsonResponse(res, 401, { error: 'Invalid credentials' });
    }

    const token = generateToken();
    sessions.set(token, { id: user.id, username: user.username });

    return jsonResponse(res, 200, { success: true, user: { username } }, {
      'Set-Cookie': `session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
    });
  }

  if (url === '/api/auth/me' && method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return jsonResponse(res, 401, { error: 'Not authenticated' });
    return jsonResponse(res, 200, { user });
  }

  if (url === '/api/auth/logout' && method === 'POST') {
    const cookies = req.headers.cookie;
    if (cookies) {
      const match = cookies.match(/session_token=([^;]+)/);
      if (match) sessions.delete(match[1]);
    }
    return jsonResponse(res, 200, { success: true }, {
      'Set-Cookie': 'session_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
    });
  }

  // GET /api/models — list all
  if (url === '/api/models' && method === 'GET') {
    const models = readDB();
    return jsonResponse(res, 200, models);
  }

  // GET /api/models/:id — get one
  const singleMatch = url.match(/^\/api\/models\/([a-zA-Z0-9_\-]+)$/);
  if (singleMatch && method === 'GET') {
    const models = readDB();
    const model = models.find(m => m.id === singleMatch[1]);
    if (!model) return jsonResponse(res, 404, { error: 'Model not found' });
    return jsonResponse(res, 200, model);
  }

  // POST /api/models — create (multipart form: name, description, category, file)
  if (url === '/api/models' && method === 'POST') {
    const user = getSessionUser(req);
    if (!user) return jsonResponse(res, 401, { error: 'Not authenticated' });

    let parts;
    try {
      parts = await parseMultipart(req);
    } catch (err) {
      console.error('Multipart parse error:', err);
      return jsonResponse(res, 400, { error: 'Failed to parse upload: ' + err.message });
    }

    try {
      const name = (parts.name || '').trim();
      const description = (parts.description || '').trim();
      const category = (parts.category || '').trim();
      const file = parts.file;

      if (!name) return jsonResponse(res, 400, { error: 'Name is required' });
      if (!file || !file.filename) return jsonResponse(res, 400, { error: 'GLB file is required' });

      // Validate extension
      const ext = path.extname(file.filename).toLowerCase();
      if (ext !== '.glb' && ext !== '.gltf') {
        return jsonResponse(res, 400, { error: 'Only .glb and .gltf files are allowed' });
      }

      const id = crypto.randomBytes(16).toString('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
      const safeFilename = id + ext;
      const filePath = path.join(MODELS_DIR, safeFilename);

      fs.writeFileSync(filePath, file.data);

      const now = new Date().toISOString();
      const model = {
        id,
        name,
        description,
        category,
        filename: safeFilename,
        originalFilename: file.filename,
        createdAt: now,
        updatedAt: now,
        createdBy: user.username
      };

      const models = readDB();
      models.push(model);
      writeDB(models);

      return jsonResponse(res, 201, model);
    } catch (err) {
      console.error('Upload processing error:', err);
      return jsonResponse(res, 500, { error: 'Upload failed: ' + err.message });
    }
  }

  // PUT /api/models/:id — update metadata
  if (singleMatch && method === 'PUT') {
    const user = getSessionUser(req);
    if (!user) return jsonResponse(res, 401, { error: 'Not authenticated' });

    const body = await readJSONBody(req);
    const models = readDB();
    const idx = models.findIndex(m => m.id === singleMatch[1]);
    if (idx === -1) return jsonResponse(res, 404, { error: 'Model not found' });

    if (body.name !== undefined) models[idx].name = body.name.trim();
    if (body.description !== undefined) models[idx].description = body.description.trim();
    if (body.category !== undefined) models[idx].category = body.category.trim();
    models[idx].updatedAt = new Date().toISOString();

    writeDB(models);
    return jsonResponse(res, 200, models[idx]);
  }

  // DELETE /api/models/:id — delete model + file
  if (singleMatch && method === 'DELETE') {
    const user = getSessionUser(req);
    if (!user) return jsonResponse(res, 401, { error: 'Not authenticated' });

    const models = readDB();
    const idx = models.findIndex(m => m.id === singleMatch[1]);
    if (idx === -1) return jsonResponse(res, 404, { error: 'Model not found' });

    const model = models[idx];
    const filePath = path.join(MODELS_DIR, model.filename);

    // Delete the file
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch { /* ignore */ }

    models.splice(idx, 1);
    writeDB(models);

    return jsonResponse(res, 200, { success: true, id: model.id });
  }

  // 404 for unknown API routes
  return jsonResponse(res, 404, { error: 'API route not found' });
}

/* ──────────────────────────────────────────────
   Static file server
   ────────────────────────────────────────────── */

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  // ──── Enforce Authentication on restricted routes ────
  const restrictedRoutes = ['/index.html', '/manage.html', '/manage'];
  if (restrictedRoutes.includes(urlPath)) {
    const user = getSessionUser(req);
    if (!user) {
      res.writeHead(302, { 'Location': '/login' });
      res.end();
      return;
    }
  }

  let filePath = path.join(ROOT_DIR, urlPath);

  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  // Helper to serve a file if it exists
  const tryServeFile = (currentPath, callback) => {
    fs.stat(currentPath, (err, stats) => {
      if (!err && stats.isFile()) {
        const ext = path.extname(currentPath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': stats.size,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
        });

        fs.createReadStream(currentPath).pipe(res);
      } else {
        callback(err || new Error('Not a file'));
      }
    });
  };

  tryServeFile(filePath, (err) => {
    // If not found and no extension, try appending .html
    if (err && !path.extname(filePath)) {
      const htmlPath = filePath + '.html';
      tryServeFile(htmlPath, (htmlErr) => {
        if (htmlErr) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h1>404 — Not Found</h1>');
        }
      });
    } else {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h1>404 — Not Found</h1>');
    }
  });
}

/* ──────────────────────────────────────────────
   Main request handler
   ────────────────────────────────────────────── */

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (url.startsWith('/api/')) {
    handleAPI(req, res).catch(err => {
      console.error('Unhandled API error:', err);
      if (!res.headersSent) {
        jsonResponse(res, 500, { error: err.message });
      }
    });
  } else {
    serveStatic(req, res);
  }
});

/* ──────────────────────────────────────────────
   Startup
   ────────────────────────────────────────────── */

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

server.listen(PORT, HOST, () => {
  const localIP = getLocalIP();
  console.log('');
  console.log('  [ AR Food Viewer — Server Running ]');
  console.log('  ------------------------------------------');
  console.log(`  Local:    http://localhost:${PORT}/`);
  console.log(`  Network:  http://${localIP}:${PORT}/`);
  console.log(`  Manage:   http://localhost:${PORT}/manage.html`);
  console.log('');
  console.log(`  QR URL:   http://${localIP}:${PORT}/ar-viewer.html`);
  console.log('');
});
