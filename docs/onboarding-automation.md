# Onboarding automation: running the n8n workflow from the HRMS instead of Notion

**For:** whoever maintains the n8n **Onboarding Automation** workflow.
**From:** Tethr HR. Questions to hr@tethrhq.com.

## In one paragraph

Today HR starts each step from the Notion **Employees** database (set Status, press
_Start Automation_). From now on HR starts the same steps from the HRMS (Hiring →
Candidates → the candidate's onboarding panel). The HRMS calls **your existing
webhook** with a body that **looks exactly like the Notion page you read today**:
same property names, same `Status` values, both salaries filled, and `Client`
carrying the same client ids your Switch nodes already match. So the Switches, the
templates, the salary sub-workflow, Apps Script and Slack all stay as they are.
**You change four things** (below). The documents, Gmail drafts and Slack messages
come out exactly as today.

**Offer timing in the HRMS:** HR creates the offer in the Candidates page; that
creates an internal draft and asynchronously asks this workflow to prepare a
Gmail draft. HR opens and sends that email in Gmail. Only after sending does HR
click **Mark sent** in the HRMS. Creating an offer never sends an email, and
**Mark sent** only records that HR has sent it; it does not call Gmail.

**Two steps, not three.** **offer** (offer letter and portal invite) and
**contract**. The contract step now makes the contract **and** the salary account
letter in one run (see "The contract step makes both letters"). No NDA is in use. There is no
separate salary-letter step and no `Salary Letter - Review` status.

**Contract timing in the HRMS:** the contract step starts **by itself** as soon as
the new hire sends their onboarding form, so `requestedByUserId` is `null` on those
runs. HR can still start it again from the onboarding panel. The documents go to HR
first (the Slack message), never straight to the candidate: HR reviews them, emails
the contract from Gmail, then clicks **Mark contract sent**, which is what
lets the candidate sign in their portal. The workflow keeps doing what it does today
(save to Drive, post to Slack) and must not email the contract to the candidate.

**Salaries are monthly.** HR now enters the offer as a monthly salary.
`offer.monthlySalary`, `Salary (USD)` and `Salary (PKR)` are the monthly figures the
letters print, as before; `offer.annualSalary` is still sent and is simply that × 12.

## What stays the same

- The Webhook trigger and the "Respond immediately" setting.
- `Switch` on `Status`: the HRMS sends `Offer Letter - Review` or
  `Contract Letter - Review`. It never sends `Salary Letter - Review`: the contract run
  carries on into the salary letter by itself.
- `If - Salary exists`: the HRMS always sends **both** `Salary (USD)` and `Salary (PKR)`
  (monthly), and won't start a step without them.
- The offer callback should include `gmailDraftUrl` pointing to the draft created
  by Gmail. The HRMS stores it separately from `docUrl` and shows **Open Gmail
  draft** on the candidate. If the callback omits it, HR can open Gmail's Drafts
  folder from that screen.
- `Switch - Client` / `Switch - Client1`: `Client.relation[0].id` is the **same client id**
  you match today. HR enters it per employer in HRMS Settings → Automations.
- `Switch - Emp Type…`: `Employment Type` is `Full-Time`, `Part-Time` or `Intern`.
- Salary sub-workflow, templates, Apps Script calls, Gmail drafts, Slack messages.
- `Alt-ID` (the employee ID). The HRMS now makes it itself, in the same format as the Notion
  sheet: `TE-<client code>-<4 digits>`, for example `TE-PWR-0013`, counting up per client.
  Nobody types it in. It arrives already filled in, `Part Time Start Date` / `Part Time End Date`,
  `Docs Drive` (the folder you reported back on the offer step).

## The four changes

### 1. Replace the three Notion "Stage set to …" nodes with a call back to the HRMS

The HRMS keeps track of each step itself, so instead of updating the Notion page,
tell the HRMS the step finished. Replace each node with an **HTTP Request** node:

| Replace                                                                      | Sits after                  | Then continues to (unchanged) |
| ---------------------------------------------------------------------------- | --------------------------- | ----------------------------- |
| `Stage set to "Offer Letter - Sent"`                                         | `If - HTTPS worked` (true)  | `Success message`             |
| `Stage set to "Salary Letter - Generated"` (the **end** of the contract run) | `If - HTTPS worked2` (true) | `Send a message4`             |

`Stage set to "Offer Letter - Sent"1` (after `If - HTTPS worked1`) is **not** replaced
by a callback: the contract run is not finished yet. See the next section.

HTTP Request settings:

- Method `POST`
- URL `{{ $('Webhook').item.json.body.callback.url }}`
- Header `Authorization` = `Bearer <shared secret>` (a Header Auth credential; HR
  gives you the secret privately, never in Slack)
- Body (JSON), forwarding what Apps Script returned plus the run id:

```
{{ { runId: $('Webhook').item.json.body.runId, ...$('HTTP Request - To AppScript').item.json } }}
```

For the offer, forward the Apps Script node `HTTP Request - To AppScript` and
include `gmailDraftUrl` from the Gmail draft node's returned draft id, for example
`https://mail.google.com/mail/u/0/#drafts/<draft-id>`. For the contract run, see
the next section. The HRMS reads `success`, `error`, `docUrl`, `gmailDraftUrl`,
`salaryLetterUrl` and `folderUrl` and ignores the rest (an `ndaUrl` is accepted but
not shown anywhere, since there is no NDA). **Keep the Slack
success messages after it** (or drop them: the HRMS now posts the document links
itself, see "Slack").

### The contract step makes both letters

One `Contract Letter - Review` request does all of this, in order, with **one**
callback at the end:

1. The contract, as today (`HTTP Request - To AppScript1`). There is no NDA.
2. Straight on to the salary letter, as today's `Salary Letter - Review` branch does
   (the salary calculation, the bank-account questions, `HTTP Request`), **without**
   going back to Notion or waiting for another status.
3. One callback to the HRMS:

```
{{ {
  runId: $('Webhook').item.json.body.runId,
  success: true,
  docUrl: <the contract link>,
  salaryLetterUrl: <the salary letter link>,
  folderUrl: <the Drive folder link>
} }}
```

- **Already has a Bank Al Habib account:** no salary letter is made. Still send the one
  callback with `success: true`, no `salaryLetterUrl`, and
  `message: "Already has a Bank Al Habib account; no letter needed"`. The HRMS posts
  that note in Slack in place of the letter link.
- **Something fails part-way** (say the contract was made but the salary letter was not):
  send `success: false` with `error` saying what failed, and include any links you did
  make (`docUrl`). The HRMS keeps those links on the candidate, marks the run
  failed, and HR runs the step again. Re-running makes the documents again, so delete
  the earlier copies in Drive first if you do not want duplicates.

### Slack: the HRMS posts the document links

When the contract run succeeds, the HRMS posts one message in Slack with links to the
contract, the salary letter and the Drive folder, asking the HR manager to open
and review each one. It uses the HRMS's own Slack webhook; you do not need to build it.
Your existing Slack success messages are optional now and can stay or go.

### 2. Tell the HRMS when a step fails

On every **Fail message** branch (the salary-letter ones included, since it is now one run),
add the same HTTP Request (before or after the
Slack node), with this body:

```
{{ { runId: $('Webhook').item.json.body.runId, success: false, error: "<what went wrong>" } }}
```

The branches: `Fail message`, `Fail message1`, `Fail message2`, `Fail message3`,
`Fail message4`, `Fail message5`, `Fail message6`, `Fail message8`, `Fail message9`,
`Send a message` and `Onboarding automation fail message`. You can reuse the text
the Slack message already has. HR sees it in the HRMS next to the step.

For the "already has a Bank Al Habib account" path (`If2` → `Send a message5`), send the
final contract callback with `success: true` and no `salaryLetterUrl`, as described above.

If a step never reports back, the HRMS marks it failed after 30 minutes and tells HR
to check hr-alerts, so a missed callback is visible but costs time.

### 3. Read the form answers from the request, not the Google Sheet

Candidates now fill in the HRMS onboarding form instead of the Google Form, so the
"Tethr Employee Record Form (Responses)" sheet no longer gets new rows. The same
answers arrive in the request under **the same column names**, in `body.form`.

Change `Get row(s) in sheet` (contract) and `Get row(s) in sheet1` (the salary letter
part of the contract run) each into a **Set** node that outputs `{{ $('Webhook').item.json.body.form }}`
("JSON output" mode). `If` / `If3`, `Edit Fields14` and `Edit Fields16` then work
unchanged. Keys in `body.form`:

`Employee ID`, `CNIC (Format: XXXXX-XXXXXXX-X)`, `Complete Home Address`, `City`,
`Branch Address`, `Branch Code`, `Do you have a Bank Al Habib account?` (`Yes`/`No`).

### 4. Point the HRMS at the webhook (and lock it)

- Send HR the Webhook node's **production URL**. They paste it in HRMS Settings →
  Automations.
- **Recommended:** turn on **Header Auth** on the Webhook node (header
  `Authorization`, value `Bearer <shared secret>`). Today the webhook accepts a
  request from anyone who knows the URL. The HRMS already sends this header, and
  also `X-HRMS-Signature: sha256=<HMAC of the body>` if you prefer to verify that.

## Not needed any more

- The **Employee Record** branch (`Edit Fields6` → `HTTP Request - To AppScript2` →
  …). The HRMS sends its own form, so this branch never fires. Leave it or delete it.
- The Notion **"Stage = Offer"** automation that copies a candidate into Employees:
  the HRMS does this when HR sends an offer.

## What the HRMS checks before it calls you

These used to make the workflow stop without a message, or print blanks. The HRMS
now refuses to start the step and tells HR why:

| Situation                                                                   | HRMS message                                                      |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Employer has no client id                                                   | "… is not linked to a workflow client yet"                        |
| Salary missing in USD or PKR                                                | "Add the monthly salary in both USD and PKR first"                |
| Contract for an intern at a client (no template)                            | "There is no contract template for an intern placed at …"         |
| Client part-time contract without dates                                     | "Add the part-time start and end dates first"                     |
| Contract step without a Drive folder (it files the salary letter there too) | "Run the offer step first, or add the folder link by hand"        |
| Employer has no employee ID code (PWR, SYN, TET)                            | "… has no employee ID code yet. Add it in Settings → Automations" |
| Contract step before the form / acceptance                                  | Clear message per case                                            |

## Questions for you

1. **Client ids:** please confirm which id in `Switch - Client` is Tethr, PwrTech
   and SynAck Solutions, so HR can enter them per employer.
2. **Apps Script and Notion:** the contract call passes `pageID`
   (`body.data.id`). From the HRMS that is the run id, not a Notion page. Does any
   Apps Script use it, or write anything else back to Notion (for example
   "Docs Drive")? If so, that write needs to come out.
3. **Salaries:** the HRMS sends the **monthly** amount in both currencies. Is that
   what the sub-workflow expects, as in Notion?
4. **Offer validity:** you compute "valid till" as today + 2 days. The HRMS sends the
   real expiry as `body.offer.validTill` (same format, 2 days by default). Fine to
   keep yours, or switch to it.
5. **Portal link:** the candidate accepts the offer in the HRMS portal, and HR emails
   the portal invite from the HRMS. If you'd rather put it in the offer draft, it is in
   `body.portal.inviteUrl`. Treat it like a password: don't log it or post it to Slack.
6. **Testing:** can we run against a **copy** of the workflow first, so the Notion
   flow keeps working until we switch over?

## Reference: the request body

Besides the Notion-shaped `data` and the sheet-shaped `form`, the body carries the
same facts in plain fields (`version` 4):

```json
{
  "version": 4,
  "runId": "…",
  "step": "offer | contract",
  "employer": { "organizationId": "…", "name": "PwrTech" },
  "candidate": {
    "fullName": "Alex Morgan",
    "firstName": "Alex",
    "lastName": "Morgan",
    "personalEmail": "…",
    "phone": "…"
  },
  "offer": {
    "jobTitle": "…",
    "employmentBasis": "fullTime|partTime|intern",
    "employmentType": "Full-Time",
    "currency": "USD",
    "annualSalary": 12000,
    "monthlySalary": 1000,
    "monthlySalaryUsd": 1000,
    "monthlySalaryPkr": 280000,
    "startDate": "2026-12-15",
    "probationDays": 90,
    "noticePeriodDays": 30,
    "partTimeStartDate": null,
    "partTimeEndDate": null,
    "validUntil": "2026-11-30T10:00:00.000Z",
    "validTill": "November 30, 2026"
  },
  "employee": { "id": "…", "employeeNumber": "TTR-045" },
  "personal": {
    "nationalId": "…",
    "address": "…",
    "city": "…",
    "hasBankAlHabibAccount": "No",
    "bankBranchAddress": "…",
    "bankBranchCode": "…"
  },
  "portal": { "inviteUrl": "…", "inviteExpiresAt": "…" },
  "documents": {
    "offerLetterUrl": null,
    "contractUrl": null,
    "ndaUrl": null,
    "salaryLetterUrl": null,
    "documentsFolderUrl": null
  },
  "callback": {
    "url": "https://api.tethrhq.com/automations/onboarding/callback",
    "method": "POST"
  },
  "data": { "id": "<runId>", "properties": { "Status": {}, "Full Name": {}, "…": {} } },
  "form": { "Employee ID": "TTR-045", "CNIC (Format: XXXXX-XXXXXXX-X)": "…", "…": "…" }
}
```

Callback answers: `200` OK, `400` bad body (the message names the field), `401`
wrong secret, `404` unknown run, `503` not configured. A repeat call is harmless.

---

## HRMS side (for whoever deploys the HRMS)

1. API environment variables (Coolify): `ONBOARDING_AUTOMATION_SECRET`
   (`openssl rand -hex 32`), `PUBLIC_API_URL=https://api.tethrhq.com`,
   `PUBLIC_APP_URL=https://app.tethrhq.com`, optionally `PRE_HIRE_OFFER_VALID_DAYS`
   (default 2). For "Email portal invite": `RESEND_API_KEY` and `EMAIL_FROM`
   (otherwise HR copies the link by hand).
2. Apply migrations `1793730000000-PreHireOnboarding`,
   `1793740000000-OnboardingWorkflowFit`, `1793780000000-OfferEngagementColumns`,
   `1793790000000-OfferGmailDraftLink` and `1793800000000-MonthlyOfferSalaryAndContractSending`,
   one at a time. The last one restates existing offers per month (÷ 12) and adds
   the "contract sent" date. The offer-column
   repair is idempotent on databases where those columns already exist.
3. Redeploy API and web. In Settings → Automations: webhook URL, and for each employer the
   client id, the **employee ID code** and the **next number** (carrying on from Notion:
   PwrTech `PWR` next 13, SynAck `SYN` next 6, Tethr `TET` next 8), then turn it on.
4. Test with a dummy candidate against the copy of the workflow before the first real
   offer.

Until n8n is connected, HR can run everything by hand from the onboarding panel:
copy the invite link, and paste document links.
