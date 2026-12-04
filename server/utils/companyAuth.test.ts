import { addDays, addMonths } from "date-fns";
import env from "@server/env";
import {
  assertCompanyEmail,
  getSessionExpiry,
  isAllowedAuthProvider,
  isCompanyEmail,
  isCompanyMode,
} from "./companyAuth";

describe("companyAuth", () => {
  const originalDomains = env.ALLOWED_EMAIL_DOMAINS;
  const originalDays = env.SESSION_DURATION_DAYS;

  afterEach(() => {
    env.ALLOWED_EMAIL_DOMAINS = originalDomains;
    env.SESSION_DURATION_DAYS = originalDays;
  });

  describe("when ALLOWED_EMAIL_DOMAINS is not set", () => {
    beforeEach(() => {
      env.ALLOWED_EMAIL_DOMAINS = undefined;
    });

    it("should not be in company mode", () => {
      expect(isCompanyMode()).toBe(false);
    });

    it("should allow every email address and provider", () => {
      expect(isCompanyEmail("someone@gmail.com")).toBe(true);
      expect(() => assertCompanyEmail("someone@gmail.com")).not.toThrow();
      expect(isAllowedAuthProvider("google")).toBe(true);
    });

    it("should treat an empty list as not set", () => {
      env.ALLOWED_EMAIL_DOMAINS = [];
      expect(isCompanyMode()).toBe(false);
    });
  });

  describe("when ALLOWED_EMAIL_DOMAINS is set", () => {
    beforeEach(() => {
      env.ALLOWED_EMAIL_DOMAINS = ["company.test", "company.example"];
    });

    it("should be in company mode", () => {
      expect(isCompanyMode()).toBe(true);
    });

    it("should allow addresses in the allowed domains", () => {
      expect(isCompanyEmail("someone@company.test")).toBe(true);
      expect(isCompanyEmail(" Someone@COMPANY.example ")).toBe(true);
    });

    it("should reject other domains and lookalikes", () => {
      expect(isCompanyEmail("someone@gmail.com")).toBe(false);
      expect(isCompanyEmail("someone@sub.company.test")).toBe(false);
      expect(isCompanyEmail("someone@company.test.evil.com")).toBe(false);
      expect(isCompanyEmail("company.test@gmail.com")).toBe(false);
      expect(isCompanyEmail("not-an-email")).toBe(false);
      expect(() => assertCompanyEmail("someone@gmail.com")).toThrow();
    });

    it("should only allow email and passkeys providers", () => {
      expect(isAllowedAuthProvider("email")).toBe(true);
      expect(isAllowedAuthProvider("passkeys")).toBe(true);
      expect(isAllowedAuthProvider("google")).toBe(false);
      expect(isAllowedAuthProvider("oidc")).toBe(false);
    });
  });

  describe("getSessionExpiry", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");

    it("should default to three months", () => {
      env.SESSION_DURATION_DAYS = undefined;
      expect(getSessionExpiry(now)).toEqual(addMonths(now, 3));
    });

    it("should use SESSION_DURATION_DAYS when set", () => {
      env.SESSION_DURATION_DAYS = 30;
      expect(getSessionExpiry(now)).toEqual(addDays(now, 30));
    });
  });
});
