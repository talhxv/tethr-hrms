import type { MigrationInterface, QueryRunner } from 'typeorm';

// Fits pre-hire onboarding to the onboarding workflow (n8n) as it runs today:
//   - the workflow needs the monthly salary in BOTH USD and PKR (its salary
//     sub-workflow and the letters read both), so the offer carries the
//     equivalent in the other currency and the case snapshots both;
//   - the workflow routes on its own client ids, so the settings map each
//     employer workspace to the id its "Switch - Client" nodes match.
// Additive and nullable; no foreign keys (non-negotiable #2).
export class OnboardingWorkflowFit1793740000000 implements MigrationInterface {
  name = 'OnboardingWorkflowFit1793740000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "equivalentMonthlySalary" numeric(14,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_cases" ADD COLUMN IF NOT EXISTS "monthlySalaryUsd" numeric(14,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_cases" ADD COLUMN IF NOT EXISTS "monthlySalaryPkr" numeric(14,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_automation_settings" ADD COLUMN IF NOT EXISTS "clientKeys" jsonb NOT NULL DEFAULT '{}'`,
    );
    await queryRunner.query(
      `ALTER TABLE "onboarding_automation_settings" ADD COLUMN IF NOT EXISTS "employeeIdSeries" jsonb NOT NULL DEFAULT '{}'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "onboarding_automation_settings" DROP COLUMN IF EXISTS "employeeIdSeries"`);
    await queryRunner.query(`ALTER TABLE "onboarding_automation_settings" DROP COLUMN IF EXISTS "clientKeys"`);
    await queryRunner.query(`ALTER TABLE "onboarding_cases" DROP COLUMN IF EXISTS "monthlySalaryPkr"`);
    await queryRunner.query(`ALTER TABLE "onboarding_cases" DROP COLUMN IF EXISTS "monthlySalaryUsd"`);
    await queryRunner.query(`ALTER TABLE "offers" DROP COLUMN IF EXISTS "equivalentMonthlySalary"`);
  }
}
