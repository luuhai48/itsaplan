import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { app, authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { addUser, createAgentUser } from '#modules/god/__tests__/helpers';

// An account an OIDC sign-in creates takes the provider's `preferred_username` as its
// handle when the username rules allow it and nobody has it. Anything else falls back to
// a handle derived from the address, and the sign-in still succeeds.
let preferredUsername: unknown;

function startProvider() {
  return Bun.serve({
    port: 0,
    fetch(req) {
      const { origin, pathname } = new URL(req.url);
      switch (pathname) {
        case '/.well-known/openid-configuration':
          return Response.json({
            issuer: origin,
            authorization_endpoint: `${origin}/authorize`,
            token_endpoint: `${origin}/token`,
            userinfo_endpoint: `${origin}/userinfo`,
          });
        case '/token':
          return Response.json({ access_token: 'token', token_type: 'Bearer', expires_in: 3600 });
        case '/userinfo':
          return Response.json({
            sub: 'idp-duong',
            email: 'duong160419900@example.com',
            email_verified: true,
            name: 'Duong',
            preferred_username: preferredUsername,
          });
        default:
          return new Response('Not found', { status: 404 });
      }
    },
  });
}

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

// The better-auth endpoints are not modelled by Eden Treaty, so they are driven through
// the app handler. Returns the username of the account the round trip signed in.
async function signInWithProvider(): Promise<string | null> {
  const start = await app.handle(
    new Request('http://localhost/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'oidc', callbackURL: '/' }),
    }),
  );
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get('state') ?? '';
  const callback = await app.handle(
    new Request(`http://localhost/api/auth/oauth2/callback/oidc?code=code-1&state=${state}`, {
      headers: { cookie: cookiesOf(start) },
    }),
  );
  const me = await authedApi(cookiesOf(callback)).me.get();
  return me.data?.authenticated ? me.data.user.username : null;
}

describe('OIDC sign-up username', () => {
  let provider: ReturnType<typeof Bun.serve>;

  beforeEach(async () => {
    await resetDb();
    provider = startProvider();
    const god = authedApi((await signUpTestUser({ name: 'Root' })).cookie);
    const oidc = await god.god['oidc-settings'].put({
      discoveryUrl: `http://localhost:${provider.port}/.well-known/openid-configuration?run=${crypto.randomUUID()}`,
      clientId: 'itsaplan',
      clientSecret: 'client-secret',
      label: 'Test IdP',
      enabled: true,
    });
    expect(oidc.status).toBe(200);
  });

  afterEach(async () => {
    await provider.stop(true);
  });

  it("takes the provider's preferred_username, lowercased", async () => {
    preferredUsername = 'DuongNV';

    expect(await signInWithProvider()).toBe('duongnv');
  });

  it('derives the username from the address when the claim is invalid', async () => {
    preferredUsername = 'dương-nv';

    expect(await signInWithProvider()).toBe('duong160419900');
  });

  it('derives the username when another account has the claimed one', async () => {
    await addUser({ email: 'duongnv@example.com' });
    preferredUsername = 'duongnv';

    expect(await signInWithProvider()).toBe('duong160419900');
  });

  it('derives the username when an agent answers to the claimed one', async () => {
    const owner = await addUser({ email: 'owner@example.com' });
    const project = await createProject(owner.api, { name: 'Ops', key: 'OPS' });
    await createAgentUser(owner, project.data!.key);
    preferredUsername = 'webhook';

    expect(await signInWithProvider()).toBe('duong160419900');
  });
});
