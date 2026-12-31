const { test, expect } = require('@playwright/test');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

test.describe('Phase 8: Schema Integrity, Strict Input Coercion & Live Status Re-Check', () => {
  let User;
  let sequelize;
  let signToken;
  let fixtureUser;
  let authHeaders;
  let eventId;

  test.beforeAll(async ({ request }) => {
    ({ User, sequelize } = require('../../src/config/models'));
    ({ signToken } = require('../../src/utils/jwt'));

    const email = `p8_fixture_${Date.now()}_${Math.floor(Math.random() * 1e6)}@example.com`;
    fixtureUser = await User.create({
      first_name: 'Phase8',
      last_name: 'Fixture',
      full_name: 'Phase8 Fixture',
      email,
      phone: '9876543210',
      password_hash: '$2b$10$invalidfixturehashinvalidfixturehashinvalidfixturehas',
      role: 'user',
      city_id: 73,
      status: 'active',
      token_version: 0,
    });
    const token = signToken({
      id: fixtureUser.id,
      email: fixtureUser.email,
      role: fixtureUser.role,
      tv: Number(fixtureUser.token_version || 0),
    });
    authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const eventsRes = await request.get(`${BASE_URL}/api/events?limit=1`);
    expect(eventsRes.status()).toBe(200);
    const eventsBody = await eventsRes.json();
    eventId = eventsBody.data?.[0]?.id;
    expect(eventId).toBeTruthy();
  });

  test.afterAll(async () => {
    if (fixtureUser) {
      await User.destroy({ where: { id: fixtureUser.id } }).catch(() => {});
    }
    if (sequelize) await sequelize.close().catch(() => {});
  });

  test('P8-01: GET /api/reviews/event/:validId returns 200 with rating summary (schema parity)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/reviews/event/${eventId}`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.reviews)).toBe(true);
    expect(body).toHaveProperty('average_rating');
    expect(body).toHaveProperty('total_reviews');
  });

  test('P8-02: GET /api/reviews/event/:unknownId returns 404 (not 500)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/reviews/event/99999999`);
    expect(res.status()).toBe(404);
  });

  test('P8-03: Reviews endpoint clamps negative/oversized page & limit safely', async ({ request }) => {
    const res = await request.get(
      `${BASE_URL}/api/reviews/event/${eventId}?page=-5&limit=100000`
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.page).toBe(1);
    expect(body.limit).toBeLessThanOrEqual(100);
  });

  test('P8-04: Forgot-password rejects non-string email shapes (no array/object coercion)', async ({ request }) => {
    for (const email of [['victim@example.com'], { a: 1 }, true]) {
      const res = await request.post(`${BASE_URL}/api/auth/forgot-password`, {
        data: { email },
      });
      expect(res.status(), `email=${JSON.stringify(email)}`).toBe(400);
    }
  });

  test('P8-05: Profile update rejects boolean/exponential/array city_id coercion (400)', async ({ request }) => {
    for (const city_id of [true, '1e2', [73], { id: 73 }]) {
      const res = await request.put(`${BASE_URL}/api/users/profile/update`, {
        headers: authHeaders,
        data: { city_id },
      });
      expect(res.status(), `city_id=${JSON.stringify(city_id)}`).toBe(400);
    }
  });

  test('P8-06: select-city rejects boolean/exponential/array city_id coercion (400)', async ({ request }) => {
    for (const city_id of [true, '1e2', [73], { id: 73 }]) {
      const res = await request.post(`${BASE_URL}/api/users/select-city`, {
        headers: authHeaders,
        data: { city_id },
      });
      expect(res.status(), `city_id=${JSON.stringify(city_id)}`).toBe(400);
    }
  });

  test('P8-07: JWT algorithm-confusion token with RS256 header + kid is rejected (401)', async ({ request }) => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: '../../etc/passwd' })
    ).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        id: fixtureUser.id,
        email: fixtureUser.email,
        role: 'admin',
        tv: 0,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url');
    const forged = `${header}.${payload}.${Buffer.from('forged').toString('base64url')}`;
    const res = await request.get(`${BASE_URL}/api/users/profile`, {
      headers: { Authorization: `Bearer ${forged}` },
    });
    expect(res.status()).toBe(401);
  });

  test('P8-08: JWT signed with attacker-controlled secret is rejected (401)', async ({ request }) => {
    const wrongSecret = 'attacker_secret_'.repeat(4);
    const token = jwt.sign(
      { id: fixtureUser.id, email: fixtureUser.email, role: 'admin', tv: 0 },
      wrongSecret,
      {
        algorithm: 'HS256',
        expiresIn: '1h',
        issuer: process.env.JWT_ISSUER || 'envenza-api',
        audience: process.env.JWT_AUDIENCE || 'envenza-clients',
      }
    );
    const res = await request.get(`${BASE_URL}/api/users/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(401);
  });

  test('P8-09: Suspending a user in DB blocks their already-issued JWT immediately (403)', async ({ request }) => {
    await fixtureUser.update({ status: 'suspended' });
    try {
      const blocked = await request.get(`${BASE_URL}/api/users/profile`, {
        headers: authHeaders,
      });
      expect(blocked.status()).toBe(403);
    } finally {
      await fixtureUser.update({ status: 'active' });
    }
    const restored = await request.get(`${BASE_URL}/api/users/profile`, {
      headers: authHeaders,
    });
    expect(restored.status()).toBe(200);
  });

  test('P8-10: Public events & reviews responses expose no credential fields', async ({ request }) => {
    for (const path of [`/api/events?limit=5`, `/api/events/${eventId}`, `/api/reviews/event/${eventId}`]) {
      const res = await request.get(`${BASE_URL}${path}`);
      expect(res.status(), path).toBe(200);
      const text = await res.text();
      expect(text, path).not.toMatch(/password_hash|reset_code|reset_code_expiry|mfa_secret|token_version/);
    }
  });
});
