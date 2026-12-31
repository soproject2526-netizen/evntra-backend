const { test, expect } = require('@playwright/test');

test.describe.serial('Phase 3 — Deep Backend Reliability & Edge-Case Security', () => {
  test('SEC-C21: Signin with password "GOOGLE_LOGIN" is rejected (401)', async ({ request }) => {
    const res = await request.post('/api/auth/signin', {
      data: { email: 'test_oauth_check@example.com', password: 'GOOGLE_LOGIN' },
    });
    expect(res.status()).toBe(401);
  });

  test('SEC-C17: Tampered issuer/audience JWT-like token is rejected (401)', async ({ request }) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 1, role: 'admin', iss: 'wrong-iss', aud: 'wrong-aud' })).toString('base64url');
    const fakeSig = Buffer.from('invalid-signature-bytes').toString('base64url');
    const res = await request.get('/api/users/profile', {
      headers: { Authorization: `Bearer ${header}.${payload}.${fakeSig}` },
    });
    expect(res.status()).toBe(401);
  });

  test('SEC-D02: Unauthenticated KYC approve returns 401', async ({ request }) => {
    const res = await request.patch('/api/admin/organizers/1/kyc/approve');
    expect(res.status()).toBe(401);
  });

  test('SEC-D09: Unauthenticated organizer business info returns 401', async ({ request }) => {
    const res = await request.get('/api/organizer/1/business-info');
    expect(res.status()).toBe(401);
  });

  test('SEC-D11: Unauthenticated chat messages read returns 401', async ({ request }) => {
    const res = await request.get('/api/chats/1/messages');
    expect(res.status()).toBe(401);
  });

  test('SEC-I07: Unauthenticated KYC documents endpoint returns 401', async ({ request }) => {
    const res = await request.get('/api/admin/organizers/1/kyc/documents');
    expect(res.status()).toBe(401);
  });

  test('SEC-K01: Unauthenticated notification read returns 401', async ({ request }) => {
    const res = await request.patch('/api/notifications/1/read');
    expect(res.status()).toBe(401);
  });

  test('SEC-E05b: Nested query object param is rejected or ignored cleanly (never 500)', async ({ request }) => {
    const res = await request.get('/api/events?filter[role]=admin');
    expect(res.status()).toBeLessThan(500);
  });

  test('SEC-E11b: Invalid event IDs never trigger 500', async ({ request }) => {
    for (const badId of ['abc', '-1', '0', '1.5']) {
      const res = await request.get(`/api/events/${badId}`);
      expect(res.status(), `eventId=${badId}`).toBeLessThan(500);
    }
  });

  test('SEC-E10b: Unknown API route returns clean JSON 404 (no HTML stack trace)', async ({ request }) => {
    const res = await request.get('/api/does-not-exist-qa-check');
    expect(res.status()).toBe(404);
    const body = await res.json();
    expect(body).toEqual({ success: false, message: 'Not Found' });
  });

  test('SEC-G13: Sandbox endpoint is blocked (403) or unmounted (404) without valid auth', async ({ request }) => {
    const res = await request.post('/api/sandbox-payments/create', { data: { order_id: 1 } });
    expect([401, 403, 404]).toContain(res.status());
  });

  test('SEC-C07: Admin login brute-force triggers 429 after 5 attempts', async ({ request }) => {
    let lastStatus = 0;
    for (let i = 0; i < 6; i++) {
      const res = await request.post('/api/admin/login', {
        data: { email: 'nonexistent-admin@example.com', password: 'WrongPassword1!' },
      });
      lastStatus = res.status();
    }
    expect(lastStatus).toBe(429);
  });
});
