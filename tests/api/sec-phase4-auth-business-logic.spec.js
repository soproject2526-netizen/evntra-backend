const { test, expect } = require('@playwright/test');

const BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

function uniqueEmail(prefix) {
  return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}@example.com`;
}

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
  const email = uniqueEmail(prefix);
  const password = `StrongPass!${Math.floor(1000 + Math.random() * 9000)}`;
  const cityId = await getValidCityId(request);

  const signup = await request.post(`${BASE_URL}/api/auth/signup`, {
    data: {
      first_name: 'Phase4',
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
  return { email, token, headers: { Authorization: `Bearer ${token}` } };
}

test.describe('Phase 4B: Authenticated Business Logic, RBAC & Upload Validation (Live DB)', () => {
  let user;

  test.beforeAll(async ({ request }) => {
    user = await signupAndLogin(request, 'p4_qa');
  });

  test('P4-06: User without paid booking cannot review an event (403 or 404)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/reviews`, {
      headers: user.headers,
      data: { event_id: 1, rating: 5, comment: 'Fake unpaid review attempt' },
    });
    expect([403, 404]).toContain(res.status());
  });

  test('P4-07: Review validation rejects out-of-range rating & blank comment (400)', async ({ request }) => {
    const cases = [
      { event_id: 1, rating: 0, comment: 'ok' },
      { event_id: 1, rating: 6, comment: 'ok' },
      { event_id: 1, rating: 3.5, comment: 'ok' },
      { event_id: 1, rating: 5, comment: '   ' },
      { event_id: 'abc', rating: 5, comment: 'ok' },
    ];
    for (const data of cases) {
      const res = await request.post(`${BASE_URL}/api/reviews`, {
        headers: user.headers,
        data,
      });
      expect(res.status(), JSON.stringify(data)).toBe(400);
    }
  });

  test('P4-09: Organizer KYC rejects invalid type, unaccepted terms, or short name (400)', async ({ request }) => {
    const cases = [
      { business_name: 'A', organizer_type: 'individual', accept_terms: true },
      { business_name: 'Valid Events', organizer_type: 'hacker_org', accept_terms: true },
      { business_name: 'Valid Events', organizer_type: 'individual', accept_terms: false },
    ];
    for (const data of cases) {
      const res = await request.post(`${BASE_URL}/api/organizer/kyc`, {
        headers: user.headers,
        data,
      });
      expect(res.status(), JSON.stringify(data)).toBe(400);
    }
  });

  test('P4-12: Media sign-s3 rejects HTML MIME & complete rejects traversal key (400/503)', async ({ request }) => {
    const signRes = await request.post(`${BASE_URL}/api/media/sign-s3`, {
      headers: user.headers,
      data: { event_id: 1, contentType: 'text/html' },
    });
    expect([400, 503]).toContain(signRes.status());

    const compRes = await request.post(`${BASE_URL}/api/media/events/1/media/complete`, {
      headers: user.headers,
      data: { key: '../../etc/passwd.png' },
    });
    expect([400, 403, 404, 503]).toContain(compRes.status());
  });

  test('P4-13: Normal user cannot create, update, or delete event tickets (403/404)', async ({ request }) => {
    const createRes = await request.post(`${BASE_URL}/api/event-tickets`, {
      headers: user.headers,
      data: { event_id: 1, tickets: [{ ticket_type: 'VIP', price: 100, quantity: 10 }] },
    });
    expect([403, 404]).toContain(createRes.status());

    const updateRes = await request.put(`${BASE_URL}/api/event-tickets/1`, {
      headers: user.headers,
      data: { price: 1 },
    });
    expect([403, 404]).toContain(updateRes.status());

    const delRes = await request.delete(`${BASE_URL}/api/event-tickets/1`, {
      headers: user.headers,
    });
    expect([403, 404]).toContain(delRes.status());
  });

  test('P4-16: Interaction endpoints reject negative/non-numeric IDs (400/404, never 500)', async ({ request }) => {
    for (const id of ['-1', '0', 'abc']) {
      const r1 = await request.post(`${BASE_URL}/api/events/${id}/favorite`, { headers: user.headers });
      expect(r1.status(), `favorite/${id}`).toBeLessThan(500);
      expect([400, 404]).toContain(r1.status());

      const r2 = await request.post(`${BASE_URL}/api/events/${id}/like`, { headers: user.headers });
      expect(r2.status(), `like/${id}`).toBeLessThan(500);
      expect([400, 404]).toContain(r2.status());
    }
  });

  test('P4-18: Profile update XSS payload is JSON-escaped safely', async ({ request }) => {
    const xss = '<script>alert(1)</script>';
    const res = await request.put(`${BASE_URL}/api/users/profile/update`, {
      headers: user.headers,
      data: { first_name: xss },
    });
    expect(res.status()).toBeLessThan(500);
    const raw = await res.text();
    // Express json escape: true converts < > & to \u003c \u003e \u0026
    expect(raw).not.toContain('<script>');
  });
});
