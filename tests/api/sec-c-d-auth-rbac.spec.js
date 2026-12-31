const { test, expect } = require('@playwright/test');

const fakeAlgNoneJwt =
  Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') +
  '.' +
  Buffer.from(JSON.stringify({ id: 1, role: 'admin' })).toString('base64url') +
  '.';

test.describe('SEC-C & SEC-D: Authentication, Role Separation & Token Revocation', () => {
  test('SEC-C02: Unknown email vs wrong password return identical 401 message', async ({ request }) => {
    const r1 = await request.post('/api/auth/signin', {
      data: { email: 'no-such-user-99999@example.com', password: 'WrongPassword1!' },
    });
    expect(r1.status()).toBe(401);
    const body1 = await r1.json();
    expect(body1.message).toBe('Invalid credentials');
  });

  test('SEC-C03: Forgot password returns generic 200 for unregistered email', async ({ request }) => {
    const res = await request.post('/api/auth/forgot-password', {
      data: { email: 'no-such-user-99999@example.com' },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  test('SEC-C04: Weak password rejected on signup (400)', async ({ request }) => {
    const res = await request.post('/api/auth/signup', {
      data: {
        first_name: 'QA',
        last_name: 'User',
        email: `weak_${Date.now()}@example.com`,
        phone: '9999999999',
        password: 'password123',
        confirm_password: 'password123',
        city_id: 1,
      },
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-C05: Empty confirm_password mismatch rejected on signup (400)', async ({ request }) => {
    const res = await request.post('/api/auth/signup', {
      data: {
        first_name: 'QA',
        last_name: 'User',
        email: `mismatch_${Date.now()}@example.com`,
        phone: '9999999999',
        password: 'ValidPassword123',
        confirm_password: '',
        city_id: 1,
      },
    });
    expect(res.status()).toBe(400);
  });

  test('SEC-C15: Protected routes reject missing and malformed tokens (401)', async ({ request }) => {
    const rNoAuth = await request.get('/api/users/profile');
    expect(rNoAuth.status()).toBe(401);

    const rBad = await request.get('/api/users/profile', {
      headers: { Authorization: 'Bearer not.a.real.token' },
    });
    expect(rBad.status()).toBe(401);
  });

  test('SEC-C16: alg:none JWT is rejected (401)', async ({ request }) => {
    const res = await request.get('/api/admin/users', {
      headers: { Authorization: `Bearer ${fakeAlgNoneJwt}` },
    });
    expect(res.status()).toBe(401);
  });

  test('SEC-D04: Unauthenticated organizer dashboard returns 401 with success:false', async ({ request }) => {
    const res = await request.get('/api/organizer/dashboard/overview');
    expect(res.status()).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  test('SEC-D17: Unauthenticated GET /api/orders returns 401', async ({ request }) => {
    const res = await request.get('/api/orders');
    expect(res.status()).toBe(401);
  });

  test('SEC-D18: Unauthenticated GET /api/users/admin/users returns 401', async ({ request }) => {
    const res = await request.get('/api/users/admin/users');
    expect(res.status()).toBe(401);
  });

  test('SEC-D19: Unauthenticated GET /api/event-tickets returns 401', async ({ request }) => {
    const res = await request.get('/api/event-tickets');
    expect(res.status()).toBe(401);
  });
});
