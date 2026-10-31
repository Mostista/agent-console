import { describe, expect, it } from 'vitest';
import { detectChatQuestion, inlineOptions, maskQuoted } from './chat-question.js';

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
