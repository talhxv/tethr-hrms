import type { MigrationInterface, QueryRunner } from 'typeorm';

// Leave goes to the employee's manager: each request records who it was routed
// to when it was made, and whether the decision came from that manager or from
// HR stepping in. Every role a manager can sign in with gets the permission to
// see and decide their direct reports' leave.
export class LeaveManagerApproval1793830000000 implements MigrationInterface {
  name = 'LeaveManagerApproval1793830000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "approverEmployeeId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "decidedAs" varchar(16)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_leave_requests_approver" ON "leave_requests" ("organizationId", "approverEmployeeId", "status")`,
    );
    // Roles are tenant data seeded once, so the grant is added to the existing
    // roles here, as SYSTEM_ROLES grants it to new ones.
    await queryRunner.query(`UPDATE "roles" SET "permissions" = "permissions" || '["leave:reports:manage"]'::jsonb
      WHERE "key" IN ('tethrAdmin', 'tethrHr', 'tethrFinance', 'clientAdmin', 'clientMember', 'employee')
        AND NOT "permissions" @> '["leave:reports:manage"]'::jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "roles" SET "permissions" = "permissions" - 'leave:reports:manage'`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_leave_requests_approver"`);
    await queryRunner.query(`ALTER TABLE "leave_requests" DROP COLUMN IF EXISTS "decidedAs"`);
    await queryRunner.query(`ALTER TABLE "leave_requests" DROP COLUMN IF EXISTS "approverEmployeeId"`);
  }
}
