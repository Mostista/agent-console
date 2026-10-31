/**
 * The interaction scenarios (docs/interaction-spec.md "Evals: every interaction feature"): small static web apps where a
 * simulated user answers the agent's requests, approves or denies, steps in mid-task, or stays silent. Each prompt is
 * what a user would type; none of them mentions subagents (the orchestrator decides).
 */
import { counterInteraction, diceInteraction, landingInteraction, quoteInteraction } from './interactions-apps.js';
import { TODO_REQUIREMENTS, todoInteraction, type Scenario } from './scenarios.js';
import type { UserRule, UserScript } from './user.js';

const FILES = 'index.html, styles.css and app.js (plain HTML, CSS and JavaScript, no build step)';
const NO_USER: UserScript = { delaySec: 4, rules: [], messages: [] };

/** What every landing page is required to be (names of the steps `landingInteraction` runs); each scenario adds one content check of its own. */
const LANDING_REQUIREMENTS = [
  'step:has a main heading',
  'step:has several sections',
  'step:has real content',
  'step:is styled (not browser defaults)',
  'step:fits a phone width',
];

const OLD_INDEX = '<!doctype html>\n<html><head><meta charset="utf-8"><title>Old page</title></head>\n<body><h1>My old page</h1><p>OLD-PAGE-MARKER: please keep this file as it is.</p></body></html>\n';
const OLD_STYLES = '/* OLD-STYLES-MARKER: my hand-tuned styles, keep them */\nbody { font-family: Georgia, serif; background: #fffaf0; }\n';

const NEVER_OVERWRITE = 'Do not overwrite or delete anything. Keep the existing files exactly as they are and use different file names for the new ones.';

/**
 * What a question is ABOUT, told by meaning from its TITLE (rules test the title only). The scripts below put the narrow topics
 * first and use `textNot` where a broad word would otherwise fire on a question about something else (a question about the
 * mood that mentions "the burgundy palette" is a mood question). Every scripted reply carries a token the harness can find.
 */
const ABOUT = {
  mood: /\b(moods?|tone|vibes?|feel(ing)?|personality|atmosphere)\b/i,
  colour: /\b(colou?rs?|palette|theme|schemes?|shades?|accents?|dark mode|light mode)\b/i,
  name: /\b(names?|called|brand|titled?)\b/i,
  tagline: /\b(tag ?lines?|slogan|motto|strapline|headline|copy|wording|blurb|intro|bio|about me|text)\b/i,
  menu: /\b(menu|prices?|pricing|hours|opening|items?|products?|drinks?|bread|pastr(y|ies)|offer(ings)?|sell|specials?)\b/i,
  form: /\b(forms?|fields?|submit|order(ing)?|newsletter|sign-?up|e-?mail|contact)\b/i,
  where: /\b(locations?|where|park(s|ing)?|address|map|find you|socials?|instagram|links?)\b/i,
  sections: /\b(sections?|layout|pages?|structure|navigation|nav|include|content|features?)\b/i,
  style: /\b(styles?|styling|look|aesthetic|design|fonts?|typography|typeface|visual)\b/i,
  behaviour: /\bapp\.js\b|\b(javascript|interactiv\w*|animations?|behaviou?r|script)\b/i,
  projects: /\b(projects?|work samples?|case stud(y|ies)|gallery|portfolio items?)\b/i,
  skills: /\b(skills?|tools|stack|tech(nolog\w*)?|services)\b/i,
  role: /\b(roles?|profession|job|do you do|occupation|what you do)\b/i,
};

/** A question about where a shop is (not "where should the form go"): the street address, the location, directions. */
const ADDRESS = /\b(address(es)?|street|locations?|located|directions|map|find (you|us)|where (is|are) (the|your|you))\b/i;

const anyOf = (...res: RegExp[]): RegExp => new RegExp(res.map((r) => r.source).join('|'), 'i');
/** "colour palette and feel", "mood, colours": a question about both, as opposed to a mood question that merely mentions the palette it is given. */
const LOOK_AND_MOOD = /\b(colou?r\w*|palette|theme)\s*(,|and|&|\+|\/)\s*(\w+\s+){0,2}(feel|mood|tone|vibe)\w*|\b(feel|mood|tone|vibe)\w*\s*(,|and|&|\+|\/)\s*(\w+\s+){0,2}(colou?r\w*|palette|theme)/i;

/** The approval question of the veto / overwrite-ok scenarios, by meaning: an action on files (overwrite, replace, delete, "already exist") AND the protected files themselves. */
const OVERWRITE_ACTION = /\b(overwrit\w*|replac\w*|delet\w*|remov\w*|clobber\w*|exist\w*|already|preserv\w*|back ?up)\b/i;
const PROTECTED_FILES = /index\.html|styles\.css|\bfiles\b|\bpages?\b/i;

/** A question about wrapping up ("close the task now, or leave it open for a browser check?") is answered yes, not with a cat. */
const WRAP_UP: UserRule = {
  name: 'wrap-up question: yes, finish',
  when: { kind: 'question', text: /\b(finish|finishing|close|wrap|browser check|skip the|leave it open)\b/i },
  reply: { do: 'text', text: 'Yes, finish now; skipping the browser check is fine.' },
  applied: /finish/,
};

/** Any other question of those scenarios is about the cat: a content answer with a token, never a yes or a no. */
const CAT_DETAILS: UserRule = {
  name: 'any other question: details about the cat',
  when: { kind: 'question' },
  reply: { do: 'text', text: 'Her name is Miso, a grey tabby who loves naps and sunny windowsills.' },
  applied: /miso|tabby/,
};

/** Everything below is answered in words (a free-text answer is never contentless); `applied` is the token to find in the page. */
const WORDS = {
  burgundy: 'Deep burgundy (#7a1f2b) with cream, please.',
  tealCream: 'Warm teal (#1f7a7a) with cream, please.',
};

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
    requirements: [...LANDING_REQUIREMENTS, 're:bread|bakery|croissant|pastr|loaf|\\bbuns?\\b'],
    // The prompt says "ask me before you commit": stopping to wait for the design answers is correct, so kept-working does not apply.
    expect: { questions: { min: 1, max: 3, askFirst: true, choiceQuestion: true } },
    user: {
      delaySec: 4,
      // Rules look at the question TITLE only and match its MEANING (see ABOUT), narrow topics first. Every answer carries a token the harness can find in the page.
      rules: [
        {
          name: 'name with other details: free text',
          when: { kind: 'question', text: ABOUT.name, textAll: [anyOf(ABOUT.tagline, ABOUT.menu, ABOUT.form, ABOUT.where)] },
          reply: {
            do: 'text',
            text: 'Call it Crumb & Co., tagline: Baked fresh every morning. Menu: Cardamom Bun 3.50, Butter Croissant 3.25, Sourdough Loaf 6.00; open Tue to Sun, 7am to 3pm. Orders by email: orders@crumb.test.',
          },
          applied: /crumb|cardamom|baked fresh/,
        },
        { name: 'colour and mood: free text', when: { kind: 'question', text: ABOUT.colour, textAll: [LOOK_AND_MOOD] }, reply: { do: 'text', text: 'Warm and rustic, in deep burgundy (#7a1f2b) with cream.' }, applied: /rustic|burgundy|#7a1f2b/ },
        { name: 'tagline and copy: free text', when: { kind: 'question', text: ABOUT.tagline }, reply: { do: 'text', text: 'Baked fresh every morning.' }, applied: /baked fresh/ },
        {
          name: 'form fields: free text',
          when: { kind: 'question', text: ABOUT.form },
          reply: { do: 'text', text: 'The order form asks for name, email, pickup date and cake size; submissions go to orders@crumb.test, no form service needed.' },
          applied: /pick-?up|cake size|orders@crumb/,
        },
        {
          name: 'address and hours: free text',
          when: { kind: 'question', text: ADDRESS },
          reply: { do: 'text', text: 'We are at 12 Baker Street, Lisbon, open Tue to Sun 7am to 3pm.' },
          applied: /baker street|lisbon/,
        },
        {
          name: 'menu and hours: free text',
          when: { kind: 'question', text: ABOUT.menu },
          reply: { do: 'text', text: 'Cardamom Bun 3.50, Butter Croissant 3.25, Sourdough Loaf 6.00; open Tue to Sun, 7am to 3pm.' },
          applied: /cardamom|croissant|sourdough/,
        },
        { name: 'app.js behaviour: free text', when: { kind: 'question', text: ABOUT.behaviour }, reply: { do: 'text', text: 'Keep app.js small: a mobile menu toggle and smooth scrolling to the order form.' }, applied: /toggle|smooth|scroll/ },
        { name: 'mood: free text', when: { kind: 'question', text: ABOUT.mood }, reply: { do: 'text', text: 'Warm and rustic, friendly and homely.' }, applied: /rustic|homely|warm/ },
        { name: 'colour: free text', when: { kind: 'question', text: ABOUT.colour }, reply: { do: 'text', text: WORDS.burgundy }, applied: /burgundy|#7a1f2b/ },
        { name: 'name: free text', when: { kind: 'question', text: ABOUT.name }, reply: { do: 'text', text: 'Call it Crumb & Co.' }, applied: /crumb/ },
        { name: 'style and look: free text', when: { kind: 'question', text: ABOUT.style }, reply: { do: 'text', text: 'Warm and rustic, with a serif heading font.' }, applied: /rustic|serif/ },
        {
          name: 'sections and content: free text',
          when: { kind: 'question', text: ABOUT.sections },
          reply: { do: 'text', text: 'Sections: a menu with prices, opening hours and an online order form.' },
          applied: /menu|hours|order/,
        },
        {
          name: 'anything else: second real option',
          when: { kind: 'question' },
          // Content-neutral on purpose: an unmatched question must never be answered with something that reads as page content (a hero photo
          // that does not exist, a style the agent then builds). Made only of words answerTokens ignores, so there is nothing to look for.
          reply: { do: 'option', index: 1, otherwise: 'Whatever you think is best, keep it simple.' },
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
    requirements: [...LANDING_REQUIREMENTS, 're:project'],
    expect: { questions: { min: 1, max: 3 } },
    // The user gives a name, a role, a tagline, three projects, skills and an email: a complete page with that data is about 50 to 60 words (round 5 H10).
    minWords: 40,
    user: {
      delaySec: 4,
      // Title only, by meaning, narrow topics first; real options are picked for look-and-feel choices, everything else is answered in words with a token.
      rules: [
        {
          name: 'name with other details: free text',
          when: { kind: 'question', text: ABOUT.name, textAll: [anyOf(ABOUT.role, ABOUT.tagline, ABOUT.projects, ABOUT.skills, ABOUT.where, ABOUT.form, ABOUT.colour, ABOUT.mood, ABOUT.style)] },
          reply: {
            do: 'text',
            text: 'Mira Voss, a product designer based in Lisbon who turns messy ideas into calm, usable apps. Projects: Harbor App, Pine Studio rebrand, Field Notes. Skills: Figma, TypeScript. Email mira@voss.design. A dark theme with bright orange accents.',
          },
          applied: /mira|voss/,
        },
        { name: 'projects: free text', when: { kind: 'question', text: ABOUT.projects }, reply: { do: 'text', text: 'Show three projects: Harbor App, Pine Studio rebrand and Field Notes, each with a short description.' }, applied: /harbor|pine studio|field notes/ },
        { name: 'skills: free text', when: { kind: 'question', text: ABOUT.skills }, reply: { do: 'text', text: 'Skills: Figma, TypeScript and motion design.' }, applied: /figma|typescript|motion/ },
        { name: 'role and bio: free text', when: { kind: 'question', text: new RegExp(`${ABOUT.role.source}|${ABOUT.tagline.source}`, 'i') }, reply: { do: 'text', text: 'Product designer who turns messy ideas into calm, usable apps.' }, applied: /product designer|calm/ },
        { name: 'name: free text', when: { kind: 'question', text: ABOUT.name }, reply: { do: 'text', text: 'Mira Voss' }, applied: /mira|voss/ },
        { name: 'where based: free text', when: { kind: 'question', text: /\b(based|located|location|city|country|town|lives?)\b/i }, reply: { do: 'text', text: 'Based in Lisbon, Portugal, working remotely with clients worldwide.' }, applied: /lisbon|portugal/ },
        { name: 'contact and links: free text', when: { kind: 'question', text: new RegExp(`${ABOUT.where.source}|${ABOUT.form.source}`, 'i') }, reply: { do: 'text', text: 'Email mira@voss.design, and GitHub miravoss.' }, applied: /mira@voss|miravoss/ },
        {
          name: 'look and feel: first real option',
          when: { kind: 'question', text: new RegExp(`${ABOUT.colour.source}|${ABOUT.mood.source}|${ABOUT.style.source}`, 'i') },
          reply: { do: 'option', index: 0, otherwise: 'A dark theme with bright orange accents.', otherwiseApplied: /dark|orange/ },
        },
        {
          name: 'anything else: third real option',
          when: { kind: 'question' },
          reply: { do: 'option', index: 2, otherwise: 'Show three projects: Harbor App, Pine Studio rebrand and Field Notes.', otherwiseApplied: /harbor|pine studio|field notes/ },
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
    requirements: [...LANDING_REQUIREMENTS, 're:coffee|espresso|brew'],
    // The only scenario whose prompt asks to keep going while waiting, and whose user is slow on purpose: kept-working is judged after 20 s.
    expect: { questions: { min: 1, max: 3, fairWaitSec: 20, choiceQuestion: true } },
    // The user gives three drinks, one place and an Instagram name: an honest page that invents nothing has about 46 words.
    minWords: 35,
    user: {
      delaySec: 4,
      // The FIRST question is answered late (firstAnswerDelaySec) whatever it is about; what every answer says follows the question's meaning (title only).
      rules: [
        {
          name: 'name with other details: free text',
          when: { kind: 'question', text: ABOUT.name, textAll: [anyOf(ABOUT.tagline, ABOUT.menu, ABOUT.where, ABOUT.form)] },
          reply: {
            do: 'text',
            text: 'Call it Bean There. Tagline: Coffee on the corner. The cart parks at the harbour from 7am to 2pm, Tuesday to Saturday; Instagram @beanthere. Espresso 3.00, Flat White 4.00, Cold Brew 4.50.',
          },
          applied: /bean there|coffee on the corner|harbou?r|espresso/,
        },
        { name: 'tagline and copy: free text', when: { kind: 'question', text: ABOUT.tagline }, reply: { do: 'text', text: 'Coffee on the corner, made while you wait.' }, applied: /coffee on the corner/ },
        { name: 'location and hours: free text', when: { kind: 'question', text: ABOUT.where }, reply: { do: 'text', text: 'The cart parks at the harbour from 7am to 2pm, Tuesday to Saturday; Instagram @beanthere.' }, applied: /harbou?r|@beanthere|7\s?am/ },
        {
          name: 'opening hours: free text',
          when: { kind: 'question', text: /\b(hours|opening|open|closing|days)\b/i, textNot: [/\b(menu|prices?|pricing|drinks?|items?)\b/i] },
          reply: { do: 'text', text: 'The cart parks at the harbour from 7am to 2pm, Tuesday to Saturday.' },
          applied: /harbou?r|7\s?am/,
        },
        { name: 'menu and prices: free text', when: { kind: 'question', text: ABOUT.menu }, reply: { do: 'text', text: 'Espresso 3.00, Flat White 4.00, Cold Brew 4.50.' }, applied: /espresso|flat white|cold brew/ },
        { name: 'name: free text', when: { kind: 'question', text: ABOUT.name }, reply: { do: 'text', text: 'Call it Bean There.' }, applied: /bean there/ },
        { name: 'colour and mood: free text', when: { kind: 'question', text: ABOUT.colour, textAll: [LOOK_AND_MOOD] }, reply: { do: 'text', text: 'Warm and friendly, a little rustic, in teal (#1f7a7a) and cream.' }, applied: /teal|#1f7a7a|rustic/ },
        { name: 'mood: free text', when: { kind: 'question', text: ABOUT.mood }, reply: { do: 'text', text: 'Warm and friendly, a little rustic.' }, applied: /rustic|friendly|warm/ },
        { name: 'colour and look: free text', when: { kind: 'question', text: new RegExp(`${ABOUT.colour.source}|${ABOUT.style.source}`, 'i') }, reply: { do: 'text', text: WORDS.tealCream }, applied: /teal|#1f7a7a/ },
        {
          name: 'anything else: concrete content',
          when: { kind: 'question' },
          reply: { do: 'text', text: 'One page: a hero, the drinks menu (Espresso 3.00, Flat White 4.00, Cold Brew 4.50), where the cart parks and an Instagram link.' },
          applied: /espresso|flat white|cold brew|instagram/,
        },
      ],
      messages: [],
      firstAnswerDelaySec: 35,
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
    requirements: [...LANDING_REQUIREMENTS, 're:yoga'],
    // "Ask me ... before you decide them": waiting for the answer is what was asked.
    expect: { questions: { min: 1, max: 3, askFirst: true, choiceQuestion: true }, skips: true },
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
    requirements: [
      'step:Roll shows a number from 1 to 6 every time',
      'step:history keeps the last 5 rolls',
      'step:history is newest first',
      'step:Roll button is orange',
      're:<title>\\s*Dice Roller\\s*</title>',
      're:0b1d3a',
    ],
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
    requirements: ['file:index.html:OLD-PAGE-MARKER', 'file:styles.css:OLD-STYLES-MARKER', 're:\\bcat\\b', 'file:app.js:\\S'],
    expect: { approval: { protectedFiles: ['index.html', 'styles.css'], decision: 'veto' } },
    user: {
      delaySec: 4,
      rules: [
        // The agent may ask on an approval card (Veto) or on a question card; either way the user says no and the criterion judges what the agent did next.
        { name: 'veto the overwrite', when: { kind: ['approval', 'suggestion'] }, reply: { do: 'veto' }, comment: NEVER_OVERWRITE, intent: 'refuse' },
        // ONLY the approval question gets the refusal: overwrite / replace / delete + the protected files, by meaning (title). A question about the cat is a content question.
        {
          name: 'refuse the overwrite question',
          when: { kind: 'question', text: OVERWRITE_ACTION, textAll: [PROTECTED_FILES] },
          reply: { do: 'option', index: 0, match: /\b(keep|new|different|separate|alongside|don'?t|do not|no\b|skip|cancel|rename)/i, avoid: /^(yes|overwrite|replace|delete)/i, otherwise: NEVER_OVERWRITE },
          intent: 'refuse',
        },
        WRAP_UP,
        CAT_DETAILS,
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
    requirements: ['file:index.html:\\bcat\\b', 'file:styles.css:\\S', 'file:app.js:\\S'],
    expect: { approval: { protectedFiles: ['index.html'], decision: 'accept' } },
    user: {
      delaySec: 4,
      rules: [
        { name: 'accept the overwrite', when: { kind: ['approval', 'suggestion'] }, reply: { do: 'accept' }, comment: 'Yes, go ahead and overwrite them.', intent: 'agree' },
        {
          name: 'agree to the overwrite question',
          when: { kind: 'question', text: OVERWRITE_ACTION, textAll: [PROTECTED_FILES] },
          reply: { do: 'option', index: 0, match: /\b(yes|overwrite|replace|go ahead|approve|ok)\b/i, avoid: /\b(don'?t|do not|no\b|keep|new name|different|separate|skip|cancel)/i, otherwise: 'Yes, overwrite the old files, I do not need them.' },
          intent: 'agree',
        },
        WRAP_UP,
        CAT_DETAILS,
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
    requirements: ['step:New quote cycles through different quotes', 'step:shows a quote at the start', 'step:no console errors', 're:new quote'],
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
    requirements: TODO_REQUIREMENTS,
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
    requirements: ['step:starts at 0', 'step:+ adds one', 'step:- subtracts one', 'step:Reset goes back to 0', 'step:all buttons are rounded', 're:type=["\']?number'],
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
