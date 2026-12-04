import { faker } from "@faker-js/faker";
import SigninEmail from "@server/emails/templates/SigninEmail";
import WelcomeEmail from "@server/emails/templates/WelcomeEmail";
import env from "@server/env";
import { AuthenticationProvider, Event, User } from "@server/models";
import {
  buildInvite,
  buildUser,
  buildGuestUser,
  buildTeam,
  buildSubdomain,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

describe("email", () => {
  it("should fail with status 400 bad request if email is invalid", async () => {
    const res = await server.post("/auth/email", {
      body: { email: "invalid" },
    });
    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(body.message).toEqual("email: Invalid email address");
  });

  it("should require email param", async () => {
    const res = await server.post("/auth/email", {
      body: {},
    });
    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(body.error).toEqual("validation_error");
    expect(body.ok).toEqual(false);
  });

  it("should respond with redirect location when user is SSO enabled", async () => {
    const spy = vi.spyOn(WelcomeEmail.prototype, "schedule");
    const subdomain = buildSubdomain();
    const team = await buildTeam({ subdomain });
    const user = await buildUser({ teamId: team.id });
    const res = await server.post("/auth/email", {
      body: {
        email: user.email,
      },
      headers: {
        host: `${subdomain}.outline.dev`,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.redirect).toMatch("slack");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("should respond with success and email to be sent when user has SSO but disabled", async () => {
    const spy = vi.spyOn(SigninEmail.prototype, "schedule");
    const subdomain = buildSubdomain();
    const team = await buildTeam({ subdomain });
    const user = await buildUser({ teamId: team.id });

    // Disable all the auth providers
    await AuthenticationProvider.update(
      {
        enabled: false,
      },
      {
        where: {
          teamId: team.id,
          enabled: true,
        },
      }
    );

    const res = await server.post("/auth/email", {
      body: {
        email: user.email,
      },
      headers: {
        host: `${subdomain}.outline.dev`,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.success).toEqual(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("should not send email when user is on another subdomain but respond with success", async () => {
    const user = await buildUser();
    const spy = vi.spyOn(WelcomeEmail.prototype, "schedule");
    const subdomain = buildSubdomain();
    await buildTeam({ subdomain });
    const res = await server.post("/auth/email", {
      body: {
        email: user.email,
      },
      headers: {
        host: `${subdomain}.outline.dev`,
      },
    });

    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.success).toEqual(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("should respond with success and email to be sent when user is not SSO enabled", async () => {
    const spy = vi.spyOn(SigninEmail.prototype, "schedule");
    const subdomain = buildSubdomain();
    const team = await buildTeam({ subdomain });
    const user = await buildGuestUser({
      teamId: team.id,
    });
    const res = await server.post("/auth/email", {
      body: {
        email: user.email,
      },
      headers: {
        host: `${subdomain}.outline.dev`,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.success).toEqual(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("should respond with success regardless of whether successful to prevent crawling email logins", async () => {
    const spy = vi.spyOn(WelcomeEmail.prototype, "schedule");
    const subdomain = buildSubdomain();
    await buildTeam({ subdomain });
    const res = await server.post("/auth/email", {
      body: {
        email: "user@example.com",
      },
      headers: {
        host: `${subdomain}.outline.dev`,
      },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.success).toEqual(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  describe("with multiple users matching email", () => {
    it("should default to current subdomain with SSO", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const email = "sso-user@example.org";
      const subdomain = buildSubdomain();
      const team = await buildTeam({
        subdomain,
      });
      await buildGuestUser({
        email,
      });
      await buildUser({
        email,
        teamId: team.id,
      });
      const res = await server.post("/auth/email", {
        body: {
          email,
        },
        headers: {
          host: `${subdomain}.outline.dev`,
        },
      });
      const body = await res.json();
      expect(res.status).toEqual(200);
      expect(body.redirect).toMatch("slack");
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should default to current subdomain with guest email", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const email = "guest-user@example.org";
      const subdomain = buildSubdomain();
      const team = await buildTeam({
        subdomain,
      });
      await buildUser({
        email,
      });
      await buildGuestUser({
        email,
        teamId: team.id,
      });
      const res = await server.post("/auth/email", {
        body: {
          email,
        },
        headers: {
          host: `${subdomain}.outline.dev`,
        },
      });
      const body = await res.json();
      expect(res.status).toEqual(200);
      expect(body.success).toEqual(true);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should default to custom domain with SSO", async () => {
      const spy = vi.spyOn(WelcomeEmail.prototype, "schedule");
      const email = "sso-user-2@example.org";
      const domain = faker.internet.domainName();
      const team = await buildTeam({
        domain,
      });
      await buildGuestUser({
        email,
      });
      await buildUser({
        email,
        teamId: team.id,
      });
      const res = await server.post("/auth/email", {
        body: {
          email,
        },
        headers: {
          host: domain,
        },
      });
      const body = await res.json();
      expect(res.status).toEqual(200);
      expect(body.redirect).toMatch("slack");
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should default to custom domain with guest email", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const email = "guest-user-2@example.org";
      const domain = faker.internet.domainName();
      const team = await buildTeam({
        domain,
      });
      await buildUser({
        email,
      });
      await buildGuestUser({
        email,
        teamId: team.id,
      });
      const res = await server.post("/auth/email", {
        body: {
          email,
        },
        headers: {
          host: domain,
        },
      });
      const body = await res.json();
      expect(res.status).toEqual(200);
      expect(body.success).toEqual(true);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe("email.callback", () => {
    /**
     * Completes an email sign-in using a verification code.
     *
     * @param user the user signing in.
     * @param subdomain the subdomain of the user's team.
     * @param cookie an optional cookie header to send with the request.
     * @returns the response of the callback.
     */
    async function signIn(user: User, subdomain: string, cookie?: string) {
      const code = await user.getEmailVerificationCode();
      const params = new URLSearchParams({
        code,
        email: user.email!,
        follow: "true",
      });
      return server.get(`/auth/email.callback?${params}`, {
        redirect: "manual",
        headers: {
          host: `${subdomain}.outline.dev`,
          ...(cookie ? { cookie } : {}),
        },
      });
    }

    it("should record invite_accepted when an invited user first signs in", async () => {
      const spy = vi.spyOn(WelcomeEmail.prototype, "schedule");
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain });
      const invite = await buildInvite({ teamId: team.id });

      await signIn(invite, subdomain);

      const event = await Event.findLatest({
        name: "users.invite_accepted",
        userId: invite.id,
      });
      expect(event?.teamId).toEqual(team.id);
      expect(event?.actorId).toEqual(invite.id);

      // Sent by UserCreatedProcessor in response to the event.
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should not attribute invite_accepted to the user of an existing session", async () => {
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain });
      const invite = await buildInvite({ teamId: team.id });
      const sessionUser = await buildUser();

      await signIn(
        invite,
        subdomain,
        `accessToken=${sessionUser.getSessionToken()}`
      );

      const event = await Event.findLatest({
        name: "users.invite_accepted",
        userId: invite.id,
      });
      expect(event?.teamId).toEqual(team.id);
      expect(event?.actorId).toEqual(invite.id);
    });

    it("should not accept an invite when the team is suspended", async () => {
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain, suspendedAt: new Date() });
      const invite = await buildInvite({ teamId: team.id });

      const res = await signIn(invite, subdomain);

      expect(res.status).toEqual(302);
      expect(res.headers.get("location")).toContain("notice=user-suspended");

      const event = await Event.findLatest({
        name: "users.invite_accepted",
        userId: invite.id,
      });
      expect(event).toBeNull();

      await invite.reload();
      expect(invite.isInvited).toEqual(true);
    });

    it("should not record invite_accepted for an active user", async () => {
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain });
      const user = await buildUser({ teamId: team.id });

      await signIn(user, subdomain);

      const signin = await Event.findLatest({
        name: "users.signin",
        userId: user.id,
      });
      expect(signin).not.toBeNull();

      const event = await Event.findLatest({
        name: "users.invite_accepted",
        userId: user.id,
      });
      expect(event).toBeNull();
    });
  });

  describe("company sign-in mode", () => {
    const originalDomains = env.ALLOWED_EMAIL_DOMAINS;
    const originalDays = env.SESSION_DURATION_DAYS;

    beforeEach(() => {
      env.ALLOWED_EMAIL_DOMAINS = ["company.test"];
      env.SESSION_DURATION_DAYS = 30;
    });

    afterEach(() => {
      env.ALLOWED_EMAIL_DOMAINS = originalDomains;
      env.SESSION_DURATION_DAYS = originalDays;
    });

    /**
     * Returns the props of the most recently scheduled sign-in email.
     *
     * @param spy the spy on SigninEmail.prototype.schedule.
     * @returns the props passed to the email.
     */
    function lastEmailProps(spy: { mock: { contexts: unknown[] } }) {
      const context = spy.mock.contexts[spy.mock.contexts.length - 1] as {
        props: { to: string; token?: string; verificationCode?: string };
      };
      return context.props;
    }

    /**
     * Requests a sign-in email for an address.
     *
     * @param email the email address.
     * @param subdomain the subdomain of the team.
     * @param preferOTP whether to request a code instead of a link.
     * @returns the response.
     */
    function requestEmail(email: string, subdomain: string, preferOTP = false) {
      return server.post("/auth/email", {
        body: { email, preferOTP },
        headers: { host: `${subdomain}.outline.dev` },
      });
    }

    /**
     * Opens a sign-in link or submits a code.
     *
     * @param params the callback parameters.
     * @param subdomain the subdomain of the team.
     * @returns the response.
     */
    function callback(params: Record<string, string>, subdomain: string) {
      const query = new URLSearchParams({ ...params, follow: "true" });
      return server.get(`/auth/email.callback?${query}`, {
        redirect: "manual",
        headers: { host: `${subdomain}.outline.dev` },
      });
    }

    /**
     * Finds the user with an email address in a team.
     *
     * @param teamId the team id.
     * @param email the email address.
     * @returns the user, if any.
     */
    function findUser(teamId: string, email: string) {
      return User.findOne({ where: { teamId, email } });
    }

    it("should reject addresses outside the allowed domains", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const subdomain = buildSubdomain();
      await buildTeam({ subdomain });

      const res = await requestEmail("someone@gmail.com", subdomain);

      expect(res.status).toEqual(403);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it("should sign up a new address only after the link is clicked", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain });
      const email =
        `${faker.string.alphanumeric(10)}@company.test`.toLowerCase();

      const res = await requestEmail(email, subdomain);
      expect(res.status).toEqual(200);
      expect(spy).toHaveBeenCalledTimes(1);
      const props = lastEmailProps(spy);
      expect(props.to).toEqual(email);
      expect(props.token).toBeTruthy();

      // No account exists until the address is verified.
      expect(await findUser(team.id, email)).toBeNull();

      const signin = await callback({ token: props.token! }, subdomain);
      expect(signin.status).toEqual(302);

      const user = await findUser(team.id, email);
      expect(user).not.toBeNull();
      expect(user!.role).toEqual(team.defaultUserRole);

      // The test server is cloud hosted, so the session cookie is set when the
      // transfer token in the redirect is exchanged.
      const location = new URL(signin.headers.get("location")!);
      expect(location.pathname).toEqual("/auth/redirect");
      const session = await server.get(
        `${location.pathname}${location.search}`,
        {
          redirect: "manual",
          headers: { host: location.host },
        }
      );
      const cookie = session.headers.get("set-cookie") ?? "";
      const match = cookie.match(/accessToken=[^;]+;[^,]*expires=([^;]+)/i);
      expect(match).not.toBeNull();
      const expires = new Date(match![1]).getTime();
      const days = (expires - Date.now()) / (24 * 60 * 60 * 1000);
      expect(days).toBeGreaterThan(29);
      expect(days).toBeLessThanOrEqual(30);
      spy.mockRestore();
    });

    it("should not accept a sign-up link twice", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain });
      const email =
        `${faker.string.alphanumeric(10)}@company.test`.toLowerCase();

      await requestEmail(email, subdomain);
      const { token } = lastEmailProps(spy);

      await callback({ token: token! }, subdomain);
      const second = await callback({ token: token! }, subdomain);

      expect(second.headers.get("location")).toContain("notice=auth-error");
      expect(await User.count({ where: { teamId: team.id, email } })).toEqual(
        1
      );
      spy.mockRestore();
    });

    it("should sign up a new address with a code", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain });
      const email =
        `${faker.string.alphanumeric(10)}@company.test`.toLowerCase();

      await requestEmail(email, subdomain, true);
      const { verificationCode } = lastEmailProps(spy);
      expect(verificationCode).toHaveLength(6);
      expect(await findUser(team.id, email)).toBeNull();

      const wrong = await callback({ email, code: "000000" }, subdomain);
      expect(wrong.headers.get("location")).toContain("notice=invalid-code");
      expect(await findUser(team.id, email)).toBeNull();

      const res = await callback({ email, code: verificationCode! }, subdomain);
      expect(res.status).toEqual(302);
      expect(await findUser(team.id, email)).not.toBeNull();
      spy.mockRestore();
    });

    it("should not send a sign-up email when invites are required", async () => {
      const spy = vi.spyOn(SigninEmail.prototype, "schedule");
      const subdomain = buildSubdomain();
      const team = await buildTeam({ subdomain, inviteRequired: true });
      const email =
        `${faker.string.alphanumeric(10)}@company.test`.toLowerCase();

      const res = await requestEmail(email, subdomain);

      expect(res.status).toEqual(200);
      expect(spy).not.toHaveBeenCalled();
      expect(await findUser(team.id, email)).toBeNull();
      spy.mockRestore();
    });
  });
});
