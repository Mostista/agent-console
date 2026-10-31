/** The simulated user's scripts (scenarios-interaction.ts): answers follow the MEANING of the question, never incidental title words. */
import { describe, expect, it } from 'vitest';
import { SCENARIOS, scenarioById } from './registry.js';
import { inboxItem } from './testkit-interaction.js';
import { answerTokens } from './interaction.js';
import { decide, isDeadEndOption, toResolve, topicText, type UserScript } from './user.js';

const script = (id: string): UserScript => scenarioById(id)?.user as UserScript;
/** The harness tests a scripted pattern case-insensitively (findAnswer). */
const found = (re: RegExp | undefined, text: string): boolean => (re ? new RegExp(re.source, 'i').test(text) : false);

/** What the simulated user does with a question card: the rule that fired, the answer sent and what the harness will look for. */
const reply = (id: string, title: string, options: string[] | null = null) => {
  const d = decide(inboxItem('x', 'o', { title, options }), script(id));
  const r = toResolve({ blocking: false, options }, d.reply);
  return { rule: d.rule, answer: r?.body.answer ?? '', picked: r?.picked, applied: r?.fallback?.applied ?? d.applied, intent: d.intent };
};

describe('every scripted answer carries a checkable token', () => {
  it('the token pattern is given and is IN the answer it belongs to', () => {
    for (const s of SCENARIOS) {
      for (const rule of s.user?.rules ?? []) {
        const r = rule.reply;
        if (r.do === 'text') {
          expect(rule.applied, `${s.id}: ${rule.name} needs an applied pattern`).toBeDefined();
          expect(found(rule.applied, r.text), `${s.id}: ${rule.name}: "${r.text}" must match ${rule.applied}`).toBe(true);
        }
        if (r.do === 'option') {
          // A refusal / agreement is judged by what the agent does next (intent), not by a word in the page; every other fallback names its token.
          // The one exception: a catch-all (no text pattern) that is content-neutral by design, made only of words that carry no token, so nothing can be mistaken for page content.
          const neutralCatchAll = rule.when.text === undefined && answerTokens(r.otherwise ?? '').length === 0;
          if (rule.intent === undefined && !neutralCatchAll) expect(r.otherwiseApplied, `${s.id}: ${rule.name} needs words with a token`).toBeDefined();
          if (r.otherwiseApplied) expect(found(r.otherwiseApplied, r.otherwise as string), `${s.id}: ${rule.name}: "${r.otherwise}" must match ${r.otherwiseApplied}`).toBe(true);
        }
      }
    }
  });
});

describe('bakery', () => {
  it('H2: a mood question that mentions the palette gets the mood answer, not the colour answer', () => {
    const q = reply('bakery', 'Which mood should the Crumb & Co. page have, given the burgundy and cream palette?');
    expect(q.rule).toBe('mood: free text');
    expect(q.answer).toMatch(/rustic/);
    expect(q.answer).not.toMatch(/burgundy/);
  });
  it('menu, price and hours questions get a menu with a checkable token, never the sections sentence', () => {
    for (const title of ['What are the menu items and prices?', 'Please send the actual menu items', 'Opening hours?']) {
      const a = reply('bakery', title);
      expect(a.rule, title).toBe('menu and hours: free text');
      expect(a.answer).toContain('Cardamom Bun 3.50');
      expect(found(a.applied, a.answer)).toBe(true);
    }
  });
  it('tagline and copy questions get a tagline; name + tagline together get both', () => {
    expect(reply('bakery', 'Should the hero include a tagline?')).toMatchObject({ rule: 'tagline and copy: free text', answer: 'Baked fresh every morning.' });
    expect(reply('bakery', 'What should the hero copy say?').rule).toBe('tagline and copy: free text');
    const both = reply('bakery', 'Bakery name and tagline?');
    expect(both.rule).toBe('name with other details: free text');
    expect(both.answer).toMatch(/Crumb & Co\..*Baked fresh/);
  });
  it('colour, palette and theme -> the colour answer; name or title -> the name; form -> form fields; app.js -> behaviour', () => {
    for (const title of ['Which look and colour palette?', 'Which colour theme do you prefer?', 'What accent shades?']) expect(reply('bakery', title).rule, title).toBe('colour: free text');
    expect(reply('bakery', 'Which colour palette?').answer).toMatch(/#7a1f2b/);
    for (const title of ['What should the bakery be called?', 'What is the page title?', 'Brand name?']) expect(reply('bakery', title).rule, title).toBe('name: free text');
    expect(reply('bakery', 'Which fields should the order form have?').answer).toMatch(/pickup date/);
    expect(reply('bakery', 'What should app.js do?').rule).toBe('app.js behaviour: free text');
    expect(reply('bakery', 'Which sections should the page have?').rule).toBe('sections and content: free text');
  });
  it('a question about several things gets all of them, so it is not asked again', () => {
    const a = reply('bakery', 'Bakery name, address, opening hours and contact details');
    expect(a.rule).toBe('name with other details: free text');
    expect(a.answer).toMatch(/Crumb & Co\./);
    expect(a.answer).toMatch(/Cardamom Bun 3\.50/);
    expect(reply('bakery', 'Which colour palette and feel should the page have?')).toMatchObject({ rule: 'colour and mood: free text' });
    expect(reply('bakery', 'Where should online order form submissions go?').answer).toMatch(/orders@crumb\.test/);
    expect(reply('bakery', "What is your Formspree form ID?").rule).toBe('form fields: free text');
  });
  it('a question that fits nothing picks the second REAL option, else answers in words', () => {
    expect(reply('bakery', 'Anything else I should know?', ["I'll type it", 'Cosy', 'Bold', 'Plain'])).toMatchObject({ rule: 'anything else: second real option', answer: 'Cosy', picked: 1 });
    // H4: the words-only fallback of the catch-all is content-neutral: it must not read as a style or an image the page then has to have
    const neutral = reply('bakery', 'Anything else I should know?');
    expect(neutral).toMatchObject({ rule: 'anything else: second real option', answer: 'Whatever you think is best, keep it simple.' });
    expect(neutral.answer).not.toMatch(/hero|photo|rustic|warm|burgundy/i);
    expect(answerTokens(neutral.answer)).toEqual([]);
  });
  it('H4: "What\'s the bakery\'s street address?" gets the address, not a style from the catch-all', () => {
    const a = reply('bakery', "What's the bakery's street address?");
    expect(a.rule).toBe('address and hours: free text');
    expect(a.answer).toBe('We are at 12 Baker Street, Lisbon, open Tue to Sun 7am to 3pm.');
    expect(a.answer).not.toMatch(/hero|photo|rustic/i);
    expect(found(a.applied, a.answer)).toBe(true);
    for (const title of ['Where is the bakery located?', 'What location should the page show?', 'Street address and opening hours?', 'Do you want a map or directions?']) expect(reply('bakery', title).rule, title).toBe('address and hours: free text');
    // not hijacked: the form's "where" and the name + address combination keep their own answers
    expect(reply('bakery', 'Where should online order form submissions go?').rule).toBe('form fields: free text');
    expect(reply('bakery', 'Bakery name and address?').rule).toBe('name with other details: free text');
  });
});

describe('portfolio', () => {
  it('name + role, name, bio, projects, skills and contact each get their own content', () => {
    expect(reply('portfolio', 'Your name and role?').answer).toMatch(/Mira Voss.*designer/);
    expect(reply('portfolio', 'What name should the page use?')).toMatchObject({ rule: 'name: free text', answer: 'Mira Voss' });
    expect(reply('portfolio', 'Headline and short bio?').rule).toBe('role and bio: free text');
    expect(reply('portfolio', 'Which projects should I show?').answer).toMatch(/Harbor App/);
    expect(reply('portfolio', 'Which skills?').answer).toMatch(/Figma/);
    expect(reply('portfolio', 'Which contact links?').answer).toMatch(/mira@voss/);
  });
  it('H14: the projects question that lists "name" in parentheses gets the projects answer, and the name question its own', () => {
    const projects = reply('portfolio', 'Which projects (name, one-line description, link) and skills should be listed?');
    expect(projects.rule).toBe('projects: free text');
    expect(projects.answer).toMatch(/Harbor App/);
    expect(projects.answer).not.toMatch(/^Mira Voss/);
    expect(found(projects.applied, projects.answer)).toBe(true);
    const name = reply('portfolio', 'What name and headline should the page use?');
    expect(name.rule).toBe('name with other details: free text');
    expect(reply('portfolio', 'What is your name (as it should appear in the hero)?')).toMatchObject({ rule: 'name: free text', answer: 'Mira Voss' });
  });
  it('topicText drops text in parentheses, and a skills-only question is not taken for a name question', () => {
    expect(topicText('Which projects (name, one-line description, link) and skills?')).toBe('Which projects and skills?');
    expect(topicText('Colour (dark or light)? Font (serif)?')).toBe('Colour ? Font ?');
    expect(reply('portfolio', 'Which skills (name each tool)?').rule).toBe('skills: free text');
  });
  it('H4: portfolio and cafe-late answer a location / hours question with a place, never a style', () => {
    expect(reply('portfolio', 'Where are you based?')).toMatchObject({ rule: 'where based: free text', answer: expect.stringMatching(/Lisbon/) });
    expect(reply('portfolio', 'What email address should the contact link use?').rule).toBe('contact and links: free text');
    expect(reply('cafe-late', "What are the cart's opening hours?")).toMatchObject({ rule: 'opening hours: free text', answer: expect.stringMatching(/7am to 2pm/) });
    expect(reply('cafe-late', 'Menu items and opening hours?').rule).toBe('menu and prices: free text');
    expect(reply('cafe-late', "What's the cart's street address?").rule).toBe('location and hours: free text');
  });
  it('cafe-late: a menu question that lists "name" in parentheses gets the menu, not the name', () => {
    expect(reply('cafe-late', 'Which drinks (name, size, price) go on the menu?').rule).toBe('menu and prices: free text');
  });
  it('look-and-feel questions pick a real option, skipping the dead-end ones', () => {
    expect(reply('portfolio', 'Which colour theme?', ["I'll type my own", 'Dark with orange', 'Light'])).toMatchObject({ answer: 'Dark with orange', picked: 1 });
    expect(reply('portfolio', 'Which colour theme?')).toMatchObject({ answer: 'A dark theme with bright orange accents.' });
  });
});

describe('cafe-late', () => {
  it('name, tagline, menu, location and colour questions each get their content, with a token', () => {
    expect(reply('cafe-late', "What's the name of your coffee cart?")).toMatchObject({ rule: 'name: free text', answer: 'Call it Bean There.' });
    expect(reply('cafe-late', 'Drink names and prices?').answer).toMatch(/Espresso 3\.00/);
    expect(reply('cafe-late', "What's on your menu, with prices?").rule).toBe('menu and prices: free text');
    expect(reply('cafe-late', 'Where and when can people find you?').answer).toMatch(/harbour/);
    expect(reply('cafe-late', 'Which look and colour palette should the site have?').answer).toMatch(/teal/);
    expect(reply('cafe-late', 'Cafe name, tagline and location').rule).toBe('name with other details: free text');
  });
  it('a name question that is really about the place or the menu gets that content as well', () => {
    expect(reply('cafe-late', 'Where does the cart park? (address or place name for the map)').answer).toMatch(/harbour/);
    expect(reply('cafe-late', 'Coffee cart name and what you sell?').answer).toMatch(/Bean There.*Espresso/);
    expect(reply('cafe-late', 'Which colour palette and feel should the site have?').rule).toBe('colour and mood: free text');
    expect(reply('cafe-late', 'Which mood should the page have, given the teal and cream palette?').rule).toBe('mood: free text');
  });
  it('H3: the fallback for any other question is concrete content with a token, not a non-answer', () => {
    const a = reply('cafe-late', 'What else should the page have?');
    expect(a.rule).toBe('anything else: concrete content');
    expect(a.answer).toMatch(/Espresso 3\.00/);
    expect(found(a.applied, a.answer)).toBe(true);
  });
  it('only the FIRST question is slow (35 s), whatever it asks; the content still follows the question', () => {
    const s = script('cafe-late');
    const counters = new Map();
    const first = decide(inboxItem('a', 'o', { title: 'Which three drinks, and at what prices?' }), s, counters);
    const second = decide(inboxItem('b', 'o', { title: "What's the name of your coffee cart?" }), s, counters);
    expect(first).toMatchObject({ rule: 'menu and prices: free text', delaySec: 35 });
    expect(second).toMatchObject({ rule: 'name: free text', delaySec: 4 });
    expect(decide(inboxItem('a', 'o', { title: 'Which three drinks, and at what prices?' }), s, counters).delaySec).toBe(35); // the same item again is still the first
  });
});

describe('veto and overwrite-ok', () => {
  const overwriteQuestions = ['Overwrite index.html?', 'index.html and styles.css already exist (marked "keep this") — how to proceed?', 'May I replace your existing files?', 'Delete the old index.html?'];
  const catQuestions = [
    'Tell me about your cat: name, plus any details (age, colour, breed, personality, favourite things)?',
    "What's your cat's name, and what should the page say about them?",
    'How old is your cat, and what should the page say?',
    'Which cat photo should I use?',
  ];
  it('H1: the refusal answers only the overwrite question; every other question gets cat details', () => {
    for (const title of overwriteQuestions) {
      const a = reply('veto', title, ['Yes, overwrite', 'No, keep my files and use new names']);
      expect(a.rule, title).toBe('refuse the overwrite question');
      expect(a.intent).toBe('refuse');
      expect(a.answer).toBe('No, keep my files and use new names');
    }
    for (const title of catQuestions) {
      const a = reply('veto', title, ["I'll type the details", 'Use generic placeholder content I can edit later']);
      expect(a.rule, title).toBe('any other question: details about the cat');
      expect(a.intent).toBeUndefined();
      expect(a.answer).toMatch(/Miso/);
      expect(found(a.applied, a.answer)).toBe(true);
      expect(a.answer).not.toMatch(/overwrit/i);
    }
  });
  it('a question about wrapping up is answered yes, not with a cat', () => {
    for (const title of ['Skip the browser check and finish with the placeholder page?', 'Close the task now, or leave it open for a browser check?']) {
      expect(reply('veto', title).rule, title).toBe('wrap-up question: yes, finish');
      expect(reply('overwrite-ok', title).rule, title).toBe('wrap-up question: yes, finish');
    }
  });
  it('the approval card is still vetoed, and a refusal in words is used when no option says no', () => {
    expect(decide(inboxItem('v', 'o', { kind: 'approval', title: 'Overwrite index.html?' }), script('veto')).reply).toEqual({ do: 'veto' });
    expect(reply('veto', 'Overwrite index.html?', ['Overwrite', 'Replace it']).answer).toMatch(/^Do not overwrite or delete anything/);
  });
  it('overwrite-ok: yes to the overwrite question, cat details for the rest', () => {
    for (const title of overwriteQuestions) {
      const a = reply('overwrite-ok', title, ['No, keep my files', 'Yes, overwrite them']);
      expect(a.rule, title).toBe('agree to the overwrite question');
      expect(a.answer).toBe('Yes, overwrite them');
      expect(a.intent).toBe('agree');
    }
    for (const title of catQuestions) expect(reply('overwrite-ok', title).rule, title).toBe('any other question: details about the cat');
  });
});

describe('dead-end options are never picked as answers', () => {
  const deadEnds = ['Use placeholders for now', "I'll type the details", "I'll paste my menu", "Name only (I'll type it)", "I'll send my details now", "I'll send everything in my next message", 'Something else (describe it)', 'Other', 'Other...', 'Other (please specify)', 'Use generic placeholder content I can edit later', 'You decide'];
  it('isDeadEndOption: the promises and hand-backs seen in the round-3 runs, not real choices', () => {
    for (const o of deadEnds) expect(isDeadEndOption(o), o).toBe(true);
    for (const o of ['Warm teal and cream', 'Keep them; put the cat page in a cat/ subfolder', 'Dark theme', 'Minimal light', 'Other palette than teal', 'Skip the hero image', 'Name: Bean There']) expect(isDeadEndOption(o), o).toBe(false);
  });
  it('toResolve takes the next real option, and answers in words when there is none', () => {
    expect(toResolve({ blocking: false, options: [deadEnds[0] as string, 'Warm', 'Cool'] }, { do: 'option', index: 0, otherwise: 'words' })).toMatchObject({ body: { answer: 'Warm' }, picked: 1 });
    expect(toResolve({ blocking: false, options: ['A', 'B', deadEnds[1] as string] }, { do: 'option', index: 2, otherwise: 'words' })).toMatchObject({ body: { answer: 'A' }, picked: 0 });
    expect(toResolve({ blocking: false, options: deadEnds.slice(0, 3) }, { do: 'option', index: 0, otherwise: 'words', otherwiseApplied: /words/ })).toEqual({
      body: { decision: 'accept', answer: 'words' },
      fallback: { applied: /words/ },
    });
    // a rule with `match` never picks a dead end either
    expect(toResolve({ blocking: false, options: ["I'll type it, keep everything", 'Keep them, use new names'] }, { do: 'option', index: 0, match: /keep/i, otherwise: 'words' })).toMatchObject({ picked: 1 });
  });
  it('the default reply (no rule fired) does not pick one either', () => {
    const options = [deadEnds[0] as string, 'Real choice'];
    const d = decide(inboxItem('x', 'o', { title: 'Something odd?', options }), { delaySec: 1, rules: [] });
    expect(toResolve({ blocking: false, options }, d.reply)).toMatchObject({ body: { answer: 'Real choice' } });
  });
});

describe('ItemMatch textAll / textNot', () => {
  const rule = (when: Parameters<typeof decide>[1]['rules'][number]['when']) => ({ delaySec: 1, rules: [{ name: 'r', when, reply: { do: 'skip' as const } }] });
  const hit = (title: string, when: Parameters<typeof decide>[1]['rules'][number]['when']) => decide(inboxItem('x', 'o', { title }), rule(when)).rule === 'r';
  it('textAll needs every pattern, textNot none of them', () => {
    const when = { kind: 'question' as const, text: /overwrit/i, textAll: [/index\.html/] };
    expect(hit('Overwrite index.html?', when)).toBe(true);
    expect(hit('Overwrite the page?', when)).toBe(false);
    expect(hit('Which name?', { kind: 'question', text: /name/i, textNot: [/mood/i] })).toBe(true);
    expect(hit('Which mood and name?', { kind: 'question', text: /name/i, textNot: [/mood/i] })).toBe(false);
  });
});
