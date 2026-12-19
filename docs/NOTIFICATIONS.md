# Email notifications

Each enterprise sends notification emails from **its own mailbox**, for example `ai-transformation@contoso.com`.
The platform never sends from an address of its own. Open **Email Notifications** in the menu (Platform Admin,
Enterprise Admin and AI Transformation Lead; part of the Standard and Full packages).

The page has three tabs:

| Tab | What it is for |
|---|---|
| Notifications | Which emails go out. Each one is set up in three steps, like a Power Automate flow: **1. when**, **2. who receives it**, **3. the message**, with a live preview. |
| Sender mailbox | The enterprise's mailbox and how to reach it (Platform or Enterprise Admins only). |
| Sent emails | The last 200 emails, with the reason for any that failed or were not sent. |

## Triggers

| When | Sent to by default | Fields you can insert |
|---|---|---|
| An assessment is assigned | The people it is assigned to | assessment title, template name, due date |
| A user is added to the platform (invited in Enterprise Setup or created on first company sign-in) | The new user | user name, email, role |
| An assessment is submitted | The person who assigned it | assessment title, who submitted it, overall score |
| A sign-off is requested | People with the approver role in the project | sign-off type, due date |
| Timeline dates change | Owners of the affected tasks (by role) | what changed, number of affected tasks |

Every message can also use recipient name and email, enterprise name, project name, who did it and a link to
the platform (`APP_URL`). Each notification can add recipients by role and by fixed email address. Disabled
users never receive emails.

**Add the recommended ones** creates the two most common notifications (assessment assigned, welcome email).

## Sender mailbox

### Microsoft 365 (Exchange Online)

Uses Microsoft Graph `sendMail` with an app registration in the enterprise's own Entra directory.

1. Choose the mailbox to send from. A shared mailbox works and needs no licence.
2. Entra admin center → App registrations → New registration.
3. API permissions → Microsoft Graph → **Application** permission **Mail.Send** → Grant admin consent.
4. Certificates & secrets → New client secret.
5. Enter the Directory (tenant) ID, Application (client) ID, client secret and the sending address.
   The tenant ID is filled in from Identity & SSO when Microsoft SSO is set up.
6. Recommended: restrict the app to that one mailbox with an
   [application access policy](https://learn.microsoft.com/graph/auth-limit-mailbox-access), because Mail.Send
   on its own allows sending as any mailbox in the directory.

### SMTP

Any SMTP server: Google Workspace (`smtp.gmail.com`, port 587, an app password), Exchange on-premises,
SendGrid and similar. Credentials are only sent over TLS. A relay that needs no sign-in may be used without TLS.

Secrets are encrypted at rest (`services/secrets.js`) and never returned to the browser. A blank secret keeps the
saved one while the account (tenant + app, or server + user name) stays the same.

## How sending works

- Every domain event passes through `notifyFromEvent()` (`server/src/services/notifications.js`), next to webhook
  delivery. Nothing happens unless the enterprise has an enabled notification for that trigger.
- Emails are sent in the background, one enterprise at a time, so a large assignment does not slow down the page.
- A message that uses a recipient field is sent to each person separately. Otherwise one message goes to batches of
  up to 50 people in Bcc, addressed to the sending mailbox. This keeps well inside Exchange Online's limit of about
  30 messages a minute per mailbox; throttled requests are retried as Microsoft asks.
- At most 500 recipients per notification per event.
- If no mailbox is connected, or sending is turned off, the email is recorded as "Not sent" with the reason.

## API

All routes need a signed-in user of the enterprise (`/api/tenants/:tenantId/notifications…`):

| Method | Path | Who |
|---|---|---|
| GET | `/notifications` | can view the page |
| PUT | `/notifications/sender` | Platform / Enterprise Admin |
| POST | `/notifications/sender/test` | Platform / Enterprise Admin (sends to yourself) |
| POST | `/notifications/preview` | can view the page |
| POST | `/notifications/rules`, `/notifications/rules/defaults` | can manage |
| PUT, DELETE | `/notifications/rules/:id` | can manage |
| POST | `/notifications/rules/:id/test` | can manage (sends a sample to yourself) |

## Configuration

`APP_URL` (API environment): address of the web app used in email links. Defaults to
`https://moabuday.github.io/ai-transformation-platform/`.
