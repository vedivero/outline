import Router from "@koa/router";
import { Client, UserRole } from "@shared/types";
import { toError } from "@shared/utils/error";
import teamCreator from "@server/commands/teamCreator";
import SigninEmail from "@server/emails/templates/SigninEmail";
import { ValidationError } from "@server/errors";
import Logger from "@server/logging/Logger";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { Team, User } from "@server/models";
import type { APIContext } from "@server/types";
import { afterCommit } from "@server/storage/transaction";
import { signIn } from "@server/utils/authentication";
import { assertCompanyEmail, isCompanyMode } from "@server/utils/companyAuth";
import { getVersion, getVersionInfo } from "@server/utils/getInstallationInfo";
import * as T from "./schema";

// Note: This entire router is only mounted in self-hosted installations.
const router = new Router();

router.post(
  "installation.create",
  validate(T.InstallationCreateSchema),
  transaction(),
  async (ctx: APIContext<T.InstallationCreateSchemaReq>) => {
    const { teamName, userName, userEmail } = ctx.input.body;
    const { transaction } = ctx.state;

    // Check that this can only be called when there are no existing teams
    const existingTeamCount = await Team.count({ transaction });
    if (existingTeamCount > 0) {
      throw ValidationError("Installation already has existing teams");
    }

    // In company sign-in mode the admin must use an allowed domain.
    assertCompanyEmail(userEmail);

    const team = await teamCreator(ctx, {
      name: teamName,
      subdomain: teamName,
      authenticationProviders: [],
    });

    const user = await User.createWithCtx(ctx, {
      name: userName,
      email: userEmail,
      teamId: team.id,
      role: UserRole.Admin,
    });

    // In company sign-in mode the admin is not signed in straight away, a
    // sign-in link is sent so that the email address is verified first.
    if (isCompanyMode()) {
      const email = new SigninEmail({
        to: userEmail,
        language: user.language,
        token: user.getEmailSigninToken(ctx),
        teamUrl: team.url,
        client: Client.Web,
      });

      await afterCommit(transaction, async () => {
        try {
          await email.schedule();
        } catch (err) {
          Logger.error(
            "Failed to schedule installation sign-in email",
            toError(err)
          );
        }
      });

      ctx.body = {
        success: true,
      };
      return;
    }

    await signIn(ctx, "email", {
      user,
      team,
      isNewTeam: true,
      isNewUser: true,
      client: Client.Web,
    });
  }
);

router.post("installation.info", auth(), async (ctx: APIContext) => {
  const currentVersion = getVersion();
  const { latestVersion, versionsBehind } =
    await getVersionInfo(currentVersion);

  ctx.body = {
    data: {
      version: currentVersion,
      latestVersion,
      versionsBehind,
    },
    policies: [],
  };
});

export default router;
