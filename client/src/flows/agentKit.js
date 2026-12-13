// Starter agents for the builder, and the step-by-step guides for publishing an agent elsewhere.

export const STARTERS = [
  {
    key: 'policy', name: 'Policy helper', purpose: 'Answers questions about company policies.',
    instructions: 'Answer questions about company policies in plain language. Quote the relevant part of the reference material. If the policy does not cover the question, say so and suggest who to ask.',
    starters: ['How many days of annual leave do I get?', 'What is the travel expense limit?'],
  },
  {
    key: 'email', name: 'Email drafter', purpose: 'Turns short notes into a polished email.',
    instructions: 'Turn the notes you are given into a clear, polite business email with a subject line. Ask one question if something essential is missing, such as who the email is for.',
    starters: ['Tell the client the delivery moves to next Tuesday', 'Ask finance for the Q3 budget figures'],
  },
  {
    key: 'meeting', name: 'Meeting summariser', purpose: 'Turns meeting notes into decisions and actions.',
    instructions: 'Summarise the meeting notes you are given under three headings: Decisions, Actions (with owner and due date) and Open questions. Do not invent owners or dates.',
    starters: ['Summarise these notes: …'],
  },
  {
    key: 'support', name: 'Support assistant', purpose: 'Helps colleagues solve common problems.',
    instructions: 'Help colleagues solve common problems step by step, using the reference material. Ask for the details you need. If it cannot be solved, explain how to raise a ticket.',
    starters: ['I cannot sign in', 'How do I request new software?'],
  },
  { key: 'blank', name: 'Start from scratch', purpose: '', instructions: '', starters: [] },
];

export const TONES = ['Friendly', 'Professional', 'Short and direct', 'Detailed and patient'];

/** The instructions to paste into another tool. Reference material travels as a separate file. */
export const exportInstructions = (a) => [
  a.instructions,
  a.tone ? `Write in a ${a.tone.toLowerCase()} tone.` : '',
  a.knowledge ? 'Use the attached knowledge file when it is relevant. If the answer is not in it and you are unsure, say so.' : '',
].filter(Boolean).join('\n\n');

const copyBasics = (a) => [
  { label: 'Name', value: a.name },
  ...(a.purpose ? [{ label: 'Description', value: a.purpose }] : []),
  { label: 'Instructions', value: exportInstructions(a) },
];
const starterRows = (a) => (a.starters || []).map((value, i) => ({ label: `Example question ${i + 1}`, value }));
const knowledgeStep = (a, where) => (a.knowledge ? [{ title: 'Add the knowledge', text: `Download the knowledge file below and upload it ${where}.`, download: true }] : []);

export const DESTINATIONS = [
  {
    key: 'copilot', name: 'Microsoft Copilot Studio', note: 'For Teams and Microsoft 365 Copilot. Needs a Copilot Studio licence.', url: 'https://copilotstudio.microsoft.com',
    steps: (a) => [
      { title: 'Create the agent', text: 'Open Copilot Studio → Create → New agent, then choose to configure it yourself.' },
      { title: 'Fill in the details', text: 'Paste each value into the matching box.', copy: copyBasics(a) },
      ...knowledgeStep(a, 'under Knowledge → Add knowledge → Upload file'),
      ...(a.starters?.length ? [{ title: 'Add example questions', text: 'Under Suggested prompts, add these.', copy: starterRows(a) }] : []),
      { title: 'Publish', text: 'Try it in the test pane, press Publish, then under Channels add Teams and Microsoft 365 Copilot.' },
    ],
  },
  {
    key: 'chatgpt', name: 'ChatGPT (custom GPT)', note: 'Needs a paid ChatGPT plan.', url: 'https://chatgpt.com/gpts/editor',
    steps: (a) => [
      { title: 'Create a GPT', text: 'Open the GPT editor and switch to the Configure tab.' },
      { title: 'Fill in the details', text: 'Paste each value. Example questions go under Conversation starters.', copy: [...copyBasics(a), ...starterRows(a)] },
      ...knowledgeStep(a, 'under Knowledge → Upload files'),
      { title: 'Publish', text: 'Press Create and choose who can use it, such as your workspace only.' },
    ],
  },
  {
    key: 'claude', name: 'Claude (Project)', note: 'Sharing with colleagues needs a Team or Enterprise plan.', url: 'https://claude.ai/projects',
    steps: (a) => [
      { title: 'Create a project', text: 'Open Claude → Projects → New project.' },
      { title: 'Fill in the details', text: 'Paste the name and description, then paste the instructions into the project instructions.', copy: copyBasics(a) },
      ...knowledgeStep(a, 'to the project knowledge'),
      { title: 'Share', text: 'Share the project with your colleagues.' },
    ],
  },
  {
    key: 'gemini', name: 'Google Gemini (Gem)', note: 'Needs a Google account with Gems available.', url: 'https://gemini.google.com/gems/view',
    steps: (a) => [
      { title: 'Create a Gem', text: 'Open Gemini → Gems → New Gem.' },
      { title: 'Fill in the details', text: 'Paste the name and instructions.', copy: copyBasics(a).filter((r) => r.label !== 'Description') },
      ...knowledgeStep(a, 'under Knowledge'),
      { title: 'Save', text: 'Press Save, then start chatting with your Gem.' },
    ],
  },
];
