# Choosing where an enterprise's data is kept

Platform and Enterprise Admins set this under **Enterprise Setup → Data storage** (also shown on the welcome screen
before the first project).

| Option | Where the data goes |
|---|---|
| Our database (default) | The platform's Firestore |
| SharePoint Online | A list called `AITPRecords` on your site |
| SQL Server / Azure SQL | A table called `dbo.aitp_records` in your database |

**Always kept by the platform:** sign-in accounts (name, email, role), enterprise settings, single sign-on settings,
AI connector and model credentials, webhook subscriptions and the database password itself (encrypted). Built-in
assessment templates are part of the product. Data passes through the platform's server, which holds it in memory.

## SharePoint Online

1. Entra admin center → App registrations → New registration (single tenant).
2. API permissions → Microsoft Graph → **Application** → `Sites.Selected` → Grant admin consent.
3. Certificates & secrets → New client secret. Note its expiry date: the data becomes unreachable when it expires.
4. Give the app access to the one site. A SharePoint or Global Admin can run this in Graph Explorer:

   ```
   GET  https://graph.microsoft.com/v1.0/sites/yourcompany.sharepoint.com:/sites/AITransformation
   POST https://graph.microsoft.com/v1.0/sites/{site-id}/permissions
   { "roles": ["manage"], "grantedToIdentities": [ { "application": { "id": "<client id>", "displayName": "AI Transformation Platform" } } ] }
   ```

   `manage` lets the platform create the list. After that, `write` is enough.
5. Enter the site address, tenant ID, client ID and secret, press **Test connection**, then **Move data and switch**.

Do not edit the list by hand. SharePoint throttles heavy use, so SQL is the better choice for large programmes.
Anyone with access to the site can read the data.

## SQL Server / Azure SQL

1. Create a database and a user for the platform (`db_datareader`, `db_datawriter`, and `db_ddladmin` for the first
   connection so it can create its table).
2. Allow the platform to connect: the server needs a public address, an encrypted connection with a valid
   certificate, and a firewall rule for the API's outbound IP addresses (Render → service → **Connect** → Outbound).
3. Enter the server, database, user and password, **Test connection**, then **Move data and switch**.

## Moving and failures

- A move copies the data, reads it back to compare, and only then switches. If anything fails, nothing changes.
- The old copy stays until you press **Delete old copy**.
- If your database cannot be reached, its data is hidden and changes are paused. The platform retries every minute.
- A change your database refuses is retried while the server keeps running. If the server restarts first, that
  change is lost, so deal with the warning promptly.
- If `SECRETS_KEY` (or the Firebase service account) changes on the server, re-enter the database password.
