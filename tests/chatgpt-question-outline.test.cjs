// node --test tests/chatgpt-question-outline.test.cjs  (requires Playwright + Chromium)
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const script = process.env.OUTLINE_SCRIPT || path.resolve(__dirname, '../chatgpt-question-outline.user.js');
const host = '#chatgpt-question-outline';
const timeline = 'data-app-action-timeline-scroll';
const transcript = 'data-chatgpt-conversation-selection-target';
const turns = (name, n = 12) => Array.from({ length: n }, (_, i) =>
  `<article data-turn-id="${name}-${i}">
    <div data-message-author-role="user"><div data-user-message-bubble="true">${name} Q${i}</div></div>
    <div data-message-author-role="assistant">${name} A${i}</div>
  </article>`).join('');
const pane = (name, count) => `<main ${timeline}><section ${transcript}="${name}">${turns(name, count)}</section></main>`;
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  console.log('Chromium', browser.version(), script);
});
after(async () => browser?.close());

async function fixture(t, html = pane('alpha'), css = '', initialPath = '/c/alpha', deviceScaleFactor = 1) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 800 }, deviceScaleFactor });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  // Fulfil every request locally, including the test conversation URL.
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><meta charset="utf-8"><style>
    body { margin:0 } main { margin-left:240px; width:880px; height:100vh; overflow:auto }
    article { min-height:320px } [data-user-message-bubble] { padding:10px }
    ${css}</style>${html}` }));
  await page.goto('https://chatgpt.com' + initialPath);
  await page.addScriptTag({ path: script });
  page.setDefaultTimeout(5000);
  if (initialPath.includes('/c/')) await page.locator(host + ' nav').waitFor();
  return page;
}

test('first project question never paints over an open sidebar, even before the timeline mounts', async t => {
  const page = await fixture(t, `<aside id="stage-slideover-sidebar"><nav>Projects</nav></aside><main></main>`,
    `aside { position:fixed; inset:0 auto 0 0; width:335px }
     main { margin:0; width:100%; overflow:visible; height:auto; padding-left:335px; box-sizing:border-box }
     section { display:contents }`, '/g/g-p-project/project');
  await page.evaluate(({ host, html }) => {
    window.badFrames = [];
    function watch() {
      const box = document.querySelector(host).shadowRoot.querySelector('nav').getBoundingClientRect();
      if (box.width && box.left < 335) window.badFrames.push(box.left);
      requestAnimationFrame(watch);
    }
    watch();
    history.pushState({}, '', '/g/g-p-project/c/alpha');
    document.querySelector('main').innerHTML = html;
  }, { host, html: turns('alpha', 1) });
  await expectRail(page, 345);
  await page.locator('main').evaluate((el, attrs) => {
    el.innerHTML = `<section ${attrs.timeline} ${attrs.transcript}="alpha">${el.innerHTML}</section>`;
  }, { timeline, transcript });
  await page.waitForTimeout(1050);
  await expectRail(page, 345);
  assert.deepEqual(await page.evaluate(() => window.badFrames), []);
  assert.equal(await page.locator('.tick').count(), 1);
  await page.locator('#stage-slideover-sidebar').evaluate(el => { el.style.width = '52px'; });
  await expectRail(page, 62);
});

async function openSearch(page) {
  await page.locator('.tick').first().hover();
  await page.locator('[aria-label="查找提问和回答"]').click();
}

async function expectRail(page, x, center = 400) {
  const rail = page.locator(host + ' nav');
  try {
    await page.waitForFunction(({ host, x, center }) => {
      const r = document.querySelector(host).shadowRoot.querySelector('nav').getBoundingClientRect();
      return Math.abs(r.left - x) <= 1 && Math.abs(r.top + r.height / 2 - center) <= 1;
    }, { host, x, center }, { timeout: 3000 });
  } catch {
    assert.fail(`expected left=${x}, center=${center}, got ${JSON.stringify(await rail.boundingBox())}`);
  }
}

test('sidebar shifts the whole pane without resizing it', async t => {
  const page = await fixture(t);
  await expectRail(page, 250);
  await page.locator('main').evaluate(el => { el.style.marginLeft = '60px'; });
  await expectRail(page, 70);
  await page.locator('main').evaluate(el => {
    el.style.transition = 'transform .2s';
    el.style.transform = 'translateX(150px)';
  });
  await expectRail(page, 220);
});

test('a sidebar mounted alongside the first prompt is respected from the first visible frame', async t => {
  const page = await fixture(t, '<main></main>', 'main { margin:0; width:100% }', '/g/g-p-p/unstarted');
  await page.evaluate(() => history.replaceState({}, '', '/g/g-p-p/c/alpha'));
  await page.waitForTimeout(80);
  await page.evaluate(({ host, question }) => {
    document.body.insertAdjacentHTML('afterbegin',
      '<nav aria-label="Chat history" style="position:fixed;inset:0 auto 0 0;width:260px"></nav>');
    document.querySelector('main').innerHTML = question;
    function watch() {
      const r = document.querySelector(host).shadowRoot.querySelector('nav').getBoundingClientRect();
      if (r.width) window.firstLeft = r.left;
      else requestAnimationFrame(watch);
    }
    watch();
  }, { host, question: turns('alpha', 1) });
  await page.waitForFunction(() => window.firstLeft !== undefined);
  assert.equal(await page.evaluate(() => window.firstLeft), 270);
});

test('resizing to a small viewport keeps the rail and preview on screen', async t => {
  const page = await fixture(t, pane('alpha'), 'main { width:auto } @media(max-width:640px){main{margin:0}}');
  await expectRail(page, 250);
  await page.setViewportSize({ width: 380, height: 640 });
  await expectRail(page, 10, 320);
  await page.locator('.tick').first().hover();
  const preview = await page.locator('.preview').boundingBox();
  assert.ok(preview.x > 40 && preview.x + preview.width <= 380);
  await page.setViewportSize({ width: 1360, height: 800 });
  await expectRail(page, 250);
});

test('document scrolling uses the main column, not the window left edge', async t => {
  const page = await fixture(t, `<main>${turns('alpha')}</main>`, 'main { height:auto; overflow:visible }');
  await expectRail(page, 250);
  await page.locator('.tick').nth(5).click();
  await page.waitForFunction(() => Math.abs(scrollY - (5 * 320 - 82)) < 2);
  await expectRail(page, 250);
});

test('project history with no landmark or id still bounds a full-width timeline', async t => {
  const page = await fixture(t,
    '<div style="position:fixed;inset:0 auto 0 0;width:340px"><a href="/g/g-p-p/c/alpha">Chat</a></div>' +
    pane('alpha', 2), 'main { margin:0; width:100% }', '/g/g-p-p/c/alpha');
  await expectRail(page, 350);
});

test('a transformed page body does not shift the fixed rail twice', async t => {
  const page = await fixture(t, pane('alpha'), 'body { transform:translateX(75px) }');
  // A translated body may create a horizontal scrollbar below the visible page.
  await expectRail(page, 325, await page.evaluate(() => document.documentElement.clientHeight / 2));
});

test('hidden duplicate timeline never supplies the rail or the questions', async t => {
  const page = await fixture(t, pane('alpha', 3) + pane('alpha'), 'main:first-child { display:none }');
  await expectRail(page, 250);
  assert.equal(await page.locator('.tick').count(), 12);
});

test('narrow panes keep the rail inside and flip the preview when necessary', async t => {
  const page = await fixture(t, pane('alpha'), 'main { margin-left:1200px; width:160px }');
  await expectRail(page, 1210);
  await page.locator('.tick').first().hover();
  const preview = await page.locator('.preview').boundingBox();
  assert.ok(preview.x >= 0 && preview.x + preview.width < 1210);
});

test('changing conversation drops stale questions, also during delayed mounting', async t => {
  const page = await fixture(t);
  await expectRail(page, 250);
  await page.evaluate(() => history.pushState({}, '', '/c/beta'));
  await page.locator(host).waitFor({ state: 'hidden' });
  await page.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), pane('beta', 5));
  await expectRail(page, 250);
  assert.equal(await page.locator('.tick').count(), 5);
  assert.match(await page.locator('.tick').first().getAttribute('aria-label'), /beta Q0/);
});

test('jump, active tick, keyboard preview and lightweight reader still work', async t => {
  const page = await fixture(t);
  const target = page.locator('.tick').nth(6);
  await target.click();
  await page.waitForFunction(() => Math.abs(document.querySelector('main').scrollTop - (6 * 320 - 82)) < 2);
  await page.locator('.tick[data-index="6"][aria-current]').waitFor();
  await target.press('ArrowDown');
  assert.equal(await page.locator('.excerpt').textContent(), 'alpha Q7');
  await page.locator('.reader-button').click();
  await page.locator('[data-question-outline-reading]:popover-open').waitFor();
  const content = await page.locator('[data-question-outline-reading]').innerText();
  assert.match(content, /alpha Q7/);
  assert.match(content, /alpha A7/);
  assert.doesNotMatch(content, /alpha Q8/);
  await page.locator('.reader-close').click();
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('main').evaluate(el => el.scrollTop), 6 * 320 - 82);
});

test('long virtual conversation keeps native scroll events and follows the active prompt', async t => {
  const page = await fixture(t, '<main></main>', '', '/');
  await page.evaluate(({ html, timeline, transcript }) => {
    const main = document.querySelector('main');
    main.setAttribute(timeline, '');
    main.innerHTML = `<section ${transcript}="alpha">${html}</section>`;
    const rows = [...main.querySelectorAll('article')].map((el, i) => {
      el.dataset.turnKey = String(i);
      return { rowKey: String(i), turn: { items: [{ type:'user-message', message:'Q' + i }] } };
    });
    const layout = {
      turnIndexByKey: new Map(rows.map((row, i) => [row.rowKey, i])),
      topOffsetsPx: rows.map((_, i) => i * 320), heightsPx: rows.map(() => 320),
    };
    main.querySelector('article').__reactFiber$test = {
      memoizedState: { memoizedState: rows, next: { memoizedState: layout } },
    };
    window.nativeScrolls = 0;
    main.addEventListener('scroll', e => { if (e.isTrusted) window.nativeScrolls++; });
    history.pushState({}, '', '/c/alpha');
  }, { html: turns('alpha', 80), timeline, transcript });
  await expectRail(page, 250);
  await page.locator('main').evaluate(el => { el.scrollTop = 50 * 320; });
  await page.locator('.tick[data-index="50"][aria-current]').waitFor();
  assert.ok(await page.evaluate(() => window.nativeScrolls > 0));
  await expectRail(page, 250);
  const active = await page.locator('.tick[aria-current]').boundingBox();
  const nav = await page.locator(host + ' nav').boundingBox();
  assert.ok(active.y >= nav.y && active.y + active.height <= nav.y + nav.height);
});

const example = '如何把一个抽象的科学原理，讲成孩子愿意看完的小故事？';
const article = (answer, question = example) => `<main ${timeline}>
  <section ${transcript}="alpha">
    <div data-turn-id="first" data-message-author-role="user"><div data-user-message-bubble="true">${question}</div></div>
    <div data-message-author-role="assistant">${answer}</div>
  </section></main>`;

async function readAnswer(page) {
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const answer = page.locator('.reader-content > section');
  await answer.waitFor();
  return answer;
}

test('preview uses the entire width for text and a quiet footer for reading', async t => {
  const page = await fixture(t, article('answer'));
  const tick = page.locator('.tick').first();
  await tick.hover();
  const preview = page.locator('.preview');
  const footer = preview.locator('.preview-footer');
  const button = footer.getByRole('button', { name: '轻量阅读' });
  const body = await preview.locator('.preview-question').boundingBox();
  const bottom = await footer.boundingBox();
  assert.ok(Math.abs(body.width - bottom.width) < 1);
  assert.ok(body.y + body.height < bottom.y);
  assert.equal(await footer.locator('.position').innerText(), '1 / 1 · 0%');
  assert.equal(await button.locator('svg').count(), 1);
  assert.equal(await button.evaluate(el => getComputedStyle(el).borderWidth), '0px');
  await button.hover();
  await button.click();
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state:'hidden' });
});

test('rendered text preserves block spans, alignment, nested lists and syntax highlighting', async t => {
  const page = await fixture(t, article(`<div class="markdown">
    <p>**literal** <strong>bold</strong></p><div><span class="line">First</span><span class="line">Next</span></div>
    <ul><li>fruit<ol start="3"><li>orange</li></ol></li></ul>
    <table><tbody><tr><td colspan="2">123</td></tr></tbody></table>
    <pre><code><span class="token">return</span> 42;</code></pre>
  </div>`), '.line{display:block}.token{color:rgb(219, 68, 55)} td{text-align:right} p{margin:6px}');
  const answer = await readAnswer(page);
  assert.match(await answer.innerText(), /First\nNext/);
  assert.match(await answer.innerText(), /\*\*literal\*\*/);
  assert.equal(await answer.locator('p').evaluate(el => getComputedStyle(el).marginTop), '6px');
  assert.equal(await answer.locator('ul ol').getAttribute('start'), '3');
  assert.equal(await answer.locator('td').getAttribute('colspan'), '2');
  assert.equal(await answer.locator('td').evaluate(el => getComputedStyle(el).textAlign), 'right');
  assert.equal(await answer.locator('code span').evaluate(el => getComputedStyle(el).color), 'rgb(219, 68, 55)');
});

test('formulas use MathML once and never copy executable attributes or hidden fallback layers', async t => {
  const page = await fixture(t, article(`<span class="katex-display"><span class="katex">
    <span class="katex-mathml"><math><semantics><msup><mi onclick="void 0">x</mi><mn>2</mn></msup>
    <annotation encoding="application/x-tex">x^2</annotation></semantics></math></span>
    <span class="katex-html" aria-hidden="true">duplicate</span>
  </span></span><button>Copy</button><a href="javascript:void(0)">bad link</a>
  <a href="https://example.org/" onclick="void 0">source</a>`));
  const answer = await readAnswer(page);
  assert.equal(await answer.locator('math[display=block] msup').textContent(), 'x2');
  assert.doesNotMatch(await answer.textContent(), /duplicate|x\^2|Copy/);
  assert.equal(await answer.locator('button,[onclick],annotation,script').count(), 0);
  assert.equal(await answer.locator('a[href]').count(), 1);
  assert.equal(await answer.locator('a[href]').getAttribute('rel'), 'noopener noreferrer');
});

test('raw Markdown renders headings, GFM tables, quotes and literal code safely', async t => {
  const page = await fixture(t, article(`<div>## Table

| Food | Units |
| --- | ---: |
| Apple | **3** |

&gt; Note

~~~js
const ok = true;
~~~</div>`, '**Question**'));
  const answer = await readAnswer(page);
  assert.equal(await page.locator('.question strong').innerText(), 'Question');
  assert.equal(await answer.locator('h2').innerText(), 'Table');
  assert.equal(await answer.locator('td strong').innerText(), '3');
  assert.equal(await answer.locator('td').last().evaluate(el => getComputedStyle(el).textAlign), 'right');
  assert.equal(await answer.locator('blockquote').innerText(), 'Note');
  assert.equal(await answer.locator('pre code').innerText(), 'const ok = true;');
});

test('code widgets keep complete source even when only some lines are mounted', async t => {
  const page = await fixture(t, article(`<div data-client-defined-widget="code_block"><div class="cm-editor">
    <div class="cm-content"><div class="cm-line"><span>line 1</span></div></div>
  </div></div>`));
  await page.locator('.cm-content').evaluate(el => { el.cmView = { view: { state: { doc: 'line 1\nline 2' } } }; });
  const answer = await readAnswer(page);
  assert.equal(await answer.locator('pre code').innerText(), 'line 1\nline 2');
});

test('partially formatted text keeps its inline elements inside Markdown', async t => {
  const page = await fixture(t, article('<p>**Already <em>styled</em>** and <code>**literal**</code></p>'));
  const answer = await readAnswer(page);
  assert.equal(await answer.locator('strong em').innerText(), 'styled');
  assert.equal(await answer.locator('code').innerText(), '**literal**');
});

test('inline references and their wrappers stay on the same line', async t => {
  const page = await fixture(t, article(`<div>See <div style="display:contents"><div style="display:inline-flex"><a
    href="https://example.org/">docs</a></div></div> here.</div>`));
  const answer = await readAnswer(page);
  assert.equal((await answer.innerText()).trim(), 'See docs here.');
});

test('native reader reuses the real SVG, citation and table with matching geometry and restores the page', async t => {
  const html = pane('alpha').replace('alpha A2', `<div data-dil-response>
    <p>Answer <a class="citation" href="#source">Docs +2</a></p>
    <table><tr><td>Left</td><td>Details</td></tr></table>
    <div data-client-defined-widget="mermaid"><svg aria-label="Mermaid 图表" viewBox="0 0 200 100"><rect width="150" height="70"/></svg></div>
    <p style="height:900px">End of answer</p>
  </div>`);
  const page = await fixture(t, html, 'td {padding:12px 20px} .citation {display:inline-flex;font-size:11px} table {width:100%}');
  const original = await page.locator('main svg').elementHandle();
  const measure = () => page.locator('td,.citation,svg[aria-label]').evaluateAll(nodes =>
    nodes.filter(el => el.closest('main')).map(el => [el.clientWidth, el.clientHeight, getComputedStyle(el).display]));
  await page.locator('main').evaluate(el => { el.scrollTop = 610; });
  const before = await measure();
  await page.locator('.tick').nth(2).hover();
  await page.locator('.reader-button').click();
  const turn = page.locator('[data-question-outline-reading]:popover-open');
  await turn.waitFor();
  assert.deepEqual(await measure(), before);
  assert.ok(await original.evaluate(el => el.closest(':popover-open') !== null));
  assert.ok(await turn.evaluate(el => el.scrollHeight > el.clientHeight));
  await turn.evaluate(el => {el.scrollTop = 190;});
  await page.keyboard.press('Escape');
  await turn.waitFor({state:'detached'});
  assert.equal(await page.locator('main').evaluate(el => el.scrollTop), 610);
  assert.ok(await original.evaluate(el => el.isConnected));
  assert.deepEqual(await measure(), before);
});

test('a gutter at the window edge does not narrow text or tables in a long answer', async t => {
  const html = pane('alpha', 2).replace('alpha A0', '<div class="markdown" style="height:2000px">Example</div>')
    .replace('<article data-turn-id="alpha-0">', '<article data-turn-id="alpha-0"><div style="display:contents">')
    .replace('</article>', '</div></article>');
  const page = await fixture(t, html, `
    article { width:100%; max-width:800px; margin:auto; padding:0 16px; box-sizing:border-box }
    article::-webkit-scrollbar { width:11px }
  `);
  const text = page.locator('.markdown');
  assert.equal((await text.boundingBox()).width, 768);
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const turn = page.locator('article:popover-open');
  await turn.waitFor();
  assert.equal((await turn.boundingBox()).width, 1360);
  assert.equal((await text.boundingBox()).width, 768);
  await page.mouse.move(60, 450);
  await page.mouse.wheel(0, 290);
  await page.waitForFunction(() => document.querySelector('article:popover-open').scrollTop > 0);
  await page.setViewportSize({width:650,height:600});
  assert.ok(await turn.evaluate(el => el.scrollWidth === el.clientWidth));
  await page.locator('.reader-close').click();
  await turn.waitFor({state:'detached'});
  assert.equal(await page.locator('article[popover],article[tabindex]').count(), 0);
});

test('separate question and answer containers keep an inert Mermaid image without a placeholder', async t => {
  const page = await fixture(t, article(`<svg aria-label="Mermaid 图表" viewBox="0 0 200 100" width="200" height="100">
    <style>rect{fill:teal}</style><rect width="150" height="70" onclick="void 0"/>
    <a href="https://example.org/"><text x="5" y="20">Start</text></a>
  </svg>`));
  const answer = await readAnswer(page);
  const diagram = answer.locator('img[alt="Mermaid 图表"]');
  const src = await diagram.evaluate(async el => { await el.decode(); return decodeURIComponent(el.src); });
  assert.match(src, /^data:image\/svg\+xml/);
  assert.match(src, /Start/);
  assert.doesNotMatch(src, /onclick|example\.org/);
  assert.doesNotMatch(await answer.innerText(), /\[Mermaid 图表\]/);
  assert.equal(await answer.locator('svg,script,style').count(), 0);
});

test('keyboard opens a preview and reader without losing the current question on return', async t => {
  const page = await fixture(t, article('<p>Keyboard test</p>'));
  await page.locator('.tick').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('.reader-button').evaluate(el => el.matches(':focus')));
  await page.keyboard.press('Enter');
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await page.locator('.tick:focus').waitFor();
});

test('no reopened preview after close and a small reader can grow to original width', async t => {
  const page = await fixture(t, pane('alpha', 2),
    'main{margin:0;width:100%} article{max-width:768px;margin:auto;min-height:1480px}');
  await page.setViewportSize({width:640, height:690});
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  await page.locator('article:popover-open').waitFor();
  await page.setViewportSize({width:1360,height:800});
  await page.waitForFunction(() => document.querySelector('article:popover-open > div').clientWidth === 768);
  await page.locator('.reader-close').click();
  await page.locator('.tick:focus').waitFor();
  assert.equal(await page.locator('.preview').isVisible(), false);
});

test('stale native index cannot hide a new prompt or replace focused ticks', async t => {
  const page = await fixture(t, pane('alpha',2).replaceAll('data-turn-id','data-turn-key'));
  await page.evaluate(() => {
    document.querySelector('article').__reactFiber$stub = {memoizedState:{
      memoizedState:[0,1].map(i=>({rowKey:'alpha-'+i,turn:{items:[{type:'user-message',message:'alpha Q'+i}]}})),
      next:{memoizedState:{turnIndexByKey:new Map([['alpha-0',0],['alpha-1',1]]),topOffsetsPx:[0,320],heightsPx:[320,320]}}
    }};
    document.querySelector('article div').setAttribute('data-turn','user');
  });
  await page.waitForTimeout(250);
  const first = await page.locator('.tick').first().elementHandle();
  await first.focus();
  await page.locator('main section').evaluate((el, html) => el.insertAdjacentHTML('beforeend',html),
    turns('extra',1).replace('data-turn-id','data-turn-key'));
  await page.locator('.tick').nth(2).waitFor();
  assert.ok(await first.evaluate(el=>el.isConnected && el.matches(':focus')));
  assert.equal(await page.locator('.excerpt').textContent(),'alpha Q0');
});

test('chapters, full prompt and answer search use actual loaded text and jump to the correct row', async t => {
  const page = await fixture(t, pane('alpha').replace('alpha Q4','x'.repeat(220)+' rareword')
    .replace('alpha A4','<h2>Introduction</h2><h3>Details</h3><p>Unusual answer</p>'));
  await page.locator('.tick').nth(4).hover();
  await page.locator('.preview .tool').first().click();
  assert.equal(await page.locator('.chapter').count(),2);
  await page.locator('.chapter').last().click();
  assert.equal(Math.round((await page.locator('h3').boundingBox()).y),82);
  await openSearch(page);
  const field = page.locator('.tools input[type=search]');
  await field.fill('rareword');
  await page.locator('.hit mark').waitFor();
  assert.equal(await page.locator('.hit').count(),1);
  await field.fill('unusual');
  await page.locator('.hit mark').filter({hasText:'Unusual'}).waitFor();
  await field.press('Enter');
  assert.equal(Math.round((await page.locator('main p').boundingBox()).y),82);
  await openSearch(page);
  await field.fill('#3');
  await field.press('Enter');
  await page.locator('.tick[aria-current][data-index="2"]').waitFor();
  assert.equal(await page.locator('.tools').isVisible(),false);
});

test('reader moves between rounds, resumes progress and locates the same paragraph in the original', async t => {
  const a = Array.from({length:10}, (_, i) => '<p style="height:190px">Paragraph '+i+'</p>').join('');
  const page = await fixture(t, pane('alpha',4).replace('alpha A0',a));
  const top = page.locator('.reader-header');
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const turn = page.locator('article:popover-open');
  await turn.waitFor();
  await turn.evaluate(el => {el.scrollTop=900;});
  await page.waitForFunction(() => document.querySelector('#chatgpt-question-outline').shadowRoot.querySelector('.read-progress').textContent !== '0%');
  await top.getByText('下一条').click();
  await page.locator('article[data-turn-id="alpha-1"]:popover-open').waitFor();
  await top.getByText('上一条').click();
  await page.locator('article[data-turn-id="alpha-0"]:popover-open').waitFor();
  assert.equal(await turn.evaluate(el=>el.scrollTop),900);
  await top.getByText('定位原文').click();
  await turn.waitFor({state:'detached'});
  const y = (await page.locator('main p').nth(4).boundingBox()).y;
  assert.ok(y < 100 && y > -110, String(y));
});

test('stars, local opt-in, settings, history and return never store question text', async t => {
  const page = await fixture(t);
  await page.locator('main').evaluate(el => {el.scrollTop=435;});
  const tick = page.locator('.tick').nth(7);
  await tick.hover();
  await page.locator('button[aria-label="收藏提问"]').click();
  assert.ok(await tick.evaluate(el=>el.hasAttribute('data-star')));
  assert.equal(await page.evaluate(()=>localStorage.length),0);
  await page.locator('[aria-label="导航设置"]').click();
  await page.locator('[name=keep]').check();
  await page.locator('[name=size]').selectOption('18');
  await page.waitForFunction(()=>localStorage.getItem('chatgpt-question-outline:stars'));
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/alpha|Q7/);
  await page.locator('.tool-tabs').getByText('收藏').click();
  await page.locator('.hit').click();
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===2158);
  await openSearch(page);
  await page.locator('.tool-tabs').getByText('历史').click();
  await page.locator('.hit').first().click();
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===435);
  await tick.hover();
  await page.locator('.reader-button').click();
  const bubble = page.locator('article:popover-open [data-user-message-bubble]');
  assert.equal(await bubble.evaluate(el=>getComputedStyle(el).fontSize),'18px');
  await page.locator('.reader-header').getByText('设置').click();
  await page.locator('[name=width]').selectOption('640');
  assert.equal((await bubble.boundingBox()).width,640);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('article:popover-open').isVisible());
});

test('page options are scoped, enabled by default and reversible without touching inline styles', async t => {
  const page = await fixture(t,'<header id="page-header">Chat</header>' + pane('alpha').replace('alpha A0',
    '<button>Copy</button><svg class="animate-fade-in"></svg>'),
    'header {backdrop-filter:blur(12px)} main{scroll-behavior:smooth} button{transition:color .5s} svg{animation-duration:2s}');
  const styles = () => page.evaluate(() => ['header','main','main button','svg'].map((sel,i) =>
    getComputedStyle(document.querySelector(sel))[['backdropFilter','scrollBehavior','transitionDuration','animationDuration'][i]]));
  assert.deepEqual(await styles(),['none','auto','0s','2s']);
  await openSearch(page);
  await page.locator('.tool-tabs').getByText('设置').click();
  for (const name of ['blur','motion']) {
    const box = page.locator('[name='+name+']');
    assert.equal(await box.isChecked(),true);
    await box.uncheck();
  }
  assert.deepEqual(await styles(),['blur(12px)','smooth','0.5s','2s']);
  await page.reload();
  await page.addScriptTag({path:script});
  await page.locator('.tick').first().waitFor();
  assert.deepEqual(await styles(),['blur(12px)','smooth','0.5s','2s']);
  await openSearch(page);
  await page.locator('.tool-tabs').getByText('设置').click();
  await page.locator('[name=blur]').check();
  assert.equal((await styles())[0],'none');
  await page.evaluate(()=>history.pushState(null,'','/'));
  await page.waitForFunction(()=>!document.adoptedStyleSheets.length);
  assert.equal((await styles())[0],'blur(12px)');
});

test('initial discovery works before the polling fallback and no global hotkeys are bound', async t => {
  const page = await fixture(t,'<div></div>','','/');
  await page.evaluate(() => history.pushState(null,'','/c/alpha'));
  await page.waitForTimeout(35);
  await page.evaluate(html => document.body.insertAdjacentHTML('beforeend',html),pane('alpha',3));
  await page.locator('.tick').first().waitFor({timeout:650});
  for (const combo of ['Alt+q','Control+Alt+q','Alt+j','Control+Alt+j']) await page.keyboard.press(combo);
  assert.equal(await page.locator('.tools').isVisible(),false);
  await openSearch(page);
  await page.locator('.tools input[type=search]').waitFor();
  assert.deepEqual((await page.locator('.tool-tabs button').allTextContents()).slice(0,-1),['查找','收藏','历史','设置']);
  assert.equal((await page.locator('.tools').boundingBox()).width,640);
});

test('chapter dialog wraps long titles, fits narrow screens and works in both reading views', async t => {
  const titles = ['孩子为什么会觉得金属更凉？','开场提问与镜头安排','亲手试一试','准备材料','观察冰块融化的过程',
    '从触感到传热，怎样把观察到的现象讲成孩子愿意继续追问的小故事？','最后一分钟的互动'];
  const html = titles.map((text,i) => {
    const tag = [0,2,5,6].includes(i) ? 'h2' : 'h3';
    return '<'+tag+'>'+text+'</'+tag+'><p style="height:180px">示例段落</p>';
  }).join('');
  const page = await fixture(t,pane('alpha',3).replace('alpha Q0',example).replace('alpha A0',html),
    'body {font:16px/1.7 system-ui,sans-serif}', '/c/alpha',2);
  await page.locator('.tick').first().hover();
  await page.locator('.preview').getByText('章节').click();
  const panel = page.locator('.tools');
  assert.equal((await panel.boundingBox()).width,640);
  assert.equal(await panel.locator('.chapter').count(),7);
  assert.equal(await panel.locator('[data-depth="1"]').count(),3);
  if (process.env.UPDATE_SCREENSHOTS === '1') await panel.screenshot({path:'docs/chapters.png'});
  await page.setViewportSize({width:385,height:560});
  assert.ok((await panel.boundingBox()).width<380);
  await panel.locator('.chapter').last().click();
  assert.equal(await panel.isVisible(),false);
  await page.setViewportSize({width:1360,height:800});
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  await page.locator('article:popover-open').waitFor();
  await page.locator('.reader-header').getByText('章节').click();
  await panel.locator('.chapter').nth(3).click();
  assert.ok(await page.locator('article:popover-open').evaluate(el=>el.scrollTop>400));
});

test('render a sample conversation without accessing a real account', async t => {
  const html = pane('alpha', 8).replace('alpha Q2', example).replace('alpha A2', `
    <div class="markdown"><p>先让孩子遇见一个小谜题，再让他们亲手找到答案。</p>
    <h3>第一幕 · 冰块去哪儿了？</h3>
    <p>把两块同样大的冰分别放在金属盘和木盘上。摸起来更冷的金属盘，反而让冰融化得更快。</p>
    <table><thead><tr><th>镜头</th><th>让孩子观察</th></tr></thead>
    <tbody><tr><td>猜一猜</td><td>哪一块冰会先变成水？</td></tr>
    <tr><td>看一看</td><td>两只盘子里的水一样多吗？</td></tr></tbody></table>
    <p>最后再揭晓原理。<strong>金属传热比木头快</strong>，所以它能更快地把热量传给冰块。</p></div>`);
  const page = await fixture(t, html, `
    body {font:16px/1.7 system-ui, sans-serif; color:#202124}
    main {width:auto; margin-left:64px; border-left:1px solid #ddd}
    article {box-sizing:border-box; min-height:480px; max-width:792px; padding:24px 48px 0; margin:auto}
    [data-user-message-bubble] {background:#eff4ff; border-radius:20px; width:fit-content; margin:0 0 20px auto}
    th {text-align:left} table {width:100%; border-collapse:collapse; font-size:15px}
    th, td {padding:8px 0; border-bottom:1px solid #e8e8e8}
    th {border-color:#d6d6d6} tr:last-child td {border-bottom:0}
  `, '/c/alpha', 2);
  await page.setViewportSize({width:1600,height:640});
  await page.locator('main').evaluate(el => { el.scrollTop = 885; });
  const tick = page.locator('.tick[data-index="2"][aria-current]');
  await tick.hover();
  assert.equal(await page.locator('.excerpt').textContent(), example);
  if (process.env.UPDATE_SCREENSHOTS === '1') {
    await page.screenshot({path:'docs/preview.png', clip:{x:32,y:185,width:444,height:230}});
  }
  await page.locator('.reader-button').click();
  await page.locator('[data-question-outline-reading] table').waitFor();
  await page.setViewportSize({width:960,height:544});
  await page.waitForFunction(() => document.querySelector('article:popover-open .markdown').clientWidth === 696);
  if (process.env.UPDATE_SCREENSHOTS === '1') {
    await page.screenshot({path:'docs/reader.png'});
    await page.locator('.reader-close').click();
    await page.setViewportSize({width:1100,height:850});
    await openSearch(page);
    await page.locator('.tool-tabs').getByText('设置').click();
    await page.locator('.tools').screenshot({path:'docs/settings.png'});
  }
});
