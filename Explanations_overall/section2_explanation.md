# 📌 Section 2 — Backend Foundation + Auth APIs — Implementation Guide

## 🗂️ Files Created

| File | Purpose |
|------|---------|
| [`authService.js`](../server/src/services/authService.js) | Business logic: register, login, profile, token refresh |
| [`authController.js`](../server/src/controllers/authController.js) | HTTP handlers (thin layer over service) |
| [`authRoutes.js`](../server/src/routes/authRoutes.js) | Route definitions + middleware wiring |
| [`auth.js`](../server/src/middleware/auth.js) | `verifyToken` + `authorize()` RBAC middleware |
| [`validators.js`](../server/src/middleware/validators.js) | Input validation with express-validator |
| [`rateLimiter.js`](../server/src/middleware/rateLimiter.js) | Global + auth-specific rate limiters |
| [`errorHandler.js`](../server/src/middleware/errorHandler.js) | Centralized error handler (PG, JWT, validation) |
| [`AppError.js`](../server/src/utils/AppError.js) | Custom error class with HTTP status codes |
| [`responseHelper.js`](../server/src/utils/responseHelper.js) | `sendSuccess()` / `sendError()` response formatters |
| [`app.js`](../server/src/app.js) | Updated to wire everything together |

---

## 🏗️ Architecture — How It All Connects

```mermaid
graph TD
    Client["Client (Browser / Postman)"]
    
    subgraph Express["Express Server (port 5001)"]
        Helmet["Helmet (Security Headers)"]
        CORS["CORS"]
        Morgan["Morgan (Logger)"]
        RateLimit["Rate Limiter (100 req/15min)"]
        JSON["JSON Parser"]
        
        subgraph AuthRoutes["/api/auth/*"]
            AuthRL["Auth Rate Limiter (10 req/15min)"]
            Validation["express-validator"]
            ValErrors["handleValidationErrors"]
            
            subgraph Protected["Protected Routes"]
                VerifyToken["verifyToken (JWT)"]
                Authorize["authorize('role')"]
            end
            
            Controller["Auth Controller"]
        end
        
        Service["Auth Service"]
        ErrHandler["Error Handler"]
    end
    
    DB["PostgreSQL (users table)"]
    
    Client --> Helmet --> CORS --> Morgan --> RateLimit --> JSON
    JSON --> AuthRoutes
    AuthRL --> Validation --> ValErrors --> Controller
    VerifyToken --> Authorize --> Controller
    Controller --> Service
    Service --> DB
    Controller -.->|"next(err)"| ErrHandler
```

---

## 🔐 JWT Token Flow — Step by Step

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Express Server
    participant DB as PostgreSQL
    
    Note over C,DB: Registration Flow
    C->>S: POST /api/auth/register {name, email, password}
    S->>S: Validate input (express-validator)
    S->>DB: Check if email exists
    DB-->>S: No existing user
    S->>S: Hash password (bcrypt, 12 rounds)
    S->>DB: INSERT INTO users
    DB-->>S: New user row
    S->>S: Generate accessToken (15min) + refreshToken (7d)
    S-->>C: 201 {user, accessToken, refreshToken}
    
    Note over C,DB: Login Flow
    C->>S: POST /api/auth/login {email, password}
    S->>DB: SELECT user WHERE email = ?
    DB-->>S: User with password_hash
    S->>S: bcrypt.compare(password, hash)
    S->>S: Generate new token pair
    S-->>C: 200 {user, accessToken, refreshToken}
    
    Note over C,DB: Protected Request
    C->>S: GET /api/auth/me [Authorization: Bearer <token>]
    S->>S: jwt.verify(token) → {id, email, role}
    S->>DB: SELECT user WHERE id = ?
    DB-->>S: User exists ✓
    S->>S: Attach user to req.user
    S-->>C: 200 {user profile}
    
    Note over C,DB: Token Refresh (when access token expires)
    C->>S: POST /api/auth/refresh {refreshToken}
    S->>S: jwt.verify(refreshToken)
    S->>DB: SELECT user WHERE id = ?
    S->>S: Generate NEW accessToken + NEW refreshToken
    S-->>C: 200 {new accessToken, new refreshToken}
```

---

## 🔑 Key Concepts Explained

### 1. Password Hashing (bcrypt)

```
Password: "MyP@ssw0rd"
    ↓ bcrypt.hash(password, 12)
Hash: "$2a$12$LJ3m4ys5L.Ku8YHKn3Ggle5VbRmr8xJn8pf/HUcX7m4z0Xr/sCBOq"
    ↓ bcrypt.compare(password, hash) → true ✓
```

> [!IMPORTANT]
> **Why 12 salt rounds?** Each round doubles the hashing time. 12 rounds ≈ 250ms — slow enough to make brute-force infeasible (would take centuries), fast enough for users not to notice.

### 2. JWT Structure

A JWT has 3 parts, separated by dots:
```
eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IjEyMyIsImVtYWlsIjoiam9obkB0ZXN0LmNvbSIsInJvbGUiOiJ1c2VyIn0.xxxxx
 ↑ Header (algo)        ↑ Payload (data)                                                            ↑ Signature
```

| Part | Contains | Purpose |
|------|----------|---------|
| Header | `{ alg: "HS256" }` | Signing algorithm |
| Payload | `{ id, email, role, exp }` | User data (NOT encrypted, just encoded) |
| Signature | `HMAC(header + payload, secret)` | Proves the token wasn't tampered with |

> [!WARNING]
> JWTs are **not encrypted** — anyone can decode the payload. Never put sensitive data (passwords, SSNs) in them. They're signed, not secret.

### 3. Access Token vs Refresh Token

| | Access Token | Refresh Token |
|---|---|---|
| **Lifetime** | 15 minutes | 7 days |
| **Contains** | `{ id, email, role }` | `{ id, tokenId }` |
| **Sent via** | `Authorization: Bearer <token>` header | Request body (prod: httpOnly cookie) |
| **Used for** | Authenticating every API request | Getting a new access token when expired |
| **If stolen** | Attacker has 15 min of access | Rotation detects stolen tokens |

### 4. Refresh Token Rotation

```
  Token A issued → User sends Token A → New Token B issued → Token A invalidated
                                         ↓
                  If attacker uses Token A → REJECTED (already used)
                  → Signal compromise → Revoke all tokens
```

### 5. RBAC (Role-Based Access Control)

```javascript
// authorize() is a middleware factory — it returns a middleware function
// that checks if the user's role is in the allowed list

router.post('/movies', verifyToken, authorize('admin'), createMovie);
//                     ↑ Must be logged in  ↑ Must be admin

router.get('/me', verifyToken, authorize('user', 'admin'), getMe);
//                              ↑ Both roles allowed
```

### 6. The Middleware Pipeline

Every request flows through this chain in order:

```
Request In
    ↓
┌─ Helmet ──────────── Sets security headers (X-Frame-Options, CSP, etc.)
├─ CORS ────────────── Checks origin, rejects unauthorized frontends
├─ Morgan ──────────── Logs: "POST /api/auth/login 200 45ms"
├─ Rate Limiter ────── Rejects if > 100 req/15min from this IP
├─ JSON Parser ─────── Parses body: '{"email":"..."}' → req.body
├─ Auth Rate Limiter ── Rejects if > 10 req/15min (auth routes only)
├─ Validator ───────── Checks: is email valid? password 8+ chars?
├─ handleValidationErrors ── Returns 400 with field errors if invalid
├─ verifyToken ─────── (protected routes) Decodes JWT → req.user
├─ authorize ───────── (protected routes) Checks req.user.role
├─ Controller ──────── Calls service, sends response
└─ Error Handler ───── Catches any throw/next(err), formats error response
```

---

## 🧪 API Endpoints

| Method | Endpoint | Auth | Rate Limit | Description |
|--------|----------|------|------------|-------------|
| `POST` | `/api/auth/register` | ❌ | 10/15min | Create account |
| `POST` | `/api/auth/login` | ❌ | 10/15min | Login → tokens |
| `POST` | `/api/auth/refresh` | ❌ | 10/15min | Refresh tokens |
| `GET`  | `/api/auth/me` | ✅ Bearer | 100/15min | Get profile |
| `PUT`  | `/api/auth/profile` | ✅ Bearer | 100/15min | Update profile |

### Example cURL Commands

```bash
# Register
curl -X POST http://localhost:5001/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"John Doe","email":"john@test.com","password":"Test1234","phone":"9876543210"}'

# Login
curl -X POST http://localhost:5001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"john@test.com","password":"Test1234"}'

# Get Profile (replace <token> with the accessToken from login response)
curl http://localhost:5001/api/auth/me \
  -H "Authorization: Bearer <token>"

# Update Profile
curl -X PUT http://localhost:5001/api/auth/profile \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"name":"John Updated","phone":"1234567890"}'

# Refresh Token
curl -X POST http://localhost:5001/api/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refreshToken":"<refreshToken from login>"}'
```

---

## 🛡️ Security Layers

| Layer | What It Does | Protects Against |
|-------|-------------|------------------|
| **Helmet** | Sets 15+ security headers | Clickjacking, XSS, MIME sniffing |
| **CORS** | Whitelists frontend origin | Cross-site request forgery |
| **Rate Limiter** | 10 req/15min on auth | Brute-force login attacks |
| **express-validator** | Validates/sanitizes input | SQL injection, XSS, bad data |
| **bcrypt (12 rounds)** | Slow password hashing | Rainbow table attacks |
| **JWT expiry (15min)** | Short-lived tokens | Token theft impact |
| **Refresh rotation** | Single-use refresh tokens | Replay attacks |
| **Same error msg** | "Invalid email or password" | Email enumeration |

---

## 📁 Project Structure After Section 2

```
server/src/
├── app.js                          ← Updated: routes + error handler + rate limiter
├── config/
│   ├── db.js                       ← PostgreSQL pool (from Section 1)
│   ├── redis.js                    ← Redis client (from Section 1)
│   ├── schema.sql                  ← DB schema (from Section 1)
│   ├── migrate.js                  ← Migration runner (from Section 1)
│   └── seed.js                     ← Seed data (from Section 1)
├── controllers/
│   └── authController.js           ← NEW: HTTP handlers for auth
├── middleware/
│   ├── auth.js                     ← NEW: verifyToken + authorize
│   ├── errorHandler.js             ← NEW: centralized error handling
│   ├── rateLimiter.js              ← NEW: global + auth rate limits
│   └── validators.js               ← NEW: input validation rules
├── routes/
│   └── authRoutes.js               ← NEW: route definitions
├── services/
│   └── authService.js              ← NEW: business logic
└── utils/
    ├── AppError.js                 ← NEW: custom error class
    └── responseHelper.js           ← NEW: response formatters
```
