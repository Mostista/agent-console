import { describe, expect, it } from 'vitest';
import { detectChatQuestion, inlineOptions, isImperativeAsk, maskQuoted } from './chat-question.js';

const title = (t: string): string | undefined => detectChatQuestion(t)?.title;

describe('detectChatQuestion: questions to the user', () => {
  it.each([
    ['Which colour scheme do you prefer?', 'Which colour scheme do you prefer?'],
    ['I built the page. Do you want me to add a contact form?', 'Do you want me to add a contact form?'],
    ['Done with the layout.\n\nShould I also add dark mode?', 'Should I also add dark mode?'],
    ['What should the studio be called?', 'What should the studio be called?'],
    ['Before I write anything: what name should I use for the bakery?', 'Before I write anything: what name should I use for the bakery?'],
    ['Shall I continue with the tests?', 'Shall I continue with the tests?'],
    ['Would you like the header fixed or scrolling?', 'Would you like the header fixed or scrolling?'],
    ['The build passes. Want me to commit it?', 'Want me to commit it?'],
    ['I can do either approach. Which one would you rather have?', 'Which one would you rather have?'],
    ['Is it OK if I overwrite index.html?', 'Is it OK if I overwrite index.html?'],
    ['How many pages should the site have?', 'How many pages should the site have?'],
    ['I need one thing from you. What is the name of the business?', 'What is the name of the business?'],
    ['**Quick question:** do you want rounded or square buttons?', 'Quick question: do you want rounded or square buttons?'],
    ['Page is ready. Do you want me to deploy it? Just say so.', 'Do you want me to deploy it?'],
    ['Which font do you prefer? Otherwise I will keep the system font.', 'Which font do you prefer?'],
    ['Which colour scheme should the site use: warm, cool or monochrome? I won\'t build anything until you answer.', 'Which colour scheme should the site use: warm, cool or monochrome?'],
    ['Should I add a contact form? I\'ll wait for your answer before continuing.', 'Should I add a contact form?'],
    ['What should the page be called? Once you tell me I will start on the layout.', 'What should the page be called?'],
    ['Can I delete the old scratch files?', 'Can I delete the old scratch files?'],
    ['Any preference on fonts?', 'Any preference on fonts?'],
    ['Where should I put the config file?', 'Where should I put the config file?'],
    ['Does that look right to you?', 'Does that look right to you?'],
  ])('asks: %j', (text, expected) => {
    expect(title(text)).toBe(expected);
  });

  it('works when the question sentence is the whole last paragraph after a long message', () => {
    const text = '## Summary\n\nI changed three files.\n\n- index.html\n- styles.css\n- app.js\n\nShould I run the linter as well?';
    const q = detectChatQuestion(text)!;
    expect(q.title).toBe('Should I run the linter as well?');
    // the list before it supplies the "options" only when it is the paragraph right before the question; here it does
    expect(q.options).toEqual(['index.html', 'styles.css', 'app.js']);
  });

  it('keeps the rest of the last paragraph as detail', () => {
    const q = detectChatQuestion('Earlier note.\n\nThe page needs a name. Which name do you prefer? I can change it later.')!;
    expect(q.title).toBe('Which name do you prefer?');
    expect(q.detail).toBe('The page needs a name. I can change it later.');
    expect(detectChatQuestion('Hello.\n\nWhich name do you prefer?')!.detail).toBeNull();
  });

  it('a yes/no question without choices gets Yes / No', () => {
    expect(detectChatQuestion('Should I add tests?')!.options).toEqual(['Yes', 'No']);
    expect(detectChatQuestion('Want me to commit it?')!.options).toEqual(['Yes', 'No']);
    expect(detectChatQuestion('Which colour scheme do you prefer?')!.options).toBeNull();
  });
});

describe('detectChatQuestion: options', () => {
  it('from a bulleted list right after the question', () => {
    const q = detectChatQuestion('Which colour scheme do you prefer?\n- Warm (cream and terracotta)\n- Cool (blue and grey)\n- Monochrome')!;
    expect(q.title).toBe('Which colour scheme do you prefer?');
    expect(q.options).toEqual(['Warm', 'Cool', 'Monochrome']);
    expect(q.detail).toContain('- Warm (cream and terracotta)');
  });

  it('from a numbered list in its own paragraph', () => {
    const q = detectChatQuestion('I see three ways to store the data. Which one should I use?\n\n1. localStorage\n2. IndexedDB\n3. A JSON file on the server')!;
    expect(q.options).toEqual(['localStorage', 'IndexedDB', 'A JSON file on the server']);
    expect(q.title).toBe('Which one should I use?');
  });

  it('from a list that comes before the closing question', () => {
    const q = detectChatQuestion('The options:\n\n- Rustic\n- Modern\n- Playful\n\nWhich do you like?')!;
    expect(q.options).toEqual(['Rustic', 'Modern', 'Playful']);
  });

  it('uses the bold lead of an item and the part before a dash or colon', () => {
    const q = detectChatQuestion('Which style?\n\n1. **Warm** - cream and terracotta, soft shadows\n2. **Cool**: blue and grey\n3. **Bold** (high contrast)')!;
    expect(q.options).toEqual(['Warm', 'Cool', 'Bold']);
  });

  it('accepts the colon form "Which do you prefer:" before a list', () => {
    const q = detectChatQuestion('Which layout would you like:\n- one column\n- two columns')!;
    expect(q.title).toBe('Which layout would you like?');
    expect(q.options).toEqual(['one column', 'two columns']);
  });

  it('from "A, B, or C" inside the sentence', () => {
    expect(detectChatQuestion('Should the style be rustic, modern, or playful?')!.options).toEqual(['rustic', 'modern', 'playful']);
    expect(detectChatQuestion('Which colour scheme: warm, cool, or monochrome?')!.options).toEqual(['warm', 'cool', 'monochrome']);
    expect(detectChatQuestion('Do you want Tailwind or plain CSS?')!.options).toEqual(['Tailwind', 'plain CSS']);
    expect(detectChatQuestion('Should I use localStorage, IndexedDB or a server file?')!.options).toEqual(['localStorage', 'IndexedDB', 'a server file']);
  });

  it('no options when fewer than 2 or more than 6 items are found', () => {
    expect(detectChatQuestion('Which one?\n- only one')!.options).toBeNull();
    const seven = Array.from({ length: 7 }, (_, i) => `- option ${i + 1}`).join('\n');
    expect(detectChatQuestion(`Which one do you want?\n${seven}`)!.options).toBeNull();
    expect(detectChatQuestion('What should the studio be called?')!.options).toBeNull();
  });

  it('does not take a long clause as an option', () => {
    expect(inlineOptions('Do you want me to refactor the whole parser module, or leave it alone until the tests are written?')).toBeNull();
  });
});

describe('detectChatQuestion: a list of questions', () => {
  it('uses the first question as the title and keeps the rest as detail, with no options', () => {
    const text = 'Before I write anything I need two decisions:\n\n1. **Studio name:** What should the studio be called?\n2. **Colour scheme:** Which palette do you want?';
    const q = detectChatQuestion(text)!;
    expect(q.title).toBe('Studio name: What should the studio be called?');
    expect(q.options).toBeNull();
    expect(q.detail).toContain('Which palette do you want?');
  });
});

describe('detectChatQuestion: not questions to the user', () => {
  it.each([
    ['plain statement', 'I finished the page and ran the tests. All 12 pass.'],
    ['empty', ''],
    ['whitespace', '   \n\n '],
    ['rhetorical in the middle', 'Why does this matter? Because the build breaks otherwise. The fix is in app.js.'],
    ['rhetorical explanation at the end', 'The cache was stale. Why did that happen? The key never changed.'],
    ['a question in a code block', 'Here is the snippet:\n\n```js\nconst answer = ask("Do you want to continue?");\n```'],
    ['a question inside inline code', 'The prompt text is `Do you want to continue?` and it is shown once.'],
    ['a question in double quotes', 'The dialog says "Which one do you prefer?" and then closes.'],
    ['a question in curly quotes', 'The dialog says “Should I stay or should I go?” on load.'],
    ['a quoted block', 'The user wrote:\n\n> Which colour do you prefer?\n\nI have applied the answer.'],
    ['a ternary and optional chaining', 'I replaced `a ? b : c` with a lookup, and x?.y is used for the missing case.'],
    ['a URL with a query', 'See https://example.com/search?q=colour for the reference.'],
    ['sign-off: anything else', 'All done. Is there anything else I can help with?'],
    ['sign-off: let me know', 'The page is ready. Let me know if you want changes.'],
    ['sign-off: help', 'Done! How can I help next?'],
    ['musing', 'What happens when the list is empty?'],
    ['third-person question', 'Is the cache stale?'],
    ['question is not at the end', 'Which one do you prefer? I went with the warm one and it looks good.'],
    ['question followed by a long statement', 'Should I add tests? I added them already, covering the parser, the store and the routes, and all of them pass.'],
    ['a question mark in a regex', 'The pattern /colou?r/ matches both spellings of the word.'],
    ['a trailing code block after the question', 'Which do you prefer?\n\n```\nA\nB\n```'],
    ['no letters', '???'],
    ['a rhetorical question followed by its answer', 'Ever wondered why you need a lockfile? You do not.'],
    ['a question answered in the next sentence', 'Does it work? Yes, all tests pass and the page loads.'],
    ['statement with a should', 'It should be good to go. The tests pass.'],
    ['a heading ending in a question', '## What changed?\n\nI fixed the parser and added three tests.'],
  ])('%s', (_name, text) => {
    expect(detectChatQuestion(text)).toBeNull();
  });

  it('ignores a "?" inside a quote even when the sentence ends with one', () => {
    expect(detectChatQuestion('He said "what now?"')).toBeNull();
  });
});

describe('maskQuoted', () => {
  it('keeps offsets: masked text has the same length and no quoted "?"', () => {
    const t = 'a `b?` "c?" “d?”\n> e?\nok?';
    const m = maskQuoted(t);
    expect(m).toHaveLength(t.length);
    expect(m.match(/\?/g)).toHaveLength(1);
  });
});

describe('detectChatQuestion: imperative and "I need" asks without a question mark', () => {
  it.each([
    ['Please send me the menu.', 'Please send me the menu'],
    ['I built the layout with placeholders.\n\nPlease send me the menu and the opening hours.', 'Please send me the menu and the opening hours'],
    ['I still need your logo.', 'I still need your logo'],
    ['Almost there. I still need your logo to continue.', 'I still need your logo to continue'],
    ['Let me know which colour you want.', 'Let me know which colour you want'],
    ['Let me know which colour you want: warm, cool or monochrome.', 'Let me know which colour you want: warm, cool or monochrome'],
    ['Please let me know what the studio should be called.', 'Please let me know what the studio should be called'],
    ['Could you provide the opening hours.', 'Could you provide the opening hours'],
    ['Could you please send the logo as a PNG.', 'Could you please send the logo as a PNG'],
    ['Can you share your brand colours.', 'Can you share your brand colours'],
    ['Would you mind sending the menu.', 'Would you mind sending the menu'],
    ['Would you be able to send the photos.', 'Would you be able to send the photos'],
    ['I need you to confirm the name.', 'I need you to confirm the name'],
    ['I need your opening hours before I can finish the footer.', 'I need your opening hours before I can finish the footer'],
    ['I need the menu from you.', 'I need the menu from you'],
    ['I need to know which font you like.', 'I need to know which font you like'],
    ["I'd like to know whether the page should be in English only.", "I'd like to know whether the page should be in English only"],
    ["I'd appreciate your logo file.", "I'd appreciate your logo file"],
    ["I'm waiting for your reply.", "I'm waiting for your reply"],
    ['I am still waiting for your logo.', 'I am still waiting for your logo'],
    ['Waiting for your answer.', 'Waiting for your answer'],
    ["I'm waiting on you for the menu.", "I'm waiting on you for the menu"],
    ['Tell me the business name.', 'Tell me the business name'],
    ['Send me the menu.', 'Send me the menu'],
    ['Please share the brand colours!', 'Please share the brand colours'],
    ['Please confirm the business name.', 'Please confirm the business name'],
    ['Please choose a colour scheme.', 'Please choose a colour scheme'],
    ['Please provide: the menu, the hours and the logo.', 'Please provide: the menu, the hours and the logo'],
    ["Here's what I still need from you:", "Here's what I still need from you"],
    ['**Please send me the menu.**', 'Please send me the menu'],
    ['**Next step:** Please send me the menu.', 'Next step: Please send me the menu'],
    ['And please send me the logo as well.', 'And please send me the logo as well'],
    ['So I still need your logo.', 'So I still need your logo'],
    ['I want to know which tagline you prefer.', 'I want to know which tagline you prefer'],
  ])('asks: %j', (text, expected) => {
    expect(title(text)).toBe(expected);
  });

  it('accepts a short sign-off after the ask', () => {
    expect(title('Please send me the menu. Thanks!')).toBe('Please send me the menu');
    expect(title('I still need your logo. I will wait.')).toBe('I still need your logo');
    expect(title('Please send me the menu. Just paste it here.')).toBe('Please send me the menu');
    expect(title("Let me know which colour you want. I'll keep building meanwhile.")).toBe('Let me know which colour you want');
    expect(title('Please share the logo. Looking forward to it.')).toBe('Please share the logo');
  });

  it('rejects an ask followed by a long statement', () => {
    expect(detectChatQuestion('Please send me the menu. I have already built the whole page with placeholder text for every section and tested it.')).toBeNull();
  });

  it('the earlier sentences become the detail', () => {
    const q = detectChatQuestion('The page is built with placeholders. Please send me the menu. Thanks!')!;
    expect(q.title).toBe('Please send me the menu');
    expect(q.detail).toBe('The page is built with placeholders. Thanks!');
    expect(detectChatQuestion('Hello.\n\nI still need your logo.')!.detail).toBeNull();
  });

  it('a list after an ask for things to send is detail, not options', () => {
    const q = detectChatQuestion('Please send me the following:\n- the menu\n- the opening hours\n- your logo')!;
    expect(q.title).toBe('Please send me the following');
    expect(q.options).toBeNull();
    expect(q.detail).toContain('the opening hours');
    const q2 = detectChatQuestion("Here's what I still need from you:\n\n1. The business name\n2. The menu")!;
    expect(q2.title).toBe("Here's what I still need from you");
    expect(q2.options).toBeNull();
  });

  it('options come only from an ask that offers a choice', () => {
    expect(detectChatQuestion('Let me know which colour you want: warm, cool or monochrome.')!.options).toEqual(['warm', 'cool', 'monochrome']);
    expect(detectChatQuestion('Please choose a colour scheme:\n- Warm\n- Cool\n- Monochrome')!.options).toEqual(['Warm', 'Cool', 'Monochrome']);
    expect(detectChatQuestion('Please send me the menu or the logo.')!.options).toBeNull();
    expect(detectChatQuestion('Please send me the menu.')!.options).toBeNull(); // never Yes / No
    expect(detectChatQuestion('Could you confirm the name.')!.options).toBeNull();
  });

  it('a question with a "?" still wins and keeps its old behaviour', () => {
    expect(title('Please send me the menu. Which colour do you prefer?')).toBe('Which colour do you prefer?');
    expect(detectChatQuestion('Should I add a contact form?')!.options).toEqual(['Yes', 'No']);
  });

  it.each([
    ['status: now building', "I'll now build the page."],
    ['status: building', 'Now I will build the page with the details you gave me.'],
    ['status: waiting for subagents', 'Waiting for the subagents.'],
    ['status: waiting for subagents to finish', 'I spawned two workers. Waiting for the subagents to finish.'],
    ["status: I'm waiting for the results", "I'm waiting for the results from scout."],
    ['status: waiting for the build', 'Waiting on the build to finish.'],
    ['status: still working', 'I still need to write the footer styles.'],
    ['status: need to check', 'I need to check the file first.'],
    ['status: need the file', 'I still need the footer styles before the layout is done.'],
    ['status: need a tool', 'I need a bigger font size for the heading, so I will raise it.'],
    ['sign-off: let me know if', 'The page is ready. Let me know if you need anything else.'],
    ['sign-off: please let me know if', 'The page is ready. Please let me know if you want any changes.'],
    ['sign-off: let me know how it goes', 'Everything is saved. Let me know how it goes.'],
    ['sign-off: let me know when', 'Let me know when you are ready for the next step.'],
    ['sign-off: feedback', 'Done! Please let me know what you think.'],
    ['sign-off: feel free', 'Feel free to send me more ideas anytime.'],
    ['sign-off: send me anytime', 'Send me a message anytime.'],
    ['sign-off: give me a moment', 'Give me a moment while I fix the layout.'],
    ['please note', 'Please note that the images are placeholders.'],
    ['please review', 'Please review the page in your browser.'],
    ['please open', 'Please open index.html to see the result.'],
    ['please check', 'Please check the page when you have a moment.'],
    ['please refresh', 'Please refresh the browser.'],
    ['I will send', 'I will send the report once it is ready.'],
    ['I sent', 'I sent the menu to the subagent.'],
    ['the user was asked', 'The user was asked to send the menu earlier.'],
    ['third person need', 'The page still needs your logo, but that is done now.'],
    ['a quoted ask', 'I told the subagent "Please send me the menu" and it did.'],
    ['an ask inside inline code', 'The placeholder text says `Please send me the menu`.'],
    ['an ask inside a code block', 'Here is the string:\n\n```\nPlease send me the menu.\n```'],
    ['a quoted block', 'The user wrote:\n\n> Please send me the menu.\n\nI have done that.'],
    ['ask is not at the end', 'Please send me the menu. I went ahead and built the whole page with placeholder text for every section and tested it.'],
    ['ask in the middle of the message', 'Please send me the menu.\n\nIn the meantime I built the layout, added the colours, and checked the contrast.'],
    ['conditional offer', 'If you want a contact form, tell me and I will add it.'],
    ['the end is a done statement', 'I still need your logo. Done: the page is built and all 12 tests pass.'],
    ['can you inside a statement', 'The tool can send the data when you click the button.'],
    ['we need as status', 'We need the dev server running before the tests, so I started it.'],
    ['waiting in a sentence about code', 'The loop is waiting for the response.'],
  ])('does not trigger: %s', (_name, text) => {
    expect(detectChatQuestion(text)).toBeNull();
  });

  it('isImperativeAsk is a plain sentence test', () => {
    expect(isImperativeAsk('Please send me the menu.')).toBe(true);
    expect(isImperativeAsk('Please send me the menu?')).toBe(false);
    expect(isImperativeAsk('Waiting for the subagents.')).toBe(false);
    expect(isImperativeAsk('')).toBe(false);
    expect(isImperativeAsk(`Please send me ${'the menu '.repeat(30)}.`)).toBe(false); // an essay is not an ask
  });
});
