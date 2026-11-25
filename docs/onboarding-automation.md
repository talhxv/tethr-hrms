# Pre-hire onboarding and the n8n workflow

For: whoever maintains the n8n onboarding workflow, and Tethr HR.

## The flow

1. **Offer sent:** HR sends an offer in **Hiring → Candidates**. The HRMS creates a
   restricted *pre-hire* login for the candidate in the employer's workspace and asks
   n8n to email the offer and a portal invite link from hr@.
2. **Accept:** the candidate opens the link, chooses a password, and accepts in the
   portal by typing their full name. The hire is completed automatically: the
   employee record is created and the salary recorded.
3. **Onboarding form:** the candidate fills in the HRMS onboarding form in the portal.
   It fills their employee record. There is no Google Form any more.
4. **Contract and NDA:** HR runs *Draft contract & NDA*, n8n drafts them, and the
   candidate reads and signs them in the portal.
5. **Salary account letter:** HR runs it; n8n generates the bank letter.
6. **Activate:** HR clicks **Activate as employee**. The same login becomes a full
   employee login.

The login switches off on its own if the candidate declines, or if they never open
the invite before it expires (14 days by default). HR can also close it by hand, or
send a fresh invite.

n8n only produces and sends documents. The HRMS decides when, and keeps the state.

## What n8n receives

One `POST` per step to the workflow's webhook, with these headers:

| Header | Value |
|---|---|
| `Authorization` | `Bearer <ONBOARDING_AUTOMATION_SECRET>`. Use n8n **Header Auth**. |
| `X-HRMS-Signature` | `sha256=<hex HMAC-SHA256 of the raw body>`, optional to verify |
| `X-HRMS-Delivery` | the run id |

Respond **immediately** with a 2xx. The HRMS waits at most 15 seconds.

```json
{
  "version": 2,
  "event": "onboarding.step.requested",
  "runId": "…",
  "step": "offerEmail",
  "stepLabel": "Email offer and portal invite",
  "requestedAt": "2026-11-25T13:12:04.000Z",
  "requestedByUserId": "…",
  "employer": { "organizationId": "…", "name": "Acme Inc" },
  "candidate": { "fullName": "Alex Morgan", "firstName": "Alex", "lastName": "Morgan", "personalEmail": "alex@example.com" },
  "offer": {
    "jobTitle": "Product Engineer", "currency": "PKR",
    "annualSalary": 1800000, "monthlySalary": 150000,
    "startDate": "2026-12-15", "probationDays": 90, "noticePeriodDays": 30,
    "acceptedAt": null
  },
  "portal": { "inviteUrl": "https://app.tethrhq.com/invite/…", "inviteExpiresAt": "…" },
  "documents": { "offerLetterUrl": null, "contractUrl": null, "ndaUrl": null, "salaryLetterUrl": null, "documentsFolderUrl": null },
  "employee": null,
  "callback": { "url": "https://api.tethrhq.com/automations/onboarding/callback", "method": "POST" }
}
```

Branch on `step`:

| `step` | What n8n does | Reports back |
|---|---|---|
| `offerLetter` | Draft the offer letter from the template | `documentUrl` = the letter |
| `offerEmail` | Email the candidate from hr@ with `portal.inviteUrl`, and the offer letter if `documents.offerLetterUrl` is set | (nothing else needed) |
| `contract` | Draft the employment contract and NDA | `documentUrl` = contract, `ndaUrl` = NDA |
| `salaryLetter` | Generate the salary account opening letter | `documentUrl` = the letter |

`portal.inviteUrl` is set only on `offerEmail`. Treat it like a password: email it
to the candidate and don't log it anywhere. `employee` is filled once they have
accepted.

## Reporting back

When the step finishes, `POST {{callback.url}}` with the same bearer header and this body:

```json
{ "runId": "…", "status": "succeeded", "documentUrl": "https://docs.google.com/…", "ndaUrl": "https://docs.google.com/…", "documentsFolderUrl": "https://drive.google.com/…", "message": "Offer letter drafted" }
```

- Only `runId` is required. `status` defaults to `succeeded`.
- Send `"status": "failed"` with a `message` on an error branch; HR sees the message.
- Extra fields are ignored.
- Responses:
  - `200`: accepted.
  - `400`: bad body; the message names the field.
  - `401`: wrong secret.
  - `404`: unknown run id.
  - `503`: automation not configured.
- Call it once per run. A repeat is harmless.

## Setting it up

1. API environment on Coolify:
   - `ONBOARDING_AUTOMATION_SECRET`: 32 or more random characters.
   - `PUBLIC_API_URL=https://api.tethrhq.com`
   - `PUBLIC_APP_URL=https://app.tethrhq.com`
   - optionally `PRE_HIRE_INVITE_TTL_DAYS`

   Give the secret to n8n privately.
2. Apply migration `1793730000000-PreHireOnboarding` on its own. It adds three tables.
3. Redeploy the API and the web app.
4. In HRMS → Settings → Automations, paste the n8n production webhook URL, tick
   *Turn on* and save.

Without n8n connected, everything still works by hand:
- HR copies the invite link from the panel and sends it themselves.
- HR pastes document links into the panel.
