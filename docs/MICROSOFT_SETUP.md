# Microsoft setup: create all the app registrations with one script

The platform connects to an enterprise's own Microsoft 365 for the company directory, email notifications,
SharePoint data storage and Power Platform. Each connection needs an **app registration** in the enterprise's Entra
directory. Instead of creating them by hand, an Enterprise Admin runs one script and uploads the file it writes.

## What gets created

| Feature (tick the ones you use) | App name | Permissions (admin consent granted by the script) |
|---|---|---|
| Company directory | `AITP Directory - <enterprise>` | Microsoft Graph application permissions, read only: `User.Read.All`, `GroupMember.Read.All`, `Group.Read.All`, `Directory.Read.All`, `Organization.Read.All`, `AuditLog.Read.All` |
| Email notifications | `AITP Mail - <enterprise>` | `Mail.Send` (see the note below) |
| SharePoint data storage | `AITP SharePoint storage - <enterprise>` | `Sites.Selected`, granted to **one site only** (write) |
| Power Platform | `AITP Power Platform - <enterprise>` | Single-page app, no secret. Dataverse `user_impersonation` (delegated), admin consent for everyone. Redirect: `<web address>ms-auth.html` |

The directory app serves both the **people search** (Users & roles → Add from directory) and the **directory sync**.

## Steps

1. Sign in to the platform as a Platform or Enterprise Admin and open **Enterprise setup → Microsoft setup**.
2. Tick the features, fill in the mailbox, SharePoint site and Power Platform environment URL, and press
   **Download the script**. The page builds the exact command for you.
3. In PowerShell (5.1 or 7), as a **Global Administrator** of the enterprise's tenant, run the command. The script
   installs the small `Microsoft.Graph.Authentication` module if needed, and Microsoft asks you to sign in.
4. It prints the **Tenant ID**, each **Application (client) ID** and the URLs, and writes `aitp-connections.json`.
5. Back on the page, choose that file (or paste its text). The page lists every ID and URL with copy buttons and a
   link to each app in Entra.
6. Press **Connect everything** (or **Connect** on one feature). Each feature is saved with the same checks as its own
   screen, so the other screens (Company directory, Notifications, Power Automate & API) already show the values.
7. **Delete `aitp-connections.json`.** It contains client secrets. The platform keeps them encrypted and never shows them again.

Nothing here moves data: for SharePoint the page only checks that the site can be reached. Choose SharePoint under
**Data storage**; the form is filled in and uses the saved secret when you leave the secret field blank.

## Running the script directly

```powershell
.\Setup-AITPApps.ps1 -EnterpriseName "Contoso" `
   -MailboxAddress "ai-platform@contoso.com" `
   -SharePointSiteUrl "https://contoso.sharepoint.com/sites/AITransformation" `
   -EnvironmentUrl "https://contoso.crm4.dynamics.com" `
   -WebAppUrl "https://moabuday.github.io/ai-transformation-platform/"
```

`-Features directory,mail,storage,powerPlatform` limits it to some features. `-SecretMonths` (1 to 24, default 12) sets
the secret lifetime. Running it again reuses the apps with the same names and adds a new secret; upload the new file.
The Microsoft setup page shows each secret's expiry date, so you know when to run it again.

## Good to know

- **Mail.Send is tenant-wide.** On its own it lets the app send as any mailbox. The script prints the Exchange Online
  commands (`New-ApplicationAccessPolicy`) that limit it to the one sender mailbox. Run them.
- **Directory search needs Identity & SSO set to Microsoft** with the tenant ID, because that is where the platform
  reads which directory to search. If it is not set, the page reports it and the directory sync still connects.
- **Sign-in activity** (`AuditLog.Read.All`) needs Entra ID P1. Without it the directory still syncs and says so.
- The script was written against Microsoft Graph's documented behaviour and checked for syntax only. Run it first on a
  test tenant: a new app can take a minute to appear in Microsoft's systems, and the script waits and retries for that.
- Platform sign-in with Microsoft/Entra (Identity & SSO) and "Sign in with email" for AI connectors are configured in
  Firebase and in the API's environment, not per enterprise, so they are not part of this script. See `SIGN_IN.md`.
