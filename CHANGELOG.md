# Tethr HRMS release notes

Major features and changes, newest first.

**Scope.** These notes cover one maintainer's work (`talhxv`). Finance, the hiring pipeline, the interface rebuild and the reliability work by other contributors are in the git history and are not listed here.

**Versioning.** [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`. A minor release adds features, a patch release only fixes them, and `0.x` covers the period before the internal launch. Versions were assigned from the commit history on 1 December 2026, so there are no matching git tags and the package versions do not carry them. Dates are commit dates, not deployment dates.

| Version | Date | Release |
|---|---|---|
| 1.4.0 | 1 Dec 2026 | Custom apply links |
| 1.3.0 | 1 Dec 2026 | Job postings on tethrhq.com |
| 1.2.1 | 26 Nov 2026 | Stability fixes |
| 1.2.0 | 24 Nov 2026 | Faster screens and a new home |
| 1.1.1 | 23 Nov 2026 | Profile card fix |
| 1.1.0 | 18 Nov 2026 | Check-in and attendance |
| 1.0.0 | 17 Nov 2026 | Internal launch |
| 0.6.0 | 3 Nov 2026 | Onboarding links and employee logins |
| 0.5.0 | 15 Sep 2026 | Employee phone app |
| 0.4.0 | 6 Sep 2026 | Attendance, reporting lines and mobile |
| 0.3.0 | 3 Sep 2026 | Dashboards and org chart |
| 0.2.0 | 28 Aug 2026 | Employee onboarding |
| 0.1.0 | 26 Aug 2026 | Workspaces and clients |

---

## 1.4.0: Custom apply links

*1 December 2026*

### Added
- A job posting can send applicants to an outside form, such as a Google Form, instead of the HRMS application form. Applications sent to an outside form do not appear in the HRMS.

### Changed
- Job postings are now described as **Published** or **Unpublished**, and the action is **Unpublish**.

### Upgrade notes
- Run migration `1793760000000-JobPostingApplyUrl`.

## 1.3.0: Job postings on tethrhq.com

*1 December 2026*

### Added
- Tethr admins and HR can post a role from **Hiring → Job postings** without a client hiring request.
- Postings carry careers-page details: tagline, responsibilities, requirements, employment type, location, team and pay period.
- A **Show on tethrhq.com** switch publishes a role to the careers page through a public jobs feed.
- Each direct posting names the workspace the new hire joins.

### Upgrade notes
- Run migration `1793750000000-DirectJobPostings`.

## 1.2.1: Stability fixes

*26 November 2026*

### Fixed
- Each API process now limits its database connections (`DATABASE_POOL_MAX`, default 5), so live requests no longer fail when the shared pool runs out.
- Admin attendance shows hours and minutes instead of decimals, so short sessions no longer read `0.00`.

## 1.2.0: Faster screens and a new home

*24 November 2026*

### Added
- Docker images for self-hosting the API and the web app.

### Changed
- Screens you have already visited appear immediately and refresh in the background.
- Fewer database round trips per request, and a faster workspace members list.
- The web app moved to **app.tethrhq.com**; old links redirect there.

## 1.1.1: Profile card fix

*23 November 2026*

### Fixed
- Long work emails stay inside the profile identity card.
- Finished probation shows as **Completed** instead of "0 days left".

## 1.1.0: Check-in and attendance

*18 November 2026*

### Added
- Attendance history with a 20-week activity grid, weekly total, daily average and days worked.

### Changed
- Check-in and check-out respond as soon as you tap.
- Durations read as hours and minutes.

### Fixed
- The live timer keeps running when the device and server clocks differ.
- Sessions are filed on the workspace's local date, not the UTC date.

## 1.0.0: Internal launch

*17 November 2026*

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

*27 October to 3 November 2026*

### Added
- A multi-step employee intake form that new hires fill in from a shared link.
- Short, shareable onboarding links.
- Employee login creation with a generated password, shown once with a copy button.

### Fixed
- Form submissions and file uploads work with the short links.
- Duplicate logins show a clear message.

## 0.5.0: Employee phone app

*9 to 15 September 2026*

### Added
- A Tethr favicon and browser tab title.

### Changed
- The employee portal is now five screens (Home, Attendance, Leave, Payslips, Profile) with a bottom bar on phones.
- Check in and check out sit at the top of the home screen.
- The workspace color picker is grouped by hue, has a live preview and is shown only to admins.

### Fixed
- Blank fields on the employee profile page.

## 0.4.0: Attendance, reporting lines and mobile

*4 to 6 September 2026*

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

*30 August to 3 September 2026*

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

*28 August 2026*

### Added
- A three-step employee onboarding wizard.
- Employee photos set by admins.
- A more compact employee detail panel.

### Fixed
- Larger image uploads no longer fail.

## 0.1.0: Workspaces and clients

*12 to 26 August 2026*

### Added
- A Tethr admin account in every new client workspace.
- One email can belong to several workspaces.
- Clients as their own record, each able to own several workspaces.
- Top navigation and a brand color for each workspace.
- Encrypted connections to hosted databases.

### Changed
- Workspace names must be unique, and each email can create one workspace through sign-up.
