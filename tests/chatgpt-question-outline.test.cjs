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

test('project menu covers the rail and preview inside an isolated app without moving the rail', async t => {
  const page = await fixture(t, `<div id="app">
    <aside id="stage-slideover-sidebar"><button role="menuitem" hidden>项目设置</button></aside>
    ${pane('alpha')}</div>`, `
    #app { isolation:isolate }
    aside { position:fixed; inset:0 auto 0 0; width:335px; z-index:3 }
    main { position:relative; margin-left:335px; z-index:2; background:white }
    [role="menuitem"] { position:absolute; left:270px; top:360px; width:180px; height:60px }`);
  await expectRail(page, 345);
  const tick = page.locator('.tick').nth(5);
  await tick.hover();
  const item = page.getByRole('menuitem', { includeHidden: true });
  await item.evaluate(el => {
    el.hidden = false;
    el.addEventListener('click', () => { el.hidden = true; });
  });
  await expectRail(page, 345);
  // Cover a tick and the left edge of the open preview, leaving lower ticks available.
  assert.deepEqual(await page.evaluate(() => [[363, 391], [400, 391], [363, 481]].map(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return el.getAttribute('role') || el.id;
  })), ['menuitem', 'menuitem', 'chatgpt-question-outline']);
  await page.mouse.click(363, 391);
  assert.equal(await item.isVisible(), false);
  assert.equal(await page.locator('main').evaluate(el => el.scrollTop), 0);
  await tick.click();
  await page.waitForFunction(() => document.querySelector('main').scrollTop === 5 * 320 - 82);
});

test('a portal menu stays above ticks while the full reader still covers the page header', async t => {
  const page = await fixture(t, `<header>ChatGPT</header>${pane('alpha')}`, `
    header, [role="menu"] { position:fixed; inset:0 0 auto; height:70px }
    header { z-index:50 }
    [role="menu"] { top:360px; left:200px; width:180px }`);
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  await page.locator('article:popover-open').waitFor();
  await page.locator('.reader-close').click();
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div role="menu">项目设置</div>'));
  await expectRail(page, 250);
  assert.equal(await page.evaluate(() => document.elementFromPoint(268, 391).getAttribute('role')), 'menu');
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

test('long chapter lists scroll within a centered panel and keep the summary in view', async t => {
  const titles = ['一、开篇','1. 观察','二、分析','3.14 的含义', ...Array.from({length:19},(_,i) => '主题 '+i)];
  const html = titles.map((text,i) => {
    const tag = i === 1 ? 'h3' : 'h2';
    return '<'+tag+'>'+text+'</'+tag+'><p style="height:200px">sample</p>';
  }).join('');
  const prompt = '**示例** [资料](https://example.org/content) 请整理成章节';
  const page = await fixture(t,pane('alpha',4).replace('alpha Q0',prompt).replace('alpha A0',html));
  await page.setViewportSize({width:2560,height:1320});
  await page.locator('.tick').first().hover();
  const chaptersButton = page.locator('.preview').getByText('章节',{exact:true});
  await chaptersButton.click();
  const panel = page.locator('.tools');
  const summary = panel.locator('.chapter-question');
  const items = panel.locator('.chapter');
  assert.equal(await items.count(),23);
  assert.equal(await summary.textContent(),'示例 资料 请整理成章节');
  assert.equal(await items.first().locator('.chapter-index').textContent(),'一');
  assert.equal(await items.first().locator('span').last().textContent(),'开篇');
  assert.equal(await items.nth(1).locator('.chapter-index').count(),0);
  assert.match(await items.nth(3).textContent(),/3\.14 的含义/);
  for (const [width,height,max] of [[2560,1320,640],[1360,800,544],[385,560,448]]) {
    await page.setViewportSize({width,height});
    const box = await panel.boundingBox();
    assert.ok(box.height <= max + 1 && box.height >= max - 2, JSON.stringify(box));
    const center = await page.evaluate(() => document.documentElement.clientHeight/2);
    assert.ok(Math.abs(box.y + box.height/2 - center) < 2, JSON.stringify({box,center}));
    const top = (await summary.boundingBox()).y;
    const scroll = await panel.locator('.chapters').evaluate(el => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    assert.ok(scroll > 0);
    assert.equal((await summary.boundingBox()).y,top);
  }
  await items.last().click();
  assert.ok(Math.abs((await page.locator('main h2').last().boundingBox()).y-82) < 2);
  await page.locator('.tick').first().hover();
  await chaptersButton.click();
  await panel.locator('.chapter[aria-current]').waitFor();
  assert.ok(await panel.locator('.chapters').evaluate(el => el.scrollTop > 0));
  await panel.getByLabel('关闭').click();
  await openSearch(page);
  await page.getByRole('searchbox').fill('example.org');
  await page.locator('.hit mark').waitFor();
});

const splitTurn = i => `<article data-turn-id="q${i}"><div data-message-author-role="user">
  <div data-user-message-bubble="true">Q${i}</div></div></article>
  <article data-turn-id="a${i}"><div data-message-author-role="assistant">A${i}</div></article>`;
const splitPane = `<main ${timeline}><section ${transcript}="alpha">${[0,1,2].map(splitTurn).join('')}</section></main>`;

test('appending separate question and answer turns avoids rescanning the full timeline', async t => {
  const page = await fixture(t, splitPane);
  await page.evaluate(html => {
    window.fullScans = 0;
    for (const el of [document.querySelector('main'), document.querySelector('section')]) {
      const query = el.querySelectorAll;
      el.querySelectorAll = function (selector) {
        window.fullScans++;
        return query.call(this, selector);
      };
    }
    document.querySelector('section').insertAdjacentHTML('beforeend', html);
  }, splitTurn(3));
  await page.locator('.tick').nth(3).waitFor();
  assert.match(await page.locator('.tick').last().getAttribute('aria-label'), /Q3$/);
  assert.equal(await page.evaluate(() => window.fullScans), 0);
});

test('an append batched with editing, deletion and insertion preserves exact question order', async t => {
  const page = await fixture(t, splitPane);
  await page.evaluate(async ([tail, middle]) => {
    const section = document.querySelector('section');
    section.insertAdjacentHTML('beforeend', tail);
    // Deliver the append first, then invalidate it before the queued index refresh.
    await Promise.resolve();
    section.querySelector('[data-user-message-bubble]').firstChild.data = 'Edited';
    section.querySelector('[data-turn-id="q1"]').remove();
    section.querySelector('[data-turn-id="a1"]').remove();
    section.querySelector('[data-turn-id="q2"]').insertAdjacentHTML('beforebegin', middle);
  }, [splitTurn(3), splitTurn(4)]);
  await page.locator('.tick').nth(3).waitFor();
  const labels = await page.locator('.tick').evaluateAll(ticks => ticks.map(el => el.getAttribute('aria-label')));
  assert.deepEqual(labels, ['Edited', 'Q4', 'Q2', 'Q3'].map((text,i) => `第 ${i + 1} 条提问 · ${text}`));
});

test('a display:contents transcript follows late answer growth when highlighting the active turn', async t => {
  const page = await fixture(t, pane('alpha', 8), 'main section { display:contents } main { overflow-anchor:none }');
  await page.locator('.tick[data-index="0"][aria-current]').waitFor();
  await page.locator('main').evaluate(el => { el.scrollTop = 1260; });
  await page.locator('.tick[data-index="4"][aria-current]').waitFor();
  await page.locator('main article').first().evaluate(el => { el.style.height = '1200px'; });
  await page.locator('.tick[data-index="1"][aria-current]').waitFor();
  assert.equal(Math.round((await page.locator('main article').nth(1).boundingBox()).y), -60);
});

test('a replaced transcript on the same route gets indexed without waiting for a poll', async t => {
  const page = await fixture(t, pane('alpha',3));
  await page.locator('main').evaluate((el, html) => { el.outerHTML = html; }, pane('alpha',5));
  await page.locator('.tick').nth(4).waitFor({ timeout:800 });
  await page.locator('section').evaluate((el, attr) => el.setAttribute(attr,'other'),transcript);
  await page.locator('.tick').first().waitFor({ state:'detached', timeout:800 });
});

test('a distant unmounted target uses the virtual origin, then aligns its mounted prompt', async t => {
  const page = await fixture(t, pane('alpha',1).replace('data-turn-id','data-turn-key'),
    'main section { padding-top:75px; height:32000px }', '/');
  await page.evaluate(html => {
    const rows = Array.from({length:100},(_,i) =>
      ({ rowKey:'alpha-'+i, turn:{items:[{type:'user-message',message:'Q'+i}]} }));
    const layout = {turnIndexByKey:new Map(rows.map((r,i)=>[r.rowKey,i])),
      topOffsetsPx:rows.map((_,i)=>i*320),heightsPx:rows.map(()=>320)};
    document.querySelector('article').__reactFiber$stub = {
      memoizedState:{memoizedState:rows,next:{memoizedState:layout}},
    };
    document.querySelector('main').addEventListener('scroll', function mount() {
      if (Math.abs(this.scrollTop - (75+80*320-82)) > 2) return;
      this.removeEventListener('scroll',mount);
      this.querySelector('section').insertAdjacentHTML('beforeend',html);
    });
    history.pushState({},'', '/c/alpha');
  }, turns('alpha',1).replace('data-turn-id="alpha-0"','data-turn-key="alpha-80" style="margin-top:25330px"'));
  await page.locator('.tick').nth(80).click();
  await page.locator('[data-turn-key="alpha-80"]').waitFor();
  await page.waitForFunction(() => Math.abs(document.querySelector('[data-turn-key="alpha-80"]').getBoundingClientRect().top-82)<2);
  await page.locator('.tick[aria-current][data-index="80"]').waitFor();
});

const followUp = (id, title) => `<div data-chatgpt-search-message-ids="${id}"
    data-chatgpt-search-unit-key="${id}:user" data-accepted-prompt-id="${id}">
    <div data-user-message-bubble="true">${title}</div></div>`;
const responseTo = id => `<div data-message-author-role="assistant"><h2>Section ${id}</h2><p>Reply ${id}</p></div>`;

test('separate prompts in one row keep their own answers, chapters and reader boundaries', async t => {
  const parts = followUp('a','Opening') + responseTo('a') + followUp('b','Repeated') +
    followUp('c','Repeated') + responseTo('c');
  const page = await fixture(t,`<main ${timeline}><section ${transcript}="alpha" data-rail-chat-transcript>
    <article data-turn-key="one">${parts}</article></section></main>`, 'article { min-height:1800px }');
  const ticks = page.locator('.tick');
  assert.equal(await ticks.count(),3);
  await ticks.first().hover();
  await page.locator('.preview').getByText('章节').click();
  assert.equal(await page.locator('.chapter').count(),1);
  assert.match(await page.locator('.chapter').textContent(),/Section a/);
  await page.keyboard.press('Escape');
  await openSearch(page);
  await page.getByRole('searchbox').fill('Reply c');
  await page.locator('.hit mark').waitFor();
  assert.match(await page.locator('.hit').textContent(),/第 3 条 · 回答/);
  await page.locator('.tools').getByLabel('关闭').click();
  await ticks.nth(1).hover();
  await page.locator('.reader-button').click();
  const answer = page.locator('.reader-content > section');
  await answer.waitFor();
  assert.match(await answer.textContent(),/没有已加载的回答/);
  await page.locator('.reader-header').getByText('下一条').click();
  await answer.filter({hasText:'Reply c'}).waitFor();
  assert.doesNotMatch(await answer.textContent(),/Reply a/);
});

test('a virtual row indexes each follow-up before mount and aligns the selected bubble after mount', async t => {
  const page = await fixture(t,pane('alpha',1).replace('data-turn-id','data-turn-key'),
    'main section { height:6400px }','/');
  await page.evaluate(html => {
    const rows = [
      {rowKey:'alpha-0',turn:{items:[{type:'user-message',message:'Q0'}]}},
      {rowKey:'group',turn:{items:['a','b','c'].map(id=>({type:'user-message',messageId:id,message:'Q'+id}))}},
      {rowKey:'tail',turn:{items:[{type:'user-message',message:'Tail'}]}},
    ];
    const layout = {turnIndexByKey:new Map([['alpha-0',0],['group',1],['tail',2]]),
      topOffsetsPx:[0,3200,4800],heightsPx:[3200,1600,1600]};
    document.querySelector('article').__reactFiber$stub = {
      memoizedState:{memoizedState:rows,next:{memoizedState:layout}},
    };
    document.querySelector('main').addEventListener('scroll', function mount() {
      if (Math.abs(this.scrollTop - (3200-82)) > 2) return;
      this.removeEventListener('scroll',mount);
      this.querySelector('section').insertAdjacentHTML('beforeend',html);
    });
    history.pushState({},'', '/c/alpha');
  },`<article data-turn-key="group" style="margin-top:2880px">${followUp('a','Qa')}
    ${followUp('b','Qb')}${followUp('c','Qc')}${responseTo('c')}</article>`);
  await page.locator('.tick').first().waitFor();
  assert.equal(await page.locator('.tick').count(),5);
  const followUpTick = page.locator('.tick').nth(3);
  assert.match(await followUpTick.getAttribute('aria-label'),/Qc$/);
  await followUpTick.click();
  await page.waitForFunction(() => Math.abs(document.querySelector('[data-accepted-prompt-id="c"]')?.getBoundingClientRect().top-82)<2);
  await page.locator('.tick[aria-current][data-index="3"]').waitFor();
  assert.equal(await page.locator('.tick').count(),5);
  // Some layouts expose the message ID in the row data only.
  await page.locator('[data-accepted-prompt-id="c"]').evaluate(el => {
    el.dataset.messageAuthorRole = 'user';
    el.removeAttribute('data-accepted-prompt-id');
    el.removeAttribute('data-chatgpt-search-message-ids');
  });
  await page.waitForTimeout(260);
  assert.match(await page.locator('.tick').last().getAttribute('aria-label'), /Tail$/);
  await page.locator('.tick').first().click();
  await page.locator('.tick[aria-current][data-index="0"]').waitFor();
  await followUpTick.click();
  await page.locator('.tick[aria-current][data-index="3"]').waitFor();
  assert.ok(Math.abs((await page.locator('[data-user-message-bubble]').last().boundingBox()).y - 82) < 2);
});

test('chapters at the scroll limit follow the last selection in the conversation and reader', async t => {
  const html = '<h2>Overview</h2><div style="height:1000px"></div><h2>Details</h2><h2>Files</h2>';
  const page = await fixture(t,pane('alpha',3).replace('alpha A2',html));
  const last = page.locator('.tick').last();
  const chapters = page.locator('.chapter');
  const current = page.locator('.chapter[aria-current]');
  for (const reader of [false,true]) {
    if (reader) {
      await last.hover();
      await page.locator('.reader-button').click();
    }
    const container = page.locator(reader ? 'article:popover-open' : 'main');
    const open = async () => {
      if (!reader) await last.hover();
      await page.locator(reader ? '.reader-header' : '.preview').getByText('章节').click();
    };
    const bottom = await container.evaluate(el => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    assert.ok(bottom > 0);
    if (!reader) await page.locator('.tick[data-index="2"][aria-current]').waitFor();
    await open();
    assert.match(await current.textContent(), /Files$/);
    await chapters.nth(1).click();
    assert.equal(await container.evaluate(el => el.scrollTop), bottom);
    await open();
    assert.match(await current.textContent(), /Details$/);
    await page.locator('.tools').getByLabel('关闭').click();
    await container.evaluate(el => {
      el.scrollTop -= 180;
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await container.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await open();
    assert.match(await current.textContent(), /Files$/);
    await chapters.last().click();
    await open();
    assert.match(await current.textContent(), /Files$/);
    await chapters.first().click();
    assert.ok(await container.evaluate(el => el.scrollTop) < bottom);
  }
});

test('previewing an earlier answer does not highlight its last chapter as current', async t => {
  const page = await fixture(t,pane('alpha',12).replace('alpha A0','<h2>First</h2><h2>Second</h2>'));
  await page.locator('main').evaluate(el => { el.scrollTop = 1600; });
  await page.locator('.tick[data-index="5"][aria-current]').waitFor();
  await page.locator('.tick').first().hover();
  await page.locator('.preview').getByText('章节').click();
  assert.equal(await page.locator('.chapter').count(),2);
  assert.equal(await page.locator('.chapter[aria-current]').count(),0);
});

test('a mounted turn without IDs keeps its reader position when a new turn arrives', async t => {
  const page = await fixture(t, pane('alpha', 5).replace(/ data-turn-id="[^"]+"/g, ''));
  await page.locator('.tick').nth(3).hover();
  await page.locator('.reader-button').click();
  await page.locator('article:popover-open').waitFor();
  await page.locator('main section').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), turns('extra', 1));
  await page.locator('.tick').nth(5).waitFor();
  const bar = page.locator('.reader-header');
  assert.match(await bar.textContent(), /第 4 条提问/);
  await bar.getByText('下一条').click();
  await page.locator('article:popover-open').filter({ hasText: 'alpha Q4' }).waitFor();
});

test('a user role replaced by an assistant role removes the old question', async t => {
  const page = await fixture(t, pane('alpha', 3));
  const ticks = page.locator('.tick');
  assert.equal(await ticks.count(), 3);
  await page.locator('[data-message-author-role="user"]').first().evaluate(el => {
    el.setAttribute('data-message-author-role', 'assistant');
  });
  await ticks.nth(2).waitFor({ state: 'detached' });
  assert.equal(await ticks.count(), 2);
  assert.match(await ticks.first().getAttribute('aria-label'), /alpha Q1/);
});

test('a virtual transcript without stable keys still lists its mounted questions', async t => {
  const html = pane('alpha', 3).replace('<section', '<section data-rail-chat-transcript')
    .replace(/ data-turn-id="[^"]+"/g, '');
  const page = await fixture(t, html);
  assert.equal(await page.locator('.tick').count(), 3);
  assert.match(await page.locator('.tick').last().getAttribute('aria-label'), /alpha Q2/);
});

test('a layout updated before the native rows cannot hide a mounted question', async t => {
  const page = await fixture(t, pane('alpha', 3).replaceAll('data-turn-id', 'data-turn-key'), '', '/');
  await page.evaluate(() => {
    const rows = [0, 1].map(i => ({
      rowKey: 'alpha-' + i, turn: { items: [{ type: 'user-message', message: 'alpha Q' + i }] },
    }));
    const layout = {
      turnIndexByKey: new Map([['alpha-0', 0], ['alpha-1', 1], ['alpha-2', 2]]),
      topOffsetsPx: [0, 320, 640], heightsPx: [320, 320, 320],
    };
    document.querySelector('article').__reactFiber$stub = {
      memoizedState: { memoizedState: rows, next: { memoizedState: layout } },
    };
    history.pushState({}, '', '/c/alpha');
  });
  await page.locator('.tick').first().waitFor();
  assert.equal(await page.locator('.tick').count(), 3);
  assert.match(await page.locator('.tick').last().getAttribute('aria-label'), /alpha Q2/);
});

test('reader progress follows delayed content growth without further scrolling', async t => {
  const page = await fixture(t, pane('alpha', 2).replace('alpha A0', '<p style="height:1400px">Delayed media</p>'));
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const turn = page.locator('article:popover-open');
  await turn.evaluate(el => { el.scrollTop = 300; });
  const matchesProgress = () => page.waitForFunction(host => {
    const el = document.querySelector('article:popover-open');
    const value = Math.round(100 * el.scrollTop / (el.scrollHeight - el.clientHeight));
    return value > 0 && document.querySelector(host).shadowRoot.querySelector('.read-progress').textContent === value + '%';
  }, host);
  await matchesProgress();
  const previous = await page.locator('.read-progress').textContent();
  await turn.locator('p').evaluate(el => { el.style.height = '5500px'; });
  await matchesProgress();
  assert.notEqual(await page.locator('.read-progress').textContent(), previous);
});

test('turning off saved stars prevents another open tab from writing them back', async t => {
  const context = await browser.newContext();
  const errors = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.route('**/*', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><style>main{margin-left:200px;height:700px;overflow:auto}article{min-height:320px}</style>' + pane('alpha', 3),
  }));
  async function openTab() {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.goto('https://chatgpt.com/c/alpha');
    await page.addScriptTag({ path: script });
    await page.locator('.tick').first().waitFor();
    return page;
  }
  const first = await openTab();
  await first.locator('.tick').first().hover();
  await first.locator('[aria-label="收藏提问"]').click();
  await first.locator('[aria-label="导航设置"]').click();
  await first.locator('[name=keep]').check();
  await first.waitForFunction(() => localStorage.getItem('chatgpt-question-outline:stars'));
  const second = await openTab();
  await second.locator('.tick[data-star]').waitFor();
  await first.bringToFront();
  await first.locator('[name=keep]').uncheck();
  await second.bringToFront();
  await second.locator('main section').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), turns('extra', 1));
  await second.locator('.tick').nth(3).waitFor();
  await second.locator('.tick').last().hover();
  await second.locator('[aria-label="导航设置"]').click();
  assert.equal(await second.evaluate(() => localStorage.getItem('chatgpt-question-outline:stars')), null);
  assert.equal(await second.locator('[name=keep]').isChecked(), false);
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

test('search groups split answers once, skips hidden branches and keeps earlier pages when showing more', async t => {
  const turns = Array.from({length:130}, (_,i) =>
    '<article data-turn-id="q'+i+'"><div data-message-author-role="user">prompt '+i+'</div></article>' +
    '<article data-turn-id="a'+i+'"><div data-message-author-role="assistant">' +
    '<div class="markdown"><p>match '+i+' uniquely</p></div></div></article>').join('');
  const page = await fixture(t, pane('alpha',0).replace('</section>',
    turns + '<div data-message-author-role="assistant" hidden>match hidden</div></section>'));
  await page.locator('main section').evaluate(el => {
    const select = el.querySelectorAll;
    window.answerScans = 0;
    el.querySelectorAll = function(selector) {
      if (selector.includes('.markdown')) window.answerScans++;
      return select.call(this,selector);
    };
  });
  await openSearch(page);
  const search = page.getByRole('searchbox');
  await search.fill('match');
  await page.locator('.hit mark').first().waitFor();
  assert.equal(await page.locator('.hit').count(),60);
  const first = await page.locator('.hit').first().elementHandle();
  await page.getByText('显示更多').click();
  await page.getByText('显示更多').click();
  assert.equal(await page.locator('.hit').count(),130);
  assert.ok(await first.evaluate(el => el.isConnected));
  await search.fill('match 118 uniquely');
  await page.locator('.hit mark').filter({hasText:'match 118 uniquely'}).waitFor();
  assert.equal(await page.locator('.hit small').textContent(),'第 119 条 · 回答');
  assert.equal(await page.locator('.hit').count(),1);
  assert.equal(await page.evaluate(() => window.answerScans),1);
  await page.locator('.hit').click();
  assert.equal(Math.round((await page.locator('main p').nth(118).boundingBox()).y),82);
});

test('rebuilt answers keep message images and searchable file labels without copying their controls', async t => {
  const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const page = await fixture(t,article(`<p><button data-message-image><img alt="Diagram" src="${image}" width="207"
    onload="void 0"><span>Zoom</span></button><button data-message-image hidden><img src="${image}"></button></p>
    <ul><li><span data-file-reference role="button" onclick="void 0">Plan.zip<span class="sr-only">Download</span></span> — source</li></ul>
    <button>Copy</button>`));
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const answer = page.locator('.reader-content > section');
  await answer.waitFor();
  assert.equal(await answer.locator('img').count(),1);
  assert.equal(await answer.locator('img').getAttribute('alt'),'Diagram');
  assert.equal(await answer.locator('button,[role=button],a,[onclick],[onload]').count(),0);
  assert.equal(await answer.locator('li').textContent(),'Plan.zip — source');
  assert.doesNotMatch(await answer.textContent(),/Copy|Zoom|Download/);
  await page.locator('.reader-close').click();
  await openSearch(page);
  await page.getByRole('searchbox').fill('Plan.zip');
  await page.locator('.hit mark').filter({hasText:'Plan.zip'}).waitFor();
  assert.doesNotMatch(await page.locator('.hit').textContent(), /Download/);
});

const previewPixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const gallery = (name, src = previewPixel) => `<div data-response-body>
  <div data-testid="generated-image-gallery"><div data-image-preview-tile>
    <button data-testid="generated-image-preview" aria-hidden="false" onclick="void 0">
      ${src ? `<img alt="${name}" src="${src}" width="480" onload="void 0">` : ''}</button>
    <button>Edit</button><button>Share<img alt="Icon" src="${previewPixel}"></button>
  </div></div></div>`;

async function galleryFixture(t, html) {
  return fixture(t,`<main ${timeline}><section ${transcript}="alpha" data-rail-chat-transcript>
    <article data-turn-key="g">${followUp('a','First')}${html}
      ${followUp('b','Second')}${gallery('C')}</article></section></main>`,'article { min-height:1800px }');
}

test('preview and chapters describe only the images in the selected answer, including in the reader', async t => {
  const page = await galleryFixture(t, gallery('A') + gallery('B') +
    `<div aria-hidden="true">${gallery('Hidden')}</div>`);
  const preview = page.locator('.preview');
  const ticks = page.locator('.tick');
  await ticks.first().hover();
  assert.match(await preview.innerText(), /回答含 2 张图片/);
  await ticks.nth(1).hover();
  assert.match(await preview.innerText(), /回答含 1 张图片/);
  assert.doesNotMatch(await preview.innerText(), /更早消息|补载|未加载/);
  await preview.getByText('章节', { exact: true }).click();
  const note = page.locator('.tools .note');
  assert.match(await note.innerText(), /回答含 1 张图片.*章节标题/);
  assert.doesNotMatch(await note.innerText(), /尚未载入|没有内容/);
  await page.getByRole('button', { name: '打开轻量阅读' }).click();
  await page.locator('.reader-content img[alt="C"]').waitFor();
  await page.locator('.reader-header').getByText('章节').click();
  assert.match(await note.innerText(), /回答含 1 张图片.*章节标题/);
});

test('image hints exclude prompt attachments, controls and other replies without guessing loading state', async t => {
  const page = await galleryFixture(t, `<div class="markdown">
    <button><img alt="Icon" src="${previewPixel}"></button>
    <a href="#source"><img alt="Site" src="${previewPixel}" width="16">Source</a>
  </div>`);
  await page.locator('[data-user-message-bubble]').first().evaluate((el, src) => {
    el.insertAdjacentHTML('beforeend', `<button data-message-image><img src="${src}"></button>`);
  }, previewPixel);
  const preview = page.locator('.preview');
  await page.locator('.tick').first().hover();
  assert.doesNotMatch(await preview.innerText(), /张图片|更早消息|未加载/);
  await preview.getByText('章节', { exact: true }).click();
  assert.doesNotMatch(await page.locator('.tools .note').innerText(), /张图片|尚未载入|没有内容/);
});

test('the reader keeps two generated images in order and leaves the next follow-up and controls out', async t => {
  const page = await galleryFixture(t, gallery('A') +
    `<div aria-hidden="true">${gallery('Hidden')}</div>` + gallery('B') +
    `<button><img alt="Avatar" src="${previewPixel}"></button>`);
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const answer = page.locator('.reader-content > section');
  await answer.waitFor();
  const images = () => answer.locator('img').evaluateAll(list => list.map(i=>i.alt));
  assert.deepEqual(await images(), ['A','B']);
  assert.equal((await answer.textContent()).trim(),'');
  assert.equal(await answer.locator('button,[role=button],a,[onclick],[onload]').count(),0);
  assert.equal((await answer.locator('img').first().boundingBox()).width,480);
  await page.locator('.reader-header').getByText('下一条').click();
  await page.locator('.reader-content .question').filter({hasText:'Second'}).waitFor();
  assert.deepEqual(await images(), ['C']);
  await page.locator('.reader-header').getByText('上一条').click();
  await page.locator('.reader-content .question').filter({hasText:'First'}).waitFor();
  assert.deepEqual(await images(), ['A','B']);
});

test('the reader waits for a delayed generated preview and uses the page blob without copying handlers', async t => {
  const page = await galleryFixture(t, gallery('A') + gallery('B',''));
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const source = page.locator('main [data-testid="generated-image-preview"]').nth(1);
  await source.evaluate(async (button,src) => {
    const image = document.createElement('img');
    image.alt = 'B';
    button.append(image);
    await new Promise(resolve => setTimeout(resolve,200));
    image.src = URL.createObjectURL(await (await fetch(src)).blob());
  },previewPixel);
  const answer = page.locator('.reader-content > section');
  await answer.locator('img[alt="B"]').waitFor({timeout:2500});
  assert.equal(await answer.locator('img').count(),2);
  assert.equal(await answer.locator('img[alt="B"]').evaluate(img=>img.complete && img.naturalWidth && img.src.startsWith('blob:')),true);
  assert.doesNotMatch(await answer.textContent(),/没有已加载|Edit|Share/);
});

test('a gallery timeout keeps ready images and refreshing recovers the missing preview', async t => {
  const page = await galleryFixture(t, gallery('A') + gallery('B', ''));
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  const answer = page.locator('.reader-content > section');
  await answer.getByText('有图片尚未载入').waitFor({ timeout: 10000 });
  const images = () => answer.locator('img').evaluateAll(list => list.map(image => image.alt));
  assert.deepEqual(await images(), ['A']);
  assert.doesNotMatch(await answer.textContent(), /没有已加载/);

  await page.locator('main [data-testid="generated-image-preview"]').nth(1).evaluate((button, src) => {
    const image = new Image();
    image.alt = 'B';
    image.src = src;
    button.append(image);
  }, previewPixel);
  await page.locator('.reader-header').getByText('刷新正文').click();
  await answer.locator('img[alt="B"]').waitFor();
  assert.deepEqual(await images(), ['A', 'B']);
  assert.doesNotMatch(await answer.textContent(), /尚未载入|没有已加载/);
});

test('an unfinished generated preview does not block or overwrite the next answer', async t => {
  const page = await galleryFixture(t, gallery('A',''));
  await page.locator('.tick').first().hover();
  await page.locator('.reader-button').click();
  await page.locator('.reader-header').getByText('下一条').click();
  const answer = page.locator('.reader-content > section');
  await answer.locator('img[alt="C"]').waitFor({timeout:1500});
  await page.locator('main [data-testid="generated-image-preview"]').first().evaluate((button,src) => {
    button.innerHTML = `<img alt="A" src="${src}">`;
  },previewPixel);
  await page.waitForTimeout(350);
  assert.deepEqual(await answer.locator('img').evaluateAll(list=>list.map(i=>i.alt)),['C']);
});

test('answer search excludes nested hidden text and controls from matches and snippets', async t => {
  const page = await fixture(t, article(`
    <div class="markdown">
      <div hidden><button>子项</button><p>隐藏副本测试</p></div>
      <button>仅供操作测试</button>
      <p>可拆卸<strong>隔板</strong><span aria-hidden="true">重复测试</span><span class="sr-only">读屏测试</span></p>
      <div inert>停用测试</div>
      <pre><span role="button">复制测试</span><code>const <span>count</span> = 42;</code></pre>
      无段落的正文
    </div>`));
  await openSearch(page);
  const search = page.getByRole('searchbox');
  await search.fill('测试');
  await page.locator('.tools .note').filter({hasText:'没有匹配项'}).waitFor();
  assert.equal(await page.locator('.hit').count(), 0);
  for (const text of ['可拆卸隔板', 'const count', '无段落的正文']) {
    await search.fill(text);
    await page.locator('.hit mark').filter({hasText:text}).waitFor();
    assert.doesNotMatch(await page.locator('.hit').textContent(), /测试/);
  }
});

test('moving back up through long search results keeps the selected row below the input', async t => {
  const page = await fixture(t, pane('alpha', 40));
  await openSearch(page);
  const search = page.getByRole('searchbox');
  for (const [width,height] of [[1360,800],[320,240]]) {
    await page.setViewportSize({width,height});
    await search.press('ArrowUp');
    assert.match(await page.locator('.hit.selected').textContent(), /Q39$/);
    await search.press('ArrowDown');
    const input = await search.boundingBox();
    const first = await page.locator('.hit.selected').boundingBox();
    const list = await page.locator('.hits').boundingBox();
    assert.ok(first.y >= input.y + input.height, 'the top result is obscured by the search field');
    assert.ok(first.y >= list.y - 1 && first.y + first.height <= Math.min(height,list.y + list.height) + 1);
  }
  await search.press('Enter');
  await page.locator('.tools').waitFor({state:'hidden'});
  await page.locator('.tick[aria-current][data-index="0"]').waitFor();
});

test('search refreshes changed answers without new input and stops observing when dismissed', async t => {
  const page = await fixture(t,pane('alpha',4).replace('alpha A1','<p>pending</p>'));
  await openSearch(page);
  const search = page.getByRole('searchbox');
  await search.fill('late');
  await page.locator('.tools .note').filter({hasText:'没有匹配项'}).waitFor();
  await page.locator('main p').evaluate(el => {el.firstChild.data = 'late response';});
  await page.getByText('第 2 条 · 回答').waitFor();
  await page.locator('main p').evaluate(el => el.remove());
  await page.locator('.tools .note').filter({hasText:'没有匹配项'}).waitFor();
  await page.locator('[data-message-author-role=assistant]').last().evaluate(el => {
    el.insertAdjacentHTML('beforeend','<p>late replacement</p>');
  });
  await page.getByText('第 4 条 · 回答').waitFor();
  await page.locator('.tool-tabs').getByText('设置').click();
  await page.locator('main p').evaluate(el => {el.textContent = 'late again';});
  await page.waitForTimeout(420);
  assert.equal(await page.locator('.hit').count(),0);
  assert.equal(await page.locator('.tools [name=resume]').isVisible(),true);
});

// 模拟 ChatGPT 把几次追问放在一行，只有最近的一行在 DOM 中的情形。
async function historyFixture(t) {
  const page = await fixture(t,pane('alpha',1).replace('data-turn-id','data-turn-key'),
    'main section { position:relative; height:5200px } article { position:absolute; width:90% }','/');
  await page.evaluate(html => {
    const main = document.querySelector('main');
    const first = main.querySelector('article');
    const rows = [
      {rowKey:'alpha-0',turn:{items:[
        {type:'user-message',message:'alpha Q0'},
        {type:'assistant-message',content:'stale archive'},
      ]}},
      {rowKey:'group',turn:{items:[
        {type:'user-message',messageId:'a',message:'same'},
        {type:'assistant-message',content:'a separate answer'},
        {type:'user-message',messageId:'b',message:'same'},
        {type:'chatgpt-reasoning-group',content:'private trace'},
        {type:'assistant-message',phase:'commentary',content:'private progress'},
        {type:'assistant-message',hidden:true,content:'private copy'},
        {type:'assistant-message',phase:'final_answer',content:'## Heading\n\nEarlier **archive** [Plan.zip](sandbox:/private/Plan.zip)'},
      ]}},
      {rowKey:'tail',turn:{items:[{type:'user-message',message:'last'}]}},
    ];
    const layout = {turnIndexByKey:new Map(rows.map((row,i)=>[row.rowKey,i])),
      topOffsetsPx:[0,2200,4100],heightsPx:[2200,1900,1100]};
    first.__reactFiber$stub = {memoizedState:{memoizedState:rows,next:{memoizedState:layout}}};
    main.addEventListener('scroll', function mount() {
      if (this.scrollTop < 1900 || this.querySelector('[data-turn-key=group]')) return;
      this.querySelector('section').insertAdjacentHTML('beforeend',html);
      setTimeout(() => this.querySelector('#delayed')?.insertAdjacentHTML('beforeend',
        '<p id="landing">Earlier <strong>archive</strong> Plan.zip</p>'),350);
    });
    history.pushState({},'', '/c/alpha');
  },`<article style="top:2200px" data-turn-key="group">${followUp('a','same')}${responseTo('a')}
    ${followUp('b','same')}<div id="delayed" data-message-author-role="assistant"><h2>Heading</h2></div></article>`);
  await page.locator('.tick').nth(3).waitFor();
  return page;
}

test('history search finds offscreen assistant text by follow-up, then waits for the matching paragraph', async t => {
  const page = await historyFixture(t);
  await openSearch(page);
  const search = page.getByRole('searchbox');
  await search.fill('earlier archive');
  await page.locator('.hit mark').filter({hasText:'Earlier archive'}).waitFor({timeout:1500});
  assert.match(await page.locator('.hit small').textContent(),/第 3 条 · 回答.*历史/);
  assert.doesNotMatch(await page.locator('.hit').textContent(), /private|sandbox:|\*\*/);
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),0);
  assert.equal(await page.locator('#landing').count(),0);
  await search.press('Enter');
  await page.waitForFunction(()=>Math.abs(document.getElementById('landing')?.getBoundingClientRect().top - 82)<2);
  await openSearch(page);
  await search.fill('archive');
  await page.locator('.hit mark').waitFor();
  assert.equal(await page.locator('.hit small').textContent(),'第 3 条 · 回答');
  await page.locator('.tool-tabs').getByText('历史').click();
  await page.getByText('返回上次位置').click();
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===0);
});

test('history search omits hidden messages, thought traces, URLs and stale duplicates of rendered answers', async t => {
  const page = await historyFixture(t);
  await openSearch(page);
  const search = page.getByRole('searchbox');
  await search.fill('Plan.zip');
  await page.locator('.hit mark').filter({hasText:'Plan.zip'}).waitFor({timeout:1500});
  await search.fill('private');
  await page.locator('.note').filter({hasText:'没有匹配项'}).waitFor();
  await search.fill('archive');
  await page.locator('.hit mark').waitFor();
  assert.equal(await page.locator('.hit').count(),1);
  assert.doesNotMatch(await page.locator('.hit').textContent(),/stale/);
  await search.fill('#2');
  await page.locator('.hit small').filter({hasText:'第 2 条 · 提问'}).waitFor();
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),0);
  assert.equal(await page.evaluate(()=>Object.values(localStorage).join('').includes('archive')),false);
});

async function pagedHistory(t) {
  const page = await fixture(t,pane('alpha',6).replace('section ','section data-rail-chat-transcript ')
    .replaceAll('data-turn-id','data-turn-key'),'main {overflow-anchor:none}');
  await page.locator('main').evaluate(main=>{
    main.scrollTop=760;
    window.loads=0;
    main.addEventListener('scroll',()=>{
      if (main.scrollTop!==0 || window.loads>=2) return;
      const n=++window.loads;
      const section=main.querySelector('section');
      section.setAttribute('aria-busy','true');
      setTimeout(()=>{
        const article=section.querySelector('article').cloneNode(true);
        article.dataset.turnKey='page-'+n;
        article.querySelector('[data-user-message-bubble]').textContent='Old prompt '+n;
        article.querySelector('[data-message-author-role=assistant]').innerHTML='<p>Old answer '+n+'</p>';
        section.prepend(article);
        main.scrollTop=320;
        section.removeAttribute('aria-busy');
      },n===1?240:440);
    });
  });
  await page.locator('.tick[data-index="2"][aria-current]').waitFor();
  return page;
}

test('history loading follows multiple prepends, preserves the latest query and restores the reading anchor',async t=>{
  const page=await pagedHistory(t);
  const anchor=page.locator('[data-turn-key=alpha-2]');
  const before=(await anchor.boundingBox()).y;
  await page.locator('.tick').last().hover();
  assert.doesNotMatch(await page.locator('.preview').innerText(),/更早消息|未加载|补载/);
  await openSearch(page);
  assert.match(await page.locator('.history-scope [role=status]').innerText(),/已识别 6 条提问/);
  assert.doesNotMatch(await page.locator('.history-scope').innerText(),/未加载/);
  const search=page.getByRole('searchbox');
  await search.fill('Old answer 1');
  await page.getByRole('button',{name:'加载更早消息'}).click({timeout:1500});
  await page.getByRole('button',{name:'停止加载'}).waitFor();
  await search.fill('Old answer 2');
  await page.locator('.hit mark').filter({hasText:'Old answer 2'}).waitFor();
  await page.getByRole('button',{name:'停止加载'}).waitFor({state:'hidden',timeout:7000});
  assert.equal(await page.locator('.tick').count(),8);
  assert.equal(await page.locator('.hit small').textContent(),'第 1 条 · 回答');
  assert.equal((await anchor.boundingBox()).y,before);
  assert.equal(await page.evaluate(()=>window.loads),2);
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),1400);
  await page.locator('.tool-tabs').getByText('历史').click();
  assert.equal(await page.locator('.hit').count(),0);
});

test('history loading is cancellable and cannot keep scrolling after dismissal or switching conversations',async t=>{
  const page=await pagedHistory(t);
  await openSearch(page);
  await page.getByRole('button',{name:'加载更早消息'}).click({timeout:1500});
  await page.waitForFunction(()=>window.loads===1);
  await page.getByRole('button',{name:'停止加载'}).click();
  await page.getByRole('button',{name:'停止加载'}).waitFor({state:'hidden'});
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(()=>window.loads),1);
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),1080);
  await page.getByRole('button',{name:'加载更早消息'}).click();
  await page.evaluate(html=>{
    history.pushState({},'', '/c/beta');
    document.querySelector('main').outerHTML=html;
    document.querySelector('main').scrollTop=555;
  },pane('beta',8));
  await page.locator('.tick[aria-label*="beta Q0"]').waitFor();
  await page.waitForTimeout(750);
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),555);
  assert.equal(await page.locator('.tools').isVisible(),false);
  await openSearch(page);
  assert.equal(await page.locator('.hit').count(),8);
  assert.equal(await page.getByRole('button',{name:'加载更早消息'}).count(),0);
});

test('history loading restores the bottom and retains temporarily mounted text without a native index',async t=>{
  const page=await fixture(t,pane('alpha',1).replace('section ','section data-rail-chat-transcript ')
    .replace('data-turn-id','data-turn-key').replace('alpha-0','alpha-4'),
    'main section {height:3200px;position:relative} article {position:absolute;top:2400px;width:90%}','/');
  await page.evaluate(()=>{
    const main=document.querySelector('main');
    const section=main.querySelector('section');
    main.scrollTop=2400;
    main.addEventListener('scroll',()=>{
      const n=Math.min(4,Math.round(main.scrollTop/600));
      if (section.firstElementChild.dataset.turnKey==='alpha-'+n) return;
      const next=section.firstElementChild.cloneNode(true);
      next.dataset.turnKey='alpha-'+n;
      next.style.top=n*600+'px';
      next.querySelector('[data-user-message-bubble]').textContent='Question '+n;
      next.querySelector('[data-message-author-role=assistant]').innerHTML='<p>Page '+n+'</p><span hidden>private copy</span>';
      section.replaceChildren(next);
    });
    history.pushState({},'', '/c/alpha');
  });
  await page.locator('.tick').first().waitFor();
  await openSearch(page);
  const search=page.getByRole('searchbox');
  await search.fill('Page 2');
  await page.getByRole('button',{name:'加载更早消息'}).click();
  await page.getByRole('button',{name:'停止加载'}).waitFor({state:'hidden',timeout:6500});
  await page.locator('.hit small').filter({hasText:'回答 · 历史'}).waitFor();
  assert.doesNotMatch(await page.locator('.hit').textContent(),/private/);
  assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),2400);
  assert.equal(await page.locator('main').getByText('Page 2').count(),0);
  await search.fill('Page 1');
  await page.locator('.hit mark').filter({hasText:'Page 1'}).waitFor();
  assert.equal(await page.locator('.tick').count(),5);
  await page.locator('.hit').click();
  await page.locator('main p').filter({hasText:'Page 1'}).waitFor();
});

test('history loading stops when dismissed and respects a subsequent manual scroll',async t=>{
  const page=await historyFixture(t);
  const main=page.locator('main');
  await main.evaluate(el=>{el.scrollTop=356});
  await openSearch(page);
  await page.getByRole('button',{name:'加载更早消息'}).click();
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===0);
  await page.locator('.tool-tabs [aria-label="关闭"]').click();
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===356);
  await openSearch(page);
  await page.getByRole('button',{name:'加载更早消息'}).click();
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===0);
  await main.evaluate(el=>{
    el.dispatchEvent(new WheelEvent('wheel',{deltaY:1}));
    el.scrollTop=450;
  });
  await page.getByRole('button',{name:'停止加载'}).waitFor({state:'hidden'});
  assert.equal(await main.evaluate(el=>el.scrollTop),450);
});
