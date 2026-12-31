const { test, expect } = require('@playwright/test');

test.describe('SEC-E: API, Input Validation & Web Security', () => {
  test('SEC-E01: CORS rejects untrusted origin', async ({ request }) => {
    const res = await request.get('/api/events', {
      headers: { Origin: 'https://evil-untrusted-example.com' },
    });
    expect(res.headers()['access-control-allow-origin']).toBeUndefined();
  });

  test('SEC-E02: Security headers present and X-Powered-By hidden', async ({ request }) => {
    const res = await request.get('/health');
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
  });

  test('SEC-E03: Oversized JSON payload (>1MB) returns 413', async ({ request }) => {
    const huge = JSON.stringify({ data: 'a'.repeat(1200000) });
    const res = await request.post('/api/auth/signin', {
      headers: { 'Content-Type': 'application/json' },
      data: huge,
    });
    expect(res.status()).toBe(413);
  });

  test('SEC-E04: Malformed JSON body returns 400', async ({ request }) => {
    const res = await request.post('/api/auth/signin', {
      headers: { 'Content-Type': 'application/json' },
      data: '{invalid-json',
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-E05: HTTP Parameter Pollution duplicate query param returns 400', async ({ request }) => {
    const res = await request.get('/api/events?city_id=1&city_id=2');
    expect(res.status()).toBe(400);
  });

  test('SEC-E06: Prototype pollution payload returns 400', async ({ request }) => {
    const res = await request.post('/api/auth/signin', {
      headers: { 'Content-Type': 'application/json' },
      data: '{"__proto__":{"isAdmin":true},"email":"a@b.com","password":"x"}',
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-E07: Deeply nested JSON (>20 levels) returns 400', async ({ request }) => {
    let nested = { leaf: true };
    for (let i = 0; i < 25; i++) nested = { a: nested };
    const res = await request.post('/api/auth/signin', {
      data: nested,
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-E08: Disallowed HTTP method TRACE returns 405', async ({ request }) => {
    const res = await request.fetch('/api/events', { method: 'TRACE' });
    expect(res.status()).toBe(405);
  });

  test('SEC-E09: Wildcard search and malformed dates do not crash dashboard', async ({ request }) => {
    const res = await request.get('/api/dashboard?q=' + encodeURIComponent('%%%___' + 'a'.repeat(150)) + '&date_from=not-a-date');
    expect(res.status()).toBeLessThan(500);
  });

  test('SEC-E14: Negative and huge pagination limits are clamped safely', async ({ request }) => {
    const r1 = await request.get('/api/dashboard/recent-events?limit=-5');
    expect(r1.status()).toBeLessThan(500);
    const r2 = await request.get('/api/dashboard/recent-events?limit=100000');
    expect(r2.status()).toBeLessThan(500);
  });
});
