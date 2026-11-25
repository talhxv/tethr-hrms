import type { MigrationInterface, QueryRunner } from 'typeorm';

// Pre-hire onboarding: the per-offer onboarding case (in the employer's
// workspace), the n8n document-step runs, and the per-workspace webhook
// settings. Three new, additive tables owned by modules/onboarding; no foreign
// keys (non-negotiable #2). The 'preHire' role is created on demand per
// workspace, so no role data changes here.
export class PreHireOnboarding1793730000000 implements MigrationInterface {
  name = 'PreHireOnboarding1793730000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "onboarding_cases" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "organizationId" uuid NOT NULL, "offerId" uuid NOT NULL, "applicationId" uuid NOT NULL, "hiringOrganizationId" uuid NOT NULL, "issuedByUserId" uuid NOT NULL, "userId" uuid, "employeeId" uuid, "candidateName" character varying(200) NOT NULL, "personalEmail" character varying(320) NOT NULL, "jobTitle" character varying(200) NOT NULL, "employerName" character varying(200) NOT NULL, "annualSalary" numeric(14,2) NOT NULL, "salaryCurrency" character varying(3) NOT NULL, "startDate" date NOT NULL, "probationDays" integer, "noticePeriodDays" integer, "employmentBasis" character varying(16) NOT NULL DEFAULT 'fullTime', "partTimeStartDate" date, "partTimeEndDate" date, "status" character varying(16) NOT NULL DEFAULT 'invited', "inviteNonce" character varying(64) NOT NULL, "inviteExpiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "firstSignedInAt" TIMESTAMP WITH TIME ZONE, "respondedAt" TIMESTAMP WITH TIME ZONE, "responseName" character varying(200), "hireIssue" text, "formSubmittedAt" TIMESTAMP WITH TIME ZONE, "formSubmissionId" uuid, "formLinkSlug" character varying(64), "formLinkExpiresAt" TIMESTAMP WITH TIME ZONE, "contractSignedAt" TIMESTAMP WITH TIME ZONE, "contractSignedName" character varying(200), "activatedAt" TIMESTAMP WITH TIME ZONE, "deactivatedAt" TIMESTAMP WITH TIME ZONE, "deactivationReason" character varying(300), "offerLetterUrl" text, "contractUrl" text, "ndaUrl" text, "salaryLetterUrl" text, "documentsFolderUrl" text, CONSTRAINT "PK_onboarding_cases" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_onboarding_cases_org" ON "onboarding_cases" ("organizationId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_onboarding_cases_org_offer" ON "onboarding_cases" ("organizationId", "offerId")`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "onboarding_automation_runs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "organizationId" uuid NOT NULL, "caseId" uuid NOT NULL, "step" character varying(24) NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'queued', "triggeredByUserId" uuid, "deliveredAt" TIMESTAMP WITH TIME ZONE, "completedAt" TIMESTAMP WITH TIME ZONE, "responseStatus" integer, "documentUrl" text, "message" text, CONSTRAINT "PK_onboarding_automation_runs" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_onboarding_automation_runs_org" ON "onboarding_automation_runs" ("organizationId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_onboarding_automation_runs_org_case_created" ON "onboarding_automation_runs" ("organizationId", "caseId", "createdAt")`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "onboarding_automation_settings" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "organizationId" uuid NOT NULL, "webhookUrl" text, "enabled" boolean NOT NULL DEFAULT false, "updatedByUserId" uuid, CONSTRAINT "PK_onboarding_automation_settings" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_onboarding_automation_settings_org" ON "onboarding_automation_settings" ("organizationId")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_onboarding_automation_settings_org_unique" ON "onboarding_automation_settings" ("organizationId")`,
    );

    // The basis an offer is made on (picks the letter templates), and a
    // part-time engagement's window.
    await queryRunner.query(
      `ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "employmentBasis" character varying(16) NOT NULL DEFAULT 'fullTime'`,
    );
    await queryRunner.query(`ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "partTimeStartDate" date`);
    await queryRunner.query(`ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "partTimeEndDate" date`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "offers" DROP COLUMN IF EXISTS "partTimeEndDate"`);
    await queryRunner.query(`ALTER TABLE "offers" DROP COLUMN IF EXISTS "partTimeStartDate"`);
    await queryRunner.query(`ALTER TABLE "offers" DROP COLUMN IF EXISTS "employmentBasis"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "onboarding_automation_settings"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "onboarding_automation_runs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "onboarding_cases"`);
  }
}
