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
      first_name: 'Phase7',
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
  return { email, password, cityId, token, headers: { Authorization: `Bearer ${token}` } };
}

async function engineIoHandshakeAndConnect(request, authPacket) {
  const openRes = await request.get(`${BASE_URL}/socket.io/?EIO=4&transport=polling`);
  expect(openRes.status()).toBe(200);
  const openBody = await openRes.text();
  const match = openBody.match(/"sid":"([^"]+)"/);
  expect(match, `No sid in Engine.IO open packet: ${openBody}`).toBeTruthy();
  const sid = match[1];

  const postRes = await request.fetch(
    `${BASE_URL}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      data: authPacket,
    }
  );
  expect(postRes.status()).toBe(200);

  const pollRes = await request.get(
    `${BASE_URL}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`
  );
  expect(pollRes.status()).toBe(200);
  return pollRes.text();
}

test.describe('Phase 7: Concurrency Races, Live Socket.IO Security & Latency Budgets', () => {
  test('P7-01: 5 parallel POST /api/orders with same Idempotency-Key never duplicate or 500', async ({ request }) => {
    const user = await signupAndLogin(request, 'p7_ord');
    const idemKey = crypto.randomUUID();
    const payload = { event_id: 1, ticket_type: 'GENERAL', quantity: 1 };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request.post(`${BASE_URL}/api/orders`, {
          headers: { ...user.headers, 'Idempotency-Key': idemKey },
          data: payload,
        })
      )
    );

    const orderIds = new Set();
    for (const r of responses) {
      expect(r.status(), `status=${r.status()}`).toBeLessThan(500);
      expect([200, 201, 400, 404, 409, 429]).toContain(r.status());
      if (r.status() === 200 || r.status() === 201) {
        const b = await r.json();
        const id = b.data?.id || b.order?.id;
        if (id !== undefined) orderIds.add(id);
      }
    }
    expect(orderIds.size).toBeLessThanOrEqual(1);
  });

  test('P7-02: 5 parallel duplicate signups create at most 1 account (zero 500)', async ({ request }) => {
    const cityId = await getValidCityId(request);
    const email = `p7_dup_${Date.now()}@example.com`;
    const password = 'RaceStrongPassword!99';

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request.post(`${BASE_URL}/api/auth/signup`, {
          data: {
            first_name: 'Race',
            last_name: 'User',
            email,
            phone: '9876543210',
            password,
            confirm_password: password,
            city_id: cityId,
          },
        })
      )
    );

    const statuses = responses.map((r) => r.status());
    for (const s of statuses) {
      expect(s).toBeLessThan(500);
      expect([200, 201, 409, 429]).toContain(s);
    }
    const created = statuses.filter((s) => s === 200 || s === 201).length;
    expect(created).toBeLessThanOrEqual(1);
  });

  test('P7-03: Parallel logout + profile read leaves revoked token strictly 401 afterward', async ({ request }) => {
    const user = await signupAndLogin(request, 'p7_lo');

    const [loRes, profRes] = await Promise.all([
      request.post(`${BASE_URL}/api/auth/logout`, { headers: user.headers }),
      request.get(`${BASE_URL}/api/users/profile`, { headers: user.headers }),
    ]);

    expect(loRes.status()).toBe(200);
    expect([200, 401]).toContain(profRes.status());

    // After logout completes, replay MUST strictly be 401
    const replay = await request.get(`${BASE_URL}/api/users/profile`, { headers: user.headers });
    expect(replay.status()).toBe(401);
  });

  test('P7-04: 5 parallel review submissions without paid booking never 500 or succeed', async ({ request }) => {
    const user = await signupAndLogin(request, 'p7_rev');
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request.post(`${BASE_URL}/api/reviews`, {
          headers: user.headers,
          data: { event_id: 1, rating: 5, comment: 'Parallel race test' },
        })
      )
    );
    for (const r of responses) {
      expect(r.status()).toBeLessThan(500);
      expect([403, 404, 409, 429]).toContain(r.status());
    }
  });

  test('P7-05: Socket.IO CORS rejects untrusted Origin on polling handshake', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/socket.io/?EIO=4&transport=polling`, {
      headers: { Origin: 'https://evil.test' },
    });
    expect(res.headers()['access-control-allow-origin']).toBeUndefined();
  });

  test('P7-06: Socket.IO rejects unauthenticated namespace connect (packet 44)', async ({ request }) => {
    const reply = await engineIoHandshakeAndConnect(request, '40');
    expect(reply).toMatch(/^44/);
  });

  test('P7-07: Socket.IO rejects logged-out/revoked JWT token_version (WS-02 live!)', async ({ request }) => {
    const user = await signupAndLogin(request, 'p7_ws_rev');
    const lo = await request.post(`${BASE_URL}/api/auth/logout`, { headers: user.headers });
    expect(lo.status()).toBe(200);

    const reply = await engineIoHandshakeAndConnect(
      request,
      `40${JSON.stringify({ token: user.token })}`
    );
    expect(reply).toMatch(/^44/);
  });

  test('P7-08: Socket.IO rejects alg:none forged JWT on handshake', async ({ request }) => {
    const forged = 'eyJhbGciOiJub25lIn0.eyJpZCI6MX0.';
    const reply = await engineIoHandshakeAndConnect(
      request,
      `40${JSON.stringify({ token: forged })}`
    );
    expect(reply).toMatch(/^44/);
  });

  test('P7-09: Core public endpoints meet <1000ms latency budget (sequential baseline)', async ({ request }) => {
    const endpoints = [
      '/api/dashboard/categories',
      '/api/dashboard/cities',
      '/api/events',
      '/api/calendar/events',
    ];
    for (const ep of endpoints) {
      const start = Date.now();
      const res = await request.get(`${BASE_URL}${ep}`);
      const elapsed = Date.now() - start;
      expect(res.status(), ep).toBe(200);
      expect(elapsed, `${ep} took ${elapsed}ms (>1000ms budget)`).toBeLessThan(1000);
    }
  });

  test('P7-10: Parallel read burst (15 concurrent requests) returns zero 500s in <3000ms', async ({ request }) => {
    const start = Date.now();
    const calls = [
      ...Array.from({ length: 10 }, () => request.get(`${BASE_URL}/api/events`)),
      ...Array.from({ length: 5 }, () => request.get(`${BASE_URL}/api/cities`)),
    ];
    const results = await Promise.all(calls);
    const totalMs = Date.now() - start;

    for (const r of results) {
      expect(r.status()).toBeLessThan(500);
      expect([200, 429]).toContain(r.status());
    }
    expect(totalMs, `Burst took ${totalMs}ms`).toBeLessThan(3000);
  });
});
