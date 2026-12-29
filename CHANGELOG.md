# Tethr HRMS release notes

Major features and changes, newest first.

**Scope.** These notes cover one maintainer's work (`talhxv`). Finance, the hiring pipeline, the interface rebuild and the reliability work by other contributors are in the git history and are not listed here.

**Versioning.** [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`. A minor release adds features, a patch release only fixes them, and `0.x` covers the period before the internal launch. Versions were assigned from the commit history, so there are no matching git tags and the package versions do not carry them.

| Version | Release |
|---|---|
| 1.10.0 | Managers approve leave |
| 1.9.0 | Make inactive and smarter forms |
| 1.8.0 | Portal link in the offer email |
| 1.7.0 | Monthly offers and contract review |
| 1.6.2 | Offer fix and safer deploys |
| 1.6.1 | Offer drafts and upload fixes |
| 1.6.0 | Pre-hire onboarding |
| 1.5.0 | Website leads |
| 1.4.0 | Custom apply links |
| 1.3.0 | Job postings on tethrhq.com |
| 1.2.1 | Stability fixes |
| 1.2.0 | Faster screens and a new home |
| 1.1.1 | Profile card fix |
| 1.1.0 | Check-in and attendance |
| 1.0.0 | Internal launch |
| 0.6.0 | Onboarding links and employee logins |
| 0.5.0 | Employee phone app |
| 0.4.0 | Attendance, reporting lines and mobile |
| 0.3.0 | Dashboards and org chart |
| 0.2.0 | Employee onboarding |
| 0.1.0 | Workspaces and clients |

---

## 1.10.0: Managers approve leave

### Added
- **Managers approve leave.** A leave request now goes to the employee's manager, the person they report to in their current role. It goes to HR instead when the employee has no manager, or when the manager has no HRMS login. Each request records who it was sent to and who decided it. HR keeps logging leave and looking after balances.
- Managers see **"1 leave request is waiting for you"** on their home page. On their Leave page, a **Waiting for you** list lets them approve or reject each request, with an optional note.
- Managers see **their team's leave**: each person's allowance, used, pending and days left, including leave already booked into next year.
- HR can still decide a request that is waiting on a manager. The HRMS asks first ("Approve instead of …?"), and the request then shows **HR stepped in**.
- The HR leave page has a **With** column and filter showing who each request is waiting on, and counts for **Pending**, **With HR** and **Waiting over 3 days**. Requests waiting more than 3 days are highlighted. Nothing is escalated automatically.
- Employees see **Waiting on** or **Approved by** with a name on their own requests.
- New leave requests, decisions and cancellations post to the **#hrms-leaves-triage** Slack channel. The reason for the leave is never included. Matching emails are written but stay off until production email is set up (TET-300).
- Job postings show **how many people applied**: an Applicants column, and "2 applicants" when a posting is opened. Postings that send people to an outside form show **Outside form** until someone applies through the HRMS, since those applications never reach it.

### Changed
- The **Shortlists** page says which client a role's rounds go to. For Tethr's own roles it explains there is no client and points to Candidates instead.
- **Present** is now **Send to client**, with a confirm that says the client is not notified. The round panel has the send and close actions. Drafts count candidates, answers read "0 of 2 answered", and a failed send or close is shown.
- Client admins see the leave page as **Leave requests** for their workspace.

### Fixed
- The employee's **Leave balance** card said this year while showing next year's balance, for leave booked into January (QA-010).
- The **Approved** status was cut off in the employee's leave requests table (QA-011).

### Upgrade notes
- One migration, `1793830000000-LeaveManagerApproval`. It adds two columns to leave requests (who the request was sent to, and whether a manager or HR decided it) and an index. It also gives the new team-leave permission to the existing admin, HR, Finance, client and employee roles: 77 roles in production, with the 2 pre-hire roles left out. It was applied in production on 30 Dec, before the deploy.
- New API setting `SLACK_LEAVE_WEBHOOK_URL` for the leave channel. Without it, leave notices only go to the API log, never to the alerts channel.
- The API and web app were redeployed in Coolify on 30 Dec and checked live.

### Known issues
- **None of the 14 managers in production has an HRMS login linked to their employee record.** Until those logins are linked, every request still goes to HR.
- The one pending leave request in production dates from 16 Nov, before this release, so it stays with HR.
- Part 2 is not built yet. It covers an HR balances page for every employee (allowance, used, pending and left; a workspace filter; export; history; adjusting an allowance; logging past leave) and a read-only balances view for client admins.
- QA-008 (closing an onboarding leaves its offer active) and QA-004 (forgotten check-outs) are still open.

### Operations notes
- Local testing on 29–30 Dec sent about 6 posts with demo names to #hrms-leaves-triage. They can be deleted.
- The old API copy (TET-310) showed up again. It first tried to remove the two new leave columns 50 seconds after the migration added them, and the database's query history shows 54 attempts by 04:05 PKT on 30 Dec. Each attempt also tried to remove the 15 Dec form column, so the copy's code predates 1.9.0. Every attempt was rolled back by the safeguard, and the columns are intact. Nothing on the maintainer's laptop was connected. **Keep the safeguard.** Rotating the database password is the sure fix.

## 1.9.0: Make inactive and smarter forms

### Added
- **Delete candidate** on the candidate panel, for Tethr admins and HR. It removes the candidate's applications, offers, onboarding, documents and portal login together. A hire that has not started is undone too, but only after every part of the HRMS confirms it holds no records for that person.
- **Make inactive** on the employee profile, in a new **Leaving** section, for people who resigned, were let go, retired or never joined. HR gives a reason and the last working day, and the profile shows **Inactive · Resigned** and so on. A new **Didn't join** exit type skips the offboarding checklist. "Terminated" now reads "Inactive" across the app.
- Deleting a candidate who is already an employee no longer removes the employee. The HRMS says they are an employee now and asks why they are leaving, their last working day and a reason. The employee is made inactive and only the hiring records are deleted; their record, onboarding and signed contract are kept.
- The application status is a dropdown (Candidate, Shortlisted, Interview, Offer, Hired) that saves as soon as HR picks one, and the candidate list shows each person's status.
- Form questions can depend on an earlier answer. A question that is not asked is never required, and any answer to it is dropped when the form is sent.

### Changed
- The onboarding form asks **"Do you have a Bank Al Habib account?"** first. **Yes** asks for the Bank Al Habib account number (a new question) and branch. **No** asks for the bank name and account number where the first salary is paid until the Bank Al Habib account is open.
- The job application page looks like the onboarding form: the Tethr header, steps (About you, Experience, Salary and fit), a review step and an **Application sent** screen. It warns before a half-filled application is closed.
- The offer form asks for the salary in one currency only. The onboarding automation works out the other figure for the letters.
- Job postings no longer have **Team or client**. The workspace under **Hire into** already says who the role is for, and the careers page never showed it. Saving a posting clears any old value.

### Fixed
- **Delete candidate** failed with a payroll error for candidates who had accepted an offer, and nothing was deleted (QA-009).

### Upgrade notes
- Two migrations: `1793810000000-CandidateDeletePermission` and `1793820000000-ConditionalFormFields`. The second reshapes the bank questions on every existing onboarding form. Both were applied in production before the deploy (the second on 15 Dec). The API and web app were checked live on 16 Dec.

### Known issues
- A **No** answer to the Bank Al Habib question has no branch, so the salary account letter for those hires has no branch to print. Confirm with the automations team whether the letter needs one. If it does, add a "branch where you'll open the account" question to the **No** path.
- The automation now works out the other currency's salary itself. Check on the next offer that the letters print both figures.
- QA-008 (closing an onboarding leaves its offer active) and QA-004 (forgotten check-outs) are still open.

### Operations notes
- On 11 Dec a Tethr hire (TE-TET-0008) went from the application form through offer, contract and signing to active employee: the first full run of pre-hire onboarding in production. A PwrTech test hire on 10 Dec used the real number TE-PWR-0013 and was closed by HR; decide whether to reset the PwrTech number series.
- From 15 Dec the database's query history shows 11 attempts to remove the new form column, the first about 15 seconds after the migration added it. All were rolled back, because the safeguard added after the 7 Dec incident makes the whole change fail. The pattern matches an old copy of the API with automatic schema changes on, as on 7 Dec. Nothing on the maintainer's laptop is connected to production. **Keep the safeguard** until the copy is found (Linear TET-310).

## 1.8.0: Portal link in the offer email

### Added
- **Withdraw** on draft offers. Withdrawing any offer now also closes the candidate's onboarding and switches off their portal link.

### Changed
- **Copy invite link** is now **Copy portal link**. It also shows on the offer step when the workflow is not connected, so HR can paste the link into their own offer email.
- The candidate's portal link goes in the **first offer email**. Their portal login is made when the offer is created, so the offer draft carries the link and is the only email the candidate needs. Before, the candidate had to wait for a second email with the invite after HR clicked **Mark sent**.
- If the candidate opens the portal link before HR clicks **Mark sent**, the offer counts as sent by itself.
- After the offer is sent, the onboarding card waits for the candidate to open it, with **Copy portal link**, **Email the link again** and **Extend offer** as backups.
- The workflow request is now **version 5**: each fact is sent once, in plain fields, and only on the step that uses it. The copies shaped like the old Notion page and Google Sheet (`data.properties`, `form`) are gone, and so are the NDA link, the yearly salary, the phone number, the bank name and the account number. The mapping from version 4 is in `docs/onboarding-automation.md`.
- The workflow's contract reply carries both documents in one callback, and the contract link can be sent as `contractUrl` as well as `docUrl`.

### Fixed
- A second offer could be made for an application whose candidate had already accepted one, opening a second onboarding and sending a second letter. It is now refused, and **New offer** is hidden while the application has a draft, sent or accepted offer.
- The offer step sent empty portal fields, because the login only existed after **Mark sent**.
- A workflow reply that said "success" without the document was recorded as done, leaving the hire with no contract. It is now refused with `422`, naming the fields that did arrive; the run stays open for the corrected reply.

### Upgrade notes
- **Version 5 changes what the n8n workflow receives.** Redeploy the API only when the automations team has re-pointed their nodes (mapping table in `docs/onboarding-automation.md`), so both go live together. Until then production keeps sending version 4.
- No migration. Deploy the API and the web app together: the web app works with either API, but a draft withdrawn before the new API is live does not close its onboarding.
- Offers drafted before this release get their portal login when HR clicks **Mark sent**, as before.

### Known issues
- Closing a candidate's onboarding still does not withdraw the offer behind it (QA-008, Linear TET-311). Withdrawing the offer now closes the onboarding, which is the way round to use.
- On a phone, the candidate side panel is wider than the screen.

### Operations notes
- On 9 Dec the workflow's first live contract reply used field names the HRMS did not know. It was recorded as succeeded with no documents. After this release, run **Make documents** again for that test hire.
- A second offer was made in production on 9 Dec for the test hire who had already accepted. Withdraw that draft once the new API is live.

## 1.7.0: Monthly offers and contract review

### Added
- The contract and salary account letter are made automatically as soon as a new hire sends their onboarding details. If something stops them, the reason shows on the candidate's onboarding with a **Try again** button.
- HR reviews the contract before the candidate sees it. The onboarding card says who to email it to, with a **Write the email** button that opens Gmail. **Mark contract sent** then lets the candidate sign it in their portal.
- The Candidates page lists every hire whose contract is waiting to be reviewed and sent.

### Changed
- Offers are made as a **monthly** salary. The currency is chosen from a list (USD or PKR), with the same salary in the other currency in one small box, because the letters print both. Payroll's yearly figure is the monthly salary × 12.
- A clearer offer form: engagement is a three-way switch, probation and notice sit on one line until changed, and missing fields are outlined.
- The NDA is gone from the onboarding flow, Slack and the candidate portal, since no NDA is in use.
- Making the documents again after sending them means sending the new contract again. A signed contract cannot be made again.

### Fixed
- Errors from **Mark sent**, **Withdraw** and the other offer buttons now show even when the new-offer form is closed.
- While a candidate waits for their contract, their portal says it is being prepared and that HR will email it, instead of "Comes after your details".

### Upgrade notes
- Run migration `1793800000000-MonthlyOfferSalaryAndContractSending` **before, or straight after, deploying the API**. Until it has run, the new API cannot read onboarding: the candidate panel shows "Preparing the offer draft…" instead of the steps, new offers do not open their onboarding, and submitted onboarding forms are not recorded. This happened on 9 Dec and was fixed by running the migration.
- The migration restates existing offers per month (÷ 12) and adds the "contract sent" date. Contracts already in a candidate's portal count as sent. Production's one offer, the 8 Dec test hire, now reads USD 166.67 a month.
- Deploy the API before the web app; the new web app asks for fields only the new API has.
- The n8n workflow needs no change.

### Known issues
- Closing a candidate's onboarding does not withdraw the offer behind it. A new offer for the same application is then refused with "offer active for this application", and nothing in the app clears it (QA-008, Linear TET-311).
- On a phone, the candidate side panel is wider than the screen.

### Operations notes
- The onboarding workflow has run live through n8n. On 8 Dec the offer step, Mark sent, the candidate's acceptance, the automatic employee record and the onboarding form all worked. The contract step is waiting on the automations team (Linear TET-312).
- The workflow's callback must send `Authorization: Bearer <ONBOARDING_AUTOMATION_SECRET>`, the same value the HRMS sends on its webhook. Any other value is refused with 401. A run that gets no callback within 30 minutes is marked failed, and a later callback for it is ignored.
- Never run a local API against the production database. On 8 Dec a local copy running older code picked up production's background events and dropped an onboarding request. It is also the leading suspect for the 1.6.2 incident (Linear TET-310).

## 1.6.2: Offer fix and safer deploys

### Fixed
- **Create offer** works again. An old copy of the API, running with automatic schema changes switched on, kept removing four offer fields from the live database: employment type, equivalent monthly salary, and the part-time start and end dates. The fields were restored and are now protected (QA-007).
- The API now refuses to start in production when `DATABASE_SYNCHRONIZE` is on, so the database structure can only change through reviewed migrations.
- Rows in the Employees list have vertical padding, and the employee ID has its own column instead of sitting under the name.

### Upgrade notes
- Keep `DATABASE_SYNCHRONIZE` unset or `false` in production. With it on, the API now stops at startup.
- The database view `offers_offer_columns_guard` is temporary. It stops the old copy from removing the offer fields. Drop it once that copy is confirmed gone and no new column removals have been recorded for a few days.

## 1.6.1: Offer drafts and upload fixes

### Added
- The candidate’s onboarding panel shows the Gmail draft state and an **Open Gmail draft** link, and offers a retry when the workflow could not prepare the draft.
- The Gmail draft link is stored separately from the generated offer letter.

### Changed
- **Create offer** now creates an internal draft and asks the onboarding workflow to prepare a Gmail draft. It no longer marks the offer as sent or sends an email.
- HR reviews and sends the email in Gmail, then clicks **Mark sent** in the HRMS. The candidate portal is prepared only after that.
- An email that already belongs to an employee no longer blocks draft generation and does not get a second portal login.
- The Candidates page labels an unsent offer **Offer draft**.

### Fixed
- CV and other file uploads no longer fail when the storage bucket is missing. The API checks for the bucket at startup, creates it privately when it is absent, and names the real cause when storage is misconfigured.
- Applicants who arrived through the application form no longer show as **Added by hand**.
- The offer-draft columns are now recorded in the migration history instead of being unmanaged schema.

### Upgrade notes
- Run migrations `1793780000000-OfferEngagementColumns` and `1793790000000-OfferGmailDraftLink`.
- `STORAGE_AUTO_CREATE_BUCKET` defaults to `true`; set it to `false` only when infrastructure provisions the bucket.
- To correct candidates created before this release, run `npm run backfill:candidate-source -w @hrms/api`.

## 1.6.0: Pre-hire onboarding

### Added
- A portal for new hires: they accept their offer, fill in their onboarding details and sign their contract online.
- An onboarding view on each candidate with an offer: a progress bar from offer to employee, the next step with its button, the documents with links, and an activity timeline.
- The onboarding workflow (n8n) now runs from the HRMS: it drafts the offer letter in Gmail, and one step makes the contract, NDA and salary account letter.
- A Slack message with links to the contract, NDA and salary letter once they're made, so the HR manager can review them.
- Employee IDs are made automatically for each employer, for example `TE-PWR-0013`.
- **Settings → Automations** to connect the workflow and set up employers: an on/off switch, the workflow address, and each employer's client key, ID prefix and starting number.

### Changed
- HR no longer types in Employee IDs.
- The portal no longer links to an offer letter, since the letter is an email.

### Fixed
- Settings → Automations shows an error when the settings can't load, instead of loading forever.

### Upgrade notes
- Run migrations `1793730000000-PreHireOnboarding` and `1793740000000-OnboardingWorkflowFit`.
- Set `ONBOARDING_AUTOMATION_SECRET`, `PUBLIC_API_URL` and `PUBLIC_APP_URL` on the API (runtime only).
- Keep `DATABASE_SYNCHRONIZE` off in production.

## 1.5.0: Website leads

### Added
- A **Leads** page for Tethr admins and HR, showing who asked for a call on tethrhq.com: contact details, the enquiry, the booked time and the meeting link.
- Lead follow-up with a status (New, Unverified, Call booked, Contacted, Closed) and notes.
- Slack alerts for each new lead and each booked call.
- A server-to-server endpoint the website uses to record leads.

### Changed
- Book a call enquiries can be stored in the HRMS instead of Notion. Leads already in Notion stay there.

### Upgrade notes
- Run migration `1793770000000-WebsiteLeads`.
- Set `WEBSITE_LEADS_TOKEN` on the API and the same value as `HRMS_LEADS_TOKEN` on the website. Clearing the website value switches back to Notion.
- Set `SLACK_WEBHOOK_URL` on the API to receive the alerts.

## 1.4.0: Custom apply links

### Added
- A job posting can send applicants to an outside form, such as a Google Form, instead of the HRMS application form. Applications sent to an outside form do not appear in the HRMS.

### Changed
- Job postings are now described as **Published** or **Unpublished**, and the action is **Unpublish**.

### Upgrade notes
- Run migration `1793760000000-JobPostingApplyUrl`.

## 1.3.0: Job postings on tethrhq.com

### Added
- Tethr admins and HR can post a role from **Hiring → Job postings** without a client hiring request.
- Postings carry careers-page details: tagline, responsibilities, requirements, employment type, location, team and pay period.
- A **Show on tethrhq.com** switch publishes a role to the careers page through a public jobs feed.
- Each direct posting names the workspace the new hire joins.

### Upgrade notes
- Run migration `1793750000000-DirectJobPostings`.

## 1.2.1: Stability fixes

### Fixed
- Each API process now limits its database connections (`DATABASE_POOL_MAX`, default 5), so live requests no longer fail when the shared pool runs out.
- Admin attendance shows hours and minutes instead of decimals, so short sessions no longer read `0.00`.

## 1.2.0: Faster screens and a new home

### Added
- Docker images for self-hosting the API and the web app.

### Changed
- Screens you have already visited appear immediately and refresh in the background.
- Fewer database round trips per request, and a faster workspace members list.
- The web app moved to **app.tethrhq.com**; old links redirect there.

## 1.1.1: Profile card fix

### Fixed
- Long work emails stay inside the profile identity card.
- Finished probation shows as **Completed** instead of "0 days left".

## 1.1.0: Check-in and attendance

### Added
- Attendance history with a 20-week activity grid, weekly total, daily average and days worked.

### Changed
- Check-in and check-out respond as soon as you tap.
- Durations read as hours and minutes.

### Fixed
- The live timer keeps running when the device and server clocks differ.
- Sessions are filed on the workspace's local date, not the UTC date.

## 1.0.0: Internal launch

### Added
- Password recovery: admins issue a one-time password, and new logins set their own password at first sign-in.
- A change password page.
- A CNIC (national ID) field, visible to authorised HR roles only.
- A live check-in card showing current status, elapsed time and today's total.
- Finance logins.

### Changed
- Tighter access to sensitive data: national ID, health details and salary are limited to the roles that need them.
- HR and Finance users have self-service access.
- Client management moved under **Settings**.
- Sign-in and sign-up are rate limited, and the API accepts requests only from approved web addresses.

### Fixed
- Layout problems on the employee profile, the leave page and the add-user window.

## 0.6.0: Onboarding links and employee logins

### Added
- A multi-step employee intake form that new hires fill in from a shared link.
- Short, shareable onboarding links.
- Employee login creation with a generated password, shown once with a copy button.

### Fixed
- Form submissions and file uploads work with the short links.
- Duplicate logins show a clear message.

## 0.5.0: Employee phone app

### Added
- A Tethr favicon and browser tab title.

### Changed
- The employee portal is now five screens (Home, Attendance, Leave, Payslips, Profile) with a bottom bar on phones.
- Check in and check out sit at the top of the home screen.
- The workspace color picker is grouped by hue, has a live preview and is shown only to admins.

### Fixed
- Blank fields on the employee profile page.

## 0.4.0: Attendance, reporting lines and mobile

### Added
- **Time & attendance** for admins: time entries, manual hours and timesheet approval.
- A full-page employee record with tabs, plus directory search and filters.
- Step-by-step onboarding for employees and workspaces.
- A manager picker with effective dates, and drag-and-drop restructuring on the org chart.

### Changed
- The app works on phones: drawer navigation, compact table rows and an employee home organised by tool.
- Sign-in opens your last workspace without asking you to choose.

### Fixed
- Attendance actions now check permissions.
- Large org charts display correctly.

## 0.3.0: Dashboards and org chart

### Added
- A dashboard with charts and widgets you can add, remove and resize, with defaults for Tethr, client and employee users.
- A Getting started checklist.
- An employee org chart.
- `Ctrl K` / `⌘K` to jump to search.
- Employees can change their own profile photo.

### Changed
- Switching workspaces no longer asks for your password again.

### Fixed
- Refreshing or opening a direct link no longer shows a "not found" page.

## 0.2.0: Employee onboarding

### Added
- A three-step employee onboarding wizard.
- Employee photos set by admins.
- A more compact employee detail panel.

### Fixed
- Larger image uploads no longer fail.

## 0.1.0: Workspaces and clients

### Added
- A Tethr admin account in every new client workspace.
- One email can belong to several workspaces.
- Clients as their own record, each able to own several workspaces.
- Top navigation and a brand color for each workspace.
- Encrypted connections to hosted databases.

### Changed
- Workspace names must be unique, and each email can create one workspace through sign-up.
