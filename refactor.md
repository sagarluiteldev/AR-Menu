# Refactor AR Bistro to MERN Stack

Migrate the current zero-dependency Node.js + SQLite monolith into a proper **MERN stack** (MongoDB, Express, React, Node.js) while preserving every working feature: QR code generation, AR viewer, 3D model previews, admin CRUD, authentication, and local Wi-Fi testing.

---

## User Review Required

> [!IMPORTANT]
> **MongoDB Setup**: Using **local MongoDB (`mongod`)**. Ensure `mongod` is installed and running before starting the refactored server.

> [!IMPORTANT]
> **Existing Data**: The current SQLite database has 8 seeded menu items and your user account. We will write a one-time migration script to move this data into MongoDB automatically.

> [!WARNING]
> **Breaking Change Window**: During the refactor, the old `server.js` will be replaced. We will keep a backup copy at `server.legacy.js` so you can always revert by running `node server.legacy.js`.

## Confirmed Decisions

1. **MongoDB hosting**: Local MongoDB instance (`mongod`). Connection string: `mongodb://localhost:27017/ar-bistro`.
2. **React routing**: No new pages or renames. Keep the same 5 routes as the current HTML pages.

---

## Current Architecture

| Layer | Current Tech | File(s) |
|-------|-------------|---------|
| Server | Raw `http.createServer()`, zero dependencies | [server.js](file:///Users/lui/Documents/ar-food-viewer/server.js) (1025 lines) |
| Database | `node:sqlite` (experimental) | `data/db.sqlite` |
| Frontend | Vanilla HTML + inline `<script>` | 5 separate `.html` files |
| Styling | Single shared CSS | [styles.css](file:///Users/lui/Documents/ar-food-viewer/styles.css) |
| 3D/AR | `<model-viewer>` web component, QRCode.js | `js/model-viewer.min.js`, `js/qrcode.min.js` |
| Auth | Custom HMAC tokens via cookies | Inline in `server.js` |
| File uploads | Custom multipart parser | Inline in `server.js` |

## Target Architecture

| Layer | New Tech | Notes |
|-------|---------|-------|
| Server | **Express.js** | Routing, middleware, static serving |
| Database | **MongoDB** + **Mongoose** | Document store, schema validation |
| Frontend | **React** (Vite) | SPA with React Router |
| Styling | Same `styles.css` (imported into React) | Zero visual changes |
| 3D/AR | Same `<model-viewer>` + QRCode.js | Loaded via npm packages |
| Auth | **express-session** + **bcrypt** | Proper session store, salted hashing |
| File uploads | **multer** | Battle-tested multipart handling |

---

## Proposed Changes

### Backend — Express Server

#### [NEW] `server/package.json`
New backend package with Express dependencies:
- `express`, `mongoose`, `multer`, `bcrypt`, `express-session`, `connect-mongo`, `cors`, `dotenv`, `uuid`

#### [NEW] `server/index.js`
Express app entry point:
- Connect to MongoDB via Mongoose
- Mount middleware: `cors`, `express.json()`, `express-session` (with MongoStore), static file serving
- Mount API routers
- Serve React build in production, proxy in development
- Port/host config from `.env`

#### [NEW] `server/models/User.js`
Mongoose schema for users:
```
{ username, passwordHash, createdAt }
```
Mirrors the current SQLite `users` table. Uses bcrypt for hashing instead of manual PBKDF2.

#### [NEW] `server/models/FoodModel.js`
Mongoose schema for food models:
```
{ name, description, category, filename, originalFilename, createdBy, price, usdzFilename, createdAt, updatedAt }
```
Mirrors the current SQLite `models` table exactly.

#### [NEW] `server/routes/auth.js`
Express router handling:
- `POST /api/auth/signup` — register + auto-login (rate limited)
- `POST /api/auth/signin` — login (rate limited)
- `GET /api/auth/me` — get current session user
- `POST /api/auth/logout` — destroy session

Identical API contract to the current `server.js` auth routes.

#### [NEW] `server/routes/models.js`
Express router handling:
- `GET /api/models` — list all (public)
- `GET /api/models/:id` — get one (public)
- `POST /api/models` — create with file upload (auth required, multer)
- `PUT /api/models/:id` — update metadata (auth required, ownership check)
- `DELETE /api/models/:id` — delete model + files (auth required, ownership check)

Identical API contract to the current `server.js` model routes.

#### [NEW] `server/routes/network.js`
Express router handling:
- `GET /api/network-ip` — returns server's local network IP for QR generation

#### [NEW] `server/middleware/auth.js`
`requireAuth` middleware that checks `req.session.user` and returns 401 if missing. Replaces the inline `getSessionUser()` helper.

#### [NEW] `server/middleware/rateLimit.js`
Rate limiting middleware using `express-rate-limit`. Replaces the custom in-memory rate limiter.

#### [NEW] `server/seed.js`
One-time seed script that populates MongoDB with the same 8 menu items currently in `seedMenu()`. Also migrates existing SQLite user data if `data/db.sqlite` exists.

#### [MODIFY] [.gitignore](file:///Users/lui/Documents/ar-food-viewer/.gitignore)
Add `node_modules/`, `client/dist/`, and remove SQLite-specific entries.

#### [DELETE] `data/db.sqlite` (after successful migration)

---

### Frontend — React (Vite)

#### [NEW] `client/package.json`
React app dependencies:
- `react`, `react-dom`, `react-router-dom`, `@google/model-viewer`, `qrcode.react`, `vite`, `@vitejs/plugin-react`

#### [NEW] `client/vite.config.js`
Vite config with proxy to Express backend (`localhost:3000`) during development.

#### [NEW] `client/src/main.jsx`
React entry point. Renders `<App />` with `<BrowserRouter>`.

#### [NEW] `client/src/App.jsx`
Root component with `<Routes>`:
```
/           → <MenuPage />        (public landing page)
/ar-viewer  → <ARViewerPage />    (public AR viewer)
/login      → <LoginPage />       (admin login)
/signup     → <SignupPage />      (admin signup)
/admin      → <AdminPage />       (protected dashboard)
```

#### [NEW] `client/src/index.css`
Direct copy of the current [styles.css](file:///Users/lui/Documents/ar-food-viewer/styles.css). No visual changes whatsoever.

---

#### [NEW] `client/src/pages/MenuPage.jsx`
Converts [index.html](file:///Users/lui/Documents/ar-food-viewer/index.html) into a React component:
- `useState` for `allModels`, `activeFilter`
- `useEffect` to fetch `/api/models` and `/api/network-ip` on mount
- Category filter buttons rendered from state
- Menu cards with conditional `<model-viewer>` (Pizza/Burger) or SVG placeholder
- Product modal with QR code generation (using `qrcode.react`)
- Automatic localhost vs production QR URL detection

#### [NEW] `client/src/pages/ARViewerPage.jsx`
Converts [ar-viewer.html](file:///Users/lui/Documents/ar-food-viewer/ar-viewer.html) into a React component:
- `useSearchParams` to get `?id=` from URL
- `useEffect` to fetch `/api/models/:id`
- `<model-viewer>` with `scale="0.3 0.3 0.3"`, AR modes, camera controls
- Identical layout: brand header, viewer, AR button, model info, footer

#### [NEW] `client/src/pages/LoginPage.jsx`
Converts [login.html](file:///Users/lui/Documents/ar-food-viewer/login.html) into a React component:
- Controlled form inputs
- `POST /api/auth/signin` on submit
- Redirect to `/admin` on success
- "Forgot password?" info tooltip
- Link to signup page

#### [NEW] `client/src/pages/SignupPage.jsx`
Converts [signup.html](file:///Users/lui/Documents/ar-food-viewer/signup.html) into a React component:
- Controlled form inputs
- `POST /api/auth/signup` on submit
- Redirect to `/admin` on success

#### [NEW] `client/src/pages/AdminPage.jsx`
Converts [manage.html](file:///Users/lui/Documents/ar-food-viewer/manage.html) into a React component:
- Auth check on mount (redirect to `/login` if not authenticated)
- 2-column dashboard grid layout (upload form + inventory list)
- Profile pill dropdown with click toggle
- Upload form with `FormData` and `POST /api/models`
- Edit modal with `PUT /api/models/:id`
- Delete confirmation modal with `DELETE /api/models/:id`
- Model cards with conditional 3D preview (Pizza/Burger) or SVG placeholder

---

#### [NEW] `client/src/components/Header.jsx`
Reusable centered header component (`<header class="landing-header">`) used by MenuPage, AdminPage, and ARViewerPage.

#### [NEW] `client/src/components/ProfileDropdown.jsx`
Click-toggled user profile pill dropdown. Used in AdminPage.

#### [NEW] `client/src/components/ProductModal.jsx`
Modal overlay with `<model-viewer>`, QR code generation, and AR/3D distinction logic. Used in MenuPage.

#### [NEW] `client/src/components/MenuCard.jsx`
Individual menu item card with conditional 3D preview or SVG placeholder. Used in MenuPage.

#### [NEW] `client/src/components/CategoryFilters.jsx`
Row of filter buttons for cuisine categories. Used in MenuPage.

---

### Project Structure After Refactor

```
ar-food-viewer/
├── server/
│   ├── package.json
│   ├── index.js                 ← Express entry point
│   ├── seed.js                  ← DB seeder + SQLite migration
│   ├── models/
│   │   ├── User.js              ← Mongoose schema
│   │   └── FoodModel.js         ← Mongoose schema
│   ├── routes/
│   │   ├── auth.js              ← Auth endpoints
│   │   ├── models.js            ← CRUD endpoints
│   │   └── network.js           ← Network IP endpoint
│   └── middleware/
│       ├── auth.js              ← requireAuth middleware
│       └── rateLimit.js         ← Rate limiter
├── client/
│   ├── package.json
│   ├── vite.config.js
│   ├── index.html               ← Vite entry HTML
│   ├── public/
│   │   └── models/              ← .glb/.usdz files (symlinked or copied)
│   └── src/
│       ├── main.jsx
│       ├── App.jsx
│       ├── index.css            ← Exact copy of current styles.css
│       ├── pages/
│       │   ├── MenuPage.jsx
│       │   ├── ARViewerPage.jsx
│       │   ├── LoginPage.jsx
│       │   ├── SignupPage.jsx
│       │   └── AdminPage.jsx
│       └── components/
│           ├── Header.jsx
│           ├── ProfileDropdown.jsx
│           ├── ProductModal.jsx
│           ├── MenuCard.jsx
│           └── CategoryFilters.jsx
├── models/                      ← Uploaded .glb/.usdz files (served by Express)
├── server.legacy.js             ← Backup of current monolith
├── package.json                 ← Root workspace config
├── .env                         ← MONGODB_URI, SESSION_SECRET, PORT
└── .gitignore
```

---

## Verification Plan

### Automated Tests
```bash
# 1. Start MongoDB (local or verify Atlas connection)
mongosh --eval "db.runCommand({ ping: 1 })"

# 2. Install dependencies
cd server && npm install
cd ../client && npm install

# 3. Seed database
cd ../server && node seed.js

# 4. Start backend
npm start

# 5. Start frontend dev server
cd ../client && npm run dev

# 6. Verify API endpoints
curl http://localhost:3000/api/models              # Should return 8 items
curl http://localhost:3000/api/network-ip           # Should return local IP
```

### Manual Verification
- Open `http://localhost:5173/` → Public menu loads with all 8 items, filters work
- Click Pizza/Burger → 3D model-viewer loads, QR code generates with local IP
- Click Momo/Chow Mein/Sekuwa → SVG placeholder icon, no model-viewer loaded
- Scan QR from mobile on same Wi-Fi → AR viewer opens, model loads at 30% scale
- Navigate to `/admin` → Redirects to `/login`
- Log in with existing credentials → Dashboard loads with 2-column layout
- Upload, edit, delete models → All CRUD operations work
- Profile dropdown → Click to toggle, click outside to close
- Direct `/manage.html` → Returns 404
