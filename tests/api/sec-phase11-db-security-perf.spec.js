const { test, expect } = require('@playwright/test');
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

test.describe('Phase 11: DB User-Data Integrity, Deep Security & Performance Budgets (20 New Tests)', () => {
  let sequelize, User, Event, EventTicket, Order, Withdrawal;
  let signToken;
  let user, adminUser;
  let userHeaders, adminHeaders;
  let eventId;
  const createdUserIds = [];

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
    ({ sequelize, User, Event, EventTicket, Order, Withdrawal } = requireBackend('config/models'));
    ({ signToken } = requireBackend('utils/jwt'));

    const nonce = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const hash = '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas';
    user = await User.create({
      first_name: 'P11User', last_name: 'Fix', full_name: 'P11User Fix',
      email: `p11_user_${nonce}@example.com`, phone: '9200000001',
      password_hash: hash, role: 'user', city_id: 73, status: 'active', token_version: 0,
    });
    adminUser = await User.create({
      first_name: 'P11Admin', last_name: 'Fix', full_name: 'P11Admin Fix',
      email: `p11_admin_${nonce}@example.com`, phone: '9200000002',
      password_hash: hash, role: 'admin', city_id: 73, status: 'active', token_version: 0,
    });
    createdUserIds.push(user.id, adminUser.id);
    userHeaders = authFor(user);
    adminHeaders = authFor(adminUser);

    const ev = await Event.findOne({ attributes: ['id'], where: { status: 'published' }, raw: true });
    eventId = ev?.id || 1;
  });

  test.afterAll(async () => {
    try {
      if (createdUserIds.length) {
        await User.destroy({ where: { id: createdUserIds } }).catch(() => {});
      }
    } finally {
      if (sequelize) await sequelize.close().catch(() => {});
    }
  });

  // --- USER DATA & DATABASE INTEGRITY (P11-01..P11-08) ---

  test('P11-01: User model normalizes email to trimmed lowercase in DB', async () => {
    const raw = `  P11_Mixed_${Date.now()}@Example.COM  `;
    const u = await User.create({
      first_name: 'Mixed', last_name: 'Case', full_name: 'Mixed Case',
      email: raw, phone: '9200000003',
      password_hash: '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas',
      role: 'user', city_id: 73, status: 'active', token_version: 0,
    });
    createdUserIds.push(u.id);
    const reloaded = await User.findByPk(u.id, { raw: true });
    expect(reloaded.email).toBe(raw.trim().toLowerCase());
  });

  test('P11-02: User.toJSON() strips password_hash, reset_code, mfa_secret & token_version', async () => {
    const json = user.toJSON();
    expect(json).not.toHaveProperty('password_hash');
    expect(json).not.toHaveProperty('reset_code');
    expect(json).not.toHaveProperty('reset_code_expiry');
    expect(json).not.toHaveProperty('mfa_secret');
    expect(json).not.toHaveProperty('token_version');
  });

  test('P11-03: DB Audit - zero plaintext passwords stored in user table', async () => {
    const [rows] = await sequelize.query(
      "SELECT id, password_hash FROM `user` WHERE password_hash IS NOT NULL AND password_hash != ''"
    );
    const bad = rows.filter(
      (r) => !/^\$2[aby]\$\d{2}\$/.test(String(r.password_hash)) || String(r.password_hash).length < 50
    );
    expect(bad, `Non-bcrypt password_hash rows: ${bad.map((r) => r.id).join(',')}`).toEqual([]);
  });

  test('P11-04: DB Audit - zero plaintext 6-digit OTPs stored in user.reset_code', async () => {
    const [rows] = await sequelize.query(
      "SELECT id, reset_code FROM `user` WHERE reset_code IS NOT NULL AND reset_code != ''"
    );
    const plaintextOtps = rows.filter((r) => /^\d{6}$/.test(String(r.reset_code).trim()));
    expect(plaintextOtps, `Plaintext OTP rows: ${plaintextOtps.map((r) => r.id).join(',')}`).toEqual([]);
  });

  test('P11-05: DB Audit - zero negative ticket inventory in event_tickets', async () => {
    const negCount = await EventTicket.count({ where: { quantity: { [require('sequelize').Op.lt]: 0 } } });
    expect(negCount).toBe(0);
  });

  test('P11-06: DB Audit - zero negative prices or non-positive quantities in orders', async () => {
    const { Op } = require('sequelize');
    const badOrders = await Order.count({
      where: {
        [Op.or]: [{ total_price: { [Op.lt]: 0 } }, { quantity: { [Op.lte]: 0 } }],
      },
    });
    expect(badOrders).toBe(0);
  });

  test('P11-07: DB Audit - zero non-positive withdrawal amounts in withdrawals', async () => {
    const { Op } = require('sequelize');
    const badWithdrawals = await Withdrawal.count({ where: { amount: { [Op.lte]: 0 } } });
    expect(badWithdrawals).toBe(0);
  });

  test('P11-08: DB Schema Parity - chat_room_more_info & hardened user columns exist', async () => {
    const [tables] = await sequelize.query("SHOW TABLES LIKE 'chat_room_more_info'");
    expect(tables.length).toBe(1);

    const [cols] = await sequelize.query("DESCRIBE `user`");
    const colNames = cols.map((c) => c.Field);
    for (const reqCol of ['status', 'token_version', 'mfa_enabled', 'mfa_secret']) {
      expect(colNames, `Missing column user.${reqCol}`).toContain(reqCol);
    }
  });

  // --- DEEP SECURITY: MASS ASSIGNMENT, BOUNDED QUERIES & INJECTION (P11-09..P11-14) ---

  test('P11-09: GET /api/users/profile exposes zero sensitive auth columns', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/users/profile`, { headers: userHeaders });
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/password_hash|reset_code|reset_code_expiry|mfa_secret|token_version/);
  });

  test('P11-10: Profile update ignores mass-assignment on status/is_verified/token_version/mfa_enabled/id', async ({ request }) => {
    const res = await request.put(`${BASE_URL}/api/users/profile/update`, {
      headers: userHeaders,
      data: {
        first_name: 'SafeName',
        id: 1,
        is_verified: true,
        token_version: 99,
        mfa_enabled: true,
        status: 'suspended',
      },
    });
    expect([200, 400]).toContain(res.status());
    const fresh = await User.findByPk(user.id, { raw: true });
    expect(Number(fresh.id)).toBe(Number(user.id));
    expect(Number(fresh.token_version)).toBe(0);
    expect(Boolean(fresh.mfa_enabled)).toBe(false);
    expect(fresh.status).toBe('active');
  });

  test('P11-11: Admin GET /api/orders caps oversized limit=99999 to <=100 & leaks no secrets', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/orders?limit=99999&page=-3`, { headers: adminHeaders });
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/password_hash|reset_code|mfa_secret|token_version/);
    const body = JSON.parse(text);
    const rows = body.data || body.orders || [];
    expect(rows.length).toBeLessThanOrEqual(100);
  });

  test('P11-12: GET /api/orders/bookings caps oversized limit=99999 safely to <=100', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/orders/bookings?limit=99999&page=-5`, { headers: userHeaders });
    expect(res.status()).toBe(200);
    const body = await res.json();
    const rows = body.data || body.bookings || [];
    expect(rows.length).toBeLessThanOrEqual(100);
  });

  test('P11-13: CRLF header-injection probe in profile update never injects headers or 500s', async ({ request }) => {
    const res = await request.put(`${BASE_URL}/api/users/profile/update`, {
      headers: userHeaders,
      data: { first_name: 'Bad\r\nX-Injected: evil' },
    });
    expect(res.status()).not.toBe(500);
    expect(res.headers()['x-injected']).toBeUndefined();
  });

  test('P11-14: Null-byte and 5000-char query strings never return 500 or SQL errors', async ({ request }) => {
    const longQ = 'a'.repeat(5000);
    const urls = [
      `/api/events?search=${encodeURIComponent('test\0evil')}`,
      `/api/events?search=${longQ}`,
      `/api/dashboard?search=${encodeURIComponent('%\0_')}`,
      `/api/cities?search=${longQ}`,
    ];
    for (const u of urls) {
      const res = await request.get(`${BASE_URL}${u}`);
      expect(res.status(), u.slice(0, 40)).not.toBe(500);
      const body = await res.text();
      expect(body).not.toMatch(/SQL syntax|SequelizeDatabaseError|ER_PARSE_ERROR/i);
    }
  });

  // --- PERFORMANCE & POOL RESILIENCE BUDGETS (P11-15..P11-20) ---

  test('P11-15: GET /api/events?limit=20 stays under 500KB payload and 1000ms latency', async ({ request }) => {
    const t0 = Date.now();
    const res = await request.get(`${BASE_URL}/api/events?limit=20`);
    const ms = Date.now() - t0;
    expect(res.status()).toBe(200);
    const bytes = (await res.body()).length;
    expect(bytes).toBeLessThan(500 * 1024);
    expect(ms).toBeLessThan(1000);
  });

  test('P11-16: GET /api/dashboard responds 200 in under 1000ms', async ({ request }) => {
    const t0 = Date.now();
    const res = await request.get(`${BASE_URL}/api/dashboard`);
    const ms = Date.now() - t0;
    expect(res.status()).toBe(200);
    expect(ms).toBeLessThan(1000);
  });

  test('P11-17: GET /api/cities & /api/dashboard/categories respond under 500ms each', async ({ request }) => {
    for (const p of ['/api/cities', '/api/dashboard/categories']) {
      const t0 = Date.now();
      const res = await request.get(`${BASE_URL}${p}`);
      const ms = Date.now() - t0;
      expect(res.status(), p).toBe(200);
      expect(ms, `${p} took ${ms}ms`).toBeLessThan(500);
    }
  });

  test('P11-18: DB Pool burst (20 parallel mixed reads) returns zero 500s in <4000ms', async ({ request }) => {
    const endpoints = [
      '/api/events?limit=5',
      '/api/dashboard',
      '/api/cities',
      `/api/reviews/event/${eventId}`,
    ];
    const t0 = Date.now();
    const calls = Array.from({ length: 20 }, (_, i) =>
      request.get(`${BASE_URL}${endpoints[i % endpoints.length]}`)
    );
    const responses = await Promise.all(calls);
    const ms = Date.now() - t0;
    expect(responses.every((r) => r.status() === 200)).toBe(true);
    expect(ms).toBeLessThan(4000);
  });

  test('P11-19: Authenticated burst (10 parallel profile/bookings reads) zero 500s in <3000ms', async ({ request }) => {
    const t0 = Date.now();
    const calls = Array.from({ length: 10 }, (_, i) =>
      request.get(`${BASE_URL}${i % 2 === 0 ? '/api/users/profile' : '/api/orders/bookings'}`, {
        headers: userHeaders,
      })
    );
    const responses = await Promise.all(calls);
    const ms = Date.now() - t0;
    expect(responses.every((r) => r.status() === 200)).toBe(true);
    expect(ms).toBeLessThan(3000);
  });

  test('P11-20: Health endpoint p95 latency stays under 150ms across 10 probes', async ({ request }) => {
    const times = [];
    for (let i = 0; i < 10; i++) {
      const t0 = Date.now();
      const res = await request.get(`${BASE_URL}/health`);
      expect(res.status()).toBe(200);
      times.push(Date.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
    expect(p95).toBeLessThan(150);
  });
});
