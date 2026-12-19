# Company directory (Microsoft Entra ID)

Enterprise Admins can connect their Entra ID so people and groups are searched inside the platform instead of
copying names and emails by hand.

## What it does

- **Enterprise Setup → Users & roles → Add from directory**: search people by name or email, or pick whole groups
  (nested groups included), choose a role, business unit and projects, and add them all at once. Name, email and job
  title come from Entra ID. People who are already users keep their role and only gain the chosen projects.
- **Readiness Assessments → Assign assessment → From your company directory**: pick people and groups as targets.
  Group membership is read when the assessment is assigned. People not yet on the platform are added as users of the
  project (with the SSO default role) when the person assigning has Enterprise Setup rights; otherwise only existing
  project users are assigned and the rest are reported.

Search results show who is already on the platform. Disabled accounts are left out, and so are guests without a
mailbox, since they have no address to sign in with.

## Setting it up (once per enterprise)

1. Enterprise Setup → Identity & SSO: choose Microsoft Entra ID, enter the tenant ID and save.
2. Entra admin center → App registrations → New registration (single tenant, no redirect address needed).
3. API permissions → Add a permission → Microsoft Graph → **Application permissions**:
   `User.Read.All` and `GroupMember.Read.All`. Then **Grant admin consent** for the organization.
4. Certificates & secrets → New client secret. Copy the secret **value**.
5. Back in Identity & SSO → Company directory: paste the application (client) ID and secret, **Test connection**,
   then **Connect directory**.

The secret is encrypted at rest and never returned to the browser. Disconnecting deletes it. When a secret expires,
paste a new one and save. The directory is part of the *Identity & SSO* feature: enterprises without it don't see it.

Common errors are explained on screen: a wrong or expired secret, an unknown client ID, or a missing permission or
admin consent.
