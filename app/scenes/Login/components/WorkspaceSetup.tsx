import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import ButtonLarge from "~/components/ButtonLarge";
import ChangeLanguage from "~/components/ChangeLanguage";
import Flex from "~/components/Flex";
import Heading from "~/components/Heading";
import Input from "~/components/Input";
import Text from "~/components/Text";
import env from "~/env";
import { client } from "~/utils/ApiClient";
import { detectLanguage } from "~/utils/language";
import { BackButton } from "./BackButton";
import { Background } from "./Background";
import { Centered } from "./Centered";
import { Form } from "~/components/primitives/Form";

interface Props {
  onBack?: () => void;
  /** Called in company sign-in mode once the admin sign-in email was sent. */
  onEmailSuccess?: (email: string) => void;
}

const WorkspaceSetup = ({ onBack, onEmailSuccess }: Props) => {
  const { t } = useTranslation();
  const [isSubmitting, setSubmitting] = React.useState(false);
  const allowedDomains: string[] | undefined = env.ALLOWED_EMAIL_DOMAINS;
  const isCompanyMode = !!allowedDomains?.length;

  // In company sign-in mode the admin is not signed in straight away. The
  // form is sent with JavaScript and a sign-in email is sent instead.
  const handleSubmit = React.useCallback(
    async (event: React.SyntheticEvent<HTMLFormElement>) => {
      if (!isCompanyMode || !allowedDomains) {
        return;
      }
      event.preventDefault();

      const data = new FormData(event.currentTarget);
      const getField = (name: string) => {
        const value = data.get(name);
        return typeof value === "string" ? value : "";
      };
      const userEmail = getField("userEmail").trim().toLowerCase();
      const emailDomain = userEmail.split("@").pop() ?? "";

      if (!allowedDomains.includes(emailDomain)) {
        toast.error(
          t("Only {{ domains }} email addresses can be used.", {
            domains: allowedDomains.map((domain) => `@${domain}`).join(", "),
          })
        );
        return;
      }

      setSubmitting(true);
      try {
        await client.post("/installation.create", {
          teamName: getField("teamName"),
          userName: getField("userName"),
          userEmail,
        });
        onEmailSuccess?.(userEmail);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setSubmitting(false);
      }
    },
    [isCompanyMode, allowedDomains, onEmailSuccess, t]
  );

  return (
    <Background>
      <BackButton onBack={onBack} />
      <ChangeLanguage locale={detectLanguage()} />
      <Centered
        as={Form}
        action="/api/installation.create"
        method="POST"
        onSubmit={handleSubmit}
        gap={12}
      >
        <StyledHeading centered>{t("Create workspace")}</StyledHeading>
        <Content>
          {t(
            "Set up your workspace by providing a name and details for admin login. You can change these later."
          )}
        </Content>
        <Inputs column gap={12}>
          <Input
            name="teamName"
            type="text"
            label={t("Workspace name")}
            placeholder="Acme, Inc."
            required
            autoFocus
            flex
          />
          <Input
            name="userName"
            type="text"
            label={t("Admin name")}
            required
            flex
          />
          <Input
            name="userEmail"
            type="email"
            label={t("Admin email")}
            required
            flex
          />
        </Inputs>
        <ButtonLarge type="submit" disabled={isSubmitting} fullwidth>
          {t("Continue")} →
        </ButtonLarge>
      </Centered>
    </Background>
  );
};

const Inputs = styled(Flex)`
  width: 100%;
  text-align: left;
`;

const StyledHeading = styled(Heading)`
  margin: 0;
`;

const Content = styled(Text)`
  color: ${s("textSecondary")};
  text-align: center;
  margin-top: -8px;
`;

export default WorkspaceSetup;
