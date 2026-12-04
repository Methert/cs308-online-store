// Profile update: PATCH /api/auth/me (profile page, requirement 14)
const request = require('supertest');
const { createTestApp, validRegistration } = require('./helpers/testApp');

// Registers a customer and returns the app with that customer's token.
async function setup() {
  const ctx = createTestApp();
  const res = await request(ctx.app).post('/api/auth/register').send(validRegistration());
  return { ...ctx, auth: `Bearer ${res.body.data.token}`, userId: res.body.data.user.id };
}

function patchMe(app, auth, body) {
  return request(app).patch('/api/auth/me').set('Authorization', auth).send(body);
}

describe('PATCH /api/auth/me', () => {
  test('changes the name and home address and returns the profile', async () => {
    const { app, auth } = await setup();

    const res = await patchMe(app, auth, {
      name: 'Ash K.',
      homeAddress: 'Pallet Town, Route 2, No: 7',
    });

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      name: 'Ash K.',
      email: 'ash@pokeshop.test',
      taxId: '12345678901',
      homeAddress: 'Pallet Town, Route 2, No: 7',
      role: 'customer',
    });
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
  });

  test('the change is saved: GET /me shows it afterwards', async () => {
    const { app, auth } = await setup();

    await patchMe(app, auth, { taxId: '9876543210' });
    const me = await request(app).get('/api/auth/me').set('Authorization', auth);

    expect(me.body.data.user.taxId).toBe('9876543210');
  });

  test('a new email is trimmed and lowercased, and the old token still works', async () => {
    const { app, auth } = await setup();

    const res = await patchMe(app, auth, { email: '  Ash.New@PokeShop.test ' });
    const me = await request(app).get('/api/auth/me').set('Authorization', auth);

    expect(res.body.data.user.email).toBe('ash.new@pokeshop.test');
    expect(me.status).toBe(200);
  });

  test('the user can log in with the new email', async () => {
    const { app, auth } = await setup();

    await patchMe(app, auth, { email: 'ash.new@pokeshop.test' });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ash.new@pokeshop.test', password: 'Pikachu123' });

    expect(login.status).toBe(200);
  });

  test("another user's email gives 409", async () => {
    const { app, auth } = await setup();
    await request(app)
      .post('/api/auth/register')
      .send(validRegistration({ email: 'misty@pokeshop.test' }));

    const res = await patchMe(app, auth, { email: 'misty@pokeshop.test' });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Email is already registered' });
  });

  test('sending your own email again is fine', async () => {
    const { app, auth } = await setup();

    const res = await patchMe(app, auth, { email: 'ash@pokeshop.test', name: 'Ash' });

    expect(res.status).toBe(200);
  });

  test('the role cannot be changed here', async () => {
    const { app, auth, userRepository, userId } = await setup();

    const res = await patchMe(app, auth, { role: 'sales_manager' });

    // "role" is dropped like on registration, so nothing is left to update.
    expect(res.status).toBe(400);
    expect(userRepository.users.find((u) => u.id === userId).role).toBe('customer');
  });

  test('the password is not changed here', async () => {
    const { app, auth } = await setup();

    await patchMe(app, auth, { name: 'Ash', password: 'NewPassword1' });
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ash@pokeshop.test', password: 'Pikachu123' });

    expect(login.status).toBe(200);
  });

  test('an empty body gives 400', async () => {
    const { app, auth } = await setup();

    const res = await patchMe(app, auth, {});

    expect(res.status).toBe(400);
    expect(res.body.details[0].message).toBe(
      'Send at least one of name, email, taxId or homeAddress',
    );
  });

  test.each([
    ['name', 'A'],
    ['email', 'not-an-email'],
    ['taxId', '123'],
    ['taxId', 'abcdefghij'],
    ['homeAddress', 'abc'],
    ['homeAddress', 'x'.repeat(501)],
  ])('uses the registration rules: %s = %p gives 400', async (field, value) => {
    const { app, auth } = await setup();

    const res = await patchMe(app, auth, { [field]: value });

    expect(res.status).toBe(400);
    expect(res.body.details.map((d) => d.field)).toContain(field);
  });

  test('needs a login', async () => {
    const { app } = await setup();

    const res = await request(app).patch('/api/auth/me').send({ name: 'Ash' });

    expect(res.status).toBe(401);
  });

  test('a token of a deleted account gives 401', async () => {
    const { app, bearerFor } = await setup();

    const res = await patchMe(app, bearerFor('customer', 999), { name: 'Ghost' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'User no longer exists' });
  });
});
