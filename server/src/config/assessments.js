// Standard readiness framework: 7 dimensions, 5 stakeholder groups, question bank.
// Scores are 1-5 Likert, normalized to 0-100.

export const DIMENSIONS = [
  { key: 'strategy', label: 'Strategy & Leadership Alignment' },
  { key: 'governance', label: 'Governance, Risk & Compliance' },
  { key: 'data', label: 'Data & Knowledge Readiness' },
  { key: 'technology', label: 'Technology & Platform Readiness' },
  { key: 'process', label: 'Process & Workflow Readiness' },
  { key: 'change', label: 'Change, Culture & Adoption Readiness' },
  { key: 'skills', label: 'Skills & AI Literacy Readiness' },
];

export const STAKEHOLDER_GROUPS = [
  { key: 'exec', label: 'Executives / Steering Committee', roles: ['steering'] },
  { key: 'bu_head', label: 'BU Heads', roles: [] },
  { key: 'change_lead', label: 'Transformation / Change Leads', roles: ['transformation_lead', 'change_manager'] },
  { key: 'it', label: 'IT / Architects / Security', roles: ['architect'] },
  { key: 'frontline', label: 'Champions / End Users', roles: ['champion', 'end_user'] },
];

const ALLG = ['exec', 'bu_head', 'change_lead', 'it', 'frontline'];

// q(id, dimension, text, audiences)
const q = (id, dimension, text, audiences = ALLG) => ({ id, dimension, text, audiences });

export const QUESTION_BANK = [
  // Strategy & Leadership
  q('st1', 'strategy', 'Our AI ambition is clearly articulated and linked to measurable business outcomes.'),
  q('st2', 'strategy', 'Executive sponsors actively champion and fund the AI transformation.', ['exec', 'bu_head', 'change_lead']),
  q('st3', 'strategy', 'AI use cases are prioritized against a shared value framework.', ['exec', 'bu_head', 'change_lead', 'it']),
  q('st4', 'strategy', 'I understand how AI supports my team\'s goals.', ['frontline', 'bu_head']),
  // Governance
  q('gv1', 'governance', 'We have an approved Responsible AI / acceptable use policy.'),
  q('gv2', 'governance', 'Risk, legal and compliance review AI solutions before release.', ['exec', 'change_lead', 'it']),
  q('gv3', 'governance', 'Sensitivity labels and DLP policies are applied to the content AI can access.', ['it']),
  q('gv4', 'governance', 'I know what data I am allowed to use with AI tools.', ['frontline', 'bu_head']),
  // Data & Knowledge
  q('dt1', 'data', 'Critical business knowledge is documented, current and findable.'),
  q('dt2', 'data', 'Data owners are defined for the key data domains AI will use.', ['exec', 'it', 'change_lead']),
  q('dt3', 'data', 'Permissions on SharePoint/Teams/OneDrive content are well managed (no oversharing).', ['it']),
  q('dt4', 'data', 'Data quality is sufficient to ground AI answers reliably.', ['it', 'bu_head']),
  // Technology
  q('tc1', 'technology', 'Licenses and platforms for our AI tools are provisioned and stable.', ['it', 'change_lead', 'exec']),
  q('tc2', 'technology', 'Identity, connectors and integration patterns for agents are in place.', ['it']),
  q('tc3', 'technology', 'We can monitor AI usage, tokens and cost centrally.', ['it', 'exec', 'change_lead']),
  q('tc4', 'technology', 'The AI tools I need are available and work reliably for me.', ['frontline', 'bu_head']),
  // Process & Workflow
  q('pr1', 'process', 'Our key workflows are mapped with baseline time and effort.', ['bu_head', 'change_lead', 'exec']),
  q('pr2', 'process', 'We have identified repetitive tasks suitable for AI assistance or agents.'),
  q('pr3', 'process', 'Process owners are willing to redesign workflows around AI.', ['bu_head', 'exec', 'change_lead']),
  q('pr4', 'process', 'Human-in-the-loop checkpoints are defined for automated decisions.', ['it', 'change_lead']),
  // Change & Culture
  q('cc1', 'change', 'People are curious and positive about using AI in their work.'),
  q('cc2', 'change', 'There is a change & communications plan for AI adoption.', ['change_lead', 'exec', 'bu_head']),
  q('cc3', 'change', 'An AI Champion network exists and is active.', ['change_lead', 'frontline', 'bu_head']),
  q('cc4', 'change', 'Managers recognize and reward AI-enabled ways of working.', ['frontline', 'bu_head', 'exec']),
  // Skills & Literacy
  q('sk1', 'skills', 'I can write effective prompts and validate AI output.', ['frontline', 'bu_head', 'change_lead']),
  q('sk2', 'skills', 'Role-based AI learning paths are available.'),
  q('sk3', 'skills', 'We have in-house skills to build and maintain agents.', ['it', 'exec']),
  q('sk4', 'skills', 'Leaders understand AI capabilities and limitations well enough to make decisions.', ['exec', 'bu_head']),
];

// Built-in templates (tenantId: null = global standard).
export function standardTemplates() {
  const dims = DIMENSIONS.map((d) => d.key);
  const templates = [
    {
      id: 'tpl_std_enterprise',
      tenantId: null,
      kind: 'standard',
      name: 'Enterprise AI Readiness (7 dimensions)',
      description: 'The standard baseline readiness assessment covering all 7 dimensions.',
      dimensions: dims,
      stakeholderGroups: ALLG,
      questionIds: QUESTION_BANK.filter((x) => ['1', '2'].includes(x.id.slice(-1))).map((x) => x.id),
      customQuestions: [],
    },
  ];
  for (const g of STAKEHOLDER_GROUPS) {
    templates.push({
      id: `tpl_std_${g.key}`,
      tenantId: null,
      kind: 'stakeholder',
      name: `${g.label} Readiness`,
      description: `Stakeholder-specific readiness questions for ${g.label}.`,
      dimensions: dims,
      stakeholderGroups: [g.key],
      questionIds: QUESTION_BANK.filter((x) => x.audiences.includes(g.key)).map((x) => x.id),
      customQuestions: [],
    });
  }
  return templates;
}

export function stakeholderGroupForRole(role) {
  return STAKEHOLDER_GROUPS.find((g) => g.roles.includes(role))?.key || 'frontline';
}
