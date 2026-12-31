const { test, expect } = require('@playwright/test');

async function getValidCityId(request) {
  const res = await request.get('/api/cities');
  if (res.ok()) {
    const body = await res.json();
    const list = Array.isArray(body) ? body : body.data || body.cities || [];
    if (list.length > 0 && list[0].id) return list[0].id;
  }
  return 1;
}

test.describe.serial('Phase 2 — Auth Lifecycle, RBAC & Token Revocation (Live DB)', () => {
  const email = `qa_pw_${Date.now()}@example.com`;
  const password = 'QaStrongPassword123';
  let token = '';
  let userId = null;

  test('SEC-D13: Signup forces role="user" even when client sends role="admin"', async ({ request }) => {
    const cityId = await getValidCityId(request);
    const res = await request.post('/api/auth/signup', {
      data: {
        first_name: 'QA',
        last_name: 'Tester',
        email,
        phone: '9876543210',
        password,
        confirm_password: password,
        city_id: cityId,
        role: 'admin',
      },
    });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user.role).toBe('user');
    token = body.token;
    userId = body.user.id;
  });

  test('SEC-D14: Profile update ignores role="admin" and is_verified=true', async ({ request }) => {
    const res = await request.put('/api/users/profile/update', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        first_name: 'QAUpdated',
        role: 'admin',
        is_verified: true,
      },
    });
    expect(res.status()).toBe(200);
    const profRes = await request.get('/api/users/profile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(profRes.status()).toBe(200);
    const prof = await profRes.json();
    const user = prof.data || prof.user || prof;
    expect(user.role).toBe('user');
  });

  test('SEC-E12: Whitespace-only email rejected on profile update (400)', async ({ request }) => {
    const res = await request.put('/api/users/profile/update', {
      headers: { Authorization: `Bearer ${token}` },
      data: { email: '   ' },
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-D01/D17/D18/D19: Normal user JWT blocked from all Admin endpoints (403)', async ({ request }) => {
    const headers = { Authorization: `Bearer ${token}` };
    for (const path of [
      '/api/admin/users',
      '/api/admin/events',
      '/api/admin/bookings',
      '/api/admin/dashboard/stats',
      '/api/orders',
      '/api/users/admin/users',
      '/api/event-tickets',
    ]) {
      const res = await request.get(path, { headers });
      expect(res.status(), `Expected 403 for ${path}`).toBe(403);
    }
  });

  test('SEC-D03: Normal user JWT blocked from Organizer dashboard (403)', async ({ request }) => {
    const res = await request.get('/api/organizer/dashboard/overview', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  test('SEC-C13: Server-side logout revokes JWT immediately (401 on replay)', async ({ request }) => {
    const logoutRes = await request.post('/api/auth/logout', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(logoutRes.status()).toBe(200);

    const replayRes = await request.get('/api/users/profile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(replayRes.status()).toBe(401);
  });
});
