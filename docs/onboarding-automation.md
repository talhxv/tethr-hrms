# Onboarding automation: moving the n8n workflow from Notion to the HRMS

For: whoever maintains the n8n **Onboarding Automation** workflow.

**Short version:** the HRMS now calls your workflow with a body that **looks like
the Notion page you already read**. It includes `data.properties` with the same
property names, and `Status` set to the same "… - Review" values. The Switch, the
client and employment-type branches, the salary sub-workflow, the Apps Script
calls and the Slack messages keep working.

You change three things:

1. Point the trigger at the HRMS.
2. Read CNIC, address and bank details from the request instead of the Google
   Sheet.
3. Report back to the HRMS instead of updating Notion.

One branch goes away completely: the HRMS sends its own onboarding form, so
*Employee Record* is gone.

---

## The flow now

| Step | Who starts it | Your Switch sees `Status` | What you do (as today) | Report back |
|---|---|---|---|---|
| **Offer** | Automatically when HR sends the offer in the HRMS (HR can re-send) | `Offer Letter - Review` | Apps Script makes the offer letter from the client and employment-type template and **emails it**. Also put **`body.portal.inviteUrl`** in the email: it's the link to the candidate's onboarding portal. | `documentUrl` = the letter, `folderUrl` |
| ~~Employee record~~ | — | — | **Delete this branch.** The candidate fills in the HRMS form in the portal after accepting. | — |
| **Contract** | HR, once the candidate has accepted and sent their form | `Contract Letter - Review` | As today: salary sub-workflow, contract template, Apps Script. CNIC and address come from the request now. | `documentUrl` = contract, `ndaUrl` = NDA |
| **Salary letter** | HR | `Salary Letter - Review` | As today: Bank Al Habib account opening letter. The branch and "has account" answers come from the request now. | `documentUrl` = the letter |

The candidate **accepts the offer and signs the contract in the HRMS portal**.
Email replies aren't needed. If the contract is also emailed, that's fine.

---

## Node-by-node changes

### 1. `Webhook`

- Copy its **production URL** into HRMS → **Settings → Automations → Webhook URL**,
  tick *Turn on*, and save.
- Authentication: **Header Auth**, header `Authorization`, value
  `Bearer <shared secret>`. The secret comes from Talha privately, never in Slack.
- Respond: **Immediately**. The HRMS waits at most 15 seconds for a 2xx.

### 2. `Switch`

Nothing to change. `{{ $json.body.data.properties.Status.select.name }}` is
`Offer Letter - Review`, `Contract Letter - Review` or `Salary Letter - Review`.
The `Employee Record - Review` output never fires, so remove it with its branch:
`Edit Fields6`, `HTTP Request - To AppScript2`, `If - HTTPS worked3`,
`Stage set to "Employee Record - Sent"`, `Success message2` and `Fail message7`.

### 3. `Switch - Client` / `Switch - Client1`

`Client.relation[0].id` is now the **HRMS workspace id** of the employer, not the
Notion page id. Either:
- swap the three values for the HRMS workspace ids (Talha can send them), or
- switch on `{{ $json.body.data.properties.Client.relation[0].name }}` against
  the workspace names `Tethr`, `PwrTech` and `SynAck Solutions`.

### 4. Everything reading `data.properties` (Edit Fields …, If …, Switch - Emp Type …, salary sub-workflow calls)

Nothing to change. These properties are sent with the same names and shapes:

| Property | Notes |
|---|---|
| `Full Name` (`title[0].plain_text` / `.text.content`) | |
| `Role / Title` (`rich_text[0]…`) | |
| `Personal Email` (`.email`) | |
| `Salary (USD)` / `Salary (PKR)` (`.number`) | **Monthly**, as in Notion. Only the offer's own currency is filled; the other is `null`. If `If - Salary exists` needs both, change it to *either*. |
| `Employment Type` (`select.name`) | `Full-Time`, `Part-Time` or `Intern` |
| `Alt-ID` (`rich_text[0].text.content`) | The HRMS Employee ID. HR must set it before the contract step can run. |
| `Part Time Start Date` / `Part Time End Date` (`date.start`) | |
| `Docs Drive` (`.url`) | The folder you reported last time |

`validTILL`: keep computing it, or use `{{ $json.body.offer.validTill }}`. That's
the date the offer really expires in the HRMS (2 days by default).

### 5. `Get row(s) in sheet` / `Get row(s) in sheet1` (Google Sheet lookups)

**Replace them.** The same columns are in the request under `body.form`:

| Sheet column (as you read it) | In the request |
|---|---|
| `CNIC (Format: XXXXX-XXXXXXX-X)` | `{{ $('Webhook').item.json.body.form['CNIC (Format: XXXXX-XXXXXXX-X)'] }}` |
| `Complete Home Address` | `…body.form['Complete Home Address']` |
| `City` | `…body.form.City` |
| `Branch Address` | `…body.form['Branch Address']` |
| `Branch Code` | `…body.form['Branch Code']` |
| `Do you have a Bank Al Habib account?` | `…body.form['Do you have a Bank Al Habib account?']` (`Yes` / `No`) |
| `Employee ID` | `…body.form['Employee ID']` |

The simplest swap: change each *Get row(s) in sheet* node into a **Set** node
that outputs `{{ $('Webhook').item.json.body.form }}`. Then `If` / `If3`
(`Object.keys($json).length > 0`), `Edit Fields14` and `Edit Fields16` work as
they are. `body.form` is `null` until the candidate has sent their form, but the
HRMS won't run the contract or salary step before that anyway.

### 6. `Stage set to "…"` Notion nodes → one HTTP Request each

Replace `Stage set to "Offer Letter - Sent"`, `Stage set to "Offer Letter - Sent"1`
(the contract branch) and `Stage set to "Salary Letter - Generated"` with an
**HTTP Request**:

- Method `POST`, URL `{{ $('Webhook').item.json.body.callback.url }}`
- Header `Authorization: Bearer <shared secret>` (same Header Auth credential)
- JSON body:

```json
{
  "runId": "{{ $('Webhook').item.json.body.runId }}",
  "status": "succeeded",
  "documentUrl": "{{ $json.docUrl }}",
  "folderUrl": "{{ $json.folderUrl }}",
  "message": "Offer letter sent"
}
```

Use whatever your Apps Script returns for the document link. The callback accepts
`documentUrl` (main document), `ndaUrl` (contract step), and `folderUrl` or
`documentsFolderUrl`. Extra fields are ignored.

On the **Fail message** branches, also POST
`{"runId": "…", "status": "failed", "message": "<what went wrong>"}` so HR sees it
in the HRMS. Keep the Slack messages if you like.

For the Bank Al Habib "already has an account" path (`If2` → `Send a message5`),
POST `{"runId": "…", "status": "succeeded", "message": "Already has a Bank Al Habib account; no letter needed"}`.

Responses:
- `200`: OK.
- `400`: bad body; the message names the field.
- `401`: wrong secret.
- `404`: unknown run.
- `503`: not configured.

A repeat call is harmless.

---

## Everything else in the request

Besides the Notion-shaped `data` and the sheet-shaped `form`, the body carries
the same facts in plain fields, if you'd rather use those in new nodes:

```json
{
  "version": 3,
  "runId": "…",
  "step": "offer | contract | salaryLetter",
  "employer": { "organizationId": "…", "name": "PwrTech" },
  "candidate": { "fullName": "Alex Morgan", "firstName": "Alex", "lastName": "Morgan", "personalEmail": "…", "phone": "…" },
  "offer": {
    "jobTitle": "…", "employmentBasis": "fullTime|partTime|intern", "employmentType": "Full-Time",
    "currency": "USD", "monthlySalary": 1000, "annualSalary": 12000,
    "startDate": "2026-12-15", "probationDays": 90, "noticePeriodDays": 30,
    "partTimeStartDate": null, "partTimeEndDate": null,
    "validUntil": "2026-11-27T10:00:00.000Z", "validTill": "November 27, 2026"
  },
  "employee": { "id": "…", "employeeNumber": "TTR-045" },
  "personal": { "nationalId": "…", "address": "…", "city": "…", "hasBankAlHabibAccount": "No", "bankBranchAddress": "…", "bankBranchCode": "…" },
  "portal": { "inviteUrl": "https://app.tethrhq.com/invite/…", "inviteExpiresAt": "…" },
  "documents": { "offerLetterUrl": null, "contractUrl": null, "ndaUrl": null, "salaryLetterUrl": null, "documentsFolderUrl": null },
  "callback": { "url": "https://api.tethrhq.com/automations/onboarding/callback", "method": "POST" }
}
```

`portal.inviteUrl` is only filled on the offer step. **Treat it like a password:**
email it to the candidate, and don't log it or post it to Slack.

Requests also carry `X-HRMS-Signature: sha256=<HMAC of the body>` and
`X-HRMS-Delivery: <runId>` if you want to verify or de-duplicate.

---

## HRMS side (Talha)

1. API environment variables (Coolify):
   - `ONBOARDING_AUTOMATION_SECRET` (`openssl rand -hex 32`)
   - `PUBLIC_API_URL=https://api.tethrhq.com`
   - `PUBLIC_APP_URL=https://app.tethrhq.com`
   - optionally `PRE_HIRE_OFFER_VALID_DAYS` (default 2)
2. Apply migration `1793730000000-PreHireOnboarding` on its own. It adds three
   tables and three offer columns.
3. Redeploy the API and the web app; connect the webhook in Settings → Automations.
4. Test on a dummy candidate before the first real offer.

Until n8n is connected, HR can run everything by hand from the onboarding panel:
copy the invite link, and paste document links.
