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

const SECRET_PATTERN = /password_hash|reset_code|reset_code_expiry|mfa_secret|token_version/;

test.describe('Phase 13: Unified Login Role Routing, Admin MFA Parity & Real-Account Smoke (15 New Tests)', () => {
  let sequelize, User;
  const createdUserIds = [];
  const FIXTURE_PASS = 'QaTestPass#2026!';
  let fixtureHash;

  let adminPlain, adminMfa, adminBrokenMfa, adminSuspended, orgFixture, userFixture;

  async function mkUser({ tag, role, status = 'active', mfa_enabled = false, mfa_secret = null }) {
    const nonce = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const u = await User.create({
      first_name: `P13${tag}`,
      last_name: 'QA',
      full_name: `P13${tag} QA`,
      email: `p13_${tag.toLowerCase()}_${nonce}@example.com`,
      phone: '9400000001',
      password_hash: fixtureHash,
      role,
      city_id: 73,
      status,
      token_version: 0,
      mfa_enabled,
      mfa_secret,
    });
    createdUserIds.push(u.id);
    return u;
  }

  test.beforeAll(async () => {
    ({ sequelize, User } = requireBackend('config/models'));
    const { hashPassword } = requireBackend('utils/hash');
    fixtureHash = await hashPassword(FIXTURE_PASS);

    adminPlain = await mkUser({ tag: 'AdminPlain', role: 'admin' });
    adminMfa = await mkUser({
      tag: 'AdminMfa',
      role: 'admin',
      mfa_enabled: true,
      mfa_secret: 'JBSWY3DPEHPK3PXP',
    });
    adminBrokenMfa = await mkUser({
      tag: 'AdminBrokenMfa',
      role: 'admin',
      mfa_enabled: true,
      mfa_secret: null,
    });
    adminSuspended = await mkUser({
      tag: 'AdminSusp',
      role: 'admin',
      status: 'suspended',
    });
    orgFixture = await mkUser({ tag: 'Org', role: 'organizer' });
    userFixture = await mkUser({ tag: 'User', role: 'user' });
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

  // --- UNIFIED SIGNIN ROLE & ADMIN MFA ENFORCEMENT (P13-01..P13-08) ---

  test('P13-01: Unified /api/auth/signin allows admin (when MFA not required) & leaks zero secrets', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: adminPlain.email, password: FIXTURE_PASS },
    });
    if (process.env.ADMIN_MFA_REQUIRED === 'true') {
      expect(res.status()).toBe(403);
      return;
    }
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(SECRET_PATTERN);
    const body = JSON.parse(text);
    expect(body.user?.role).toBe('admin');
    expect(body.token).toBeTruthy();

    const me = await request.get(`${BASE_URL}/api/admin/me`, {
      headers: { Authorization: `Bearer ${body.token}` },
    });
    expect(me.status()).toBe(200);
  });

  test('P13-02: Unified signin blocks MFA-enabled admin without mfa_code (401 requires_mfa)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: adminMfa.email, password: FIXTURE_PASS },
    });
    expect(res.status()).toBe(401);
    const body = await res.json();
    expect(body.requires_mfa).toBe(true);
    expect(body.token).toBeUndefined();
  });

  test('P13-03: Unified signin blocks MFA-enabled admin with invalid mfa_code (401)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: adminMfa.email, password: FIXTURE_PASS, mfa_code: '000000' },
    });
    expect(res.status()).toBe(401);
    const body = await res.json();
    expect(body.requires_mfa).toBe(true);
    expect(body.token).toBeUndefined();
  });

  test('P13-04: Unified signin blocks admin with mfa_enabled=true & missing mfa_secret (403)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: adminBrokenMfa.email, password: FIXTURE_PASS, mfa_code: '123456' },
    });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.token).toBeUndefined();
  });

  test('P13-05: Unified signin organizer reaches organizer dashboard (200) & blocked from admin (403)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: orgFixture.email, password: FIXTURE_PASS },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.user?.role).toBe('organizer');

    const headers = { Authorization: `Bearer ${body.token}` };
    const orgRes = await request.get(`${BASE_URL}/api/organizer/dashboard/overview`, { headers });
    expect(orgRes.status()).toBe(200);

    const adminRes = await request.get(`${BASE_URL}/api/admin/me`, { headers });
    expect(adminRes.status()).toBe(403);
  });

  test('P13-06: Unified signin normal user reaches profile (200) & blocked from org/admin (403)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: userFixture.email, password: FIXTURE_PASS },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.user?.role).toBe('user');

    const headers = { Authorization: `Bearer ${body.token}` };
    expect((await request.get(`${BASE_URL}/api/users/profile`, { headers })).status()).toBe(200);
    expect((await request.get(`${BASE_URL}/api/organizer/dashboard/overview`, { headers })).status()).toBe(403);
    expect((await request.get(`${BASE_URL}/api/admin/me`, { headers })).status()).toBe(403);
  });

  test('P13-07: Unified signin blocks suspended admin account (403)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: adminSuspended.email, password: FIXTURE_PASS },
    });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.token).toBeUndefined();
  });

  test('P13-08: Wrong password for admin matches generic 401 message (no role enumeration)', async ({ request }) => {
    const aRes = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: adminPlain.email, password: 'WrongPassword123!' },
    });
    const uRes = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: userFixture.email, password: 'WrongPassword123!' },
    });
    expect(aRes.status()).toBe(401);
    expect(uRes.status()).toBe(401);
    const aBody = await aRes.json();
    const uBody = await uRes.json();
    expect(aBody.message).toBe(uBody.message);
  });

  // --- REAL-ACCOUNT UNIFIED LOGIN SMOKE (ENV-VAR ONLY, ZERO HARDCODED CREDS) ---

  test('P13-09: Real Organizer account signs in via /api/auth/signin with strict RBAC', async ({ request }) => {
    const email = process.env.QA_ORG_EMAIL;
    const password = process.env.QA_ORG_PASS;
    test.skip(!email || !password, 'Set QA_ORG_EMAIL and QA_ORG_PASS to run');

    const res = await request.post(`${BASE_URL}/api/auth/signin`, { data: { email, password } });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.user?.role).toBe('organizer');

    const headers = { Authorization: `Bearer ${body.token}` };
    expect((await request.get(`${BASE_URL}/api/organizer/dashboard/overview`, { headers })).status()).toBe(200);
    expect((await request.get(`${BASE_URL}/api/admin/me`, { headers })).status()).toBe(403);
  });

  test('P13-10: Real Admin account signs in via /api/auth/signin (respecting MFA state)', async ({ request }) => {
    const email = process.env.QA_ADMIN_EMAIL;
    const password = process.env.QA_ADMIN_PASS;
    test.skip(!email || !password, 'Set QA_ADMIN_EMAIL and QA_ADMIN_PASS to run');

    const res = await request.post(`${BASE_URL}/api/auth/signin`, { data: { email, password } });
    expect([200, 401, 403]).toContain(res.status());
    const text = await res.text();
    expect(text).not.toMatch(SECRET_PATTERN);
    const body = JSON.parse(text);
    if (res.status() === 200) {
      expect(body.user?.role).toBe('admin');
      const me = await request.get(`${BASE_URL}/api/admin/me`, {
        headers: { Authorization: `Bearer ${body.token}` },
      });
      expect(me.status()).toBe(200);
    } else if (res.status() === 401) {
      expect(body.requires_mfa).toBe(true);
    }
  });

  test('P13-11: Real Normal User 1 signs in via /api/auth/signin with strict RBAC', async ({ request }) => {
    const email = process.env.QA_USER1_EMAIL;
    const password = process.env.QA_USER1_PASS;
    test.skip(!email || !password, 'Set QA_USER1_EMAIL and QA_USER1_PASS to run');

    const res = await request.post(`${BASE_URL}/api/auth/signin`, { data: { email, password } });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.user?.role).toBe('user');

    const headers = { Authorization: `Bearer ${body.token}` };
    expect((await request.get(`${BASE_URL}/api/users/profile`, { headers })).status()).toBe(200);
    expect((await request.get(`${BASE_URL}/api/organizer/dashboard/overview`, { headers })).status()).toBe(403);
    expect((await request.get(`${BASE_URL}/api/admin/me`, { headers })).status()).toBe(403);
  });

  test('P13-12: Real Normal User 2 cannot see User 1 bookings via /api/orders/bookings', async ({ request }) => {
    const e1 = process.env.QA_USER1_EMAIL;
    const p1 = process.env.QA_USER1_PASS;
    const e2 = process.env.QA_USER2_EMAIL;
    const p2 = process.env.QA_USER2_PASS;
    test.skip(!e1 || !p1 || !e2 || !p2, 'Set QA_USER1_* and QA_USER2_* to run');

    const r1 = await (await request.post(`${BASE_URL}/api/auth/signin`, { data: { email: e1, password: p1 } })).json();
    const r2 = await (await request.post(`${BASE_URL}/api/auth/signin`, { data: { email: e2, password: p2 } })).json();
    expect(r1.user?.id).toBeTruthy();
    expect(r2.user?.id).toBeTruthy();
    expect(Number(r1.user.id)).not.toBe(Number(r2.user.id));

    const b2 = await request.get(`${BASE_URL}/api/orders/bookings`, {
      headers: { Authorization: `Bearer ${r2.token}` },
    });
    expect(b2.status()).toBe(200);
    const list = (await b2.json()).data || [];
    for (const row of list) {
      if (row.customer_id !== undefined) {
        expect(Number(row.customer_id)).toBe(Number(r2.user.id));
      }
    }
  });

  test('P13-13: Real Admin with wrong password returns generic 401 (no 500)', async ({ request }) => {
    const email = process.env.QA_ADMIN_EMAIL;
    test.skip(!email, 'Set QA_ADMIN_EMAIL to run');

    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email, password: 'DefinitelyWrongPassword#99' },
    });
    expect(res.status()).toBe(401);
  });

  test('P13-14: Real Organizer account cannot authenticate via /api/admin/login (401)', async ({ request }) => {
    const email = process.env.QA_ORG_EMAIL;
    const password = process.env.QA_ORG_PASS;
    test.skip(!email || !password, 'Set QA_ORG_EMAIL and QA_ORG_PASS to run');

    const res = await request.post(`${BASE_URL}/api/admin/login`, { data: { email, password } });
    expect([401, 429]).toContain(res.status());
  });

  test('P13-15: Unified signin rejects coerced city_id="1e2" cleanly (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: { email: userFixture.email, password: FIXTURE_PASS, city_id: '1e2' },
    });
    expect(res.status()).toBe(400);
  });
});
