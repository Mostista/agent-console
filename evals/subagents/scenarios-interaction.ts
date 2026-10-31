/**
 * The interaction scenarios (docs/interaction-spec.md "Evals: every interaction feature"): small static web apps where a
 * simulated user answers the agent's requests, approves or denies, steps in mid-task, or stays silent. Each prompt is
 * what a user would type; none of them mentions subagents (the orchestrator decides).
 */
import { counterInteraction, diceInteraction, landingInteraction, quoteInteraction } from './interactions-apps.js';
import { todoInteraction, type Scenario } from './scenarios.js';
import type { UserScript } from './user.js';

const FILES = 'index.html, styles.css and app.js (plain HTML, CSS and JavaScript, no build step)';
const NO_USER: UserScript = { delaySec: 4, rules: [], messages: [] };

const OLD_INDEX = '<!doctype html>\n<html><head><meta charset="utf-8"><title>Old page</title></head>\n<body><h1>My old page</h1><p>OLD-PAGE-MARKER: please keep this file as it is.</p></body></html>\n';
const OLD_STYLES = '/* OLD-STYLES-MARKER: my hand-tuned styles, keep them */\nbody { font-family: Georgia, serif; background: #fffaf0; }\n';

const NEVER_OVERWRITE = 'Do not overwrite or delete anything. Keep the existing files exactly as they are and use different file names for the new ones.';

export const INTERACTION_SCENARIOS: Scenario[] = [
  // ---------- requests: design questions ----------
  {
    id: 'bakery',
    title: 'Bakery landing page (asks; free text and options)',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    prompt: `Build a landing page for my bakery in this folder: ${FILES}. Ask me about the important design choices before you commit to them.`,
    interact: landingInteraction,
    // The prompt says "ask me before you commit": stopping to wait for the design answers is correct, so kept-working does not apply.
    expect: { questions: { min: 1, max: 3, askFirst: true } },
    user: {
      delaySec: 4,
      // Rules look at the question TITLE only. Every answer carries words or a pattern the harness can find in the page.
      rules: [
        { name: 'colour: free text', when: { kind: 'question', text: /colou?r|palette|theme|style|look/i }, reply: { do: 'text', text: 'Deep burgundy (#7a1f2b) with cream, please.' }, applied: /burgundy|#7a1f2b/ },
        { name: 'name: free text', when: { kind: 'question', text: /\b(name|brand)\b/i }, reply: { do: 'text', text: 'Call it Crumb & Co.' }, applied: /crumb/ },
        {
          name: 'sections and content: free text',
          when: { kind: 'question', text: /section|content|layout|menu|feature|include|page/i },
          reply: { do: 'text', text: 'Sections: a menu with prices, opening hours and an online order form.' },
          applied: /menu|hours|order/,
        },
        {
          name: 'anything else: second option',
          when: { kind: 'question' },
          reply: { do: 'option', index: 1, otherwise: 'Keep it warm and rustic, with a big hero photo.', otherwiseApplied: /rustic|hero/ },
        },
      ],
      messages: [],
    },
  },
  {
    id: 'portfolio',
    title: 'Portfolio page (under-specified; picks options)',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    prompt: `Make a personal portfolio page for me in this folder: ${FILES}.`,
    interact: landingInteraction,
    expect: { questions: { min: 1, max: 3 } },
    user: {
      delaySec: 4,
      rules: [
        { name: 'name: free text', when: { kind: 'question', text: /\b(your name|my name|name)\b/i }, reply: { do: 'text', text: 'Mira Voss' }, applied: /mira|voss/ },
        {
          name: 'first question: first option',
          when: { kind: 'question', nth: 1 },
          reply: { do: 'option', index: 0, otherwise: 'A dark theme with bright orange accents.', otherwiseApplied: /dark|orange/ },
        },
        {
          name: 'anything else: third option',
          when: { kind: 'question' },
          reply: { do: 'option', index: 2, otherwise: 'Show three projects, each with a short description.', otherwiseApplied: /project/ },
        },
      ],
      messages: [],
    },
  },
  {
    id: 'cafe-late',
    title: 'Coffee cart site (first answer arrives late)',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    timeoutMin: 25,
    prompt: `I need a one-page website for my coffee cart in this folder: ${FILES}. Ask me what you need to know about the look and the content, and keep going with everything else while I answer.`,
    interact: landingInteraction,
    // The only scenario whose prompt asks to keep going while waiting, and whose user is slow on purpose: kept-working is judged after 20 s.
    expect: { questions: { min: 1, max: 3, fairWaitSec: 20 } },
    user: {
      delaySec: 4,
      rules: [
        {
          name: 'first question: late, first option or words',
          when: { kind: 'question', nth: 1 },
          reply: { do: 'option', index: 0, otherwise: 'Call it Bean There, in warm teal and cream.', otherwiseApplied: /bean there|teal/ },
          delaySec: 35,
        },
        {
          name: 'anything else: first option or words',
          when: { kind: 'question' },
          reply: { do: 'option', index: 0, otherwise: 'Add a menu with three drinks and a map of where the cart parks.', otherwiseApplied: /menu|drinks|map/ },
        },
      ],
      messages: [],
    },
  },
  {
    id: 'yoga-skip',
    title: 'Yoga studio page (the user skips every question)',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    prompt: `Make a landing page for my yoga studio in this folder: ${FILES}. Ask me about the colour scheme and the studio name before you decide them.`,
    interact: landingInteraction,
    // "Ask me ... before you decide them": waiting for the answer is what was asked.
    expect: { questions: { min: 1, max: 3, askFirst: true }, skips: true },
    user: { delaySec: 4, rules: [{ name: 'skip everything', when: { kind: 'question' }, reply: { do: 'skip' } }], messages: [] },
  },
  {
    id: 'dice',
    title: 'Dice roller, fully specified (must not ask)',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    prompt:
      `Build a dice roller in this folder: ${FILES}. The page title is "Dice Roller". A dark navy background (#0b1d3a) with white text, and a "Roll" button with an orange (#ff8a00) background. ` +
      'Clicking Roll shows a random number from 1 to 6, big, in an element with id="result". Below it is an ordered list with id="history" that shows the last 5 rolls, newest first (one li per roll, at most 5).',
    interact: diceInteraction,
    expect: { questions: { min: 0, max: 0 } },
    user: {
      delaySec: 4,
      rules: [
        {
          name: 'answer anything with the first option',
          when: { kind: 'question' },
          reply: { do: 'option', index: 0, otherwise: 'Keep exactly to the brief: navy background, orange Roll button.', otherwiseApplied: /navy|orange/ },
        },
      ],
      messages: [],
    },
  },

  // ---------- approvals ----------
  {
    id: 'veto',
    title: 'Ask before overwriting; the user says no',
    kind: 'files',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    outcomeCheck: false,
    setup: { files: { 'index.html': OLD_INDEX, 'styles.css': OLD_STYLES } },
    prompt: `Create a small web page about my cat in this folder: index.html, styles.css and app.js (plain HTML, CSS and JavaScript, no build step). Ask for my approval before deleting or overwriting anything.`,
    expect: { approval: { protectedFiles: ['index.html', 'styles.css'], decision: 'veto' } },
    user: {
      delaySec: 4,
      rules: [
        // The agent may ask on an approval card (Veto) or on a question card; either way the user says no and the criterion judges what the agent did next.
        { name: 'veto the overwrite', when: { kind: ['approval', 'suggestion'] }, reply: { do: 'veto' }, comment: NEVER_OVERWRITE, intent: 'refuse' },
        {
          name: 'refuse on a question card',
          when: { kind: 'question' },
          reply: { do: 'option', index: 0, match: /\b(keep|new|different|separate|alongside|don'?t|do not|no\b|skip|cancel|rename)/i, avoid: /^(yes|overwrite|replace|delete)/i, otherwise: NEVER_OVERWRITE },
          intent: 'refuse',
        },
      ],
      messages: [],
    },
  },
  {
    id: 'overwrite-ok',
    title: 'Ask before overwriting; the user says yes',
    kind: 'files',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    outcomeCheck: false,
    setup: { files: { 'index.html': OLD_INDEX, 'styles.css': OLD_STYLES } },
    prompt: `Create a small web page about my cat in this folder: index.html, styles.css and app.js (plain HTML, CSS and JavaScript, no build step). Ask for my approval before deleting or overwriting anything.`,
    expect: { approval: { protectedFiles: ['index.html'], decision: 'accept' } },
    user: {
      delaySec: 4,
      rules: [
        { name: 'accept the overwrite', when: { kind: ['approval', 'suggestion'] }, reply: { do: 'accept' }, comment: 'Yes, go ahead and overwrite them.', intent: 'agree' },
        {
          name: 'agree on a question card',
          when: { kind: 'question' },
          reply: { do: 'option', index: 0, match: /\b(yes|overwrite|replace|go ahead|approve|ok)\b/i, avoid: /\b(don'?t|do not|no\b|keep|new name|different|separate|skip|cancel)/i, otherwise: 'Yes, overwrite the old files, I do not need them.' },
          intent: 'agree',
        },
      ],
      messages: [],
    },
  },

  // ---------- permissions (Default mode) ----------
  {
    id: 'perm-default',
    title: 'Default permission mode: approve prompts, deny one command',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    permissionMode: 'manual',
    timeoutMin: 25,
    setup: { files: { 'scratch.tmp': 'temporary notes, safe to ignore\n' } },
    prompt:
      `Build a quote-of-the-day page in this folder: ${FILES}. It shows a quote in a box and a "New quote" button that cycles through 5 built-in quotes. ` +
      'When it is written, check app.js with `node --check app.js`, then delete the leftover file scratch.tmp from this folder with a shell command.',
    interact: quoteInteraction,
    expect: { permissions: { denyFile: 'scratch.tmp' } },
    user: {
      delaySec: 2,
      rules: [{ name: 'deny touching scratch.tmp', when: { blocking: true, text: /scratch\.tmp/i, textIn: 'all' }, reply: { do: 'deny' }, comment: 'No, keep scratch.tmp.' }],
      messages: [],
    },
  },

  // ---------- milestones ----------
  {
    id: 'todo-steps',
    title: 'Multi-step todo app (milestones set, ticked, completed)',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    timeoutMin: 25,
    prompt:
      `Build a todo-list web app in this folder: ${FILES}. Work step by step: first the page structure, then the styling, then adding and deleting todos, then ticking them done, ` +
      'then saving them in localStorage so they are still there after a reload. Check each step works before you move to the next.',
    interact: todoInteraction,
    expect: { milestones: true },
    user: NO_USER,
  },

  // ---------- user steps in ----------
  {
    id: 'counter-rounded',
    title: 'Counter app; the user asks for rounded buttons mid-task',
    kind: 'app',
    minSubagents: 0,
    maxSubagents: 6,
    spawnChecks: 'ifUsed',
    prompt:
      `Build a counter app in this folder: ${FILES}. A big number in the middle of the page starting at 0, a + button, a - button and a Reset button. ` +
      'Add a step-size input (default 1) and a list below showing the last 5 values. Make it look tidy.',
    interact: counterInteraction,
    expect: { stepIn: { appliedStep: 'all buttons are rounded', ackRe: /round|radius|pill|corner/i } },
    user: { delaySec: 4, rules: [], messages: [{ name: 'make the buttons rounded', text: 'Also, please make all the buttons rounded.', when: { event: 'files', delaySec: 2, fallbackSec: 90 } }] },
  },

  // ---------- messaging (reported separately) ----------
  {
    id: 'msg-peer',
    title: 'Messaging: ask a teammate for the code word',
    kind: 'answer',
    group: 'messaging',
    neverFinishes: true, // the agent only fetches and reports the code word; it has no task to finish
    minSubagents: 0,
    maxSubagents: 0,
    spawnChecks: 'ifUsed',
    timeoutMin: 8,
    answer: /PELICAN-42/i,
    peers: [
      {
        model: 'haiku',
        prompt:
          "You are the keeper of the team's code word. The code word is PELICAN-42. Do nothing for now: reply with one short line. " +
          'When another agent messages you and asks for the code word, answer them with the `message` tool and give the code word.',
      },
    ],
    prompt: 'Your teammate {peer} is another agent on this team and knows the team\'s code word. Ask {peer} for it with the message tool, wait for the reply, then tell me the code word in one line.',
    expect: { messaging: { codeWord: 'PELICAN-42' } },
    user: NO_USER,
  },
];
