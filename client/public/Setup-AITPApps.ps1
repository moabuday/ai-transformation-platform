<#
.SYNOPSIS
  Creates the Microsoft Entra app registrations the AI Transformation Platform needs and writes a file
  (aitp-connections.json) that you upload on the platform's "Microsoft setup" screen.

.DESCRIPTION
  One app registration is created per feature you ask for, with only the permissions that feature needs,
  and admin consent is granted:

    directory      Company directory: search people and groups, and sync people, org chart, groups, licenses
                   (Microsoft Graph application permissions, read only)
    mail           Email notifications sent from one mailbox (Microsoft Graph Mail.Send)
    storage        SharePoint data storage (Microsoft Graph Sites.Selected, granted to ONE site only)
    powerPlatform  Reading and creating Power Automate flows and Copilot Studio agents
                   (single-page app, Dataverse user_impersonation, no secret)

  Run it as a Global Administrator (or Application Administrator + Privileged Role Administrator) of the
  enterprise's own Microsoft 365 / Entra tenant. It is safe to run again: an app with the same name is reused,
  and a NEW client secret is added each time (old secrets keep working until they expire or you delete them).

  Client secrets are written to the output file. Upload it, then delete it.

.EXAMPLE
  .\Setup-AITPApps.ps1 -EnterpriseName "Contoso" `
     -MailboxAddress "ai-platform@contoso.com" `
     -SharePointSiteUrl "https://contoso.sharepoint.com/sites/AITransformation" `
     -EnvironmentUrl "https://contoso.crm4.dynamics.com" `
     -WebAppUrl "https://moabuday.github.io/ai-transformation-platform/"

.EXAMPLE
  .\Setup-AITPApps.ps1 -Features directory,powerPlatform -EnterpriseName "Contoso" -EnvironmentUrl "https://contoso.crm4.dynamics.com"
#>
[CmdletBinding()]
param(
  [ValidateSet('directory', 'mail', 'storage', 'powerPlatform')]
  [string[]]$Features = @('directory', 'mail', 'storage', 'powerPlatform'),
  [string]$EnterpriseName = 'Enterprise',
  # Where the platform web app is hosted. The Power Platform app signs people in on <WebAppUrl>ms-auth.html
  [string]$WebAppUrl = 'https://moabuday.github.io/ai-transformation-platform/',
  # Mailbox the platform sends notification emails from (mail)
  [string]$MailboxAddress = '',
  # SharePoint site that will hold the platform data (storage), e.g. https://contoso.sharepoint.com/sites/AITransformation
  [string]$SharePointSiteUrl = '',
  # Dataverse environment of the Power Platform (powerPlatform), e.g. https://contoso.crm4.dynamics.com
  [string]$EnvironmentUrl = '',
  [ValidateRange(1, 24)][int]$SecretMonths = 12,
  [string]$OutFile = '.\aitp-connections.json'
)

$ErrorActionPreference = 'Stop'
$G = 'https://graph.microsoft.com/v1.0'
$GraphAppId = '00000003-0000-0000-c000-000000000000'     # Microsoft Graph
$DataverseAppId = '00000007-0000-0000-c000-000000000000' # Dynamics CRM / Dataverse
$DataverseUserImpersonation = '78ce3f0f-a1ce-49c2-8cde-64b5c0896db4'

# ---- what the directory app needs (Microsoft Graph application permissions, all read only) ----
$DirectoryRoles = @('User.Read.All', 'GroupMember.Read.All', 'Group.Read.All', 'Directory.Read.All', 'Organization.Read.All', 'AuditLog.Read.All')

function Write-Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "   OK   $text" -ForegroundColor Green }
function Write-Note($text) { Write-Host "   NOTE $text" -ForegroundColor Yellow }

# ---- check the inputs before touching the tenant ----
$WebAppUrl = $WebAppUrl.Trim()
if (-not $WebAppUrl.EndsWith('/')) { $WebAppUrl += '/' }
if ($WebAppUrl -notmatch '^https://[^/\s]+(/.*)?$') { throw "WebAppUrl must start with https:// (got '$WebAppUrl')." }
if ($MailboxAddress -and $MailboxAddress -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { throw "MailboxAddress '$MailboxAddress' is not an email address." }
if ($SharePointSiteUrl) {
  if ($SharePointSiteUrl.Trim() -notmatch '^https://[a-z0-9-]+\.sharepoint\.com/(sites|teams)/[^/\s]+') { throw "SharePointSiteUrl looks like https://contoso.sharepoint.com/sites/AITransformation (got '$SharePointSiteUrl')." }
  $SharePointSiteUrl = $Matches[0]
}
if ($EnvironmentUrl) {
  $EnvironmentUrl = $EnvironmentUrl.Trim().TrimEnd('/')
  if ($EnvironmentUrl -notmatch '^https://[a-z0-9-]+\.crm\d*\.dynamics\.com$') { throw "EnvironmentUrl looks like https://contoso.crm4.dynamics.com (got '$EnvironmentUrl')." }
}

# ---- Microsoft Graph sign-in (only the small Authentication module is needed) ----
Write-Step 'Signing in to Microsoft Graph'
if (-not (Get-Module -ListAvailable -Name Microsoft.Graph.Authentication)) {
  Write-Host '   Installing the Microsoft.Graph.Authentication module for your user...'
  Install-Module Microsoft.Graph.Authentication -Scope CurrentUser -Force -AllowClobber
}
Import-Module Microsoft.Graph.Authentication
$scopes = @('Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All', 'DelegatedPermissionGrant.ReadWrite.All', 'Organization.Read.All')
if ($Features -contains 'storage' -and $SharePointSiteUrl) { $scopes += 'Sites.FullControl.All' }
Connect-MgGraph -Scopes $scopes -NoWelcome | Out-Null
$ctx = Get-MgContext
$TenantId = "$($ctx.TenantId)".ToLower()
$org = $null
try { $org = (Invoke-MgGraphRequest -Method GET -Uri "$G/organization").value | Select-Object -First 1 } catch { }
$TenantName = if ($org) { $org.displayName } else { '' }
Write-Ok "Signed in as $($ctx.Account) to tenant $TenantId $(if ($TenantName) { "($TenantName)" })"

# ---- helpers ----
function Invoke-G {
  param([string]$Method, [string]$Uri, $Body = $null, [switch]$RetrySettling)
  for ($attempt = 1; ; $attempt++) {
    try {
      if ($null -ne $Body) { return Invoke-MgGraphRequest -Method $Method -Uri $Uri -Body ($Body | ConvertTo-Json -Depth 12 -Compress) -ContentType 'application/json' }
      return Invoke-MgGraphRequest -Method $Method -Uri $Uri
    } catch {
      $msg = "$($_.Exception.Message) $($_.ErrorDetails.Message)"
      # A new app or service principal takes a few seconds to appear everywhere; throttling and 5xx are retried too.
      $settling = $RetrySettling -and $msg -match 'does not exist|ResourceNotFound|NotFound|404'
      $transient = $msg -match '429|502|503|504|TooManyRequests|temporarily'
      if (($settling -or $transient) -and $attempt -lt 8) { Start-Sleep -Seconds ([Math]::Min(3 * $attempt, 15)); continue }
      throw "Microsoft Graph $Method $Uri failed: $($msg.Trim())"
    }
  }
}

function Get-ServicePrincipalByAppId([string]$appId) {
  (Invoke-G GET "$G/servicePrincipals?`$filter=appId eq '$appId'").value | Select-Object -First 1
}

function Get-OrCreate-App {
  param([string]$DisplayName, [string[]]$SpaRedirectUris = @())
  $safe = $DisplayName.Replace("'", "''")
  $found = (Invoke-G GET "$G/applications?`$filter=displayName eq '$safe'").value | Select-Object -First 1
  if ($found) {
    Write-Note "An app named '$DisplayName' already exists. It is reused and gets a new secret."
    $app = $found
  } else {
    $body = @{ displayName = $DisplayName; signInAudience = 'AzureADMyOrg' }
    if ($SpaRedirectUris.Count) { $body.spa = @{ redirectUris = $SpaRedirectUris } }
    $app = Invoke-G POST "$G/applications" $body
    Write-Ok "Created app registration '$DisplayName'"
  }
  if ($SpaRedirectUris.Count) {
    $have = @($app.spa.redirectUris | Where-Object { $_ })
    $want = @(($have + $SpaRedirectUris) | Select-Object -Unique)
    if ($want.Count -ne $have.Count) { Invoke-G PATCH "$G/applications/$($app.id)" @{ spa = @{ redirectUris = $want } } | Out-Null }
  }
  $sp = Get-ServicePrincipalByAppId $app.appId
  if (-not $sp) { $sp = Invoke-G POST "$G/servicePrincipals" @{ appId = $app.appId } -RetrySettling }
  [pscustomobject]@{ App = $app; Sp = $sp }
}

function Grant-GraphRoles {
  param($Created, [string[]]$Roles)
  $graphSp = Get-ServicePrincipalByAppId $GraphAppId
  $access = @()
  $have = @((Invoke-G GET "$G/servicePrincipals/$($Created.Sp.id)/appRoleAssignments").value | ForEach-Object { $_.appRoleId })
  foreach ($name in $Roles) {
    $role = $graphSp.appRoles | Where-Object { $_.value -eq $name -and $_.allowedMemberTypes -contains 'Application' } | Select-Object -First 1
    if (-not $role) { throw "Microsoft Graph has no application permission called $name." }
    $access += @{ id = $role.id; type = 'Role' }
    if ($have -contains $role.id) { continue }
    Invoke-G POST "$G/servicePrincipals/$($Created.Sp.id)/appRoleAssignments" @{ principalId = $Created.Sp.id; resourceId = $graphSp.id; appRoleId = $role.id } -RetrySettling | Out-Null
  }
  Invoke-G PATCH "$G/applications/$($Created.App.id)" @{ requiredResourceAccess = @(@{ resourceAppId = $GraphAppId; resourceAccess = $access }) } | Out-Null
  Write-Ok "Permissions granted with admin consent: $($Roles -join ', ')"
}

function New-ClientSecret {
  param($Created, [string]$Label)
  $end = (Get-Date).ToUniversalTime().AddMonths($SecretMonths)
  $pw = Invoke-G POST "$G/applications/$($Created.App.id)/addPassword" @{ passwordCredential = @{ displayName = "AITP $Label $(Get-Date -Format 'yyyy-MM-dd')"; endDateTime = $end.ToString('o') } } -RetrySettling
  Write-Ok "Client secret created (expires $($end.ToString('yyyy-MM-dd')))"
  [pscustomobject]@{ Secret = $pw.secretText; Expires = $end.ToString('yyyy-MM-dd') }
}

function Get-PortalUrl([string]$clientId) { "https://entra.microsoft.com/$TenantId/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/$clientId" }

$suffix = if ($EnterpriseName) { " - $EnterpriseName" } else { '' }
$result = [ordered]@{ schema = 'aitp-connections/1'; createdAt = (Get-Date).ToUniversalTime().ToString('o'); tenantId = $TenantId; tenantName = $TenantName; apps = [ordered]@{} }
$summary = @()

# ---- directory ----
if ($Features -contains 'directory') {
  Write-Step 'Company directory app'
  $a = Get-OrCreate-App "AITP Directory$suffix"
  Grant-GraphRoles $a $DirectoryRoles
  $s = New-ClientSecret $a 'directory'
  $result.apps.directory = [ordered]@{ displayName = $a.App.displayName; clientId = $a.App.appId; secret = $s.Secret; secretExpires = $s.Expires }
  $summary += [pscustomobject]@{ Feature = 'Company directory'; App = $a.App.displayName; ClientId = $a.App.appId; Url = (Get-PortalUrl $a.App.appId) }
}

# ---- mail ----
if ($Features -contains 'mail') {
  Write-Step 'Email notifications app'
  $a = Get-OrCreate-App "AITP Mail$suffix"
  Grant-GraphRoles $a @('Mail.Send')
  $s = New-ClientSecret $a 'mail'
  $result.apps.mail = [ordered]@{ displayName = $a.App.displayName; clientId = $a.App.appId; secret = $s.Secret; secretExpires = $s.Expires; mailbox = $MailboxAddress.ToLower() }
  $summary += [pscustomobject]@{ Feature = 'Email notifications'; App = $a.App.displayName; ClientId = $a.App.appId; Url = (Get-PortalUrl $a.App.appId) }
  Write-Note 'Mail.Send lets this app send as ANY mailbox in your tenant. Limit it to the one mailbox (Exchange Online PowerShell):'
  Write-Host "         Connect-ExchangeOnline"
  Write-Host "         New-DistributionGroup -Name 'AITP Mail Senders' -Type Security -Members '$(if ($MailboxAddress) { $MailboxAddress } else { 'sender@yourcompany.com' })'"
  Write-Host "         New-ApplicationAccessPolicy -AppId $($a.App.appId) -PolicyScopeGroupId 'AITP Mail Senders' -AccessRight RestrictAccess -Description 'AITP notifications'"
  if (-not $MailboxAddress) { Write-Note 'No -MailboxAddress was given. Enter the sender mailbox on the platform Notifications screen.' }
}

# ---- storage ----
if ($Features -contains 'storage') {
  Write-Step 'SharePoint data storage app'
  $a = Get-OrCreate-App "AITP SharePoint storage$suffix"
  Grant-GraphRoles $a @('Sites.Selected')
  if ($SharePointSiteUrl) {
    $uri = [Uri]$SharePointSiteUrl
    $site = Invoke-G GET "$G/sites/$($uri.Host):$($uri.AbsolutePath)"
    $granted = @((Invoke-G GET "$G/sites/$($site.id)/permissions").value | ForEach-Object { $_.grantedToIdentitiesV2.application.id; $_.grantedToIdentities.application.id })
    if ($granted -notcontains $a.App.appId) {
      Invoke-G POST "$G/sites/$($site.id)/permissions" @{ roles = @('write'); grantedToIdentitiesV2 = @(@{ application = @{ id = $a.App.appId; displayName = $a.App.displayName } }) } | Out-Null
    }
    Write-Ok "Access limited to this one site: $SharePointSiteUrl"
  } else {
    Write-Note 'No -SharePointSiteUrl was given, so the app has no access to any site yet. Run the script again with the site address.'
  }
  $s = New-ClientSecret $a 'storage'
  $result.apps.storage = [ordered]@{ displayName = $a.App.displayName; clientId = $a.App.appId; secret = $s.Secret; secretExpires = $s.Expires; siteUrl = $SharePointSiteUrl }
  $summary += [pscustomobject]@{ Feature = 'SharePoint storage'; App = $a.App.displayName; ClientId = $a.App.appId; Url = $(if ($SharePointSiteUrl) { $SharePointSiteUrl } else { Get-PortalUrl $a.App.appId }) }
}

# ---- Power Platform (single-page app, no secret) ----
if ($Features -contains 'powerPlatform') {
  Write-Step 'Power Platform app (flows and agents)'
  $redirect = "${WebAppUrl}ms-auth.html"
  $a = Get-OrCreate-App "AITP Power Platform$suffix" -SpaRedirectUris @($redirect)
  Invoke-G PATCH "$G/applications/$($a.App.id)" @{ requiredResourceAccess = @(@{ resourceAppId = $DataverseAppId; resourceAccess = @(@{ id = $DataverseUserImpersonation; type = 'Scope' }) }) } | Out-Null
  $dv = Get-ServicePrincipalByAppId $DataverseAppId
  if (-not $dv) { $dv = Invoke-G POST "$G/servicePrincipals" @{ appId = $DataverseAppId } -RetrySettling }
  $grants = (Invoke-G GET "$G/oauth2PermissionGrants?`$filter=clientId eq '$($a.Sp.id)' and resourceId eq '$($dv.id)'").value
  if (-not $grants) {
    Invoke-G POST "$G/oauth2PermissionGrants" @{ clientId = $a.Sp.id; consentType = 'AllPrincipals'; resourceId = $dv.id; scope = 'user_impersonation' } -RetrySettling | Out-Null
  }
  Write-Ok "Dataverse user_impersonation granted with admin consent. Sign-in address: $redirect"
  $result.apps.powerPlatform = [ordered]@{ displayName = $a.App.displayName; clientId = $a.App.appId; environmentUrl = $EnvironmentUrl; redirectUri = $redirect }
  $summary += [pscustomobject]@{ Feature = 'Power Platform'; App = $a.App.displayName; ClientId = $a.App.appId; Url = $(if ($EnvironmentUrl) { $EnvironmentUrl } else { $redirect }) }
  if (-not $EnvironmentUrl) { Write-Note 'No -EnvironmentUrl was given. Enter your environment URL on the platform after uploading the file.' }
}

# ---- write the file and show the values ----
$json = $result | ConvertTo-Json -Depth 8
$full = if ([IO.Path]::IsPathRooted($OutFile)) { $OutFile } else { Join-Path (Get-Location).Path $OutFile }
[IO.File]::WriteAllText($full, $json, (New-Object Text.UTF8Encoding($false)))

Write-Host "`n=============================================================" -ForegroundColor Cyan
Write-Host " Tenant ID : $TenantId $(if ($TenantName) { "($TenantName)" })"
foreach ($row in $summary) {
  Write-Host ""
  Write-Host " $($row.Feature)" -ForegroundColor White
  Write-Host "   App          : $($row.App)"
  Write-Host "   Client ID    : $($row.ClientId)"
  Write-Host "   URL          : $($row.Url)"
}
Write-Host "`n File written : $full" -ForegroundColor Green
Write-Host " It contains client secrets. Upload it on the platform (Enterprise Setup > Microsoft setup), then DELETE it." -ForegroundColor Yellow
Write-Host "=============================================================`n" -ForegroundColor Cyan
Disconnect-MgGraph | Out-Null
