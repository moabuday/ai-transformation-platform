// "Build your own flow": pick what starts it, an optional filter and approval, then any number of actions.
// Each action is described once; build() and steps() are both derived from that description, so
// "create it for me" and "guide me" can never drift apart.
import { EVENT_CHOICES, SCHEDULE_QUESTIONS, parseChannelLink, emails, emailError, definition, httpTrigger, connectorAction, httpAction, recurrence } from './templates.js';

const ALL_EVENTS = [
  ...EVENT_CHOICES,
  ['aitp.quickWin.created', 'A quick win is added'],
  ['aitp.agentRequirement.created', 'An agent is proposed'],
  ['aitp.issue.statusChanged', 'An issue changes status'],
  ['aitp.assessment.submitted', 'An assessment is answered'],
  ['aitp.kpiReading.created', 'A KPI value is recorded'],
];

const TRIGGERS = [
  { value: 'event', label: 'Something happens on this platform' },
  { value: 'schedule', label: 'At set times (schedule)' },
  { value: 'button', label: 'When I press a button in Power Automate' },
  { value: 'email', label: 'An email arrives in my inbox' },
];

const FILTER_FIELDS = [
  { value: '', label: 'No filter, run every time' },
  { value: 'title', label: 'the title contains' },
  { value: 'severity', label: 'the severity contains' },
  { value: 'status', label: 'the status contains' },
  { value: 'category', label: 'the category contains' },
  { value: 'type', label: 'the type contains' },
];

/** Text typed by the admin must never be read as a Power Automate expression. */
const lit = (s) => String(s ?? '').replace(/@\{/g, '@@{').replace(/^@(?![@{])/, '@@');
const html = (s) => lit(String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));

const EVENT_TITLE = "@{coalesce(triggerBody()?['data']?['title'], triggerBody()?['data']?['name'], triggerBody()?['data']?['message'], triggerBody()?['recordId'])}";

/** What each trigger knows about, added under the admin's own words. */
function context(trigger) {
  if (trigger === 'event') return { short: EVENT_TITLE, long: `<br>@{triggerBody()?['eventType']}<br>${EVENT_TITLE}<br>By: @{triggerBody()?['actor']?['name']}` };
  if (trigger === 'email') return { short: "@{triggerOutputs()?['body/subject']}", long: "<br>From: @{triggerOutputs()?['body/from']}<br>Subject: @{triggerOutputs()?['body/subject']}<br>@{triggerOutputs()?['body/bodyPreview']}" };
  return { short: '', long: '' };
}
const withDetails = (v) => `<p><b>${html(v.message)}</b>${context(v.trigger).long}</p>`;
const headline = (v) => [lit(v.message.trim()), context(v.trigger).short].filter(Boolean).join(' - ');

export const parsePlanLink = (link) => {
  const planId = String(link || '').match(/(?:\/plan\/|[?&]planId=)([A-Za-z0-9_-]{20,40})/i)?.[1];
  if (!planId) return null;
  // The group only filters the plan list in the designer, so any value works when the link has none.
  return { planId, groupId: String(link).match(/[?&]groupId=([0-9a-f-]{36})/i)?.[1] || planId };
};
const isHttps = (s) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(String(s || '').trim());
const isSite = (s) => isHttps(s) && /^https:\/\/[^/]+\.sharepoint\.com\//i.test(s.trim());

// Each action has its questions, a check, and either a connector call
// (fields = [label shown in Power Automate, parameter key, value]) or an HTTP call.
const ACTIONS = [
  {
    key: 'channel', name: 'Post_to_channel', pick: ['Post as', 'Post in', 'Team', 'Channel'], choose: 'Set Post as to Flow bot and Post in to Channel, then choose your team and channel.', label: 'Post in a Teams channel', connector: 'shared_teams', app: 'Microsoft Teams', operation: 'Post message in a chat or channel', operationId: 'PostMessageToConversation',
    questions: [{ key: 'channel', label: 'Teams channel link', placeholder: 'https://teams.microsoft.com/l/channel/…', hint: 'In Teams: the … next to the channel → Get link to channel' }],
    check: (v) => (parseChannelLink(v.channel) ? null : 'Paste the link Teams gives you from "Get link to channel".'),
    fields: (v) => {
      const { groupId, channelId } = parseChannelLink(v.channel);
      return [['Post as', 'poster', 'Flow bot'], ['Post in', 'location', 'Channel'], ['Team', 'body/recipient/groupId', groupId], ['Channel', 'body/recipient/channelId', channelId], ['Message (code view)', 'body/messageBody', withDetails(v)]];
    },
  },
  {
    key: 'chat', name: 'Message_person', pick: ['Post as', 'Post in'], choose: 'Set Post as to Flow bot and Post in to Chat with Flow bot.', label: 'Send a private Teams message', connector: 'shared_teams', app: 'Microsoft Teams', operation: 'Post message in a chat or channel', operationId: 'PostMessageToConversation',
    questions: [{ key: 'chatTo', label: 'Who gets the Teams message (work email)', placeholder: 'name@contoso.com' }],
    check: (v) => (emails(v.chatTo).length === 1 && !emailError(v.chatTo) ? null : 'Enter one email address for the Teams message.'),
    fields: (v) => [['Post as', 'poster', 'Flow bot'], ['Post in', 'location', 'Chat with Flow bot'], ['Recipient', 'body/recipient', `${emails(v.chatTo)[0]};`], ['Message (code view)', 'body/messageBody', withDetails(v)]],
  },
  {
    key: 'mail', name: 'Send_email', label: 'Send an email (Outlook)', connector: 'shared_office365', app: 'Office 365 Outlook', operation: 'Send an email (V2)', operationId: 'SendEmailV2',
    questions: [{ key: 'mailTo', label: 'Email to', placeholder: 'a@contoso.com; b@contoso.com' }],
    check: (v) => emailError(v.mailTo),
    fields: (v) => [['To', 'emailMessage/To', `${emails(v.mailTo).join(';')};`], ['Subject', 'emailMessage/Subject', headline(v)], ['Body (code view)', 'emailMessage/Body', withDetails(v)]],
  },
  {
    key: 'item', name: 'Add_list_item', label: 'Add a row to a SharePoint list', connector: 'shared_sharepointonline', app: 'SharePoint', operation: 'Create item', operationId: 'PostItem',
    questions: [
      { key: 'listSite', label: 'SharePoint site address (for the list)', placeholder: 'https://contoso.sharepoint.com/sites/ai' },
      { key: 'listName', label: 'List name', placeholder: 'AI updates', hint: 'Fills the Title column. Add other columns in Power Automate.' },
    ],
    check: (v) => (isSite(v.listSite) && v.listName.trim() ? null : 'Enter the SharePoint site address and the list name.'),
    fields: (v) => [['Site Address', 'dataset', v.listSite.trim()], ['List Name', 'table', lit(v.listName.trim())], ['Title', 'item/Title', headline(v)]],
  },
  {
    key: 'file', name: 'Save_file', label: 'Save a copy as a file in SharePoint', connector: 'shared_sharepointonline', app: 'SharePoint', operation: 'Create file', operationId: 'CreateFile',
    questions: [
      { key: 'fileSite', label: 'SharePoint site address (for the file)', placeholder: 'https://contoso.sharepoint.com/sites/ai' },
      { key: 'folder', label: 'Folder path', placeholder: '/Shared Documents/AI updates', hint: 'Starts with a library that already exists' },
    ],
    check: (v) => (isSite(v.fileSite) && v.folder.trim().startsWith('/') ? null : 'Enter the SharePoint site address and a folder path starting with /.'),
    fields: (v) => [['Site Address', 'dataset', v.fileSite.trim()], ['Folder Path', 'folderPath', lit(v.folder.trim())], ['File Name', 'name', "update-@{utcNow('yyyyMMdd-HHmmss')}.html"], ['File Content', 'body', withDetails(v)]],
  },
  {
    key: 'task', name: 'Create_task', pick: ['Group Id', 'Plan Id'], choose: 'Choose your group and plan from the lists.', label: 'Create a Planner task', connector: 'shared_planner', app: 'Planner', operation: 'Create a task', operationId: 'CreateTask_V3',
    questions: [{ key: 'planLink', label: 'Planner plan link', placeholder: 'https://planner.cloud.microsoft/…/plan/…', hint: 'Open the plan in your browser and copy the address. Basic plans only.' }],
    check: (v) => (parsePlanLink(v.planLink) ? null : 'Paste the address of your Planner plan.'),
    fields: (v) => {
      const { groupId, planId } = parsePlanLink(v.planLink);
      return [['Group Id', 'groupId', groupId], ['Plan Id', 'planId', planId], ['Title', 'title', headline(v)]];
    },
  },
  {
    // Not offered for platform events: logging an issue when an issue is logged would loop for ever.
    key: 'logIssue', name: 'Log_issue', label: 'Log an issue on this platform', triggers: ['email', 'button'],
    questions: [{ key: 'severity', label: 'Issue severity', type: 'select', options: ['Low', 'Medium', 'High', 'Critical'] }],
    check: () => null,
    http: (v, ctx) => ({
      uri: `${ctx.apiBase}/api/inbound/issues`,
      headers: { 'x-aitp-api-key': ctx.apiKey, 'content-type': 'application/json' },
      body: {
        projectId: ctx.projectId,
        title: headline(v),
        severity: v.severity,
        ...(v.trigger === 'email' ? { description: "@{triggerOutputs()?['body/bodyPreview']}", reporterEmail: "@{triggerOutputs()?['body/from']}" } : {}),
      },
    }),
  },
  {
    key: 'webhook', name: 'Call_other_system', label: 'Send to another system (web address)',
    questions: [{ key: 'otherUrl', label: 'Web address of the other system', placeholder: 'https://…' }],
    check: (v) => (isHttps(v.otherUrl) ? null : 'Enter a web address starting with https://'),
    http: (v) => ({
      uri: lit(v.otherUrl.trim()),
      headers: { 'content-type': 'application/json' },
      body: v.trigger === 'event' ? '@triggerBody()' : { message: lit(v.message), ...(v.trigger === 'email' ? { subject: "@{triggerOutputs()?['body/subject']}", from: "@{triggerOutputs()?['body/from']}" } : {}) },
    }),
  },
];

const available = (v) => ACTIONS.filter((a) => !a.triggers || a.triggers.includes(v.trigger));
const chosen = (v) => available(v).filter((a) => v.actions.includes(a.key));
const filtering = (v) => v.trigger === 'event' && !!v.filterField && !!v.filterValue.trim();
const conditionExpression = (v) => `contains(toLower(coalesce(triggerBody()?['data']?['${v.filterField}'], '')), '${v.filterValue.trim().toLowerCase().replace(/'/g, "''")}')`;

const ifThen = (expression, actions, runAfter = {}) => ({ type: 'If', runAfter, expression: { and: [{ equals: expression }] }, actions, else: { actions: {} } });

function emailTrigger(v) {
  const subject = v.subjectFilter.trim();
  const { runAfter, ...trigger } = connectorAction('OpenApiConnectionNotification', 'shared_office365', 'OnNewEmailV3',
    { folderPath: 'Inbox', importance: 'Any', fetchOnlyWithAttachment: false, includeAttachments: false, ...(subject ? { subjectFilter: lit(subject) } : {}) });
  return { New_email: { ...trigger, splitOn: "@triggerOutputs()?['body/value']" } };
}

const TRIGGER_DEFINITIONS = {
  event: () => httpTrigger(),
  schedule: (v) => ({ Recurrence: recurrence(v) }),
  button: () => ({ manual: { type: 'Request', kind: 'Button', inputs: { schema: { type: 'object', properties: {}, required: [] } } } }),
  email: emailTrigger,
};

function build(v, ctx) {
  let actions = {};
  let previous = null;
  for (const a of chosen(v)) {
    const runAfter = previous ? { [previous]: ['Succeeded'] } : {};
    actions[a.name] = a.http
      ? httpAction({ method: 'POST', ...a.http(v, ctx) }, runAfter)
      : connectorAction('OpenApiConnection', a.connector, a.operationId, Object.fromEntries(a.fields(v).map(([, key, value]) => [key, value])), runAfter);
    previous = a.name;
  }
  if (v.approval) {
    actions = {
      Approval: connectorAction('OpenApiConnectionWebhook', 'shared_approvals', 'StartAndWaitForAnApproval', {
        approvalType: 'Basic',
        'WebhookApprovalCreationInput/title': headline(v),
        'WebhookApprovalCreationInput/assignedTo': `${emails(v.approvers).join(';')};`,
        'WebhookApprovalCreationInput/details': [lit(v.message.trim()), context(v.trigger).short].filter(Boolean).join(' '),
        'WebhookApprovalCreationInput/enableNotifications': true,
        'WebhookApprovalCreationInput/enableReassignment': true,
      }),
      If_approved: ifThen(["@outputs('Approval')?['body/outcome']", 'Approve'], actions, { Approval: ['Succeeded'] }),
    };
  }
  if (filtering(v)) actions = { Only_when: ifThen([`@${conditionExpression(v)}`, true], actions) };
  return definition(TRIGGER_DEFINITIONS[v.trigger](v), actions);
}

const show = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));

function startStep(v) {
  const at = `${v.hour.padStart(2, '0')}:00 UTC`;
  const repeat = { Hour: 'every 1 hour', Day: `every 1 day at ${at}`, Week: `every 1 week on ${v.day} at ${at}` }[v.frequency];
  return {
    event: { title: 'Start a new flow', text: 'make.powerautomate.com → Create → Instant cloud flow → Skip. Add the trigger "When an HTTP request is received" and set "Who can trigger the flow?" to Anyone.' },
    schedule: { title: 'Start a scheduled flow', text: `make.powerautomate.com → Create → Scheduled cloud flow. Repeat ${repeat}.` },
    button: { title: 'Start a button flow', text: 'make.powerautomate.com → Create → Instant cloud flow → "Manually trigger a flow".' },
    email: {
      title: 'Start an email flow',
      text: 'make.powerautomate.com → Create → Automated cloud flow → Office 365 Outlook "When a new email arrives (V3)", folder Inbox.',
      copy: v.subjectFilter.trim() ? [{ label: 'Subject Filter', value: v.subjectFilter.trim() }] : undefined,
    },
  }[v.trigger];
}

function steps(v, ctx) {
  const list = [startStep(v)];
  if (filtering(v)) list.push({ title: 'Add the filter', text: 'Add a Condition. Put the expression on the left, choose "is equal to" and type true on the right. Put all the following steps inside "If yes".', copy: [{ label: 'Expression', value: conditionExpression(v) }] });
  if (v.approval) {
    list.push({
      title: 'Ask for approval',
      text: 'Add Approvals → "Start and wait for an approval" (Approve/Reject – First to respond) and rename it Approval. Then add a Condition: the value below is equal to Approve. Put the following steps inside "If yes".',
      copy: [{ label: 'Title', value: headline(v) }, { label: 'Assigned to', value: `${emails(v.approvers).join(';')};` }, { label: 'Condition value (expression)', value: "outputs('Approval')?['body/outcome']" }],
    });
  }
  for (const a of chosen(v)) {
    if (a.http) {
      const call = a.http(v, ctx);
      const secret = 'x-aitp-api-key' in call.headers;
      list.push({
        title: a.label,
        text: `Add HTTP. Method: POST. Fill in the address, the headers and the body.${secret ? ' In the step settings turn on "Secure inputs".' : ''}`,
        copy: [{ label: 'URI', value: call.uri }, ...Object.entries(call.headers).map(([label, value]) => ({ label, value, secret: label === 'x-aitp-api-key' })), { label: 'Body', value: show(call.body) }],
      });
    } else {
      const copy = a.fields(v).filter(([label]) => !a.pick?.includes(label)).map(([label, , value]) => ({ label, value }));
      list.push({ title: a.label, text: [`Add ${a.app} → "${a.operation}".`, a.choose, 'Fill in these boxes.'].filter(Boolean).join(' '), copy });
    }
  }
  list.push(v.trigger === 'event'
    ? { title: 'Save and copy the address', text: 'Save the flow, reopen the trigger and copy its "HTTP URL". Paste it in the box below.' }
    : { title: 'Save and test', text: 'Save, turn the flow on, then use Test to run it once.' });
  return list;
}

function validate(v) {
  if (v.trigger === 'event' && !v.events.length) return 'Choose at least one event.';
  if (!v.message.trim()) return 'Write a message or title.';
  if (!chosen(v).length) return 'Choose at least one action under "Then do this".';
  if (v.approval && emailError(v.approvers)) return 'Enter one or more approver email addresses.';
  return chosen(v).map((a) => a.check(v)).find(Boolean) || null;
}

const when = (trigger) => (v) => v.trigger === trigger;

export const CUSTOM = {
  key: 'custom',
  name: 'Build your own flow',
  summary: 'Choose what starts it, add a filter or an approval, and pick any number of actions.',
  needsUrl: (v) => v.trigger === 'event',
  // A test ping carries no record, so it would be filtered out or would raise a meaningless approval.
  sendsTest: (v) => !v.approval && !filtering(v),
  events: (v) => (v.approval || filtering(v) ? v.events : [...v.events, 'aitp.test.ping']),
  connectors: (v) => [...new Set([
    ...(v.trigger === 'email' ? ['shared_office365'] : []),
    ...(v.approval ? ['shared_approvals'] : []),
    ...chosen(v).map((a) => a.connector).filter(Boolean),
  ])],
  defaults: {
    trigger: 'event', events: ['aitp.issue.created'], frequency: 'Week', day: 'Sunday', hour: '6', subjectFilter: '',
    filterField: '', filterValue: '', message: 'AI Transformation update', approval: false, approvers: '', actions: [],
    channel: '', chatTo: '', mailTo: '', listSite: '', listName: '', fileSite: '', folder: '', planLink: '', severity: 'Medium', otherUrl: '',
  },
  questions: (v) => [
    { key: 'trigger', label: 'When should it run?', type: 'select', options: TRIGGERS },
    { key: 'events', label: 'Which events?', type: 'checks', options: ALL_EVENTS, showIf: when('event') },
    ...SCHEDULE_QUESTIONS.map((q) => ({ ...q, showIf: (x) => x.trigger === 'schedule' && (!q.showIf || q.showIf(x)) })),
    { key: 'subjectFilter', label: 'Only emails whose subject contains (optional)', placeholder: 'AI issue', showIf: when('email') },
    { key: 'filterField', label: 'Only run when…', type: 'select', options: FILTER_FIELDS, showIf: when('event') },
    { key: 'filterValue', label: '…this text', placeholder: 'High', showIf: (x) => x.trigger === 'event' && !!x.filterField },
    { key: 'message', label: 'Your message or title', hint: 'Details of what happened are added automatically.' },
    { key: 'approval', label: 'Ask someone to approve before the actions run', type: 'toggle' },
    { key: 'approvers', label: 'Approver emails', placeholder: 'ciso@contoso.com; legal@contoso.com', showIf: (x) => x.approval },
    { key: 'actions', label: 'Then do this', type: 'checks', options: available(v).map((a) => [a.key, a.label]) },
    ...chosen(v).flatMap((a) => a.questions),
  ],
  validate,
  build,
  steps,
};
