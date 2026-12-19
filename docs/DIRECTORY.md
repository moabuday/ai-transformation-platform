# Company directory, flows and agents

Enterprise Setup → **Company directory** copies an enterprise's Microsoft Entra ID directory into the platform so
users, departments and reporting lines do not have to be typed in. Nothing changes in the platform until an
Enterprise Admin reviews the preview and presses **Apply**.

The Platform Admin switches the feature on per enterprise (Packages & features → "Company directory sync"; included in Full).

## 1. Connect

In the enterprise's Entra admin center create an app registration (one per enterprise), add a client secret, then
**API permissions → Microsoft Graph → Application permissions** and **Grant admin consent**:

| Permission | Used for |
|---|---|
| `User.Read.All` | people, department, title, manager, office, country, employee ID, cost center, guest or member |
| `Group.Read.All` | groups and their members |
| `Organization.Read.All` | license names (Copilot, E5 …) |
| `AuditLog.Read.All` | optional, last sign-in (needs Entra ID P1) |

Enter the tenant ID, client ID and secret under **Connect**, press **Test connection** (it reports which permissions work), then **Save**.
The secret is encrypted at rest and never returned to the browser.

## 2. Sync and review

**Sync now** reads the directory into a copy (`directoryPerson`, `directoryGroup`). The copy is also refreshed daily if
"Refresh the directory copy every day" is on; that never changes platform users.

The preview lists five kinds of change, each with its own tick box:

1. **Business units** created from departments that do not exist yet (matched by name, ignoring case).
2. **New people** not on the platform yet. Not added: guests (unless allowed), disabled accounts, people outside the chosen groups, and anyone already registered in another enterprise.
3. **Existing users updated**: title, department, office, country, cost center, employee ID, business unit. Roles are never changed for existing users. Empty directory values never blank out platform values.
4. **Reporting lines** (`managerId` on the user), including lines to people who are being added in the same step.
5. **Leavers**: people whose directory account is disabled or removed are *disabled* (not deleted). Off by default; Platform and Enterprise Admins are never touched.

6. **Copilot seats**: counts Copilot-licensed people per department into License Allocation (creates a "Microsoft 365 Copilot" tool if the enterprise has none). Seats are written to the chosen projects, or all projects.
7. **Communities** from the groups ticked under Rules; members are kept in step with the group on every apply.
8. **Rollout waves**: one planned wave per department that has none. Off by default.

Leavers in the preview also show what they still own (agents, open tasks, open issues, KPIs). The first time a sync finds such a person,
an `aitp.directory.leaverOwnsItems` event is sent (once per person), so a flow can notify the right people.

## 3. Rules

- Role for new people, and the projects they can open.
- Only add people who are in selected groups.
- Role from a group (first match wins). `platform_admin` and `enterprise_admin` can never be given by the directory.

## 4. Views

Org chart (from the manager field), People (search by department), Insights (people by department and country, Copilot and other licenses, inactive 90+ days, managers set).

Insights also lists people who **hold a license but have not signed in for 90 days** (Copilot licenses first, CSV download; this is Entra's last sign-in, not Copilot usage)
and **AI cost by cost center** (business-unit spend shared by the cost centers of the people in each department).
Managers see a **My team** card on the Status Dashboard: direct and indirect reports with assessments, open tasks, Copilot license and last sign-in.

## Power Platform: flows and agents

Settings (environment URL, directory ID, client ID of an app with Dynamics CRM `user_impersonation`) are saved once per enterprise.
Sign-in happens in the browser as the admin; no Microsoft token reaches our server.

- **Power Automate & API → Flows in your environment**: lists existing cloud flows (on/off, trigger, owner, last changed).
- **Agent Builder → Agents in your Copilot Studio environment**: lists existing Copilot Studio agents.
- **Agent → Publish → Create in Copilot Studio**: creates the agent and its instructions in the environment. Microsoft does not document this as a supported way to create agents: open it in Copilot Studio, check it and publish it there.
- **Agent → Publish → Microsoft 365 Copilot app package**: downloads a declarative-agent `.zip` for upload in the Microsoft 365 admin center → Integrated apps.

## Data

| Collection | Where | Fields |
|---|---|---|
| `directoryConnection` | platform database (always) | `tenantId`, `config{tenantId, clientId}`, `secrets{clientSecret}` (encrypted), `options`, `lastSyncAt`, `lastStatus`, `lastStats` |
| `directoryPerson` | the enterprise's chosen storage | `oid`, `email`, `name`, `department`, `title`, `managerOid`, `officeLocation`, `country`, `costCenter`, `employeeId`, `userType`, `enabled`, `licenses[]`, `hasCopilot`, `groupIds[]`, `lastSignIn`, `removed` |
| `directoryGroup` | the enterprise's chosen storage | `oid`, `name`, `kind`, `memberCount` |

Synced users carry `directoryOid`, `managerId`, `department`, `officeLocation`, `country`, `costCenter`, `employeeId`.

API: `GET/PUT/DELETE /api/tenants/:id/directory`, `PATCH …/directory/options`, `POST …/directory/test|sync|apply`,
`GET …/directory/plan|org-chart|people`, `GET/PUT /api/tenants/:id/power-platform`.
