import { subMinutes } from "date-fns";
import JWT from "jsonwebtoken";
import type { Context } from "koa";
import { Minute } from "@shared/utils/time";
import { createContext } from "@server/context";
import env from "@server/env";
import { AuthenticationError, InviteRequiredError } from "@server/errors";
import { User } from "@server/models";
import type { Team } from "@server/models";
import { sequelize } from "@server/storage/database";
import Redis from "@server/storage/redis";
import { MutexLock } from "@server/utils/MutexLock";
import { assertCompanyEmail } from "@server/utils/companyAuth";
import { hash } from "@server/utils/crypto";

/**
 * The JWT type of a token that verifies an email address for a new account.
 */
export const EmailSignupTokenType = "email-signup";

/**
 * Creates a short-lived token that proves the holder received an email at the
 * given address. No account exists yet, so the token is signed with the
 * server secret rather than a user secret.
 *
 * @param ctx the request context, used to bind the token to the client IP.
 * @param team the workspace the account will be created in.
 * @param email the email address to verify.
 * @returns the signed token.
 */
export function getEmailSignupToken(
  ctx: Context,
  team: Team,
  email: string
): string {
  return JWT.sign(
    {
      type: EmailSignupTokenType,
      teamId: team.id,
      email: email.trim().toLowerCase(),
      ip: ctx.request.ip,
      createdAt: new Date().toISOString(),
    },
    env.SECRET_KEY
  );
}

/**
 * Verifies an email sign-up token and marks it as used. The token must be
 * unexpired, requested from the same IP and not used before.
 *
 * @param ctx the request context.
 * @param token the token from the email link.
 * @returns the verified email address and workspace id.
 * @throws AuthenticationError if the token is invalid, expired, from a
 * different IP or already used.
 */
export async function verifyEmailSignupToken(
  ctx: Context,
  token: string
): Promise<{ email: string; teamId: string }> {
  let payload: string | JWT.JwtPayload;
  try {
    payload = JWT.verify(token, env.SECRET_KEY);
  } catch (_err) {
    throw AuthenticationError("Invalid token");
  }

  if (
    typeof payload === "string" ||
    payload.type !== EmailSignupTokenType ||
    typeof payload.email !== "string" ||
    typeof payload.teamId !== "string" ||
    typeof payload.createdAt !== "string"
  ) {
    throw AuthenticationError("Invalid token");
  }

  if (new Date(payload.createdAt) < subMinutes(new Date(), 10)) {
    throw AuthenticationError("Expired token");
  }

  if (payload.ip !== ctx.request.ip) {
    throw AuthenticationError("Token mismatch");
  }

  // Atomically claim the token so concurrent requests cannot both redeem it.
  const claimed = await Redis.defaultClient.set(
    `auth:email-signup:${hash(token)}`,
    "1",
    "PX",
    Minute.ms * 10,
    "NX"
  );
  if (!claimed) {
    throw AuthenticationError("Token has already been used");
  }

  return { email: payload.email, teamId: payload.teamId };
}

/**
 * Returns the account for a verified company email address, creating it as a
 * member with the workspace default role if it does not exist yet. Only call
 * this after the address was verified with an email link or code.
 *
 * @param ctx the request context.
 * @param team the workspace to sign up to.
 * @param email the verified email address.
 * @returns the user, loaded with its team.
 * @throws DomainNotAllowedError if the domain is not allowed.
 * @throws InviteRequiredError if the workspace only allows invited users.
 */
export async function findOrCreateCompanyUser(
  ctx: Context,
  team: Team,
  email: string
): Promise<User> {
  const normalized = email.trim().toLowerCase();
  assertCompanyEmail(normalized);

  const userId = await MutexLock.using(
    `company-signup:${team.id}:${normalized}`,
    10 * 1000,
    async () => {
      const existing = await User.findOne({
        where: { teamId: team.id, email: normalized },
      });
      if (existing) {
        return existing.id;
      }

      if (team.inviteRequired) {
        throw InviteRequiredError();
      }

      const ip = ctx.request.ip;
      const user = await sequelize.transaction(async (transaction) =>
        User.createWithCtx(createContext({ ip, transaction }), {
          name: normalized.slice(0, normalized.lastIndexOf("@")),
          email: normalized,
          role: team.defaultUserRole,
          teamId: team.id,
          lastActiveAt: new Date(),
          lastActiveIp: ip,
        })
      );
      return user.id;
    }
  );

  return User.scope("withTeam").findByPk(userId, { rejectOnEmpty: true });
}
