// Permission strings follow '<resource>:<action>'. Roles are granted sets of
// these, and roles live in tenant-scoped data (config-as-data, non-negotiable
// #5) — never hard-coded role checks in business logic.
export const PERMISSIONS = {
  employeeRead: 'employee:read',
  employeeWrite: 'employee:write',
  employeeSensitiveRead: 'employee:sensitive:read',
  employeeSelfRead: 'employee:self:read',
  employeeSelfWrite: 'employee:self:write',
  assignmentWrite: 'assignment:write',
  organizationManage: 'organization:manage',
  positionManage: 'position:manage',
  userManage: 'user:manage',
  roleManage: 'role:manage',
  clientManage: 'client:manage',
  // Cross-workspace operator scope: only ever granted to Tethr-side roles, and
  // only honoured when the caller's organization is kind 'tethr' (both checks
  // live in PlatformScopeService — the permission alone is not sufficient).
  platformReadAll: 'platform:read-all',
  hiringRequestRead: 'hiring-request:read',
  hiringRequestWrite: 'hiring-request:write',
  hiringRequestManage: 'hiring-request:manage',
  // The candidate pool is Tethr-only data (client visibility is the narrow
  // shortlist projection, never a general read).
  candidateRead: 'candidate:read',
  candidateManage: 'candidate:manage',
  // Deleting a candidate removes their records and undoes an unused hire, so it
  // is its own grant rather than part of managing candidates.
  candidateDelete: 'candidate:delete',
  // Shortlists cross the portal line deliberately: the client reads only the
  // entries presented to them and records their verdict.
  shortlistRead: 'shortlist:read',
  shortlistDecide: 'shortlist:decide',
  formManage: 'form:manage',
  // Website sales leads are Tethr-only data (PlatformScopeService also checks
  // the caller is in the Tethr workspace).
  leadRead: 'lead:read',
  leadManage: 'lead:manage',
  assessmentRead: 'assessment:read',
  assessmentWrite: 'assessment:write',
  documentRead: 'document:read',
  documentManage: 'document:manage',
  compensationRead: 'compensation:read',
  compensationOwnRead: 'compensation:own:read',
  compensationWrite: 'compensation:write',
  bonusManage: 'bonus:manage',
  leaveOwnRead: 'leave:own:read',
  leaveTeamRead: 'leave:team:read',
  leaveOwnWrite: 'leave:own:write',
  leaveApprove: 'leave:approve',
  // Decide and see leave for the people who report to you. Held by every role
  // a manager can sign in with; the data check keeps it to direct reports.
  leaveReportsManage: 'leave:reports:manage',
  attendanceOwnRead: 'attendance:own:read',
  attendanceOwnWrite: 'attendance:own:write',
  attendanceTeamRead: 'attendance:team:read',
  attendanceApprove: 'attendance:approve',
  holidayRead: 'holiday:read',
  announcementRead: 'announcement:read',
  announcementWrite: 'announcement:write',
  feedbackRead: 'feedback:read',
  feedbackWrite: 'feedback:write',
  feedbackManage: 'feedback:manage',
  payrollRead: 'payroll:read',
  payrollWrite: 'payroll:write',
  payrollFinalize: 'payroll:finalize',
  payslipRead: 'payslip:read',
  payslipOwnRead: 'payslip:own:read',
  billingRead: 'billing:read',
  billingWrite: 'billing:write',
  billingOwnRead: 'billing:own:read',
  // Employee expense claims: employees file their own; approvers decide; finance
  // pays (directly or by scheduling a payroll adjustment) and can pass billable
  // lines through to the client's expenses invoice.
  expenseRead: 'expense:read',
  expenseWrite: 'expense:write',
  expenseApprove: 'expense:approve',
  expensePay: 'expense:pay',
  expenseOwnRead: 'expense:own:read',
  expenseOwnWrite: 'expense:own:write',
  // IT assets: Tethr ops register stock and allocate it; clients can see the
  // kit their people hold.
  assetRead: 'asset:read',
  assetWrite: 'asset:write',
  // Hardware requests: employees raise their own and confirm receipt; clients
  // raise for their team and approve their people's requests; fulfilment is
  // assetWrite (Tethr ops).
  hardwareRequestRead: 'hardware-request:read',
  hardwareRequestWrite: 'hardware-request:write',
  hardwareRequestApprove: 'hardware-request:approve',
  hardwareRequestOwnRead: 'hardware-request:own:read',
  hardwareRequestOwnWrite: 'hardware-request:own:write',
  // A pre-hire's own onboarding case: their offer, form and contract — and
  // nothing else in the workspace.
  onboardingSelf: 'onboarding:self',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS = Object.values(PERMISSIONS) as Permission[];
