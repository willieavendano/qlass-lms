import assert from "node:assert/strict";
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

const BASIC = "openid email profile";
const CLASSROOM = [
  "courses.readonly", "rosters.readonly", "coursework.students.readonly",
  "announcements.readonly", "topics.readonly", "student-submissions.students.readonly",
].map((scope) => "https://www.googleapis.com/auth/classroom." + scope);
const FULL = [BASIC, ...CLASSROOM].join(" ");

/** A loopback Google and GitHub. An authorization code is just the profile,
 *  with any token response fields under `tokens`. */
export async function mockOAuth() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const idToken = (claims) => {
    const now = Math.floor(Date.now() / 1000);
    const body = b64({ alg: "RS256", kid: "test" }) + "." + b64({
      iss: "https://accounts.google.com", aud: "google-test", iat: now, exp: now + 300, ...claims,
    });
    return body + "." + createSign("RSA-SHA256").update(body).sign(privateKey, "base64url");
  };
  const mock = {};
  const service = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const profile = () => JSON.parse(new URLSearchParams(body).get("code"));
    const routes = {
      "/.well-known/openid-configuration": () => ({
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/authorize",
        token_endpoint: "https://accounts.google.com/token",
        jwks_uri: "https://accounts.google.com/jwks",
      }),
      "/jwks": () => ({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", use: "sig", alg: "RS256" }] }),
      "/token": async () => {
        // Refreshing a stored grant: this Google has always revoked it.
        if (new URLSearchParams(body).get("grant_type") === "refresh_token") {
          await mock.beforeRefusing?.();
          res.statusCode = 400;
          return { error: "invalid_grant" };
        }
        const { tokens, ...claims } = profile();
        return {
          access_token: randomUUID(), refresh_token: randomUUID(), scope: BASIC,
          token_type: "Bearer", expires_in: 300, id_token: idToken(claims), ...tokens,
        };
      },
      "/login/oauth/access_token": () => ({ access_token: b64(profile()), token_type: "bearer" }),
      "/user": () => JSON.parse(Buffer.from(req.headers.authorization.split(" ")[1], "base64url")),
    };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(await routes[req.url]()));
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  return Object.assign(mock, {
    stop: () => service.close(),
    env: {
      NODE_OPTIONS: "--require " + JSON.stringify(fileURLToPath(new URL("oauth-redirect.cjs", import.meta.url))),
      OAUTH_MOCK_ORIGIN: "http://127.0.0.1:" + service.address().port,
      GOOGLE_CLIENT_ID: "google-test", GOOGLE_CLIENT_SECRET: "test",
      GITHUB_ID: "github-test", GITHUB_SECRET: "test",
    },
  });
}

/** A cookie jar driving the real NextAuth endpoints. */
function client(origin) {
  const jar = new Map();
  const send = async (path, form, headers) => {
    const res = await fetch(origin + "/api" + path, {
      method: form ? "POST" : "GET", redirect: "manual",
      headers: { cookie: [...jar].map((pair) => pair.join("=")).join("; "), ...headers },
      body: form && new URLSearchParams(form),
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
      if (value) jar.set(name, value); else jar.delete(name);
    }
    return res;
  };
  const start = async (path, form) => {
    const { csrfToken } = await (await send("/auth/csrf")).json();
    return new URL((await send(path, { ...form, csrfToken })).headers.get("location"));
  };
  const error = (res) => new URL(res.headers.get("location"), origin).searchParams.get("error");
  return {
    // 401: the server refused the cookie. 307: no cookie, sent to sign in.
    status: async () => (await send("/notifications")).status,
    get: async (path) => (await send(path)).json(),
    copyTo: (other) => jar.forEach((value, name) => other.jar.set(name, value)),
    jar,
    begin: (path) => start(path),
    password: async (email, password) => (await start("/auth/callback/credentials", { email, password })).searchParams.get("error"),
    // `connect` starts the way the Classroom import screen does.
    oauth: async (provider, profile, { connect = false, beforeReturn, returnTo = provider } = {}) => {
      const authorize = await start("/auth/signin/" + provider + (connect ? "?" + new URLSearchParams({ scope: FULL }) : ""));
      await beforeReturn?.();
      const query = new URLSearchParams({ code: JSON.stringify(profile), state: authorize.searchParams.get("state") });
      return error(await send("/auth/callback/" + returnTo + "?" + query));
    },
  };
}

export async function checkOAuthLinking({ db, origin, userIds, oauth }) {
  const password = randomUUID();
  const address = () => randomUUID() + "@example.invalid";
  const google = (email, extra) => ({ sub: randomUUID(), name: "Owner", email, email_verified: true, ...extra });
  const github = (email) => ({ id: randomUUID(), login: "test", email });
  const find = async (email) => {
    const user = await db.user.findUnique({ where: { email }, include: { accounts: true, aiSetting: true, notifications: true, memberships: true } });
    if (user) userIds.push(user.id);
    return user;
  };
  const link = (userId, provider, providerAccountId, data) =>
    db.account.create({ data: { userId, type: "oauth", provider, providerAccountId, ...data } });
  const connect = { connect: true };
  const register = async (email, systemRole = "STUDENT") => {
    const res = await fetch(origin + "/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": randomUUID() },
      body: JSON.stringify({ name: "First", email, password }),
    });
    assert.equal(res.status, 201);
    await db.user.update({ where: { email }, data: { systemRole } });
    const browser = client(origin);
    assert.equal(await browser.password(email, password), null);
    assert.equal(await browser.status(), 200);
    return browser;
  };
  // Hold the account's row while `start` runs into it, apply `change`, let go.
  const whileLocked = (userId, start, change) => db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const result = start();
    for (let i = 0; i < 50; i++) {
      const [{ waiting }] = await tx.$queryRaw`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting) break;
      await delay(50);
    }
    await change(tx);
    return { result };
  }, { timeout: 15000 });
  // Provider pages are fulfilled by the tests; no other host can be resolved.
  const launch = () => chromium.launch({
    channel: "chrome", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  const failures = [];
  const check = async (name, run) => {
    await run().catch((e) => failures.push(name + ": " + e.message));
  };

  await check("handover", async () => {
    const email = address();
    const earlier = await register(email, "TEACHER");
    assert.equal(await earlier.oauth("google", google(address()), connect), null);
    await link((await find(email)).id, "github", randomUUID());
    const before = await find(email);
    assert.equal(before.accounts.length, 2);
    assert.ok(before.passwordHash, "connecting a different address keeps the password");
    await db.userAiSetting.create({ data: { userId: before.id, provider: "openai", apiKeyEnc: "test" } });

    const owner = client(origin);
    const identity = google(email);
    assert.equal(await owner.oauth("google", identity), null);
    assert.equal(await owner.status(), 200);
    // Try every way back in before asserting, so one failure can't hide another.
    const retry = client(origin);
    const relink = client(origin);
    earlier.copyTo(relink);
    const seen = { session: await earlier.status(), password: await retry.password(email, password), signedIn: await retry.status() };
    const another = address();
    await relink.oauth("google", google(another), connect);
    await find(another); // register its new user for cleanup
    const after = await find(email);
    assert.deepEqual(seen, { session: 401, password: "CredentialsSignin", signedIn: 307 });
    assert.equal(after.id, before.id);
    assert.equal(after.passwordHash, null);
    assert.ok(after.emailVerified);
    assert.equal(after.aiSetting, null);
    assert.deepEqual(after.accounts.map((a) => a.providerAccountId), [identity.sub], "a revoked session cannot link");

    const { notifications } = await owner.get("/notifications");
    assert.equal(notifications.length, 2, "one for the connection, one for the handover");
    assert.match(notifications[0].body, /password/);
    const [audit, ...rest] = await db.accountChange.findMany({ where: { targetId: before.id } });
    assert.equal(rest.length, 0);
    assert.equal(audit.actorId, before.id);
    assert.doesNotMatch(JSON.stringify(audit), /example\.invalid/);

    const returning = client(origin);
    assert.equal(await returning.oauth("google", identity), null);
    assert.equal(await returning.status(), 200);
    assert.equal(await owner.status(), 200, "signing in again does not end other sessions");
    assert.equal((await find(email)).notifications.length, 2, "the notice is sent once");
  });

  await check("connecting the same address while signed in", async () => {
    const email = address();
    const browser = await register(email, "TEACHER");
    const elsewhere = client(origin);
    await elsewhere.password(email, password);
    assert.equal(await browser.oauth("google", google(email), connect), null);
    assert.equal(await browser.status(), 200);
    assert.equal(await elsewhere.status(), 401);
    const user = await find(email);
    assert.equal(user.passwordHash, null);
    assert.equal(user.notifications.length, 1);
  });

  await check("simultaneous first sign-ins hand over once", async () => {
    for (let i = 0; i < 5; i++) {
      const email = address();
      await register(email);
      const identity = google(email);
      const browsers = [client(origin), client(origin)];
      const errors = await Promise.all(browsers.map((b) => b.oauth("google", identity)));
      assert.deepEqual(errors, [null, null]);
      assert.deepEqual(await Promise.all(browsers.map((b) => b.status())), [200, 200]);
      const user = await find(email);
      assert.equal(user.accounts.length, 1);
      assert.equal(user.notifications.length, 1);
      assert.equal(await db.accountChange.count({ where: { targetId: user.id } }), 1);
    }
  });

  await check("refuse a sign-in whose linked identity was removed", async () => {
    const email = address();
    const other = github(address());
    await register(email);
    const { id } = await find(email);
    await link(id, "github", other.id);
    const browser = client(origin);
    const { result } = await whileLocked(id, () => browser.oauth("github", other), async (tx) => {
      await tx.account.deleteMany({ where: { userId: id } });
      await tx.user.update({ where: { id }, data: { emailVerified: new Date() } });
    });
    assert.equal(await result, "Callback");
    assert.equal(await browser.status(), 307);
  });

  await check("refuse a link from a session that is no longer current", async () => {
    const email = address();
    const browser = await register(email, "TEACHER");
    const { id } = await find(email);
    const { result } = await whileLocked(id, () => browser.oauth("google", google(address()), connect), (tx) =>
      tx.user.update({ where: { id }, data: { emailVerified: new Date() } }));
    assert.equal(await result, "Callback");
    assert.equal(await browser.status(), 401);
    assert.equal((await find(email)).accounts.length, 0);
  });

  await check("an identity linked before this rule is handed over on return", async () => {
    const email = address();
    const earlier = await register(email);
    const { id } = await find(email);
    const identity = google(email);
    await link(id, "google", identity.sub);
    await link(id, "github", randomUUID());
    const owner = client(origin);
    assert.equal(await owner.oauth("google", identity), null);
    assert.equal(await owner.status(), 200);
    assert.equal(await earlier.status(), 401);
    const user = await find(email);
    assert.equal(user.passwordHash, null);
    assert.ok(user.emailVerified);
    assert.deepEqual(user.accounts.map((a) => a.providerAccountId), [identity.sub]);
    assert.equal(user.notifications.length, 1);
  });

  await check("Classroom access survives later sign-ins", async () => {
    const email = address();
    const browser = client(origin);
    const identity = google(email);
    const signIn = async (tokens) => {
      assert.equal(await browser.oauth("google", { ...identity, tokens }), null);
      const [account, ...rest] = (await find(email)).accounts;
      assert.equal(rest.length, 0);
      return account;
    };
    await signIn();
    const connected = await signIn({ scope: FULL, refresh_token: "connected" });
    assert.equal(connected.scope, FULL);
    assert.equal(connected.refresh_token, "connected");
    assert.deepEqual(await signIn(), connected, "a basic sign-in keeps the wider grant");
    const renewed = await signIn({ scope: FULL, access_token: "renewed", refresh_token: null });
    assert.equal(renewed.access_token, "renewed");
    assert.equal(renewed.refresh_token, "connected");
  });

  await check("handover of a separate Classroom identity", async () => {
    const email = address();
    const browser = await register(email, "TEACHER");
    await browser.oauth("google", google(address(), { tokens: { scope: FULL } }), connect);
    const owner = client(origin);
    assert.equal(await owner.oauth("google", google(email)), null);
    const user = await find(email);
    assert.equal(user.accounts.length, 1);
    assert.ok(user.notifications.some((n) => /connect .*Classroom again/i.test(n.body)));
  });

  await check("only connecting Classroom links to the signed-in account", async () => {
    const attempts = {
      "a student": ["STUDENT", "google", connect],
      "a plain sign-in": ["TEACHER", "google", {}],
      "GitHub": ["TEACHER", "github", {}],
      "GitHub with the connect scopes": ["TEACHER", "github", connect],
    };
    const linked = [];
    for (const [name, [role, provider, options]] of Object.entries(attempts)) {
      const [email, another] = [address(), address()];
      const browser = await register(email, role);
      await browser.oauth(provider, provider === "google" ? google(another) : github(another), options);
      if ((await find(email)).accounts.length || !(await find(another))) linked.push(name);
    }
    assert.deepEqual(linked, []);
  });

  await check("a connection belongs to one attempt and one person", async () => {
    const [email, colleague, another, third] = [address(), address(), address(), address()];
    const browser = await register(email, "TEACHER");
    // An abandoned connection does not carry over to the next sign-in.
    await browser.begin("/auth/signin/google?" + new URLSearchParams({ scope: FULL }));
    await browser.oauth("google", google(another));
    assert.equal((await find(email)).accounts.length, 0);
    assert.ok(await find(another));

    // It is for Google only, even when another provider answers the attempt.
    const viaGithub = address();
    await (await register(viaGithub, "TEACHER")).oauth("google", github(address()), { connect: true, returnTo: "github" });
    assert.equal((await find(viaGithub)).accounts.length, 0);

    const other = await register(colleague, "TEACHER");
    const start = await register(address(), "TEACHER");
    await start.oauth("google", google(third), {
      connect: true,
      beforeReturn: () => start.jar.set("next-auth.session-token", other.jar.get("next-auth.session-token")),
    });
    assert.equal((await find(colleague)).accounts.length, 0);
    assert.ok(await find(third));
  });

  await check("a session that appears during sign-in is not linked", async () => {
    const [email, another] = [address(), address()];
    const earlier = await register(email);
    const visitor = client(origin);
    assert.equal(await visitor.oauth("google", google(another), { beforeReturn: () => earlier.copyTo(visitor) }), null);
    assert.equal((await find(email)).accounts.length, 0);
    assert.equal((await visitor.get("/auth/session")).user.id, (await find(another)).id);
  });

  await check("AI settings are saved only from a current session", async () => {
    const email = address();
    const browser = await register(email);
    const save = () => fetch(origin + "/api/settings/ai", {
      method: "PUT",
      headers: { "Content-Type": "application/json", cookie: "next-auth.session-token=" + browser.jar.get("next-auth.session-token") },
      body: JSON.stringify({ provider: "openai-compatible", baseUrl: "https://ai.example.invalid/v1" }),
    }).then((res) => res.status);
    assert.equal(await save(), 200);
    const { id } = await find(email);
    await db.userAiSetting.delete({ where: { userId: id } });
    const { result } = await whileLocked(id, save, (tx) =>
      tx.user.update({ where: { id }, data: { emailVerified: new Date() } }));
    assert.equal(await result, 401);
    assert.equal((await find(email)).aiSetting, null);
  });

  await check("a revoked Classroom grant can be replaced", async () => {
    const email = address();
    const browser = await register(email, "TEACHER");
    const { id } = await find(email);
    const identity = google(address());
    await link(id, "google", identity.sub, {
      access_token: "old", refresh_token: "old", expires_at: 1, scope: FULL + " https://www.googleapis.com/auth/drive.readonly",
    });
    assert.deepEqual(await browser.get("/import/classroom"), { reason: "not_connected" });
    assert.equal(await browser.oauth("google", { ...identity, tokens: { scope: FULL, refresh_token: "new" } }, connect), null);
    const [account] = (await find(email)).accounts;
    assert.equal(account.scope, FULL);
    assert.equal(account.refresh_token, "new");
  });

  await check("a Classroom grant renewed meanwhile is kept", async () => {
    const email = address();
    const browser = await register(email, "TEACHER");
    const { id } = await find(email);
    const { id: accountId } = await link(id, "google", randomUUID(), {
      access_token: "old", refresh_token: "old", expires_at: 1, scope: FULL,
    });
    oauth.beforeRefusing = () => db.account.update({ where: { id: accountId }, data: { access_token: "new", refresh_token: "new" } });
    try {
      assert.ok((await browser.get("/import/classroom")).error);
    } finally {
      delete oauth.beforeRefusing;
    }
    const [account] = (await find(email)).accounts;
    assert.equal(account.refresh_token, "new");
    assert.equal(account.access_token, "new");
    assert.equal(account.scope, FULL);
  });

  await check("an expired Classroom grant that cannot be refreshed can be replaced", async () => {
    const email = address();
    const browser = await register(email, "TEACHER");
    const { id } = await find(email);
    const identity = google(address());
    await link(id, "google", identity.sub, {
      access_token: "old", expires_at: 1, scope: FULL + " https://www.googleapis.com/auth/drive.readonly",
    });
    assert.deepEqual(await browser.get("/import/classroom"), { reason: "not_connected" });
    await browser.oauth("google", { ...identity, tokens: { scope: FULL, refresh_token: "new" } }, connect);
    const [account] = (await find(email)).accounts;
    assert.equal(account.refresh_token, "new");
    assert.equal(account.scope, FULL);
  });

  await check("connecting another address notifies the owner", async () => {
    const [email, another] = [address(), address()];
    const browser = await register(email, "TEACHER");
    assert.equal(await browser.oauth("google", google(another), connect), null);
    const { notifications } = await find(email);
    assert.equal(notifications.length, 1);
    assert.ok(notifications[0].body.includes(another));
  });

  await check("a Google-only user keeps their AI settings", async () => {
    const email = address();
    const { id } = await db.user.create({ data: { email } });
    const identity = google(email);
    await link(id, "google", identity.sub);
    await db.userAiSetting.create({ data: { userId: id, provider: "openai", apiKeyEnc: "test" } });
    assert.equal(await client(origin).oauth("google", identity), null);
    const user = await find(email);
    assert.ok(user.emailVerified);
    assert.ok(user.aiSetting);
    assert.equal(user.notifications.length, 0);
  });

  await check("roster placeholder", async () => {
    const email = address();
    const teacher = await db.user.create({ data: { email: address() } });
    userIds.push(teacher.id);
    const created = await db.user.create({ data: { email } });
    const course = await db.class.create({ data: {
      name: "Roster", joinCode: randomUUID(), ownerId: teacher.id, memberships: { create: { userId: created.id, role: "STUDENT" } },
    } });
    try {
      const browser = client(origin);
      assert.equal(await browser.oauth("google", google(email)), null);
      assert.equal(await browser.status(), 200);
      const user = await find(email);
      assert.equal(user.id, created.id);
      assert.equal(user.memberships.length, 1);
      assert.equal(user.notifications.length, 0);
      assert.ok(user.emailVerified);
    } finally {
      await db.class.delete({ where: { id: course.id } });
    }
  });

  await check("new Google user", async () => {
    const email = address();
    const browser = client(origin);
    assert.equal(await browser.oauth("google", google(email)), null);
    assert.equal(await browser.status(), 200);
    const user = await find(email);
    assert.ok(user.emailVerified);
    assert.equal(user.notifications.length, 0);
  });

  await check("unverified Google address", async () => {
    const email = address();
    await register(email);
    for (const claim of [false, undefined, "false"]) {
      const browser = client(origin);
      assert.equal(await browser.oauth("google", google(email, { email_verified: claim })), "AccessDenied");
      assert.equal(await browser.status(), 307);
    }
    const user = await find(email);
    assert.equal(user.accounts.length, 0);
    assert.ok(user.passwordHash);
    const unknown = address();
    await client(origin).oauth("google", google(unknown, { email_verified: false }));
    assert.equal(await find(unknown), null);
  });

  await check("GitHub with an existing address", async () => {
    const email = address();
    await register(email);
    const browser = client(origin);
    assert.equal(await browser.oauth("github", github(email)), "OAuthAccountNotLinked");
    assert.equal(await browser.status(), 307);
    assert.equal((await find(email)).accounts.length, 0);
  });

  await check("suspended account", async () => {
    const email = address();
    const session = await register(email, "TEACHER");
    await db.user.update({ where: { email }, data: { suspended: true } });
    const browser = client(origin);
    assert.equal(await browser.oauth("google", google(email)), "AccessDenied");
    assert.equal(await browser.status(), 307);
    assert.equal(await session.status(), 401);
    // The refused cookie is ignored: another address becomes its own new user.
    const another = address();
    await session.oauth("google", google(another), connect);
    const user = await find(email);
    const separate = await find(another);
    assert.equal((await session.get("/auth/session")).user.id, separate.id);
    assert.notEqual(separate.id, user.id);
    assert.equal(separate.systemRole, "STUDENT");
    assert.equal(user.accounts.length, 0, "a suspended session cannot link");
    assert.ok(user.passwordHash);
    assert.equal(user.emailVerified, null);
  });

  await check("login page signs in the visitor, not whoever was signed in", async () => {
    const browser = await launch();
    const wrong = [];
    const visit = async (name, { csrf, signout, restore }) => {
      const [first, second] = [address(), address()];
      const earlier = await register(first);
      const placeholder = await db.user.create({ data: { email: second } });
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const cookie = { name: "next-auth.session-token", value: earlier.jar.get("next-auth.session-token"), url: origin };
        await context.addCookies([cookie]);
        if (csrf) await page.route("**/api/auth/csrf", csrf, { times: 1 });
        if (signout) await page.route("**/api/auth/signout", signout, { times: 1 });
        await page.route("https://accounts.google.com/**", async (route) => {
          // A session response that was still on its way sets its cookie last.
          if (restore) await context.addCookies([cookie]);
          const asked = new URL(route.request().url()).searchParams;
          const query = new URLSearchParams({ code: JSON.stringify(google(second)), state: asked.get("state") });
          return route.fulfill({
            contentType: "text/html",
            body: "<script>location = " + JSON.stringify(asked.get("redirect_uri") + "?" + query) + "</script>",
          });
        });
        await page.goto(origin + "/login");
        await page.getByRole("button", { name: "Continue with Google" }).click();
        await page.waitForURL(origin + "/dashboard");
        const { user } = await page.evaluate(() => fetch("/api/auth/session").then((r) => r.json()));
        const linked = (await find(first)).accounts.length;
        if (linked || user.id !== placeholder.id) wrong.push(name);
      } catch (e) {
        wrong.push(name + ": " + e.message);
      } finally {
        await find(first);
        await find(second);
        await context.close();
      }
    };
    const failed = (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    try {
      await Promise.all([
        visit("signed out normally", {}),
        visit("CSRF request answers 500", { csrf: failed }),
        visit("CSRF request fails", { csrf: (route) => route.abort() }),
        visit("sign-out answers 500", { signout: failed }),
        visit("late session response", { restore: true }),
      ]);
    } finally {
      await browser.close();
    }
    assert.deepEqual(wrong, []);
  });

  await check("login page", async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      await page.goto(origin + "/login?error=AccessDenied");
      await page.getByRole("alert").filter({ hasText: /sign-in was refused/i }).waitFor();
      await page.getByText(/password or another linked sign-in/).waitFor();
      await page.route("https://accounts.google.com/**", (route) => route.fulfill({ body: "Google" }));
      await page.getByRole("button", { name: "Continue with Google" }).click();
      await page.waitForURL("https://accounts.google.com/**");
    } finally {
      await browser.close();
    }
  });

  assert.deepEqual(failures, []);
}
