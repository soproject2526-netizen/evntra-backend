const { test, expect } = require('@playwright/test');

const BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

async function getValidCityId(request) {
  const res = await request.get(`${BASE_URL}/api/cities`);
  if (res.ok()) {
    const body = await res.json();
    const list = Array.isArray(body) ? body : body.data || body.cities || [];
    if (list.length > 0 && list[0].id) return list[0].id;
  }
  return 1;
}

async function signupAndLogin(request, prefix) {
  const email = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}@example.com`;
  const password = `StrongPass!${Math.floor(1000 + Math.random() * 9000)}`;
  const cityId = await getValidCityId(request);

  const signup = await request.post(`${BASE_URL}/api/auth/signup`, {
    data: {
      first_name: 'Phase5B',
      last_name: 'QATester',
      email,
      phone: '9876543210',
      password,
      confirm_password: password,
      city_id: cityId,
    },
  });
  expect([200, 201]).toContain(signup.status());

  const signin = await request.post(`${BASE_URL}/api/auth/signin`, {
    data: { email, password },
  });
  expect(signin.status()).toBe(200);
  const body = await signin.json();
  const token = body.token || body.data?.token;
  expect(token).toBeTruthy();
  return { token, headers: { Authorization: `Bearer ${token}` } };
}

test.describe('Phase 5B: CORS Preflight, Full Admin/Organizer RBAC, Payments & Dashboard Edge Cases', () => {
  let user;

  test.beforeAll(async ({ request }) => {
    user = await signupAndLogin(request, 'p5b_qa');
  });

  test('P5-04: CORS preflight allows Idempotency-Key for trusted origin & blocks evil origin', async ({ request }) => {
    const okRes = await request.fetch(`${BASE_URL}/api/orders`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization, Idempotency-Key',
      },
    });
    expect([200, 204]).toContain(okRes.status());
    const allowHeaders = (okRes.headers()['access-control-allow-headers'] || '').toLowerCase();
    expect(allowHeaders).toContain('idempotency-key');

    const badRes = await request.fetch(`${BASE_URL}/api/orders`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.test',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(badRes.headers()['access-control-allow-origin']).toBeUndefined();
  });

  test('P5-12: Normal user blocked (403) from all remaining Admin sub-routes', async ({ request }) => {
    const adminRoutes = [
      ['GET', '/api/admin/me'],
      ['GET', '/api/admin/organizers'],
      ['GET', '/api/admin/organizers/1'],
      ['GET', '/api/admin/events/1'],
      ['GET', '/api/admin/bookings/1'],
      ['GET', '/api/admin/users/1'],
      ['PATCH', '/api/admin/events/1/status'],
      ['PATCH', '/api/admin/organizers/1/kyc/reject'],
    ];
    for (const [method, path] of adminRoutes) {
      const res = await request.fetch(`${BASE_URL}${path}`, {
        method,
        headers: user.headers,
        data: method === 'PATCH' ? { status: 'published', reason: 'test' } : undefined,
      });
      expect(res.status(), `${method} ${path}`).toBe(403);
    }
  });

  test('P5-13: Normal user blocked (403) from all Organizer withdrawal & revenue routes', async ({ request }) => {
    const orgRoutes = [
      ['GET', '/api/organizer/dashboard/events'],
      ['GET', '/api/organizer/dashboard/revenue'],
      ['GET', '/api/organizer/dashboard/withdrawals'],
      ['GET', '/api/organizer/dashboard/withdrawals/summary'],
      ['POST', '/api/organizer/dashboard/withdrawals'],
      ['PATCH', '/api/organizer/dashboard/events/1/pricing'],
    ];
    for (const [method, path] of orgRoutes) {
      const res = await request.fetch(`${BASE_URL}${path}`, {
        method,
        headers: user.headers,
        data: ['POST', 'PATCH'].includes(method) ? { amount: 100 } : undefined,
      });
      expect(res.status(), `${method} ${path}`).toBe(403);
    }
  });

  test('P5-14: Razorpay verify rejects non-string signature & empty payload cleanly (400/404)', async ({ request }) => {
    for (const data of [
      {},
      { payment_id: 1, razorpay_order_id: 'ord_1', razorpay_payment_id: 'pay_1', razorpay_signature: 12345 },
      { payment_id: 1, razorpay_order_id: 'ord_1', razorpay_payment_id: 'pay_1', razorpay_signature: {} },
    ]) {
      const res = await request.post(`${BASE_URL}/api/payments/razorpay/verify`, {
        headers: user.headers,
        data,
      });
      expect(res.status(), JSON.stringify(data)).toBeLessThan(500);
      expect([400, 403, 404]).toContain(res.status());
    }
  });

  test('P5-15: Payment fail endpoint rejects non-numeric/negative IDs (400)', async ({ request }) => {
    for (const id of ['abc', '-1', '0']) {
      const res = await request.post(`${BASE_URL}/api/payments/${id}/fail`, {
        headers: user.headers,
      });
      expect(res.status(), `fail/${id}`).toBe(400);
    }
  });

  test('P5-16: Dashboard recent-events & stats clamp bad limit/date params safely (200)', async ({ request }) => {
    for (const path of [
      '/api/dashboard/recent-events?limit=-5',
      '/api/dashboard/recent-events?limit=0',
      '/api/dashboard/recent-events?limit=abc',
      '/api/dashboard/recent-events?limit=100000',
      '/api/dashboard/stats?date_from=not-a-date&date_to=bad-date',
    ]) {
      const res = await request.get(`${BASE_URL}${path}`);
      expect(res.status(), path).toBeLessThan(500);
      expect(res.status(), path).toBe(200);
    }
  });
});
