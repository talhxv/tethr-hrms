# Tethr HRMS: AI briefing pack

**As of:** Wednesday 30 December 2026 (first written 7 Dec; this file is updated as the HRMS changes)
**Current version in production:** 1.10.0 (released 28–30 December 2026; API and web app checked live on 30 Dec)
**Status: active again.** Development was paused from 16 Dec and resumed on 28 Dec. Production keeps running for Tethr's own HR. What is left open is in §5, and §9 says where to pick up.
**Live app:** https://app.tethrhq.com · **API:** https://api.tethrhq.com
**Code:** https://github.com/talhxv/tethr-hrms (branch `main`)
**Trackers:** Linear, the launch Google Sheet and the QA sheet were all updated on 30 Dec 2026 to match this file

### What changed since the last update (16 → 30 Dec)
- **1.10.0 is live (30 Dec, TET-341): managers approve leave.** A leave request goes to the employee's manager, the person they report to in their current role. It goes to HR when there is no manager or the manager has no login. HR logs leave, keeps the balances, and can step in; the request then shows "HR stepped in". Requests waiting over 3 days are flagged, and nothing escalates automatically. Managers see their team's days left. Requests and decisions post to Slack #hrms-leaves-triage (`SLACK_LEAVE_WEBHOOK_URL`), never with the reason. Leave emails are written but off until production email (TET-300).
- **Also in 1.10.0:** job postings show applicant counts, the Shortlists page explains who a round goes to ("Send to client"), and two leave display bugs are fixed (QA-010, QA-011).
- **Managers don't receive requests yet.** None of the 14 managers in production has a login linked to their employee record, so every request still goes to HR until those are linked.
- **The old API copy struck again** (TET-310). 50 seconds after the 30 Dec migration added two leave columns, it tried 54 times to remove them. The safeguard rolled every attempt back, and nothing was lost. **Keep the safeguard**; see §2.
- **Next:** leave part 2, an HR balances page for every employee plus a read-only view for client admins (TET-342).

### Earlier: 9 → 16 Dec
- **Three releases shipped and are live:** 1.7.0 (9 Dec, monthly offers and contract review, TET-313), 1.8.0 (10 Dec, portal link in the first offer email, TET-314) and 1.9.0 (11–15 Dec, TET-315). 1.9.0 adds Delete candidate, **Make inactive** for employees who leave (employees are never deleted), an application status dropdown, Bank Al Habib questions that show only what applies, a new-look application page, single-currency offers, and the QA-009 fix.
- **Pre-hire onboarding works end to end in production** (TET-312, Done). On 11 Dec a Tethr hire came through the application form, got their offer and contract from n8n, signed, and became an active employee (TE-TET-0008). All 4 automation runs since 9 Dec succeeded.
- **The old API copy behind the 7 Dec incident seems to still exist** (TET-310). From 15 Dec it tried 11 times to remove a column a migration had just added. The safeguard rolled every attempt back, and nothing was lost. **Keep the safeguard**; see §2.
- **QA-009** (Delete candidate failed with a payroll error) was fixed and released in 1.9.0.
- **The HRMS was parked** from 16 Dec (resumed 28 Dec).

### Earlier: 8 → 9 Dec
- **First live onboarding run through the real n8n workflow** (TET-312). The offer step, the n8n callback with the Gmail draft and letter, Mark sent, the candidate's acceptance in the portal, the automatic employee record (TE-TET-0008) and the onboarding form all worked. The contract step got no reply from n8n yet; the automations team is finishing that branch. See §5c.
- **A local API on production was found and stopped.** An old copy of the API on the maintainer's laptop was connected to the production database. It picked up background events and dropped an onboarding request. It's the leading suspect for the 7 Dec incident (TET-310). See §2.
- **Test hiring data cleared.** At HR's request, the 3 test candidates and their applications, offers and onboarding records were removed after a backup.
- **New bug QA-008** (TET-311, High, open): closing an onboarding leaves its offer active, so a new offer can't be made for that candidate.

### Earlier: 7 → 8 Dec
- **Production incident, fixed.** Create offer failed (QA-007). An old copy of the API was removing offer fields from the live database. The fields were restored and protected, and the API now refuses to start in production with automatic schema changes switched on. Follow-ups are in TET-310; see §2.
- **Release 1.6.2** (TET-309): the offer fix above, the production safeguard, and a roomier Employees list.
- **Onboarding automation is set up in production.** Each employer's workflow client key and employee ID series is filled in; until 8 Dec this was empty, so no run could have succeeded. A full end-to-end test passed 28/28 on a throwaway copy. A live run through the real n8n workflow is next. See §5c.
- **Job applications from the website still go to Notion.** The HRMS careers feed has no live roles yet, and there is no fallback or HR alert for HRMS applications. See §5c.

---

## 0. How to use this file (read first, AI)

You are being given this file as the starting context for work on the **Tethr HRMS**. Tethr's own HR software runs the company's staff and the staff it places with client companies. Treat the file as a snapshot. Each section says where its information came from, so you can check the live source before you act on it.

Rules for working from this file:

1. **The live trackers win over this file.** Where this file and a tracker disagree, the tracker is newer. The tracker list is in §7.
2. **Never use real employee names** in drafts, mockups, examples or test data. Use placeholders such as Alex Morgan, Sam Lee or Jordan Park.
3. **No personal data leaves the company systems.** That covers national ID (CNIC), salary, bank details and health details. This file contains none, and nothing you produce should either.
4. **Write for management in plain language.** Upper management reads the trackers. Avoid code jargon in anything meant for them.
5. **Plan before building.** For any new feature, the team expects a plan to be reviewed first. Don't treat a request for a plan as approval to build.

---

## 1. What the HRMS is

A multi-workspace HR system that Tethr uses for:

- **Tethr's own staff**, in the Tethr workspace.
- **Staff Tethr places with clients.** Each client has its own workspace. The current clients are **PwrTech** and **SynAck**.

There are three kinds of user experience:

| Portal | Who uses it | What they do |
|---|---|---|
| **Tethr portal** | Tethr admins, HR, Finance | Run every workspace: people, leave, attendance, hiring, pay, clients, settings |
| **Client portal** | Client admins and members | See their placed staff, raise hiring requests, see invoices and costs |
| **Employee app** (phone-first) | Every employee | Check in and out, request leave, see payslips, holidays, news, profile, give feedback |

**Roles that exist today:** Tethr admin, HR, Finance, Client admin, Client member, Employee. A **Board of Directors (BoD) role does not exist yet.** It is a known gap; see §5.

**How it is built.** It is one application split into strict, separate modules, so any module can later become its own service. Each module owns its own data. Key HR facts are dated, so you can ask what was true on a given day. A login is separate from an employee record. Stack: TypeScript, NestJS, GraphQL, PostgreSQL on Supabase, React. Engineering detail is in `CLAUDE.md`, `plan.md` and `architecture.md` in the repo.

---

## 2. Where things run (infrastructure)

| Piece | Where | Notes |
|---|---|---|
| Web app | Self-hosted VPS (Hetzner, Helsinki) via Coolify, at app.tethrhq.com | Moved there on 24 Nov 2026. The old Vercel address only redirects to it. |
| API | Same VPS, at api.tethrhq.com | Render (`tethr-api`) was the rollback. It was meant to be retired about a week after 24 Nov; confirm it is suspended (see the incident below). |
| Database | Supabase Postgres (Singapore) | The Helsinki–Singapore distance adds delay. Management decided not to move the region for now. A temporary view, `offers_offer_columns_guard`, protects four offer columns (see below). |
| File storage | Supabase Storage | Since 1.6.1, the API creates the storage bucket if it is missing. |
| Error monitoring | Sentry, web app only | The **API has no error tracking yet**, and no alert owner has been named. |
| Email | Resend, wired into the code | Whether production email delivery works is **not confirmed**: invites and password resets need the Resend key. |
| Slack | Alerts for website leads, booked calls and onboarding documents | Uses one Slack webhook. |
| Automations | n8n "Onboarding Automation" workflow | Run by a separate automations team. It makes offer letters, contracts, NDAs and salary-account letters. |

Deploys are **manual** (Redeploy in Coolify). There is no auto-deploy webhook yet.

**Speed (measured 24 Nov):** about 0.4 s per screen, 0.76 s for login and 0.8 s to first open the members list.

**Incident, 7 Dec 2026 (22:26–23:25), resolved; follow-ups in TET-310.**
- **What happened:** Create offer failed with an "employmentBasis" error (QA-007). The database's query history (`extensions.pg_stat_statements`) showed an old copy of the API, connecting with `DATABASE_SYNCHRONIZE` on. It had made 117 attempts to alter the offers table and removed four columns 16 times. None of this came from migrations.
- **Ruled out:** crm.tethrhq.com (a separate CRM) and hr.tethrhq.com (a Frappe app). Local machines were first ruled out, but see the 8 Dec finding below.
- **Fixed by:** restoring the columns, adding the guard view `offers_offer_columns_guard` (Postgres then refuses to drop them), and shipping fae9117, so production refuses to start with `DATABASE_SYNCHRONIZE` on. After the redeploy there were no new attempts. Checked again at 00:52 on 9 Dec: each offer column still shows 117 add attempts and 4 removals, all from before 7 Dec 23:25.
- **8 Dec finding:** an API copy was running on the maintainer's laptop. It was started at 00:42 on 8 Dec from a local AI coding session, and its local `.env` pointed at the production database. Its code predates 1.6.0, so it has no offer fields and no onboarding module. It picked up production's background events every 5 seconds and marked onboarding requests as done without sending them, so an offer made at 21:27 never reached n8n. It was stopped at 21:33. It is the **strongest suspect** for the incident, but that isn't proven: we can't confirm that a copy running earlier had automatic schema changes switched on.
- **Rule from now on:** never run a local API against the production database. Point local `.env` files at a local database.
- **15 Dec finding: the copy is probably still out there.** A migration on 15 Dec added a column to the form questions table. From about 15 seconds later, the query history shows 11 attempts to remove it (`ALTER TABLE "form_fields" DROP COLUMN "showWhen"`). The column survived, because each attempt was rolled back: the same copy also tries to remove the four offer columns, the guard view refuses, and the whole change is undone. That fits a copy whose code predates 1.6.0, with `DATABASE_SYNCHRONIZE` on, restarting now and then. The live API runs 1.9.0 and refuses to start with that setting. Nothing on the maintainer's laptop was connected to production on 16 Dec.
- **30 Dec finding: it happened again.** The LeaveManagerApproval migration added two `leave_requests` columns at 21:39 UTC on 29 Dec. Fifty seconds later the query history shows attempts to remove them, 54 each by 23:05 UTC, with the 15 Dec form column attempts rising by the same 54. So the copy's code predates 1.9.0. Everything was rolled back. Nothing on the maintainer's laptop was connected, and the live Coolify API runs the new code. Both times, attempts began within a minute of a migration. The copy may retry constantly while it runs, showing up only when a migration adds a column it doesn't know. Search Supabase → Logs → Postgres for 29 Dec 21:39–23:05 UTC, and Render `tethr-api` Events for the same window.
- **Still open (TET-310):** **do not drop the guard view** `offers_offer_columns_guard`. Without it, the next restart of the old copy would remove the offer columns, the form column and the two leave columns, breaking Create offer, the onboarding form and leave approval. To find the copy: look up the 15 Dec `DROP COLUMN` statements in Supabase → Logs → Postgres, confirm the Render `tethr-api` service is suspended, and check Coolify for a second API app. The sure fix is to rotate the database password and update it only in the Coolify API.

---

## 3. What has been built and shipped

Source: `CHANGELOG.md` (versioned release notes) and the Slack-ready summary in `docs/release-notes-slack.txt`. The versions were assigned from the commit history.

| Version | Date | Release | Headline |
|---|---|---|---|
| **1.10.0** | 28–30 Dec 2026 | Managers approve leave | Leave requests go to the employee's manager (HR when there is no manager or login); HR can step in; requests waiting over 3 days are flagged; managers see their team's days left; Slack #hrms-leaves-triage. Applicant counts on job postings; clearer Shortlists. QA-010 and QA-011 fixed. |
| **1.9.0** | 11–15 Dec 2026 | Make inactive and smarter forms | Delete candidate; **Make inactive** with a reason and last working day (employees are never deleted); application status dropdown; Bank Al Habib question first, showing only the bank questions that apply; new-look application page; single-currency offers; "Team or client" removed from postings; QA-009 fixed. |
| **1.8.0** | 10 Dec 2026 | Portal link in the offer email | The portal link goes in the first offer email; draft offers can be withdrawn; a second offer after an acceptance is refused; workflow request version 5. |
| **1.7.0** | 9 Dec 2026 | Monthly offers and contract review | Monthly salaries in USD or PKR; the contract and salary letter are made automatically once the new hire sends their details; HR reviews the contract before it is sent; no NDA. |
| 1.6.2 | 7–8 Dec 2026 | Offer fix and safer deploys | Create offer works again (QA-007). Production refuses to start with automatic schema changes on. Roomier Employees list with the employee ID in its own column. |
| **1.6.1** | 5 Dec 2026 | Offer drafts and upload fixes | "Create offer" makes a Gmail draft for HR to review; HR then clicks **Mark sent**. CV uploads no longer fail. Form applicants are labelled correctly. |
| **1.6.0** | early Dec | Pre-hire onboarding | New-hire portal (accept offer, fill details, sign contract). Onboarding progress view on each candidate. n8n runs from the HRMS. Slack review links. Automatic employee IDs (e.g. `TE-PWR-0013`). Settings → Automations. |
| 1.5.0 | late Nov | Website leads | Leads page for "Book a call" requests from tethrhq.com, with statuses, notes and Slack alerts. These requests used to go to Notion. |
| 1.4.0 | late Nov | Custom apply links | A job posting can point applicants to an outside form, such as a Google Form. |
| 1.3.0 | late Nov | Job postings on tethrhq.com | Post roles from Hiring → Job postings and publish them to the careers page with one switch. |
| 1.2.1 | 26 Nov | Stability fixes | Database connection limit fixed (QA-006). Attendance shows hours and minutes (QA-005). |
| 1.2.0 | 24 Nov | Faster screens and a new home | Visited screens load instantly. Moved to app.tethrhq.com. Docker images for self-hosting. |
| 1.1.1 | 23 Nov | Profile card fix | Long emails stay inside the card (QA-001). Finished probation shows "Completed". |
| 1.1.0 | ~20–23 Nov | Check-in and attendance | Instant check-in and check-out. 20-week attendance activity grid. Timer and date fixes. |
| **1.0.0** | **19 Nov 2026** | **Internal launch** | Password recovery, forced password change at first sign-in, live check-in card, CNIC field, Finance logins, tighter access to sensitive data, rate limiting and locked-down web access. |
| 0.6.0 | Nov | Onboarding links and employee logins | Multi-step intake form, short share links, login creation. |
| 0.5.0 | Oct–Nov | Employee phone app | Five-screen employee portal with a bottom bar. |
| 0.4.0 | Oct | Attendance, reporting lines and mobile | Admin time and attendance, full-page employee record, manager picker, drag-and-drop org chart, phone layouts. |
| 0.3.0 | Sep–Oct | Dashboards and org chart | Customisable dashboard, getting-started checklist, org chart, Ctrl/⌘K search. |
| 0.2.0 | Sep | Employee onboarding | Three-step onboarding wizard, photos. |
| 0.1.0 | Aug–Sep | Workspaces and clients | Client records and workspaces, a Tethr admin in each workspace, one email across several workspaces. |

> The changelog covers one maintainer's work. Finance, the hiring pipeline (ATS), the interface rebuild and the reliability work by other contributors were built earlier and are listed below from the Linear tracker.
>
> In Linear, each release since the launch has a Done issue: TET-291 (1.0), TET-292 (1.1), TET-293 (1.2), TET-294 (1.3–1.4), TET-295 (1.5), TET-296 (1.6.0), TET-297 (1.6.1), TET-309 (1.6.2), TET-313 (1.7.0), TET-314 (1.8.0), TET-315 (1.9.0), TET-341 (1.10.0). The onboarding intake links (0.6.0) are TET-286.

### Capability map: what exists in the product today

| Area | Built | Live for real use? |
|---|---|---|
| **Platform:** login, roles and permissions, workspaces, audit log, approval engine, notifications (email and Slack), documents and storage, background jobs, PDF rendering | ✅ | ✅ |
| **Core HR:** employee records, organisation structure, positions, dated assignments, org chart, directory, profile, making an employee inactive with a reason (1.9.0), private HR records, onboarding checklists | ✅ | ✅ Staff records are the working record |
| **Leave:** leave types, balances, holiday calendars, request, approve and reject; manager approval with HR stepping in, team balances for managers, Slack posts (1.10.0) | ✅ | ✅ Tethr staff (Annual Leave, 10 days; Pakistan 2026 holidays). Requests go to HR until managers' logins are linked. No HR balances page yet (TET-342). |
| **Attendance:** check in and out, time entries, manual hours, timesheet approval, history grid | ✅ | ✅ Tethr staff |
| **Employee self-service app** | ✅ | ✅ |
| **Compensation:** pay components, salary structures, salary revisions, bonuses | ✅ | ⚠️ Built, not yet trusted by Finance |
| **Payroll:** runs, pro-rata and unpaid-leave handling, Pakistan tax engine, payslips, bank advice | ✅ | ❌ Payroll stays on the old process until Finance reconciles it |
| **Billing:** client invoices, monthly per-employee fees, PDFs, payroll-vs-invoice reconciliation, employer cost | ✅ | ❌ Not in use yet |
| **Expenses, tax profiles, benefits enrolment** | ✅ | ❌ Not in use yet |
| **Hiring (ATS):** hiring requests, job postings, careers-page publishing, candidate pool, applications, CVs, shortlists with client verdicts, interviews and scorecards, offers, hire into a client workspace, form builder (backend) | ✅ | ⚠️ Being adopted. Today hiring still runs mainly in Notion. On 16 Dec the HRMS had 4 job postings, none live on the careers page, and 1 application through the HRMS form (11 Dec). |
| **Pre-hire onboarding:** new-hire portal, offer → contract → employee, n8n documents | ✅ (1.6.0–1.9.0) | ✅ First full run in production on 11 Dec: application form → offer → contract → signed → active employee (TE-TET-0008). |
| **Website leads** | ✅ | ✅ |
| **Engagement:** announcements, employee feedback | ✅ | ✅ |
| **Client portal:** people, hiring, invoices, cost breakdown | ✅ | ❌ Client access is a later, separate launch |
| **Assets:** IT kits per client, hardware requests and approval | 🚧 In progress (local, not shipped) | ❌ Assets still live in Notion's Asset Tracker |

---

## 4. Internal launch: what happened and where it stands

- **Launched 19 November 2026** for Tethr's own HR operations. A staff guide (18-page PDF, by role) was shared in the release post. Support goes through the Slack channel `#design-and-dev`.
- **Live as the working record:** staff records, attendance (check in and out) and leave for Tethr staff.
- **Not live yet:** pay, payslips and bonuses (until Finance signs off), assets, client access.
- **Data imported:** 19 active staff from Notion (Tethr 6, PwrTech 9, SynAck 4). That covers core record, contact details, base salary, bank details, probation, confirmation and notice terms from contracts, addresses and CNIC. Opening 2026 leave balances came from the leave-tracker sheet. Pakistan 2026 holidays (14) were loaded for Tethr.
- **Logins:** all Tethr staff have logins and sign in with their personal email (management decision, 18 Nov). Each founder has two accounts: an admin login on their @tethrhq.com address in the Tethr workspace, and an employee login in PwrTech, where their employee records sit. The **11 placed staff at PwrTech and SynAck have no logins yet.**
- **Evidence gathered:** a live smoke test on 18 Nov passed 86 of 88 checks; the 2 failures were test errors, not app bugs. A role-access test of 6 roles on 17 Nov found 3 defects, all fixed. A backup was restored into a separate copy and all 99 tables matched (17 Nov).

---

## 5. What is open right now

### 5a. Launch tracker items still not done
Source: the Launch tracker tab of the internal-launch Google Sheet (§7).

| # | Item | Status | What's needed | Linear |
|---|---|---|---|---|
| 42 | Launch owner and go/no-go | Partial | Name one launch owner | TET-302 |
| 18–21, 39, 9 | Role access (super admin, admin, HR, Finance, sensitive fields) | Tested, awaiting sign-off | Launch owner, HR and Finance sign the access matrix. Decide whether client roles may see staff home address and phone. | TET-302 |
| 5 | Monitoring | Partial | Name an alert owner; add API error tracking | TET-299 |
| 4, 17 | Email and emailed password resets | Partial | Configure the Resend key and sender address; confirm delivery | TET-300, TET-75 |
| 8 | Rollback | Partial | Rehearse a deploy rollback (now on Coolify, not Render) | TET-303 |
| 11 | Basic security policies | Partial | Access policy, incident path, session review | — |
| 13 | Activity log screen | Partial | Decide whether to build one or export audit records on request | TET-306 |
| 23–25, 40 | Payslips, salary increases, bonuses, payroll parallel run | Waiting on Finance | Finance to send: salary split, deductions, tax approach, confirmed gross pay, run rules, one October payslip to compare against | TET-301 |
| 15, 16, 26, 27 | Data completeness | Partial | HR review in the app. Departments, managers and document links still missing. | — |
| 30 | Leave data for client workspaces | Partial | PwrTech and SynAck need holiday calendars; 2027 calendar once announced | TET-304 |
| 33, 35, 36, 41 | HR and Finance onboarding, module guides, staff comms | Unverified or awaiting review | HR and Finance review their guide sections | — |
| 3 | Production environment | In use, awaiting formal sign-off | Formally confirm the VPS setup as production | TET-303 |
| 22, 37 | BoD role and onboarding | Deferred | Define the role and its data scope | TET-305 |

### 5b. Bugs (QA log)
Source: the QA Google Sheet (§7). 11 bugs logged; 9 fixed, 2 open. The fixes for QA-002 and QA-003 are still only on the maintainer's machine (not yet released).

| ID | Severity | Status | Bug |
|---|---|---|---|
| **QA-008** | **High** | **Open** (Linear TET-311) | After HR closes a candidate's onboarding, a new offer can't be made for that candidate ("offer active for this application"). Closing doesn't withdraw the offer. |
| QA-010, 011 | Low | Fixed 30 Dec, released in 1.10.0 (6924a68) | The Leave balance card showed this year's label over next year's numbers; the Approved status was cut off in the employee's requests table. |
| QA-009 | Medium | Fixed 14 Dec, released in 1.9.0 (56e61c4) | Delete candidate failed with a payroll error for candidates who had accepted an offer. |
| QA-007 | High | Fixed 7 Dec (fae9117; follow-ups TET-310) | Create offer failed with an "employmentBasis" error. An old copy of the API kept removing offer fields from the live database. |
| **QA-004** | **High** | **Open** (Linear TET-298) | An employee who forgets to check out for about 6 weeks can never check out (technical error), and HR cannot close the session for them. Shorter forgotten sessions save unrealistic days (e.g. 200 hours). |
| QA-006 | High | Fixed | App showed a "max clients reached" database error instead of loading |
| QA-002 | Medium | Fixed | Closing settings reopened settings after "Add your first client" |
| QA-001, 003, 005 | Low | Fixed | Profile card overflow, feedback wording, attendance decimals |

### 5c. Work in flight
- **Leave, part 2 (TET-342):** an HR balances page for every employee (allowance, used, pending and left; workspace filter; export; history; adjust an allowance; log past leave) and a read-only balances view for client admins. Decided 29 Dec: HR doesn't approve leave, managers do. HR logs leave and keeps the balances. Before part 1 helps, the 14 managers' logins must be linked to their employee records.
- **Pre-hire onboarding (1.6.x)**, checked 8 Dec:
  - **In production:** the migrations are applied, the shared secret is set, and the workflow address (n8n.tethrhq.com) is set. Until 8 Dec, 0 automation runs and 0 onboarding cases existed.
  - **Employer mapping** was empty, which would have made every run fail. It's now filled in for Tethr, PwrTech and SynAck. Each **client key is that employer's Notion Clients page ID**, because the n8n "Switch - Client" steps match on it. Employee IDs continue from Notion: TE-TET-0008, TE-PWR-0013, TE-SYN-0006.
  - **Before Notion is retired,** the workflow must switch to matching on the codes TET, PWR and SYN (TET-308).
  - **End-to-end test passed 28/28** on a throwaway copy with a stand-in for n8n and Slack. It covered application, offer, Gmail draft, Mark sent, portal invite, acceptance, automatic employee ID, form, contract/NDA/salary letter, the Slack alert, signing and activation. Evidence: `docs/launch-evidence/onboarding-smoke-2026-12-08.json`.
  - **Live in production (TET-312, Done).** The first live run on 8 Dec stopped at the contract step. After the automations team finished that branch, a Tethr hire went through every step on 11 Dec: application form, offer, contract, signing and activation, as **TE-TET-0008**. All 4 automation runs since 9 Dec succeeded.
  - **Clean-up:** a PwrTech test hire on 10 Dec used the real number **TE-PWR-0013** and was closed by HR. Decide whether to reset the PwrTech series before the next real PwrTech hire.
  - **To confirm with the automations team (1.9.0):** a "No" Bank Al Habib answer has no branch for the salary account letter, and the workflow now works out the other currency's salary itself.
  - **Callback contract** for the automations team:
    - Request: `POST https://api.tethrhq.com/automations/onboarding/callback`
    - Header: `Authorization`, the exact `Bearer …` value the HRMS sent on its webhook. Any other value is refused with 401.
    - Body: `runId` (required), plus `status`, `documentUrl`, `gmailDraftUrl`, `ndaUrl`, `salaryLetterUrl` and `folderUrl`.
    - A run with no callback within 30 minutes is marked failed, and a late callback is ignored. HR then runs the step again.
- **Website job applications:** where an application goes depends on where the role was posted. Roles posted in Notion apply through the Tally form into Notion. Roles posted in the HRMS (with "Show on tethrhq.com" on) apply through the HRMS form into the HRMS only. On 16 Dec the HRMS feed had 0 live roles, so **all website applications still go to Notion**. For HRMS applications there is **no fallback and no HR alert**: no copy elsewhere, no Slack message, and the applicant's confirmation email depends on TET-300. Suggested fixes, not yet logged: a Slack alert per new application, production email, and a backup link if submission fails.
- **Assets module** (Linear TET-103, TET-287): in progress on a local machine. Code and 2 database migrations exist but have **not been committed, deployed or applied** to the database.
- **Employee record form** branch (`talhxv/employee-record-form`): parked in a separate worktree.
- **Not yet pushed:** the QA-002 Settings fix and the QA-003 feedback wording sit uncommitted in the maintainer's main checkout, together with the assets work.
- **UI revamp ("v0 → v1", Linear TET-307):** motion and animation, a cleaner and more minimal interface, simpler flows. **On hold** until the product owner starts it. Direction must be shown before any build.
- **Hiring move from Notion:** hiring today still runs mostly in Notion (applications DB, interviews, Employees DB with Status tags and an n8n button). The plan is to run new openings fully in the HRMS. Leads and job postings have already moved.

### 5d. Open decisions (owner or management)
- Name the **launch owner** and the **monitoring alert owner**.
- Should **client roles see staff home address and phone**?
- **PKR vs USD** for client-placed staff salaries. Contracts pay PKR, but the import loaded USD. Finance to confirm.
- Whether the **founders' employee records** move from PwrTech to Tethr. This affects leave and attendance.
- Moving Tethr staff logins to **@tethrhq.com** later. There is no screen for this today; it needs a database change.
- From the Linear backlog: **payroll build vs buy** (TET-110), **multi-country from the start or single region** (TET-111), **product name** (TET-112), **shift scheduling priority** (TET-113), **ATS fill date and LinkedIn auto-posting** (TET-114).

---

## 6. What is going to be built (roadmap)

The original roadmap runs in dependency order: Phase 0 Platform → 1 Core HR → 2 Time off and attendance → 3 Pay → 4 Lifecycle and talent → 5 Services and insight. Phases 0–3 are built, and most of the Phase 4 hiring pipeline is built. Below is everything not yet done, from the Linear **HRMS Platform – Build Tracker** (§7).

**Note:** Linear was groomed against the code and changelog on 7 Dec 2026:
- TET-69 (unguarded API operations), TET-79 (diagram docs) and TET-226 (permission caching) were closed as already done.
- TET-74 (storage) and TET-75 (auth hardening) moved to In Progress, with notes on what's left.
- Shipped releases were added as Done (TET-291 to TET-297).
- Open launch items were added as new issues (TET-298 to TET-307).
- The project status is now In Progress, with a status update posted.

### Near term: hardening and finishing what's live
| Linear | Item | Priority | State |
|---|---|---|---|
| TET-311 | Fix QA-008 (closing an onboarding leaves its offer active) | High | Todo |
| TET-310 | Incident follow-up: an old API copy still tried to change the live database on 15 and 30 Dec (rolled back by the safeguard). Find it via the Supabase logs, Render and Coolify, or rotate the database password. **Keep the guard view.** | High | Todo |
| TET-298 | Fix QA-004 (stale check-in sessions) | High | Todo |
| TET-342 | Leave part 2: HR balances page and client admin balances view | Medium | Todo |
| TET-302 | Name the launch owner and sign the role access matrix (management) | High | Todo |
| TET-299 | API error tracking and a named alert owner | High | Todo |
| TET-300 | Turn on production email (Resend) for invites, resets and the new-hire portal | High | Todo |
| TET-301 | Payroll parallel run with Finance (waiting on Finance input) | High | Todo |
| TET-278 | Payroll finalizes with zero tax when no tax slab group is active (must be fixed before TET-301) | Urgent | Backlog |
| TET-70 | CI pipeline: type check, lint, tests and build on every PR (confirmed: none exists yet) | Urgent | Todo |
| TET-75 | Auth hardening. Done: one-time reset, forced password change, rate limits. Left: refresh tokens, email verification, emailed reset. | High | In Progress |
| TET-74 | Supabase Storage in production. Bucket auto-created since 1.6.1; production check left. | High | In Progress |
| TET-73 | Upgrade Apollo Server v4 (end of life) → v5, NestJS 11 (still on v4 / NestJS 10) | High | Todo |
| TET-72 | A safe way to create Tethr-side roles on a fresh install | High | Todo |
| TET-84 | Leave accrual engine: earned leave, carry-forward, expiry | High | Todo |
| TET-303 | Deploy webhook in Coolify, rehearse a rollback, retire Render | Medium | Todo |
| TET-78 | Self-healing role permissions (a manual sync script exists) | Medium | Todo |
| TET-77 | Move photos and invoice logo out of the database into file storage | Medium | Todo |
| TET-76 | Turn on payslip and invoice emails | Medium | Todo |

### Next: operations features
| Linear | Item | Priority |
|---|---|---|
| TET-103 / 287 | Asset management, hardware requests and their designs (in progress; code not yet committed or deployed) | Medium |
| TET-304 | Client workspaces go-live: logins for the 11 placed staff, holiday calendars, PKR/USD decision | Medium |
| TET-305 | Board of Directors role and access scope | Medium |
| TET-86 | Workspace-wide attendance roster | Medium |
| TET-85 | Configurable approval chains; move leave onto the approval engine | Medium |
| TET-91 | Job postings auto-close scheduler (the list page shipped in 1.3.0) | Medium |
| TET-92 | Tethr raises a hiring request on behalf of a client (direct postings since 1.3.0 cover part of it) | Medium |
| TET-93 | Form builder screen (the backend exists) | Medium |
| TET-94 | AI CV parsing and CV comparison | Medium |
| TET-95 | Backfill the Notion hiring DB, then retire it | Low |
| TET-308 | Before retiring Notion: switch the onboarding workflow from Notion client IDs to the codes TET/PWR/SYN | Medium |
| TET-96, 97 | Finish the interface: setup forms off the employee page, member role editor, client pages | Medium/Low |
| TET-306 | Activity log screen for audit records | Low |
| TET-307 | UI revamp v0 → v1 (on hold until the product owner starts it) | Low |

### Later: the wider HR suite
| Linear | Item | Priority |
|---|---|---|
| TET-98 | Reporting, dashboards and people analytics | High |
| TET-99 | Offboarding: clearance checklist, exit interview, asset returns | Medium |
| TET-100 | Promotions and transfers as proper flows | Medium |
| TET-101 | Performance: goals and OKRs, review cycles, appraisals | Medium |
| TET-104 | Compliance and statutory reporting (tax filings, EOBI, certificates) | Medium |
| TET-82, 81 | Encrypt sensitive fields, right to erasure; data scopes and custom roles | Medium |
| TET-88, 90 | Finance: ledger and accounting export; finance polish | Medium/Low |
| TET-83 | MFA and single sign-on | Low |
| TET-87, 89 | Shift and roster scheduling, overtime; loans and advances | Low |
| TET-102, 105–109 | Learning and succession, HR helpdesk, engagement surveys and eNPS, integration hub, cross-module search, travel and safety | Low |

Engineering hardening from the September 2026 audit has its own Linear project (see §7).

---

## 7. Where everything is tracked (connect these tools)

| What | Tool | Location | Notes |
|---|---|---|---|
| **Feature roadmap and build backlog** | Linear (workspace `tethrhq`, initiative **HRMS**) | Project **HRMS Platform – Build Tracker**, P-TET-46: https://linear.app/tethrhq/project/hrms-platform-build-tracker-b1b52c5477db | Issue keys `TET-###`. Status **In Progress**. Groomed 7 Dec 2026, with a status update posted in the project's Updates tab. Milestones run 0–8 by roadmap phase, plus "Open decisions". |
| **Engineering hardening backlog** | Linear | Project **HRMS Remediation & Hardening – Sept 2026 Audit**, P-TET-48: https://linear.app/tethrhq/project/hrms-remediation-and-hardening-sept-2026-audit-de5d760c351a | Phases as parent issues |
| HRMS interface and design work | Linear | Project **HRMS → UI/UX** (P-TET-20) | Design standards that apply to every product go to **Design Systems & SOPs** (I-14 / P-TET-51) |
| **Internal launch tracker** (management view) | Google Sheets | Spreadsheet ID `13be8qO41DC_Dyquhkfbp-j0WqDGH70zn9l2JC8QU-7s` | Tabs: Read me, Launch tracker, Daily plan, Migration checklist, Completed preparation, Activity log. This is the source of truth; local `.xlsx` copies are snapshots. |
| Internal launch roadmap | Google Docs | Doc ID `1-WkY3AKaj7UQT4rKGJ09N7K1iC4pkl95ASx_M0fRC3s` | |
| Data migration checklist | Google Docs | Doc ID `1SiBIG7n_HRuRMNDmK6CwLNRsc0hu9t04UIH0JoDBFN0` | |
| **QA bug tracker** (management view) | Google Sheets | Spreadsheet ID `1KlE9ETJD7d8mdyIJUh1_CL2PXOqxucI4MCEQNlo5PyE` (tabs Summary, Bug log) | Bugs get `QA-###` IDs. This sheet is the shared copy. The source file (`docs/qa/qa-bugs.json`, plus an Excel export) lives on the maintainer's machine and is not on GitHub. Shared in `#hrms-qa`. |
| **Release notes** | GitHub | `CHANGELOG.md` (full) and `docs/release-notes-slack.txt` (Slack version) in the repo | Semantic versions; each release lists Added, Changed, Fixed and Upgrade notes |
| Code and history | GitHub | https://github.com/talhxv/tethr-hrms | Work goes to `main` |
| Staff user guide | Repo | `docs/user-guide/tethr-hrms-user-guide.pdf` | Needs new screenshots after the UI revamp |
| Team feedback and requests | Slack | `#design-and-dev` (support and design feedback), `#hrms-qa` (bugs) | |
| Hiring, assets and policies (legacy) | Notion ("Tethr" workspace) | Employees DB, website applications, interviews, Asset Tracker, Policies page | Gradually moving into the HRMS |
| Leave balances (legacy) | Google Sheets | "Leave Tracker Calendar", tab LEAVE TRACKER 2026 | Imported once at launch; the HRMS is now the record |
| Onboarding documents | n8n | "Onboarding Automation" workflow | Owned by the automations team |
| Earlier board (legacy) | Jira | Project `KAN` | Used in early September; superseded by Linear |

**Engineering docs in the repo:** `CLAUDE.md` (orientation), `context.md`, `architecture.md`, `plan.md` (modules and roadmap), `design.md` (visual language), `docs/finance-plan.md`, `docs/recruitment-ats-plan.md`, `docs/assets-plan.md`, `docs/internal-launch-plan-2026-11-19.md`, `docs/backup-and-rollback.md`, `docs/STATUS.md` (detailed log, last fully updated in September).

---

## 8. Known gaps in this snapshot

- The **launch tracker Google Sheet was brought up to date on 16 Dec**. Each open row names its Linear issue, and the Activity log has entries up to the parking of the HRMS on 16 Dec.
- Dates for releases 1.1.0–1.5.0 are approximate, taken from the commit order.
- All migrations up to 1.9.0 are confirmed applied in production (16 Dec). Still to confirm: whether Render is suspended, where the old API copy behind the 7 Dec and 15 Dec schema changes runs, and whether production email works.

---

## 9. Suggested first tasks for the AI

0. **Where to pick up, in order:** rotate the database password or find the old API copy (TET-310); link the 14 managers' logins to their employee records so leave reaches them; build leave part 2 (TET-342); confirm the salary letter and currency points with the automations team (TET-315); fix QA-008 (TET-311) and QA-004 (TET-298); release the QA-002 and QA-003 fixes; then the open launch items in §5a.
1. **Keep the three trackers in step.** Linear, the launch Google Sheet and the QA sheet were all brought up to date on 30 Dec. When an item changes in one, update the others, and add a row to the sheet's Activity log.
2. **Write a one-page management status update** from §3–§5: shipped since launch, live vs not live, blockers, and decisions needed with an owner for each.
3. **Turn §5d into a decision log** with an owner and a target date for each decision.
4. **Draft the Finance request**: a plain-language list of what Finance must send to start the payroll parallel run (tracker item 40).
5. **Propose a sequenced plan for December–January**: fix QA-004 → finish assets → client-workspace calendars and logins → payroll parallel run → reporting. Send it as a plan for review, not as a build.
