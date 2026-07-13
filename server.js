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

// Load environment variables from .env file if it exists
if (fs.existsSync(path.join(__dirname, '.env'))) {
  const envContent = fs.readFileSync(path.join(__dirname, '.env'), 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx !== -1) {
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const IS_VERCEL = process.env.VERCEL === '1' || !!process.env.VERCEL;
const ROOT_DIR = __dirname;
const DATA_DIR = IS_VERCEL ? '/tmp' : path.join(ROOT_DIR, 'data');
const MODELS_DIR = IS_VERCEL ? '/tmp' : path.join(ROOT_DIR, 'models');

// Source paths for migration remain in the project workspace
const SEED_DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_PATH = path.join(SEED_DATA_DIR, 'models.json');
const USERS_DB_PATH = path.join(SEED_DATA_DIR, 'users.json');

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR, { recursive: true });

let db;
let DatabaseSync;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch (e) {
  console.log('node:sqlite is not supported in this environment. Falling back to SQLite Emulator.');
}

if (DatabaseSync) {
  const DB_SQLITE_PATH = path.join(DATA_DIR, 'db.sqlite');
  db = new DatabaseSync(DB_SQLITE_PATH);
} else {
  class DatabaseEmulator {
    constructor() {
      this.users = [];
      this.models = [];
    }

    exec(sql) {
      // No-op for creating tables in emulator
    }

    prepare(sql) {
      const self = this;
      const cleanSql = sql.replace(/\s+/g, ' ').trim().toLowerCase();

      return {
        get(...args) {
          if (cleanSql.includes('select count(*) as count from users')) {
            return { count: self.users.length };
          }
          if (cleanSql.includes('select count(*) as count from models')) {
            return { count: self.models.length };
          }
          if (cleanSql.includes('select * from models where id = ?')) {
            const id = args[0];
            return self.models.find(m => m.id === id) || null;
          }
          if (cleanSql.includes('select 1 from users where username = ?')) {
            const username = args[0];
            return self.users.some(u => u.username === username) ? { 1: 1 } : null;
          }
          if (cleanSql.includes('select * from users where username = ?')) {
            const username = args[0];
            return self.users.find(u => u.username === username) || null;
          }
          return null;
        },

        run(...args) {
          if (cleanSql.includes('insert into users')) {
            const [id, username, salt, passwordHash, createdAt] = args;
            self.users.push({ id, username, salt, passwordHash, createdAt });
            return;
          }
          if (cleanSql.includes('insert or replace into models') || cleanSql.includes('insert into models')) {
            const [id, name, description, category, filename, originalFilename, createdAt, updatedAt, createdBy, price, usdzFilename] = args;
            const idx = self.models.findIndex(m => m.id === id);
            const item = { id, name, description, category, filename, originalFilename, createdAt, updatedAt, createdBy, price, usdzFilename };
            if (idx !== -1) {
              self.models[idx] = item;
            } else {
              self.models.push(item);
            }
            return;
          }
          if (cleanSql.includes('update models set name = ?, description = ?, category = ?, price = ? where id = ?')) {
            const [name, description, category, price, id] = args;
            const model = self.models.find(m => m.id === id);
            if (model) {
              model.name = name;
              model.description = description;
              model.category = category;
              model.price = price;
            }
            return;
          }
          if (cleanSql.includes('update models set name = ?, description = ?, category = ?, createdby = ?, price = ?, updatedat = ? where id = ?')) {
            const [name, description, category, createdBy, price, updatedAt, id] = args;
            const model = self.models.find(m => m.id === id);
            if (model) {
              model.name = name;
              model.description = description;
              model.category = category;
              model.createdBy = createdBy;
              model.price = price;
              model.updatedAt = updatedAt;
            }
            return;
          }
          if (cleanSql.includes('update users set salt = ?, passwordhash = ? where id = ?')) {
            const [salt, passwordHash, id] = args;
            const user = self.users.find(u => u.id === id);
            if (user) {
              user.salt = salt;
              user.passwordHash = passwordHash;
            }
            return;
          }
          if (cleanSql.includes('delete from models where id = ?')) {
            const id = args[0];
            self.models = self.models.filter(m => m.id !== id);
            return;
          }
        },

        all() {
          if (cleanSql.includes('select * from models')) {
            return self.models;
          }
          return [];
        }
      };
    }
  }
  db = new DatabaseEmulator();
}

// Create tables if they do not exist
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    salt TEXT,
    passwordHash TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS models (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    category TEXT,
    filename TEXT NOT NULL,
    originalFilename TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    createdBy TEXT,
    price REAL DEFAULT 0.0,
    usdzFilename TEXT
  );
`);

// Schema migrations
try {
  db.exec('ALTER TABLE models ADD COLUMN price REAL DEFAULT 0.0;');
} catch (_) {}

try {
  db.exec('ALTER TABLE models ADD COLUMN usdzFilename TEXT;');
} catch (_) {}

// Migration from JSON files to SQLite on server startup
const migrateTables = () => {
  const usersCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  if (usersCount === 0 && fs.existsSync(USERS_DB_PATH)) {
    console.log('Migrating users.json to SQLite...');
    try {
      const users = JSON.parse(fs.readFileSync(USERS_DB_PATH, 'utf-8'));
      const insertUser = db.prepare('INSERT INTO users (id, username, salt, passwordHash, createdAt) VALUES (?, ?, ?, ?, ?)');
      for (const u of users) {
        insertUser.run(u.id, u.username, u.salt || null, u.passwordHash, u.createdAt);
      }
      console.log(`Successfully migrated ${users.length} users.`);
    } catch (err) {
      console.error('Error migrating users:', err);
    }
  }

  const modelsCount = db.prepare('SELECT COUNT(*) as count FROM models').get().count;
  if (modelsCount === 0 && fs.existsSync(DB_PATH)) {
    console.log('Migrating models.json to SQLite...');
    try {
      const models = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
      const insertModel = db.prepare('INSERT INTO models (id, name, description, category, filename, originalFilename, createdAt, updatedAt, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const m of models) {
        insertModel.run(m.id, m.name, m.description || '', m.category || '', m.filename, m.originalFilename, m.createdAt, m.updatedAt, m.createdBy || null);
      }
      console.log(`Successfully migrated ${models.length} models.`);
    } catch (err) {
      console.error('Error migrating models:', err);
    }
  }
};
migrateTables();

const seedMenu = () => {
  try {
    const items = [
      {
        id: "2ba59928-da88-dbf5-c84c-ad0060572610",
        name: "Sherpa Yak Burger",
        description: "Juicy yak meat patty infused with Himalayan spices, melted cheese, and fresh mint chutney.",
        category: "Burger",
        filename: "2ba59928-da88-dbf5-c84c-ad0060572610.glb",
        originalFilename: "burger_realistic_free.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 450.0,
        usdzFilename: null
      },
      {
        id: "burger-crispy-chicken",
        name: "Spicy Crispy Chicken Burger",
        description: "Golden crispy fried chicken breast, pickles, and fiery hot mayo sauce in a brioche bun.",
        category: "Burger",
        filename: "2ba59928-da88-dbf5-c84c-ad0060572610.glb",
        originalFilename: "burger_realistic_free.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 400.0,
        usdzFilename: null
      },
      {
        id: "bcd124be-53ed-3b39-8ecc-3fb416800699",
        name: "Tandoori Paneer Pizza",
        description: "Traditional clay-oven baked paneer sekuwa cubes, grilled onions, capsicums, and rustic marinara.",
        category: "Pizza",
        filename: "bcd124be-53ed-3b39-8ecc-3fb416800699.glb",
        originalFilename: "pizza l.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 650.0,
        usdzFilename: null
      },
      {
        id: "pizza-margherita",
        name: "Classic Margherita Pizza",
        description: "Simplistic elegance with freshly grated mozzarella cheese, tomato passata, and fresh green basil.",
        category: "Pizza",
        filename: "bcd124be-53ed-3b39-8ecc-3fb416800699.glb",
        originalFilename: "pizza l.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 550.0,
        usdzFilename: null
      },
      {
        id: "5f1370e1-7636-e815-28bf-cc986895794a",
        name: "Steamed Buff Momo",
        description: "Handcrafted dumplings filled with seasoned buffalo meat, served with spicy sesame tomato achar.",
        category: "Momo",
        filename: "5f1370e1-7636-e815-28bf-cc986895794a.glb",
        originalFilename: "bcd124be-53ed-3b39-8ecc-3fb416800699.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 250.0,
        usdzFilename: null
      },
      {
        id: "momo-jhol",
        name: "Jhol Buff Momo",
        description: "Steamed buffalo meat dumplings drowned in a signature spicy, tangy sesame and peanut soup.",
        category: "Momo",
        filename: "5f1370e1-7636-e815-28bf-cc986895794a.glb",
        originalFilename: "bcd124be-53ed-3b39-8ecc-3fb416800699.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 280.0,
        usdzFilename: null
      },
      {
        id: "chowmein-chicken",
        name: "Himalayan Chicken Chow Mein",
        description: "Wok-tossed noodles mixed with chicken shreds, fresh cabbage, carrots, and spicy local dark soy.",
        category: "Chow Mein",
        filename: "5f1370e1-7636-e815-28bf-cc986895794a.glb",
        originalFilename: "bcd124be-53ed-3b39-8ecc-3fb416800699.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 320.0,
        usdzFilename: null
      },
      {
        id: "sekuwa-paneer",
        name: "Spicy Paneer Tikka Sekuwa",
        description: "Soft paneer skewers marinated overnight in local herbs and yogurt, chargrilled to perfection.",
        category: "Sekuwa",
        filename: "5f1370e1-7636-e815-28bf-cc986895794a.glb",
        originalFilename: "bcd124be-53ed-3b39-8ecc-3fb416800699.glb",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: "system",
        price: 420.0,
        usdzFilename: null
      }
    ];

    const insertOrReplace = db.prepare(`
      INSERT OR REPLACE INTO models (id, name, description, category, filename, originalFilename, createdAt, updatedAt, createdBy, price, usdzFilename)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of items) {
      const existing = db.prepare('SELECT * FROM models WHERE id = ?').get(item.id);
      if (existing) {
        db.prepare('UPDATE models SET name = ?, description = ?, category = ?, price = ? WHERE id = ?')
          .run(item.name, item.description, item.category, item.price, item.id);
      } else {
        insertOrReplace.run(
          item.id,
          item.name,
          item.description,
          item.category,
          item.filename,
          item.originalFilename,
          item.createdAt,
          item.updatedAt,
          item.createdBy,
          item.price,
          item.usdzFilename
        );
      }
    }
  } catch (err) {
    console.error('Error seeding menu:', err);
  }
};
seedMenu();

const SESSION_SECRET = process.env.SESSION_SECRET || 'dev_fallback_secret_key_12345';

function createToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${signature}`;
}

function verifyToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [data, signature] = parts;
    const expectedSignature = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    if (signature !== expectedSignature) return null;
    
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8'));
    if (payload.expires && Date.now() > payload.expires) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function hashPassword(password, salt) {
  if (!salt) {
    return crypto.createHash('sha256').update(password).digest('hex');
  }
  return crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
}

/* ──────────────────────────────────────────────
   Rate Limiting helpers
   ────────────────────────────────────────────── */

function getClientIP(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '';
}

const rateLimitStores = {
  signin: new Map(),
  signup: new Map(),
  upload: new Map()
};

function checkRateLimit(storeKey, ip, limit, windowMs) {
  const now = Date.now();
  const store = rateLimitStores[storeKey];
  if (!store.has(ip)) {
    store.set(ip, [now]);
    return true;
  }
  
  const timestamps = store.get(ip).filter(t => now - t < windowMs);
  if (timestamps.length >= limit) {
    store.set(ip, timestamps);
    return false;
  }
  
  timestamps.push(now);
  store.set(ip, timestamps);
  return true;
}

// Pruning interval running every 10 minutes to avoid memory leaks
setInterval(() => {
  const now = Date.now();
  for (const storeKey of Object.keys(rateLimitStores)) {
    const store = rateLimitStores[storeKey];
    const windowMs = storeKey === 'upload' ? 3600 * 1000 : 60 * 1000;
    for (const [ip, timestamps] of store.entries()) {
      const active = timestamps.filter(t => now - t < windowMs);
      if (active.length === 0) {
        store.delete(ip);
      } else {
        store.set(ip, active);
      }
    }
  }
}, 10 * 60 * 1000).unref();

/* ──────────────────────────────────────────────
   CORS helpers
   ────────────────────────────────────────────── */

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';

function getCORSHeaders(req) {
  const headers = {};
  if (!req) return headers;

  const origin = req.headers.origin;
  if (!origin) return headers;

  if (ALLOWED_ORIGIN === '*') {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (ALLOWED_ORIGIN) {
    if (origin === ALLOWED_ORIGIN) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
    }
  } else {
    // In local development, automatically allow localhost origins
    if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
    }
  }
  return headers;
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

// Database helpers deleted (migrated to SQLite)

/* ──────────────────────────────────────────────
   Multipart form parser (zero-dependency)
   ────────────────────────────────────────────── */

const MAX_UPLOAD_SIZE = 50 * 1024 * 1024; // 50 MB

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    let hasRejected = false;
    const fail = (err) => {
      if (hasRejected) return;
      hasRejected = true;
      reject(err);
    };

    const contentLength = parseInt(req.headers['content-length'], 10);
    if (!isNaN(contentLength) && contentLength > MAX_UPLOAD_SIZE) {
      return fail(new Error('Upload size limit exceeded (max 50 MB)'));
    }

    const contentType = req.headers['content-type'] || '';
    const boundaryMatch = contentType.match(/boundary=(?:"([^"]*)"|([^\s;]+))/);
    if (!boundaryMatch) return fail(new Error('No boundary found'));

    const boundary = (boundaryMatch[1] || boundaryMatch[2]).trim();
    const chunks = [];
    let totalBytes = 0;

    req.on('data', chunk => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_UPLOAD_SIZE) {
        req.destroy();
        fail(new Error('Upload size limit exceeded (max 50 MB)'));
      } else {
        chunks.push(chunk);
      }
    });

    req.on('end', () => {
      if (hasRejected) return;

      try {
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
      } catch (err) {
        fail(err);
      }
    });
    req.on('error', err => {
      fail(err);
    });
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
    ...getCORSHeaders(res.req),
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
  return verifyToken(token);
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
      ...getCORSHeaders(req),
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    res.end();
    return;
  }

  // Auth Routes
  if (url === '/api/auth/signup' && method === 'POST') {
    const ip = getClientIP(req);
    if (!checkRateLimit('signup', ip, 5, 60 * 1000)) {
      return jsonResponse(res, 429, { error: 'Too many signup attempts. Please try again in a minute.' });
    }

    const body = await readJSONBody(req);
    const { username, password } = body;
    if (!username || !password) return jsonResponse(res, 400, { error: 'Username and password required' });
    if (password.length < 8) {
      return jsonResponse(res, 400, { error: 'Password must be at least 8 characters long' });
    }

    try {
      const userExists = db.prepare('SELECT 1 FROM users WHERE username = ?').get(username);
      if (userExists) {
        return jsonResponse(res, 400, { error: 'Username already taken' });
      }

      const id = crypto.randomBytes(16).toString('hex');
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(password, salt);
      const createdAt = new Date().toISOString();

      db.prepare('INSERT INTO users (id, username, salt, passwordHash, createdAt) VALUES (?, ?, ?, ?, ?)')
        .run(id, username, salt, passwordHash, createdAt);

      const token = createToken({
        id,
        username,
        expires: Date.now() + 86400 * 1000
      });

      return jsonResponse(res, 201, { success: true, user: { username } }, {
        'Set-Cookie': `session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
      });
    } catch (err) {
      console.error('Signup error:', err);
      return jsonResponse(res, 500, { error: 'Signup failed' });
    }
  }

  if (url === '/api/auth/signin' && method === 'POST') {
    const ip = getClientIP(req);
    if (!checkRateLimit('signin', ip, 5, 60 * 1000)) {
      return jsonResponse(res, 429, { error: 'Too many login attempts. Please try again in a minute.' });
    }

    const body = await readJSONBody(req);
    const { username, password } = body;
    if (!username || !password) return jsonResponse(res, 400, { error: 'Username and password required' });

    try {
      const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!user) {
        return jsonResponse(res, 401, { error: 'Invalid credentials' });
      }

      let isValid = false;
      let newSalt = user.salt;
      let newPasswordHash = user.passwordHash;

      if (user.salt) {
        isValid = user.passwordHash === hashPassword(password, user.salt);
      } else {
        // Legacy fallback
        isValid = user.passwordHash === hashPassword(password);
        if (isValid) {
          // Upgrade to salted PBKDF2
          newSalt = crypto.randomBytes(16).toString('hex');
          newPasswordHash = hashPassword(password, newSalt);
          db.prepare('UPDATE users SET salt = ?, passwordHash = ? WHERE id = ?')
            .run(newSalt, newPasswordHash, user.id);
        }
      }

      if (!isValid) {
        return jsonResponse(res, 401, { error: 'Invalid credentials' });
      }

      const token = createToken({
        id: user.id,
        username: user.username,
        expires: Date.now() + 86400 * 1000
      });

      return jsonResponse(res, 200, { success: true, user: { username } }, {
        'Set-Cookie': `session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
      });
    } catch (err) {
      console.error('Signin error:', err);
      return jsonResponse(res, 500, { error: 'Signin failed' });
    }
  }

  if (url === '/api/auth/me' && method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return jsonResponse(res, 401, { error: 'Not authenticated' });
    return jsonResponse(res, 200, { user });
  }

  if (url === '/api/auth/logout' && method === 'POST') {
    return jsonResponse(res, 200, { success: true }, {
      'Set-Cookie': 'session_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
    });
  }

  // GET /api/network-ip — get server network IP for local Wi-Fi QR testing
  if (url === '/api/network-ip' && method === 'GET') {
    return jsonResponse(res, 200, { ip: getLocalIP(), port: PORT });
  }

  // GET /api/models — list all
  if (url === '/api/models' && method === 'GET') {
    try {
      const models = db.prepare('SELECT * FROM models').all();
      return jsonResponse(res, 200, models);
    } catch (err) {
      console.error('GET models error:', err);
      return jsonResponse(res, 500, { error: 'Failed to fetch models' });
    }
  }

  // GET /api/models/:id — get one
  const singleMatch = url.match(/^\/api\/models\/([a-zA-Z0-9_\-]+)$/);
  if (singleMatch && method === 'GET') {
    try {
      const model = db.prepare('SELECT * FROM models WHERE id = ?').get(singleMatch[1]);
      if (!model) return jsonResponse(res, 404, { error: 'Model not found' });
      return jsonResponse(res, 200, model);
    } catch (err) {
      console.error('GET model error:', err);
      return jsonResponse(res, 500, { error: 'Failed to fetch model' });
    }
  }

  // POST /api/models — create (multipart form: name, description, category, file)
  if (url === '/api/models' && method === 'POST') {
    const ip = getClientIP(req);
    if (!checkRateLimit('upload', ip, 10, 3600 * 1000)) {
      return jsonResponse(res, 429, { error: 'Upload limit exceeded. Max 10 uploads per hour.' });
    }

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
      const price = parseFloat(parts.price) || 0.0;
      const file = parts.file;
      const usdzFile = parts.usdzFile;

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

      // Handle USDZ companion file
      let usdzFilename = null;
      if (usdzFile && usdzFile.filename) {
        const usdzExt = path.extname(usdzFile.filename).toLowerCase();
        if (usdzExt !== '.usdz') {
          return jsonResponse(res, 400, { error: 'USDZ file must have a .usdz extension' });
        }
        usdzFilename = id + '.usdz';
        const usdzPath = path.join(MODELS_DIR, usdzFilename);
        fs.writeFileSync(usdzPath, usdzFile.data);
      }

      const now = new Date().toISOString();
      db.prepare('INSERT INTO models (id, name, description, category, filename, originalFilename, createdAt, updatedAt, createdBy, price, usdzFilename) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, name, description, category, safeFilename, file.filename, now, now, user.username, price, usdzFilename);

      const model = {
        id,
        name,
        description,
        category,
        filename: safeFilename,
        originalFilename: file.filename,
        createdAt: now,
        updatedAt: now,
        createdBy: user.username,
        price,
        usdzFilename
      };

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

    try {
      const body = await readJSONBody(req);
      const model = db.prepare('SELECT * FROM models WHERE id = ?').get(singleMatch[1]);
      if (!model) return jsonResponse(res, 404, { error: 'Model not found' });

      // Ownership Check
      if (model.createdBy !== null && model.createdBy !== user.username) {
        return jsonResponse(res, 403, { error: 'Not authorized to modify this model' });
      }

      const name = body.name !== undefined ? body.name.trim() : model.name;
      const description = body.description !== undefined ? body.description.trim() : model.description;
      const category = body.category !== undefined ? body.category.trim() : model.category;
      const price = body.price !== undefined ? parseFloat(body.price) || 0.0 : model.price;
      const now = new Date().toISOString();
      // If legacy model, assign ownership to the user modifying it
      const createdBy = model.createdBy || user.username;

      db.prepare('UPDATE models SET name = ?, description = ?, category = ?, createdBy = ?, price = ?, updatedAt = ? WHERE id = ?')
        .run(name, description, category, createdBy, price, now, model.id);

      const updatedModel = {
        ...model,
        name,
        description,
        category,
        createdBy,
        price,
        updatedAt: now
      };

      return jsonResponse(res, 200, updatedModel);
    } catch (err) {
      console.error('PUT model error:', err);
      return jsonResponse(res, 500, { error: 'Failed to update model' });
    }
  }

  // DELETE /api/models/:id — delete model + file
  if (singleMatch && method === 'DELETE') {
    const user = getSessionUser(req);
    if (!user) return jsonResponse(res, 401, { error: 'Not authenticated' });

    try {
      const model = db.prepare('SELECT * FROM models WHERE id = ?').get(singleMatch[1]);
      if (!model) return jsonResponse(res, 404, { error: 'Model not found' });

      // Ownership Check (allow delete for legacy models without owner)
      if (model.createdBy !== null && model.createdBy !== user.username) {
        return jsonResponse(res, 403, { error: 'Not authorized to delete this model' });
      }

      const filePath = path.join(MODELS_DIR, model.filename);

      // Delete the GLB file
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch { /* ignore */ }

      // Delete the USDZ file if present
      if (model.usdzFilename) {
        const usdzFilePath = path.join(MODELS_DIR, model.usdzFilename);
        try {
          if (fs.existsSync(usdzFilePath)) fs.unlinkSync(usdzFilePath);
        } catch { /* ignore */ }
      }

      db.prepare('DELETE FROM models WHERE id = ?').run(model.id);

      return jsonResponse(res, 200, { success: true, id: model.id });
    } catch (err) {
      console.error('DELETE model error:', err);
      return jsonResponse(res, 500, { error: 'Failed to delete model' });
    }
  }

  // 404 for unknown API routes
  return jsonResponse(res, 404, { error: 'API route not found' });
}

/* ──────────────────────────────────────────────
   Custom themed 404 page
   ────────────────────────────────────────────── */

const HTML_404 = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>404 — Not Found</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <div class="bg-grid"></div>
  <div class="container" style="display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 80vh;">
    <h1 style="font-size: 5rem; color: var(--accent); margin-bottom: 1rem;">404</h1>
    <h2 style="font-size: 1.5rem; margin-bottom: 2rem; color: var(--text-primary);">Oops! Page Not Found</h2>
    <p style="color: var(--text-secondary); text-align: center; max-width: 400px; margin-bottom: 2rem;">
      The page or model you are looking for doesn't exist or has been moved.
    </p>
    <a href="/index.html" class="btn">Back to QR Generator</a>
  </div>
</body>
</html>`;

/* ──────────────────────────────────────────────
   Static file server
   ────────────────────────────────────────────── */

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);

  // Favicon dynamic SVG service
  if (urlPath === '/favicon.ico') {
    res.writeHead(200, {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'public, max-age=86400'
    });
    res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" stroke="#ff4757" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 80h76M20 80a30 30 0 0 1 60 0M50 20v-6M44 14h12"/></svg>');
    return;
  }

  if (urlPath === '/') urlPath = '/index.html';

  if (urlPath === '/admin') {
    urlPath = '/manage.html';
  } else if (urlPath === '/manage.html') {
    // Block direct access to manage.html to enforce /admin route only
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML_404);
    return;
  }

  // ──── Enforce Authentication on restricted routes ────
  const restrictedRoutes = ['/manage.html', '/manage'];
  if (restrictedRoutes.includes(urlPath)) {
    const user = getSessionUser(req);
    if (!user) {
      res.writeHead(302, { 'Location': '/login' });
      res.end();
      return;
    }
  }

  let filePath;
  if (urlPath.startsWith('/models/')) {
    const filename = path.basename(urlPath);
    const tmpPath = path.join(MODELS_DIR, filename);
    if (fs.existsSync(tmpPath)) {
      filePath = tmpPath;
    } else {
      filePath = path.join(ROOT_DIR, 'models', filename);
    }
  } else {
    filePath = path.join(ROOT_DIR, urlPath);
  }

  const isPathSafe = filePath.startsWith(ROOT_DIR) || (IS_VERCEL && filePath.startsWith('/tmp'));
  if (!isPathSafe) {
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
          ...getCORSHeaders(req),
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
          res.end(HTML_404);
        }
      });
    } else {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(HTML_404);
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

if (!IS_VERCEL) {
  server.listen(PORT, HOST, () => {
    const localIP = getLocalIP();
    console.log('');
    console.log('  [ AR Food Viewer — Server Running ]');
    console.log('  ------------------------------------------');
    console.log(`  Local:    http://localhost:${PORT}/`);
    console.log(`  Network:  http://${localIP}:${PORT}/`);
    console.log(`  Manage:   http://localhost:${PORT}/admin`);
    console.log('');
    console.log(`  QR URL:   http://${localIP}:${PORT}/ar-viewer.html`);
    console.log('');
    console.log('  [ Mobile Data / External Networks Testing ]');
    console.log('  To test on mobile data or outside your local Wi-Fi:');
    console.log('  1. Install ngrok: npm install -g ngrok (or localtunnel)');
    console.log(`  2. Run: ngrok http ${PORT} (or lt --port ${PORT})`);
    console.log('  3. Paste the generated https URL in the "Developer options"');
    console.log('     panel in the browser to update your QR codes.');
    console.log('');
  });
}

module.exports = server;
