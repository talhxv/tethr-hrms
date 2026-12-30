# Onboarding automation: how the HRMS and the n8n workflow talk

**For:** whoever maintains the n8n **Onboarding Automation** workflow.
**From:** Tethr HR. Questions to hr@tethrhq.com.

## In one paragraph

HR runs onboarding from the HRMS (Hiring → Candidates → the candidate's onboarding panel).
For each step the HRMS calls the workflow's webhook with a JSON body (**version 5**). The
body gives each fact once, in plain fields, and only on the step that uses it. The workflow
makes the documents, then posts **one callback** to the HRMS with the links. There are two
steps: **offer** and **contract**. No NDA is in use.

## The two steps

**offer: offer letter, saved as a Gmail draft, with the portal link in it.** HR creating an
offer in the HRMS starts this step. The workflow makes the offer letter and saves the email as a
**Gmail draft** for HR to review and send. That email must include `portalInviteUrl`: the
candidate's link into their HRMS portal, where they set a password and accept the offer. It is
the only email the candidate needs; the HRMS no longer sends a separate portal invite. HR sends
the draft from Gmail and clicks **Mark sent** in the HRMS. If the candidate opens the link
first, the HRMS counts the offer as sent by itself. Treat the link like a password: put it in
the email, never in Slack or logs.

**contract: contract and salary account letter.** It starts **by itself** as soon as the new
hire sends their onboarding form (HR can also start it again). One request makes both
documents, and the workflow sends **one callback** at the end with both links. The documents go
to HR first (the HRMS posts them in Slack), never straight to the candidate: HR reviews them,
emails the contract from Gmail, then clicks **Mark contract sent**, which is what lets the
candidate sign in their portal. The workflow must not email the contract to the candidate.

**Salaries are monthly**, in the employer's currency: **PKR for Tethr hires, USD for client
placements** (PwrTech, SynAck). HR does not choose it; it is each workspace's default currency.
`offer.currency` says which one it is, and its figure (`monthlySalaryPkr` or
`monthlySalaryUsd`) is always set. The other figure is `null` unless HR stated one: **the
workflow works out the other currency itself**. (Hires from before 31 Dec 2026 may still carry
both figures.)

## What the workflow receives

`POST` to the webhook, `Content-Type: application/json`, with these headers:

- `Authorization: Bearer <shared secret>` (turn on Header Auth on the Webhook node to check it)
- `X-HRMS-Signature: sha256=<HMAC-SHA256 of the raw body with the same secret>` (optional
  extra check)
- `X-HRMS-Delivery: <run id>`

### offer step

```json
{
  "version": 5,
  "runId": "8a6b7b0e-…",
  "step": "offer",
  "requestedAt": "2026-12-09T10:00:00.000Z",
  "callbackUrl": "https://api.tethrhq.com/automations/onboarding/callback",
  "employer": { "name": "PwrTech", "clientId": "<the id your client switch matches>" },
  "candidate": {
    "fullName": "Alex Morgan",
    "firstName": "Alex",
    "lastName": "Morgan",
    "personalEmail": "alex@example.com"
  },
  "offer": {
    "jobTitle": "Product Engineer",
    "employmentType": "Full-Time",
    "currency": "USD",
    "monthlySalaryUsd": 1800,
    "monthlySalaryPkr": null,
    "startDate": "2027-01-04",
    "probationDays": 90,
    "noticePeriodDays": 30,
    "partTimeStartDate": null,
    "partTimeEndDate": null,
    "validTill": "December 11, 2026"
  },
  "documentsFolderUrl": null,
  "portalInviteUrl": "https://app.tethrhq.com/invite/…"
}
```

- `employmentType` is `Full-Time`, `Part-Time` or `Intern`. The part-time dates are
  `YYYY-MM-DD`, or null when not part-time.
- `validTill` is when the offer and its portal link run out, in the format the letter prints.
- `documentsFolderUrl` is null on the first offer. When HR runs the offer step again it holds
  the folder the first run made, so you can reuse it instead of making a second one.
- `portalInviteUrl` is null only when the candidate's email already belongs to an employee
  login. Leave the link out of the email then.

### contract step

The same fields, without `portalInviteUrl`, plus:

```json
{
  "step": "contract",
  "employeeNumber": "TE-PWR-0013",
  "documentsFolderUrl": "https://drive.google.com/drive/folders/…",
  "personal": {
    "nationalId": "12345-1234567-1",
    "address": "House 12, Street 4, Model Town, Lahore, 54000, Pakistan",
    "city": "Lahore",
    "hasBankAlHabibAccount": "No",
    "bankBranchAddress": "Main Boulevard, Gulberg, Lahore",
    "bankBranchCode": "0042"
  }
}
```

- `employeeNumber` is made by the HRMS in the employer's series (`TE-<code>-<4 digits>`).
- `personal` is what the new hire typed in the HRMS onboarding form. `hasBankAlHabibAccount`
  is `Yes` or `No`; on `Yes` no salary letter is needed.

### Changes from version 4

Version 4 sent every fact twice: once in plain fields and once shaped like the old Notion page
(`data.properties`) and Google Sheet (`form`). Version 5 keeps only the plain fields. Re-point
the nodes that read the old shape:

| Version 4                                                                      | Version 5                                          |
| ------------------------------------------------------------------------------ | -------------------------------------------------- |
| `data.properties.Status` (`Offer Letter - Review`, `Contract Letter - Review`) | `step` (`offer`, `contract`)                       |
| `data.properties.Client.relation[0].id`                                        | `employer.clientId`                                |
| `data.properties['Employment Type']`                                           | `offer.employmentType`                             |
| `data.properties['Salary (USD)']`, `['Salary (PKR)']`                          | `offer.monthlySalaryUsd`, `offer.monthlySalaryPkr` |
| `data.properties['Full Name']`, `['Personal Email']`                           | `candidate.fullName`, `candidate.personalEmail`    |
| `data.properties['Role / Title']`                                              | `offer.jobTitle`                                   |
| `data.properties['Part Time Start Date' / 'End Date'].date.start`              | `offer.partTimeStartDate`, `offer.partTimeEndDate` |
| `data.properties['Docs Drive']`                                                | `documentsFolderUrl`                               |
| `data.properties['Alt-ID']`, `form['Employee ID']`                             | `employeeNumber`                                   |
| `data.id` (the Apps Script `pageID`)                                           | `runId`                                            |
| `form['CNIC (Format: XXXXX-XXXXXXX-X)']`                                       | `personal.nationalId`                              |
| `form['Complete Home Address']`, `form.City`                                   | `personal.address`, `personal.city`                |
| `form['Branch Address']`, `form['Branch Code']`                                | `personal.bankBranchAddress`, `personal.bankBranchCode` |
| `form['Do you have a Bank Al Habib account?']`                                 | `personal.hasBankAlHabibAccount`                   |
| `portal.inviteUrl`                                                             | `portalInviteUrl` (offer step only)                |
| `callback.url`                                                                 | `callbackUrl`                                      |

Removed without a replacement, because they repeated another field or were never used:
`event`, `stepLabel`, `requestedByUserId`, `employer.organizationId`, `offer.employmentBasis`,
`offer.annualSalary`, `offer.monthlySalary`, `offer.validUntil`, `offer.acceptedAt`,
`portal.inviteExpiresAt`, `employee`, `candidate.phone`, `personal.bankName`,
`personal.bankAccountNumber`, the `documents` block (only the folder is still sent, as
`documentsFolderUrl`) and `callback.method`.

## What the workflow sends back

One `POST` to `callbackUrl` per run, when the run has finished, with
`Authorization: Bearer <shared secret>` (the same secret the HRMS sends). Anything else is
refused with `401`.

**offer step:**

```json
{
  "runId": "<from the request>",
  "success": true,
  "docUrl": "<the offer letter>",
  "gmailDraftUrl": "https://mail.google.com/mail/u/0/#drafts/<draft id>",
  "folderUrl": "<the hire's Drive folder>"
}
```

**contract step**, one callback with both links:

```json
{
  "runId": "<from the request>",
  "success": true,
  "contractUrl": "<the contract>",
  "salaryLetterUrl": "<the salary account letter>",
  "folderUrl": "<the hire's Drive folder>"
}
```

- **Already has a Bank Al Habib account:** no salary letter. Send the same callback without
  `salaryLetterUrl`, with `message: "Already has a Bank Al Habib account; no letter needed"`.
  The HRMS posts that note in Slack in place of the letter link.
- **Something failed:** send `success: false` with `error` saying what failed, plus any links
  you did make. The HRMS keeps those links, marks the run failed and shows HR the error.
- `docUrl` (or `documentUrl`) still works for the contract instead of `contractUrl`. Apps
  Script's own answer (`{ success, error, docUrl, folderUrl }`) can be forwarded as it is,
  with `runId` added. Fields the HRMS does not know are ignored.

**A "success" without the document is refused.** A contract callback with `success: true` but
no `contractUrl` (or `docUrl`), or an offer callback with neither `docUrl` nor
`gmailDraftUrl`, gets `422` with a message naming the fields that did arrive, for example:
`Expected the contract link in contractUrl (or docUrl). Received: runId, success, contract,
salary.` The run stays open, so send the corrected callback for the same `runId`.

Answers: `200` recorded, `400` bad body (the message names the field), `401` wrong secret,
`404` unknown run, `422` success without the document, `503` not configured. Repeating a
callback for a finished run changes nothing.

If a run never reports back, the HRMS marks it failed after 30 minutes and tells HR to check
hr-alerts. A callback after that is ignored, so HR starts the step again.

## Slack

When the contract run succeeds, the HRMS posts one message with links to the contract, the
salary letter and the Drive folder, asking the HR manager to review them and then send the
contract. You do not need to build it; your own Slack messages are optional.

## What the HRMS checks before it calls you

The HRMS refuses to start a step and tells HR why when:

| Situation                                                   | HRMS message                                                      |
| ----------------------------------------------------------- | ----------------------------------------------------------------- |
| Employer has no client id                                   | "… is not linked to a workflow client yet"                        |
| No monthly salary in the offer's currency                   | "Add the monthly salary first"                                    |
| Contract for an intern at a client (no template)            | "There is no contract template for an intern placed at …"         |
| Client part-time contract without dates                     | "Add the part-time start and end dates first"                     |
| Contract step without a Drive folder                        | "Run the offer step first, or add the folder link by hand"        |
| Employer has no employee ID code (PWR, SYN, TET)            | "… has no employee ID code yet. Add it in Settings → Automations" |
| Contract step before the form or the acceptance             | Clear message per case                                            |
| A second offer for an application that already accepted one | "They have already accepted an offer for this application…"       |

---

## HRMS side (for whoever deploys the HRMS)

1. API environment variables (Coolify): `ONBOARDING_AUTOMATION_SECRET`
   (`openssl rand -hex 32`), `PUBLIC_API_URL=https://api.tethrhq.com`,
   `PUBLIC_APP_URL=https://app.tethrhq.com`, optionally `PRE_HIRE_OFFER_VALID_DAYS`
   (default 2). For "Email the link again": `RESEND_API_KEY` and `EMAIL_FROM`
   (otherwise HR copies the link by hand).
2. Migrations up to `1793800000000-MonthlyOfferSalaryAndContractSending`, one at a time.
   Version 5 of the payload needs no migration.
3. Redeploy API and web. In Settings → Automations: webhook URL, and for each employer the
   client id, the **employee ID code** and the **next number** (PwrTech `PWR`, SynAck `SYN`,
   Tethr `TET`), then turn it on.
4. Version 5 changes the request body, so deploy it together with the workflow's re-pointed
   nodes (the table above), and test with a dummy candidate first.

Until n8n is connected, HR can run everything by hand from the onboarding panel: copy the
portal link into their own offer email, and paste document links.
