// node tests/benchmark.cjs (requires the 2.8.0 commit and a Playwright Chromium installation).
// Only a local fixture. Count DOM calls separately so instrumentation does not affect timed runs.
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const file = 'chatgpt-question-outline.user.js';
const scripts = {
  '2.8.0': execFileSync('git', ['show', 'b4ca9fc:' + file], {cwd:root, encoding:'utf8'}),
  current: readFileSync(path.join(root, file), 'utf8'),
};
const rounds = 3;
const count = 200;
const idleMs = 2000;
const frameCount = 24;
const chunkCount = 50;

// Older page layouts have separate question and answer containers under one transcript.
function turn(i) {
  return `<article data-turn-id="q${i}"><div data-message-author-role="user">
    <div data-user-message-bubble="true">Question ${i}</div></div></article>
    <article data-turn-id="a${i}"><div data-message-author-role="assistant"><div class="markdown">
      <h2>Topic ${i}</h2><p>Answer ${i}</p><p>Common term ${i}</p>
      <p>${i === count ? 'unique-match' : 'Example'} ${i}</p></div></div></article>`;
}
const html = `<!doctype html><style>
  body{margin:0} main{height:100vh;overflow:auto;margin-left:240px} article{padding:10px}
  p{margin:0;line-height:24px}
  </style><main data-app-action-timeline-scroll><section data-chatgpt-conversation-selection-target="demo">
  ${Array.from({length:count}, (_,i) => turn(i+1)).join('')}</section></main>`;

function instrument() {
  // scopeScans counts querySelectorAll on the document, body, timeline or transcript,
  // not local searches within a single turn. Rect reads are calls, not forced layouts.
  const scopes = new Set([document, document.body, document.querySelector('main'), document.querySelector('section')]);
  const calls = window.calls = {scopeScans:0, closest:0, rectReads:0, styleReads:0};
  function wrap(object, key, metric) {
    const original = object[key];
    object[key] = function (...args) {
      if (metric !== 'scopeScans' || scopes.has(this)) calls[metric]++;
      return original.apply(this,args);
    };
  }
  for (const prototype of [Document.prototype, Element.prototype]) wrap(prototype,'querySelectorAll','scopeScans');
  wrap(Element.prototype,'closest','closest');
  wrap(Element.prototype,'getClientRects','rectReads');
  wrap(Element.prototype,'getBoundingClientRect','rectReads');
  wrap(window,'getComputedStyle','styleReads');
}

async function run(browser, source, counters) {
  const page = await browser.newPage({viewport:{width:1360,height:800}, serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.route('**/*', route => route.fulfill({contentType:'text/html',body:html}));
  await page.goto('https://fixture.invalid/c/demo');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  async function metrics() {
    const {metrics} = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map(m => [m.name,m.value]));
  }
  if (counters) await page.evaluate(instrument);
  const beforeStart = await metrics();
  await page.addScriptTag({content:source});
  await page.waitForFunction(n => {
    const shadow = document.getElementById('chatgpt-question-outline').shadowRoot;
    return shadow.querySelectorAll('.tick').length === n && shadow.querySelector('.tick[aria-current]');
  }, count, {timeout:5000});
  await page.evaluate(() => {
    window.ui = document.getElementById('chatgpt-question-outline').shadowRoot;
    window.nextFrame = () => new Promise(requestAnimationFrame);
    window.until = async predicate => {
      const deadline = performance.now()+5000;
      for (;;) {
        if (predicate()) return;
        if (performance.now() > deadline) throw Error('Unexpected UI state: ' + ui.querySelector('.tools').textContent.slice(0,150));
        await nextFrame();
      }
    };
    window.searchFor = text => {
      const input = ui.querySelector('input[type=search]');
      input.value = text;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
  });
  await page.evaluate(async () => {await nextFrame(); await nextFrame();});
  const results = {};
  async function record(stage, before) {
    const after = await metrics();
    const ms = key => +(1000 * (after[key] - before[key])).toFixed(2);
    results[stage] = counters ? await page.evaluate(() => calls) :
      {wallMs:ms('Timestamp'), scriptMs:ms('ScriptDuration'), layoutMs:ms('LayoutDuration'), styleMs:ms('RecalcStyleDuration')};
  }
  await record('init',beforeStart);
  async function measure(stage, fn, arg) {
    if (counters) await page.evaluate(() => {for (const key in calls) calls[key]=0;});
    const before = await metrics();
    try {
      await page.evaluate(fn,arg);
    } catch (error) {
      throw new Error('Benchmark failed during ' + stage, {cause:errors[0] || error});
    }
    await record(stage,before);
  }
  if (counters) await measure('idle', t => new Promise(r => setTimeout(r,t)), idleMs);
  await measure('stream', async ({frameCount,chunkCount}) => {
    const answer = document.querySelector('article:last-child .markdown');
    for (let frame=0; frame<frameCount; frame++) {
      await nextFrame();
      const line = document.createElement('p');
      answer.append(line);
      for (let j=0; j<chunkCount; j++) line.append('x');
    }
    await nextFrame();
    await nextFrame();
  }, {frameCount,chunkCount});
  await measure('append', async ({row,n}) => {
    document.querySelector('section').insertAdjacentHTML('beforeend',row);
    await until(() => ui.querySelectorAll('.tick').length === n);
    await nextFrame();
  }, {row:turn(count+1),n:count+1});
  await page.evaluate(() => {
    ui.querySelector('.tick').focus();
    ui.querySelector('[aria-label="查找提问和回答"]').click();
  });
  await measure('search', async n => {
    searchFor('unique-match');
    await until(() => ui.querySelector('.hit mark')?.textContent === 'unique-match');
    if (ui.querySelectorAll('.hit').length !== 1 || !ui.querySelector('.hit small').textContent.includes('第 ' + n + ' 条')) {
      throw Error('Answer not found in the expected turn');
    }
  }, count);
  await page.evaluate(async () => {
    searchFor('common term');
    await until(() => ui.querySelectorAll('.hit mark').length === 60);
    await nextFrame();
  });
  await measure('show more ×2', async () => {
    for (const expected of [120,180]) {
      ui.querySelector('.hits .tool').click();
      await until(() => ui.querySelectorAll('.hit mark').length === expected);
      await nextFrame();
    }
  });
  await page.close();
  if (errors.length) throw errors[0];
  return results;
}

async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    console.log('Chromium',browser.version(), {count,idleMs,frameCount,chunkCount,rounds});
    const names = Object.keys(scripts);
    const data = {};
    for (const name of names) data[name] = await run(browser,scripts[name],true);
    console.log('DOM calls, one instrumented run per version');
    const print = () => console.table(names.flatMap(version =>
      Object.entries(data[version]).map(([stage,row]) => ({version,stage,...row}))));
    print();
    // Alternate order and report medians. Wall time includes debounce and frame waits.
    const samples = {};
    for (let i=0; i<rounds; i++) {
      for (const name of (i%2 ? [...names].reverse() : names)) {
        (samples[name] ||= []).push(await run(browser,scripts[name],false));
      }
    }
    for (const name of names) {
      const [first] = samples[name];
      data[name] = {};
      for (const [stage,row] of Object.entries(first)) {
        data[name][stage] = {};
        for (const key of Object.keys(row)) {
          const values = samples[name].map(s => s[stage][key]).sort((a,b) => a-b);
          data[name][stage][key] = values[Math.floor(rounds/2)];
        }
      }
    }
    console.log('CDP medians in ms, including fixture activity');
    print();
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
