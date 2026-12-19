# Setting up "Sign in with email"

Connectors (AI Utilization & Tokens) and chat models (Agent Builder) can use a sign-in instead of an API key.
Each provider needs one app registration, done once. Keys keep working whether or not you do this.

**Redirect address for every registration**

```
https://aitp-api-moabuday.onrender.com/api/oauth/callback
```

For local testing use `http://localhost:4000/api/oauth/callback` (the API's own port).

Add the values below in Render → your service → **Environment**, then redeploy.

## Microsoft (Microsoft 365 Copilot, Azure OpenAI)

1. [Entra admin center](https://entra.microsoft.com) → App registrations → New registration.
2. Redirect URI: platform **Web**, the address above.
3. Certificates & secrets → New client secret.
4. API permissions (delegated): Microsoft Graph `Reports.Read.All`; Azure Service Management `user_impersonation`;
   for chat, Azure Cognitive Services `user_impersonation`. Then **Grant admin consent**.
5. Render: `MS_OAUTH_CLIENT_ID`, `MS_OAUTH_CLIENT_SECRET`. For a single company also set `MS_OAUTH_TENANT` to its tenant ID
   (and register the app as single-tenant).

Roles the person signing in needs:

| Connection | Role |
|---|---|
| Microsoft 365 Copilot usage | Reports Reader |
| Azure OpenAI usage | Monitoring Reader on the resource |
| Azure OpenAI chat | Cognitive Services OpenAI User on the resource |

If Azure chat rejects the sign-in, set `MS_AZURE_OPENAI_SCOPE` to `https://ai.azure.com/.default`.
A work or school account is required; personal Outlook addresses do not have these roles.

## GitHub (Copilot usage)

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.
2. Authorization callback URL: the address above.
3. Render: `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`.

The person signing in must be an organization owner or billing manager, the "Copilot usage metrics" policy must be on,
and if the organization restricts OAuth apps, an owner has to approve this one.

## Google (Gemini chat)

1. [Google Cloud console](https://console.cloud.google.com) → enable the **Generative Language API**.
2. Google Auth Platform → configure the consent screen, then create an OAuth client of type **Web application**
   with the redirect address above.
3. Render: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`.

While the app is in **Testing**, only listed test users can sign in and the sign-in expires after about 7 days.
Publishing the app for wider use may require Google's verification.

## Not available

Claude (Anthropic) and ChatGPT (OpenAI) have no sign-in for this use, so they stay key-only.

## What is stored

Only the provider's token, encrypted like the API keys. Passwords are typed on the provider's page and never reach
this platform. Removing the connector or model deletes the token; to revoke it at the provider too, remove the app
from the account's authorized apps.

# Setting up company sign-in (enterprise SSO)

Enterprise Setup → Identity & SSO only tells the platform which company uses which provider. The sign-in window
itself is run by Firebase Authentication, so the provider must also be turned on there, once for the whole platform.
Until it is, the login page shows "This sign-in method is not enabled for the platform yet"
(Firebase error `auth/operation-not-allowed`).

## Microsoft Entra ID

1. [Entra admin center](https://entra.microsoft.com) → App registrations → New registration.
   - Supported account types: **Accounts in any organizational directory (multitenant)**, so every enterprise on the
     platform can use it. The login page restricts each sign-in to the enterprise's own tenant ID.
   - Redirect URI: platform **Web**, `https://aitransformation-9701d.firebaseapp.com/__/auth/handler`
     (the Firebase project's auth domain followed by `/__/auth/handler`).
2. Certificates & secrets → New client secret. Copy the secret **Value**, not its ID.
3. [Firebase console](https://console.firebase.google.com) → Authentication → Sign-in method → Add new provider →
   **Microsoft** → Enable, paste the Application (client) ID and the secret, Save.
4. Authentication → Settings → Authorized domains: make sure the web app's domain is listed.
5. Optional: set `MS_SSO_CLIENT_ID` on the API (Render → Environment) to the same client ID, so the API also checks
   the token was issued to this app.

A customer tenant that blocks user consent needs its admin to grant consent to the app once.

## Google Workspace

Firebase console → Authentication → Sign-in method → **Google** → Enable. Optional: `GOOGLE_SSO_CLIENT_ID` on the API.
