// ==UserScript==
// @name         ChatGPT 提问导航
// @namespace    chatgpt-question-outline
// @version      3.2.1
// @author       https://github.com/yuanqimanong
// @description  在 ChatGPT 对话中查找提问和章节，收藏、连续阅读，并可选优化页面显示和滚动。
// @match        https://chatgpt.com/*
// @noframes
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const hostId = 'chatgpt-question-outline';
  if (document.getElementById(hostId)) return;

  const threadScroller = '[data-app-action-timeline-scroll]';
  const conversationAttr = 'data-chatgpt-conversation-selection-target';
  const mainSelector = 'main,[role="main"]';
  const sidebarSelector = [
    '#stage-slideover-sidebar', '#stage-sidebar-tiny-bar', '#sidebar', '[data-testid="sidebar"]',
    'aside', 'nav[aria-label]', '[role="navigation"]',
  ].join(',');
  const turnBoundary = '[data-turn-key],[data-turn-id],[data-testid^="conversation-turn-"]';
  const roleAttributes = [
    'data-turn', 'data-message-author-role', 'data-message-role',
    'data-turn-role', 'data-thread-role', 'data-author-role',
  ];
  const roleSelector = role => [
    ...roleAttributes.map(name => `[${name}="${role}"]`),
    `[data-testid="${role}-message"]`,
    `[data-chatgpt-search-message-ids][data-chatgpt-search-unit-key$=":${role}"]`,
  ].join(',');
  const userRole = roleSelector('user');
  const assistantRole = roleSelector('assistant');
  const bubble = '[data-user-message-bubble="true"],[class*="user-message-bubble"]';
  const speakerLabel = ':is(h2,h3,h4,h5,h6,[role="heading"]).sr-only';
  const speakerText = /^(?:you said|user|你说|您说|你說|您說|用户|使用者)\s*[:：]?\s*$/iu;
  const marker = `${userRole},${bubble},${speakerLabel}`;
  const hiddenContent = '[hidden],[aria-hidden="true"],[inert]';
  const jumpOffset = 82;

  const host = document.createElement('div');
  host.id = hostId;
  host.dataset.version = '3.2.1';
  host.hidden = true;
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host {
      all: initial;
      position: fixed !important;
      inset: 0 auto 0 var(--outline-left) !important;
      margin: 0 !important;
      transform: none !important;
      direction: ltr;
      display: flex;
      align-items: center;
      pointer-events: none;
      font: 14px/1.55 system-ui, "Microsoft YaHei", sans-serif;
      color-scheme: light;
      --outline-ink: var(--color-text-primary, var(--text-primary, #20232a));
      --outline-paper: var(--color-background-primary, var(--main-surface-primary, #fff));
      --outline-accent: var(--color-accent, var(--theme-accent, var(--accent-color, #2775d6)));
      --outline-active: var(--color-text-accent, color-mix(in srgb, var(--outline-accent) 75%, var(--outline-ink)));
      color: var(--outline-ink);
    }
    :host-context(html[data-theme="dark"]), :host-context(html.dark) {
      color-scheme: dark;
      --outline-ink: var(--color-text-primary, var(--text-primary, #edf0f5));
      --outline-paper: var(--color-background-primary, var(--main-surface-primary, #24262d));
    }
    :host([hidden]), [hidden] { display: none !important; }
    .controls { display: flex; align-items: center; }
    nav {
      position: relative;
      box-sizing: border-box;
      width: 36px;
      max-height: min(60dvh, 620px);
      overflow: auto;
      overscroll-behavior: contain;
      scrollbar-width: none;
      pointer-events: auto;
      border-radius: 8px;
    }
    nav:hover, nav:focus-within {
      background: color-mix(in srgb, var(--outline-paper) 85%, transparent);
    }
    nav::-webkit-scrollbar { display: none; }
    .tick {
      display: flex;
      width: 100%;
      height: 18px;
      border: 0;
      padding: 0 5px;
      background: transparent;
      color: inherit;
      align-items: center;
      justify-content: flex-start;
      cursor: pointer;
    }
    .tick::before {
      content: "";
      width: 13px;
      height: 2px;
      border-radius: 8px;
      background: color-mix(in srgb, currentColor 38%, transparent);
    }
    .tick:hover::before, .tick:focus-visible::before {
      width: 22px;
      background: var(--outline-active);
    }
    .tick[aria-current="location"]::before {
      width: 27px;
      height: 3px;
      background: var(--outline-active);
    }
    .tick:focus-visible { outline: 2px solid var(--outline-accent); outline-offset: -2px; }
    .reader-button, .reader-close {
      font: inherit;
      color: inherit;
      background: var(--outline-paper);
      border: 1px solid color-mix(in srgb, var(--outline-ink) 18%, transparent);
      border-radius: 6px;
      cursor: pointer;
    }
    .reader-button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 0;
      background: transparent;
      margin-inline-end: -6px;
      padding: 5px 6px;
      font-size: 13px;
      line-height: 1.4;
      white-space: nowrap;
    }
    .reader-button:hover, .reader-button:focus-visible {
      color: var(--outline-active);
      background: color-mix(in srgb, var(--outline-accent) 8%, transparent);
    }
    .reader-close { padding: 4px 10px; }
    .reader-button:focus-visible, .reader-close:focus-visible {
      outline: 2px solid var(--outline-accent);
      outline-offset: 2px;
    }
    .preview {
      position: absolute;
      left: calc(100% + 7px);
      inset-block-start: var(--preview-center, 50%);
      translate: 0 -50%;
      box-sizing: border-box;
      width: min(312px, var(--preview-space));
      padding: 15px 16px 9px;
      border-radius: 15px;
      border: 1px solid color-mix(in srgb, var(--outline-ink) 12%, transparent);
      background: var(--outline-paper);
      box-shadow: 0 2px 5px #00000008, 0 7px 22px #00000012;
      overflow-wrap: anywhere;
      pointer-events: auto;
    }
    .preview::before {
      position: absolute;
      content: "";
      top: 0;
      bottom: 0;
      right: 100%;
      width: 8px;
    }
    .preview[data-side="left"] { left: auto; right: calc(100% + 7px); }
    .preview[data-side="left"]::before { right: auto; left: 100%; }
    .preview-footer {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 2px 8px;
      margin-top: 12px;
      padding-top: 7px;
      border-top: 1px solid color-mix(in srgb, var(--outline-ink) 11%, transparent);
      color: color-mix(in srgb, var(--outline-ink) 72%, var(--outline-paper));
    }
    .preview-question {
      display: block;
      width: 100%;
      padding: 0;
      border: 0;
      background: transparent;
      font: inherit;
      font-size: 16px;
      font-weight: 500;
      color: inherit;
      text-align: start;
      cursor: pointer;
      overflow-wrap: anywhere;
    }
    .preview-question:hover { color: var(--outline-active); }
    .preview .position {
      margin: 0;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
    }
    .excerpt {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 4;
      overflow: hidden;
    }
    dialog {
      position: fixed;
      inset: 0;
      box-sizing: border-box;
      width: 100vw;
      height: 100dvh;
      max-width: none;
      max-height: none;
      margin: 0;
      border: 0;
      padding: 0;
      color: var(--outline-ink);
      background: var(--outline-paper);
      pointer-events: auto;
      overflow: hidden;
    }
    dialog[open] { display: flex; flex-direction: column; }
    .reader-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px clamp(14px, 4vw, 48px);
      border-bottom: 1px solid color-mix(in srgb, var(--outline-ink) 15%, transparent);
    }
    .reader-view { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; }
    .reader-content {
      box-sizing: border-box;
      max-width: min(48rem, 100% - 40px);
      margin-inline: auto;
      padding: 24px 0 75px;
      font-size: 16px;
      line-height: 1.75;
      overflow-wrap: anywhere;
    }
    .reader-content p { margin-block: .85em; }
    .reader-content :is(p, h1, h2, h3, h4, h5, h6):first-child { margin-block-start: 0; }
    .reader-content p:last-child { margin-block-end: 0; }
    .reader-content :is(h1, h2, h3, h4, h5, h6) { margin-block: 1.25em .45em; line-height: 1.3; }
    .reader-content h1 { font-size: 1.65em; }
    .reader-content h2 { font-size: 1.36em; }
    .reader-content h3 { font-size: 1.16em; }
    .reader-content :is(ul, ol) { padding-inline-start: 1.65em; margin-block: .65em; }
    .reader-content li + li { margin-block-start: .25em; }
    .reader-content a { color: var(--outline-accent); }
    .reader-content :not(pre) > code {
      padding: .1em .28em;
      border-radius: 3px;
      background: color-mix(in srgb, var(--outline-ink) 8%, var(--outline-paper));
    }
    .reader-content img { display: block; max-width: 100%; height: auto; }
    .reader-content .generated-image { margin-block: 16px; border-radius: 16px; }
    .reader-content a img { display: inline-block; vertical-align: middle; }
    .reader-table { overflow: auto; margin-block: .8em; }
    .reader-content .question {
      width: fit-content;
      max-width: 88%;
      box-sizing: border-box;
      margin: 0 0 28px auto;
      padding: 10px 16px;
      border-radius: 18px;
      background: color-mix(in srgb, var(--outline-accent) 9%, var(--outline-paper));
    }
    .reader-content .math-block { display: block; overflow-x: auto; margin-block: .8em; }
    .reader-content math[display="block"] { margin: 0 auto; }
    .reader-content :is(pre, code, kbd) { font-family: ui-monospace, Consolas, monospace; font-size: .92em; }
    .reader-content pre code { font-size: inherit; }
    .reader-content hr { border: 0; border-block-start: 1px solid color-mix(in srgb, currentColor 16%, transparent); margin: 1.5em 0; }
    .reader-content pre {
      margin: 14px 0;
      padding: 10px 12px;
      overflow: auto;
      background: color-mix(in srgb, var(--outline-ink) 6%, var(--outline-paper));
      border-radius: 12px;
      tab-size: 4;
    }
    .reader-content table { width: 100%; border-collapse: collapse; }
    .reader-content th, .reader-content td {
      padding: 5px 8px;
      border-bottom: 1px solid color-mix(in srgb, var(--outline-ink) 12%, transparent);
      text-align: start;
    }
    .reader-content blockquote {
      border-inline-start: 3px solid color-mix(in srgb, var(--outline-ink) 21%, transparent);
      margin-inline: 0;
      padding-inline-start: 14px;
    }
    @media (max-width: 640px) {
      nav { width: 31px; }
      .tick { height: 24px; padding-inline: 3px; }
    }
    :host {
      --muted: color-mix(in srgb, var(--outline-ink) 66%, var(--outline-paper));
      --edge: color-mix(in srgb, var(--outline-ink) 12%, transparent);
      --wash: color-mix(in srgb, var(--outline-ink) 6%, transparent);
    }
    .tool, .hit, .chapter {
      background: transparent; color: var(--muted); font: inherit; font-size: 13px;
      border: 0; border-radius: 7px; padding: 5px 7px; cursor: pointer; text-align: left;
    }
    .tool { display:inline-flex; align-items:center; justify-content:center; gap:5px; white-space:nowrap; }
    .tool svg { width:16px; height:16px; }
    .tool:disabled { opacity:.38; cursor:default; }
    .tool:enabled:hover, .hit:hover, .chapter:hover, .hit.selected { background:var(--wash); color:var(--outline-ink); }
    .tool[aria-pressed=true], .tool[aria-expanded=true] { color:var(--outline-active); background:color-mix(in srgb,var(--outline-active) 9%,transparent); }
    .tools {
      position:fixed; margin:auto; inset:0;
      width:min(640px, 100vw - 28px); max-height:calc(100dvh - 40px); box-sizing:border-box;
      padding:22px 26px 24px; border:1px solid var(--edge); border-radius:22px;
      background:var(--outline-paper); color:var(--outline-ink); font:inherit; pointer-events:auto;
      box-shadow:0 14px 50px #0002, 0 1px 6px #0001; overflow:auto; overscroll-behavior:contain;
    }
    .tools::backdrop { background:#0002; }
    .tools { font-size:16px; }
    .tools:popover-open { display:flex; flex-direction:column; }
    .tool-body { overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; }
    .tools[data-page="查找"] { margin-block-start:clamp(10px,10vh,112px); max-height:88dvh; }
    .tools[data-page="查找"] .tool-body { display:flex; flex-direction:column; min-height:0; }
    .tools[data-page="查找"] :is(input,.note) { flex:none; outline-offset:-2px; }
    .preview .answer-hint { color:var(--muted); font-size:12px; margin:8px 0 0; }
    .preview .answer-hint:empty { display:none; }
    .history-scope {
      display:flex; align-items:center; justify-content:space-between; gap:6px;
      flex:none; font-size:13px; margin:9px 0 0; padding:6px 6px 6px 10px;
      border-radius:9px; background:var(--wash); color:var(--muted); line-height:1.5;
    }
    .history-scope .tool { color:var(--outline-active); font-weight:600; }
    .history-scope .tool:hover { color:var(--outline-active); text-decoration:underline; }
    .history-scope [role=status] { overflow-wrap:anywhere; }
    .hits { min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; }
    .tool-tabs { display:flex; align-items:center; gap:6px; flex-wrap:wrap; border-bottom:1px solid var(--edge); padding-bottom:14px; margin-bottom:16px; }
    .tool-tabs .tool { font-size:16px; padding:7px 14px; border-radius:10px; }
    .tool-tabs .tool svg { width:20px; height:20px; }
    .tool-tabs .tool:last-child { margin-inline-start:auto; }
    .tools input[type=search] {
      font:inherit; color:inherit; background:var(--wash); box-sizing:border-box;
      border:1px solid var(--edge); border-radius:10px; padding:9px 12px; width:100%;
    }
    .tools input:focus-visible, .tool:focus-visible, .hit:focus-visible, .chapter:focus-visible { outline:2px solid var(--outline-active); }
    .note { font-size:12px; color:var(--muted); margin:9px 5px; line-height:1.65; }
    .hit, .chapter { width:100%; display:block; padding:9px; color:inherit; overflow-wrap:anywhere; }
    .hit { font-size:14px; }
    .hit small { display:block; font-size:12px; color:var(--muted); margin-bottom:2px; }
    .hit mark { background:#ffda7790; color:inherit; border-radius:3px; }
    .tools[data-page="章节"] { max-height:min(640px, 68dvh); overflow:hidden; }
    .tools[data-page="章节"] .tool-tabs { flex:none; }
    .tools[data-page="章节"] .tool-body { display:flex; flex-direction:column; min-height:0; overflow:hidden; }
    .chapter-title { margin-inline-start:6px; font-size:19px; font-weight:650; }
    .chapter-count { font-size:14px; color:var(--muted); margin-inline-start:6px; }
    .chapter-question { flex:none; margin:0 6px 12px; color:var(--muted); font-size:15px; line-height:1.6;
      overflow-wrap:anywhere; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
    .chapters { display:grid; grid-auto-rows:max-content; gap:2px; min-height:0; overflow:auto;
      overscroll-behavior:contain; scrollbar-width:thin; scrollbar-color:var(--edge) transparent; }
    .chapters:empty { display:none; }
    .chapter { display:flex; align-items:baseline; gap:12px; line-height:1.55; padding:10px 12px; border-radius:11px; }
    .chapter-index { flex:none; min-width:2ch; text-align:center; font-size:14px; font-variant-numeric:tabular-nums; color:var(--outline-active); }
    .chapter[data-depth="0"] { font-weight:600; }
    .chapter:not([data-depth="0"]) { padding-block:7px; color:var(--muted); padding-inline-start:40px; }
    .chapter[data-depth="2"] { padding-inline-start:64px; }
    .chapter:not([data-depth="0"]) .chapter-index { width:6px; min-width:0; height:6px; background:currentColor;
      border-radius:50%; opacity:.55; transform:translateY(-3px); }
    .chapters .chapter[aria-current] { color:var(--outline-active); background:color-mix(in srgb,var(--outline-active) 9%,transparent); }
    .chapter:hover { background:var(--wash); color:var(--outline-ink); }
    .preview { max-height:calc(100dvh - 16px); overflow-y:auto; overscroll-behavior:contain; }
    .preview .tool { padding-inline:4px; }
    .preview-footer { column-gap:4px; }
    .reader-header { gap:8px; padding-block:9px; flex-wrap:wrap; justify-content:flex-start; }
    .reader-header strong { margin-inline-end:auto; }
    .reader-header .tool { padding:5px 8px; }
    .read-progress { font:12px/1.5 system-ui; color:var(--muted); font-variant-numeric:tabular-nums; min-width:34px; }
    .meter { position:relative; height:2px; margin-top:-2px; background:var(--outline-active); transform:scaleX(0); transform-origin:left; }
    @media (max-width:820px) {
      .reader-header { gap:3px; padding:7px 10px; }
      .reader-header strong { font-size:13px; }
      .reader-header .tool, .reader-close { font-size:12px; padding:4px 5px; }
    }
    .preview-footer .tool { padding:4px; }
    .tick[data-star]::after { content:''; width:4px; height:4px; flex:none; border-radius:50%; margin-left:3px; background:#d29837; }
    .preview-footer .tool[aria-pressed=true] svg path { fill:#dfa53d; stroke:#b97813; }
    .option { display:flex; align-items:center; gap:16px; justify-content:space-between; padding:15px 8px; cursor:pointer; }
    .option + .option { border-top:1px solid var(--edge); }
    .option small { display:block; font-size:14px; margin-top:4px; color:var(--muted); }
    .option select { font:inherit; font-size:15px; background:var(--outline-paper); color:inherit; border:1px solid var(--edge); border-radius:9px; padding:6px 10px; }
    .option input { width:21px; height:21px; flex:none; accent-color:var(--outline-active); }
    .section-title { display:block; color:var(--outline-active); font-size:15px; margin:18px 8px 0; }
    .tools .note, .tools .hit small { font-size:14px; }
    .tools .hit, .tools .chapter { font-size:16px; }
    @media (max-width:550px), (max-height:720px) {
      .tools { padding:12px; border-radius:16px; font-size:15px; max-height:calc(100dvh - 20px); }
      .tools[data-page="章节"] { max-height:min(580px, 80dvh); }
      .chapter-question { -webkit-line-clamp:1; margin-bottom:8px; }
      .tool-tabs { padding-bottom:8px; gap:2px; margin-bottom:8px; }
      .tool-tabs .tool { font-size:14px; padding:6px; }
      .section-title { margin:10px 6px 0; }
      .option { padding:10px 6px; }
      .option small { font-size:13px; }
    }
    @media (max-height:360px) {
      .tools[data-page="查找"] { margin-block-start:8px; max-height:calc(100dvh - 16px); }
      .tools[data-page="查找"] .tool-tabs { padding-bottom:3px; margin-bottom:4px; }
      .history-scope { padding:0; margin-top:3px; font-size:12px; }
      .history-scope .tool { padding:3px; font-size:12px; }
      .tools[data-page="查找"] .note { margin-block:4px; }
      .hits:not(:empty) { min-height:4.5em; }
      .tools[data-page="章节"] { max-height:calc(100dvh - 16px); overflow:auto; }
      .chapter-question { display:none; }
    }
    @media (print) { :host { display: none !important; } }
  `);
  shadow.adoptedStyleSheets = [sheet];

  const rail = document.createElement('nav');
  rail.setAttribute('aria-label', 'ChatGPT 提问导航');
  const preview = document.createElement('aside');
  preview.className = 'preview';
  preview.hidden = true;
  preview.setAttribute('aria-label', '提问预览');
  const positionLabel = document.createElement('p');
  positionLabel.className = 'position';
  const previewQuestion = document.createElement('button');
  previewQuestion.type = 'button';
  previewQuestion.className = 'preview-question';
  const excerpt = document.createElement('span');
  excerpt.className = 'excerpt';
  previewQuestion.append(excerpt);

  const readerButton = document.createElement('button');
  readerButton.type = 'button';
  readerButton.className = 'reader-button';
  const book = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  book.setAttribute('width', '16');
  book.setAttribute('height', '16');
  book.setAttribute('viewBox', '0 0 24 24');
  book.setAttribute('aria-hidden', 'true');
  const pages = document.createElementNS(book.namespaceURI, 'path');
  pages.setAttribute('d', 'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20');
  pages.setAttribute('fill', 'none');
  pages.setAttribute('stroke', 'currentColor');
  pages.setAttribute('stroke-width', '1.65');
  pages.setAttribute('stroke-linejoin', 'round');
  book.append(pages);
  readerButton.append(book, '轻量阅读');
  readerButton.setAttribute('aria-haspopup', 'dialog');
  const previewFooter = document.createElement('div');
  previewFooter.className = 'preview-footer';
  previewFooter.append(positionLabel, readerButton);
  const answerHint = part('p','answer-hint');
  preview.append(previewQuestion, answerHint, previewFooter);
  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.append(rail, preview);

  const reader = document.createElement('dialog');
  reader.setAttribute('aria-label', '轻量阅读');
  const readerHeader = document.createElement('header');
  readerHeader.className = 'reader-header';
  const readerTitle = document.createElement('strong');
  readerTitle.textContent = '轻量阅读';
  const readerClose = document.createElement('button');
  readerClose.type = 'button';
  readerClose.className = 'reader-close';
  readerClose.textContent = '返回对话';
  readerHeader.append(readerTitle, readerClose);
  const readerView = document.createElement('div');
  readerView.className = 'reader-view';
  readerView.tabIndex = 0;
  readerView.setAttribute('aria-label', '已加载的对话正文');
  readerView.setAttribute('role', 'region');
  const readerContent = document.createElement('article');
  readerContent.className = 'reader-content';
  readerView.append(readerContent);
  reader.append(readerHeader, readerView);

  shadow.append(controls, reader);
  // 等待会话挂载，找到时间线后再把导航放到它旁边。
  document.documentElement.append(host);

  let root = null;
  let transcript = null;
  let observedTail = null;
  let mainPane = null;
  let sidebars = [];
  let layoutDirty = true;
  let path = '';
  let scroller = null;
  let scrollSource = null;
  let questions = [];
  let ticks = [];
  let geometry = null;
  let activeIndex = -1;
  let previewIndex = -1;
  let indexTimer = 0;
  let railFrame = 0;
  let scrollFrame = 0;
  let hideTimer = 0;
  let readerQuestion = null;
  let readerReturn = null;
  let nativeReader = null;
  let restoringFocus = false;

  const readableTags = new Set([
    'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'del', 'details', 'div', 'dl',
    'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i',
    'kbd', 'li', 'mark', 'ol', 'p', 'pre', 's', 'samp', 'small', 'strong', 'sub', 'summary',
    'span', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tfoot', 'tr', 'u', 'ul', 'wbr',
  ]);
  const readerSkip = [
    'button', 'script', 'style', 'template', 'iframe', 'object', 'embed', 'video', 'audio',
    'nav', 'form', 'input', 'textarea', 'time', '.sr-only', '[role="button"]',
    '[data-thread-composer-backdrop]', '#prompt-textarea', '[contenteditable]:not([contenteditable="false"],.cm-content)',
    '[hidden]', '[inert]',
  ].join(',');
  const virtualTurn = '[data-turn-key]';
  const richResponse = '[data-dil-response]';
  const generatedGallery = '[data-testid="generated-image-gallery"]';
  const generatedPreview = 'button[data-testid="generated-image-preview"]';
  const imageButton = 'button[data-message-image],' + generatedPreview;
  const codeWidget = '[data-client-defined-widget="code_block"]';
  const knownQuestions = new Map();
  let nativeIndex = null;
  let checkedFirst = null;
  let operation = 0;
  let locating = 0;

  function part(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function button(label, click, className = 'tool') {
    const el = part('button', className, label);
    el.type = 'button';
    el.addEventListener('click', click);
    return el;
  }

  function icon(label, d, click) {
    const el = button('', click);
    el.title = label;
    el.setAttribute('aria-label', label);
    const svg = book.cloneNode(false);
    const shape = pages.cloneNode(false);
    shape.setAttribute('d', d);
    shape.setAttribute('stroke-linecap', 'round');
    svg.append(shape);
    el.append(svg);
    return el;
  }

  const panel = part('div', 'tools');
  panel.setAttribute('popover', 'auto');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '提问导航工具');
  const tabs = part('div', 'tool-tabs');
  const body = part('div', 'tool-body');
  panel.append(tabs, body);
  shadow.append(panel);
  const tools = new Map([['查找', showSearch]]);
  let toolPage = '';
  let stopSearch = null;
  const searchButton = icon('查找提问和回答', 'M20.5 20.5 16 16M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0', () => openTools('查找'));
  const outlineButton = button('章节', () => openChapters(previewIndex));
  previewFooter.append(outlineButton, searchButton);
  readerButton.style.order = '10';
  outlineButton.setAttribute('aria-haspopup', 'dialog');

  function closeTools() {
    if (panel.matches(':popover-open')) panel.hidePopover();
    stopSearch?.();
    body.replaceChildren();
    toolPage = '';
  }

  panel.addEventListener('toggle', () => {
    if (!panel.matches(':popover-open')) closeTools();
  });

  function openTools(name, render = tools.get(name)) {
    if (!render || !questions.length) return;
    hidePreview();
    stopSearch?.();
    toolPage = name;
    tabs.replaceChildren();
    body.replaceChildren();
    panel.dataset.page = name;
    if (name !== '章节') for (const key of tools.keys()) {
      if (reader.open && key !== '设置') continue;
      const tab = button(key, () => openTools(key));
      tab.setAttribute('aria-pressed', String(key === name));
      tabs.append(tab);
    }
    tabs.append(icon('关闭', 'M6 6 18 18M6 18 18 6', closeTools));
    const parent = reader.open && !nativeReader ? reader : shadow;
    if (panel.parentNode !== parent) parent.append(panel);
    panel.scrollTop = body.scrollTop = 0;
    if (!panel.matches(':popover-open')) panel.showPopover();
    render();
    if (!panel.contains(shadow.activeElement)) tabs.querySelector('button')?.focus({preventScroll:true});
  }

  const answerSelector = assistantRole + ',' + richResponse + ',.markdown';

  function answerBlocks(entry, index) {
    const live = findMountedQuestion(entry);
    if (!live?.boundary?.isConnected) return [];
    const range = answerRangeFor(live, index);
    const pair = live.boundary.closest(turnBoundary);
    const scope = live.turn ?? (pair?.querySelector(assistantRole) ? pair : range.commonAncestorContainer);
    const candidates = scope.querySelectorAll(answerSelector);
    const blocks = [];
    for (const el of candidates) {
      if (!range.intersectsNode(el) || live.boundary.contains(el) || el.contains(live.boundary) ||
          el.closest(hiddenContent) || blocks.at(-1)?.contains(el)) continue;
      blocks.push(el);
    }
    return blocks;
  }

  function isLinkIcon(image) {
    const link = image.closest('a');
    return link && image.width <= 32 && image.height <= 32 && link.textContent.trim();
  }

  // 纯图片回答可能没有文字块。只统计当前提问范围内的正文图片。
  function answerImageHint(entry, index, area) {
    let count = 0;
    if (area === readerView) {
      count = readerContent.querySelectorAll(':scope > section img').length;
    } else if (entry.boundary?.isConnected) {
      const range = answerRangeFor(entry, index);
      const scope = entry.turn ?? range.commonAncestorContainer;
      for (const image of scope.getElementsByTagName('img')) {
        if (!range.intersectsNode(image) || image.closest('.sr-only')) continue;
        const inline = image.closest('.markdown,' + richResponse) && !image.closest(readerSkip);
        if ((inline || image.closest(imageButton)) && isDisplayed(image) && !isLinkIcon(image)) count++;
      }
    }
    return count ? '回答含 ' + count + ' 张图片' : '';
  }

  const headingSelector = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  let chapterChoice;

  function currentChapter(headings, area) {
    const container = area || scroller;
    const range = container.scrollHeight - container.clientHeight;
    const top = area ? targetTop(area) + 20 : scrollViewportTop(container) + jumpOffset;
    // 末尾几个标题可能都无法滚到顶端。优先保留刚点的章节，自然滚到底时标记最后一节。
    if (container.scrollTop >= range - 2) {
      const chosen = chapterChoice?.operation === operation && chapterChoice.heading.deref();
      if (chosen && headings.includes(chosen) && targetTop(chosen) >= top - 2) return chosen;
      if (range > 2) return headings.at(-1);
    }
    return headings.findLast(el => targetTop(el) <= top + 10);
  }

  function openChapters(index) {
    const entry = questions[index];
    if (!entry) return;
    const area = reader.open ? readerArea() : null;
    const blocks = area ? [area] : answerBlocks(entry,index);
    const headings = blocks.flatMap(block => [...block.querySelectorAll(headingSelector)])
      .filter(el => !el.closest('.sr-only,pre,code,button,nav,svg,' + hiddenContent) && el.textContent.trim());
    const level = el => Number(el.getAttribute('aria-level') || el.localName[1]) || 2;
    const base = Math.min(...headings.map(level));
    const current = (area || activeIndex === index) && currentChapter(headings, area);
    openTools('章节', () => {
      const heading = part('strong','chapter-title','第 ' + (index + 1) + ' 条提问 · 章节');
      tabs.prepend(heading,part('span','chapter-count',headings.length + ' 节'));
      const summary = part('p','chapter-question',entry.text);
      summary.title = entry.text;
      body.append(summary);
      const list = part('div','chapters');
      let number = 0;
      for (const el of headings) {
        const depth = Math.min(2, level(el) - base);
        const item = button('', () => {
          if (area) {
            closeTools();
            area.scrollTop += targetTop(el) - targetTop(area) - 20;
            area.focus({preventScroll:true});
          } else visit(indexFor(entry),el);
          chapterChoice = {operation, heading:new WeakRef(el)};
        }, 'chapter');
        // 标题已有编号时复用原编号，避免“01 一、”或圆点后再跟数字。
        const title = el.textContent.trim();
        const numbered = /^([一二三四五六七八九十百]{1,4}|\d{1,3})(?:[、．]|\.\s+)\s*(.+)$/u.exec(title);
        if (!depth) {
          number++;
          item.append(part('span','chapter-index',numbered?.[1] ?? String(number).padStart(2,'0')));
        } else if (!numbered) item.append(part('span','chapter-index'));
        item.append(part('span','',!depth && numbered ? numbered[2] : title));
        if (el === current) item.setAttribute('aria-current','location');
        item.dataset.depth = String(depth);
        list.append(item);
      }
      body.append(list);
      if (current) list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
      if (!headings.length) {
        const images = answerImageHint(entry, index, area);
        body.append(part('p','note',images ? images + '，没有可跳转的章节标题。' :
          '暂未找到可跳转的章节标题。'));
        if (!area) body.append(button('打开轻量阅读', () => {
          closeTools();
          void openReader(indexFor(entry));
        }));
      }
    });
  }

  function visit(i, target) {
    closeTools();
    if (!target?.isConnected || !scroller) return jumpToQuestion(i);
    rememberVisit();
    hidePreview();
    operation++;
    alignAnswer(target);
  }

  function alignAnswer(target) {
    scroller.scrollTo({top:scroller.scrollTop + targetTop(target) - scrollViewportTop(scroller) - jumpOffset, behavior:'instant'});
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      target.animate([{backgroundColor:'#f9cc6766'}, {backgroundColor:'transparent'}], 1300);
    }
  }

  function resultItem(label, source, query, choose) {
    const item = button('', choose, 'hit');
    item.append(part('small', '', label));
    const pos = query ? source.toLowerCase().indexOf(query) : -1;
    const start = Math.max(0, pos - 26);
    const end = Math.min(source.length, Math.max(start + 78, pos + query.length + 15));
    if (start) item.append('…');
    if (pos < 0) item.append(source.slice(0, end));
    else item.append(source.slice(start,pos), part('mark','',source.slice(pos,pos+query.length)),
      source.slice(pos+query.length,end));
    if (end < source.length) item.append('…');
    return item;
  }

  // 分离式问答的共同父节点可能是整篇对话。按文档顺序归属正文，每次只扫描一次。
  function groupAnswers(scope) {
    const groups = new Map();
    const mounted = questions.filter(q => q.boundary && scope.contains(q.boundary));
    const before = (a,b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    mounted.sort((a,b) => a.boundary === b.boundary ? 0 : before(a.boundary,b.boundary) ? -1 : 1);
    let i = -1;
    let previous = null;
    for (const el of scope.querySelectorAll(answerSelector)) {
      if (previous?.contains(el)) continue;
      while (i + 1 < mounted.length && before(mounted[i+1].boundary,el)) i++;
      const entry = mounted[i];
      if (!entry || entry.boundary.contains(el) || el.contains(mounted[i+1]?.boundary ?? null) ||
          (entry.turn && !entry.turn.contains(el))) continue;
      if (!groups.has(entry)) groups.set(entry,[]);
      if (el.closest(hiddenContent)) continue;
      groups.get(entry).push(el);
      previous = el;
    }
    return groups;
  }

  // 匹配、摘要和点击复核使用同一份正文规则，避免整块回退时又读到隐藏分支和操作按钮。
  const searchSkip = hiddenContent + ',.sr-only,:is(button,[role="button"]):not([data-file-reference]),script,style,template';
  function matchingAnswerText(element, keyword = '') {
    const raw = element.textContent;
    if ((keyword && !raw.toLowerCase().includes(keyword)) || element.closest(searchSkip)) return '';
    const excluded = element.querySelectorAll(searchSkip);
    if (!excluded.length) return raw;
    // 一次读取两个排除项之间的文本，避免逐个访问代码高亮产生的大量 span。
    const range = document.createRange();
    range.setStart(element, 0);
    let text = '';
    let previous;
    for (const node of excluded) {
      if (previous?.contains(node)) continue;
      range.setEndBefore(node);
      text += range.toString();
      range.setStartAfter(node);
      previous = node;
    }
    range.setEnd(element, element.childNodes.length);
    text += range.toString();
    return text.toLowerCase().includes(keyword) ? text : '';
  }

  function canLoadEarlier() {
    return Boolean(nativeIndex || transcript?.hasAttribute('data-rail-chat-transcript') ||
      questions.some(entry => entry.rowKey));
  }

  // 先检查字符是否按顺序出现。词中间可能有加粗、链接等标记，不能直接按完整原串排除。
  function mayMatchMarkdown(raw, keyword) {
    const lower = raw.toLowerCase();
    let offset = 0;
    for (let i = 0; i < keyword.length; i++) {
      const at = lower.indexOf(keyword[i],offset);
      if (at < 0) return false;
      offset = at + 1;
    }
    return true;
  }

  // 只在查找期间把未显示的 Markdown 转为可见文字。既不创建网页节点也不加载链接。
  function historicalText(raw) {
    if (!markdownInline.test(raw) && !markdownBlock.test(raw) && !raw.includes('](')) return raw;
    const parts = [];
    function read(tokens) {
      for (const token of tokens) {
        if (token.type === 'table') {
          for (const row of [token.header, ...token.rows]) for (const cell of row) read(cell.tokens);
        } else if (token.items) read(token.items);
        else if (token.tokens) read(token.tokens);
        else if (token.type !== 'html' && typeof token.text === 'string') parts.push(token.text);
        if (/^(paragraph|heading|code|br|space|list_item|table)$/.test(token.type)) parts.push('\n');
      }
    }
    markdownLexer ??= createMarkdownLexer();
    try {
      read(markdownLexer(raw,{gfm:true,breaks:true}));
      return parts.join('').trim();
    } catch {
      return raw;
    }
  }

  // 屏幕内的结果和历史命中重新挂载后的落点共用同一套段落匹配规则。
  function* matchingParagraphs(blocks, keyword) {
    for (const block of blocks) {
      if (!block.textContent.toLowerCase().includes(keyword)) continue;
      let found = false;
      for (const target of block.querySelectorAll('p,li,pre,tr,' + headingSelector)) {
        if (target.parentElement.closest('li,pre,tr')) continue;
        const source = matchingAnswerText(target,keyword);
        if (!source) continue;
        found = true;
        yield {target,source};
      }
      if (!found) {
        const source = matchingAnswerText(block,keyword);
        if (source) yield {target:block,source};
      }
    }
  }

  async function visitHistoricalAnswer(entry, keyword) {
    closeTools();
    rememberVisit();
    readerReturn = null;
    const request = ++operation;
    if (!await locateQuestion(entry,request) || request !== operation) return;
    // 提问会先于富文本出现。只在原会话、原提问下复核；超时则留在该提问。
    locating = request;
    try {
      for (let attempt = 0; attempt < 24 && request === operation; attempt++) {
        const index = indexFor(entry);
        if (index < 0 || !scroller || path !== location.pathname) return;
        const blocks = answerBlocks(questions[index],index);
        const match = matchingParagraphs(blocks,keyword).next().value;
        if (match) return alignAnswer(match.target);
        await new Promise(resolve => setTimeout(resolve,125));
      }
    } finally {
      if (locating === request) locating = 0;
    }
  }

  // 未进入时间线的更早消息只能由页面自己补载。限时、分段上翻，不请求会话接口。
  async function loadEarlier(job, onStep) {
    const saved = captureScroll();
    const {container, top, anchor, viewportOffset} = saved;
    const atEnd = container.scrollHeight - container.clientHeight - top <= 2 && top > 0;
    const request = ++operation;
    const current = () => request === operation && container === scroller && container.isConnected &&
      root?.isConnected && path === location.pathname;
    const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
    const started = performance.now();
    let oldest = getId(questions[0]);
    const pending = () => transcript?.matches('[aria-busy=true]') ||
      transcript?.querySelector(':scope > [aria-busy=true],:scope > [role=progressbar]');
    let stableSince = 0;
    let pages = 0;
    locating = request;
    try {
      while (!job.cancelled && current() && performance.now() - started < 30000 && pages < 24) {
        // 没有原生索引的虚拟列表需要逐屏收集可见文字，避免跳过中间的问答。
        const next = nativeIndex ? 0 : Math.max(0,container.scrollTop - Math.ceil(container.clientHeight * .85));
        if (next < container.scrollTop) container.scrollTo({top:next,behavior:'instant'});
        await delay(240);
        if (!current() || job.cancelled) break;
        if (indexTimer) refreshIndex();
        if (!questions.length || !current()) continue;
        const first = getId(questions[0]);
        const changed = first !== oldest;
        if (changed) {
          oldest = first;
          pages++;
        }
        if (changed || next || container.scrollTop > 2 || pending()) {
          stableSince = 0;
          if (changed || !nativeIndex) onStep();
          continue;
        }
        // 页面没有可靠的总页数。只报告最近一次检查的范围，不宣称已取到全部历史。
        stableSince ||= performance.now();
        if (performance.now() - stableSince >= 1600) {
          checkedFirst = first;
          return '已检查到页首';
        }
      }
      return job.cancelled || !current() ? '已停止' : '本次检查已暂停，可继续加载';
    } finally {
      // 停止后不再上翻，给在途的上一页一次更新锚点的机会。
      for (let i = 0; i < 8 && job.cancelled && current() && pending(); i++) await delay(100);
      if (current()) {
        if (indexTimer) refreshIndex();
        if (atEnd) {
          container.scrollTo({top:container.scrollHeight,behavior:'instant'});
          await delay(180);
          if (current()) container.scrollTo({top:container.scrollHeight,behavior:'instant'});
        } else if (anchor && indexFor(anchor) >= 0) await locateQuestion(anchor,request,viewportOffset);
        else container.scrollTo({top,behavior:'instant'});
      }
      if (locating === request) locating = 0;
    }
  }

  function showSearch() {
    const input = part('input');
    input.type = 'search';
    input.placeholder = '搜索提问、回答，或输入 #12';
    input.setAttribute('aria-label', '搜索当前对话');
    const note = part('p','note');
    const results = part('div','hits');
    const coverage = part('div','history-scope');
    const status = part('span');
    status.setAttribute('role','status');
    const load = button('加载更早消息',toggleLoad);
    coverage.append(status,load);
    body.append(input);
    if (canLoadEarlier()) body.append(coverage);
    body.append(note,results);
    const scope = transcript || root;
    const more = button('显示更多', () => appendPage(shown + 60));
    let selected = 0, shown = 0, inputTimer = 0, refreshTimer = 0;
    let rows = [], query = '', keyword = '', snapshot = null, groups = null;
    let dirty = false;
    let scan = null, lastCheck = '';
    const projected = new Map();
    const captured = new Map();

    function report() {
      if (!coverage.isConnected) return;
      const count = questions.length + ' 条提问';
      const checked = checkedFirst && checkedFirst === getId(questions[0]);
      const detail = lastCheck || (checked ? '已检查到页首' : '');
      status.textContent = scan ? (scan.cancelled ? '正在返回原位置' : '正在上翻，已识别 ' + count) :
        '已识别 ' + count + (detail ? ' · ' + detail : '');
      load.textContent = scan ? '停止加载' : '加载更早消息';
      load.title = scan ? '停止上翻，回到原位置' : '自动向上翻页，搜索新增问答后回到原位置';
    }

    function toggleLoad() {
      if (scan) {
        scan.cancelled = true;
        report();
        return;
      }
      if (!scroller || !scope.isConnected) return;
      const job = scan = {cancelled:false};
      checkedFirst = null;
      render();
      input.focus({preventScroll:true});
      job.done = loadEarlier(job,render).then(message => {
        lastCheck = checkedFirst ? '' : message;
      }).catch(() => {
        lastCheck = '加载中断，可重试';
      }).finally(() => {
        scan = null;
        if (input.isConnected) render();
      });
    }

    // 只在查找面板打开期间保留分组和匹配结果。流式更新时，在内容稳定后合并刷新。
    const changes = new MutationObserver(records => {
      dirty = true;
      if (records.some(record => record.type !== 'characterData')) groups = null;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (questions !== snapshot || ((keyword || scan) && dirty)) render();
      },350);
    });
    changes.observe(scope,{childList:true, subtree:true, characterData:true, attributes:true,
      attributeFilter:[...roleAttributes,'role','data-testid','hidden','inert','aria-hidden','data-turn-key','data-dil-response']});
    stopSearch = () => {
      if (scan) scan.cancelled = true;
      changes.disconnect();
      clearTimeout(inputTimer);
      clearTimeout(refreshTimer);
      stopSearch = null;
    };

    async function choose(row) {
      if (inputTimer) return render();
      const value = query;
      if (scan) {
        scan.cancelled = true;
        await scan.done;
        if (!input.isConnected || inputTimer || value !== query) return;
      }
      const index = indexFor(row.entry);
      if (index < 0 || !scope.isConnected) return render();
      if (row.history || (row.target && !scope.contains(row.target))) {
        return visitHistoricalAnswer(questions[index],keyword);
      }
      if (row.target && !matchingAnswerText(row.target,keyword)) return render();
      visit(index,row.target);
    }

    function appendPage(limit) {
      more.remove();
      const page = document.createDocumentFragment();
      const end = Math.min(limit, rows.length);
      for (; shown < end; shown++) {
        const row = rows[shown];
        const label = '第 ' + (row.index+1) + ' 条 · ' + (row.history ? '回答 · 历史' : row.target ? '回答' : '提问');
        const source = row.source ?? ((keyword && row.entry.raw) || row.entry.text);
        page.append(resultItem(label,source,keyword,() => choose(row)));
      }
      if (shown < rows.length) page.append(more);
      results.append(page);
    }

    function matchAnswers(entry,index) {
      const blocks = groups.get(entry);
      if (blocks && !blocks.length) return;
      if (blocks?.some(block => block.textContent.trim())) {
        if (keyword) for (const match of matchingParagraphs(blocks,keyword)) rows.push({entry,index,...match});
        // 页面没有提供原文的虚拟列表，在查找面板关闭时释放按屏收集的文本。
        if (coverage.isConnected && !entry.answers && entry.key) {
          const text = blocks.map(block => matchingAnswerText(block)).join('\n');
          captured.set(entry.key,{raw:entry.raw,text});
        }
        return;
      }
      if (!keyword) return;
      const saved = captured.get(entry.key);
      if (entry.answers) {
        for (const raw of entry.answers) {
          if (!projected.has(raw)) {
            if (!mayMatchMarkdown(raw,keyword)) continue;
            projected.set(raw,historicalText(raw));
          }
          const source = projected.get(raw);
          if (source.toLowerCase().includes(keyword)) rows.push({entry,index,source,history:true});
        }
      } else if (!entry.target?.isConnected && saved && saved.raw === entry.raw && saved.text.toLowerCase().includes(keyword)) {
        rows.push({entry,index,source:saved.text,history:true});
      }
    }

    function render() {
      clearTimeout(inputTimer);
      inputTimer = 0;
      if (!input.isConnected || !scope.isConnected) return;
      dirty = false;
      if (snapshot !== questions) groups = null;
      snapshot = questions;
      const value = input.value.trim().toLowerCase();
      const ordinal = /^#(\d+)$/.exec(value);
      const reset = query !== value;
      query = value;
      keyword = ordinal ? '' : query;
      rows = [];
      if (keyword || scan) groups ??= groupAnswers(scope);
      if (ordinal) {
        const index = Number(ordinal[1]) - 1;
        if (snapshot[index]) rows.push({entry:snapshot[index],index});
      }
      if (!ordinal || scan) for (const [index,entry] of snapshot.entries()) {
        if (!ordinal && (!query || (entry.raw || entry.text).toLowerCase().includes(query))) rows.push({entry,index});
        if (keyword || scan) matchAnswers(entry,index);
      }
      const limit = reset ? 60 : Math.max(60,shown);
      results.replaceChildren();
      report();
      note.textContent = rows.length ? rows.length + ' 条 · ↑ ↓ 选择，回车定位' :
        scan ? '正在查找，暂时没有匹配项。' : coverage.isConnected && checkedFirst !== getId(questions[0]) ?
          '没有匹配项。可点「加载更早消息」继续搜索。' : '没有匹配项。';
      if (reset) results.scrollTop = 0;
      shown = 0;
      appendPage(limit);
      selected = reset ? 0 : Math.max(0, Math.min(selected, shown - 1));
      results.children[selected]?.classList.add('selected');
    }
    input.addEventListener('input', () => {
      clearTimeout(inputTimer);
      inputTimer = setTimeout(render, 65);
    });
    input.addEventListener('keydown', event => {
      if (event.isComposing || !['Enter','ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      if (inputTimer) render();
      if (!shown) return;
      const items = results.children;
      if (event.key === 'Enter') return items[selected].click();
      items[selected].classList.remove('selected');
      selected = (selected + (event.key === 'ArrowUp' ? -1 : 1) + shown) % shown;
      items[selected].classList.add('selected');
      items[selected].scrollIntoView({block:'nearest'});
    });
    render();
    input.focus({preventScroll:true});
  }

  // 阅读工具栏只控制当前一轮。切换时保留第一次进入前的主页面锚点。
  const previousRead = button('上一条', () => switchReader(-1));
  const nextRead = button('下一条', () => switchReader(1));
  const original = button('定位原文', goOriginal);
  const refreshRead = button('刷新正文', () => switchReader(0));
  const readOutline = button('章节', () => openChapters(indexFor(readerQuestion)));
  const progress = part('span','read-progress','0%');
  const meter = part('div','meter');
  readerHeader.insertBefore(progress, readerClose);
  readerClose.before(previousRead, nextRead, readOutline, refreshRead, original);
  readerHeader.after(meter);
  readerView.addEventListener('scroll', scheduleProgress, {passive:true});
  const savedReading = new Map();
  const progressResize = new ResizeObserver(scheduleProgress);
  let progressFrame = 0;
  let readingReady = false;

  function readerArea() {
    return nativeReader?.turn ?? readerView;
  }

  function scheduleProgress() {
    if (!progressFrame) progressFrame = requestAnimationFrame(() => {
      progressFrame = 0;
      if (!reader.open) return;
      const area = readerArea();
      const max = area.scrollHeight - area.clientHeight;
      if (chapterChoice && area.scrollTop < max - 2) chapterChoice = null;
      const value = !readingReady ? 0 : max > 0 ? Math.min(100, Math.max(0, Math.round(area.scrollTop * 100 / max))) : 100;
      if (progress.textContent !== value + '%') {
        progress.textContent = value + '%';
        meter.style.transform = 'scaleX(' + value / 100 + ')';
      }
    });
  }

  function readerBar(index) {
    previousRead.disabled = index <= 0;
    nextRead.disabled = index < 0 || index >= questions.length - 1;
    original.disabled = readOutline.disabled = !readingReady;
    refreshRead.hidden = Boolean(nativeReader);
    readerTitle.textContent = '轻量阅读 · 第 ' + (index + 1) + ' 条提问';
    scheduleProgress();
  }

  function rememberReading() {
    progressResize.disconnect();
    if (!readerQuestion || !readingReady) return;
    const area = readerArea();
    if (prefs.resume && (nativeReader || reader.open)) savedReading.set(getId(readerQuestion), area.scrollTop);
    readingReady = false;
  }

  function readyReader(index) {
    readingReady = true;
    const area = readerArea();
    area.scrollTop = savedReading.get(readerQuestion.key || readerQuestion.target) || 0;
    if (nativeReader) {
      area.addEventListener('scroll', scheduleProgress, {passive:true});
      // 阅读区本身是固定高度，迟到的图片和图表只会改变内部正文的高度。
      for (const block of area.querySelectorAll(answerSelector)) progressResize.observe(block);
    } else progressResize.observe(readerContent);
    progressResize.observe(area);
    readerBar(index);
  }

  function switchReader(step) {
    const index = indexFor(readerQuestion) + step;
    if (!reader.open || !questions[index]) return;
    rememberReading();
    const previous = readerArea().scrollTop;
    closeTools();
    closeNativeReader();
    reader.close();
    void openReader(index, true, step ? null : previous);
  }

  function goOriginal() {
    if (!readingReady || !scroller) return;
    const index = indexFor(readerQuestion);
    if (index < 0) return;
    const area = readerArea();
    const line = targetTop(area) + 25;
    const blocks = [...area.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,tr,pre,[data-client-defined-widget]')];
    const anchor = blocks.find(el => el.getBoundingClientRect().bottom > line && el.clientHeight);
    const offset = anchor ? Math.min(0, targetTop(anchor) - line) : 0;
    const live = nativeReader && anchor ? anchor : null;
    const content = anchor?.textContent.trim();
    const entry = questions[index];
    if (readerReturn) {
      const {anchor,top,viewportOffset} = readerReturn;
      visits.unshift({id:getId(anchor),top,offset:viewportOffset});
      if (visits.length > 40) visits.pop();
    } else rememberVisit();
    readerReturn = null;
    reader.close();
    endReader();
    const request = ++operation;
    void (async () => {
      if (!findMountedQuestion(entry)) await locateQuestion(entry, request);
      if (request !== operation || !scroller) return;
      const target = live?.isConnected ? live : content && answerBlocks(entry,index).flatMap(node =>
        [...node.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,tr,pre')]).find(el => el.textContent.trim() === content);
      if (!target) return jumpToQuestion(index);
      scroller.scrollTo({top:scroller.scrollTop + targetTop(target) - scrollViewportTop(scroller) - jumpOffset - offset, behavior:'instant'});
    })();
  }


  // 历史仅属于当前对话，收藏默认在内存中。可选持久化仅写入不透明定位值。
  const prefKey = hostId + ':preferences';
  const pinKey = hostId + ':stars';
  const defaults = { motion:true, blur:true, resume:true, keep:false, size:0, width:0 };
  function readPrefs() {
    const result = {...defaults};
    try {
      const data = JSON.parse(localStorage.getItem(prefKey) || '{}');
      for (const [key, value] of Object.entries(defaults)) {
        if (typeof value === 'boolean' && typeof data[key] === 'boolean') result[key] = data[key];
      }
      if ([15,16,18,20].includes(data.size)) result.size = data.size;
      if ([640,800,960].includes(data.width)) result.width = data.width;
    } catch { /* 浏览器限制存储时保持内存模式。 */ }
    return result;
  }
  const prefs = readPrefs();

  const stars = new Set();
  const visits = [];
  const starButton = icon('收藏提问', 'M12 3 14.8 8.8 21 9.7 16.5 14.2 17.6 20.6 12 17.6 6.4 20.6 7.5 14.2 3 9.7 9.2 8.8Z', () => toggleStar(previewIndex));
  const settingsButton = icon('导航设置', 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0', () => openTools('设置'));
  previewFooter.append(starButton,settingsButton);
  readerClose.before(button('设置', () => openTools('设置')));
  tools.set('收藏', () => showList(false));
  tools.set('历史', () => showList(true));
  tools.set('设置', showSettings);
  const getId = q => q?.key || q?.target;
  const hashed = new Map();
  let pinGeneration = 0;
  let storeFailed = false;

  function savePrefs() {
    try { localStorage.setItem(prefKey, JSON.stringify(prefs)); }
    catch { storeFailed = true; }
  }

  function paintStars() {
    for (const [i,tick] of ticks.entries()) tick.toggleAttribute('data-star',stars.has(getId(questions[i])));
    const active = stars.has(getId(questions[previewIndex]));
    starButton.setAttribute('aria-pressed',String(active));
    starButton.title = active ? '取消收藏' : '收藏提问';
  }

  function readStars() {
    try {
      const ids = JSON.parse(localStorage.getItem(pinKey) || '[]');
      return new Set(Array.isArray(ids) ? ids.filter(id=>typeof id==='string' && /^[0-9a-f]{32}$/.test(id)) : []);
    } catch { storeFailed = true; return new Set(); }
  }

  async function syncStars() {
    if (!prefs.keep || !crypto.subtle) return;
    const generation = ++pinGeneration;
    const encoder = new TextEncoder();
    const scope = path.match(/\/(?:c|share)\/([^/]+)/)?.[1];
    const keys = questions.map(q => q.key).filter(Boolean);
    for (const key of keys) {
      if (hashed.has(key)) continue;
      const raw = await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify([scope,key])));
      if (generation !== pinGeneration) return;
      const digest = [...new Uint8Array(raw,0,16)].map(b=>b.toString(16).padStart(2,'0')).join('');
      hashed.set(key,digest);
    }
    // 另一标签可能在摘要计算期间关闭了持久化。仅写入本页明确改动的收藏。
    if (!readPrefs().keep) return;
    const stored = readStars();
    let dirty = false;
    for (const [key,id] of hashed) {
      if (!changedStars.has(key)) {
        if (stored.has(id)) stars.add(key);
        else stars.delete(key);
      } else if (stars.has(key) && !stored.has(id)) {
        stored.add(id);
        dirty = true;
      } else if (!stars.has(key) && stored.delete(id)) dirty = true;
    }
    if (dirty) {
      try { localStorage.setItem(pinKey,JSON.stringify([...stored].slice(-2000))); }
      catch { storeFailed = true; return; }
    }
    changedStars.clear();
    paintStars();
  }
  const changedStars = new Set();

  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== prefKey && event.key !== pinKey) return;
    const oldKeep = prefs.keep;
    Object.assign(prefs,readPrefs());
    if (prefs.keep !== oldKeep || !prefs.keep) {
      pinGeneration++;
      changedStars.clear();
      hashed.clear();
    }
    if (!prefs.resume) savedReading.clear();
    applyPreferences();
    if (toolPage === '设置') {
      body.replaceChildren();
      showSettings();
    }
    if (prefs.keep) void syncStars();
  });

  function toggleStar(i) {
    const id = getId(questions[i]);
    if (!id) return;
    if (stars.has(id)) stars.delete(id);
    else stars.add(id);
    if (prefs.keep && typeof id === 'string') changedStars.add(id);
    paintStars();
    void syncStars();
  }

  function rememberVisit() {
    if (!scroller || !questions[activeIndex]) return;
    const row = questions[activeIndex];
    const top = scroller.scrollTop;
    if (visits.length && Math.abs(visits[0].top - top) < 5) return;
    visits.unshift({id:getId(row),top,offset:(getGeometry().offsetAt(activeIndex) ?? top) - top});
    if (visits.length > 40) visits.pop();
  }

  function goBack(item) {
    if (!item || !scroller) return;
    closeTools();
    hidePreview();
    const entry = questions.find(q => getId(q) === item.id);
    const request = ++operation;
    visits.splice(0,visits.indexOf(item)+1);
    if (entry) void locateQuestion(entry,request,item.offset);
    else scroller.scrollTo({top:item.top,behavior:'instant'});
  }

  function showList(history) {
    const list = history ? visits : [...stars].map(id=>({id}));
    body.append(part('p','note',history ? '仅记录本页跳转前的位置，点击一条记录返回' :
      '收藏当前对话的提问 · 在预览中点击星标'));
    let count = 0;
    for (const item of list) {
      const index = questions.findIndex(q=>getId(q) === item.id);
      if (index < 0) continue;
      count++;
      const label = '第 ' + (index+1) + ' 条' + (history && count === 1 ? ' · 返回上次位置' : '');
      body.append(resultItem(label, questions[index].text, '', () => {
        if (history) goBack(item);
        else visit(questions.findIndex(q=>getId(q) === item.id));
      }));
    }
    if (!count) body.append(part('p','note', history ? '还没有跳转记录。' : '还没有收藏的提问。'));
  }

  function option(key, label, hint, values) {
    const wrap = part('label','option');
    const text = part('span','',label);
    if (hint) text.append(part('small','',hint));
    const field = part(values ? 'select' : 'input');
    field.name = key;
    if (values) {
      for (const value of values) field.add(new Option(value ? value + ' px' : '跟随原文',value));
      field.value = prefs[key];
    } else {
      field.type = 'checkbox';
      field.checked = prefs[key];
    }
    wrap.append(text,field);
    field.addEventListener('change', () => {
      prefs[key] = values ? Number(field.value) : field.checked;
      savePrefs();
      if (key === 'keep') {
        pinGeneration++;
        changedStars.clear();
        if (prefs.keep) {
          for (const id of stars) if (typeof id === 'string') changedStars.add(id);
          void syncStars();
        } else {
          hashed.clear();
          try { localStorage.removeItem(pinKey); } catch { storeFailed = true; }
        }
      }
      if (key === 'resume' && !prefs.resume) savedReading.clear();
      applyPreferences();
      if (storeFailed) body.append(part('p','note','浏览器限制了本地存储，设置可能无法保留。'));
    });
    body.append(wrap);
  }

  function showSettings() {
    if (!reader.open) {
      body.append(part('strong','section-title','ChatGPT 页面优化'));
      option('motion','减少等待动画','缩短问答淡入和工具栏过渡，取消对话区的平滑滚动样式');
      option('blur','简化背景模糊','减轻滚动时顶栏和输入区的背景合成负担');
    }
    body.append(part('strong','section-title','轻量阅读'));
    option('size','正文字号','', [0,15,16,18,20]);
    option('width','阅读宽度','', [0,640,800,960]);
    option('resume','继续上次阅读','在当前对话中记住每条回答的滚动位置');
    if (!reader.open) {
      body.append(part('strong','section-title','本机收藏'));
      option('keep','刷新后保留收藏','只保存定位标识的哈希值。关闭后清除本机所有持久收藏，当前页仍保留。');
    }
  }

  function applyPreferences() {
    applyPageOptions();
    readerContent.style.maxWidth = prefs.width ? 'min(100% - 40px,' + prefs.width + 'px)' : '';
    readerContent.style.fontSize = prefs.size ? prefs.size + 'px' : readerContent.dataset.baseSize || '';
    sizeReader();
  }


  // 只在对话页挂载独立样式表。关闭或离开会话时直接撤销，不改站点的内联样式。
  const motionSheet = new CSSStyleSheet();
  const blurSheet = new CSSStyleSheet();
  const overlays = ':is(#page-header, [data-thread-composer-backdrop], #thread-bottom-container, [data-testid="composer-footer"])';
  motionSheet.replaceSync(`
    :is(${threadScroller}, [${conversationAttr}], main) { scroll-behavior: auto !important; }
    :is(${turnBoundary}) :is(.animate-fade-in,.animate-in,.fade-in,[class*="animate-fadeIn"]):not(svg,svg *) {
      animation-duration: 1ms !important; animation-delay: 0s !important;
    }
    :is(${turnBoundary}) :is([role="toolbar"],button) { transition-duration: 0s !important; }
  `);
  blurSheet.replaceSync(`
    ${overlays}, ${overlays} [class*="backdrop-blur"], ${overlays}::before, ${overlays}::after {
      backdrop-filter: none !important;
    }
  `);

  function applyPageOptions() {
    const styles = document.adoptedStyleSheets;
    const active = Boolean(root && scroller);
    for (const [sheet, use] of [[motionSheet,prefs.motion], [blurSheet,prefs.blur]]) {
      const i = styles.indexOf(sheet);
      if (active && use && i < 0) styles.push(sheet);
      else if ((!active || !use) && i >= 0) styles.splice(i,1);
    }
  }

  // 当前 ChatGPT 时间线把完整轮次和坐标留在列表状态中，只挂载视口附近的正文。
  // 字段对不上时退回 DOM 索引，不改页面自己的状态。
  function readNativeIndex() {
    const turn = transcript?.querySelector(virtualTurn);
    if (!turn) return null;
    const fiberKey = Object.keys(turn).find(key => key.startsWith('__reactFiber$'));
    if (!fiberKey) return null;

    let rows = null;
    let layout = null;
    for (let fiber = turn[fiberKey], depth = 0; fiber && depth < 14; fiber = fiber.return, depth++) {
      for (let hook = fiber.memoizedState, index = 0; hook && index < 72 &&
          typeof hook === 'object' && 'memoizedState' in hook; hook = hook.next, index++) {
        const value = hook.memoizedState?.current ?? hook.memoizedState;
        if (!rows && Array.isArray(value) && value.length && value.every(row =>
          typeof row?.rowKey === 'string' && Array.isArray(row.turn?.items))) {
          rows = value;
        }
        if (!layout && value?.turnIndexByKey instanceof Map && value.turnIndexByKey.has(turn.dataset.turnKey) &&
            Array.isArray(value.topOffsetsPx) && Array.isArray(value.heightsPx) &&
            value.topOffsetsPx.length === value.heightsPx.length) {
          layout = value;
        }
        if (rows && layout && rows.every(row => layout.turnIndexByKey.has(row.rowKey))) return { rows, layout };
      }
    }
    return null;
  }

  // 一条虚拟列表记录可以包含多次追问。首条沿用旧收藏标识，后续提问优先用消息 ID 区分。
  function promptKey(rowKey, ordinal, messageId) {
    if (!rowKey || !ordinal) return rowKey;
    return rowKey + (messageId ? '/message/' + messageId : '/prompt/' + ordinal);
  }

  function collectQuestions(found) {
    // 页面切分支或挂载新轮次时，上一份虚拟列表可能暂时落后于可见提问。
    const fresh = readNativeIndex();
    nativeIndex = fresh && found.every(item => fresh.layout.turnIndexByKey.has(item.rowKey)) ? fresh : null;
    if (nativeIndex) {
      // 气泡和列表不一定同时带有消息 ID。缺失时仅在同一行内按顺序配对。
      const mounted = new Map(found.map(q => [promptKey(q.rowKey,q.ordinal),q]));
      const byMessage = new Map(found.filter(q => q.messageId).map(q => [q.messageId,q]));
      const indexed = [];
      for (const {rowKey, turn} of nativeIndex.rows) {
        let ordinal = 0;
        let entry;
        for (const item of turn.items) {
          if (item.type === 'assistant-message' && entry && !item.hidden && !item.isHidden &&
              !item.isVisuallyHiddenFromConversation && !item.metadata?.is_visually_hidden_from_conversation &&
              (!item.phase || item.phase === 'final_answer' || item.phase === 'final')) {
            entry.references = item.contentReferences;
            // 只引用当前分支的最终答复，不索引工具、推理、引用元数据或其他对话。
            const text = typeof item.content === 'string' ? item.content : item.message;
            if (typeof text === 'string' && text) (entry.answers ??= []).push(text);
          }
          if (item.type !== 'user-message') continue;
          const candidate = byMessage.get(item.messageId) ?? mounted.get(promptKey(rowKey, ordinal));
          const live = candidate?.rowKey === rowKey &&
            (!item.messageId || !candidate.messageId || candidate.messageId === item.messageId) ? candidate : null;
          if (live) mounted.delete(promptKey(rowKey, live.ordinal));
          const messageId = item.messageId || live?.messageId;
          const raw = typeof item.message === 'string' ? item.message : live?.raw || '';
          entry = {
            key: promptKey(rowKey, ordinal, messageId), rowKey, ordinal, messageId,
            target: live?.target ?? null,
            boundary: live?.boundary ?? null,
            turn: live?.turn ?? null,
            text: summarize(raw) || live?.text || '图片或附件',
            raw,
          };
          indexed.push(entry);
          ordinal++;
        }
      }
      if (!mounted.size) return indexed;
      nativeIndex = null;
    }

    if (!transcript?.hasAttribute('data-rail-chat-transcript') || found.some(q => !q.key)) return found;
    const container = findScroller(root);
    if (!container) return found;
    const offset = container.scrollTop - scrollViewportTop(container);
    for (const question of knownQuestions.values()) {
      question.target = null;
      question.boundary = null;
      question.turn = null;
    }
    for (const question of found) {
      if (!question.key) continue;
      knownQuestions.set(question.key, { ...question, offset: offset + targetTop(question.target) });
    }
    return [...knownQuestions.values()].sort((a, b) => a.offset - b.offset);
  }

  function cancelJump() {
    if (reader.open || !locating) return;
    operation++;
    readerReturn = null;
  }

  let markdownLexer;
  const markdownBlock = /(?:^|\n)[ \t]{0,3}(?:#{1,6}[ \t]+|(?:`{3,}|~{3,})|(?:[-+*]|\d+[.)])[ \t]+|>[ \t]*|\|[^\n]+\||[-=]{3,}[ \t]*(?:\n|$))/;
  const markdownInline = /(?:\*[^*\n]+\*|\*\*[^*\n]+\*\*|\b_[^_\n]+_\b|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]+\](?:\([^)\n]+\)|\[[^\]\n]*\]))/;

  function readableLink(element, href) {
    try {
      const url = new URL(href, location.href);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
      element.href = url.href;
      element.target = '_blank';
      element.rel = 'noopener noreferrer';
    } catch {
      // 无法解析的地址保留原有文字。
    }
  }

  function tableContainer(parent) {
    const wrapper = document.createElement('div');
    wrapper.className = 'reader-table';
    const table = document.createElement('table');
    wrapper.append(table);
    parent.append(wrapper);
    return table;
  }

  function appendTextCode(parent, text) {
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = text;
    pre.append(code);
    parent.append(pre);
    return code;
  }

  function renderMarkdown(parent, text) {
    markdownLexer ??= createMarkdownLexer();
    appendMarkdownTokens(parent, markdownLexer(text, { gfm: true, breaks: true }));
  }

  function appendMarkdownTokens(parent, tokens) {
    const inlineTags = { strong: 'strong', em: 'em', del: 'del', paragraph: 'p', blockquote: 'blockquote' };
    for (const token of tokens) {
      if (token.type === 'space' || token.type === 'def') continue;
      if (token.type === 'code') {
        appendTextCode(parent, token.text);
        continue;
      }
      if (token.type === 'table') {
        const table = tableContainer(parent);
        const head = table.createTHead().insertRow();
        const body = table.createTBody();
        for (const cells of [token.header, ...token.rows]) {
          const row = cells === token.header ? head : body.insertRow();
          cells.forEach((cell, index) => {
            const element = document.createElement(row === head ? 'th' : 'td');
            element.style.textAlign = token.align[index] ?? '';
            appendMarkdownTokens(element, cell.tokens);
            row.append(element);
          });
        }
        continue;
      }
      if (token.type === 'list') {
        const list = document.createElement(token.ordered ? 'ol' : 'ul');
        if (token.ordered && token.start !== 1) list.start = token.start;
        for (const item of token.items) {
          const li = document.createElement('li');
          if (item.task) li.append(item.checked ? '☑ ' : '☐ ');
          appendMarkdownTokens(li, item.tokens);
          list.append(li);
        }
        parent.append(list);
        continue;
      }
      if (token.type === 'link' || token.type === 'image') {
        const link = document.createElement('a');
        readableLink(link, token.href);
        if (token.type === 'image') link.textContent = token.text || '图片';
        else appendMarkdownTokens(link, token.tokens);
        parent.append(link);
        continue;
      }
      const tag = token.type === 'heading' ? `h${token.depth}` :
        token.type === 'codespan' ? 'code' : /^(br|hr)$/.test(token.type) ? token.type : inlineTags[token.type];
      const container = tag ? document.createElement(tag) : parent;
      if (token.tokens) appendMarkdownTokens(container, token.tokens);
      else if (typeof token.text === 'string') container.append(token.text);
      if (tag) parent.append(container);
    }
  }

  // 只复制排版所需的 MathML，避免重复显示 KaTeX 的可视层和辅助阅读层。
  const mathTags = new Set((
    'math semantics mrow mi mn mo ms mtext mspace mfrac msqrt mroot msup msub msubsup ' +
    'mover munder munderover mmultiscripts mprescripts none mtable mtr mtd mstyle ' +
    'mphantom mpadded menclose mfenced'
  ).split(' '));
  function copyMath(node) {
    const copy = document.createElementNS('http://www.w3.org/1998/Math/MathML', node.localName);
    for (const attr of node.attributes) {
      if (/^(display|displaystyle|mathvariant|stretchy|fence|separator|accent|accentunder|largeop|movablelimits|linethickness|columnalign|rowalign|lspace|rspace|width|height|depth|scriptlevel)$/.test(attr.name)) {
        copy.setAttribute(attr.name, attr.value);
      }
    }
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) copy.append(child.cloneNode());
      else if (mathTags.has(child.localName)) copy.append(copyMath(child));
    }
    return copy;
  }

  function appendFormula(node, parent, range) {
    const math = node.matches('math') ? node : node.querySelector('math');
    const display = node.closest('.katex-display') || math?.getAttribute('display') === 'block';
    const box = document.createElement('span');
    if (display) box.className = 'math-block';
    if (math?.querySelector('mi,mn,mo,mtext,ms')) {
      const copy = copyMath(math);
      if (display) copy.setAttribute('display', 'block');
      box.append(copy);
    } else if (node.querySelector('sup,sub')) {
      for (const child of node.childNodes) {
        if (child.localName !== 'annotation') copyReadingContent(child, box, range);
      }
    } else {
      box.textContent = node.querySelector('annotation')?.textContent || node.textContent;
    }
    parent.append(box);
  }

  // 仅迁移排版属性。定位、事件处理器和网页控件不进入阅读窗口。
  function copyTypography(node, copy) {
    const style = getComputedStyle(node);
    // 网页常用 display:contents 或 inline-flex 包裹引用。让它们留在句中。
    if (node.matches('span,div,a')) {
      if (style.display === 'contents' || style.display === 'inline') copy.style.display = style.display;
      else if (style.display.startsWith('inline-')) copy.style.display = 'inline-block';
      else if (style.display === 'block' && !node.closest('a')) copy.style.display = 'block';
      if (node.localName === 'div' && node.closest('a')) copy.style.display = 'inline';
    }
    if (node.matches('span') && !node.matches('[data-d-default-strong]')) {
      copy.style.fontWeight = style.fontWeight;
      copy.style.fontStyle = style.fontStyle;
      copy.style.textDecorationLine = style.textDecorationLine;
      copy.style.color = style.color;
    }
    if (node.matches('p,li,th,td,h1,h2,h3,h4,h5,h6,blockquote')) {
      for (const key of ['fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'marginBlockStart', 'marginBlockEnd']) {
        copy.style[key] = style[key];
      }
    }
    if (node.matches('td,th')) {
      copy.style.paddingBlock = style.paddingBlock;
      copy.style.paddingInline = style.paddingInline;
    }
    if (node.matches('ul,ol,li') && style.listStyleType !== 'none') copy.style.listStyleType = style.listStyleType;
    if (node.matches('pre')) {
      copy.style.color = style.color;
      if (style.backgroundColor !== 'rgba(0, 0, 0, 0)') copy.style.backgroundColor = style.backgroundColor;
    }
    if (node.matches('div,p,span,pre,code') && /^(pre|pre-wrap|pre-line|break-spaces)$/.test(style.whiteSpace)) {
      copy.style.whiteSpace = style.whiteSpace;
    }
  }

  // 虚拟代码窗只挂载一部分行。仅在可见内容与完整源文一致时复用语法着色。
  function appendCodeWidget(node, parent, source) {
    const original = node.querySelector('[data-code-block-source] code, pre code');
    const content = node.querySelector('.cm-content');
    const view = content?.cmTile?.root?.view ?? content?.cmView?.view;
    const lines = [...(content?.querySelectorAll('.cm-line') ?? [])];
    const visible = lines.map(line => line.textContent).join('\n');
    const raw = source || view?.state?.doc?.toString() || original?.textContent || visible;
    if (!raw) return false;
    const code = appendTextCode(parent, '');
    function tokens(node) {
      if (node.nodeType === Node.TEXT_NODE) code.append(node.cloneNode());
      else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(readerSkip)) {
        const span = document.createElement('span');
        const style = getComputedStyle(node);
        span.style.color = style.color;
        span.style.fontStyle = style.fontStyle;
        span.style.fontWeight = style.fontWeight;
        span.textContent = node.textContent;
        code.append(span);
      }
    }
    if (visible === raw) {
      lines.forEach((line, index) => {
        if (index) code.append('\n');
        line.childNodes.forEach(tokens);
      });
    } else if (original?.textContent === raw) {
      original.childNodes.forEach(tokens);
    }
    if (code.textContent !== raw) code.textContent = raw;
    return true;
  }

  // 部分新回答把 Markdown 原文和已经排版的行内元素放在同一段。
  // 解析时用占位符保护这些节点，成功后只在文本中放回已过滤的副本。
  function renderUnformatted(node, parent, range) {
    if (node.closest('pre,code,.markdown,.prose') || node.contains(range.startContainer) ||
        node.contains(range.endContainer)) return false;
    const inline = [];
    let raw = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) raw += child.textContent;
      else if (child.localName === 'br') raw += '\n';
      else if (child.localName === 'span' && !child.attributes.length && !child.childElementCount) raw += child.textContent;
      else if (child.matches?.('em,b,strong,i,code,a,sub,sup,del,span[data-d-default-strong]')) {
        raw += `\uE000${inline.length}\uE001`;
        inline.push(child);
      } else return false;
    }
    if (!markdownBlock.test(raw) && !markdownInline.test(raw)) return false;
    if (!inline.length) {
      renderMarkdown(parent, raw);
      return true;
    }
    if (node.textContent.includes('\uE000')) return false;
    const fragment = document.createDocumentFragment();
    renderMarkdown(fragment, raw);
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
    const matches = [];
    while (walker.nextNode()) {
      if (walker.currentNode.data.includes('\uE000')) matches.push(walker.currentNode);
    }
    let count = 0;
    for (const text of matches) {
      const parts = text.data.split(/\uE000(\d+)\uE001/g);
      const restored = document.createDocumentFragment();
      for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 0) restored.append(parts[i]);
        else {
          if (Number(parts[i]) !== count) return false;
          copyReadingContent(inline[count++], restored, range);
        }
      }
      text.replaceWith(restored);
    }
    if (count !== inline.length) return false;
    parent.append(fragment);
    return true;
  }

  // 没有独立轮次时，把网页已画好的 Mermaid 保存为只在本页使用的静态图片。
  // SVG 只经由 img 解码，避免将图中的样式、重复 ID 或事件插入阅读窗口。
  function appendDiagram(node, parent) {
    const label = node.getAttribute('aria-label') || node.querySelector('title')?.textContent || '';
    if (!/mermaid/i.test(label) && !node.matches('[id^="mermaid"],[aria-roledescription="flowchart"]') &&
        !node.closest('[data-client-defined-widget*="mermaid" i],.mermaid')) return false;
    const svg = document.implementation.createHTMLDocument('').importNode(node, true);
    svg.querySelectorAll('script,iframe,object,embed,link,form,animate,animateTransform,set').forEach(el => el.remove());
    for (const el of [svg, ...svg.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        if (/^(?:on|src)/i.test(attr.localName) || (attr.localName === 'href' && !attr.value.startsWith('#'))) {
          el.removeAttributeNode(attr);
        }
      }
    }
    const img = document.createElement('img');
    img.alt = label || 'Mermaid 图表';
    const { width, height } = node.getBoundingClientRect();
    if (width && height) {
      svg.setAttribute('width', width);
      svg.setAttribute('height', height);
      img.width = Math.round(width);
    }
    img.style.marginInline = 'auto';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    parent.append(img);
    return true;
  }

  function copyReadingContent(node, parent, range, codeSources = null) {
    if (!range.intersectsNode(node)) return;
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(node.cloneNode());
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.style?.display === 'none') return;
    if (node.matches(readerSkip)) {
      // 消息缩略图和生成图片使用不同的预览按钮。只取预览图，跳过编辑、分享等控件。
      if (node.matches(imageButton)) {
        for (const image of node.querySelectorAll('img')) {
          if (!image.closest('.sr-only') && isDisplayed(image)) copyReadingContent(image, parent, range);
        }
      } else if (node.matches('[data-file-reference]')) parent.append(matchingAnswerText(node));
      return;
    }

    if ((node.matches(codeWidget) || node.matches('.cm-editor')) && appendCodeWidget(node, parent, codeSources?.get(node))) return;
    if (node.matches('.katex,math')) {
      appendFormula(node, parent, range);
      return;
    }

    if (node.localName === 'img' && node.complete && node.naturalWidth &&
        /^(?:https:|blob:|data:image\/)/i.test(node.currentSrc)) {
      if (isLinkIcon(node)) return;
      const img = document.createElement('img');
      img.alt = node.alt;
      if (node.closest(imageButton) && node.width) img.width = node.width;
      if (node.closest(generatedPreview)) img.className = 'generated-image';
      if (node.referrerPolicy) img.referrerPolicy = node.referrerPolicy;
      img.src = node.currentSrc;
      parent.append(img);
      return;
    }
    if (node.localName === 'svg' && appendDiagram(node, parent)) return;
    if (node.localName === 'img' || node.localName === 'svg') {
      const name = node.getAttribute('alt') || node.getAttribute('aria-label') || node.querySelector('title')?.textContent;
      if (name) parent.append(`[${name}]`);
      else if (node.localName === 'img') parent.append('[图片]');
      return;
    }

    const tag = node.matches('span[data-d-default-strong]') ? 'strong' : node.localName;
    if ((tag === 'div' || tag === 'p') && renderUnformatted(node, parent, range)) return;
    const flatten = !readableTags.has(tag);
    const copy = tag === 'table' ? tableContainer(parent) : flatten ? parent : document.createElement(tag);
    if (!flatten) copyTypography(node, copy);
    if (tag === 'a' && node.hasAttribute('href')) readableLink(copy, node.getAttribute('href'));
    for (const name of ['open', 'rowspan', 'colspan', 'start', 'reversed', 'scope', 'dir', 'lang']) {
      if (!flatten && node.hasAttribute(name)) copy.setAttribute(name, node.getAttribute(name));
    }
    if (!flatten && tag !== 'table') parent.append(copy);
    for (const child of node.childNodes) copyReadingContent(child, copy, range, codeSources);
  }

  function findMountedQuestion(question) {
    if (question.target?.isConnected && root?.contains(question.target)) return question;
    if (!question.rowKey || !transcript?.isConnected) return null;
    const turn = transcript.querySelector(`[data-turn-key="${CSS.escape(question.rowKey)}"]`);
    if (!turn) return null;
    const live = readQuestions(turn).find(entry => question.messageId && entry.messageId ?
      entry.messageId === question.messageId : entry.ordinal === question.ordinal);
    return live ? { ...question, ...live, key:question.key } : null;
  }

  function indexFor(question) {
    const id = getId(question);
    return id ? questions.findIndex(entry => getId(entry) === id) : -1;
  }

  async function locateQuestion(question, request, viewportOffset = jumpOffset) {
    const container = scroller;
    if (!container) return findMountedQuestion(question);
    let aligned = false;
    locating = request;
    try {
      for (let attempt = 0; attempt < 36; attempt++) {
        if (request !== operation || container !== scroller) return null;
        const live = findMountedQuestion(question);
        const currentTop = container.scrollTop;
        const offset = live ? currentTop + targetTop(live.target) - scrollViewportTop(container) :
          getGeometry().offsetAt(indexFor(question));
        if (!Number.isFinite(offset)) return live;
        const wanted = Math.max(0, offset - viewportOffset);
        const limit = Math.max(0, container.scrollHeight - container.clientHeight);
        const top = Math.min(wanted, limit);
        // 正文暂用占位高度时会夹住 scrollTop。等实际高度更新后再贴齐提问。
        if (Math.abs(currentTop - top) > 2) {
          container.scrollTo({ top, behavior: 'instant' });
          aligned = false;
        } else if (live && (wanted <= limit + 2 || attempt >= 8)) {
          if (aligned) return live;
          aligned = true;
        }
        // 已渲染的目标用连续帧确认，虚拟列表仍等待挂载和高度修正。
        if (live && attempt < 3 && wanted <= limit + 2 && !document.hidden) {
          await new Promise(requestAnimationFrame);
        } else await new Promise(resolve => window.setTimeout(resolve, 125));
      }
      return request === operation ? findMountedQuestion(question) : null;
    } finally {
      if (locating === request) locating = 0;
      scheduleScroll();
    }
  }

  function captureScroll() {
    const top = scroller.scrollTop;
    const viewportTop = scrollViewportTop(scroller);
    let anchor = null;
    let viewportOffset = 0;
    for (const question of questions) {
      if (!question.target?.isConnected) continue;
      const offset = targetTop(question.target) - viewportTop;
      if (anchor && offset > jumpOffset + 45) break;
      anchor = question;
      viewportOffset = offset;
    }
    return { container: scroller, top, anchor, viewportOffset };
  }

  async function restoreReaderScroll(request) {
    const saved = readerReturn;
    if (saved?.container.isConnected && saved.container === scroller && request === operation) {
      if (saved.anchor) await locateQuestion(saved.anchor, request, saved.viewportOffset);
      else saved.container.scrollTo({ top: saved.top, behavior: 'instant' });
    }
    if (request === operation && readerReturn === saved) readerReturn = null;
  }

  function answerRangeFor(question, index) {
    const following = questions[index + 1];
    // 刚跳到未挂载的追问时，索引可能还没来得及更新下一条的 DOM 引用。
    const next = question.turn && following?.rowKey === question.rowKey ?
      findMountedQuestion(following)?.boundary : following?.boundary;
    const range = document.createRange();
    range.setStartAfter(question.boundary);
    if (following && question.turn && !question.turn.contains(next) && (nativeIndex || !next?.isConnected)) {
      range.setEnd(question.turn, question.turn.childNodes.length);
    } else if (next?.isConnected && root.contains(next)) range.setEndBefore(next);
    else range.setEnd(root, root.childNodes.length);
    return range;
  }

  // 虚拟列表可能先插入画廊，随后才给预览图分配 blob 地址。只等待本条提问范围内的图片。
  function pendingGallery(range) {
    for (const gallery of range.commonAncestorContainer.querySelectorAll(generatedGallery)) {
      if (!range.intersectsNode(gallery) || gallery.closest('.sr-only') || !isDisplayed(gallery)) continue;
      const buttons = gallery.querySelectorAll(generatedPreview);
      if (!buttons.length) return true;
      for (const button of buttons) {
        if (button.closest('.sr-only') || !isDisplayed(button)) continue;
        const images = button.querySelectorAll('img');
        if (!images.length || [...images].some(image => isDisplayed(image) && (!image.complete || !image.naturalWidth))) return true;
      }
    }
    return false;
  }

  async function prepareAnswer(entry, question, request) {
    const refs = entry.references;
    const needsRichBody = Array.isArray(refs) && refs.some(ref => ref.type === 'dil');
    const codes = needsRichBody ? refs.filter(ref => ref.category === 'code_block') : [];

    const attempts = 36;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (request !== operation || !reader.open) return null;
      if (!question.boundary.isConnected) question = findMountedQuestion(entry);
      if (!question?.boundary?.isConnected) return null;
      const range = answerRangeFor(question, indexFor(entry));
      const imagesPending = pendingGallery(range);
      if (imagesPending && attempt + 1 < attempts) {
        await new Promise(resolve => window.setTimeout(resolve, 150));
        continue;
      }
      if (!needsRichBody) return { question, range, imagesPending, native: nativeTurn(question, range) };

      // 富文本轮次先挂载标题和占位，正文和代码控件随后才插入。
      const body = [...range.commonAncestorContainer.querySelectorAll(richResponse)]
        .find(element => range.intersectsNode(element) && element.firstElementChild);
      // 原生正文可自行延迟加载代码或图表，无需等待所有控件都挂载。
      const native = body && nativeTurn(question, range);
      if (native) return { question, range, native };
      const widgets = body?.querySelectorAll(codeWidget);
      if (widgets && widgets.length === codes.length) {
        const codeSources = new Map();
        widgets.forEach((widget, index) => {
          const source = codes[index].data?.content;
          if (typeof source === 'string') codeSources.set(widget, source);
        });
        return { question, range, codeSources, imagesPending };
      }
      await new Promise(resolve => window.setTimeout(resolve, 150));
    }
    return null;
  }

  function readerStatus(text) {
    const status = document.createElement('p');
    status.textContent = text;
    readerContent.replaceChildren(status);
  }

  // 将原始轮次提升到浏览器顶层。节点仍位于原父元素中，样式、引用和图表都保留。
  const nativeSheet = new CSSStyleSheet();
  const readingAttr = 'data-question-outline-reading';
  function nativeTurn(question, range) {
    if (!HTMLElement.prototype.showPopover) return null;
    const answer = [...range.commonAncestorContainer.querySelectorAll(
      `${richResponse},${assistantRole},.markdown,[data-client-defined-widget]`
    )].find(node => range.intersectsNode(node) && !question.boundary.contains(node));
    if (!answer) return null;
    let turn = question.boundary.parentElement;
    while (turn && (!turn.contains(answer) || getComputedStyle(turn).display === 'contents')) {
      turn = turn.parentElement;
    }
    if (!turn || turn === root || turn === scroller || turn === transcript || !root.contains(turn) ||
        turn.hasAttribute('popover') || !turn.clientWidth || turn.querySelector('main,form textarea')) return null;
    if (questions.some(entry => entry.target && entry.target !== question.target && turn.contains(entry.target))) return null;
    if (turn.querySelectorAll(virtualTurn).length > 1 || turn.querySelectorAll(bubble).length > 1) return null;
    return turn;
  }

  function closeNativeReader() {
    if (!nativeReader) return;
    readerResize.disconnect();
    nativeReader.turn.removeEventListener('scroll', scheduleProgress);
    nativeReader.turn.removeEventListener('keydown', readerEscape);
    const { turn, spacer, oldTabIndex, top, container } = nativeReader;
    nativeReader = null;
    if (turn.matches(':popover-open')) turn.hidePopover();
    turn.removeAttribute('popover');
    turn.removeAttribute(readingAttr);
    if (oldTabIndex === null) turn.removeAttribute('tabindex');
    else turn.setAttribute('tabindex', oldTabIndex);
    spacer?.remove();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== nativeSheet);
    readerView.hidden = false;
    if (container?.isConnected && scroller === container && !readerReturn) container.scrollTop = top;
  }

  // 维持原文可用宽度，窗口缩放时从同级占位或父容器重新读尺寸。
  const readerResize = new ResizeObserver(sizeReader);
  function sizeReader() {
    if (!nativeReader) return;
    const { turn, source, initial, limit, gap } = nativeReader;
    const css = nativeSheet.cssRules[0].style;
    const available = source.clientWidth || initial;
    const measured = Math.min(limit, Math.max(1, available - gap));
    const gutter = turn.offsetWidth - turn.clientWidth;
    const header = Math.ceil(readerHeader.getBoundingClientRect().height);
    css.setProperty('--outline-header', header + 'px');
    css.setProperty('--outline-width', (prefs.width || measured) + 'px');
    const text = nativeSheet.cssRules[1].style;
    if (prefs.size) text.setProperty('font-size', prefs.size + 'px', 'important');
    else text.removeProperty('font-size');
    css.setProperty('--outline-gutter', gutter + 'px');
    scheduleProgress();
  }

  function showNativeReader(turn) {
    const bounds = turn.getBoundingClientRect();
    const style = getComputedStyle(turn);
    const width = turn.clientWidth;
    const source = turn.parentElement.clientWidth ? turn.parentElement : scroller;
    const extra = style.boxSizing === 'border-box' ? 0 : parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const initial = source.clientWidth;
    // 正文达到上限后，外侧空白是居中余量，不能当成永久的左右内边距。
    const limit = style.maxWidth.endsWith('px') ? parseFloat(style.maxWidth) + extra :
      initial - width > 60 ? width : Infinity;
    const gap = width >= limit - 1 ? 0 : Math.max(0, initial - width);
    const spacer = /^(absolute|fixed)$/.test(style.position) ? null : document.createElement('div');
    nativeReader = {
      turn, spacer, oldTabIndex: turn.getAttribute('tabindex'), top: scroller.scrollTop, container: scroller,
      source, initial, limit, gap,
    };
    if (spacer) {
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.height = bounds.height + 'px';
      spacer.style.marginBlock = style.marginBlock;
      spacer.style.flexShrink = '0';
    }
    try {
      nativeSheet.replaceSync(`
        [${readingAttr}]:popover-open {
          position: fixed !important;
          inset: var(--outline-header, 54px) 0 0 !important;
          width: 100% !important;
          max-width: none !important;
          min-width: 0 !important;
          height: auto !important;
          min-height: 0 !important;
          max-height: none !important;
          margin: 0 auto !important;
          --outline-space: max(0px, (100% - var(--outline-width, ${width}px) - var(--outline-gutter, 0px)) / 2);
          padding: calc(${style.paddingTop} + 24px) calc(${style.paddingRight} + var(--outline-space))
                   64px calc(${style.paddingLeft} + var(--outline-space)) !important;
          box-sizing: border-box !important;
          border: 0 !important;
          transform: none !important;
          translate: none !important;
          content-visibility: visible !important;
          overflow: auto !important;
          scrollbar-gutter: stable both-edges !important;
          overscroll-behavior: contain !important;
          color: ${style.color} !important;
          background: transparent !important;
          outline: none !important;
        }
        [${readingAttr}]:popover-open :is(p,li,[data-user-message-bubble="true"]) {}
      `);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, nativeSheet];
      // 模态 dialog 会令外部的原轮次失去交互能力，改用普通全屏阅读底板。
      reader.close();
      readerView.hidden = true;
      reader.show();
      hidePreview();
      if (spacer) turn.before(spacer);
      turn.setAttribute(readingAttr, '');
      turn.setAttribute('popover', 'manual');
      turn.tabIndex = -1;
      turn.showPopover();
      turn.addEventListener('keydown', readerEscape);
      // 360 的非浮动滚动条会占用正文宽度。按两侧实际占位补偿，防止改变换行和表格列宽。
      for (const el of [source, readerHeader, turn]) readerResize.observe(el);
      sizeReader();
      turn.scrollTop = 0;
      turn.focus({ preventScroll: true });
      return true;
    } catch {
      closeNativeReader();
      if (!reader.open) reader.showModal();
      return false;
    }
  }

  async function openReader(index, switching = false, scroll = null) {
    const entry = questions[index];
    if (!entry || !root?.isConnected || reader.open) return;
    const request = ++operation;
    const live = findMountedQuestion(entry);
    if (!switching) readerReturn = null;
    if (!live && scroller && !readerReturn) readerReturn = captureScroll();
    readingReady = false;
    readerBar(index);
    readerQuestion = entry;
    hidePreview();
    readerStatus('正在加载这一轮…');
    // 全屏阅读的底板需要盖住站点顶栏，退出后恢复到会话所在的图层。
    if (host.parentElement !== document.documentElement) document.documentElement.append(host);
    host.style.zIndex = '1000';
    reader.showModal();
    readerView.scrollTop = 0;
    readerView.focus({ preventScroll: true });

    const mounted = live ?? await locateQuestion(entry, request);
    const prepared = mounted ? await prepareAnswer(entry, mounted, request) : null;
    if (request !== operation || !reader.open) return;
    if (!prepared) {
      readerStatus('这一轮的正文还没能加载。可以从目录跳到原文后再打开。');
      return;
    }
    const { question, range, codeSources } = prepared;
    const currentIndex = indexFor(entry);
    if (currentIndex < 0) return reader.close();
    if (prepared.native && showNativeReader(prepared.native)) {
      readyReader(currentIndex);
      if (scroll != null) readerArea().scrollTop = scroll;
      return;
    }
    const promptRange = document.createRange();
    promptRange.selectNodeContents(question.target);
    const prompt = document.createElement('div');
    prompt.className = 'question';
    const raw = question.raw ?? question.target.textContent;
    if (raw.trim() && !question.target.querySelector('img,button,a,pre,code,math,.katex,.markdown,.prose,strong,em,table,ul,ol')) {
      renderMarkdown(prompt, raw);
    } else {
      for (const child of question.target.childNodes) copyReadingContent(child, prompt, promptRange);
    }
    if (!prompt.textContent.trim()) prompt.textContent = question.text;

    const answer = document.createElement('section');
    answer.setAttribute('aria-label', '回答');
    const textStyle = getComputedStyle(question.target);
    readerContent.style.fontFamily = textStyle.fontFamily;
    readerContent.dataset.baseSize = textStyle.fontSize;
    applyPreferences();
    for (const child of range.commonAncestorContainer.childNodes) copyReadingContent(child, answer, range, codeSources);
    if (prepared.imagesPending) {
      answer.append(part('p', '', '有图片尚未载入，请稍后点「刷新正文」或「定位原文」查看。'));
    } else if (!answer.textContent.trim() && !answer.querySelector('img,hr')) {
      const status = document.createElement('p');
      status.textContent = '这条提问暂时没有已加载的回答。';
      answer.append(status);
    }
    readerContent.replaceChildren(prompt, answer);
    readyReader(currentIndex);
    if (scroll != null) readerView.scrollTop = scroll;
  }

  function endReader() {
    if (!readerQuestion || reader.open) return;
    rememberReading();
    closeTools();
    closeNativeReader();
    const request = ++operation;
    void restoreReaderScroll(request);
    readerContent.replaceChildren();
    const tick = ticks[indexFor(readerQuestion)];
    readerQuestion = null;
    host.style.removeProperty('z-index');
    if (!host.hidden && root?.isConnected) mountRail();
    restoringFocus = true;
    tick?.focus({ preventScroll: true });
    restoringFocus = false;
    hidePreview();
  }

  function summarize(value) {
    // 时间线有时返回 Markdown 源文。只清理导航摘要，查找和正文保留原内容。
    const text = value.replace(/\s+/gu, ' ').trim().replace(/^(?:you said|你说|您说|你說|您說)\s*[:：]\s*/iu, '')
      .replace(/\[([^\]]{1,2048})\]\(https?:\/\/[^\s()]{1,2048}\)/giu, '$1')
      .replace(/\*\*([^*]{1,512})\*\*/gu, '$1');
    let count = 0;
    let end = 0;
    for (const character of text) {
      if (count === 180) return `${text.slice(0, end)}…`;
      count++;
      end += character.length;
    }
    return text;
  }

  function readQuestions(scope = root) {
    const entries = new Map();
    const ordinals = new Map();
    for (const node of scope.querySelectorAll(marker)) {
      // 外层角色标记经常已经收录了同一个气泡。
      if (entries.has(node)) continue;
      const label = node.matches(speakerLabel);
      if (label && !speakerText.test(node.textContent.trim())) continue;
      if (node.closest(assistantRole)) continue;
      const owner = node.closest(`[${conversationAttr}]`);
      if (owner && owner !== transcript) continue;

      const role = node.closest(userRole);
      const outerRole = role?.parentElement?.closest(userRole) ?? role;
      const labelContainer = label ? node.closest('article,[role="article"]') ?? node.parentElement : null;
      const turn = node.closest(turnBoundary) ?? outerRole ?? labelContainer ?? node;
      if (turn === root || !root.contains(turn) || turn.closest(hiddenContent)) continue;

      const unit = role ?? (node.matches(bubble) ? node : turn);
      const message = unit.matches(bubble) ? unit : (
        unit.querySelector(bubble) ?? outerRole ?? turn.querySelector(userRole) ?? turn
      );
      if (entries.has(message) || message.closest(hiddenContent)) continue;
      const content = message.querySelector('[data-message-content],.whitespace-pre-wrap') ?? message;
      const raw = content.textContent.trim();
      const text = summarize(raw);
      if (!text && !turn.querySelector('img,[data-testid*="attachment"],a[download]')) continue;
      const boundary = outerRole?.contains(message) ? outerRole : message;
      const row = message.closest(virtualTurn);
      const rowKey = row?.dataset.turnKey;
      const messageId = boundary.dataset.acceptedPromptId || boundary.dataset.messageId || boundary.dataset.chatgptSearchMessageIds;
      const ordinal = ordinals.get(row || turn) || 0;
      ordinals.set(row || turn, ordinal + 1);
      const key = rowKey ? promptKey(rowKey, ordinal, messageId) : messageId ||
        promptKey(turn.getAttribute('data-turn-id') ?? turn.getAttribute('data-testid'), ordinal);
      entries.set(message, { key, rowKey, ordinal, messageId, target: message, boundary, turn: row, raw, text: text || '图片或附件' });
    }
    return [...entries.values()];
  }

  function findScroller(anchor) {
    const native = anchor.closest(threadScroller);
    let fallback = null;
    // 首次发问时，时间线标记可能只是 display:contents 的占位节点。
    for (let element = native ?? anchor; element && element !== document.body; element = element.parentElement) {
      if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY) || !element.clientHeight) continue;
      if (element.scrollHeight > element.clientHeight) return element;
      fallback ??= element;
    }
    return fallback ?? document.scrollingElement;
  }

  function scrollViewportTop(container) {
    return container === document.scrollingElement ? 0 : container.getBoundingClientRect().top + container.clientTop;
  }

  function targetTop(target) {
    const bounds = target.getBoundingClientRect();
    if (bounds.width || bounds.height) return bounds.top;
    const contents = document.createRange();
    contents.selectNodeContents(target);
    return contents.getBoundingClientRect().top;
  }

  function revealTick(index) {
    const tick = ticks[index];
    if (!tick || host.hidden || previewIndex >= 0 || controls.matches(':hover') || rail.querySelector(':focus-visible')) return;
    const height = rail.clientHeight;
    const y = tick.offsetTop;
    if (y < rail.scrollTop || y + tick.offsetHeight > rail.scrollTop + height) {
      rail.scrollTop = y - (height - tick.offsetHeight) / 2;
    }
  }

  function currentQuestion(top, positions) {
    if (positions.range > 0 && top >= positions.range - 2) return ticks.length - 1;
    const readingTop = top + Math.min(jumpOffset + 45, positions.viewport * .4);
    // 连续滚动或流式输出通常没有跨过提问，只需要检查当前区间的边界。
    if (activeIndex >= 0 && (activeIndex === 0 || positions.offsetAt(activeIndex) <= readingTop) &&
        (activeIndex + 1 === ticks.length || positions.offsetAt(activeIndex + 1) > readingTop)) return activeIndex;
    let lower = 0;
    let upper = questions.length;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (positions.offsetAt(middle) <= readingTop) lower = middle + 1;
      else upper = middle;
    }
    return Math.max(0, lower - 1);
  }

  function getGeometry() {
    // display:contents 没有可供观察的自身尺寸，滚动范围也要参与缓存校验。
    const viewport = scroller.clientHeight;
    const range = Math.max(0, scroller.scrollHeight - viewport);
    if (!geometry || geometry.range !== range || geometry.viewport !== viewport) {
      geometry = readGeometry(viewport, range);
    }
    return geometry;
  }

  function updatePosition() {
    scrollFrame = 0;
    if (!scroller || !ticks.length || !root?.isConnected) return;
    const positions = getGeometry();
    const top = scroller.scrollTop;
    if (chapterChoice && !reader.open && top < positions.range - 2) chapterChoice = null;
    const index = currentQuestion(top, positions);
    if (index !== activeIndex) {
      revealTick(index);
      ticks[activeIndex]?.removeAttribute('aria-current');
      ticks[index]?.setAttribute('aria-current', 'location');
      activeIndex = index;
    }
    if (previewIndex >= 0) {
      const percent = positions.range > 0 ? Math.max(0, Math.min(100, Math.round(100 * top / positions.range))) : 0;
      const label = `${previewIndex + 1} / ${questions.length} · ${percent}%`;
      if (positionLabel.textContent !== label) {
        positionLabel.textContent = label;
        positionLabel.title = `第 ${previewIndex + 1} 条，已索引 ${questions.length} 条，页面滚动进度 ${percent}%`;
      }
    }
  }

  function scheduleScroll() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updatePosition);
  }

  function readGeometry(viewport, range) {
    const entries = questions;
    const offsets = new Map();
    const layout = nativeIndex?.layout;
    let origin;
    const pageTop = node => scroller.scrollTop - scrollViewportTop(scroller) + targetTop(node);
    function offsetAt(index) {
      if (offsets.has(index)) return offsets.get(index);
      const question = entries[index];
      if (!question) return;
      let value;
      if (question.target?.isConnected) value = pageTop(question.target);
      else {
        const top = layout?.topOffsetsPx[layout.turnIndexByKey.get(question.rowKey)];
        if (!Number.isFinite(top)) return question.offset ?? 0;
        if (origin === undefined) {
          // readNativeIndex 已确认第一个挂载轮次属于这份布局。
          const turn = transcript.querySelector(virtualTurn);
          const base = layout.topOffsetsPx[layout.turnIndexByKey.get(turn?.dataset.turnKey)];
          origin = Number.isFinite(base) ? pageTop(turn) - base : 0;
        }
        value = origin + top;
      }
      offsets.set(index, value);
      return value;
    }
    return { viewport, range, offsetAt };
  }

  function scheduleGeometry() {
    geometry = null;
    scheduleScroll();
  }

  function mountRail() {
    // 跳过会改变 fixed 参考系的祖先。360 极速版中不能靠 offsetParent 识别它们。
    let anchor = root;
    for (let el = root.parentElement; el && el !== document.documentElement; el = el.parentElement) {
      const css = getComputedStyle(el);
      if ([css.transform, css.translate, css.rotate, css.scale, css.perspective, css.filter, css.backdropFilter]
        .some(value => value && value !== 'none') || css.contentVisibility === 'auto' ||
        /layout|paint|strict|content/.test(css.contain) ||
        /transform|translate|rotate|scale|perspective|filter|contain/.test(css.willChange)) anchor = el;
    }
    // 紧跟会话容器并使用相同层级，不侵入虚拟列表，也不越过侧栏菜单。
    const layer = getComputedStyle(anchor).zIndex;
    if (host.style.zIndex !== layer) host.style.zIndex = layer;
    if (host.previousElementSibling !== anchor) anchor.after(host);
  }

  // 滚动容器只负责纵向跳转。目录的横坐标由可见对话区和左侧栏共同决定。
  function positionRail() {
    railFrame = 0;
    if (!questions.length || !scroller?.isConnected || !isDisplayed(root)) {
      if (!host.hidden) host.hidden = true;
      return;
    }
    if (!reader.open && !toolPage) mountRail();
    if (layoutDirty) watchLayout();
    const viewport = window.visualViewport;
    const start = viewport?.offsetLeft ?? 0;
    const end = start + (viewport?.width ?? document.documentElement.clientWidth);
    let left = start;
    let right = end;
    for (const pane of new Set([mainPane, scroller])) {
      if (!pane || pane === document.scrollingElement) continue;
      const rect = pane.getBoundingClientRect();
      if (!rect.width) continue;
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
    }
    for (const sidebar of sidebars) {
      if (!sidebar.isConnected || sidebar.closest(hiddenContent)) continue;
      const rect = sidebar.getBoundingClientRect();
      if (rect.left > 24 || rect.right <= left || rect.width >= window.innerWidth * .8 ||
          rect.top > window.innerHeight / 2 || rect.bottom < window.innerHeight / 2) continue;
      if (getComputedStyle(sidebar).visibility === 'visible') left = rect.right;
    }
    // 预览空间不足时让预览换边，不能为它把整条导航挤进侧栏。
    const width = window.innerWidth <= 640 ? 31 : 36;
    if (right - left < width) {
      host.hidden = true;
      return;
    }
    const x = Math.round(left + Math.min(10, (right - left - width) / 2));
    const spaceRight = end - x - width - 14;
    const spaceLeft = x - start - 14;
    const flip = spaceRight < 178 && spaceLeft > spaceRight;
    const side = flip ? 'left' : 'right';
    const space = Math.max(0, Math.floor(flip ? spaceLeft : spaceRight));
    if (preview.dataset.side !== side) preview.dataset.side = side;
    if (host.style.getPropertyValue('--outline-left') !== `${x}px`) host.style.setProperty('--outline-left', `${x}px`);
    if (host.style.getPropertyValue('--preview-space') !== `${space}px`) host.style.setProperty('--preview-space', `${space}px`);
    if (host.hidden) {
      host.hidden = false;
      revealTick(activeIndex);
    }
  }

  function scheduleRail() {
    if (!railFrame) railFrame = requestAnimationFrame(positionRail);
  }

  const layoutChanges = new MutationObserver(records => {
    if (!root?.isConnected || (transcript && !transcript.isConnected)) return scheduleSync();
    if (records.some(record => record.type === 'childList')) layoutDirty = true;
    scheduleRail();
  });
  const layoutResize = new ResizeObserver(scheduleRail);
  function resetLayout() {
    layoutChanges.disconnect();
    layoutResize.disconnect();
    mainPane = null;
    sidebars = [];
    layoutDirty = true;
  }

  function findSidebars() {
    const panels = [...document.querySelectorAll(sidebarSelector)].filter(element =>
      !element.contains(root) && !element.closest(turnBoundary) && !element.parentElement?.closest(sidebarSelector));
    // 有些项目页用普通 div 包住历史列表。只认视口左边缘、有对话链接的高栏。
    const edge = document.elementsFromPoint(4, window.innerHeight / 2);
    for (const element of edge) {
      if (element.contains(root) || element.closest(turnBoundary) || panels.some(panel => panel.contains(element))) continue;
      const rect = element.getBoundingClientRect();
      if (rect.height < window.innerHeight * .6 || rect.width > window.innerWidth * .6) continue;
      if (element.querySelector('a[href*="/c/"]')) panels.push(element);
    }
    return panels;
  }

  function watchLayout() {
    resetLayout();
    mainPane = root.closest(mainSelector);
    sidebars = findSidebars();
    layoutDirty = false;
    const options = { attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'inert', 'data-state'] };
    // 只跟踪外围布局，流式回答的每个文本片段都不需要重新定位。
    for (let element = root.parentElement; element; element = element.parentElement) {
      layoutChanges.observe(element, { ...options, childList: true });
    }
    layoutChanges.observe(root, options);
    for (const element of new Set([mainPane, scroller, ...sidebars])) {
      if (!element) continue;
      if (!element.contains(root)) layoutChanges.observe(element, options);
      layoutResize.observe(element);
    }
  }

  const resize = new ResizeObserver(scheduleGeometry);
  const rowResize = new ResizeObserver(scheduleGeometry);
  let watchRows = false;

  function observeTail() {
    const tail = root && root === scroller ? root.lastElementChild : null;
    if (tail === observedTail) return;
    if (observedTail && observedTail !== transcript) resize.unobserve(observedTail);
    observedTail = tail;
    if (tail && tail !== transcript) resize.observe(tail);
  }

  function bindScroller(element) {
    if (element === scroller) return;
    scroller?.removeEventListener('wheel', cancelJump);
    scrollSource?.removeEventListener('scroll', scheduleScroll);
    scroller = element;
    applyPageOptions();
    scrollSource = element === document.scrollingElement ? window : element;
    element?.addEventListener('wheel', cancelJump, { passive: true });
    scrollSource?.addEventListener('scroll', scheduleScroll, { passive: true });
    resize.disconnect();
    rowResize.disconnect();
    watchRows = false;
    resetLayout();
    observedTail = null;
    geometry = null;
    if (!element) return;
    if (root) resize.observe(root);
    if (transcript && transcript !== root) resize.observe(transcript);
    // 没有独立内容盒子时，图片等异步撑高某一轮也应立即更新高亮。
    watchRows = Boolean(transcript && (transcript === element || getComputedStyle(transcript).display === 'contents'));
    if (watchRows) for (const row of transcript.children) rowResize.observe(row);
    if (element !== root) resize.observe(element);
    observeTail();
  }

  function hidePreview() {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    previewIndex = -1;
    preview.hidden = true;
  }

  function alignPreview() {
    if (preview.hidden || !ticks[previewIndex]) return;
    const rect = ticks[previewIndex].getBoundingClientRect();
    const margin = Math.ceil(preview.offsetHeight / 2) + 8;
    const y = Math.max(margin, Math.min(rect.top + rect.height / 2, window.innerHeight - margin));
    preview.style.setProperty('--preview-center', `${y}px`);
  }

  new ResizeObserver(alignPreview).observe(preview);

  function showPreview(tick) {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    const index = Number(tick.dataset.index);
    if (!questions[index] || previewIndex === index || reader.open || toolPage) return;
    excerpt.textContent = questions[index].text;
    answerHint.textContent = answerImageHint(questions[index], index);
    previewIndex = index;
    const starred = stars.has(getId(questions[index]));
    starButton.setAttribute('aria-pressed',String(starred));
    starButton.title = starred ? '取消收藏' : '收藏提问';
    preview.hidden = false;
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    updatePosition();
    alignPreview();
  }

  function jumpToQuestion(index) {
    const question = questions[index];
    if (!question) return;
    rememberVisit();
    const request = ++operation;
    readerReturn = null;
    hidePreview();
    void locateQuestion(question, request);
  }

  let appendedTurns = null;

  // 只有常规对话末尾新增的独立轮次可以单独读取。虚拟列表和混合变更仍以整页为准。
  function newTurns(records) {
    if (!questions.length || nativeIndex || !transcript || transcript.hasAttribute('data-rail-chat-transcript') ||
        !records.every(r => r.type === 'childList' && r.target === transcript && !r.nextSibling && !r.removedNodes.length)) {
      return null;
    }
    const turns = records.flatMap(r => [...r.addedNodes]).filter(node => node.nodeType === Node.ELEMENT_NODE);
    return turns.length && turns.every(node => node.matches(turnBoundary) && !node.matches(marker) &&
      !node.matches(virtualTurn) && !node.querySelector(virtualTurn)) ? turns : null;
  }

  function refreshIndex(turns = null) {
    window.clearTimeout(indexTimer);
    indexTimer = 0;
    appendedTurns = null;
    const additions = turns && transcript?.isConnected && turns.every(node => node.parentElement === transcript)
      ? turns.flatMap(node => readQuestions(node)) : null;
    const found = additions ? questions.concat(additions) : root?.isConnected ? collectQuestions(readQuestions()) : [];
    const changed = found.length !== questions.length || found.some((question, index) =>
      question.key !== questions[index].key || question.text !== questions[index].text);
    if (!questions.length && found.length) layoutDirty = true;
    const previous = questions;
    questions = found;
    geometry = null;
    if (reader.open && readerQuestion) {
      const selected = indexFor(readerQuestion);
      if (selected < 0) finishReading();
      else readerBar(selected);
    }
    if (!questions.length) host.hidden = true;
    if (changed) {
      if (previewIndex >= 0 && (previous[previewIndex]?.key !== found[previewIndex]?.key ||
          previous[previewIndex]?.text !== found[previewIndex]?.text)) hidePreview();
      const fragment = additions || !previous.length ? document.createDocumentFragment() : null;
      const reusable = fragment ? null : new Map(previous.map((q, i) => [getId(q), ticks[i]]));
      if (!additions) {
        ticks[activeIndex]?.removeAttribute('aria-current');
        activeIndex = -1;
      }
      const updated = (additions || questions).map((question, i) => {
        const index = additions ? previous.length + i : i;
        const tick = reusable?.get(getId(question)) ?? document.createElement('button');
        if (!fragment && tick === rail.children[index] && tick === ticks[index] && previous[index]?.text === question.text) return tick;
        tick.type = 'button';
        tick.className = 'tick';
        tick.dataset.index = String(index);
        tick.setAttribute('aria-label', `第 ${index + 1} 条提问 · ${question.text}`);
        if (fragment) fragment.append(tick);
        else if (rail.children[index] !== tick) rail.insertBefore(tick, rail.children[index] ?? null);
        return tick;
      });
      if (fragment) rail.append(fragment);
      ticks = additions ? ticks.concat(updated) : updated;
      while (rail.children.length > ticks.length) rail.lastElementChild.remove();
      if (!additions || stars.size) paintStars();
      void syncStars();
    }
    const anchor = questions.find(question => question.target)?.target;
    const nextScroller = root ? findScroller(anchor?.closest(turnBoundary) ?? anchor ?? root) : null;
    bindScroller(nextScroller);
    scheduleRail();
    scheduleGeometry();
  }

  const observer = new MutationObserver(records => {
    if (transcript && (!transcript.isConnected || !root.contains(transcript))) return scheduleSync();
    for (const record of records) {
      if (record.target !== transcript) continue;
      if (record.attributeName === conversationAttr) return scheduleSync();
      if (!watchRows || record.type !== 'childList') continue;
      for (const node of record.removedNodes) if (node.nodeType === 1) rowResize.unobserve(node);
      for (const node of record.addedNodes) if (node.nodeType === 1) rowResize.observe(node);
      scheduleGeometry();
    }
    if (records.some(record => record.type === 'childList' && record.target === root)) {
      observeTail();
      scheduleGeometry();
    }
    if (indexTimer && !appendedTurns) return;
    let lastAnswer = null;
    const relevant = records.some(record => {
      const element = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (!element) return false;
      if (record.type === 'attributes') {
        const old = record.oldValue;
        const wasUser = old === 'user' || old === 'user-message' || old?.endsWith(':user') ||
          (record.attributeName === 'data-user-message-bubble' && old === 'true');
        if (wasUser) return true;
      }
      // 一帧内追加多段文本时，复用同一回答容器的判定。
      if (element === lastAnswer) return false;
      if (element.closest(assistantRole)) {
        lastAnswer = element;
        return false;
      }
      if (record.type === 'attributes') return element.matches(marker) || Boolean(element.querySelector(marker));
      if (element.closest(marker)) return true;
      return [...record.addedNodes, ...record.removedNodes].some(node =>
        node.nodeType === Node.ELEMENT_NODE && (node.matches(marker) || node.querySelector(marker)));
    });
    if (!relevant) return;
    appendedTurns = indexTimer ? null : newTurns(records);
    if (!indexTimer) indexTimer = window.setTimeout(() => refreshIndex(appendedTurns), questions.length ? 180 : 0);
  });

  function isDisplayed(element) {
    if (!element?.isConnected || element.closest(hiddenContent)) return false;
    // display:contents 本身没有矩形，但子元素仍然可见。
    while (element && getComputedStyle(element).display === 'contents') element = element.parentElement;
    return Boolean(element?.getClientRects().length && getComputedStyle(element).visibility === 'visible');
  }

  function selectThread(id) {
    const selector = `[${conversationAttr}="${CSS.escape(id)}"]`;
    const body = [...document.querySelectorAll(selector)].find(isDisplayed);
    if (body) return { root: body.closest(threadScroller) ?? body, transcript: body };

    // 路由先变、正文后挂载时，不能把旧对话或后台面板当成新对话。
    const owner = `[${conversationAttr}]`;
    const available = element => isDisplayed(element) && !element.closest(owner) && !element.querySelector(owner);
    const fallback = [...document.querySelectorAll(threadScroller)].find(available) ??
      [...document.querySelectorAll(mainSelector)].find(available);
    return { root: fallback ?? null, transcript: null };
  }

  // 首次进入和站内切换时，正文经常异步挂载。短暂监听容器，识别后立即停止。
  const mountSelector = `[${conversationAttr}],${threadScroller},${mainSelector}`;
  let mountFrame = 0;
  let mountTimeout = 0;
  function scheduleSync() {
    if (mountFrame || document.hidden) return;
    mountFrame = requestAnimationFrame(() => {
      mountFrame = 0;
      syncThread();
    });
  }

  const mounting = new MutationObserver(records => {
    if (mountFrame || document.hidden) return;
    for (const record of records) {
      if (record.type !== 'attributes' && ![...record.addedNodes].some(el =>
        el.nodeType === 1 && (el.matches(mountSelector) || el.querySelector(mountSelector)))) continue;
      scheduleSync();
      break;
    }
  });

  function watchMount(pending) {
    mounting.disconnect();
    clearTimeout(mountTimeout);
    if (!pending) return;
    mounting.observe(document.body,{childList:true, subtree:true, attributes:true, attributeFilter:[conversationAttr]});
    mountTimeout = setTimeout(() => mounting.disconnect(), 15000);
  }

  function syncThread() {
    const pathname = location.pathname;
    if (nativeReader && (!nativeReader.turn.isConnected || !nativeReader.turn.matches(':popover-open'))) {
      reader.close();
      endReader();
    }
    const conversation = pathname.match(/\/(?:c|share)\/([^/]+)/)?.[1];
    const current = conversation && path === pathname && transcript?.getAttribute(conversationAttr) === conversation &&
      isDisplayed(transcript) && (transcript.closest(threadScroller) ?? transcript) === root;
    const { root: nextRoot, transcript: nextTranscript } = current ? { root, transcript } :
      conversation ? selectThread(conversation) : { root: null, transcript: null };
    if (path === pathname && root === nextRoot && transcript === nextTranscript) {
      if (root) {
        if (sidebars.some(element => !element.isConnected) || mainPane !== root.closest(mainSelector)) {
          layoutDirty = true;
        }
        if (layoutDirty || host.hidden) scheduleRail();
      }
      return;
    }
    host.hidden = true;
    closeTools();
    readerReturn = null;
    if (reader.open) reader.close();
    endReader();
    if (!host.isConnected) document.documentElement.append(host);
    operation++;
    if (path !== pathname) {
      knownQuestions.clear();
      savedReading.clear();
      visits.length = 0;
      stars.clear();
      changedStars.clear();
      hashed.clear();
      pinGeneration++;
    }
    nativeIndex = null;
    checkedFirst = null;
    path = pathname;
    bindScroller(null);
    root = nextRoot;
    transcript = nextTranscript;
    watchMount(conversation && !transcript);
    observer.disconnect();
    hidePreview();
    if (root) observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: [
        ...roleAttributes, conversationAttr, 'data-testid', 'data-user-message-bubble', 'data-chatgpt-search-unit-key',
        'data-chatgpt-search-message-ids', 'data-accepted-prompt-id', 'data-message-id', 'data-turn-key', 'data-turn-id',
        'hidden', 'aria-hidden', 'inert',
      ],
    });
    refreshIndex();
  }

  rail.addEventListener('pointerover', event => {
    const tick = event.target.closest('.tick');
    if (tick) showPreview(tick);
  });
  controls.addEventListener('pointerleave', () => {
    if (previewIndex >= 0) hideTimer = window.setTimeout(hidePreview, 180);
  });
  preview.addEventListener('pointerenter', () => {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
  });
  rail.addEventListener('scroll', hidePreview, { passive: true });
  rail.addEventListener('focusin', event => {
    if (!restoringFocus) showPreview(event.target);
  });
  controls.addEventListener('focusout', event => {
    if (!controls.contains(event.relatedTarget) && !controls.matches(':hover')) hidePreview();
  });
  rail.addEventListener('click', event => {
    const tick = event.target.closest('.tick');
    if (tick) jumpToQuestion(Number(tick.dataset.index));
  });
  rail.addEventListener('keydown', event => {
    if (event.key === 'Escape') hidePreview();
    const index = Number(event.target.dataset.index);
    if (event.key === 'ArrowRight' && previewIndex === index) {
      event.preventDefault();
      previewQuestion.focus({ preventScroll: true });
    }
    if (event.key === 'ArrowUp' && ticks[index - 1]) {
      event.preventDefault();
      ticks[index - 1].focus();
    }
    if (event.key === 'ArrowDown' && ticks[index + 1]) {
      event.preventDefault();
      ticks[index + 1].focus();
    }
  });
  preview.addEventListener('keydown', event => {
    if (event.key !== 'Escape' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    ticks[previewIndex]?.focus({ preventScroll: true });
    hidePreview();
  });
  previewQuestion.addEventListener('click', () => jumpToQuestion(previewIndex));
  readerButton.addEventListener('click', () => openReader(previewIndex));
  function finishReading() {
    rememberReading();
    reader.close();
    endReader();
  }
  readerClose.addEventListener('click', finishReading);
  reader.addEventListener('close', endReader);
  reader.addEventListener('cancel', event => {
    event.preventDefault();
    finishReading();
  });
  readerView.addEventListener('scroll', () => {
    if (prefs.resume && reader.open && readingReady && !nativeReader) savedReading.set(getId(readerQuestion), readerView.scrollTop);
  }, {passive:true});
  function readerEscape(event) {
    if (nativeReader && !toolPage && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      finishReading();
    }
  }
  reader.addEventListener('keydown', readerEscape);
  window.addEventListener('resize', scheduleGeometry, { passive: true });
  window.addEventListener('resize', scheduleRail, { passive: true });
  window.addEventListener('resize', alignPreview, { passive: true });
  window.visualViewport?.addEventListener('resize', scheduleRail, { passive: true });
  window.visualViewport?.addEventListener('scroll', scheduleRail, { passive: true });
  function layoutFinished({target}) {
    if (root && (target.contains(root) || sidebars.some(el => el === target || target.contains(el)))) scheduleRail();
  }
  for (const type of ['transitionend','transitioncancel','animationend']) {
    document.addEventListener(type, layoutFinished, true);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      layoutDirty = true;
      syncThread();
      scheduleGeometry();
    }
  });
  window.addEventListener('popstate', syncThread);
  window.navigation?.addEventListener('currententrychange', syncThread);
  // 正常切换由路由和挂载事件处理。稳定页面只偶尔复核可见性，后台不读布局。
  let nextCheck = performance.now() + 9000;
  window.setInterval(() => {
    if (document.hidden) return;
    if (location.pathname === path && !nativeReader && performance.now() < nextCheck &&
        (!root ? !/\/(c|share)\//.test(path) : transcript?.isConnected && root.isConnected && !host.hidden)) return;
    syncThread();
    nextCheck = performance.now() + 9000;
  }, 900);
  syncThread();

  function createMarkdownLexer() {
    const module = { exports: {} };
    const exports = module.exports;
    /* vendored Marked 15.0.12, package/marked.min.js
# License information

## Contribution License Agreement

If you contribute code to this project, you are implicitly allowing your code
to be distributed under the MIT license. You are also implicitly verifying that
all code is your original work. `</legalese>`

## Marked

Copyright (c) 2018+, MarkedJS (https://github.com/markedjs/)
Copyright (c) 2011-2018, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Markdown

Copyright © 2004, John Gruber
http://daringfireball.net/
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
* Neither the name “Markdown” nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

This software is provided by the copyright holders and contributors “as is” and any express or implied warranties, including, but not limited to, the implied warranties of merchantability and fitness for a particular purpose are disclaimed. In no event shall the copyright owner or contributors be liable for any direct, indirect, incidental, special, exemplary, or consequential damages (including, but not limited to, procurement of substitute goods or services; loss of use, data, or profits; or business interruption) however caused and on any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise) arising in any way out of the use of this software, even if advised of the possibility of such damage.
    */
/**
 * marked v15.0.12 - a markdown parser
 * Copyright (c) 2011-2025, Christopher Jeffrey. (MIT Licensed)
 * https://github.com/markedjs/marked
 */

/**
 * DO NOT EDIT THIS FILE
 * The code in this file is generated from files in ./src/
 */
(function(g,f){if(typeof exports=="object"&&typeof module<"u"){module.exports=f()}else if("function"==typeof define && define.amd){define("marked",f)}else {g["marked"]=f()}}(typeof globalThis < "u" ? globalThis : typeof self < "u" ? self : this,function(){var exports={};var __exports=exports;var module={exports};
"use strict";var H=Object.defineProperty;var be=Object.getOwnPropertyDescriptor;var Te=Object.getOwnPropertyNames;var we=Object.prototype.hasOwnProperty;var ye=(l,e)=>{for(var t in e)H(l,t,{get:e[t],enumerable:!0})},Re=(l,e,t,n)=>{if(e&&typeof e=="object"||typeof e=="function")for(let s of Te(e))!we.call(l,s)&&s!==t&&H(l,s,{get:()=>e[s],enumerable:!(n=be(e,s))||n.enumerable});return l};var Se=l=>Re(H({},"__esModule",{value:!0}),l);var kt={};ye(kt,{Hooks:()=>L,Lexer:()=>x,Marked:()=>E,Parser:()=>b,Renderer:()=>$,TextRenderer:()=>_,Tokenizer:()=>S,defaults:()=>w,getDefaults:()=>z,lexer:()=>ht,marked:()=>k,options:()=>it,parse:()=>pt,parseInline:()=>ct,parser:()=>ut,setOptions:()=>ot,use:()=>lt,walkTokens:()=>at});module.exports=Se(kt);function z(){return{async:!1,breaks:!1,extensions:null,gfm:!0,hooks:null,pedantic:!1,renderer:null,silent:!1,tokenizer:null,walkTokens:null}}var w=z();function N(l){w=l}var I={exec:()=>null};function h(l,e=""){let t=typeof l=="string"?l:l.source,n={replace:(s,i)=>{let r=typeof i=="string"?i:i.source;return r=r.replace(m.caret,"$1"),t=t.replace(s,r),n},getRegex:()=>new RegExp(t,e)};return n}var m={codeRemoveIndent:/^(?: {1,4}| {0,3}\t)/gm,outputLinkReplace:/\\([\[\]])/g,indentCodeCompensation:/^(\s+)(?:```)/,beginningSpace:/^\s+/,endingHash:/#$/,startingSpaceChar:/^ /,endingSpaceChar:/ $/,nonSpaceChar:/[^ ]/,newLineCharGlobal:/\n/g,tabCharGlobal:/\t/g,multipleSpaceGlobal:/\s+/g,blankLine:/^[ \t]*$/,doubleBlankLine:/\n[ \t]*\n[ \t]*$/,blockquoteStart:/^ {0,3}>/,blockquoteSetextReplace:/\n {0,3}((?:=+|-+) *)(?=\n|$)/g,blockquoteSetextReplace2:/^ {0,3}>[ \t]?/gm,listReplaceTabs:/^\t+/,listReplaceNesting:/^ {1,4}(?=( {4})*[^ ])/g,listIsTask:/^\[[ xX]\] /,listReplaceTask:/^\[[ xX]\] +/,anyLine:/\n.*\n/,hrefBrackets:/^<(.*)>$/,tableDelimiter:/[:|]/,tableAlignChars:/^\||\| *$/g,tableRowBlankLine:/\n[ \t]*$/,tableAlignRight:/^ *-+: *$/,tableAlignCenter:/^ *:-+: *$/,tableAlignLeft:/^ *:-+ *$/,startATag:/^<a /i,endATag:/^<\/a>/i,startPreScriptTag:/^<(pre|code|kbd|script)(\s|>)/i,endPreScriptTag:/^<\/(pre|code|kbd|script)(\s|>)/i,startAngleBracket:/^</,endAngleBracket:/>$/,pedanticHrefTitle:/^([^'"]*[^\s])\s+(['"])(.*)\2/,unicodeAlphaNumeric:/[\p{L}\p{N}]/u,escapeTest:/[&<>"']/,escapeReplace:/[&<>"']/g,escapeTestNoEncode:/[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/,escapeReplaceNoEncode:/[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,unescapeTest:/&(#(?:\d+)|(?:#x[0-9A-Fa-f]+)|(?:\w+));?/ig,caret:/(^|[^\[])\^/g,percentDecode:/%25/g,findPipe:/\|/g,splitPipe:/ \|/,slashPipe:/\\\|/g,carriageReturn:/\r\n|\r/g,spaceLine:/^ +$/gm,notSpaceStart:/^\S*/,endingNewline:/\n$/,listItemRegex:l=>new RegExp(`^( {0,3}${l})((?:[	 ][^\\n]*)?(?:\\n|$))`),nextBulletRegex:l=>new RegExp(`^ {0,${Math.min(3,l-1)}}(?:[*+-]|\\d{1,9}[.)])((?:[ 	][^\\n]*)?(?:\\n|$))`),hrRegex:l=>new RegExp(`^ {0,${Math.min(3,l-1)}}((?:- *){3,}|(?:_ *){3,}|(?:\\* *){3,})(?:\\n+|$)`),fencesBeginRegex:l=>new RegExp(`^ {0,${Math.min(3,l-1)}}(?:\`\`\`|~~~)`),headingBeginRegex:l=>new RegExp(`^ {0,${Math.min(3,l-1)}}#`),htmlBeginRegex:l=>new RegExp(`^ {0,${Math.min(3,l-1)}}<(?:[a-z].*>|!--)`,"i")},$e=/^(?:[ \t]*(?:\n|$))+/,_e=/^((?: {4}| {0,3}\t)[^\n]+(?:\n(?:[ \t]*(?:\n|$))*)?)+/,Le=/^ {0,3}(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})([^\n]*)(?:\n|$)(?:|([\s\S]*?)(?:\n|$))(?: {0,3}\1[~`]* *(?=\n|$)|$)/,O=/^ {0,3}((?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/,ze=/^ {0,3}(#{1,6})(?=\s|$)(.*)(?:\n+|$)/,F=/(?:[*+-]|\d{1,9}[.)])/,ie=/^(?!bull |blockCode|fences|blockquote|heading|html|table)((?:.|\n(?!\s*?\n|bull |blockCode|fences|blockquote|heading|html|table))+?)\n {0,3}(=+|-+) *(?:\n+|$)/,oe=h(ie).replace(/bull/g,F).replace(/blockCode/g,/(?: {4}| {0,3}\t)/).replace(/fences/g,/ {0,3}(?:`{3,}|~{3,})/).replace(/blockquote/g,/ {0,3}>/).replace(/heading/g,/ {0,3}#{1,6}/).replace(/html/g,/ {0,3}<[^\n>]+>\n/).replace(/\|table/g,"").getRegex(),Me=h(ie).replace(/bull/g,F).replace(/blockCode/g,/(?: {4}| {0,3}\t)/).replace(/fences/g,/ {0,3}(?:`{3,}|~{3,})/).replace(/blockquote/g,/ {0,3}>/).replace(/heading/g,/ {0,3}#{1,6}/).replace(/html/g,/ {0,3}<[^\n>]+>\n/).replace(/table/g,/ {0,3}\|?(?:[:\- ]*\|)+[\:\- ]*\n/).getRegex(),Q=/^([^\n]+(?:\n(?!hr|heading|lheading|blockquote|fences|list|html|table| +\n)[^\n]+)*)/,Pe=/^[^\n]+/,U=/(?!\s*\])(?:\\.|[^\[\]\\])+/,Ae=h(/^ {0,3}\[(label)\]: *(?:\n[ \t]*)?([^<\s][^\s]*|<.*?>)(?:(?: +(?:\n[ \t]*)?| *\n[ \t]*)(title))? *(?:\n+|$)/).replace("label",U).replace("title",/(?:"(?:\\"?|[^"\\])*"|'[^'\n]*(?:\n[^'\n]+)*\n?'|\([^()]*\))/).getRegex(),Ee=h(/^( {0,3}bull)([ \t][^\n]+?)?(?:\n|$)/).replace(/bull/g,F).getRegex(),v="address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul",K=/<!--(?:-?>|[\s\S]*?(?:-->|$))/,Ce=h("^ {0,3}(?:<(script|pre|style|textarea)[\\s>][\\s\\S]*?(?:</\\1>[^\\n]*\\n+|$)|comment[^\\n]*(\\n+|$)|<\\?[\\s\\S]*?(?:\\?>\\n*|$)|<![A-Z][\\s\\S]*?(?:>\\n*|$)|<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>\\n*|$)|</?(tag)(?: +|\\n|/?>)[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$)|<(?!script|pre|style|textarea)([a-z][\\w-]*)(?:attribute)*? */?>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$)|</(?!script|pre|style|textarea)[a-z][\\w-]*\\s*>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$))","i").replace("comment",K).replace("tag",v).replace("attribute",/ +[a-zA-Z:_][\w.:-]*(?: *= *"[^"\n]*"| *= *'[^'\n]*'| *= *[^\s"'=<>`]+)?/).getRegex(),le=h(Q).replace("hr",O).replace("heading"," {0,3}#{1,6}(?:\\s|$)").replace("|lheading","").replace("|table","").replace("blockquote"," {0,3}>").replace("fences"," {0,3}(?:`{3,}(?=[^`\\n]*\\n)|~{3,})[^\\n]*\\n").replace("list"," {0,3}(?:[*+-]|1[.)]) ").replace("html","</?(?:tag)(?: +|\\n|/?>)|<(?:script|pre|style|textarea|!--)").replace("tag",v).getRegex(),Ie=h(/^( {0,3}> ?(paragraph|[^\n]*)(?:\n|$))+/).replace("paragraph",le).getRegex(),X={blockquote:Ie,code:_e,def:Ae,fences:Le,heading:ze,hr:O,html:Ce,lheading:oe,list:Ee,newline:$e,paragraph:le,table:I,text:Pe},re=h("^ *([^\\n ].*)\\n {0,3}((?:\\| *)?:?-+:? *(?:\\| *:?-+:? *)*(?:\\| *)?)(?:\\n((?:(?! *\\n|hr|heading|blockquote|code|fences|list|html).*(?:\\n|$))*)\\n*|$)").replace("hr",O).replace("heading"," {0,3}#{1,6}(?:\\s|$)").replace("blockquote"," {0,3}>").replace("code","(?: {4}| {0,3}	)[^\\n]").replace("fences"," {0,3}(?:`{3,}(?=[^`\\n]*\\n)|~{3,})[^\\n]*\\n").replace("list"," {0,3}(?:[*+-]|1[.)]) ").replace("html","</?(?:tag)(?: +|\\n|/?>)|<(?:script|pre|style|textarea|!--)").replace("tag",v).getRegex(),Oe={...X,lheading:Me,table:re,paragraph:h(Q).replace("hr",O).replace("heading"," {0,3}#{1,6}(?:\\s|$)").replace("|lheading","").replace("table",re).replace("blockquote"," {0,3}>").replace("fences"," {0,3}(?:`{3,}(?=[^`\\n]*\\n)|~{3,})[^\\n]*\\n").replace("list"," {0,3}(?:[*+-]|1[.)]) ").replace("html","</?(?:tag)(?: +|\\n|/?>)|<(?:script|pre|style|textarea|!--)").replace("tag",v).getRegex()},Be={...X,html:h(`^ *(?:comment *(?:\\n|\\s*$)|<(tag)[\\s\\S]+?</\\1> *(?:\\n{2,}|\\s*$)|<tag(?:"[^"]*"|'[^']*'|\\s[^'"/>\\s]*)*?/?> *(?:\\n{2,}|\\s*$))`).replace("comment",K).replace(/tag/g,"(?!(?:a|em|strong|small|s|cite|q|dfn|abbr|data|time|code|var|samp|kbd|sub|sup|i|b|u|mark|ruby|rt|rp|bdi|bdo|span|br|wbr|ins|del|img)\\b)\\w+(?!:|[^\\w\\s@]*@)\\b").getRegex(),def:/^ *\[([^\]]+)\]: *<?([^\s>]+)>?(?: +(["(][^\n]+[")]))? *(?:\n+|$)/,heading:/^(#{1,6})(.*)(?:\n+|$)/,fences:I,lheading:/^(.+?)\n {0,3}(=+|-+) *(?:\n+|$)/,paragraph:h(Q).replace("hr",O).replace("heading",` *#{1,6} *[^
]`).replace("lheading",oe).replace("|table","").replace("blockquote"," {0,3}>").replace("|fences","").replace("|list","").replace("|html","").replace("|tag","").getRegex()},qe=/^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/,ve=/^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/,ae=/^( {2,}|\\)\n(?!\s*$)/,De=/^(`+|[^`])(?:(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*_]|\b_|$)|[^ ](?= {2,}\n)))/,D=/[\p{P}\p{S}]/u,W=/[\s\p{P}\p{S}]/u,ce=/[^\s\p{P}\p{S}]/u,Ze=h(/^((?![*_])punctSpace)/,"u").replace(/punctSpace/g,W).getRegex(),pe=/(?!~)[\p{P}\p{S}]/u,Ge=/(?!~)[\s\p{P}\p{S}]/u,He=/(?:[^\s\p{P}\p{S}]|~)/u,Ne=/\[[^[\]]*?\]\((?:\\.|[^\\\(\)]|\((?:\\.|[^\\\(\)])*\))*\)|`[^`]*?`|<[^<>]*?>/g,ue=/^(?:\*+(?:((?!\*)punct)|[^\s*]))|^_+(?:((?!_)punct)|([^\s_]))/,je=h(ue,"u").replace(/punct/g,D).getRegex(),Fe=h(ue,"u").replace(/punct/g,pe).getRegex(),he="^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)|[^*]+(?=[^*])|(?!\\*)punct(\\*+)(?=[\\s]|$)|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)|(?!\\*)punctSpace(\\*+)(?=notPunctSpace)|[\\s](\\*+)(?!\\*)(?=punct)|(?!\\*)punct(\\*+)(?!\\*)(?=punct)|notPunctSpace(\\*+)(?=notPunctSpace)",Qe=h(he,"gu").replace(/notPunctSpace/g,ce).replace(/punctSpace/g,W).replace(/punct/g,D).getRegex(),Ue=h(he,"gu").replace(/notPunctSpace/g,He).replace(/punctSpace/g,Ge).replace(/punct/g,pe).getRegex(),Ke=h("^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)|[^_]+(?=[^_])|(?!_)punct(_+)(?=[\\s]|$)|notPunctSpace(_+)(?!_)(?=punctSpace|$)|(?!_)punctSpace(_+)(?=notPunctSpace)|[\\s](_+)(?!_)(?=punct)|(?!_)punct(_+)(?!_)(?=punct)","gu").replace(/notPunctSpace/g,ce).replace(/punctSpace/g,W).replace(/punct/g,D).getRegex(),Xe=h(/\\(punct)/,"gu").replace(/punct/g,D).getRegex(),We=h(/^<(scheme:[^\s\x00-\x1f<>]*|email)>/).replace("scheme",/[a-zA-Z][a-zA-Z0-9+.-]{1,31}/).replace("email",/[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+(@)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(?![-_])/).getRegex(),Je=h(K).replace("(?:-->|$)","-->").getRegex(),Ve=h("^comment|^</[a-zA-Z][\\w:-]*\\s*>|^<[a-zA-Z][\\w-]*(?:attribute)*?\\s*/?>|^<\\?[\\s\\S]*?\\?>|^<![a-zA-Z]+\\s[\\s\\S]*?>|^<!\\[CDATA\\[[\\s\\S]*?\\]\\]>").replace("comment",Je).replace("attribute",/\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?/).getRegex(),q=/(?:\[(?:\\.|[^\[\]\\])*\]|\\.|`[^`]*`|[^\[\]\\`])*?/,Ye=h(/^!?\[(label)\]\(\s*(href)(?:(?:[ \t]*(?:\n[ \t]*)?)(title))?\s*\)/).replace("label",q).replace("href",/<(?:\\.|[^\n<>\\])+>|[^ \t\n\x00-\x1f]*/).replace("title",/"(?:\\"?|[^"\\])*"|'(?:\\'?|[^'\\])*'|\((?:\\\)?|[^)\\])*\)/).getRegex(),ke=h(/^!?\[(label)\]\[(ref)\]/).replace("label",q).replace("ref",U).getRegex(),ge=h(/^!?\[(ref)\](?:\[\])?/).replace("ref",U).getRegex(),et=h("reflink|nolink(?!\\()","g").replace("reflink",ke).replace("nolink",ge).getRegex(),J={_backpedal:I,anyPunctuation:Xe,autolink:We,blockSkip:Ne,br:ae,code:ve,del:I,emStrongLDelim:je,emStrongRDelimAst:Qe,emStrongRDelimUnd:Ke,escape:qe,link:Ye,nolink:ge,punctuation:Ze,reflink:ke,reflinkSearch:et,tag:Ve,text:De,url:I},tt={...J,link:h(/^!?\[(label)\]\((.*?)\)/).replace("label",q).getRegex(),reflink:h(/^!?\[(label)\]\s*\[([^\]]*)\]/).replace("label",q).getRegex()},j={...J,emStrongRDelimAst:Ue,emStrongLDelim:Fe,url:h(/^((?:ftp|https?):\/\/|www\.)(?:[a-zA-Z0-9\-]+\.?)+[^\s<]*|^email/,"i").replace("email",/[A-Za-z0-9._+-]+(@)[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![-_])/).getRegex(),_backpedal:/(?:[^?!.,:;*_'"~()&]+|\([^)]*\)|&(?![a-zA-Z0-9]+;$)|[?!.,:;*_'"~)]+(?!$))+/,del:/^(~~?)(?=[^\s~])((?:\\.|[^\\])*?(?:\\.|[^\s~\\]))\1(?=[^~]|$)/,text:/^([`~]+|[^`~])(?:(?= {2,}\n)|(?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)|[\s\S]*?(?:(?=[\\<!\[`*~_]|\b_|https?:\/\/|ftp:\/\/|www\.|$)|[^ ](?= {2,}\n)|[^a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-](?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)))/},nt={...j,br:h(ae).replace("{2,}","*").getRegex(),text:h(j.text).replace("\\b_","\\b_| {2,}\\n").replace(/\{2,\}/g,"*").getRegex()},B={normal:X,gfm:Oe,pedantic:Be},P={normal:J,gfm:j,breaks:nt,pedantic:tt};var st={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"},fe=l=>st[l];function R(l,e){if(e){if(m.escapeTest.test(l))return l.replace(m.escapeReplace,fe)}else if(m.escapeTestNoEncode.test(l))return l.replace(m.escapeReplaceNoEncode,fe);return l}function V(l){try{l=encodeURI(l).replace(m.percentDecode,"%")}catch{return null}return l}function Y(l,e){let t=l.replace(m.findPipe,(i,r,o)=>{let a=!1,c=r;for(;--c>=0&&o[c]==="\\";)a=!a;return a?"|":" |"}),n=t.split(m.splitPipe),s=0;if(n[0].trim()||n.shift(),n.length>0&&!n.at(-1)?.trim()&&n.pop(),e)if(n.length>e)n.splice(e);else for(;n.length<e;)n.push("");for(;s<n.length;s++)n[s]=n[s].trim().replace(m.slashPipe,"|");return n}function A(l,e,t){let n=l.length;if(n===0)return"";let s=0;for(;s<n;){let i=l.charAt(n-s-1);if(i===e&&!t)s++;else if(i!==e&&t)s++;else break}return l.slice(0,n-s)}function de(l,e){if(l.indexOf(e[1])===-1)return-1;let t=0;for(let n=0;n<l.length;n++)if(l[n]==="\\")n++;else if(l[n]===e[0])t++;else if(l[n]===e[1]&&(t--,t<0))return n;return t>0?-2:-1}function me(l,e,t,n,s){let i=e.href,r=e.title||null,o=l[1].replace(s.other.outputLinkReplace,"$1");n.state.inLink=!0;let a={type:l[0].charAt(0)==="!"?"image":"link",raw:t,href:i,title:r,text:o,tokens:n.inlineTokens(o)};return n.state.inLink=!1,a}function rt(l,e,t){let n=l.match(t.other.indentCodeCompensation);if(n===null)return e;let s=n[1];return e.split(`
`).map(i=>{let r=i.match(t.other.beginningSpace);if(r===null)return i;let[o]=r;return o.length>=s.length?i.slice(s.length):i}).join(`
`)}var S=class{options;rules;lexer;constructor(e){this.options=e||w}space(e){let t=this.rules.block.newline.exec(e);if(t&&t[0].length>0)return{type:"space",raw:t[0]}}code(e){let t=this.rules.block.code.exec(e);if(t){let n=t[0].replace(this.rules.other.codeRemoveIndent,"");return{type:"code",raw:t[0],codeBlockStyle:"indented",text:this.options.pedantic?n:A(n,`
`)}}}fences(e){let t=this.rules.block.fences.exec(e);if(t){let n=t[0],s=rt(n,t[3]||"",this.rules);return{type:"code",raw:n,lang:t[2]?t[2].trim().replace(this.rules.inline.anyPunctuation,"$1"):t[2],text:s}}}heading(e){let t=this.rules.block.heading.exec(e);if(t){let n=t[2].trim();if(this.rules.other.endingHash.test(n)){let s=A(n,"#");(this.options.pedantic||!s||this.rules.other.endingSpaceChar.test(s))&&(n=s.trim())}return{type:"heading",raw:t[0],depth:t[1].length,text:n,tokens:this.lexer.inline(n)}}}hr(e){let t=this.rules.block.hr.exec(e);if(t)return{type:"hr",raw:A(t[0],`
`)}}blockquote(e){let t=this.rules.block.blockquote.exec(e);if(t){let n=A(t[0],`
`).split(`
`),s="",i="",r=[];for(;n.length>0;){let o=!1,a=[],c;for(c=0;c<n.length;c++)if(this.rules.other.blockquoteStart.test(n[c]))a.push(n[c]),o=!0;else if(!o)a.push(n[c]);else break;n=n.slice(c);let p=a.join(`
`),u=p.replace(this.rules.other.blockquoteSetextReplace,`
    $1`).replace(this.rules.other.blockquoteSetextReplace2,"");s=s?`${s}
${p}`:p,i=i?`${i}
${u}`:u;let d=this.lexer.state.top;if(this.lexer.state.top=!0,this.lexer.blockTokens(u,r,!0),this.lexer.state.top=d,n.length===0)break;let g=r.at(-1);if(g?.type==="code")break;if(g?.type==="blockquote"){let T=g,f=T.raw+`
`+n.join(`
`),y=this.blockquote(f);r[r.length-1]=y,s=s.substring(0,s.length-T.raw.length)+y.raw,i=i.substring(0,i.length-T.text.length)+y.text;break}else if(g?.type==="list"){let T=g,f=T.raw+`
`+n.join(`
`),y=this.list(f);r[r.length-1]=y,s=s.substring(0,s.length-g.raw.length)+y.raw,i=i.substring(0,i.length-T.raw.length)+y.raw,n=f.substring(r.at(-1).raw.length).split(`
`);continue}}return{type:"blockquote",raw:s,tokens:r,text:i}}}list(e){let t=this.rules.block.list.exec(e);if(t){let n=t[1].trim(),s=n.length>1,i={type:"list",raw:"",ordered:s,start:s?+n.slice(0,-1):"",loose:!1,items:[]};n=s?`\\d{1,9}\\${n.slice(-1)}`:`\\${n}`,this.options.pedantic&&(n=s?n:"[*+-]");let r=this.rules.other.listItemRegex(n),o=!1;for(;e;){let c=!1,p="",u="";if(!(t=r.exec(e))||this.rules.block.hr.test(e))break;p=t[0],e=e.substring(p.length);let d=t[2].split(`
`,1)[0].replace(this.rules.other.listReplaceTabs,Z=>" ".repeat(3*Z.length)),g=e.split(`
`,1)[0],T=!d.trim(),f=0;if(this.options.pedantic?(f=2,u=d.trimStart()):T?f=t[1].length+1:(f=t[2].search(this.rules.other.nonSpaceChar),f=f>4?1:f,u=d.slice(f),f+=t[1].length),T&&this.rules.other.blankLine.test(g)&&(p+=g+`
`,e=e.substring(g.length+1),c=!0),!c){let Z=this.rules.other.nextBulletRegex(f),te=this.rules.other.hrRegex(f),ne=this.rules.other.fencesBeginRegex(f),se=this.rules.other.headingBeginRegex(f),xe=this.rules.other.htmlBeginRegex(f);for(;e;){let G=e.split(`
`,1)[0],C;if(g=G,this.options.pedantic?(g=g.replace(this.rules.other.listReplaceNesting,"  "),C=g):C=g.replace(this.rules.other.tabCharGlobal,"    "),ne.test(g)||se.test(g)||xe.test(g)||Z.test(g)||te.test(g))break;if(C.search(this.rules.other.nonSpaceChar)>=f||!g.trim())u+=`
`+C.slice(f);else{if(T||d.replace(this.rules.other.tabCharGlobal,"    ").search(this.rules.other.nonSpaceChar)>=4||ne.test(d)||se.test(d)||te.test(d))break;u+=`
`+g}!T&&!g.trim()&&(T=!0),p+=G+`
`,e=e.substring(G.length+1),d=C.slice(f)}}i.loose||(o?i.loose=!0:this.rules.other.doubleBlankLine.test(p)&&(o=!0));let y=null,ee;this.options.gfm&&(y=this.rules.other.listIsTask.exec(u),y&&(ee=y[0]!=="[ ] ",u=u.replace(this.rules.other.listReplaceTask,""))),i.items.push({type:"list_item",raw:p,task:!!y,checked:ee,loose:!1,text:u,tokens:[]}),i.raw+=p}let a=i.items.at(-1);if(a)a.raw=a.raw.trimEnd(),a.text=a.text.trimEnd();else return;i.raw=i.raw.trimEnd();for(let c=0;c<i.items.length;c++)if(this.lexer.state.top=!1,i.items[c].tokens=this.lexer.blockTokens(i.items[c].text,[]),!i.loose){let p=i.items[c].tokens.filter(d=>d.type==="space"),u=p.length>0&&p.some(d=>this.rules.other.anyLine.test(d.raw));i.loose=u}if(i.loose)for(let c=0;c<i.items.length;c++)i.items[c].loose=!0;return i}}html(e){let t=this.rules.block.html.exec(e);if(t)return{type:"html",block:!0,raw:t[0],pre:t[1]==="pre"||t[1]==="script"||t[1]==="style",text:t[0]}}def(e){let t=this.rules.block.def.exec(e);if(t){let n=t[1].toLowerCase().replace(this.rules.other.multipleSpaceGlobal," "),s=t[2]?t[2].replace(this.rules.other.hrefBrackets,"$1").replace(this.rules.inline.anyPunctuation,"$1"):"",i=t[3]?t[3].substring(1,t[3].length-1).replace(this.rules.inline.anyPunctuation,"$1"):t[3];return{type:"def",tag:n,raw:t[0],href:s,title:i}}}table(e){let t=this.rules.block.table.exec(e);if(!t||!this.rules.other.tableDelimiter.test(t[2]))return;let n=Y(t[1]),s=t[2].replace(this.rules.other.tableAlignChars,"").split("|"),i=t[3]?.trim()?t[3].replace(this.rules.other.tableRowBlankLine,"").split(`
`):[],r={type:"table",raw:t[0],header:[],align:[],rows:[]};if(n.length===s.length){for(let o of s)this.rules.other.tableAlignRight.test(o)?r.align.push("right"):this.rules.other.tableAlignCenter.test(o)?r.align.push("center"):this.rules.other.tableAlignLeft.test(o)?r.align.push("left"):r.align.push(null);for(let o=0;o<n.length;o++)r.header.push({text:n[o],tokens:this.lexer.inline(n[o]),header:!0,align:r.align[o]});for(let o of i)r.rows.push(Y(o,r.header.length).map((a,c)=>({text:a,tokens:this.lexer.inline(a),header:!1,align:r.align[c]})));return r}}lheading(e){let t=this.rules.block.lheading.exec(e);if(t)return{type:"heading",raw:t[0],depth:t[2].charAt(0)==="="?1:2,text:t[1],tokens:this.lexer.inline(t[1])}}paragraph(e){let t=this.rules.block.paragraph.exec(e);if(t){let n=t[1].charAt(t[1].length-1)===`
`?t[1].slice(0,-1):t[1];return{type:"paragraph",raw:t[0],text:n,tokens:this.lexer.inline(n)}}}text(e){let t=this.rules.block.text.exec(e);if(t)return{type:"text",raw:t[0],text:t[0],tokens:this.lexer.inline(t[0])}}escape(e){let t=this.rules.inline.escape.exec(e);if(t)return{type:"escape",raw:t[0],text:t[1]}}tag(e){let t=this.rules.inline.tag.exec(e);if(t)return!this.lexer.state.inLink&&this.rules.other.startATag.test(t[0])?this.lexer.state.inLink=!0:this.lexer.state.inLink&&this.rules.other.endATag.test(t[0])&&(this.lexer.state.inLink=!1),!this.lexer.state.inRawBlock&&this.rules.other.startPreScriptTag.test(t[0])?this.lexer.state.inRawBlock=!0:this.lexer.state.inRawBlock&&this.rules.other.endPreScriptTag.test(t[0])&&(this.lexer.state.inRawBlock=!1),{type:"html",raw:t[0],inLink:this.lexer.state.inLink,inRawBlock:this.lexer.state.inRawBlock,block:!1,text:t[0]}}link(e){let t=this.rules.inline.link.exec(e);if(t){let n=t[2].trim();if(!this.options.pedantic&&this.rules.other.startAngleBracket.test(n)){if(!this.rules.other.endAngleBracket.test(n))return;let r=A(n.slice(0,-1),"\\");if((n.length-r.length)%2===0)return}else{let r=de(t[2],"()");if(r===-2)return;if(r>-1){let a=(t[0].indexOf("!")===0?5:4)+t[1].length+r;t[2]=t[2].substring(0,r),t[0]=t[0].substring(0,a).trim(),t[3]=""}}let s=t[2],i="";if(this.options.pedantic){let r=this.rules.other.pedanticHrefTitle.exec(s);r&&(s=r[1],i=r[3])}else i=t[3]?t[3].slice(1,-1):"";return s=s.trim(),this.rules.other.startAngleBracket.test(s)&&(this.options.pedantic&&!this.rules.other.endAngleBracket.test(n)?s=s.slice(1):s=s.slice(1,-1)),me(t,{href:s&&s.replace(this.rules.inline.anyPunctuation,"$1"),title:i&&i.replace(this.rules.inline.anyPunctuation,"$1")},t[0],this.lexer,this.rules)}}reflink(e,t){let n;if((n=this.rules.inline.reflink.exec(e))||(n=this.rules.inline.nolink.exec(e))){let s=(n[2]||n[1]).replace(this.rules.other.multipleSpaceGlobal," "),i=t[s.toLowerCase()];if(!i){let r=n[0].charAt(0);return{type:"text",raw:r,text:r}}return me(n,i,n[0],this.lexer,this.rules)}}emStrong(e,t,n=""){let s=this.rules.inline.emStrongLDelim.exec(e);if(!s||s[3]&&n.match(this.rules.other.unicodeAlphaNumeric))return;if(!(s[1]||s[2]||"")||!n||this.rules.inline.punctuation.exec(n)){let r=[...s[0]].length-1,o,a,c=r,p=0,u=s[0][0]==="*"?this.rules.inline.emStrongRDelimAst:this.rules.inline.emStrongRDelimUnd;for(u.lastIndex=0,t=t.slice(-1*e.length+r);(s=u.exec(t))!=null;){if(o=s[1]||s[2]||s[3]||s[4]||s[5]||s[6],!o)continue;if(a=[...o].length,s[3]||s[4]){c+=a;continue}else if((s[5]||s[6])&&r%3&&!((r+a)%3)){p+=a;continue}if(c-=a,c>0)continue;a=Math.min(a,a+c+p);let d=[...s[0]][0].length,g=e.slice(0,r+s.index+d+a);if(Math.min(r,a)%2){let f=g.slice(1,-1);return{type:"em",raw:g,text:f,tokens:this.lexer.inlineTokens(f)}}let T=g.slice(2,-2);return{type:"strong",raw:g,text:T,tokens:this.lexer.inlineTokens(T)}}}}codespan(e){let t=this.rules.inline.code.exec(e);if(t){let n=t[2].replace(this.rules.other.newLineCharGlobal," "),s=this.rules.other.nonSpaceChar.test(n),i=this.rules.other.startingSpaceChar.test(n)&&this.rules.other.endingSpaceChar.test(n);return s&&i&&(n=n.substring(1,n.length-1)),{type:"codespan",raw:t[0],text:n}}}br(e){let t=this.rules.inline.br.exec(e);if(t)return{type:"br",raw:t[0]}}del(e){let t=this.rules.inline.del.exec(e);if(t)return{type:"del",raw:t[0],text:t[2],tokens:this.lexer.inlineTokens(t[2])}}autolink(e){let t=this.rules.inline.autolink.exec(e);if(t){let n,s;return t[2]==="@"?(n=t[1],s="mailto:"+n):(n=t[1],s=n),{type:"link",raw:t[0],text:n,href:s,tokens:[{type:"text",raw:n,text:n}]}}}url(e){let t;if(t=this.rules.inline.url.exec(e)){let n,s;if(t[2]==="@")n=t[0],s="mailto:"+n;else{let i;do i=t[0],t[0]=this.rules.inline._backpedal.exec(t[0])?.[0]??"";while(i!==t[0]);n=t[0],t[1]==="www."?s="http://"+t[0]:s=t[0]}return{type:"link",raw:t[0],text:n,href:s,tokens:[{type:"text",raw:n,text:n}]}}}inlineText(e){let t=this.rules.inline.text.exec(e);if(t){let n=this.lexer.state.inRawBlock;return{type:"text",raw:t[0],text:t[0],escaped:n}}}};var x=class l{tokens;options;state;tokenizer;inlineQueue;constructor(e){this.tokens=[],this.tokens.links=Object.create(null),this.options=e||w,this.options.tokenizer=this.options.tokenizer||new S,this.tokenizer=this.options.tokenizer,this.tokenizer.options=this.options,this.tokenizer.lexer=this,this.inlineQueue=[],this.state={inLink:!1,inRawBlock:!1,top:!0};let t={other:m,block:B.normal,inline:P.normal};this.options.pedantic?(t.block=B.pedantic,t.inline=P.pedantic):this.options.gfm&&(t.block=B.gfm,this.options.breaks?t.inline=P.breaks:t.inline=P.gfm),this.tokenizer.rules=t}static get rules(){return{block:B,inline:P}}static lex(e,t){return new l(t).lex(e)}static lexInline(e,t){return new l(t).inlineTokens(e)}lex(e){e=e.replace(m.carriageReturn,`
`),this.blockTokens(e,this.tokens);for(let t=0;t<this.inlineQueue.length;t++){let n=this.inlineQueue[t];this.inlineTokens(n.src,n.tokens)}return this.inlineQueue=[],this.tokens}blockTokens(e,t=[],n=!1){for(this.options.pedantic&&(e=e.replace(m.tabCharGlobal,"    ").replace(m.spaceLine,""));e;){let s;if(this.options.extensions?.block?.some(r=>(s=r.call({lexer:this},e,t))?(e=e.substring(s.raw.length),t.push(s),!0):!1))continue;if(s=this.tokenizer.space(e)){e=e.substring(s.raw.length);let r=t.at(-1);s.raw.length===1&&r!==void 0?r.raw+=`
`:t.push(s);continue}if(s=this.tokenizer.code(e)){e=e.substring(s.raw.length);let r=t.at(-1);r?.type==="paragraph"||r?.type==="text"?(r.raw+=`
`+s.raw,r.text+=`
`+s.text,this.inlineQueue.at(-1).src=r.text):t.push(s);continue}if(s=this.tokenizer.fences(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.heading(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.hr(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.blockquote(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.list(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.html(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.def(e)){e=e.substring(s.raw.length);let r=t.at(-1);r?.type==="paragraph"||r?.type==="text"?(r.raw+=`
`+s.raw,r.text+=`
`+s.raw,this.inlineQueue.at(-1).src=r.text):this.tokens.links[s.tag]||(this.tokens.links[s.tag]={href:s.href,title:s.title});continue}if(s=this.tokenizer.table(e)){e=e.substring(s.raw.length),t.push(s);continue}if(s=this.tokenizer.lheading(e)){e=e.substring(s.raw.length),t.push(s);continue}let i=e;if(this.options.extensions?.startBlock){let r=1/0,o=e.slice(1),a;this.options.extensions.startBlock.forEach(c=>{a=c.call({lexer:this},o),typeof a=="number"&&a>=0&&(r=Math.min(r,a))}),r<1/0&&r>=0&&(i=e.substring(0,r+1))}if(this.state.top&&(s=this.tokenizer.paragraph(i))){let r=t.at(-1);n&&r?.type==="paragraph"?(r.raw+=`
`+s.raw,r.text+=`
`+s.text,this.inlineQueue.pop(),this.inlineQueue.at(-1).src=r.text):t.push(s),n=i.length!==e.length,e=e.substring(s.raw.length);continue}if(s=this.tokenizer.text(e)){e=e.substring(s.raw.length);let r=t.at(-1);r?.type==="text"?(r.raw+=`
`+s.raw,r.text+=`
`+s.text,this.inlineQueue.pop(),this.inlineQueue.at(-1).src=r.text):t.push(s);continue}if(e){let r="Infinite loop on byte: "+e.charCodeAt(0);if(this.options.silent){console.error(r);break}else throw new Error(r)}}return this.state.top=!0,t}inline(e,t=[]){return this.inlineQueue.push({src:e,tokens:t}),t}inlineTokens(e,t=[]){let n=e,s=null;if(this.tokens.links){let o=Object.keys(this.tokens.links);if(o.length>0)for(;(s=this.tokenizer.rules.inline.reflinkSearch.exec(n))!=null;)o.includes(s[0].slice(s[0].lastIndexOf("[")+1,-1))&&(n=n.slice(0,s.index)+"["+"a".repeat(s[0].length-2)+"]"+n.slice(this.tokenizer.rules.inline.reflinkSearch.lastIndex))}for(;(s=this.tokenizer.rules.inline.anyPunctuation.exec(n))!=null;)n=n.slice(0,s.index)+"++"+n.slice(this.tokenizer.rules.inline.anyPunctuation.lastIndex);for(;(s=this.tokenizer.rules.inline.blockSkip.exec(n))!=null;)n=n.slice(0,s.index)+"["+"a".repeat(s[0].length-2)+"]"+n.slice(this.tokenizer.rules.inline.blockSkip.lastIndex);let i=!1,r="";for(;e;){i||(r=""),i=!1;let o;if(this.options.extensions?.inline?.some(c=>(o=c.call({lexer:this},e,t))?(e=e.substring(o.raw.length),t.push(o),!0):!1))continue;if(o=this.tokenizer.escape(e)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.tag(e)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.link(e)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.reflink(e,this.tokens.links)){e=e.substring(o.raw.length);let c=t.at(-1);o.type==="text"&&c?.type==="text"?(c.raw+=o.raw,c.text+=o.text):t.push(o);continue}if(o=this.tokenizer.emStrong(e,n,r)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.codespan(e)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.br(e)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.del(e)){e=e.substring(o.raw.length),t.push(o);continue}if(o=this.tokenizer.autolink(e)){e=e.substring(o.raw.length),t.push(o);continue}if(!this.state.inLink&&(o=this.tokenizer.url(e))){e=e.substring(o.raw.length),t.push(o);continue}let a=e;if(this.options.extensions?.startInline){let c=1/0,p=e.slice(1),u;this.options.extensions.startInline.forEach(d=>{u=d.call({lexer:this},p),typeof u=="number"&&u>=0&&(c=Math.min(c,u))}),c<1/0&&c>=0&&(a=e.substring(0,c+1))}if(o=this.tokenizer.inlineText(a)){e=e.substring(o.raw.length),o.raw.slice(-1)!=="_"&&(r=o.raw.slice(-1)),i=!0;let c=t.at(-1);c?.type==="text"?(c.raw+=o.raw,c.text+=o.text):t.push(o);continue}if(e){let c="Infinite loop on byte: "+e.charCodeAt(0);if(this.options.silent){console.error(c);break}else throw new Error(c)}}return t}};var $=class{options;parser;constructor(e){this.options=e||w}space(e){return""}code({text:e,lang:t,escaped:n}){let s=(t||"").match(m.notSpaceStart)?.[0],i=e.replace(m.endingNewline,"")+`
`;return s?'<pre><code class="language-'+R(s)+'">'+(n?i:R(i,!0))+`</code></pre>
`:"<pre><code>"+(n?i:R(i,!0))+`</code></pre>
`}blockquote({tokens:e}){return`<blockquote>
${this.parser.parse(e)}</blockquote>
`}html({text:e}){return e}heading({tokens:e,depth:t}){return`<h${t}>${this.parser.parseInline(e)}</h${t}>
`}hr(e){return`<hr>
`}list(e){let t=e.ordered,n=e.start,s="";for(let o=0;o<e.items.length;o++){let a=e.items[o];s+=this.listitem(a)}let i=t?"ol":"ul",r=t&&n!==1?' start="'+n+'"':"";return"<"+i+r+`>
`+s+"</"+i+`>
`}listitem(e){let t="";if(e.task){let n=this.checkbox({checked:!!e.checked});e.loose?e.tokens[0]?.type==="paragraph"?(e.tokens[0].text=n+" "+e.tokens[0].text,e.tokens[0].tokens&&e.tokens[0].tokens.length>0&&e.tokens[0].tokens[0].type==="text"&&(e.tokens[0].tokens[0].text=n+" "+R(e.tokens[0].tokens[0].text),e.tokens[0].tokens[0].escaped=!0)):e.tokens.unshift({type:"text",raw:n+" ",text:n+" ",escaped:!0}):t+=n+" "}return t+=this.parser.parse(e.tokens,!!e.loose),`<li>${t}</li>
`}checkbox({checked:e}){return"<input "+(e?'checked="" ':"")+'disabled="" type="checkbox">'}paragraph({tokens:e}){return`<p>${this.parser.parseInline(e)}</p>
`}table(e){let t="",n="";for(let i=0;i<e.header.length;i++)n+=this.tablecell(e.header[i]);t+=this.tablerow({text:n});let s="";for(let i=0;i<e.rows.length;i++){let r=e.rows[i];n="";for(let o=0;o<r.length;o++)n+=this.tablecell(r[o]);s+=this.tablerow({text:n})}return s&&(s=`<tbody>${s}</tbody>`),`<table>
<thead>
`+t+`</thead>
`+s+`</table>
`}tablerow({text:e}){return`<tr>
${e}</tr>
`}tablecell(e){let t=this.parser.parseInline(e.tokens),n=e.header?"th":"td";return(e.align?`<${n} align="${e.align}">`:`<${n}>`)+t+`</${n}>
`}strong({tokens:e}){return`<strong>${this.parser.parseInline(e)}</strong>`}em({tokens:e}){return`<em>${this.parser.parseInline(e)}</em>`}codespan({text:e}){return`<code>${R(e,!0)}</code>`}br(e){return"<br>"}del({tokens:e}){return`<del>${this.parser.parseInline(e)}</del>`}link({href:e,title:t,tokens:n}){let s=this.parser.parseInline(n),i=V(e);if(i===null)return s;e=i;let r='<a href="'+e+'"';return t&&(r+=' title="'+R(t)+'"'),r+=">"+s+"</a>",r}image({href:e,title:t,text:n,tokens:s}){s&&(n=this.parser.parseInline(s,this.parser.textRenderer));let i=V(e);if(i===null)return R(n);e=i;let r=`<img src="${e}" alt="${n}"`;return t&&(r+=` title="${R(t)}"`),r+=">",r}text(e){return"tokens"in e&&e.tokens?this.parser.parseInline(e.tokens):"escaped"in e&&e.escaped?e.text:R(e.text)}};var _=class{strong({text:e}){return e}em({text:e}){return e}codespan({text:e}){return e}del({text:e}){return e}html({text:e}){return e}text({text:e}){return e}link({text:e}){return""+e}image({text:e}){return""+e}br(){return""}};var b=class l{options;renderer;textRenderer;constructor(e){this.options=e||w,this.options.renderer=this.options.renderer||new $,this.renderer=this.options.renderer,this.renderer.options=this.options,this.renderer.parser=this,this.textRenderer=new _}static parse(e,t){return new l(t).parse(e)}static parseInline(e,t){return new l(t).parseInline(e)}parse(e,t=!0){let n="";for(let s=0;s<e.length;s++){let i=e[s];if(this.options.extensions?.renderers?.[i.type]){let o=i,a=this.options.extensions.renderers[o.type].call({parser:this},o);if(a!==!1||!["space","hr","heading","code","table","blockquote","list","html","paragraph","text"].includes(o.type)){n+=a||"";continue}}let r=i;switch(r.type){case"space":{n+=this.renderer.space(r);continue}case"hr":{n+=this.renderer.hr(r);continue}case"heading":{n+=this.renderer.heading(r);continue}case"code":{n+=this.renderer.code(r);continue}case"table":{n+=this.renderer.table(r);continue}case"blockquote":{n+=this.renderer.blockquote(r);continue}case"list":{n+=this.renderer.list(r);continue}case"html":{n+=this.renderer.html(r);continue}case"paragraph":{n+=this.renderer.paragraph(r);continue}case"text":{let o=r,a=this.renderer.text(o);for(;s+1<e.length&&e[s+1].type==="text";)o=e[++s],a+=`
`+this.renderer.text(o);t?n+=this.renderer.paragraph({type:"paragraph",raw:a,text:a,tokens:[{type:"text",raw:a,text:a,escaped:!0}]}):n+=a;continue}default:{let o='Token with "'+r.type+'" type was not found.';if(this.options.silent)return console.error(o),"";throw new Error(o)}}}return n}parseInline(e,t=this.renderer){let n="";for(let s=0;s<e.length;s++){let i=e[s];if(this.options.extensions?.renderers?.[i.type]){let o=this.options.extensions.renderers[i.type].call({parser:this},i);if(o!==!1||!["escape","html","link","image","strong","em","codespan","br","del","text"].includes(i.type)){n+=o||"";continue}}let r=i;switch(r.type){case"escape":{n+=t.text(r);break}case"html":{n+=t.html(r);break}case"link":{n+=t.link(r);break}case"image":{n+=t.image(r);break}case"strong":{n+=t.strong(r);break}case"em":{n+=t.em(r);break}case"codespan":{n+=t.codespan(r);break}case"br":{n+=t.br(r);break}case"del":{n+=t.del(r);break}case"text":{n+=t.text(r);break}default:{let o='Token with "'+r.type+'" type was not found.';if(this.options.silent)return console.error(o),"";throw new Error(o)}}}return n}};var L=class{options;block;constructor(e){this.options=e||w}static passThroughHooks=new Set(["preprocess","postprocess","processAllTokens"]);preprocess(e){return e}postprocess(e){return e}processAllTokens(e){return e}provideLexer(){return this.block?x.lex:x.lexInline}provideParser(){return this.block?b.parse:b.parseInline}};var E=class{defaults=z();options=this.setOptions;parse=this.parseMarkdown(!0);parseInline=this.parseMarkdown(!1);Parser=b;Renderer=$;TextRenderer=_;Lexer=x;Tokenizer=S;Hooks=L;constructor(...e){this.use(...e)}walkTokens(e,t){let n=[];for(let s of e)switch(n=n.concat(t.call(this,s)),s.type){case"table":{let i=s;for(let r of i.header)n=n.concat(this.walkTokens(r.tokens,t));for(let r of i.rows)for(let o of r)n=n.concat(this.walkTokens(o.tokens,t));break}case"list":{let i=s;n=n.concat(this.walkTokens(i.items,t));break}default:{let i=s;this.defaults.extensions?.childTokens?.[i.type]?this.defaults.extensions.childTokens[i.type].forEach(r=>{let o=i[r].flat(1/0);n=n.concat(this.walkTokens(o,t))}):i.tokens&&(n=n.concat(this.walkTokens(i.tokens,t)))}}return n}use(...e){let t=this.defaults.extensions||{renderers:{},childTokens:{}};return e.forEach(n=>{let s={...n};if(s.async=this.defaults.async||s.async||!1,n.extensions&&(n.extensions.forEach(i=>{if(!i.name)throw new Error("extension name required");if("renderer"in i){let r=t.renderers[i.name];r?t.renderers[i.name]=function(...o){let a=i.renderer.apply(this,o);return a===!1&&(a=r.apply(this,o)),a}:t.renderers[i.name]=i.renderer}if("tokenizer"in i){if(!i.level||i.level!=="block"&&i.level!=="inline")throw new Error("extension level must be 'block' or 'inline'");let r=t[i.level];r?r.unshift(i.tokenizer):t[i.level]=[i.tokenizer],i.start&&(i.level==="block"?t.startBlock?t.startBlock.push(i.start):t.startBlock=[i.start]:i.level==="inline"&&(t.startInline?t.startInline.push(i.start):t.startInline=[i.start]))}"childTokens"in i&&i.childTokens&&(t.childTokens[i.name]=i.childTokens)}),s.extensions=t),n.renderer){let i=this.defaults.renderer||new $(this.defaults);for(let r in n.renderer){if(!(r in i))throw new Error(`renderer '${r}' does not exist`);if(["options","parser"].includes(r))continue;let o=r,a=n.renderer[o],c=i[o];i[o]=(...p)=>{let u=a.apply(i,p);return u===!1&&(u=c.apply(i,p)),u||""}}s.renderer=i}if(n.tokenizer){let i=this.defaults.tokenizer||new S(this.defaults);for(let r in n.tokenizer){if(!(r in i))throw new Error(`tokenizer '${r}' does not exist`);if(["options","rules","lexer"].includes(r))continue;let o=r,a=n.tokenizer[o],c=i[o];i[o]=(...p)=>{let u=a.apply(i,p);return u===!1&&(u=c.apply(i,p)),u}}s.tokenizer=i}if(n.hooks){let i=this.defaults.hooks||new L;for(let r in n.hooks){if(!(r in i))throw new Error(`hook '${r}' does not exist`);if(["options","block"].includes(r))continue;let o=r,a=n.hooks[o],c=i[o];L.passThroughHooks.has(r)?i[o]=p=>{if(this.defaults.async)return Promise.resolve(a.call(i,p)).then(d=>c.call(i,d));let u=a.call(i,p);return c.call(i,u)}:i[o]=(...p)=>{let u=a.apply(i,p);return u===!1&&(u=c.apply(i,p)),u}}s.hooks=i}if(n.walkTokens){let i=this.defaults.walkTokens,r=n.walkTokens;s.walkTokens=function(o){let a=[];return a.push(r.call(this,o)),i&&(a=a.concat(i.call(this,o))),a}}this.defaults={...this.defaults,...s}}),this}setOptions(e){return this.defaults={...this.defaults,...e},this}lexer(e,t){return x.lex(e,t??this.defaults)}parser(e,t){return b.parse(e,t??this.defaults)}parseMarkdown(e){return(n,s)=>{let i={...s},r={...this.defaults,...i},o=this.onError(!!r.silent,!!r.async);if(this.defaults.async===!0&&i.async===!1)return o(new Error("marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise."));if(typeof n>"u"||n===null)return o(new Error("marked(): input parameter is undefined or null"));if(typeof n!="string")return o(new Error("marked(): input parameter is of type "+Object.prototype.toString.call(n)+", string expected"));r.hooks&&(r.hooks.options=r,r.hooks.block=e);let a=r.hooks?r.hooks.provideLexer():e?x.lex:x.lexInline,c=r.hooks?r.hooks.provideParser():e?b.parse:b.parseInline;if(r.async)return Promise.resolve(r.hooks?r.hooks.preprocess(n):n).then(p=>a(p,r)).then(p=>r.hooks?r.hooks.processAllTokens(p):p).then(p=>r.walkTokens?Promise.all(this.walkTokens(p,r.walkTokens)).then(()=>p):p).then(p=>c(p,r)).then(p=>r.hooks?r.hooks.postprocess(p):p).catch(o);try{r.hooks&&(n=r.hooks.preprocess(n));let p=a(n,r);r.hooks&&(p=r.hooks.processAllTokens(p)),r.walkTokens&&this.walkTokens(p,r.walkTokens);let u=c(p,r);return r.hooks&&(u=r.hooks.postprocess(u)),u}catch(p){return o(p)}}}onError(e,t){return n=>{if(n.message+=`
Please report this to https://github.com/markedjs/marked.`,e){let s="<p>An error occurred:</p><pre>"+R(n.message+"",!0)+"</pre>";return t?Promise.resolve(s):s}if(t)return Promise.reject(n);throw n}}};var M=new E;function k(l,e){return M.parse(l,e)}k.options=k.setOptions=function(l){return M.setOptions(l),k.defaults=M.defaults,N(k.defaults),k};k.getDefaults=z;k.defaults=w;k.use=function(...l){return M.use(...l),k.defaults=M.defaults,N(k.defaults),k};k.walkTokens=function(l,e){return M.walkTokens(l,e)};k.parseInline=M.parseInline;k.Parser=b;k.parser=b.parse;k.Renderer=$;k.TextRenderer=_;k.Lexer=x;k.lexer=x.lex;k.Tokenizer=S;k.Hooks=L;k.parse=k;var it=k.options,ot=k.setOptions,lt=k.use,at=k.walkTokens,ct=k.parseInline,pt=k,ut=b.parse,ht=x.lex;

if(__exports != exports)module.exports = exports;return module.exports}));
    return module.exports.lexer;
  }
})();
