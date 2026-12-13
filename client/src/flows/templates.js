// Flow templates shared by both ways of building: "create it for me" uses build(), "guide me" uses steps().
// ctx = { apiBase, apiKey, projectId }

export const EVENT_CHOICES = [
  ['aitp.video.uploaded', 'A workflow video is shared'],
  ['aitp.issue.created', 'An issue is logged'],
  ['aitp.signoff.requested', 'A sign-off is requested'],
  ['aitp.signoff.decided', 'A sign-off is decided'],
  ['aitp.timeline.changed', 'Dates change on the timeline'],
  ['aitp.phase.advanced', 'The project moves to the next phase'],
  ['aitp.kpi.thresholdBreached', 'A KPI goes off track'],
  ['aitp.assessment.assigned', 'An assessment is assigned'],
];

const WEEK_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Teams "Get link to channel" → the ids the Teams connector needs. */
export function parseChannelLink(link) {
  try {
    const url = new URL(String(link || '').trim());
    const groupId = url.searchParams.get('groupId');
    const channelId = decodeURIComponent(url.pathname.match(/\/l\/channel\/([^/]+)/)?.[1] || '');
    if (url.hostname !== 'teams.microsoft.com' || !groupId || !channelId.startsWith('19:')) return null;
    return { groupId, channelId };
  } catch {
    return null;
  }
}

export const emails = (s) => String(s || '').split(/[;,\s]+/).filter(Boolean);
export const emailError = (s) => (emails(s).length && emails(s).every((e) => /^[^@]+@[^@]+\.[^@]+$/.test(e)) ? null : 'Enter one or more email addresses.');

export const SCHEDULE_QUESTIONS = [
  { key: 'frequency', label: 'How often', type: 'select', options: [{ value: 'Hour', label: 'Every hour' }, { value: 'Day', label: 'Every day' }, { value: 'Week', label: 'Every week' }] },
  { key: 'day', label: 'On which day', type: 'select', options: WEEK_DAYS, showIf: (v) => v.frequency === 'Week' },
  { key: 'hour', label: 'At what hour (UTC)', type: 'select', options: Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` })), showIf: (v) => v.frequency !== 'Hour' },
];

export const recurrence = (v) => ({
  type: 'Recurrence',
  recurrence: {
    frequency: v.frequency,
    interval: 1,
    ...(v.frequency === 'Hour' ? {} : { timeZone: 'UTC', schedule: { hours: [v.hour], minutes: [0], ...(v.frequency === 'Week' ? { weekDays: [v.day] } : {}) } }),
  },
});

export const definition =(triggers, actions) => ({
  $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
  contentVersion: '1.0.0.0',
  parameters: { $connections: { defaultValue: {}, type: 'Object' }, $authentication: { defaultValue: {}, type: 'SecureObject' } },
  triggers,
  actions,
});

const EVENT_SCHEMA = {
  type: 'object',
  properties: {
    eventType: { type: 'string' }, projectId: { type: 'string' }, recordId: {}, occurredAt: { type: 'string' },
    actor: { type: ['object', 'null'] }, data: { type: ['object', 'null'] },
  },
};
export const httpTrigger = () =>({ manual: { type: 'Request', kind: 'Http', inputs: { schema: EVENT_SCHEMA, triggerAuthenticationType: 'All' } } });

export const connectorAction =(type, connector, operationId, parameters, runAfter = {}) => ({
  type,
  runAfter,
  inputs: {
    host: { connectionName: connector, operationId, apiId: `/providers/Microsoft.PowerApps/apis/${connector}` },
    parameters,
    authentication: "@parameters('$authentication')",
  },
});

const teamsPost = (channelLink, messageBody, runAfter) => {
  const { groupId, channelId } = parseChannelLink(channelLink);
  return connectorAction('OpenApiConnection', 'shared_teams', 'PostMessageToConversation',
    { poster: 'Flow bot', location: 'Channel', 'body/recipient/groupId': groupId, 'body/recipient/channelId': channelId, 'body/messageBody': messageBody }, runAfter);
};

/** HTTP action carrying the enterprise API key: inputs are hidden from the run history. */
export const httpAction =(inputs, runAfter = {}) => ({ type: 'Http', runAfter, inputs, runtimeConfiguration: { secureData: { properties: ['inputs'] } } });

const NOTIFY_MESSAGE = "<p><b>@{triggerBody()?['eventType']}</b><br>@{coalesce(triggerBody()?['data']?['title'], triggerBody()?['data']?['name'], triggerBody()?['data']?['message'], triggerBody()?['recordId'])}<br>By: @{triggerBody()?['actor']?['name']}</p>";

const channelQuestion = { key: 'channel', label: 'Teams channel link', type: 'text', placeholder: 'https://teams.microsoft.com/l/channel/…', hint: 'In Teams: the … next to the channel → Get link to channel' };
const channelError = (v) => (parseChannelLink(v.channel) ? null : 'Paste the link Teams gives you from "Get link to channel".');

const httpTriggerStep = {
  title: 'Start a new flow',
  text: 'Go to make.powerautomate.com → Create → Instant cloud flow → Skip. Add the trigger "When an HTTP request is received" and set "Who can trigger the flow?" to Anyone.',
};
const saveStep = { title: 'Save and copy the address', text: 'Save the flow, reopen the trigger and copy its "HTTP URL". Paste it in the box below.' };

export const TEMPLATES = [
  {
    key: 'notify',
    name: 'Notify a Teams channel',
    summary: 'Posts a message when something happens, e.g. a video is shared or an issue is logged.',
    connectors: ['shared_teams'],
    needsUrl: true,
    defaults: { channel: '', events: ['aitp.video.uploaded', 'aitp.issue.created'] },
    questions: [{ key: 'events', label: 'Tell the channel when…', type: 'events' }, channelQuestion],
    validate: (v) => (!v.events.length ? 'Choose at least one event.' : channelError(v)),
    events: (v) => [...v.events, 'aitp.test.ping'],
    build: (v) => definition(httpTrigger(), { Post_to_channel: teamsPost(v.channel, NOTIFY_MESSAGE) }),
    steps: () => [
      httpTriggerStep,
      { title: 'Add the Teams step', text: 'New step → Microsoft Teams → "Post message in a chat or channel". Post as: Flow bot. Post in: Channel. Choose your team and channel.' },
      { title: 'Write the message', text: 'In the Message box, switch to code view (</>) and paste:', copy: [{ label: 'Message', value: NOTIFY_MESSAGE }] },
      saveStep,
    ],
  },
  {
    key: 'approval',
    name: 'Approve sign-offs in Teams',
    summary: 'Approvers get an Approve / Reject card. Their answer is written back to the platform.',
    connectors: ['shared_approvals'],
    needsUrl: true,
    defaults: { approvers: '' },
    questions: [{ key: 'approvers', label: 'Approver emails', type: 'text', placeholder: 'ciso@contoso.com; legal@contoso.com', hint: 'Work accounts in your Microsoft 365. The first answer counts.' }],
    validate: (v) => (emails(v.approvers).length && emails(v.approvers).every((e) => /^[^@]+@[^@]+\.[^@]+$/.test(e)) ? null : 'Enter one or more approver email addresses.'),
    events: () => ['aitp.signoff.requested'],
    build: (v, ctx) => definition(httpTrigger(), {
      Approval: connectorAction('OpenApiConnectionWebhook', 'shared_approvals', 'StartAndWaitForAnApproval', {
        approvalType: 'Basic',
        'WebhookApprovalCreationInput/title': "@{triggerBody()?['data']?['type']} sign-off needs your approval",
        'WebhookApprovalCreationInput/assignedTo': `${emails(v.approvers).join(';')};`,
        'WebhookApprovalCreationInput/details': "Requested by @{triggerBody()?['actor']?['name']}. Due: @{triggerBody()?['data']?['dueDate']}. @{triggerBody()?['data']?['comments']}",
        'WebhookApprovalCreationInput/enableNotifications': true,
        'WebhookApprovalCreationInput/enableReassignment': true,
      }),
      Send_decision: httpAction({
        method: 'POST',
        uri: `${ctx.apiBase}/api/inbound/signoff-decision`,
        headers: { 'x-aitp-api-key': ctx.apiKey, 'content-type': 'application/json' },
        body: {
          projectId: "@triggerBody()?['projectId']",
          signOffId: "@triggerBody()?['recordId']",
          decision: "@if(equals(outputs('Approval')?['body/outcome'], 'Approve'), 'Approved', 'Rejected')",
          approverEmail: "@first(outputs('Approval')?['body/responses'])?['responder']?['email']",
          comments: "@first(outputs('Approval')?['body/responses'])?['comments']",
        },
      }, { Approval: ['Succeeded'] }),
    }),
    steps: (v, ctx) => [
      httpTriggerStep,
      { title: 'Ask for approval', text: 'New step → Approvals → "Start and wait for an approval". Type: Approve/Reject – First to respond. Rename the step to Approval. Give it a title and paste the approvers.', copy: [{ label: 'Assigned to', value: `${emails(v.approvers).join(';')};` }] },
      {
        title: 'Send the answer back',
        text: 'New step → HTTP. Method: POST. Paste the address, add the two headers (x-aitp-api-key and content-type: application/json) and paste the body. In the step settings turn on "Secure inputs".',
        copy: [
          { label: 'URI', value: `${ctx.apiBase}/api/inbound/signoff-decision` },
          { label: 'x-aitp-api-key', value: ctx.apiKey, secret: true },
          {
            label: 'Body',
            value: `{
  "projectId": "@{triggerBody()?['projectId']}",
  "signOffId": "@{triggerBody()?['recordId']}",
  "decision": "@{if(equals(outputs('Approval')?['body/outcome'], 'Approve'), 'Approved', 'Rejected')}",
  "approverEmail": "@{first(outputs('Approval')?['body/responses'])?['responder']?['email']}",
  "comments": "@{first(outputs('Approval')?['body/responses'])?['comments']}"
}`,
          },
        ],
      },
      saveStep,
    ],
  },
  {
    key: 'reminder',
    name: 'Remind the team about moved dates',
    summary: 'On a schedule, posts the tasks whose dates changed and are not yet acknowledged.',
    connectors: ['shared_teams'],
    needsUrl: false,
    defaults: { channel: '', frequency: 'Week', day: 'Sunday', hour: '6' },
    questions: [
      { key: 'frequency', label: 'How often', type: 'select', options: [{ value: 'Day', label: 'Every day' }, { value: 'Week', label: 'Every week' }] },
      { key: 'day', label: 'On which day', type: 'select', options: WEEK_DAYS, showIf: (v) => v.frequency === 'Week' },
      { key: 'hour', label: 'At what hour (UTC)', type: 'select', options: Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` })) },
      channelQuestion,
    ],
    validate: channelError,
    build: (v, ctx) => definition(
      { Recurrence: { type: 'Recurrence', recurrence: { frequency: v.frequency, interval: 1, timeZone: 'UTC', schedule: { hours: [v.hour], minutes: [0], ...(v.frequency === 'Week' ? { weekDays: [v.day] } : {}) } } } },
      {
        Get_tasks: httpAction({ method: 'GET', uri: `${ctx.apiBase}/api/inbound/projects/${ctx.projectId}/tasks?flagged=true`, headers: { 'x-aitp-api-key': ctx.apiKey } }),
        Task_titles: { type: 'Select', runAfter: { Get_tasks: ['Succeeded'] }, inputs: { from: "@body('Get_tasks')?['value']", select: "@item()?['title']" } },
        If_any: {
          type: 'If',
          runAfter: { Task_titles: ['Succeeded'] },
          expression: { and: [{ greater: ["@length(body('Task_titles'))", 0] }] },
          actions: { Post_to_channel: teamsPost(v.channel, "<p><b>These tasks have new dates:</b><br>@{join(body('Task_titles'), '<br>')}</p>") },
          else: { actions: {} },
        },
      },
    ),
    steps: (v, ctx) => [
      { title: 'Start a scheduled flow', text: `Go to make.powerautomate.com → Create → Scheduled cloud flow. Repeat every 1 ${v.frequency === 'Week' ? `week on ${v.day}` : 'day'} at ${v.hour.padStart(2, '0')}:00 UTC.` },
      {
        title: 'Fetch the changed tasks',
        text: 'New step → HTTP. Method: GET. Paste the address and the x-aitp-api-key header, rename the step to Get tasks, and turn on "Secure inputs" in its settings.',
        copy: [{ label: 'URI', value: `${ctx.apiBase}/api/inbound/projects/${ctx.projectId}/tasks?flagged=true` }, { label: 'x-aitp-api-key', value: ctx.apiKey, secret: true }],
      },
      {
        title: 'Keep just the titles',
        text: 'New step → Data Operation → Select. Switch Map to text mode. Rename the step to Task titles.',
        copy: [{ label: 'From', value: "@body('Get_tasks')?['value']" }, { label: 'Map', value: "@item()?['title']" }],
      },
      {
        title: 'Post only when there is something',
        text: 'Add a Condition: the expression below is greater than 0. Inside "If yes" add Teams → "Post message in a chat or channel" (Flow bot, Channel, your channel) with the message below.',
        copy: [{ label: 'Condition value (expression)', value: "length(body('Task_titles'))" }, { label: 'Message (code view)', value: "<p><b>These tasks have new dates:</b><br>@{join(body('Task_titles'), '<br>')}</p>" }],
      },
      { title: 'Save and test', text: 'Save, then use Test → Manually to run it once.' },
    ],
  },
];
