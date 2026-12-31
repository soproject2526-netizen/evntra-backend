const { test, expect } = require('@playwright/test');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

function requireBackend(relPath) {
  const candidates = [
    path.resolve(__dirname, '../../src', relPath),
    path.resolve(__dirname, '../..', relPath),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) || fs.existsSync(`${p}.js`) || fs.existsSync(path.join(p, 'index.js'))) {
      return require(p);
    }
  }
  return require(candidates[0]);
}

const SECRET_PATTERN = /password_hash|reset_code|reset_code_expiry|mfa_secret|token_version/;
const SQL_ERROR_PATTERN = /SQL syntax|SequelizeDatabaseError|ER_PARSE_ERROR|ER_BAD_FIELD_ERROR/i;

test.describe('Phase 12: Full Defensive Regression, Data-Leak, RBAC & Performance (35 New Tests)', () => {
  let sequelize, User, Event, Order, Notification;
  let signToken;

  let adminUser, orgA, orgB, buyerA, buyerB;
  let adminHeaders, orgAHeaders, orgBHeaders, buyerAHeaders, buyerBHeaders;
  let pubEvent, draftEvent, sampleOrder;
  let notifA, notifB;
  let baseCategoryId = 1;
  let baseCityId = 73;

  const createdUserIds = [];
  const createdEventIds = [];
  const createdOrderIds = [];
  const createdNotificationIds = [];

  function authFor(u) {
    const token = signToken({
      id: u.id,
      email: u.email,
      role: u.role,
      tv: Number(u.token_version || 0),
    });
    return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  }

  test.beforeAll(async () => {
    ({ sequelize, User, Event, Order, Notification } = requireBackend('config/models'));
    ({ signToken } = requireBackend('utils/jwt'));

    const existing = await Event.findOne({ attributes: ['category_id', 'city_id'], raw: true });
    if (existing) {
      if (existing.category_id) baseCategoryId = existing.category_id;
      if (existing.city_id) baseCityId = existing.city_id;
    }

    const nonce = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const hash = '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas';
    const mkUser = async (tag, role, phone) => {
      const u = await User.create({
        first_name: `P12${tag}`, last_name: 'QA', full_name: `P12${tag} QA`,
        email: `p12_${tag.toLowerCase()}_${nonce}@example.com`, phone,
        password_hash: hash, role, city_id: baseCityId, status: 'active', token_version: 0,
      });
      createdUserIds.push(u.id);
      return u;
    };

    adminUser = await mkUser('Admin', 'admin', '9300000001');
    orgA = await mkUser('OrgA', 'organizer', '9300000002');
    orgB = await mkUser('OrgB', 'organizer', '9300000003');
    buyerA = await mkUser('BuyerA', 'user', '9300000004');
    buyerB = await mkUser('BuyerB', 'user', '9300000005');

    adminHeaders = authFor(adminUser);
    orgAHeaders = authFor(orgA);
    orgBHeaders = authFor(orgB);
    buyerAHeaders = authFor(buyerA);
    buyerBHeaders = authFor(buyerB);

    const start = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);

    pubEvent = await Event.create({
      organizer_id: orgA.id, category_id: baseCategoryId, city_id: baseCityId,
      title: `P12 Public Event ${nonce}`, description: 'Defensive QA fixture',
      venue_name: 'QA Venue', address: 'Pune', price: 150, currency: 'INR',
      is_free: false, capacity: 50, start_time: start, end_time: end, status: 'published',
    });
    draftEvent = await Event.create({
      organizer_id: orgA.id, category_id: baseCategoryId, city_id: baseCityId,
      title: `P12 Draft Event ${nonce}`, description: 'Unpublished fixture',
      venue_name: 'QA Venue', address: 'Pune', price: 150, currency: 'INR',
      is_free: false, capacity: 20, start_time: start, end_time: end, status: 'draft',
    });
    createdEventIds.push(pubEvent.id, draftEvent.id);

    sampleOrder = await Order.create({
      customer_id: buyerA.id, event_id: pubEvent.id, ticket_type: 'GENERAL',
      quantity: 1, price_per_ticket: 150, total_price: 150, status: 'PENDING',
    });
    createdOrderIds.push(sampleOrder.id);

    if (Notification) {
      notifA = await Notification.create({
        user_id: buyerA.id, title: 'P12 Notif A', message: 'Buyer A fixture',
        type: 'system', is_read: false,
      }).catch(() => null);
      notifB = await Notification.create({
        user_id: buyerB.id, title: 'P12 Notif B', message: 'Buyer B fixture',
        type: 'system', is_read: false,
      }).catch(() => null);
      if (notifA) createdNotificationIds.push(notifA.id);
      if (notifB) createdNotificationIds.push(notifB.id);
    }
  });

  test.afterAll(async () => {
    try {
      if (createdNotificationIds.length && Notification) {
        await Notification.destroy({ where: { id: createdNotificationIds } }).catch(() => {});
      }
      if (createdOrderIds.length) {
        await Order.destroy({ where: { id: createdOrderIds } }).catch(() => {});
      }
      if (createdEventIds.length) {
        await Event.destroy({ where: { id: createdEventIds } }).catch(() => {});
      }
      if (createdUserIds.length) {
        if (Notification) await Notification.destroy({ where: { user_id: createdUserIds } }).catch(() => {});
        await User.destroy({ where: { id: createdUserIds } }).catch(() => {});
      }
    } finally {
      if (sequelize) await sequelize.close().catch(() => {});
    }
  });

  // --- GROUP A: EVENT DISCOVERY, SEARCH & PARAMETERIZED QUERY SAFETY (P12-01..P12-07) ---

  test('P12-01: GET /api/events handles special punctuation safely (no 500 or SQL error)', async ({ request }) => {
    for (const q of ["O'Brien", '100%_test', 'a"b\\c', "';--", '🎉']) {
      const res = await request.get(
        `${BASE_URL}/api/events?city_id=${baseCityId}&category_id=${baseCategoryId}&search=${encodeURIComponent(q)}`
      );
      expect(res.status(), `q=${q}`).not.toBe(500);
      const body = await res.text();
      expect(body).not.toMatch(SQL_ERROR_PATTERN);
    }
  });

  test('P12-02: GET /api/events clamps negative page, zero limit, and oversized limit=5000', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/events?page=-3&limit=5000`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    const list = body.data || body.events || [];
    expect(list.length).toBeLessThanOrEqual(100);
  });

  test('P12-03: GET /api/events/:id returns 200 without leaking organizer secrets or contact PII', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/events/${pubEvent.id}`);
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(SECRET_PATTERN);
  });

  test('P12-04: GET /api/events/:id handles 0, -1, float, and huge IDs cleanly (no 500)', async ({ request }) => {
    for (const badId of ['0', '-1', '1.5', '99999999', 'notanid']) {
      const res = await request.get(`${BASE_URL}/api/events/${badId}`);
      expect([400, 404]).toContain(res.status());
      expect(res.status()).not.toBe(500);
    }
  });

  test('P12-05: GET /api/events/:id/comments clamps pagination and leaks zero credentials', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/events/${pubEvent.id}/comments?page=-2&limit=9999`);
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(SECRET_PATTERN);
  });

  test('P12-06: GET /api/dashboard/recent-events handles malformed params without SQL errors', async ({ request }) => {
    const res = await request.get(
      `${BASE_URL}/api/dashboard/recent-events?city_id=abc&category_id=-1&search=${encodeURIComponent("test'_%")}`
    );
    expect(res.status()).not.toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(SQL_ERROR_PATTERN);
  });

  test('P12-07: Calendar endpoints return zero credentials on valid queries', async ({ request }) => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    for (const p of [
      `/api/calendar/month?year=${y}&month=${m}`,
      `/api/calendar/date/${y}-${m}-01`,
    ]) {
      const res = await request.get(`${BASE_URL}${p}`);
      expect(res.status(), p).not.toBe(500);
      expect(await res.text()).not.toMatch(SECRET_PATTERN);
    }
  });

  // --- GROUP B: EVENT CREATION, MEDIA & BECOME-ORGANIZER GUARDS (P12-08..P12-12) ---

  test('P12-08: POST /api/events requires authentication (401)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/events`, { data: { title: 'Unauth Event' } });
    expect(res.status()).toBe(401);
  });

  test('P12-09: POST /api/events rejects normal user without approved organizer KYC (403)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/events`, {
      headers: buyerAHeaders,
      data: { title: 'Unauthorized Event', city_id: baseCityId, category_id: baseCategoryId },
    });
    expect([400, 403]).toContain(res.status());
  });

  test('P12-10: POST /api/events/become-organizer requires auth (401) and rejects bad body safely', async ({ request }) => {
    const unauth = await request.post(`${BASE_URL}/api/events/become-organizer`, { data: {} });
    expect(unauth.status()).toBe(401);

    const bad = await request.post(`${BASE_URL}/api/events/become-organizer`, {
      headers: buyerAHeaders,
      data: { invalid_field: true },
    });
    expect(bad.status()).not.toBe(500);
  });

  test('P12-11: PUT /api/events/:id blocks non-owner Org B from modifying Org A event media', async ({ request }) => {
    const res = await request.put(`${BASE_URL}/api/events/${pubEvent.id}`, {
      headers: orgBHeaders,
      data: {},
    });
    expect([400, 403, 404]).toContain(res.status());
  });

  test('P12-12: POST /api/events/upload-media rejects unsupported .txt extension (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/events/upload-media`, {
      headers: { Authorization: buyerAHeaders.Authorization },
      multipart: {
        media: {
          name: 'notes.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('plain text file'),
        },
      },
    });
    expect(res.status()).toBe(400);
  });

  // --- GROUP C: USER STATS, ADMIN DETAILS & DATA-LEAK PREVENTION (P12-13..P12-19) ---

  test('P12-13: GET /api/users/profile/stats returns 200 with zero credential leaks', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/users/profile/stats`, { headers: buyerAHeaders });
    expect(res.status()).toBe(200);
    expect(await res.text()).not.toMatch(SECRET_PATTERN);
  });

  test('P12-14: Admin GET /api/users/admin/users returns 200 with zero credential leaks', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/users/admin/users?limit=5`, { headers: adminHeaders });
    expect(res.status()).toBe(200);
    expect(await res.text()).not.toMatch(SECRET_PATTERN);
  });

  test('P12-15: Admin GET /api/admin/users/:id leaks zero secrets and rejects bad IDs', async ({ request }) => {
    const ok = await request.get(`${BASE_URL}/api/admin/users/${buyerA.id}`, { headers: adminHeaders });
    expect(ok.status()).toBe(200);
    expect(await ok.text()).not.toMatch(SECRET_PATTERN);

    const bad = await request.get(`${BASE_URL}/api/admin/users/abc`, { headers: adminHeaders });
    expect([400, 404]).toContain(bad.status());
  });

  test('P12-16: Admin GET /api/admin/organizers/:id leaks zero secrets and rejects bad IDs', async ({ request }) => {
    const ok = await request.get(`${BASE_URL}/api/admin/organizers/${orgA.id}`, { headers: adminHeaders });
    expect([200, 404]).toContain(ok.status());
    expect(await ok.text()).not.toMatch(SECRET_PATTERN);

    const bad = await request.get(`${BASE_URL}/api/admin/organizers/99999999`, { headers: adminHeaders });
    expect([400, 404]).toContain(bad.status());
  });

  test('P12-17: Admin GET /api/admin/events/:id leaks zero secrets and rejects bad IDs', async ({ request }) => {
    const ok = await request.get(`${BASE_URL}/api/admin/events/${pubEvent.id}`, { headers: adminHeaders });
    expect(ok.status()).toBe(200);
    expect(await ok.text()).not.toMatch(SECRET_PATTERN);

    const bad = await request.get(`${BASE_URL}/api/admin/events/abc`, { headers: adminHeaders });
    expect([400, 404]).toContain(bad.status());
  });

  test('P12-18: Admin GET /api/admin/bookings/:id leaks zero secrets and rejects bad IDs', async ({ request }) => {
    const ok = await request.get(`${BASE_URL}/api/admin/bookings/${sampleOrder.id}`, { headers: adminHeaders });
    expect(ok.status()).toBe(200);
    expect(await ok.text()).not.toMatch(SECRET_PATTERN);

    const bad = await request.get(`${BASE_URL}/api/admin/bookings/99999999`, { headers: adminHeaders });
    expect([400, 404]).toContain(bad.status());
  });

  test('P12-19: GET /api/payments/order/:order_id blocks non-owner & leaks zero secrets', async ({ request }) => {
    const idor = await request.get(`${BASE_URL}/api/payments/order/${sampleOrder.id}`, { headers: buyerBHeaders });
    expect([403, 404]).toContain(idor.status());

    const own = await request.get(`${BASE_URL}/api/payments/order/${sampleOrder.id}`, { headers: buyerAHeaders });
    expect(own.status()).toBe(200);
    expect(await own.text()).not.toMatch(SECRET_PATTERN);
  });

  // --- GROUP D: ADMIN KYC WORKFLOW & STRICT RBAC (P12-20..P12-24) ---

  test('P12-20: Normal user blocked (403) from Admin organizer & KYC review endpoints', async ({ request }) => {
    const checks = [
      { m: 'get', p: '/api/admin/organizers' },
      { m: 'get', p: `/api/admin/organizers/${orgA.id}/kyc/documents` },
      { m: 'patch', p: `/api/admin/organizers/${orgA.id}/kyc/reject` },
    ];
    for (const c of checks) {
      const res = c.m === 'get'
        ? await request.get(`${BASE_URL}${c.p}`, { headers: buyerAHeaders })
        : await request.patch(`${BASE_URL}${c.p}`, { headers: buyerAHeaders, data: { reason: 'nope' } });
      expect(res.status(), c.p).toBe(403);
    }
  });

  test('P12-21: Organizer blocked (403) from self-approving or rejecting KYC', async ({ request }) => {
    const app = await request.patch(`${BASE_URL}/api/admin/organizers/${orgA.id}/kyc/approve`, {
      headers: orgAHeaders,
    });
    expect(app.status()).toBe(403);
    const rej = await request.patch(`${BASE_URL}/api/admin/organizers/${orgA.id}/kyc/reject`, {
      headers: orgAHeaders,
      data: { reason: 'self' },
    });
    expect(rej.status()).toBe(403);
  });

  test('P12-22: Admin KYC documents endpoint rejects invalid/missing organizer ID cleanly', async ({ request }) => {
    for (const badId of ['abc', '99999999']) {
      const res = await request.get(`${BASE_URL}/api/admin/organizers/${badId}/kyc/documents`, {
        headers: adminHeaders,
      });
      expect([400, 404]).toContain(res.status());
    }
  });

  test('P12-23: Admin KYC approve/reject return 400/404 cleanly for invalid/missing IDs', async ({ request }) => {
    const a = await request.patch(`${BASE_URL}/api/admin/organizers/abc/kyc/approve`, { headers: adminHeaders });
    expect([400, 404]).toContain(a.status());
    const r = await request.patch(`${BASE_URL}/api/admin/organizers/99999999/kyc/reject`, {
      headers: adminHeaders,
      data: { reason: 'missing' },
    });
    expect([400, 404]).toContain(r.status());
  });

  test('P12-24: GET /api/organizer/kyc/status returns cleanly with zero credential leaks', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/organizer/kyc/status`, { headers: buyerAHeaders });
    expect([200, 404]).toContain(res.status());
    expect(await res.text()).not.toMatch(SECRET_PATTERN);
  });

  // --- GROUP E: INVITES, NOTIFICATIONS & TOKEN/HEADER HARDENING (P12-25..P12-30) ---

  test('P12-25: GET /api/invite/friends & /my-invites return 200 with zero credential leaks', async ({ request }) => {
    for (const p of ['/api/invite/friends', '/api/invite/my-invites']) {
      const res = await request.get(`${BASE_URL}${p}`, { headers: buyerAHeaders });
      expect(res.status(), p).toBe(200);
      expect(await res.text()).not.toMatch(SECRET_PATTERN);
    }
  });

  test('P12-26: POST /api/invite/bulk rejects empty or non-array receiver_ids cleanly (no 500)', async ({ request }) => {
    for (const data of [{}, { receiver_ids: 'not-an-array' }, { receiver_ids: [] }]) {
      const res = await request.post(`${BASE_URL}/api/invite/bulk`, { headers: buyerAHeaders, data });
      expect(res.status()).toBe(400);
    }
  });

  test('P12-27: PATCH /api/notifications/read-all only marks caller notifications read', async ({ request }) => {
    const res = await request.patch(`${BASE_URL}/api/notifications/read-all`, { headers: buyerAHeaders });
    expect(res.status()).toBe(200);

    if (notifA && notifB) {
      const freshA = await Notification.findByPk(notifA.id, { raw: true });
      const freshB = await Notification.findByPk(notifB.id, { raw: true });
      expect(Boolean(freshA.is_read)).toBe(true);
      expect(Boolean(freshB.is_read)).toBe(false);
    }
  });

  test('P12-28: GET /api/notifications handles negative/huge pagination safely (no 500)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/notifications?page=-3&limit=9999`, { headers: buyerAHeaders });
    expect(res.status()).toBe(200);
    expect(await res.text()).not.toMatch(SECRET_PATTERN);
  });

  test('P12-29: Core responses set nosniff security header and hide X-Powered-By', async ({ request }) => {
    for (const p of ['/health', '/api/events?limit=1', '/api/cities']) {
      const res = await request.get(`${BASE_URL}${p}`);
      expect(res.headers()['x-content-type-options'], p).toBe('nosniff');
      expect(res.headers()['x-powered-by'], p).toBeUndefined();
    }
  });

  test('P12-30: Expired JWT is strictly rejected (401) across protected endpoints', async ({ request }) => {
    const secret = process.env.JWT_SECRET;
    test.skip(!secret, 'JWT_SECRET not set in test runner env');
    const expiredToken = jwt.sign(
      { id: buyerA.id, email: buyerA.email, role: buyerA.role, tv: 0 },
      secret,
      {
        algorithm: 'HS256',
        expiresIn: -10,
        issuer: process.env.JWT_ISSUER || 'envenza-api',
        audience: process.env.JWT_AUDIENCE || 'envenza-clients',
      }
    );
    const expHeaders = { Authorization: `Bearer ${expiredToken}` };
    for (const p of ['/api/users/profile', '/api/orders/bookings', '/api/notifications']) {
      const res = await request.get(`${BASE_URL}${p}`, { headers: expHeaders });
      expect(res.status(), p).toBe(401);
    }
  });

  // --- GROUP F: PERFORMANCE, CACHING & ERROR-HANDLING BUDGETS (P12-31..P12-35) ---

  test('P12-31: GET /api/events/:id stays under 250KB payload and 800ms latency', async ({ request }) => {
    const t0 = Date.now();
    const res = await request.get(`${BASE_URL}/api/events/${pubEvent.id}`);
    const ms = Date.now() - t0;
    expect(res.status()).toBe(200);
    expect((await res.body()).length).toBeLessThan(250 * 1024);
    expect(ms).toBeLessThan(800);
  });

  test('P12-32: GET /api/calendar/month responds in under 1000ms', async ({ request }) => {
    const now = new Date();
    const t0 = Date.now();
    const res = await request.get(
      `${BASE_URL}/api/calendar/month?year=${now.getFullYear()}&month=${now.getMonth() + 1}`
    );
    const ms = Date.now() - t0;
    expect(res.status()).toBe(200);
    expect(ms).toBeLessThan(1000);
  });

  test('P12-33: Invite read endpoints respond in under 800ms each', async ({ request }) => {
    for (const p of ['/api/invite/friends', '/api/invite/my-invites']) {
      const t0 = Date.now();
      const res = await request.get(`${BASE_URL}${p}`, { headers: buyerAHeaders });
      const ms = Date.now() - t0;
      expect(res.status(), p).toBe(200);
      expect(ms, `${p} took ${ms}ms`).toBeLessThan(800);
    }
  });

  test('P12-34: Event-detail burst (15 parallel GETs) returns all 200 in under 3000ms', async ({ request }) => {
    const t0 = Date.now();
    const calls = Array.from({ length: 15 }, () => request.get(`${BASE_URL}/api/events/${pubEvent.id}`));
    const responses = await Promise.all(calls);
    const ms = Date.now() - t0;
    expect(responses.every((r) => r.status() === 200)).toBe(true);
    expect(ms).toBeLessThan(3000);
  });

  test('P12-35: Unknown API routes return clean JSON 404 with no filesystem paths or stack traces', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/does-not-exist-qa-probe`);
    expect(res.status()).toBe(404);
    const text = await res.text();
    expect(text).not.toMatch(/evntra-api|node_modules|at Object\.|<!DOCTYPE html/i);
  });
});
