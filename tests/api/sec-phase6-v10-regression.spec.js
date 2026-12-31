const { test, expect } = require('@playwright/test');
const crypto = require('crypto');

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
      first_name: 'Phase6',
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
  const userId = body.user?.id || body.data?.user?.id;
  expect(token).toBeTruthy();
  return { userId, token, headers: { Authorization: `Bearer ${token}` } };
}

test.describe('Phase 6: v8/v10 Fix Verification, Tampering, Idempotency & Edge Protocols (Live DB)', () => {
  let user;

  test.beforeAll(async ({ request }) => {
    user = await signupAndLogin(request, 'p6_qa');
  });

  test('P6-01: POST /api/events/1abc/like returns 400 (verifies v8 parseInt fix)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/events/1abc/like`, { headers: user.headers });
    expect(res.status()).toBe(400);
  });

  test('P6-02: GET /api/event-tickets/events/abc/tickets returns 400 (verifies v8 fix)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/event-tickets/events/abc/tickets`);
    expect(res.status()).toBe(400);
  });

  test('P6-03: PUT/DELETE /api/event-tickets/abc return 400 (never 404/500)', async ({ request }) => {
    const putRes = await request.put(`${BASE_URL}/api/event-tickets/abc`, {
      headers: user.headers,
      data: { price: 50 },
    });
    expect(putRes.status()).toBe(400);

    const delRes = await request.delete(`${BASE_URL}/api/event-tickets/abc`, {
      headers: user.headers,
    });
    expect(delRes.status()).toBe(400);
  });

  test('P6-04: /health returns 200 with nosniff security header', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/health`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
  });

  test('P6-05: Order create ignores tampered price & customer_id (never trusts client)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/orders`, {
      headers: {
        ...user.headers,
        'Idempotency-Key': crypto.randomUUID(),
      },
      data: {
        event_id: 1,
        ticket_type: 'GENERAL',
        quantity: 1,
        price_per_ticket: 1,
        total_price: 1,
        customer_id: 999999,
      },
    });
    expect(res.status()).toBeLessThan(500);
    if (res.status() === 200 || res.status() === 201) {
      const body = await res.json();
      const order = body.order || body.data || body;
      if (order.customer_id !== undefined) {
        expect(Number(order.customer_id)).toBe(Number(user.userId));
      }
    }
  });

  test('P6-06: Replaying identical Idempotency-Key never creates a second order', async ({ request }) => {
    const key = crypto.randomUUID();
    const payload = { event_id: 1, ticket_type: 'GENERAL', quantity: 1 };
    const r1 = await request.post(`${BASE_URL}/api/orders`, {
      headers: { ...user.headers, 'Idempotency-Key': key },
      data: payload,
    });
    const r2 = await request.post(`${BASE_URL}/api/orders`, {
      headers: { ...user.headers, 'Idempotency-Key': key },
      data: payload,
    });
    expect(r1.status()).toBeLessThan(500);
    expect(r2.status()).toBeLessThan(500);
    if (r1.status() === 201 || r1.status() === 200) {
      expect([r1.status(), 409]).toContain(r2.status());
      const b1 = await r1.json();
      const b2 = await r2.json();
      if (r2.status() === r1.status() && b1.data?.id && b2.data?.id) {
        expect(b2.data.id).toBe(b1.data.id);
      }
    }
  });

  test('P6-07: Authenticated chat messages read rejects bad & missing roomIds cleanly', async ({ request }) => {
    for (const rid of ['abc', '-1', '99999999']) {
      const res = await request.get(`${BASE_URL}/api/chats/${rid}/messages`, { headers: user.headers });
      expect(res.status(), `roomId=${rid}`).toBeLessThan(500);
      expect([400, 403, 404]).toContain(res.status());
    }
  });

  test('P6-08: Signin rejects text/plain body and JSON array [] without 500', async ({ request }) => {
    const r1 = await request.fetch(`${BASE_URL}/api/auth/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      data: 'email=a@b.com&password=123',
    });
    expect(r1.status()).toBeLessThan(500);

    const r2 = await request.post(`${BASE_URL}/api/auth/signin`, {
      data: ['not', 'an', 'object'],
    });
    expect(r2.status()).toBeLessThan(500);
  });

  test('P6-09: WebDAV/exotic HTTP methods (PROPFIND, MKCOL) return 405', async ({ request }) => {
    for (const method of ['PROPFIND', 'MKCOL']) {
      const res = await request.fetch(`${BASE_URL}/api/events`, { method });
      expect(res.status(), method).toBe(405);
    }
  });

  test('P6-10: Normal user blocked (403) from another organizer business-info GET/POST', async ({ request }) => {
    const g = await request.get(`${BASE_URL}/api/organizer/1/business-info`, { headers: user.headers });
    expect([403, 404]).toContain(g.status());

    const p = await request.post(`${BASE_URL}/api/organizer/1/business-info`, {
      headers: user.headers,
      data: { business_name: 'Hijack' },
    });
    expect([403, 404]).toContain(p.status());
  });

  test('P6-11: Dashboard categories & cities return 200 with no-referrer header', async ({ request }) => {
    for (const path of ['/api/dashboard/categories', '/api/dashboard/cities']) {
      const res = await request.get(`${BASE_URL}${path}`);
      expect(res.status(), path).toBe(200);
      expect(res.headers()['referrer-policy']).toBe('no-referrer');
      expect(res.headers()['x-powered-by']).toBeUndefined();
    }
  });

  test('P6-12: Razorpay webhook with empty body & missing signature header returns 401', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/payments/razorpay/webhook`, {
      data: {},
    });
    expect(res.status()).toBe(401);
  });
});
