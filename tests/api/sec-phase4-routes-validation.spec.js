const { test, expect } = require('@playwright/test');

const BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');

async function api(request, method, path, opts = {}) {
  return request.fetch(`${BASE_URL}${path}`, { method, ...opts });
}

test.describe('Phase 4A: Untested Public & Auth-Gate Routes', () => {
  test('P4-01: Calendar events reject invalid city_id (400)', async ({ request }) => {
    for (const bad of ['abc', '-1', '0', '1.5']) {
      const res = await api(request, 'GET', `/api/calendar/events?city_id=${bad}`);
      expect(res.status(), `city_id=${bad}`).toBe(400);
    }
  });

  test('P4-02: Calendar events reject inverted or >366-day date range (400)', async ({ request }) => {
    const inverted = await api(request, 'GET', '/api/calendar/events?date_from=2026-12-31&date_to=2026-01-01');
    expect(inverted.status()).toBe(400);

    const tooWide = await api(request, 'GET', '/api/calendar/events?date_from=2024-01-01&date_to=2026-01-01');
    expect(tooWide.status()).toBe(400);
  });

  test('P4-03: Calendar month rejects out-of-range month/year (400)', async ({ request }) => {
    for (const q of ['month=0&year=2026', 'month=13&year=2026', 'month=5&year=1999', 'month=5&year=2101']) {
      const res = await api(request, 'GET', `/api/calendar/month?${q}`);
      expect(res.status(), q).toBe(400);
    }
  });

  test('P4-04: Calendar date rejects malformed date string (400, never 500)', async ({ request }) => {
    for (const d of ['not-a-date', '2026-99-99', '2026-01']) {
      const res = await api(request, 'GET', `/api/calendar/date/${d}`);
      expect(res.status(), `date=${d}`).toBe(400);
    }
  });

  test('P4-05: Review write & pending endpoints require auth (401)', async ({ request }) => {
    const postRes = await api(request, 'POST', '/api/reviews', {
      data: { event_id: 1, rating: 5, comment: 'Test' },
    });
    expect(postRes.status()).toBe(401);

    const pendingRes = await api(request, 'GET', '/api/reviews/pending');
    expect(pendingRes.status()).toBe(401);
  });

  test('P4-08: Organizer KYC application & status require auth (401)', async ({ request }) => {
    const postRes = await api(request, 'POST', '/api/organizer/kyc', {
      data: { business_name: 'Acme Events', organizer_type: 'business', accept_terms: true },
    });
    expect(postRes.status()).toBe(401);

    const getRes = await api(request, 'GET', '/api/organizer/kyc/status');
    expect(getRes.status()).toBe(401);
  });

  test('P4-10: All Invite endpoints reject unauthenticated requests (401)', async ({ request }) => {
    const checks = [
      ['GET', '/api/invite/friends'],
      ['POST', '/api/invite/send'],
      ['POST', '/api/invite/bulk'],
      ['GET', '/api/invite/my-invites'],
      ['GET', '/api/invite/received'],
      ['PATCH', '/api/invite/1/accept'],
      ['PATCH', '/api/invite/1/reject'],
    ];
    for (const [method, path] of checks) {
      const res = await api(request, method, path, { data: {} });
      expect(res.status(), `${method} ${path}`).toBe(401);
    }
  });

  test('P4-11: Media S3 signing & completion require auth (401)', async ({ request }) => {
    const signRes = await api(request, 'POST', '/api/media/sign-s3', {
      data: { event_id: 1, contentType: 'image/png' },
    });
    expect(signRes.status()).toBe(401);

    const compRes = await api(request, 'POST', '/api/media/events/1/media/complete', {
      data: { key: 'events/1/test.png' },
    });
    expect(compRes.status()).toBe(401);
  });

  test('P4-14: Event tickets endpoint never crashes (500) on invalid eventId', async ({ request }) => {
    for (const bad of ['abc', '-1', '0', '1.5']) {
      const res = await api(request, 'GET', `/api/event-tickets/events/${bad}/tickets`);
      expect(res.status(), `eventId=${bad}`).toBeLessThan(500);
    }
  });

  test('P4-15: Event interactions write endpoints require auth (401)', async ({ request }) => {
    const checks = [
      ['POST', '/api/events/1/like'],
      ['POST', '/api/events/1/favorite'],
      ['POST', '/api/events/1/comments'],
    ];
    for (const [method, path] of checks) {
      const res = await api(request, method, path, { data: { content: 'hi' } });
      expect(res.status(), `${method} ${path}`).toBe(401);
    }
  });

  test('P4-17: SQLi & wildcard probes on public endpoints never return 500 or SQL errors', async ({ request }) => {
    const payloads = [
      "' OR '1'='1",
      "1; DROP TABLE user;--",
      "%%%%____",
      "1' UNION SELECT null,null--",
    ];
    for (const p of payloads) {
      const enc = encodeURIComponent(p);
      for (const path of [`/api/events?search=${enc}`, `/api/reviews/event/${enc}`, `/api/cities?q=${enc}`]) {
        const res = await api(request, 'GET', path);
        expect(res.status(), `${path}`).toBeLessThan(500);
        const text = await res.text();
        expect(text.toLowerCase()).not.toMatch(/sql syntax|sequelize|er_parse_error|mysql/);
      }
    }
  });
});
