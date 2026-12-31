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

test.describe.serial('Phase 2 — IDOR, Invalid IDs & Payment Guards (Live DB)', () => {
  const email = `qa_idor_${Date.now()}@example.com`;
  const password = 'QaStrongPassword123';
  let token = '';

  test.beforeAll(async ({ request }) => {
    const cityId = await getValidCityId(request);
    const res = await request.post('/api/auth/signup', {
      data: {
        first_name: 'QA',
        last_name: 'Idor',
        email,
        phone: '9876543211',
        password,
        confirm_password: password,
        city_id: cityId,
      },
    });
    expect(res.status()).toBe(201);
    const body = await res.json();
    token = body.token;
  });

  test('SEC-E11/D05: Invalid and non-existent booking IDs return 400/404 cleanly', async ({ request }) => {
    const headers = { Authorization: `Bearer ${token}` };
    for (const badId of ['abc', '-1', '0', '1.5']) {
      const res = await request.get(`/api/orders/bookings/${badId}`, { headers });
      expect(res.status(), `bookingId=${badId}`).toBe(400);
    }
    const missing = await request.get('/api/orders/bookings/99999999', { headers });
    expect(missing.status()).toBe(404);
  });

  test('SEC-D06: Non-owned order payment lookup returns 404 (not 200 or 500)', async ({ request }) => {
    const res = await request.get('/api/payments/order/99999999', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(404);
  });

  test('SEC-G12: Malformed Idempotency-Key header returns 400', async ({ request }) => {
    const res = await request.post('/api/orders', {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': 'bad!',
      },
      data: { event_id: 1, ticket_type: 'VIP', quantity: 1 },
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-G03: Zero/negative/fractional ticket quantity rejected (400)', async ({ request }) => {
    const headers = { Authorization: `Bearer ${token}` };
    for (const qty of [0, -2, 1.5, 999]) {
      const res = await request.post('/api/orders', {
        headers,
        data: { event_id: 1, ticket_type: 'VIP', quantity: qty },
      });
      expect(res.status(), `qty=${qty}`).toBe(400);
    }
  });

  test('SEC-C19: Google login with empty body returns 400 or 503 cleanly', async ({ request }) => {
    const res = await request.post('/api/auth/google-login', { data: {} });
    expect([400, 503]).toContain(res.status());
  });
});
