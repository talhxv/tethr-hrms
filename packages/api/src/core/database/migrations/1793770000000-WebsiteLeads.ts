import type { MigrationInterface, QueryRunner } from 'typeorm';

// "Book a call" leads from tethrhq.com, which were stored in Notion before.
export class WebsiteLeads1793770000000 implements MigrationInterface {
  name = 'WebsiteLeads1793770000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "website_leads" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "organizationId" uuid NOT NULL,
      "name" character varying(120) NOT NULL,
      "title" character varying(120) NOT NULL,
      "company" character varying(160) NOT NULL,
      "email" character varying(254) NOT NULL,
      "challenge" character varying(160) NOT NULL,
      "headcount" character varying(40) NOT NULL,
      "timeline" character varying(40) NOT NULL,
      "status" character varying(20) NOT NULL,
      "notes" text,
      "callStartsAt" TIMESTAMP WITH TIME ZONE,
      "callEndsAt" TIMESTAMP WITH TIME ZONE,
      "meetingLink" character varying(500),
      "calendarEventId" character varying(200),
      CONSTRAINT "PK_website_leads" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_website_leads_organizationId" ON "website_leads" ("organizationId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_website_leads_organizationId_createdAt" ON "website_leads" ("organizationId", "createdAt")`,
    );
    // Roles are tenant data seeded once, so the new permissions are added to the
    // existing admin and HR roles here, as SYSTEM_ROLES grants them. Only roles
    // held in the Tethr workspace can use them (the platform operator check).
    await queryRunner.query(`UPDATE "roles" SET "permissions" = "permissions" || '["lead:read","lead:manage"]'::jsonb
      WHERE "key" IN ('tethrAdmin', 'tethrHr') AND NOT "permissions" @> '["lead:read"]'::jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "roles" SET "permissions" = ("permissions" - 'lead:read') - 'lead:manage'`,
    );
    await queryRunner.query(`DROP TABLE "website_leads"`);
  }
}
