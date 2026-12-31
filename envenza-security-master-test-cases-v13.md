# ENVENZA Master Security Test Cases & Pre-Launch Gap Audit

**Based on:** `ENVENZA_Security_PreLaunch_PostLaunch_Checklist.txt`\
**Audited Codebase:** `src_hardened_v9.zip` (Node.js / Express / Sequelize / MySQL backend + `sockets/socketServer.js` hardened)\
**Environment Audited:** Static Code + Unit Tests + **Live Playwright Phases 1–5 (`83/83 PASSED` on `envenza_local`:5000)**\
**Status Legend (Checklist Standard):**

* `[PASS-CODE]` Verified in code / local tests (still re-test on staging/production before marking final `[PASS]`)
* `[FIX]` Real defect/gap found in code — owner & fix required before launch
* `[FAIL]` Release blocker missing from current implementation
* `[ ] NOT CHECKED` Requires live Railway, Git history, Flutter APK, or third-party console verification

---

## 1. Release Blockers Dashboard (`U01–U15`)

| Blocker | Requirement | Current Status | Finding Summary |
| --- | --- | --- | --- |
| U01 | No unauthenticated access to private data | `[PASS-CODE]` | Auth middleware enforces Bearer JWT + DB lookup on private user, organizer, admin, order, payment, chat, KYC routes. Re-verify live. |
| U02 | No cross-account IDOR access | `[PASS-CODE]` | Ownership checks verified in `orderController`, `paymentsController`, `chatController`, `organizerBusinessController`, `notificationService`. Run dynamic IDOR suite (Section D) on staging. |
| U03 | No user/organizer access to admin APIs | `[PASS-CODE]` | `adminRoutes.js` mounts `requireAuth` + `adminOnly` globally after `/login`. |
| U04 | No client-controlled amount/status/balance | `[PASS-CODE]` | `orderController` & `paymentsController` compute prices from DB; `sandboxPaymentController` gated off in prod (`403`). |
| U05 | Non-bypassable payment/webhook signature | `[PASS-CODE]` | `razorpayService.js` uses HMAC-SHA256 + `crypto.timingSafeEqual` over `req.rawBody` for webhooks and strict string checks after FIX-05. |
| U06 | No duplicate payment/booking/credit/withdrawal | `[FIX]` | Row-locking & webhook idempotency exist, **but** `createOrder` & `createPayment` lack `Idempotency-Key` headers (G18). |
| U07 | No exposed secrets in source/APK/logs | `[ ] NOT CHECKED` | No hardcoded secrets found in `src_fixed.zip`. Must still scan full **Git history** (B01), **Railway env** (B04), and **Flutter APK** (B06/B07). |
| U08 | No publicly accessible KYC documents | `[PASS-CODE]` | `adminKycController.js` uses `cloudinary.utils.private_download_url(..., { type: "authenticated", expires_at })`. Confirm Cloudinary bucket delivery rules live. |
| U09 | HTTPS only in production | `[ ] NOT CHECKED` | `app.js` sets HSTS in prod + `trust proxy: 1`. Must verify live Railway HTTPS redirect & TLS certificate. |
| U10 | No critical SQLi, RCE, auth bypass, priv esc | `[FAIL]` | No SQLi/RCE found in code, **but** Admin MFA (C21/L01), token revocation/logout (C15/C16), and account suspension checks (C27/C28) are **not implemented**. |
| U11 | Usable production backup & restore drill | `[ ] NOT CHECKED` | Requires Railway automated backup configuration + actual restore drill (F07/F08). |
| U12 | Zero unresolved Critical/High findings | `[FIX]` | 12 code defects fixed in `src_fixed.zip`; open High/Critical gaps listed in Section 3 below. |
| U13 | Incident response contacts & revocation | `[ ] NOT CHECKED` | Governance item (A14/T01–T02) — document owners before launch. |
| U14 | Approved & consistent fee/tax/payout math | `[FIX]` | `organizerWalletService.js:62` flags **10% platform fee needs business-policy approval**. Reconcile with Flutter's 18% tax / 5% deduction assumptions (H01–H03). |
| U15 | Verified prod migration/schema parity | `[ ] NOT CHECKED` | Verify all SQL files in `migrations/` actually ran on Railway MySQL (F20/F21). |

---

## 2. Priority Code Gaps to Implement Before Public Launch

1. **\[CRITICAL — C21 / L01 / R06\] Admin Multi-Factor Authentication (MFA):** Zero MFA/TOTP code exists in backend. Add TOTP (e.g., RFC 6238 authenticator app) required for all `role === 'admin'` logins.
2. **\[HIGH — C15 / C16 / Q17\] Session / Token Revocation & Logout:** Stateless JWTs remain valid for 24h after logout or password reset. Add a `token_version` integer column on `users`, embed `tv` in JWT payload, verify `payload.tv === user.token_version` in `authMiddleware.js` / `requireAuth.js`, and increment on logout/password reset.
3. **\[HIGH — C27 / C28 / D19 / F25 / L11\] Account Status Enforcement:** Zero `is_active` / `is_suspended` / `is_deleted` checks exist in `authMiddleware.js` or `requireAuth.js`. Add `status` (e.g., `active | suspended | deleted`) check on every protected request so suspended/deleted users are rejected with `403`/`401` immediately.
4. **\[HIGH — I01\] Magic-Byte File Content Inspection:** Uploads only check client-supplied `file.mimetype` + filename extension. Add server-side magic-byte inspection (`file-type` or buffer signature check) for JPEG/PNG/WebP/PDF/MP4 before uploading to Cloudinary.
5. **\[MEDIUM — M02\] Shared Rate-Limit & OTP Attempt Store:** `express-rate-limit` and `resetAttempts` in `authController.js` are in-memory (`Map`). Move to Redis when scaling beyond 1 Railway instance (and so restarts don't clear brute-force counters).
6. **\[MEDIUM — G18 / G19\] Client Idempotency Keys:** Support `Idempotency-Key` header on `POST /api/orders`, `POST /api/payments`, and `POST /api/organizer/dashboard/withdrawals`.
7. **\[MEDIUM — G20 / M09\] Unpaid Booking Reservation Expiry:** Add a scheduled job to expire abandoned `PENDING` orders (e.g., >15 min) and atomically restore `ticket.quantity`.
8. **\[MEDIUM — B14\] Complete `.env.example`:** Add safe placeholders for `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `CLOUDINARY_*`, `GOOGLE_CLIENT_ID`, `CORS_ORIGINS`, `APP_URL`, `EMAIL_*`.

---

## 3. Master Security Test Case Matrix (105 Test Cases)

### B. Secrets, Config & Logging (`SEC-B`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-B01 | B01 | Git history secret leak | Run `gitleaks detect --source .` or `trufflehog` on full repo | 0 leaked keys/secrets across all commits | `[ ] NOT CHECKED` | Critical |
| SEC-B02 | B02 | `.env` / keystore committed | Check `git ls-files` for `.env`, `*.jks`, `*.keystore`, `serviceAccount*.json` | None tracked in Git | `[ ] NOT CHECKED` | Critical |
| SEC-B03 | B06/B07 | Flutter APK secret extraction | Decompile release APK (`jadx`/`strings`) and search `rzp_live`, `secret`, `CLOUDINARY` | Zero server secrets inside APK | `[ ] NOT CHECKED` | Critical |
| SEC-B04 | B12 | Sensitive header/token logging | Trigger 401/500 with `Authorization: Bearer TEST_SECRET_123` and inspect stdout logs | Token value never appears in logs | `[PASS-CODE]` | High |
| SEC-B05 | B13 | Stack trace leak in production | Set `NODE_ENV=production`, force an unhandled error | Returns `{ success: false, message: "Internal Server Error" }` with no stack | `[PASS-CODE]` | High |
| SEC-B06 | B14 | `.env.example` placeholders only | Inspect `.env.example` | Placeholders only; no real credentials | `[PASS-CODE]` | Medium |
| SEC-B07 | B12 | OTP secret fallback check | Unset `JWT_SECRET`, call `hashCode()` | Fails closed (throws error), never signs with `""` (FIX-04) | `[PASS-CODE]` | High |

### C. Authentication & Account Security (`SEC-C`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-C01 | C01 | Bcrypt cost factor | Register user, inspect `password_hash` in DB | Starts with `$2b$12$` (cost 12) | `[PASS-CODE]` | High |
| SEC-C02 | C02 | Account enumeration on login | `POST /api/auth/signin` with unknown email vs wrong password | Identical `401` message `"Invalid credentials"` & equalized timing | `[PASS-CODE]` | Medium |
| SEC-C03 | C02 | Account enumeration on forgot-password | `POST /api/auth/forgot-password` with registered vs unregistered email | Identical `200` generic message | `[PASS-CODE]` | Medium |
| SEC-C04 | C03 | Common/weak password rejection | Signup with `password123`, `12345678`, `abcdefg`, or 73-byte password | `400` rejected with validation message | `[PASS-CODE]` | Medium |
| SEC-C05 | C03 | Signup `confirm_password` bypass | Signup with `password: "Valid1234"`, `confirm_password: ""` | `400` `"Passwords do not match"` (FIX-04) | `[PASS-CODE]` | High |
| SEC-C06 | C04 | Login brute-force throttling | Send 16 rapid `POST /api/auth/signin` requests | Request 16 returns `429` | `[PASS-CODE]` | High |
| SEC-C07 | C22 | Admin login stricter limiter | Send 6 rapid `POST /api/admin/login` requests | Request 6 returns `429` | `[PASS-CODE]` | High |
| SEC-C08 | C08/C09 | OTP storage format | Request reset code, inspect `users.reset_code` in DB | Stored as HMAC hash, never plaintext 6-digit OTP | `[PASS-CODE]` | High |
| SEC-C09 | C10 | Old OTP invalidation | Request OTP #1, then OTP #2, verify OTP #1 | OTP #1 rejected (`400`) | `[PASS-CODE]` | High |
| SEC-C10 | C11 | OTP brute force | Send 6 wrong OTPs to `POST /api/auth/verify-reset-code` | Attempt 6 returns `429` | `[PASS-CODE]` | High |
| SEC-C11 | C13/C14 | Reset marker single-use | Verify OTP, reset password twice with same email | Second reset rejected (`400`) | `[PASS-CODE]` | High |
| SEC-C12 | C15 | Token invalidation after password reset | Reset password, call `/api/users/profile` or chat socket with old JWT | `401 Session has been revoked` / socket `Unauthorized` (`token_version` checked in HTTP & WS) | `[PASS-CODE]` | High |
| SEC-C13 | C16 | Server-side logout | `POST /api/auth/logout`, replay old JWT on HTTP or chat socket | `401 Session has been revoked` / socket `Unauthorized` | `[PASS-CODE]` | High |
| SEC-C14 | C21 | Admin MFA enforcement | Login as admin with valid email/password | TOTP enforced via `verifyTotpCode()`; fails closed if `mfa_enabled && !mfa_secret`. Set `ADMIN_MFA_REQUIRED=true` in Railway prod | `[PASS-CODE]` | Critical |
| SEC-C15 | C23 | Missing / malformed / expired JWT | Call protected endpoint with no header, `Basic x`, `Bearer a.b`, expired JWT | All return `401` | `[PASS-CODE]` | Critical |
| SEC-C16 | C24 | JWT `alg: none` attack | Send JWT signed with `alg: "none"` | Rejected `401` (`algorithms: ['HS256']` enforced) | `[PASS-CODE]` | Critical |
| SEC-C17 | C24/C25 | Wrong issuer/audience JWT | Send JWT signed with same secret but wrong `iss` or `aud` | Rejected `401` | `[PASS-CODE]` | High |
| SEC-C18 | C26 | Google Login unverified email | Send Google ID token with `email_verified: false` | Rejected `401` | `[PASS-CODE]` | High |
| SEC-C19 | C26 | Google Login missing config/body | Call `POST /api/auth/google-login` with empty body or no `GOOGLE_CLIENT_ID` | Returns `400`/`503` cleanly (FIX-04) | `[PASS-CODE]` | Medium |
| SEC-C20 | C27/C28 | Suspended/deleted user access | Suspend/delete user; try `signin`, `googleLogin`, `sendResetCode`, `resetPassword`, HTTP API, or chat socket | Blocked (`403`/`400`/silent generic `200`/socket `Unauthorized`) with zero state mutation | `[PASS-CODE]` | Critical |
| SEC-C21 | C26 | Login with `GOOGLE_LOGIN` password | `POST /api/auth/signin` with `password: "GOOGLE_LOGIN"` for OAuth user | Rejected `401` (bcrypt regex guard) | `[PASS-CODE]` | Critical |

### D. Authorization, Role Separation & IDOR (`SEC-D`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-D01 | D03 | User accessing Admin routes | User JWT calls `GET /api/admin/users`, `/events`, `/bookings`, `/dashboard/stats` | `403 Admin access only` | `[PASS-CODE]` | Critical |
| SEC-D02 | D04 | Organizer accessing Admin routes | Organizer JWT calls `PATCH /api/admin/organizers/1/kyc/approve` | `403 Admin access only` | `[PASS-CODE]` | Critical |
| SEC-D03 | D03 | User accessing Organizer dashboard | User JWT calls `GET /api/organizer/dashboard/overview` | `403` with `success: false` (FIX-10) | `[PASS-CODE]` | Critical |
| SEC-D04 | D03 | Unauthenticated Organizer dashboard | No token calls `GET /api/organizer/dashboard/overview` | `401` with `success: false` (FIX-10) | `[PASS-CODE]` | Critical |
| SEC-D05 | D06/D08 | User A reads User B booking | User A calls `GET /api/orders/bookings/{userB_orderId}` | `404 Booking not found` | `[PASS-CODE]` | Critical |
| SEC-D06 | D06/D08 | User A reads User B payments | User A calls `GET /api/payments/order/{userB_orderId}` | `404 Order not found` | `[PASS-CODE]` | Critical |
| SEC-D07 | D06/D08 | User A verifies User B payment | User A calls `POST /api/payments/razorpay/verify` with User B `payment_id` | `403` | `[PASS-CODE]` | Critical |
| SEC-D08 | D06/D08 | User A fails User B payment | User A calls `POST /api/payments/{userB_paymentId}/fail` | `403` | `[PASS-CODE]` | Critical |
| SEC-D09 | D05/D08 | Organizer A reads Org B business info | Org A calls `GET /api/organizer/{orgB_id}/business-info` | `403` (`canAccessOrganizer`); tested Org A vs Org B (`403`), self (`200`), admin (`200`) | `[PASS-CODE]` | Critical |
| SEC-D10 | D05/D08 | Organizer A updates Org B event pricing | Org A calls `PATCH /api/organizer/dashboard/events/{orgB_eventId}/pricing` | `404` (scoped to `{ id: eventId, organizer_id: req.user.id }`) | `[PASS-CODE]` | Critical |
| SEC-D11 | D05/D08 | User C reads Chat Room A-B | User C calls `GET /api/chats/{roomAB_id}/messages` | `403 Access denied` | `[PASS-CODE]` | Critical |
| SEC-D12 | D05/D08 | User C joins Chat Socket Room A-B | User C emits `join-room` / `send-message` for Room A-B | Emits `error: 'Access denied'` / `'Unauthorized'` | `[PASS-CODE]` | Critical |
| SEC-D13 | D11/D12 | Role self-promotion on signup | `POST /api/auth/signup` with `"role": "admin"` | Created user has `role: "user"` (forced server-side) | `[PASS-CODE]` | Critical |
| SEC-D14 | D12/D13 | Role self-promotion on profile update | `PUT /api/users/profile/update` with `"role": "admin"`, `"is_verified": true` | Ignored; role unchanged in DB | `[PASS-CODE]` | Critical |
| SEC-D15 | D09 | Spoof `customer_id` on order create | `POST /api/orders` with `"customer_id": 999` | Order created for `req.user.id`, not `999` | `[PASS-CODE]` | Critical |
| SEC-D16 | D08 | Organizer books own event | Organizer calls `POST /api/orders` for own `event_id` | `400 "You cannot book your own event"` | `[PASS-CODE]` | High |
| SEC-D17 | D03 | User lists all orders | User JWT calls `GET /api/orders` | `403 Admin access only` | `[PASS-CODE]` | Critical |
| SEC-D18 | D03 | User lists all users | User JWT calls `GET /api/users/admin/users` | `403 Admin access only` | `[PASS-CODE]` | Critical |
| SEC-D19 | D03 | User lists all event tickets | User JWT calls `GET /api/event-tickets` | `403 Admin access only` | `[PASS-CODE]` | High |
| SEC-D20 | D17 | Flutter token separation | Verify admin token cannot hit user flows accidentally & cleared on logout | `TokenStorage` uses `FlutterSecureStorage` with separate `USER_TOKEN` and `ADMIN_TOKEN` keys; `AdminSessionManager` calls `AuthService.logout()` on 401. | `[PASS-CODE]` | High |

### E. API, Input Validation & Web Security (`SEC-E`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-E01 | E03 | CORS untrusted origin | Request with `Origin: https://evil.com` | No `Access-Control-Allow-Origin` header returned | `[PASS-CODE]` | High |
| SEC-E02 | E05/E06 | Security headers & fingerprinting | `GET /health` | Has Helmet headers, no `X-Powered-By` | `[PASS-CODE]` | Medium |
| SEC-E03 | E07 | Oversized JSON payload | Send 2MB JSON body | `413 Payload Too Large` | `[PASS-CODE]` | High |
| SEC-E04 | E07 | Malformed JSON body | Send `{invalid` with `Content-Type: application/json` | `400 Bad Request` | `[PASS-CODE]` | Medium |
| SEC-E05 | E22 | HTTP Parameter Pollution & nested query objects | `GET /api/events?city_id=1&city_id=2` or `?filter[a]=1` | `400 Invalid query parameters` (`query parser: 'simple'` + array/object rejection) | `[PASS-CODE]` | Medium |
| SEC-E06 | E09/E14 | Prototype pollution payload | Send `{"__proto__":{"isAdmin":true}}` or `{"constructor":{}}` | `400 Invalid request payload` | `[PASS-CODE]` | High |
| SEC-E07 | E09 | Deeply nested JSON DoS | Send object nested 25 levels deep | `400 Invalid request payload` (`depth > 20`) | `[PASS-CODE]` | Medium |
| SEC-E08 | E26 | Disallowed HTTP method | Send `TRACE /api/events` | `405 Method Not Allowed` | `[PASS-CODE]` | Low |
| SEC-E09 | E11/E12 | SQLi & LIKE wildcard abuse | Parameterized `:replacements`, escaped `[\\ % _]` & 100-char cap across all search controllers (incl. `dashboardController.js`) | Code parameterized & escaped; still run live SQLi probes on staging | `[PASS-CODE]` | Critical |
| SEC-E10 | E27 | Health endpoint info leak | `GET /health` | Returns only `{ "status": "ok" }` | `[PASS-CODE]` | Low |
| SEC-E11 | E09 | Invalid ID types | Pass `abc`, `-1`, `0`, `1.5`, `99999999999999999` in `order_id`, `payment_id`, `roomId` | `400` Bad Request cleanly (FIX-06/07) | `[PASS-CODE]` | High |
| SEC-E12 | E09 | Whitespace-only email update | `PUT /api/users/profile/update` with `email: "   "` | `400 Invalid email` (FIX-08) | `[PASS-CODE]` | Medium |
| SEC-E13 | E01/E02 | Production HTTP redirect | `curl -i http://<railway-domain>/health` | Rejected or 301/308 redirected to HTTPS | `[ ] NOT CHECKED` | Critical |
| SEC-E14 | E19 | Pagination max limit & negative limit abuse | `?limit=100000&limit=-5&page=-5` across all 8 list endpoints | Clamped safely (`dashboardController.getRecentEvents` fixed with `Math.max(1, ...)`) | `[PASS-CODE]` | Medium |
| SEC-E15 | E16 | XSS in event title/comment/bio | Store `<script>alert(1)</script>` | JSON-escaped (`json escape: true`) & safely rendered in clients | `[ ] NOT CHECKED` | High |

### F. Database & Data Protection (`SEC-F`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-F01 | F04 | DB TLS certificate validation | Deploy with `NODE_ENV=production` | `rejectUnauthorized: true` + bundled Railway CA | `[PASS-CODE]` | Critical |
| SEC-F02 | F01/F02/F03 | MySQL public exposure & least privilege | Verify Railway DB user isn't `root` & port not public | Non-root user, private networking only | `[ ] NOT CHECKED` | Critical |
| SEC-F03 | F07/F08 | Automated backup & restore drill | Restore latest backup to isolated DB | All tables/rows intact, app boots cleanly | `[ ] NOT CHECKED` | Critical |
| SEC-F04 | F16 | Transaction atomicity | Simulate DB failure mid-`createOrder` or mid-`verifyRazorpayPayment` | Full rollback; no deducted stock without order or PAID without SUCCESS | `[PASS-CODE]` | Critical |
| SEC-F05 | F20/F21 | Live Railway schema parity | Compare `migrations/*.sql` & Sequelize models against Railway `SHOW TABLES` | Zero missing columns/tables | `[ ] NOT CHECKED` | Critical |
| SEC-F06 | F22 | No `sequelize.sync({ alter/force })` | Static check across all 106 JS files | Zero `.sync()` calls in codebase | `[PASS-CODE]` | High |

### G. Payments, Orders, Bookings & Refunds (`SEC-G`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-G01 | G02 | Client price tampering on order | `POST /api/orders` with `"price_per_ticket": 1`, `"total_price": 1` | Ignored; total computed from DB `(ticket.price + event.price) * qty` | `[PASS-CODE]` | Critical |
| SEC-G02 | G02 | Client amount tampering on payment | `POST /api/payments` with `"amount": 1` | Ignored; amount read from `order.total_price` | `[PASS-CODE]` | Critical |
| SEC-G03 | G02 | Zero/negative/excessive ticket qty | `POST /api/orders` with `quantity: 0`, `-2`, `1.5`, `999` | `400` rejected (capped at `MAX_TICKETS_PER_ORDER`) | `[PASS-CODE]` | High |
| SEC-G04 | G05 | Forged Razorpay signature | `POST /api/payments/razorpay/verify` with invalid HMAC signature | `400 Invalid Razorpay payment signature` | `[PASS-CODE]` | Critical |
| SEC-G05 | G05 | Non-string Razorpay signature crash | Send `razorpay_signature: 12345` or `{}` | Returns `400` cleanly, no `TypeError` (FIX-05/06) | `[PASS-CODE]` | High |
| SEC-G06 | G07 | Cross-order Razorpay order ID swap | Verify payment A using `razorpay_order_id` from payment B | `400 Razorpay order ID does not match` | `[PASS-CODE]` | Critical |
| SEC-G07 | G08/G09 | Uncaptured (`authorized`) payment | Mock Razorpay payment with `status: "authorized"` | `409` (not marked `SUCCESS`/`PAID`) | `[PASS-CODE]` | Critical |
| SEC-G08 | G07 | Amount/currency mismatch at gateway | Razorpay payment returns different paise or `USD` instead of `INR` | `400` mismatch rejected | `[PASS-CODE]` | Critical |
| SEC-G09 | G10/G11 | Invalid webhook signature | `POST /api/payments/razorpay/webhook` with bad `x-razorpay-signature` | `401 Invalid webhook signature` | `[PASS-CODE]` | Critical |
| SEC-G10 | G12 | Duplicate webhook replay | Send identical `payment.captured` webhook 5 times | Processed once; 4 replays return `200 Webhook already processed` with 1 notification | `[PASS-CODE]` | Critical |
| SEC-G11 | G17 | Concurrent verify race | Fire 5 parallel `verify` requests for same payment | Row lock ensures 1 transition (`paymentCompleted=true`), no double notification | `[PASS-CODE]` | Critical |
| SEC-G12 | G18 | `Idempotency-Key` replay protection | Retry `POST /api/orders`, `/api/payments`, `/withdrawals` with same key | Replays cached response (`X-Idempotent-Replay: true`) / `409` in-flight (CORS header added) | `[PASS-CODE]` | High |
| SEC-G13 | G20 | Sandbox payment in production | Call `POST /api/sandbox-payments/create` with `NODE_ENV=production` | Route unmounted + controller returns `403` (FIX-07) | `[PASS-CODE]` | Critical |
| SEC-G14 | G02 | Sandbox `success: "false"` string | `PUT /api/sandbox-payments/:id/confirm` with `{"success":"false"}` | Marks `FAILED`, NOT `SUCCESS` (FIX-07) | `[PASS-CODE]` | High |
| SEC-G15 | G20 | Payment on non-PENDING order | Call `createPayment` on `PAID` or `FAILED` order | `400` rejected | `[PASS-CODE]` | High |
| SEC-G16 | G20/M08 | Inventory hoarding (unpaid orders) | Same user creates 6th `PENDING` order for same event | `429 Too many unpaid bookings` (capped at 5) | `[PASS-CODE]` | High |
| SEC-G17 | G20/M09 | Abandoned `PENDING` order expiry & webhook race | Run `orderExpiryService.expirePendingOrders()`; replay captured webhook on `FAILED` order | Restores stock atomically; webhook logs `WEBHOOK_CAPTURED_ON_NON_PENDING_ORDER` & returns `200` (`needs_reconciliation: true`). Wire scheduler in `server.js` | `[PASS-CODE]` | High |
| SEC-G18 | G24/G29 | Live Razorpay webhook end-to-end | Real ₹1 test transaction on staging/live | Webhook received, verified, order PAID, ticket issued | `[ ] NOT CHECKED` | Critical |

### H. Organizer Wallet, Revenue & Withdrawals (`SEC-H`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-H01 | H01/H02/H03 | Platform fee & tax reconciliation | Compare backend `10%` fee vs Flutter `18% tax / 5% deduction` | Written business approval & identical figures on backend + app | `[FIX]` | High |
| SEC-H02 | H04 | Unpaid/failed orders excluded | Create `PENDING`/`FAILED` orders for organizer event, check `/revenue` | Only `PAID` orders counted | `[PASS-CODE]` | Critical |
| SEC-H03 | H07/H08 | Floating-point money precision | Sum `0.10 + 0.20 + 199.99` | Exact `200.29` (rounded via `roundMoney`) | `[PASS-CODE]` | High |
| SEC-H04 | H11/H12/H20 | Concurrent withdrawal overdraft | Fire 5 parallel withdrawals each equal to full `available_balance` | Transaction + row lock allows only 1; others rejected | `[ ] NOT CHECKED` | Critical |
| SEC-H05 | H12 | Negative/zero/excess withdrawal | Request `-100`, `0`, or `available_balance + 1` | `400` rejected | `[ ] NOT CHECKED` | Critical |
| SEC-H06 | H17 | Organizer self-approving withdrawal | Organizer attempts status update to `approved` | `403` blocked | `[ ] NOT CHECKED` | Critical |
| SEC-H07 | H09/H10 | Immutable ledger audit trail | Check credits/debits/withdrawals history | Every change traceable; no silent overwrite | `[ ] NOT CHECKED` | Medium |

### I. File Uploads, Cloudinary & KYC (`SEC-I`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-I01 | I04 | Upload `.exe`, `.php`, `.html`, `.svg` | Upload to profile, event media, or KYC endpoints | `400` Bad Request (not `500` — FIX-11) | `[PASS-CODE]` | High |
| SEC-I02 | I01 | Spoofed extension/MIME (magic bytes) | Rename `shell.html` to `photo.jpg` with `image/jpeg` header | **FIXED in `src_hardened_v8.zip`**: `uploadCloudinary.js` uses `memoryStorage()`, `userController.js` runs `validateFileBuffer()` before `cloudinary.uploader.upload_stream`. | `[PASS-CODE]` | High |
| SEC-I03 | I02 | Oversized file upload | Upload 6MB profile photo (limit 5MB) or 25MB event media (limit 20MB) | `413 File too large` | `[PASS-CODE]` | Medium |
| SEC-I04 | I03 | Path traversal filename | Upload file named `../../etc/passwd.jpg` | Stored with server-generated random ID (`crypto.randomBytes`) | `[PASS-CODE]` | High |
| SEC-I05 | I07/I08 | Direct unauthenticated KYC URL access | Open Cloudinary KYC asset URL in incognito without signed params | `401`/`403` denied (`type: "authenticated"`) | `[ ] NOT CHECKED` | Critical |
| SEC-I06 | I09/I19 | Expired KYC signed URL | Request signed URL via admin endpoint, wait past `expires_at`, re-open | `401`/`403` expired | `[ ] NOT CHECKED` | Critical |
| SEC-I07 | I10/I18 | Non-admin fetches KYC docs | User/Organizer calls `GET /api/admin/organizers/:id/kyc/documents` | `403` | `[PASS-CODE]` | Critical |
| SEC-I08 | I16 | KYC access audit log | Admin views/approves/rejects KYC | Structured `auditLog` entry emitted & stored | `[ ] NOT CHECKED` | High |

### K. Notifications, Chat & WebSockets (`SEC-K`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-K01 | K02/K04 | Notification IDOR | User A calls `PATCH /api/notifications/{userB_notifId}/read` | `404` / no rows modified (`user_id` scoped) | `[PASS-CODE]` | High |
| SEC-K02 | K05 | Sensitive data in notifications | Inspect payment/booking/KYC notification text | Zero passwords, OTPs, tokens, or Aadhaar/PAN numbers | `[PASS-CODE]` | High |
| SEC-K03 | K12 | Duplicate payment notifications | Replay webhook 3x | Sent only once (`paymentCompleted` flag) | `[PASS-CODE]` | High |
| SEC-K04 | M01 | Socket message flood | Emit 35 `send-message` events in 10 seconds | Messages >30 blocked (`Too many messages`) | `[PASS-CODE]` | Medium |
| SEC-K05 | Chat fix | Start chat & load messages | `POST /api/chats/start` then `GET /api/chats/:roomId/messages` | Uses `Message` model & `room_id` without crash (FIX-02/03) | `[PASS-CODE]` | Critical |

### L, M, O, N. Admin, Bots, Dependencies & Railway (`SEC-LMNO`)

| ID | Ref | Scenario / Attack Vector | Steps / Payload | Expected Result | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-L01 | L06/L07 | Admin login audit logging | Trigger success & failed admin logins | `ADMIN_LOGIN` JSON line written with `actor_id`, `outcome`, `request_id` | `[PASS-CODE]` | High |
| SEC-M01 | M02 | Multi-instance rate-limit bypass | Test rate limits across 2+ Railway replicas | **In-memory limiter splits quota per instance** (needs Redis) | `[FIX]` | Medium |
| SEC-M02 | M03 | Spoofed `X-Forwarded-For` header | Vary `X-Forwarded-For` on login attempts | Railway single proxy (`trust proxy: 1`) prevents client spoofing | `[ ] NOT CHECKED` | High |
| SEC-N01 | N01 | Dependency vulnerability scan | Run `npm audit --omit=dev` & `flutter pub outdated` | Zero unmitigated Critical/High CVEs | `[ ] NOT CHECKED` | High |
| SEC-O01 | O02 | MFA on GitHub & Railway accounts | Inspect account security settings | MFA enabled on all maintainer accounts | `[ ] NOT CHECKED` | Critical |
| SEC-O02 | O20 | End-to-end physical Android test | Test release APK on real device over mobile data (not Wi-Fi/localhost) | All HTTPS API, Razorpay, Cloudinary, notification flows pass | `[ ] NOT CHECKED` | Critical |
| SEC-Q01 | Q21 | Authenticated DAST scan (staging) | Run OWASP ZAP against staging API with user/organizer/admin tokens | Zero High/Critical alerts | `[ ] NOT CHECKED` | High |

---

## 4. Newly Executed Deep Regression Test Cases (`src_hardened_v3.zip` → `src_hardened_v7.zip`)

| ID | Section | File Patched / Verified | Scenario Tested | Result |
| --- | --- | --- | --- | --- |
| REG-01 | `SEC-E14` | `dashboardController.js` | `getRecentEvents` with `?limit=-5`, `0`, `'abc'`, `100000`, `25` | `[PASS-CODE]` Clamps `-5→1`, `0→10`, `'abc'→10`, `100000→100`, `25→25` |
| REG-02 | `SEC-E01`/`G12` | `app.js` | CORS preflight with `Idempotency-Key` header | `[PASS-CODE]` Added `'Idempotency-Key'` to `allowedHeaders` |
| REG-03 | `SEC-C20` | `authController.js` | `googleLogin` for `suspended` user | `[PASS-CODE]` Returns `403` before issuing JWT |
| REG-04 | `SEC-C20` | `authController.js` | `googleLogin` for `deleted` user | `[PASS-CODE]` Returns `403` before issuing JWT |
| REG-05 | `SEC-C20` | `authController.js` | `signin` for `suspended` user with new `city_id` | `[PASS-CODE]` Returns `403` without calling `user.save()` |
| REG-06 | `SEC-C20` | `authController.js` | `sendResetCode` for `suspended` user | `[PASS-CODE]` Returns generic `200` with zero OTP email sent |
| REG-07 | `SEC-C20`/`D12` | `sockets/chat.socket.js` | Socket handshake for `suspended` user | `[PASS-CODE]` Rejected (`Unauthorized`) |
| REG-08 | `SEC-C12`/`C13` | `sockets/chat.socket.js` | Socket handshake with revoked `token_version` (`tv` mismatch) | `[PASS-CODE]` Rejected (`Unauthorized`) |
| REG-09 | `SEC-C12` | `sockets/chat.socket.js` | Socket handshake for `active` user with matching `tv` | `[PASS-CODE]` Accepted |
| REG-10 | `SEC-E09` | `dashboardController.js` | `getDashboard` search `q` with `%`, `_`, and 150+ chars | `[PASS-CODE]` Escapes wildcards and caps `q` at 100 chars |
| REG-11 | `SEC-E09`/`E11` | `dashboardController.js` | `getDashboard` with invalid `date_from`/`date_to` | `[PASS-CODE]` Malformed dates ignored (no `Invalid Date` to MySQL) |
| REG-12 | `SEC-E05`/`E06` | `app.js` | Nested query object parser hardening | `[PASS-CODE]` `app.set('query parser', 'simple')` + object rejection |
| REG-13 | `SEC-G13`/`E11` | `sandboxPaymentController.js` | `createSandboxPayment` with `'abc'`, `-1`, `0`, `1.5`, `{}` | `[PASS-CODE]` All rejected `400` |
| REG-14 | `SEC-G14` | `sandboxPaymentController.js` | `confirmSandboxPayment` with non-boolean `success` | `[PASS-CODE]` `'true'`, `'false'`, `1`, `null`, `{}` rejected `400` |
| REG-15 | `SEC-G01` | `orderController.js` | `createOrder` with `0.10 + 0.20` & tampered price/`customer_id` | `[PASS-CODE]` Uses `req.user.id`, rounds `price_per_ticket` to `0.3` |
| REG-16 | `SEC-G17` | `paymentsController.js` | Captured Razorpay webhook on already-`FAILED` (expired) order | `[PASS-CODE]` Logs `WEBHOOK_CAPTURED_ON_NON_PENDING_ORDER` & returns `200` (`needs_reconciliation: true`) |
| REG-17 | `SEC-G11` | `paymentsController.js` | `verifyRazorpayPayment` on payment #2 when order already `PAID` | `[PASS-CODE]` Order checked *before* payment update; second payment NOT marked `SUCCESS` |
| REG-18 | `SEC-G11` | `paymentsController.js` | `markPaymentFailed` concurrent status conflict | `[PASS-CODE]` Passes `err.status = 409` instead of `500` |
| REG-19 | Integrity | Entire `src_hardened_v7.zip` | `node --check` on all 110 `.js` files & relative `require()` resolution | `[PASS-CODE]` `110/110` syntax pass, `0` broken relative requires (verified on `v6` + `paymentsController.js` on `v7`) |
| REG-20 | Policy Note | `orderController.js` / `paymentsController.js` | Free ticket (`total_price === 0`) booking flow | `[ ] DECISION NEEDED` `createOrder` allows `0` (`PENDING`), `createPayment` rejects `<= 0` (`400`) — decide whether free orders should auto-confirm as `PAID` |

---

## 5. Live Playwright Backend Test Suite (`v12` — `83/83 PASSED` Live + Flutter & `server.js` Audited)

### Phase 1 — Verified Live on `envenza_local` (`26/26 PASSED` in 2.8s)

* `smoke.spec.js` (3/3): `SEC-E10` (`/health`), `SEC-E02` (`X-Powered-By`), `SEC-E08` (`TRACE 405`).
* `sec-e-input-validation.spec.js` (10/10): `SEC-E01`–`E09`, `SEC-E14`.
* `sec-c-d-auth-rbac.spec.js` (10/10): `SEC-C02`–`C05`, `SEC-C15`–`C16`, `SEC-D04`, `SEC-D17`–`D19`.
* `sec-g-payments.spec.js` (3/3): `SEC-G09`, `SEC-G12`, `SEC-G12b`.

### Phase 2 — Verified Live on `envenza_local` (`11/11 PASSED` in 3.5s)

* `sec-phase2-auth-rbac.spec.js` + `sec-phase2-idor-payments.spec.js`:
  * `SEC-D13` (signup forces `role="user"`), `SEC-D14` (profile update ignores `role`/`is_verified`), `SEC-E12` (whitespace email `400`), `SEC-D01/D17/D18/D19` (normal user blocked `403` from all admin endpoints), `SEC-D03` (user blocked `403` from organizer dashboard), `SEC-C13` (server logout revokes JWT immediately `401`), `SEC-E11/D05` (invalid/missing booking IDs `400/404`), `SEC-D06` (non-owned payment lookup `404`), `SEC-G12` (malformed `Idempotency-Key` `400`), `SEC-G03` (zero/negative/fractional qty `400`), `SEC-C19` (Google login empty body `400/503`).

### Phase 3 — Verified Live on `envenza_local` (`12/12 PASSED` in 3.8s)

* `sec-phase3-deep-security.spec.js`:
  * `SEC-C21` (`GOOGLE_LOGIN` password `401`), `SEC-C17` (tampered `iss`/`aud` JWT `401`), `SEC-D02` (KYC approve unauth `401`), `SEC-D09` (organizer business info unauth `401`), `SEC-D11` (chat messages unauth `401`), `SEC-I07` (KYC docs unauth `401`), `SEC-K01` (notification read unauth `401`), `SEC-E05b` (nested query object never `500`), `SEC-E11b` (invalid event IDs never `500`), `SEC-E10b` (unknown API route clean JSON `404`), `SEC-G13` (sandbox blocked/unmounted), `SEC-C07` (admin login brute-force `429` after 5 attempts).

### Phase 4 — Verified Live on `envenza_local:5000` (`18/18 PASSED`: 4A `11/11` in 2.1s, 4B `7/7` in 1.8s)

* File: `playwright_api_phase4.zip` → `sec-phase4-routes-validation.spec.js` (11 tests), `sec-phase4-auth-business-logic.spec.js` (7 tests).
* Run command (Windows PowerShell — **no `*` wildcards**): `npx playwright test sec-phase4 --workers=1`

| ID | Ref | Scenario | Expected | Status |
| --- | --- | --- | --- | --- |
| P4-01 | `SEC-E11` | `GET /api/calendar/events` with invalid `city_id` (`abc`, `-1`, `0`, `1.5`) | `400` | `[PASS-LIVE]` |
| P4-02 | `SEC-E11` | `GET /api/calendar/events` with inverted or >366-day range | `400` | `[PASS-LIVE]` |
| P4-03 | `SEC-E11` | `GET /api/calendar/month` with month `0`/`13` or year `1999`/`2101` | `400` | `[PASS-LIVE]` |
| P4-04 | `SEC-E11` | `GET /api/calendar/date/not-a-date` / `2026-99-99` | `400` | `[PASS-LIVE]` |
| P4-05 | `SEC-D01` | Unauthenticated `POST /api/reviews` & `GET /api/reviews/pending` | `401` | `[PASS-LIVE]` |
| P4-06 | Business | User without `PAID` booking tries `POST /api/reviews` | `403` / `404` | `[PASS-LIVE]` |
| P4-07 | `SEC-E11` | Review rating `0`/`6`/`3.5`, blank comment, bad `event_id` | `400` | `[PASS-LIVE]` |
| P4-08 | `SEC-D01` | Unauthenticated `POST /api/organizer/kyc` & `GET /api/organizer/kyc/status` | `401` | `[PASS-LIVE]` |
| P4-09 | `SEC-E11` | KYC invalid `organizer_type`, `accept_terms: false`, 1-char name | `400` | `[PASS-LIVE]` |
| P4-10 | `SEC-D01` | All 7 `/api/invite/*` endpoints unauthenticated | `401` | `[PASS-LIVE]` |
| P4-11 | `SEC-D01` | Unauthenticated `/api/media/sign-s3` & `/api/media/events/:id/media/complete` | `401` | `[PASS-LIVE]` |
| P4-12 | `SEC-I01` | `sign-s3` with `text/html` MIME & `complete` with `../../etc/passwd.png` | `400` / `403` / `404` / `503` | `[PASS-LIVE]` |
| P4-13 | `SEC-D03` | Normal user tries `POST`/`PUT`/`DELETE /api/event-tickets` | `403` / `404` | `[PASS-LIVE]` |
| P4-14 | `SEC-E11` | `GET /api/event-tickets/events/:bad/tickets` (`abc`, `-1`, `0`, `1.5`) | `< 500` | `[PASS-LIVE]` |
| P4-15 | `SEC-D01` | Unauthenticated `POST /api/events/1/like`, `/favorite`, `/comments` | `401` | `[PASS-LIVE]` |
| P4-16 | `SEC-E11` | Authenticated `/like` & `/favorite` with `-1`, `0`, `abc` | `400` / `404` (never `500`) | `[PASS-LIVE]` |
| P4-17 | `SEC-E09` | SQLi & wildcard probes (`' OR '1'='1`, `DROP TABLE`, `%%%%____`, `UNION SELECT`) | `< 500`, zero SQL error leak | `[PASS-LIVE]` |
| P4-18 | `SEC-E15` | `PUT /api/users/profile/update` with `<script>alert(1)</script>` | JSON-escaped (`json escape: true`) | `[PASS-LIVE]` |

### Phase 5 — Verified Live on `envenza_local:5000` (`16/16 PASSED` in 4.5s)

* File: `playwright_api_phase5.zip` → `sec-phase5-auth-uploads-chat.spec.js` (10 tests), `sec-phase5-payments-admin-cors.spec.js` (6 tests). Default port: **`5000`**.
* Run command (Windows PowerShell — **no `*` wildcards**): `npx playwright test sec-phase5 --workers=1`

| ID | Ref | Scenario | Expected | Status |
| --- | --- | --- | --- | --- |
| P5-01 | `SEC-I01` | Profile update rejects `.php` & `.svg` uploads | `400` (never `500`) | `[PASS-LIVE]` |
| P5-02 | `SEC-I01b` | Event upload-media rejects HTML file with `text/html` MIME | `400` | `[PASS-LIVE]` |
| P5-03 | `SEC-I02` | Event upload-media rejects spoofed JPEG magic bytes | `400` / `403` | `[PASS-LIVE]` |
| P5-04 | `REG-02` | CORS preflight allows `Idempotency-Key` (trusted) & blocks `https://evil.test` | `200/204` + no evil ACAO | `[PASS-LIVE]` |
| P5-05 | `SEC-C01b` | Duplicate email signup | `409` cleanly | `[PASS-LIVE]` |
| P5-06 | `SEC-C04b` | 73-byte password rejected on signup (bcrypt truncation guard) | `400` | `[PASS-LIVE]` |
| P5-07 | `SEC-C10` | Wrong OTP verification attempt | `400` / `429` | `[PASS-LIVE]` |
| P5-08 | `SEC-C11b` | Reset password without verified OTP | `400` | `[PASS-LIVE]` |
| P5-09 | `SEC-C15b` | Sentinel tokens (`Bearer null`, `Bearer undefined`, blank) | `401` | `[PASS-LIVE]` |
| P5-10 | `SEC-K05` | `POST /api/chats/start` with invalid IDs or self-chat | `400` / `403` / `404` | `[PASS-LIVE]` |
| P5-11 | `SEC-K01b` | `PATCH /api/notifications/:bad/read` (`abc`, `-1`, `99999999`) | `400` / `404` | `[PASS-LIVE]` |
| P5-12 | `SEC-D01b` | Normal user blocked from remaining 8 Admin sub-routes | `403` | `[PASS-LIVE]` |
| P5-13 | `SEC-D03b` | Normal user blocked from all 6 Organizer withdrawal/revenue/pricing routes | `403` | `[PASS-LIVE]` |
| P5-14 | `SEC-G05` | Razorpay verify with non-string signature (`12345`, `{}`) or empty body | `400` / `403` / `404` | `[PASS-LIVE]` |
| P5-15 | `SEC-G11b` | `POST /api/payments/:bad/fail` (`abc`, `-1`, `0`) | `400` | `[PASS-LIVE]` |
| P5-16 | `SEC-E14b` | Dashboard `recent-events` limit & `stats` bad dates clamped safely | `200` (never `500`) | `[PASS-LIVE]` |

---

## 6. Code-Audit Fixes Applied in `src_hardened_v8.zip`

1. **`[FIXED IN v8 — SEC-I02]` `config/uploadCloudinary.js` skips magic-byte check:** `authController.js` (signup) and `eventController.js` already call `fileMagicBytes.validateFileBuffer(...)`, **but** `PUT /api/users/profile/update` uses `CloudinaryStorage` directly, streaming uploaded bytes straight to Cloudinary without validating buffer magic bytes. Fix: switch profile upload to `multer.memoryStorage()`, run `validateFileBuffer()`, then upload buffer via `cloudinary.uploader.upload_stream`.
2. **`[FIXED IN v8 — SEC-E11]` `config/controllers/interactionController.js` uses `parseInt(req.params.id, 10)` in `toggleLike`:** `parseInt("1abc", 10)` evaluates to `1` instead of rejecting malformed input. Replace with `Number(req.params.id)` + `Number.isSafeInteger(...) && > 0`.
3. **`[FIXED IN v8 — SEC-E11]` `config/controllers/eventTicketController.js` (note: `price === 0` left intact pending `REG-20` policy decision):** `getEventTickets()` passes raw `req.params.eventId` directly into `Event.findByPk(eventId)` without positive-integer validation, and `createEventTickets()` allows `price === 0` even though `paymentsController.createPayment()` rejects `amount <= 0`.
4. **`[INFO]` Duplicate route mount in `config/routes/index.js`:** Both `eventRoutes.js` and `events.js` are mounted at `/api/events`. Harmless for GET, but worth cleaning up.

---

## 7. Full-Stack Flutter (`eventra_flutter_audit.zip`) + `server.js` + `package.json` Audit (`v12`)

### Critical & High Findings Fixed in `envenza_audit_fixes_v12.zip`

| ID | Side | File | Severity | Finding | Fix Applied |
| --- | --- | --- | --- | --- | --- |
| FLT-01 | Flutter | `android/app/src/main/AndroidManifest.xml:6` | **CRITICAL** | `android:usesCleartextTraffic="true"` enabled in production manifest (allows MITM HTTP downgrade in Play Store APK) | Set to `android:usesCleartextTraffic="false"` |
| FLT-02 | Flutter | `lib/services/review_api.dart:38` | **CRITICAL (Bug)** | `submitReview()` never sent `Authorization: Bearer $token` — guaranteed `401` in live app | Added `TokenStorage.getToken()` + `Authorization` header + 20s timeout |
| FLT-03 | Flutter | `lib/services/review_api.dart:14` & `lib/services/user_service.dart:22` | **HIGH (`SEC-B04`)** | Raw user Bearer JWT printed via `print()` to Android `logcat` | Removed all token & raw response body `print()` calls |
| FLT-04 | Flutter | `lib/assets/icons/MySQL.html` + `MySQL_files/` + `lib/admin.zip` | **HIGH (Leak/Bloat)** | Saved Railway dashboard HTML/JS (\~70 files) & `admin.zip` inside `lib/assets/icons/`, which `pubspec.yaml` bundles directly into the release APK | Delete both from `C:\eventra_app_ui\lib\` immediately before building APK |
| FLT-05 | Flutter | `lib/config/api_config.dart` | **MEDIUM (QA)** | Hardcoded Railway URL blocks safe USB local testing | Switched to `String.fromEnvironment('API_BASE_URL', defaultValue: 'https://evntra-backend-production.up.railway.app')` |
| SRV-01 | Backend | `server.js` | **HIGH (`SEC-G17`)** | `orderExpiryService.expirePendingOrders()` was never scheduled; abandoned `PENDING` orders hoarded tickets forever | Wired 5-minute `setInterval` scheduler with `.unref()` |
| SRV-02 | Backend | `server.js` | **HIGH (`SEC-C15`)** | Only checked `!process.env.JWT_SECRET` (no min-length check, no graceful shutdown) | Enforced `length >= 32` in prod + `SIGTERM`/`SIGINT` graceful shutdown + `unhandledRejection` handler |

### Verified Clean / Remaining Actions

* **`[PASS-CODE]` Hardcoded Secrets (`SEC-B03`):** Zero `rzp_live`, `rzp_test`, `sk_live`, `AIza...`, `JWT_SECRET`, or `API_SECRET` values found in `lib/` or `pubspec.yaml`.
* **`[PASS-CODE]` Token Storage (`SEC-D20`):** `lib/services/token_storage.dart` uses `FlutterSecureStorage` with separate `USER_TOKEN` and `ADMIN_TOKEN` keys (not `SharedPreferences`).
* **`[PASS-CODE]` WebView / HTML Injection (`SEC-E15`):** Zero `WebView`, `loadHtmlString`, or `Html(` widgets found in `lib/`.
* **`[FIX — SEC-H01]` Fee/Tax Math Mismatch:** `lib/organizer_dashboard_preview.dart:444-446` uses `18% GST + 5% fee = 23%` while backend `organizerWalletService.js` uses `10%`. Reconcile with business policy before launch.
* **`[FIX — SEC-G12]` Missing `Idempotency-Key` in Flutter:** `0` occurrences in `lib/`. Send a UUID `Idempotency-Key` header on `POST /api/orders`, `POST /api/payments`, and `POST /api/organizer/dashboard/withdrawals`.
* **`[INFO]` `package.json` Cleanup:** `aws-sdk` v2 is EOL (migrate to `@aws-sdk/client-s3` v3 later); `multer-storage-cloudinary` and `body-parser` are now redundant with `src_hardened_v8.zip` + Express 5. Run `npm audit --omit=dev` locally.
* **`[INFO]` Remaining `print()` calls in other Flutter services:** `event_service.dart` (23), `notification_service.dart` (16), `invite_service.dart` (15) — strip before Play Store release build.

---

## 8. Deep Security & Performance Audit (`v13` — `src_hardened_v9.zip`)

### Critical & High Bugs Caught in `sockets/socketServer.js` (Fixed in `src_hardened_v9.zip`)

| ID | Severity | Finding | Fix Applied |
| --- | --- | --- | --- |
| **WS-01** | **CRITICAL (`SEC-C20`)** | `server.js` mounts `sockets/socketServer.js` (not `chat.socket.js`), and `socketServer.js` **never fetched or checked `user.status`** — suspended/deleted users could still connect to live chat | Added `status` to `User.findByPk` attributes and reject `suspended`/`deleted` immediately |
| **WS-02** | **CRITICAL (`SEC-C12/C13`)** | `socketServer.js` **never checked `token_version` (`tv`)** — revoked JWTs after logout or password reset stayed valid on live WebSockets | Added `token_version` check matching `authMiddleware.js` |
| **WS-03** | **HIGH (`SEC-E07/E15`)** | `payload.attachments` was blindly `JSON.stringify`'d and broadcast to the room with zero array/size/URL validation | Added `sanitizeAttachments()` (max 5 items, strict `https://` URLs <= 1000 chars, type <= 40 chars) |
| **WS-04** | **MEDIUM (Crash)** | `join_room`, `leave_room`, and `send_message` destructured `({ room } = {})`, throwing uncaught `TypeError` on `null` payloads (`leave_room` had no `try/catch`) | Replaced with safe `data && typeof data === 'object'` checks |

### Performance & Resilience Audit Findings (Verified by Code Scan)

* **Backend N+1 loops:** `0` candidate N+1 DB loops found inside controllers (clean).
* **Backend unbounded `findAll()` calls (`19` candidates without nearby `limit`):** Review high-growth tables first: `orderController.js:279,356`, `organizerDashboardController.js:105,243`, `paymentsController.js:949`, `inviteController.js:65,239,243`, `adminEventController.js:444,486`.
* **Flutter HTTP timeouts:** \~**`56`** `http.*` calls across `lib/services/` and `lib/admin/services/` still lack `.timeout(Duration(seconds: 20))` (e.g., `auth_api_service.dart` 6/6, `invite_service.dart` 5/5, `notification_service.dart` 4/4, `event_api.dart` 2/2). Slow mobile networks can leave spinners stuck indefinitely.
* **Flutter unguarded `jsonDecode()`:** **`14`** `jsonDecode()` calls in services lack `try/catch` / `FormatException` handling (can crash UI if Railway returns an HTML `502`/`503` page).
* **Flutter controller disposal:** `124` `.dispose()` calls vs `67` created controllers (healthy baseline — still profile video feed memory on a low-RAM Android phone).
* **Flutter `Image.network()`:** `8` occurrences — verify all have `errorBuilder` and reasonable `cacheWidth` on large feeds.
---

## 9. Phase 8 � Additional Deep Backend Tests (`v14`, `115/115 PASSED` live)

File: `tests/api/sec-phase8-advanced-hardening.spec.js` (10 new unique tests; DB/JWT fixture avoids auth rate-limit noise)

| ID | Ref | Scenario | Expected | Result |
| --- | --- | --- | --- | --- |
| P8-01 | SEC-E15/Schema | `GET /api/reviews/event/:validId` returns rating summary | `200` with `reviews`, `average_rating`, `total_reviews` | `[PASS-LIVE]` |
| P8-02 | SEC-E11 | `GET /api/reviews/event/:unknownId` | `404` (not `500`) | `[PASS-LIVE]` |
| P8-03 | SEC-E14 | Reviews `page=-5&limit=100000` | Clamped `page=1`, `limit<=100` | `[PASS-LIVE]` |
| P8-04 | SEC-E09 | Forgot-password with array/object/bool email | `400` (no coercion) | `[PASS-LIVE]` |
| P8-05 | SEC-E11 | Profile update `city_id`: `true`, `"1e2"`, `[73]`, `{id:73}` | `400` | `[PASS-LIVE]` |
| P8-06 | SEC-E11 | `select-city` same coercion payloads | `400` | `[PASS-LIVE]` |
| P8-07 | SEC-C16 | JWT `alg: RS256` + `kid` path traversal forgery | `401` | `[PASS-LIVE]` |
| P8-08 | SEC-C24 | JWT signed with attacker secret + valid iss/aud claims | `401` | `[PASS-LIVE]` |
| P8-09 | SEC-C20 | DB `status='suspended'` blocks existing JWT immediately, restore reactivates | `403` then `200` | `[PASS-LIVE]` |
| P8-10 | SEC-K02/Leak | Public events/reviews responses contain no credential fields | Zero `password_hash`/`reset_code`/`token_version`/`mfa_secret` | `[PASS-LIVE]` |

### Bugs Found & Fixed in v14

1. **`GET /api/reviews/event/:id` always returned `500`** (`Unknown column 'average_rating' in 'field list'`): `Event` model/MySQL schema lacked `average_rating` & `total_reviews`. Fixed in `src/config/models/Event.js`, `src/config/ensureSchema.js`, and new migration `src/migrations/20261229_add_event_rating_columns.sql`.
2. **Parallel duplicate signup returned `500`** (`P7-02` race): `authController.signup` now maps `SequelizeUniqueConstraintError`/`ER_DUP_ENTRY` to clean `409 Email already in use`.
3. **Input coercion hardening:** non-string emails/phones/city IDs (`["a@b.com"]`, `true`, `"1e2"`, `[73]`) were coerced and accepted; `authController.js` + `userController.js` now validate strictly.
4. **Test infra fixes:** Phase 4 default port corrected `4000 ? 5000`; local `.env` adds `API_RATE_LIMIT_MAX` / `RATE_LIMIT_MULTIPLIER` / `AUTH_RATE_LIMIT_MULTIPLIER` overrides so repeated local runs are not blocked by in-memory limiters (production defaults unchanged; admin login limiter remains strict at 5).
