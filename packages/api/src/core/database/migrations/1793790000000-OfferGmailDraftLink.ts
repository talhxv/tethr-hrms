import type { MigrationInterface, QueryRunner } from 'typeorm';

// Keep the Gmail draft link separately from the generated offer-letter file so
// HR can open, review and send the actual email draft from the candidate panel.
export class OfferGmailDraftLink1793790000000 implements MigrationInterface {
  name = 'OfferGmailDraftLink1793790000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "onboarding_cases" ADD COLUMN IF NOT EXISTS "offerDraftUrl" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "onboarding_cases" DROP COLUMN IF EXISTS "offerDraftUrl"`);
  }
}
