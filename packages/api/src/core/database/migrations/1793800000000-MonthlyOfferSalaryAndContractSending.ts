import type { MigrationInterface, QueryRunner } from 'typeorm';

// Offers are now made as a MONTHLY salary, the figure the onboarding letters
// print; they used to be annual. Existing offers are restated per month, and
// the onboarding case's snapshot follows (it takes the monthly figure HR
// confirmed for the letters when there is one).
//
// The contract also stops going straight to the candidate's portal: HR
// reviews it, emails it, then marks it sent (contractSentAt), which is what
// lets the candidate sign. Contracts already in a portal count as sent.
export class MonthlyOfferSalaryAndContractSending1793800000000 implements MigrationInterface {
  name = 'MonthlyOfferSalaryAndContractSending1793800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "offers" SET "baseSalary" = round("baseSalary" / 12, 2)`);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'onboarding_cases'
            AND column_name = 'annualSalary'
        ) THEN
          ALTER TABLE "onboarding_cases" RENAME COLUMN "annualSalary" TO "monthlySalary";
          UPDATE "onboarding_cases" SET "monthlySalary" = CASE
            WHEN upper("salaryCurrency") = 'USD' AND "monthlySalaryUsd" > 0 THEN "monthlySalaryUsd"
            WHEN upper("salaryCurrency") = 'PKR' AND "monthlySalaryPkr" > 0 THEN "monthlySalaryPkr"
            ELSE round("monthlySalary" / 12, 2)
          END;
        END IF;
      END $$;
    `);

    await queryRunner.query(
      `ALTER TABLE "onboarding_cases" ADD COLUMN IF NOT EXISTS "contractSentAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `UPDATE "onboarding_cases" SET "contractSentAt" = "updatedAt" WHERE "contractUrl" IS NOT NULL AND "contractSentAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "onboarding_cases" DROP COLUMN IF EXISTS "contractSentAt"`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'onboarding_cases'
            AND column_name = 'monthlySalary'
        ) THEN
          ALTER TABLE "onboarding_cases" RENAME COLUMN "monthlySalary" TO "annualSalary";
          UPDATE "onboarding_cases" SET "annualSalary" = round("annualSalary" * 12, 2);
        END IF;
      END $$;
    `);
    await queryRunner.query(`UPDATE "offers" SET "baseSalary" = round("baseSalary" * 12, 2)`);
  }
}
