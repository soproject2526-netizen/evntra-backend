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
      first_name: 'Phase5',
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
  return { email, password, cityId, userId: body.user?.id || body.data?.user?.id, token, headers: { Authorization: `Bearer ${token}` } };
}

test.describe('Phase 5A: Uploads, Auth Edge Cases, Chat & Notifications (Live DB)', () => {
  let user;

  test.beforeAll(async ({ request }) => {
    user = await signupAndLogin(request, 'p5_qa');
  });

  test('P5-01: Profile update rejects .php and .svg uploads (400, never 500)', async ({ request }) => {
    for (const [name, mimeType, content] of [
      ['shell.php', 'application/x-php', '<?php echo 1; ?>'],
      ['xss.svg', 'image/svg+xml', '<svg onload=alert(1)></svg>'],
    ]) {
      const res = await request.put(`${BASE_URL}/api/users/profile/update`, {
        headers: user.headers,
        multipart: {
          profile_image: { name, mimeType, buffer: Buffer.from(content) },
        },
      });
      expect(res.status(), name).toBe(400);
    }
  });

  test('P5-02: Event upload-media rejects HTML file with text/html MIME (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/events/upload-media`, {
      headers: user.headers,
      multipart: {
        media: { name: 'evil.jpg', mimeType: 'text/html', buffer: Buffer.from('<h1>x</h1>') },
      },
    });
    expect(res.status()).toBe(400);
  });

  test('P5-03: Event upload-media rejects spoofed JPEG magic bytes (400 or 403)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/events/upload-media`, {
      headers: user.headers,
      multipart: {
        media: {
          name: 'fake.jpg',
          mimeType: 'image/jpeg',
          buffer: Buffer.from('<script>alert("spoofed")</script>'),
        },
      },
    });
    expect([400, 403]).toContain(res.status());
  });

  test('P5-05: Duplicate email signup returns 409 cleanly', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/signup`, {
      data: {
        first_name: 'Dup',
        last_name: 'User',
        email: user.email,
        phone: '9876543211',
        password: user.password,
        confirm_password: user.password,
        city_id: user.cityId,
      },
    });
    expect(res.status()).toBe(409);
  });

  test('P5-06: 73-byte password rejected on signup (400)', async ({ request }) => {
    const longPass = 'Aa1!' + 'x'.repeat(70);
    const res = await request.post(`${BASE_URL}/api/auth/signup`, {
      data: {
        first_name: 'Long',
        last_name: 'Pass',
        email: `longpw_${Date.now()}@example.com`,
        phone: '9876543212',
        password: longPass,
        confirm_password: longPass,
        city_id: user.cityId,
      },
    });
    expect(res.status()).toBe(400);
  });

  test('P5-07: Wrong OTP verification attempts are rejected cleanly (400/429)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/verify-reset-code`, {
      data: { email: user.email, code: '000000' },
    });
    expect([400, 429]).toContain(res.status());
  });

  test('P5-08: Reset password without verified OTP is rejected (400)', async ({ request }) => {
    const res = await request.post(`${BASE_URL}/api/auth/reset-password`, {
      data: {
        email: user.email,
        password: 'NewStrongPassword123!',
        confirm_password: 'NewStrongPassword123!',
      },
    });
    expect(res.status()).toBe(400);
  });

  test('P5-09: Sentinel Bearer tokens (null, undefined, blank) rejected (401)', async ({ request }) => {
    for (const tok of ['null', 'undefined', '   ']) {
      const res = await request.get(`${BASE_URL}/api/users/profile`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      expect(res.status(), `Bearer ${tok}`).toBe(401);
    }
  });

  test('P5-10: Chat start rejects invalid IDs and self-chat cleanly (400/404)', async ({ request }) => {
    const badIds = ['abc', -1, 0, user.userId].filter((v) => v !== undefined);
    for (const target of badIds) {
      const res = await request.post(`${BASE_URL}/api/chats/start`, {
        headers: user.headers,
        data: { receiver_id: target, user_id: target, event_id: 1 },
      });
      expect(res.status(), `target=${target}`).toBeLessThan(500);
      expect([400, 403, 404]).toContain(res.status());
    }
  });

  test('P5-11: Notification mark-read rejects invalid and missing IDs (400/404)', async ({ request }) => {
    for (const id of ['abc', '-1', '99999999']) {
      const res = await request.patch(`${BASE_URL}/api/notifications/${id}/read`, {
        headers: user.headers,
      });
      expect(res.status(), `notif/${id}`).toBeLessThan(500);
      expect([400, 404]).toContain(res.status());
    }
  });
});
