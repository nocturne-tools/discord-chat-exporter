/* Nocturne Discord Chat Exporter: everything on the Discord page.
   Reads messages from the chat you have open (the same thing you see on screen), scrolls back through
   the history at a calm pace, then builds files with export.js. No token, no Discord API calls. */
'use strict';

(() => {
  if (window.__nxLoaded) return;
  window.__nxLoaded = true;

  const DEF = {
    tab: 'export', target: 'channel', range: 'all', lastN: 1000, from: '', to: '',
    fmts: ['html'], theme: 'dark', media: true, maxMB: '50', perPerson: false,
    people: '', words: '', has: [], noBots: false, noSystem: false,
    split: '0', h24: true, anon: false, name: '{server} - {channel} - {date}', speed: 'normal', emojiFrom: 'server', emojiKind: 'emoji', avatars: false, avN: 1000,
  };
  let S = { ...DEF };
  const alive = () => !!chrome.runtime?.id;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = NX.esc;
  const num = NX.num;

  /* ---------- reading Discord ---------- */
  const chatLists = () => [...document.querySelectorAll('ol[data-list-id="chat-messages"]')];
  const mainList = () => chatLists()[0] || null;
  const threadList = () => chatLists()[1] || null;
  // the box that scrolls the messages; a short chat may not overflow yet, so the scroll style counts too
  function scrollerOf(el) {
    let styled = null;
    for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if (oy === 'auto' || oy === 'scroll') {
        if (p.scrollHeight > p.clientHeight + 4) return p;
        styled ||= p;
      }
    }
    return styled || el?.parentElement || null;
  }
  // The part of the chat you can actually see: inside the window and the chat column, above the message box.
  // Works the same with a narrow window, a hidden member list or an open thread.
  function chatRect(sc) {
    const r = sc.getBoundingClientRect();
    let top = Math.max(r.top, 0), left = Math.max(r.left, 0), right = Math.min(r.right, innerWidth), bottom = Math.min(r.bottom, innerHeight);
    const box = sc.closest('[class*="chatContent"], [class*="chat_"], main, section');
    if (box) {
      const b = box.getBoundingClientRect();
      top = Math.max(top, b.top); left = Math.max(left, b.left); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom);
    }
    const form = (box || sc.parentElement)?.querySelector('form, [class*="channelTextArea"]');
    const f = form?.getBoundingClientRect();
    if (f && f.height && f.top > top + 80 && f.top < bottom) bottom = f.top - 4;
    return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }
  const snow = (id) => Number((BigInt(id) >> 22n) + 1420070400000n);
  const cmpId = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  const guildId = () => location.pathname.split('/')[2] || '@me';

  function cleanSrc(u) {
    try {
      const url = new URL(u, location.href);
      if (/media\.discordapp\.net$/.test(url.hostname) && /\/attachments\//.test(url.pathname)) ['format', 'width', 'height', 'quality'].forEach((k) => url.searchParams.delete(k));
      return url.href;
    } catch { return u; }
  }
  const fileName = (u) => { try { return decodeURIComponent(new URL(u).pathname.split('/').pop() || 'file'); } catch { return 'file'; } };

  // message content to html (safe subset), markdown and plain text
  const SKIP = /hiddenVisually|edited|^nt-| nt-|nx-/;
  function walk(n) {
    if (n.nodeType === 3) return [esc(n.data), n.data, n.data];
    if (n.nodeType !== 1) return ['', '', ''];
    const el = n, tag = el.tagName, cls = typeof el.className === 'string' ? el.className : '';
    if (SKIP.test(cls) || /^(SCRIPT|STYLE|BUTTON|svg|SVG|TEMPLATE)$/.test(tag) || el.getAttribute('aria-hidden') === 'true' && tag !== 'IMG') return ['', '', ''];
    const kids = () => { let h = '', m = '', t = ''; for (const c of el.childNodes) { const r = walk(c); h += r[0]; m += r[1]; t += r[2]; } return [h, m, t]; };
    const wrap = (h, md) => { const r = kids(); return [`<${h}>${r[0]}</${h}>`, md + r[1] + md, r[2]]; };
    if (tag === 'IMG') {
      const alt = el.alt || el.getAttribute('aria-label') || '';
      if (/\/assets\//.test(el.src) && alt && !alt.startsWith(':')) return [esc(alt), alt, alt];
      if (/emoji/i.test(cls) || /\/emojis\/|\/assets\//.test(el.src)) return [`<img class="emoji" src="${esc(el.src)}" alt="${esc(alt)}" title="${esc(alt)}">`, alt, alt];
      return ['', '', ''];
    }
    if (/mention|channelMention|roleMention/i.test(cls)) { const t = el.textContent; return [`<span class="mention">${esc(t)}</span>`, t, t]; }
    if (/spoilerContent|spoilerText|spoilerMarkdownContent/.test(cls)) { const r = kids(); return [`<span class="spoiler">${r[0]}</span>`, `||${r[1]}||`, r[2]]; }
    switch (tag) {
      case 'BR': return ['<br>', '\n', '\n'];
      case 'PRE': { const t = el.textContent.replace(/\n$/, ''); return [`<pre><code>${esc(t)}</code></pre>`, `\n\`\`\`\n${t}\n\`\`\`\n`, `\n${t}\n`]; }
      case 'CODE': { const t = el.textContent; return [`<code>${esc(t)}</code>`, `\`${t}\``, t]; }
      case 'STRONG': case 'B': return wrap('strong', '**');
      case 'EM': case 'I': return wrap('em', '*');
      case 'U': return wrap('u', '__');
      case 'S': case 'DEL': return wrap('s', '~~');
      case 'BLOCKQUOTE': { const r = kids(); return [`<blockquote>${r[0]}</blockquote>`, r[1].split('\n').map((l) => `> ${l}`).join('\n') + '\n', r[2] + '\n']; }
      case 'H1': case 'H2': case 'H3': { const r = kids(), k = +tag[1]; return [`<h${k}>${r[0]}</h${k}>`, `${'#'.repeat(k)} ${r[1]}\n`, r[2] + '\n']; }
      case 'UL': case 'OL': { const r = kids(); const t = tag.toLowerCase(); return [`<${t}>${r[0]}</${t}>`, r[1] + '\n', r[2] + '\n']; }
      case 'LI': { const r = kids(); return [`<li>${r[0]}</li>`, `- ${r[1]}\n`, `• ${r[2]}\n`]; }
      case 'SMALL': { const r = kids(); return [`<small>${r[0]}</small>`, `-# ${r[1]}`, r[2]]; }
      case 'TIME': { const t = el.textContent; return [esc(t), t, t]; }
      case 'A': {
        const href = el.href || '';
        const r = kids();
        if (!/^https?:/.test(href)) return r;
        const bare = (u) => u.replace(/\/$/, '');
        const same = bare(r[2].trim()) === bare(href) || r[2].trim() === '';
        return [`<a href="${esc(href)}" target="_blank" rel="noopener">${same ? esc(href) : r[0]}</a>`, same ? href : `[${r[1]}](${href})`, same ? href : `${r[2]} (${href})`];
      }
      default: return kids();
    }
  }
  function convert(el) {
    if (!el) return { html: '', md: '', text: '' };
    const r = walk(el);
    return { html: r[0].trim(), md: r[1].replace(/\n{3,}/g, '\n\n').trim(), text: r[2].replace(/\n{3,}/g, '\n\n').trim() };
  }

  function authorFrom(li) {
    const rc = li.querySelector('[id^="message-reply-context-"]');
    const out = (e) => !rc || !rc.contains(e);
    const u = [...li.querySelectorAll('[id^="message-username-"]')].find(out);
    if (!u) return null;
    const nameEl = u.querySelector('[class*="username"]') || u;
    const name = (nameEl.textContent || '').trim();
    const av = [...li.querySelectorAll('img[class*="avatar"]')].find(out);
    const avatar = av?.src || '';
    return {
      id: avatar.match(/\/avatars\/(\d+)\//)?.[1] || '', name, avatar,
      bot: [...li.querySelectorAll('[class*="botTag"]')].some(out), color: nameEl.style?.color || '',
    };
  }
  function authorOf(li) {
    let a = authorFrom(li);
    for (let p = li.previousElementSibling, i = 0; !a && p && i < 40; p = p.previousElementSibling, i++) {
      if (p.tagName === 'LI' && p.id.startsWith('chat-messages-')) a = authorFrom(p);
    }
    return a;
  }

  // a picture that hasn't loaded yet shows a blurred placeholder (data: or blob:), so the real address comes from its link
  function realSrc(img) {
    const s = img.currentSrc || img.src || '';
    if (s && !/^(data|blob):/.test(s)) return s;
    const a = img.closest('a[href]');
    return img.dataset?.src || img.closest('[data-safe-src]')?.dataset.safeSrc || (a && /^https?:/.test(a.href) ? a.href : '') || '';
  }
  const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|bmp)(\?|$)/i, VID_EXT = /\.(mp4|webm|mov|m4v)(\?|$)/i, AUD_EXT = /\.(ogg|mp3|wav|m4a|opus|flac)(\?|$)/i;

  function parseAccessories(acc) {
    const attachments = [], embeds = [], stickers = [], seen = new Set();
    if (!acc) return { attachments, embeds, stickers };
    const add = (a) => {
      const key = a.url.split('?')[0].replace('media.discordapp.net', 'cdn.discordapp.com');
      if (seen.has(key)) return;
      seen.add(key); attachments.push(a);
    };
    const q = (root, s) => root.querySelector(s);
    for (const art of acc.querySelectorAll('article[class*="embed"]')) {
      const t = q(art, '[class*="embedTitle"]');
      const d = convert(q(art, '[class*="embedDescription"]'));
      embeds.push({
        color: art.style.borderLeftColor || art.style.borderColor || '',
        author: q(art, '[class*="embedAuthorName"]')?.textContent?.trim() || '',
        title: t?.textContent?.trim() || '', url: (t?.closest('a') || q(t || art, 'a'))?.href || '',
        desc: d.html, descText: d.text,
        fields: [...art.querySelectorAll('[class*="embedField_"], [class*="embedField "]')].map((f) => ({ name: q(f, '[class*="embedFieldName"]')?.textContent?.trim() || '', value: q(f, '[class*="embedFieldValue"]')?.innerText?.trim() || '' })),
        image: (() => { const i = q(art, '[class*="embedImage"] img, [class*="embedMedia"] img, [class*="embedVideo"] img'); return i ? realSrc(i) : ''; })(),
        thumb: (() => { const i = q(art, '[class*="embedThumbnail"] img'); return i ? realSrc(i) : ''; })(),
        video: q(art, 'video')?.src && !q(art, 'video').src.startsWith('blob:') ? q(art, 'video').src : '',
        footer: q(art, '[class*="embedFooterText"]')?.textContent?.trim() || '',
      });
    }
    const inEmbed = (e) => !!e.closest('article[class*="embed"]');
    for (const img of acc.querySelectorAll('img')) {
      if (inEmbed(img)) continue;
      const c = typeof img.className === 'string' ? img.className : '';
      if (/sticker/i.test(c) || img.closest('[class*="sticker"]')) { stickers.push({ name: img.alt || 'Sticker', url: realSrc(img) }); continue; }
      if (/emoji|avatar/i.test(c) || img.closest('[class*="reaction"]')) continue;
      if (img.complete && img.naturalWidth && img.naturalWidth < 24 && !/^(data|blob):/.test(img.src)) continue;
      const wrap = img.closest('[class*="imageWrapper"], [class*="mosaicItem"], [class*="imageContent"]') || img.parentElement;
      const a = img.closest('a[href]') || wrap?.querySelector('a[href*="/attachments/"]');
      const url = a && /\/attachments\//.test(a.href) ? a.href : cleanSrc(realSrc(img));
      if (!url || /^(data|blob):/.test(url)) continue;
      add({ kind: 'image', url, name: fileName(url) });
    }
    for (const v of acc.querySelectorAll('video')) {
      if (inEmbed(v)) continue;
      const url = v.src || v.querySelector('source')?.src;
      if (url && !url.startsWith('blob:')) add({ kind: 'video', url: cleanSrc(url), name: fileName(url) });
    }
    for (const au of acc.querySelectorAll('audio')) {
      const url = au.src || au.querySelector('source')?.src;
      if (url && !url.startsWith('blob:')) add({ kind: 'audio', url, name: fileName(url) });
    }
    for (const a of acc.querySelectorAll('a[href]')) {
      if (inEmbed(a) || !/\/attachments\//.test(a.href) || a.querySelector('img, video')) continue;
      const box = a.closest('[class*="attachment"], [class*="file"]');
      // a picture link without a loaded picture is still a picture
      const kind = IMG_EXT.test(a.href) || a.closest('[class*="imageWrapper"], [class*="mosaicItem"]') ? 'image' : VID_EXT.test(a.href) ? 'video' : AUD_EXT.test(a.href) ? 'audio' : 'file';
      add({ kind, url: a.href, name: (a.textContent || '').trim() || fileName(a.href), size: box?.querySelector('[class*="metadata"], [class*="size"]')?.textContent?.trim() || '' });
    }
    return { attachments, embeds, stickers };
  }

  function parseLi(li) {
    const m = li.id.match(/^chat-messages-(\d+)-(\d+)$/);
    if (!m) return null;
    const [, channelId, id] = m;
    const ts = snow(id);
    const rc = li.querySelector('[id^="message-reply-context-"]');
    const out = (e) => !rc || !rc.contains(e);
    const sys = li.querySelector('[class*="systemMessage"]');
    let contentEl = li.querySelector(`[id="message-content-${id}"]`) || [...li.querySelectorAll('[id^="message-content-"]')].find(out);
    let type = 'default';
    if (sys && !li.querySelector('[id^="message-username-"]')) {
      type = 'system';
      contentEl = li.querySelector('[class*="systemMessageContent"], [class*="systemMessage"] [class*="content"]') || sys;
    }
    let c = convert(contentEl);
    let forwarded = false;
    if (!c.text) {
      const snap = li.querySelector('[class*="forwarded"], [class*="snapshot"], [class*="Snapshot"]');
      const inner = snap?.querySelector('[class*="messageContent"], [class*="markup"]');
      if (inner) { c = convert(inner); forwarded = true; }
    }
    const ed = contentEl?.querySelector('[class*="edited"]');
    const { attachments, embeds, stickers } = parseAccessories(li.querySelector(`[id="message-accessories-${id}"]`) || li.querySelector('[id^="message-accessories-"]'));
    let reply = null;
    if (rc) {
      const rcontent = rc.querySelector('[id^="message-content-"], [class*="repliedTextContent"]');
      reply = {
        id: rcontent?.id?.match(/message-content-(\d+)/)?.[1] || '',
        name: (rc.querySelector('[class*="username"]')?.textContent || '').replace(/^@/, '').trim(),
        text: (rcontent?.textContent || rc.querySelector('[class*="repliedTextPlaceholder"]')?.textContent || '').trim(),
      };
    }
    const reactions = [...li.querySelectorAll('[class*="reaction_"]')].map((r) => {
      const img = r.querySelector('img');
      return {
        emoji: img?.alt || r.querySelector('[class*="emoji"]')?.textContent || '?', url: img && !(/\/assets\//.test(img.src) && img.alt && !img.alt.startsWith(':')) ? img.src : '',
        count: parseInt(r.querySelector('[class*="reactionCount"]')?.textContent || '1', 10) || 1,
      };
    });
    const th = li.querySelector('[class*="threadMessageAccessory"]');
    // rows with nothing in them (dividers, placeholders) are not messages
    if (type === 'default' && !c.text && !attachments.length && !embeds.length && !stickers.length && !th && !li.querySelector('[class*="poll"], audio, video')) return null;
    return {
      forwarded,
      id, channelId, ts, type, link: `${location.origin}/channels/${guildId()}/${channelId}/${id}`,
      edited: ed ? (Date.parse(ed.querySelector('time')?.getAttribute('datetime') || '') || ts) : null,
      author: type === 'system' ? { id: '', name: 'System', avatar: '', bot: false, color: '' } : authorOf(li),
      html: c.html, md: c.md, text: c.text, reply, attachments, embeds, stickers, reactions,
      thread: th ? { name: (th.querySelector('[class*="threadName"], [class*="name"]')?.textContent || th.textContent || '').trim().slice(0, 80), count: (th.querySelector('[class*="Count"], [class*="count"]')?.textContent || '').trim() } : null,
    };
  }

  const clean = (t) => (t || '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').trim();
  // The tab title can start with "•" or "(3)" for unread messages, so it is only a last resort.
  const titleParts = () => document.title.split(' | ').map(clean).filter((x) => x && !/^[^A-Za-z0-9#@]*(\(\d+\)\s*)?Discord$/i.test(x));
  const USERNAME = /^[a-z0-9._]{2,32}$/;
  const knownUser = new Map();
  function leafTexts(root) {
    if (!root) return [];
    return [...root.querySelectorAll('*')].filter((e) => !e.children.length && !/hiddenVisually/.test(e.className) && clean(e.textContent)).map((e) => clean(e.textContent));
  }
  // The username shows under the name at the very start of a DM, and in the profile panel on the right.
  function dmUsername(cid, display) {
    const ok = (x) => x && USERNAME.test(x.replace(/^@/, '')) && x.replace(/^@/, '').toLowerCase() !== 'discord';
    const intro = document.querySelector('[class*="emptyChannel"], [class*="dmIntro"], [class*="channelBeginning"]');
    if (intro) {
      const t = leafTexts(intro);
      const at = t.findIndex((x) => x === display);
      const pick = (at >= 0 ? t.slice(at + 1, at + 3) : t.slice(0, 4)).find(ok);
      if (pick) knownUser.set(cid, pick.replace(/^@/, ''));
    }
    if (!knownUser.has(cid)) {
      const panel = document.querySelector('[class*="userProfileOuter"], [class*="profilePanel"], [class*="userPanelOuter"], aside[class*="profile"]');
      const tag = panel?.querySelector('[class*="userTag"], [class*="discrimBase"], [class*="userTagUsername"], [class*="username"]:not([class*="display"])');
      const t = clean(tag?.textContent);
      if (ok(t)) knownUser.set(cid, t.replace(/^@/, ''));
    }
    return knownUser.get(cid) || '';
  }
  function meta(list) {
    const dm = guildId() === '@me';
    const cid = location.pathname.split('/')[3] || '';
    const parts = titleParts();
    const head = document.querySelector('section[class*="title_"] h1, [class*="titleWrapper"] h1, [class*="upperContainer"] h1');
    const link = document.querySelector(`a[href="/channels/${guildId()}/${cid}"]`);
    const out = { kind: dm ? 'dm' : 'server', channelId: cid, url: location.href, server: '', channel: '', username: '', icon: '' };
    if (dm) {
      const display = clean(link?.querySelector('[class*="name"]')?.textContent) || leafTexts(head)[0] || (parts[0] || '').replace(/^@/, '') || 'Direct message';
      out.channel = display;
      const u = dmUsername(cid, display);
      out.username = u && u.toLowerCase() !== display.toLowerCase() ? u : '';
      out.icon = (link?.querySelector('img') || head?.closest('section')?.querySelector('img[class*="avatar"], img'))?.src || '';
    } else {
      const fromLink = clean(link?.querySelector('[class*="name"]')?.textContent);
      const fromHead = leafTexts(head).find((x) => x.length > 1) || clean(head?.textContent);
      const name = fromLink || fromHead || parts.find((x) => x.startsWith('#')) || 'channel';
      out.channel = '#' + name.replace(/^#\s*/, '');
      const nav = document.querySelector('nav[aria-label$="(server)"]');
      out.server = clean(nav?.getAttribute('aria-label')).replace(/\s*\(server\)$/i, '')
        || clean(document.querySelector('nav header h2, [class*="guildName"], [class*="sidebar"] header [class*="name"]')?.textContent)
        || parts.find((x) => !x.startsWith('#') && !x.startsWith('@')) || 'Server';
      const g = document.querySelector(`[data-list-item-id="guildsnav___${guildId()}"]`);
      out.icon = g?.querySelector('img')?.src || '';
      out.serverInitials = out.server.split(/\s+/).map((w) => w[0]).join('').slice(0, 3) || clean(g?.textContent).slice(0, 3);
    }
    if (list && list === threadList()) {
      const th = list.closest('[class*="threadSidebar"], [class*="sidebar"], aside, section')?.querySelector('h1, h2, [class*="title"]');
      out.channel = clean(th?.textContent) || 'Thread';
      out.thread = true;
    }
    return out;
  }
  const title = (m) => m.kind === 'dm' ? `${m.channel}${m.username ? ` (@${m.username})` : ''}` : m.channel;

  /* ---------- scrolling back through the history ---------- */
  const SPEED = { careful: 900, normal: 450, fast: 220 };
  function waitMutation(el, ms) {
    return new Promise((res) => {
      const mo = new MutationObserver(() => { mo.disconnect(); clearTimeout(t); setTimeout(res, 140); });
      const t = setTimeout(() => { mo.disconnect(); res(); }, ms);
      mo.observe(el, { childList: true, subtree: true });
    });
  }
  const beginning = (sc) => !!sc?.querySelector('[class*="emptyChannel"], [class*="channelBeginning"], [class*="beginningOf"], [class*="welcomeMessage"], [class*="dmIntro"]');
  async function toPresent(list) {
    const btn = [...document.querySelectorAll('[class*="jumpToPresentBar"] button, [class*="jumpToPresent"] button')].find((b) => /present/i.test(b.textContent));
    if (btn) { btn.click(); await sleep(900); }
    const sc = scrollerOf(list);
    if (sc) { sc.scrollTop = sc.scrollHeight; await sleep(300); }
  }

  async function capture(getList, s, ctl, onStep) {
    let list = getList();
    if (!list) throw new Error('Open a channel, DM or thread first.');
    await toPresent(list);
    list = getList();
    const delay = SPEED[s.speed] || 450;
    const map = new Map();
    const chOf = (li) => li?.id.split('-')[2] || '';
    const startPath = location.pathname.split('/').slice(0, 4).join('/');
    let chan = chOf(list.querySelector('li[id^="chat-messages-"]'));
    const grab = () => {
      for (const li of getList()?.querySelectorAll('li[id^="chat-messages-"]') || []) {
        if (!chan) chan = chOf(li);
        if (chOf(li) !== chan) continue;
        const id = li.id.split('-').pop();
        const have = map.get(id);
        if (have && have.author) continue;
        const m = parseLi(li);
        if (m) map.set(id, m);
      }
    };
    const oldest = () => { let o = Infinity; for (const m of map.values()) if (m.ts < o) o = m.ts; return o; };
    const from = s.range === 'dates' && s.from ? Date.parse(s.from + 'T00:00') : 0;
    grab();
    let stale = 0;
    while (!ctl.stopped && !ctl.cancelled) {
      while (ctl.paused && !ctl.stopped && !ctl.cancelled) await sleep(200);
      onStep(map.size, oldest());
      if (s.range === 'last' && map.size >= s.lastN) break;
      if (from && oldest() < from) break;
      list = getList();
      // the user opened another chat: keep what was read from this one and stop
      if (location.pathname.split('/').slice(0, 4).join('/') !== startPath && getList === mainList) { ctl.left = true; break; }
      const sc = scrollerOf(list);
      if (!sc) break;
      const before = map.size;
      if (sc.scrollTop > 2) sc.scrollTop = Math.max(0, sc.scrollTop - sc.clientHeight * 0.8);
      // at the very top Discord loads older messages only on a wheel turn, not on a scroll position change
      else { sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll')); sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true, view: window })); }
      await waitMutation(sc, delay + 300);
      await sleep(delay / 3);
      grab();
      if (map.size === before && sc.scrollTop <= 2) {
        if (beginning(sc)) { if (guildId() === '@me') meta(); break; }
        if (++stale >= 8) break;
        await sleep(delay * Math.min(stale, 4));
      } else stale = 0;
    }
    return [...map.values()];
  }

  /* ---------- filtering ---------- */
  function finish(raw, s) {
    let msgs = raw.sort((a, b) => cmpId(a.id, b.id));
    let last = null;
    for (const m of msgs) {
      if (!m.author) m.author = last ? { ...last } : { id: '', name: 'Unknown', avatar: '', bot: false, color: '' };
      if (m.type !== 'system') last = m.author;
    }
    const notes = [];
    if (s.range === 'last') { msgs = msgs.slice(-s.lastN); }
    if (s.range === 'dates') {
      const f = s.from ? Date.parse(s.from + 'T00:00') : -Infinity, t = s.to ? Date.parse(s.to + 'T23:59:59.999') : Infinity;
      msgs = msgs.filter((m) => m.ts >= f && m.ts <= t);
      notes.push(`${s.from || 'start'} to ${s.to || 'now'}`);
    }
    const people = s.people.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (people.length) { msgs = msgs.filter((m) => people.some((p) => (m.author?.name || '').toLowerCase().includes(p))); notes.push(`from ${s.people}`); }
    const words = s.words.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (words.length) { msgs = msgs.filter((m) => { const t = [m.text, ...m.embeds.map((e) => `${e.title} ${e.descText}`)].join(' ').toLowerCase(); return words.some((w) => t.includes(w)); }); notes.push(`contains ${s.words}`); }
    if (s.has.length) {
      const test = { image: (m) => m.attachments.some((a) => a.kind === 'image' || a.kind === 'video'), file: (m) => m.attachments.some((a) => a.kind === 'file' || a.kind === 'audio'), link: (m) => /https?:\/\//.test(m.text), embed: (m) => m.embeds.length > 0, reaction: (m) => m.reactions.length > 0 };
      msgs = msgs.filter((m) => s.has.some((h) => test[h]?.(m)));
      notes.push(`has ${s.has.join('/')}`);
    }
    if (s.noBots) { msgs = msgs.filter((m) => !m.author?.bot); notes.push('no bots'); }
    if (s.noSystem) { msgs = msgs.filter((m) => m.type !== 'system'); notes.push('no system messages'); }
    if (s.anon) { msgs = anonymize(msgs); notes.push('names hidden'); }
    return { msgs, filters: notes.join(', ') };
  }
  function anonymize(msgs) {
    const alias = new Map();
    const get = (name) => { if (!name) return 'Someone'; if (!alias.has(name)) alias.set(name, `Person ${alias.size + 1}`); return alias.get(name); };
    for (const m of msgs) if (m.type !== 'system') get(m.author?.name);
    const names = [...alias.keys()].sort((a, b) => b.length - a.length);
    const swap = (t) => { let s = t || ''; for (const n of names) s = s.split('@' + n).join('@' + alias.get(n)); return s; };
    return msgs.map((m) => ({
      ...m, link: '',
      author: m.type === 'system' ? m.author : { id: get(m.author?.name), name: get(m.author?.name), avatar: '', bot: m.author?.bot, color: '' },
      html: swap(m.html).replace(/<span class="mention">@(?!Person \d)[^<]*<\/span>/g, '<span class="mention">@someone</span>'),
      md: swap(m.md), text: swap(m.text),
      reply: m.reply ? { ...m.reply, name: get(m.reply.name), text: swap(m.reply.text) } : null,
    }));
  }

  /* ---------- pictures and files ---------- */
  async function fetchBytes(url, max) {
    try {
      const r = await fetch(url, { credentials: 'omit' });
      if (r.ok) {
        const len = +r.headers.get('content-length') || 0;
        if (max && len > max) return { skip: true };
        const b = new Uint8Array(await r.arrayBuffer());
        return max && b.length > max ? { skip: true } : { data: b };
      }
    } catch { /* Discord's CDN may not allow this page to read it: the background can */ }
    const res = await chrome.runtime.sendMessage({ type: 'nx:fetch', url, max });
    if (!res?.ok) return res?.skip ? { skip: true } : { error: res?.error || 'failed' };
    const fromB64 = (b64, out, at) => { const bin = atob(b64); for (let i = 0; i < bin.length; i++) out[at + i] = bin.charCodeAt(i); return bin.length; };
    const out = new Uint8Array(res.size);
    let at = fromB64(res.b64, out, 0);
    // files bigger than one message can carry come in parts
    for (let part = 1; at < res.size; part++) {
      const c = await chrome.runtime.sendMessage({ type: 'nx:part', id: res.id, part });
      if (!c?.ok) return { error: 'failed' };
      at += fromB64(c.b64, out, at);
    }
    return { data: out };
  }
  const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90) || 'file';
  const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

  // files/ holds attachments for "Files only" (by date, optionally a folder per person); media/ holds what the HTML shows
  async function downloadMedia(msgs, s, ctl, onStep, extra = []) {
    const wantFiles = s.fmts.includes('files'), wantMedia = s.media;
    const want = new Map();
    const add = (url, info) => { if (url && /^https?:/.test(url) && !want.has(url)) want.set(url, info); };
    if (wantMedia) for (const u of extra) add(u, { name: 'icon.png' });
    for (const m of msgs) {
      for (const a of m.attachments) add(a.url, { att: true, name: a.name || fileName(a.url), person: m.author?.name, ts: m.ts });
      if (!wantMedia) continue;
      if (!s.anon) add(m.author?.avatar, { name: 'avatar.png' });
      for (const x of m.html.matchAll(/<img class="emoji" src="([^"]+)"/g)) add(unesc(x[1]), { name: 'emoji.png' });
      for (const e of m.embeds) { add(e.image, { name: fileName(e.image) }); add(e.thumb, { name: fileName(e.thumb) }); if (e.video) add(e.video, { name: fileName(e.video), att: true }); }
      for (const st of m.stickers) add(st.url, { name: fileName(st.url) });
      for (const r of m.reactions) add(r.url, { name: 'emoji.png' });
    }
    const max = s.maxMB === '0' ? 0 : (+s.maxMB || 50) * 1048576;
    const map = new Map(), files = [], used = new Set();
    let done = 0, skipped = 0, failed = 0, total = 0, i = 0;
    const list = [...want.entries()];
    const pad = (n) => String(n).padStart(2, '0');
    async function one([url, info]) {
      if (ctl.cancelled) return;
      if (total > 1.5 * 1073741824) { skipped++; return; }
      const r = await fetchBytes(url, info.att ? max : 8 * 1048576).catch(() => ({ error: true }));
      done++;
      onStep(done, list.length);
      if (r.skip) { skipped++; return; }
      if (!r.data) { failed++; return; }
      total += r.data.length;
      let name;
      if (info.att && wantFiles) {
        const d = new Date(info.ts);
        name = `files/${s.perPerson ? safe(info.person || 'Unknown') + '/' : ''}${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())} ${safe(info.name)}`;
      } else {
        let ext = (info.name.match(/\.[a-z0-9]{2,5}$/i) || [''])[0] || (url.match(/\.(png|jpe?g|gif|webp|svg|mp4|webm|mov|ogg|mp3|wav)(\?|$)/i)?.[0].replace('?', '') || '');
        name = `media/${String(++i).padStart(4, '0')}-${safe(info.name.replace(/\.[a-z0-9]{2,5}$/i, '')).slice(0, 40)}${ext}`;
      }
      while (used.has(name)) name = name.replace(/(\.[^./]+)?$/, (e) => `-${Math.random().toString(36).slice(2, 5)}${e}`);
      used.add(name);
      files.push({ name, data: r.data });
      map.set(url, name);
    }
    const queue = [...list];
    await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length && !ctl.cancelled) await one(queue.shift()); }));
    return { map, files, skipped, failed };
  }

  // one picture per person who wrote, in full size (animated ones as GIF)
  async function profilePictures(msgs, ctl, onStep) {
    const people = new Map();
    const seen = new Set();
    for (const m of msgs) {
      const a = m.author;
      if (m.type === 'system' || !a?.avatar || seen.has(a.id || a.avatar)) continue;
      seen.add(a.id || a.avatar);
      people.set(a.avatar, a.name || 'Unknown');
    }
    const full = (u) => {
      const x = u.match(/^(https:\/\/cdn\.discordapp\.com\/(?:guilds\/\d+\/users\/\d+\/)?avatars\/\d+\/)(a_)?([0-9a-f]+)/i);
      return x ? `${x[1]}${x[2] || ''}${x[3]}.${x[2] ? 'gif' : 'png'}?size=1024` : u;
    };
    const files = [], used = new Set(), list = [...people];
    let done = 0;
    for (const [u, name] of list) {
      if (ctl.cancelled) break;
      const url = full(u);
      const r = await fetchBytes(url, 8 * 1048576).catch(() => ({}));
      onStep(++done, list.length);
      if (!r.data) continue;
      let f = `profile pictures/${safe(name)}.${/\.gif/.test(url) ? 'gif' : /\.webp/.test(url) ? 'webp' : 'png'}`;
      for (let i = 2; used.has(f); i++) f = f.replace(/( \d+)?(\.\w+)$/, ` ${i}$2`);
      used.add(f);
      files.push({ name: f, data: r.data, url, person: name });
    }
    return files;
  }

  /* ---------- making the files ---------- */
  let assets = null;
  async function loadAssets() {
    if (assets) return assets;
    const get = (p) => fetch(chrome.runtime.getURL(p)).then((r) => r.text());
    const [css, js] = await Promise.all([get('src/viewer/viewer.css'), get('src/viewer/viewer.js')]);
    return (assets = { css, js });
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const ymd = (ts) => { const x = new Date(ts); return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; };
  function baseName(s, m, msgs) {
    const out = (s.name || DEF.name)
      .replace(/\{server\}/g, m.kind === 'dm' ? 'DM' : (m.server || 'Discord')).replace(/\{channel\}/g, title(m).replace(/^#/, ''))
      .replace(/\{date\}/g, ymd(Date.now()))
      .replace(/\{from\}/g, msgs.length ? ymd(msgs[0].ts) : '').replace(/\{to\}/g, msgs.length ? ymd(msgs[msgs.length - 1].ts) : '')
      .replace(/\{count\}/g, String(msgs.length));
    return safe(out.replace(/\s*-\s*-\s*/g, ' - ').replace(/^[\s-]+|[\s-]+$/g, ''));
  }
  const EXT = { html: '.html', txt: '.txt', md: '.md', json: '.json', csv: '.csv', xlsx: '.xlsx' };
  async function buildFiles(res, s, mediaMap, folder) {
    const a = await loadAssets();
    const o = { h24: s.h24, theme: s.theme, anon: s.anon, media: mediaMap, css: a.css, js: a.js };
    const base = baseName(s, res.meta, res.msgs);
    const n = +s.split || 0;
    const parts = [];
    if (n > 0 && res.msgs.length > n) for (let i = 0; i < res.msgs.length; i += n) parts.push(res.msgs.slice(i, i + n));
    else parts.push(res.msgs);
    const files = [];
    for (const f of s.fmts) {
      if (!EXT[f]) continue;
      for (let i = 0; i < parts.length; i++) {
        const m = { ...res.meta, filters: res.filters, part: parts.length > 1 ? { n: i + 1, of: parts.length } : null };
        const name = `${folder}${base}${parts.length > 1 ? ` (part ${i + 1})` : ''}${EXT[f]}`;
        let data;
        if (f === 'html') data = NX.toHTML(m, parts[i], o);
        else if (f === 'txt') data = NX.toTXT(m, parts[i], o);
        else if (f === 'md') data = NX.toMD(m, parts[i], o);
        else if (f === 'json') data = NX.toJSON(m, parts[i], o);
        else if (f === 'csv') data = NX.toCSV(m, parts[i], o);
        else if (f === 'xlsx') data = await NX.toXLSX(m, parts[i], o);
        files.push({ name, data });
      }
    }
    return { files, base };
  }
  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }
  const MIME = { '.html': 'text/html', '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json', '.csv': 'text/csv', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

  /* ---------- the violet glow around the chat while it works ---------- */
  // The panel slides off to the right while it reads; a small tab on the edge brings it back.
  const glow = (() => {
    let el = null, raf = 0, target = null, tab = null, t0 = 0, tick = 0, base = '', count = '';
    const CHECK = '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
    const clock = () => { if (!t0) return ''; const s2 = Math.floor((Date.now() - t0) / 1000); return `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, '0')}`; };
    function place() {
      if (!el) return;
      if (!target?.isConnected) target = scrollerOf(mainList());
      const r = target ? chatRect(target) : null;
      el.style.visibility = r && r.width > 40 && r.height > 40 ? '' : 'hidden';
      if (r && r.width) {
        r.right = r.left + r.width;
        Object.assign(el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        // keep the chip in the part of the chat the panel does not cover
        const host = document.getElementById('nx-host');
        const pr = host && !host.hidden && !host.classList.contains('tucked') ? host.getBoundingClientRect() : null;
        const right = pr && pr.width && pr.left < r.right ? Math.max(r.left + 200, pr.left - 12) : r.right;
        el.style.setProperty('--cx', ((right - r.left) / 2) + 'px');
      }
      raf = requestAnimationFrame(place);
    }
    function render() {
      const c = el?.querySelector('.nx-chip-t');
      if (c && el.dataset.phase !== 'done' && el.dataset.phase !== 'bad') c.textContent = `${base} · ${clock()}`;
      const tt = tab?.querySelector('.nx-tab-t');
      if (tt) tt.textContent = count ? `${count} · ${clock()}` : clock();
    }
    function begin() {
      t0 = Date.now();
      clearInterval(tick);
      tick = setInterval(render, 1000);
      tab?.remove();
      tab = document.createElement('button');
      tab.type = 'button';
      tab.id = 'nx-tab';
      tab.title = 'Show the exporter';
      tab.innerHTML = `<img src="${chrome.runtime.getURL('icons/icon-48.png')}" alt=""><span class="nx-tab-b"><i class="nx-spin"></i><span class="nx-tab-t">0:00</span></span>`;
      tab.addEventListener('click', (e) => { e.stopPropagation(); ui.peek(); });
      document.body.appendChild(tab);
    }
    function start(list) {
      cancelAnimationFrame(raf);
      el?.remove();
      target = scrollerOf(list);
      el = document.createElement('div');
      el.id = 'nx-glow';
      el.dataset.phase = 'read';
      el.innerHTML = '<div class="nx-ring"></div><div class="nx-scan"></div><div class="nx-chip"><span class="nx-chip-i"><i class="nx-spin"></i>' + CHECK + '</span><span class="nx-chip-t">Getting ready</span></div>';
      document.body.appendChild(el);
      render();
      place();
    }
    function text(t, n) { base = t; if (n != null) count = n; render(); }
    function phase(p) { if (el) el.dataset.phase = p; }
    function finish(ok, t) {
      clearInterval(tick);
      const took = clock();
      t0 = 0;
      tab?.classList.add('out');
      const tb = tab; tab = null;
      setTimeout(() => tb?.remove(), 400);
      if (!el) return;
      phase(ok ? 'done' : 'bad');
      const c = el.querySelector('.nx-chip-t');
      if (c) c.textContent = ok && took ? `${t} in ${took}` : t;
      const mine = el;
      setTimeout(() => { if (el === mine) stop(); }, ok ? 2600 : 3200);
    }
    function stop(now) {
      cancelAnimationFrame(raf);
      const e = el;
      el = null;
      if (!e) return;
      if (now) { e.remove(); return; }
      e.classList.add('out');
      setTimeout(() => e.remove(), 450);
    }
    return { begin, start, text, phase, finish, stop, clock };
  })();

  /* ---------- server emojis, read from Discord's emoji picker ---------- */
  // The picker lists every server's emojis under a header with the server's name. It only draws what is in view,
  // so it is scrolled from top to bottom and each emoji is matched to the header above it.
  const PICK = {
    emoji: { root: ['#emoji-picker-tab-panel', '[class*="emojiPicker_"]', '[class*="emojiPicker-"]'], src: /\/emojis\/(\d+)\.(\w+)/,
      tab: ['#emoji-picker-tab', '[role="tab"][id*="emoji"]', '[role="tab"][aria-controls*="emoji"]'] },
    sticker: { root: ['#sticker-picker-tab-panel', '[class*="stickerPicker_"]', '[class*="stickerPicker-"]'], src: /\/stickers\/(\d+)\.(\w+)/,
      tab: ['#sticker-picker-tab', '[role="tab"][id*="sticker"]', '[role="tab"][aria-controls*="sticker"]'] },
  };
  const first = (sels, root = document) => { for (const q of sels) { const el = root.querySelector(q); if (el) return el; } return null; };
  const pickerRoot = (kind = 'emoji') => first(PICK[kind].root);
  const anyPicker = () => pickerRoot('emoji') || pickerRoot('sticker');
  function pickerButton() {
    const area = [...document.querySelectorAll('[class*="channelTextArea"]')].pop();
    // one selector at a time: a list would return the wrapper before the button inside it
    return first(['[class*="emojiButton"] button', 'button[class*="emojiButton"]', '[class*="emojiButton"][role="button"]', '[class*="emojiButton"] [role="button"]', '[class*="emojiButton"]'], area || document)
      || first(['form button[aria-label*="emoji" i]', 'form [role="button"][aria-label*="emoji" i]']);
  }
  const readyRoot = (kind) => { const r = pickerRoot(kind); return r && [...r.querySelectorAll('img')].some((i) => PICK[kind].src.test(i.src)) ? r : null; };
  async function openPicker(kind) {
    if (readyRoot(kind)) return false;
    let opened = false;
    if (!anyPicker()) {
      const btn = pickerButton();
      if (!btn) throw new Error('Open a channel where you can write, then try again. They are read from the emoji picker in the message box.');
      btn.click();
      opened = true;
      for (let i = 0; i < 40 && !anyPicker(); i++) await sleep(150);
      if (!anyPicker()) throw new Error('The emoji picker did not open. Click the smiley in the message box once, then try again.');
    }
    if (!pickerRoot(kind)) first(PICK[kind].tab)?.click();
    for (let i = 0; i < 50; i++) { if (readyRoot(kind)) return opened; await sleep(150); }
    if (opened) await closePicker();
    throw new Error(kind === 'sticker' ? 'No server stickers showed up in the picker. The servers may have none.' : 'No server emojis showed up in the picker.');
  }
  // something still stops the wheel on Discord's own lists (the picker keeps the page from scrolling while it is open)
  function scrollBlocked() {
    const t = first(['[class*="membersWrap"] [class*="scroller"]', '[class*="members_"]', 'nav[class*="guilds"] [class*="scroller"]']) || scrollerOf(mainList());
    if (!t) return false;
    const ev = new WheelEvent('wheel', { deltaY: 10, bubbles: true, cancelable: true, view: window });
    t.dispatchEvent(ev);
    return ev.defaultPrevented;
  }
  // closed the way people close it: a press outside it, then Escape, then the button
  async function closePicker() {
    const tries = [
      () => { const o = { bubbles: true, cancelable: true, view: window, button: 0, clientX: 2, clientY: innerHeight - 2 }; for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) document.body.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o)); },
      () => { const t = anyPicker()?.querySelector('input') || document.activeElement || document.body; t.focus?.(); for (const type of ['keydown', 'keyup']) t.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true })); },
      () => pickerButton()?.click(),
    ];
    for (const t of tries) {
      if (!anyPicker()) break;
      t();
      await sleep(350);
    }
    // the picker is gone but the page still does not scroll: one more Escape, as a person would press
    for (let i = 0; i < 2 && !anyPicker() && scrollBlocked(); i++) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }));
      await sleep(300);
    }
    document.querySelector('[class*="channelTextArea"] [role="textbox"]')?.focus();
    return !anyPicker() && !scrollBlocked();
  }
  function pickerScroller(root) {
    let best = null, most = -1;
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.scrollHeight <= el.clientHeight + 10) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== 'auto' && oy !== 'scroll') continue;
      const n = el.querySelectorAll('img').length;
      if (n > most) { most = n; best = el; }
    }
    return best;
  }
  async function scanPicker(kind, ctl, onStep) {
    const opened = await openPicker(kind);
    let closedOk = true;
    try {
      const root = pickerRoot(kind);
      const sc = pickerScroller(root) || root;
      const found = new Map();
      const collect = () => {
        const heads = [...sc.querySelectorAll('[class*="header"], [class*="Header"], h2, h3')]
          .filter((h) => !h.querySelector('img') && clean(h.textContent) && h.getBoundingClientRect().height < 70)
          .map((h) => ({ top: h.getBoundingClientRect().top, text: clean(h.textContent) }))
          .sort((a, b) => a.top - b.top);
        for (const img of sc.querySelectorAll('img')) {
          const m = (img.currentSrc || img.src || '').match(PICK[kind].src);
          if (!m) continue;
          const top = img.getBoundingClientRect().top;
          let section = '';
          for (const h of heads) if (h.top <= top + 2) section = h.text; else break;
          const id = m[1];
          const btn = img.closest('button, [role="gridcell"], [role="button"], li');
          const name = clean((img.alt || btn?.dataset?.name || img.getAttribute('aria-label') || btn?.getAttribute('aria-label') || '').replace(/^:|:$/g, '')) || kind;
          const e = found.get(id) || { id, name, animated: false, ext: 'png', sections: [] };
          if (/gif/i.test(m[2]) || /animated=true/.test(img.src)) { e.animated = true; e.ext = 'gif'; }
          if (section && !e.sections.includes(section)) e.sections.push(section);
          found.set(id, e);
        }
      };
      sc.scrollTop = 0;
      await sleep(350);
      for (let guard = 0; guard < 2000 && !ctl.cancelled && !ctl.stopped; guard++) {
        while (ctl.paused && !ctl.cancelled) await sleep(200);
        collect();
        onStep(found.size);
        if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) { await sleep(250); collect(); break; }
        sc.scrollTop += Math.max(80, sc.clientHeight * 0.7);
        await sleep(160);
      }
      // "Frequently used" and "Favorites" come first, so the last header an item was seen under is its server
      return { list: [...found.values()].map((e) => ({ ...e, server: e.sections[e.sections.length - 1] || 'Other' })), closed: () => closedOk };
    } finally {
      if (opened) closedOk = await closePicker();
    }
  }
  // Discord stores emojis and stickers by ID; without a size it gives the original upload
  const itemUrl = (kind, e, size) => kind === 'sticker'
    ? `https://media.discordapp.net/stickers/${e.id}.${e.ext}?size=${size || 320}`
    : `https://cdn.discordapp.com/emojis/${e.id}.${e.ext}${size ? `?size=${size}` : ''}`;
  const emojiUrl = (e, size) => e.kind === 'avatar' ? e.url.replace(/size=\d+/, `size=${size || 128}`) : itemUrl(e.kind || 'emoji', e, size);
  let lastEmojis = [];
  async function runEmoji() {
    if (job) return;
    const ctl = { paused: false, stopped: false, cancelled: false };
    job = { ctl, phase: 'read', noTuck: true, t0: Date.now() };
    ui.running(true);
    try {
      const m = meta(mainList());
      const all = S.emojiFrom === 'all' || m.kind === 'dm';
      const kind = S.emojiKind === 'sticker' ? 'sticker' : 'emoji';
      const word = kind === 'sticker' ? 'stickers' : 'emojis';
      ui.progress({ phase: 'Opening the emoji picker', count: '', sub: '', indet: true });
      const scan = await scanPicker(kind, ctl, (n) => ui.progress({ phase: `Reading ${word}`, count: `${num(n)} found`, sub: all ? 'All servers' : m.server, indet: true }));
      const list = scan.list.map((e) => ({ ...e, kind }));
      if (ctl.cancelled) { ui.done({ bad: true, title: 'Cancelled', sub: 'Nothing was saved.' }); return; }
      const want = all ? list : list.filter((e) => e.sections.some((x) => x.toLowerCase() === (m.server || '').toLowerCase()));
      want.sort((x, y) => x.server.localeCompare(y.server) || x.name.localeCompare(y.name, 'en', { numeric: true }));
      if (!want.length) throw new Error(all ? `No server ${word} found in the picker.` : `No ${word} of ${m.server} found. The server may have none, or pick All servers.`);
      job.phase = 'pack';
      const files = [], used = new Set();
      let done = 0, failed = 0;
      const queue = [...want];
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (queue.length && !ctl.cancelled) {
          const e = queue.shift();
          const r = await fetchBytes(itemUrl(kind, e), 8 * 1048576).catch(() => ({ error: true }));
          done++;
          ui.progress({ phase: `Saving ${word}`, count: `${num(done)} of ${num(want.length)}`, sub: '', pct: done / want.length * 100 });
          if (!r.data) { failed++; continue; }
          let name = `${all ? safe(e.server) + '/' : ''}${safe(e.name)}.${e.ext}`;
          while (used.has(name)) name = name.replace(/(-\d+)?(\.\w+)$/, (x, n, ext) => `-${(+(n || '-1').slice(1)) + 1}${ext}`);
          used.add(name);
          files.push({ name, data: r.data });
          e.file = name;
        }
      }));
      if (ctl.cancelled) { ui.done({ bad: true, title: 'Cancelled', sub: 'Nothing was saved.' }); return; }
      files.push({ name: `${word}.json`, data: JSON.stringify({ exporter: 'Nocturne Discord Chat Exporter', exportedAt: new Date().toISOString(), count: want.length,
        [word]: want.map((e) => ({ name: e.name, id: e.id, animated: e.animated, server: e.server, file: e.file || null, url: itemUrl(kind, e) })) }, null, 2) });
      const fileName = safe(`${all ? 'All servers' : m.server} - ${word} - ${ymd(Date.now())}`) + '.zip';
      const blob = NX.zip(files);
      saveBlob(blob, fileName);
      lastEmojis = want;
      const anim = want.filter((e) => e.animated).length;
      const notes = [failed && `${num(failed)} could not be fetched`, !scan.closed() && 'If Discord does not scroll, press Escape once'].filter(Boolean).join(' · ');
      ui.done({ title: kind === 'sticker' ? 'Stickers saved' : 'Emojis saved', file: fileName, sub: `${num(want.length)} ${word}${anim ? ` · ${num(anim)} animated` : ''} · ${NX.size(blob.size)} · in your downloads`, notes });
      addHistory({ when: Date.now(), channel: `${kind === 'sticker' ? 'Stickers' : 'Emojis'} of ${all ? 'all servers' : m.server}`, server: all ? '' : m.server, icon: all ? '' : m.icon, kind: 'emoji', count: want.length, unit: word, fmts: ['zip'], size: blob.size, file: fileName });
    } catch (e) {
      const msg = e?.message || String(e);
      ui.done({ bad: true, title: 'That did not work', sub: /context invalidated|Extension context|receiving end/i.test(msg) ? 'The extension was updated. Reload this Discord tab (F5) and try again.' : msg });
    } finally {
      job = null;
      ui.running(false);
    }
  }

  // profile pictures of everyone who wrote in the open chat
  async function runAvatars() {
    if (job) return;
    const ctl = { paused: false, stopped: false, cancelled: false };
    job = { ctl, phase: 'read', t0: Date.now() };
    ui.running(true);
    const step = (p) => { ui.progress(p); glow.text([p.phase, p.count].filter(Boolean).join(' · '), (p.count || '').replace(/ messages$/, '')); };
    try {
      if (!mainList()) throw new Error('Open a channel or DM first.');
      const m = meta(mainList());
      const s = { ...S, range: 'last', lastN: S.avN, from: '' };
      glow.begin();
      glow.start(mainList());
      const raw = await capture(mainList, s, ctl, (n) => step({ phase: `Reading ${title(m)}`, count: `${num(n)} messages`, sub: 'Finding everyone who wrote', pct: Math.min(100, n / s.lastN * 100) }));
      if (ctl.cancelled) { glow.finish(false, 'Cancelled'); ui.done({ bad: true, title: 'Cancelled', sub: 'Nothing was saved.' }); return; }
      job.phase = 'pack';
      const msgs = raw.sort((a, b) => cmpId(a.id, b.id)).slice(-s.lastN);
      const pics = await profilePictures(msgs, ctl, (d, t) => step({ phase: 'Saving profile pictures', count: `${num(d)} of ${num(t)}`, sub: title(m), pct: d / t * 100 }));
      if (ctl.cancelled) { glow.finish(false, 'Cancelled'); ui.done({ bad: true, title: 'Cancelled', sub: 'Nothing was saved.' }); return; }
      if (!pics.length) throw new Error('No profile pictures found in these messages.');
      const files = pics.map((f) => ({ name: f.name.replace(/^profile pictures\//, ''), data: f.data }));
      files.push({ name: 'profile pictures.json', data: JSON.stringify({ exporter: 'Nocturne Discord Chat Exporter', exportedAt: new Date().toISOString(), chat: title(m), messagesRead: msgs.length, count: pics.length,
        people: pics.map((f) => ({ name: f.person, file: f.name.replace(/^profile pictures\//, ''), url: f.url })) }, null, 2) });
      const fileName = safe(`${m.kind === 'dm' ? title(m) : `${m.server} - ${m.channel}`} - profile pictures - ${ymd(Date.now())}`) + '.zip';
      const blob = NX.zip(files);
      saveBlob(blob, fileName);
      lastEmojis = pics.map((f) => ({ kind: 'avatar', name: f.person, url: f.url }));
      glow.finish(true, `Saved ${num(pics.length)} profile pictures`);
      ui.done({ title: 'Profile pictures saved', file: fileName, sub: `${num(pics.length)} people · from ${num(msgs.length)} messages · ${NX.size(blob.size)} · in your downloads`, notes: ctl.stopped ? 'Stopped early, so it saved who it had found' : '' });
      addHistory({ when: Date.now(), channel: `Profile pictures of ${title(m)}`, server: m.server, icon: m.icon, kind: 'emoji', count: pics.length, unit: 'profile pictures', fmts: ['zip'], size: blob.size, file: fileName });
    } catch (e) {
      glow.finish(false, 'Stopped');
      const msg = e?.message || String(e);
      ui.done({ bad: true, title: 'That did not work', sub: /context invalidated|Extension context|receiving end/i.test(msg) ? 'The extension was updated. Reload this Discord tab (F5) and try again.' : msg });
    } finally {
      job = null;
      ui.running(false);
    }
  }

  /* ---------- one export run ---------- */
  let job = null;
  async function run(kind) {
    if (job) return;
    const s = { ...S, fmts: [...S.fmts], has: [...S.has] };
    const ctl = { paused: false, stopped: false, cancelled: false };
    job = { ctl, phase: 'read', t0: Date.now() };
    ui.running(true);
    const results = [];
    const step = (p) => { ui.progress(p); glow.text([p.phase, p.count].filter(Boolean).join(' · '), (p.count || '').replace(/ messages$/, '')); };
    try {
      let targets = [null];
      if (kind === 'batch') {
        const ids = [...batchPicked];
        targets = batchChannels.filter((c) => ids.includes(c.id));
        if (!targets.length) throw new Error('Pick at least one chat.');
      }
      glow.begin();
      glow.start(s.target === 'thread' && !targets[0] ? threadList() : mainList());

      for (let ti = 0; ti < targets.length && !ctl.cancelled; ti++) {
        const ch = targets[ti];
        const label = targets.length > 1 ? `${ti + 1}/${targets.length} ` : '';
        let raw, m;
        if (ch) {
          step({ phase: `${label}Opening ${ch.name}`, count: '', sub: '', indet: true });
          await openChannel(ch);
          await sleep(500);
          glow.start(mainList());
        }
        if (!ch && s.target === 'pick') {
          raw = [...picked.values()];
          if (!raw.length) throw new Error('Click the messages you want first. They get a violet outline.');
          m = meta(mainList());
        } else {
          const getList = !ch && s.target === 'thread' ? threadList : mainList;
          if (!getList()) throw new Error(s.target === 'thread' ? 'Open a thread first. It shows on the right side of Discord.' : 'Open a channel or DM first.');
          m = meta(getList());
          const goal = s.range === 'last' ? s.lastN : 0;
          raw = await capture(getList, s, ctl, (n, oldest) => step({
            phase: `${label}Reading ${title(m)}`, count: `${num(n)} messages`,
            sub: Number.isFinite(oldest) ? `Back to ${NX.fmt(oldest, s, 'date')}` : '', pct: goal ? Math.min(100, n / goal * 100) : null, indet: !goal,
          }));
          if (ctl.cancelled) break;
          if (m.kind === 'dm' && !m.username) m.username = dmUsername(m.channelId, m.channel);
          if (!ch) toPresent(getList());
        }
        const f = finish(raw, s);
        results.push({ meta: m, msgs: f.msgs, filters: f.filters, folder: targets.length > 1 ? `${safe(title(m).replace(/^#/, ''))}/` : '' });
        if (ctl.stopped || ctl.left) break;
      }
      if (ctl.cancelled) { glow.finish(false, 'Cancelled'); ui.done({ bad: true, title: 'Export cancelled', sub: 'Nothing was saved.' }); return; }
      job.phase = 'pack';
      glow.phase('pack');

      const filesOnly = s.fmts.includes('files');
      const wantMedia = s.media || filesOnly;
      const out = [];
      let skipped = 0, failed = 0, count = 0, pdf = 0, nFiles = 0;
      for (const r of results) {
        count += r.msgs.length;
        let mediaMap = null;
        if (wantMedia) {
          const md = await downloadMedia(r.msgs, s, ctl, (d, t) => step({ phase: 'Saving pictures and files', count: `${num(d)} of ${num(t)}`, sub: title(r.meta), pct: d / t * 100 }), [r.meta.icon]);
          skipped += md.skipped; failed += md.failed; nFiles += md.files.length;
          for (const f of md.files) out.push({ name: r.folder + f.name, data: f.data });
          if (s.media) mediaMap = md.map;
        }
        if (s.avatars && !s.anon) {
          const pics = await profilePictures(r.msgs, ctl, (d, t) => step({ phase: 'Saving profile pictures', count: `${num(d)} of ${num(t)}`, sub: title(r.meta), pct: d / t * 100 }));
          nFiles += pics.length;
          for (const f of pics) out.push({ name: r.folder + f.name, data: f.data });
        }
        step({ phase: 'Making the files', count: `${num(r.msgs.length)} messages`, sub: title(r.meta), indet: true });
        const b = await buildFiles(r, s, mediaMap, r.folder);
        out.push(...b.files);
        r.base = b.base;
        if (s.fmts.includes('pdf') && results.length === 1) {
          const a = await loadAssets();
          await chrome.runtime.sendMessage({ type: 'nx:print', title: b.base, html: NX.toHTML({ ...r.meta, filters: r.filters }, r.msgs, { h24: s.h24, anon: s.anon, print: true, css: a.css }) });
          pdf++;
        }
      }
      if (ctl.cancelled) { glow.finish(false, 'Cancelled'); ui.done({ bad: true, title: 'Export cancelled', sub: 'Nothing was saved.' }); return; }

      let fileName = '', bytes = 0;
      if (out.length === 1 && !out[0].name.includes('/')) {
        const f = out[0], ext = f.name.match(/\.[a-z]+$/)?.[0] || '';
        const blob = new Blob([f.data], { type: MIME[ext] || 'application/octet-stream' });
        fileName = f.name; bytes = blob.size;
        saveBlob(blob, f.name);
      } else if (out.length) {
        const blob = NX.zip(out);
        fileName = (results.length > 1 ? safe(`${results[0].meta.kind === 'dm' ? 'DMs' : results[0].meta.server || 'Discord'} - ${results.length} chats - ${ymd(Date.now())}`) : results[0].base) + '.zip';
        bytes = blob.size;
        saveBlob(blob, fileName);
      }
      const notes = [];
      if (skipped) notes.push(`${num(skipped)} big files left out`);
      if (failed) notes.push(`${num(failed)} files could not be fetched`);
      if (ctl.left) notes.push('You opened another chat, so it saved what it had read up to then');
      if (ctl.stopped && kind === 'batch' && results.length < targets.length) notes.push(`Stopped after ${results.length} of ${targets.length} chats`);
      if (s.fmts.includes('pdf') && results.length > 1) notes.push('PDF is made one chat at a time');
      if (pdf) notes.push('The PDF page opened in a new tab');
      const facts = [`${num(count)} messages`, results.length > 1 && `${results.length} chats`, nFiles && `${num(nFiles)} files`, bytes && NX.size(bytes)].filter(Boolean).join(' · ');
      glow.finish(true, fileName || pdf ? `Saved ${num(count)} messages` : 'Nothing to save');
      ui.done({ title: fileName ? 'Export saved' : pdf ? 'Ready to print' : 'Nothing to save', file: fileName, sub: fileName ? `${facts} · in your downloads` : facts, notes: notes.join(' · ') });
      const first = results[0]?.meta || {};
      addHistory({ when: Date.now(), channel: results.map((r) => title(r.meta)).join(', ').slice(0, 120), server: first.kind === 'dm' ? 'Direct messages' : first.server || '', icon: results.length === 1 ? first.icon || '' : '', kind: first.kind, count, fmts: s.fmts, size: bytes, file: fileName });
    } catch (e) {
      glow.finish(false, 'Stopped');
      const msg = e?.message || String(e);
      ui.done({ bad: true, title: 'That did not work', sub: /context invalidated|Extension context|receiving end/i.test(msg) ? 'The extension was updated. Reload this Discord tab (F5) and try again.' : msg });
    } finally {
      job = null;
      ui.running(false);
    }
  }

  /* ---------- picking messages by hand ---------- */
  const picked = new Map();
  function setPicking(on) {
    document.documentElement.classList.toggle('nx-picking', on);
    if (on) markPicked();
  }
  function markPicked() {
    for (const li of document.querySelectorAll('li[id^="chat-messages-"]')) li.classList.toggle('nx-picked', picked.has(li.id.split('-').pop()));
  }
  document.addEventListener('click', (e) => {
    if (!document.documentElement.classList.contains('nx-picking')) return;
    const li = e.target.closest?.('li[id^="chat-messages-"]');
    if (!li || e.target.closest('#nx-host')) return;
    e.preventDefault(); e.stopPropagation();
    const id = li.id.split('-').pop();
    if (picked.has(id)) picked.delete(id); else { const m = parseLi(li); if (m) picked.set(id, m); }
    li.classList.toggle('nx-picked', picked.has(id));
    ui.refresh();
  }, true);

  /* ---------- several chats in a row ---------- */
  let batchChannels = [];
  const batchPicked = new Set();
  function sidebarChannels() {
    const out = [], seen = new Set();
    for (const a of document.querySelectorAll('a[href^="/channels/"]')) {
      const m = (a.getAttribute('href') || '').match(/^\/channels\/(@me|\d+)\/(\d+)$/);
      if (!m || seen.has(m[2])) continue;
      if (a.closest('ol[data-list-id="chat-messages"], [id^="chat-messages-"], #nx-host, section[class*="title_"]')) continue;
      seen.add(m[2]);
      const name = clean(a.querySelector('[class*="name"]')?.textContent || a.getAttribute('aria-label') || a.textContent).replace(/\s*\((text|voice|announcement|forum)[^)]*\)\s*$/i, '').replace(/,\s*\d+\s+(unread|mention).*$/i, '');
      if (!name) continue;
      out.push({ guild: m[1], id: m[2], dm: m[1] === '@me', name: m[1] === '@me' ? name : `#${name.replace(/^#/, '')}`, icon: m[1] === '@me' ? a.querySelector('img')?.src || '' : '' });
    }
    return out;
  }
  async function openChannel(ch) {
    if (!location.pathname.endsWith('/' + ch.id)) {
      const a = document.querySelector(`a[href="/channels/${ch.guild}/${ch.id}"]`);
      if (!a) throw new Error(`${ch.name} is not in the sidebar any more. Open its server or the DM list and try again.`);
      a.click();
    }
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      const l = mainList();
      if (location.pathname.endsWith('/' + ch.id) && l && (l.querySelector(`li[id^="chat-messages-${ch.id}-"]`) || beginning(scrollerOf(l)))) return;
    }
    if (!location.pathname.endsWith('/' + ch.id)) throw new Error(`Could not open ${ch.name}.`);
  }

  /* ---------- history ---------- */
  function addHistory(h) {
    if (!alive()) return;
    chrome.storage.local.get('nxHistory', ({ nxHistory = [] }) => chrome.storage.local.set({ nxHistory: [h, ...nxHistory].slice(0, 30) }, () => ui.refresh()));
  }

  /* ---------- the panel ---------- */
  const ICON = {
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    alert: '<svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5v.01"/></svg>',
    hash: '<svg viewBox="0 0 24 24"><path d="M9 4 7 20M17 4l-2 16M4.5 9h16M3.5 15h16"/></svg>',
  };
  const FMTS = [
    ['html', 'HTML', 'Discord look, search, AI'], ['pdf', 'PDF', 'To print or share'], ['txt', 'TXT', 'Plain text'], ['md', 'Markdown', 'For notes apps'],
    ['json', 'JSON', 'For tools and code'], ['csv', 'CSV', 'Any spreadsheet'], ['xlsx', 'Excel', 'Sheet with filters'], ['files', 'Files only', 'Pictures and files'],
  ];
  const seg = (key, opts, cls = '') => `<div class="seg ${cls}" data-key="${key}"><i class="pill"></i>${opts.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join('')}</div>`;
  const sw = (key) => `<button type="button" class="sw" role="switch" data-key="${key}" aria-checked="false"><i></i></button>`;
  const avatar = (src, fallback, cls = '') => src ? `<img class="av ${cls}" src="${esc(src)}" alt="">` : `<span class="av av--none ${cls}">${fallback}</span>`;

  const PANEL = `
  <div class="p" role="dialog" aria-label="Nocturne Discord Chat Exporter">
    <div class="hd">
      <img class="logo" src="${chrome.runtime.getURL('icons/icon-48.png')}" width="32" height="32" alt="">
      <b class="hd-t">Nocturne Discord Chat Exporter</b>
      <button type="button" class="x" data-act="close" aria-label="Close">${ICON.close}</button>
    </div>
    <div class="who" id="who"></div>
    <div class="tabs-wrap">${seg('tab', [['export', 'Export'], ['batch', 'Several chats'], ['emoji', 'Media'], ['history', 'History']], 'tabs')}</div>
    <div class="bd" id="bd">
      <section data-pane="export">
        <div class="card">
          <div class="row"><span class="l">Export</span>${seg('target', [['channel', 'This chat'], ['thread', 'Thread'], ['pick', 'I pick']])}</div>
          <p class="hint" data-show="target=pick">Click messages in the chat to pick them. <b id="pickN">0</b> picked. <button type="button" class="link" data-act="clearpick">Clear</button></p>
          <p class="hint" data-show="target=thread">Open the thread on the right side of Discord first.</p>
          <div data-show="target!=pick">
            <div class="row"><span class="l">Messages</span>${seg('range', [['all', 'All'], ['last', 'Latest'], ['dates', 'Dates']])}</div>
            <div class="row" data-show="range=last"><span class="l">How many</span><div class="num"><button type="button" class="num-b" data-step="-1" data-for="lastN" aria-label="Fewer"><svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button><input class="in in--num" type="number" min="1" max="1000000" step="100" data-key="lastN"><button type="button" class="num-b" data-step="1" data-for="lastN" aria-label="More"><svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></button></div></div>
            <div class="row" data-show="range=dates"><span class="l">From</span><div class="dates"><button type="button" class="in datebtn" data-date="from" aria-haspopup="dialog"></button><span>to</span><button type="button" class="in datebtn" data-date="to" aria-haspopup="dialog"></button></div></div>
          </div>
        </div>
        <div class="card">
          <div class="ch"><b>Formats</b><small>Pick one or more. More than one file comes as a ZIP.</small></div>
          <div class="fmts">${FMTS.map(([v, l, d]) => `<button type="button" class="fmt" data-fmt="${v}" aria-pressed="false"><span class="fmt-c">${ICON.check}</span><b>${l}</b><small>${d}</small></button>`).join('')}</div>
          <div class="row row--gap" data-show="fmt:html"><span class="l">HTML colours</span>${seg('theme', [['dark', 'Dark'], ['light', 'Light']])}</div>
        </div>
        <div class="card">
          <div class="swrow"><div><b>Save pictures and files</b><small>Packs them into the ZIP. Without this, pictures load from Discord and stop working after about a day.</small></div>${sw('media')}</div>
          <div class="row row--gap" data-show="media|fmt:files"><span class="l">Skip files over</span>${seg('maxMB', [['10', '10 MB'], ['50', '50 MB'], ['0', 'No limit']])}</div>
          <div class="swrow swrow--gap"><div><b>Profile pictures</b><small>Everyone who wrote in the export, in their own folder, in full size.</small></div>${sw('avatars')}</div>
          <div class="swrow swrow--gap" data-show="fmt:files"><div><b>A folder per person</b><small>For "Files only": each person's files in their own folder.</small></div>${sw('perPerson')}</div>
        </div>
        <details class="card more" data-show="target!=pick">
          <summary><b>Filters</b><small id="filterSum">None</small>${ICON.down}</summary>
          <div class="more-in">
            <div class="row"><span class="l">From</span><input class="in in--wide" data-key="people" placeholder="Names, comma separated" list="nx-people" autocomplete="off"></div>
            <datalist id="nx-people"></datalist>
            <div class="row"><span class="l">Contains</span><input class="in in--wide" data-key="words" placeholder="Words, comma separated" autocomplete="off"></div>
            <div class="l l--block">Only messages with</div>
            <div class="checks">${[['image', 'Pictures'], ['file', 'Files'], ['link', 'Links'], ['embed', 'Embeds'], ['reaction', 'Reactions']].map(([v, l]) => `<button type="button" class="chk" data-has="${v}" aria-pressed="false">${l}</button>`).join('')}</div>
            <div class="swrow swrow--gap"><div><b>Leave out bots and apps</b></div>${sw('noBots')}</div>
            <div class="swrow swrow--gap"><div><b>Leave out system messages</b><small>Joins, pins and boosts.</small></div>${sw('noSystem')}</div>
          </div>
        </details>
        <details class="card more">
          <summary><b>More options</b><small id="moreSum"></small>${ICON.down}</summary>
          <div class="more-in">
            <div class="row"><span class="l">Split every</span>${seg('split', [['0', 'Off'], ['1000', '1k'], ['5000', '5k'], ['10000', '10k']])}</div>
            <div class="swrow swrow--gap"><div><b>24-hour clock</b></div>${sw('h24')}</div>
            <div class="swrow swrow--gap"><div><b>Hide names</b><small>Names become Person 1, Person 2. No avatars or IDs.</small></div>${sw('anon')}</div>
            <div class="row row--gap"><span class="l">File name</span><input class="in in--wide" data-key="name" spellcheck="false"></div>
            <p class="hint hint--tight">You can use {server} {channel} {date} {from} {to} {count}</p>
            <div class="row row--gap"><span class="l">Speed</span>${seg('speed', [['careful', 'Careful'], ['normal', 'Normal'], ['fast', 'Fast']])}</div>
            <p class="hint hint--tight">How fast it scrolls back. Careful suits slow connections and very long chats.</p>
          </div>
        </details>
      </section>

      <section data-pane="batch">
        <div class="card">
          <div class="ch ch--row"><div><b>Chats in the sidebar</b><small>Open a server or the DM list first. Uses the settings from the Export tab.</small></div><button type="button" class="ibtn" data-act="rescan" aria-label="Look again">${ICON.refresh}</button></div>
          <input class="in in--wide in--search" id="bq" placeholder="Search chats" autocomplete="off">
          <div class="blist" id="blist"></div>
          <div class="brow"><button type="button" class="link" data-act="ball">Select all</button><button type="button" class="link" data-act="bnone">Clear</button><span id="bn"></span></div>
        </div>
      </section>

      <section data-pane="emoji">
        <div class="card">
          <div class="ch"><b>Emojis, stickers and profile pictures</b><small id="eDesc"></small></div>
          <div class="row"><span class="l">Save</span>${seg('emojiKind', [['emoji', 'Emojis'], ['sticker', 'Stickers'], ['avatar', 'Profile pictures']])}</div>
          <div class="row" data-show="emojiKind!=avatar"><span class="l">From</span>${seg('emojiFrom', [['server', 'This server'], ['all', 'All servers']])}</div>
          <div class="row" data-show="emojiKind=avatar"><span class="l">Messages to read</span><div class="num"><button type="button" class="num-b" data-step="-1" data-for="avN" aria-label="Fewer"><svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button><input class="in in--num" type="number" min="1" max="1000000" step="100" data-key="avN"><button type="button" class="num-b" data-step="1" data-for="avN" aria-label="More"><svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></button></div></div>
          <p class="hint" id="eHint" hidden>In a DM there is no server, so it saves the emojis of all your servers.</p>
        </div>
        <div class="card" id="eLast" hidden><div class="ch"><b id="eLastT"></b><small>From your last export here</small></div><div class="egrid" id="eGrid"></div></div>
      </section>

      <section data-pane="history">
        <div class="card card--list"><div class="hlist" id="hlist"></div></div>
        <button type="button" class="link link--end" data-act="hclear" id="hclear">Clear history</button>
      </section>
    </div>

    <div class="run" id="run" hidden>
      <div class="run-top"><b id="phase">Starting</b><span id="count"></span></div>
      <div class="track"><i id="bar"></i></div>
      <div class="run-bot"><small id="sub"></small>
        <div class="run-btns" id="runBtns">
          <button type="button" class="ghost" data-act="pause">${ICON.pause}<span>Pause</span></button>
          <button type="button" class="ghost" data-act="stop">Stop and save</button>
          <button type="button" class="ghost ghost--bad" data-act="cancel">Cancel</button>
        </div>
      </div>
    </div>
    <div class="result" id="result" hidden>
      <span class="res-i" id="resI"></span>
      <div class="res-b"><b id="resT"></b><span class="res-f" id="resF"></span><small id="resS"></small><small class="res-n" id="resN"></small>
        <div class="res-rate" id="resR" hidden><small>Glad it works. A rating in the store helps other people find it.</small><span><button type="button" class="rate" data-act="rate">Rate it</button><button type="button" class="link" data-act="norate">Not now</button></span></div></div>
      <button type="button" class="x res-x" data-act="okres" aria-label="Close">${ICON.close}</button>
    </div>

    <div class="ft"><button type="button" class="go" data-act="go" id="go">Export</button></div>
    <div class="foot"><span>Free from Nocturne</span><span class="foot-r"><a href="#" data-act="rate">Rate it</a><a href="https://nocturne.tools" target="_blank" rel="noopener">nocturne.tools</a></span></div>
  </div>`;

  // The panel's styles are read once when the page loads and put inside the panel, so it never shows without them
  let panelCss = '';
  const panelCssReady = alive()
    ? fetch(chrome.runtime.getURL('src/panel.css')).then((r) => r.text()).then((t) => { panelCss = t; }).catch(() => {})
    : Promise.resolve();

  const ui = (() => {
    let host = null, root = null;
    const $ = (s) => root?.querySelector(s);
    const $$ = (s) => [...(root?.querySelectorAll(s) || [])];
    const ro = new ResizeObserver((entries) => entries.forEach((e) => pill(e.target)));

    function build() {
      host = document.createElement('div');
      host.id = 'nx-host';
      root = host.attachShadow({ mode: 'open' });
      // without the styles in hand (very rare), the panel waits hidden until the file has loaded
      root.innerHTML = (panelCss ? `<style>${panelCss}</style>` : `<link rel="stylesheet" href="${chrome.runtime.getURL('src/panel.css')}">`) + PANEL;
      if (!panelCss) {
        host.style.visibility = 'hidden';
        const show = () => { host.style.visibility = ''; $$('.seg').forEach(pill); };
        root.querySelector('link').addEventListener('load', show);
        setTimeout(show, 2500);
      }
      document.body.appendChild(host);
      root.addEventListener('click', onClick);
      root.addEventListener('keydown', calKeys, true);
      root.addEventListener('input', onInput);
      root.addEventListener('change', onInput);
      root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !job) close(); });
      $$('.seg').forEach((s) => ro.observe(s));
      $$('details').forEach((d) => d.addEventListener('toggle', () => requestAnimationFrame(() => $$('.seg').forEach(pill))));
      $('#bq').addEventListener('input', renderBatch);
    }
    async function open() {
      if (!host) { await Promise.race([panelCssReady, sleep(1500)]); if (!host) build(); }
      host.hidden = false;
      host.classList.remove('out', 'tucked');
      if (!job) {
        batchChannels = sidebarChannels();
        // keep only picks that are still in the list
        const ids = new Set(batchChannels.map((c) => c.id));
        for (const id of [...batchPicked]) if (!ids.has(id)) batchPicked.delete(id);
      }
      refresh();
    }
    // a fresh look at the sidebar starts with nothing picked
    function rescan() {
      if (job || !root) return;
      batchChannels = sidebarChannels();
      batchPicked.clear();
      $('#bq').value = '';
      $('#result').hidden = true;
    }
    function close() {
      if (!host) return;
      host.classList.add('out');
      setTimeout(() => { if (host.classList.contains('out')) host.hidden = true; }, 180);
      setPicking(false);
    }
    const toggle = () => (host && !host.hidden && !host.classList.contains('out') && !host.classList.contains('tucked') ? close() : open());
    let userOpened = false, tuckTimer = 0;
    function tuck(on) { if (host) host.classList.toggle('tucked', on); }
    // the edge tab: show the panel, or put it away again
    function peek() {
      if (!host || host.hidden || host.classList.contains('tucked') || host.classList.contains('out')) { open(); tuck(false); userOpened = true; }
      else { tuck(true); userOpened = false; }
    }

    // the sliding pill: measured only when visible, placed without animation the first time
    function pill(segEl) {
      const on = segEl.querySelector('button[aria-pressed="true"]');
      const p = segEl.querySelector('.pill');
      if (!on || !p) return;
      if (!on.offsetWidth) { segEl.dataset.ready = ''; return; }
      const first = !segEl.dataset.ready;
      if (first) p.style.transition = 'none';
      p.style.width = on.offsetWidth + 'px';
      p.style.transform = `translateX(${on.offsetLeft - 3}px)`;
      p.style.opacity = '1';
      if (first) { void p.offsetWidth; p.style.transition = ''; segEl.dataset.ready = '1'; }
    }
    function shown(rule) {
      return rule.split('|').some((r) => {
        if (r.startsWith('fmt:')) return S.fmts.includes(r.slice(4));
        const ne = r.match(/^(\w+)!=(\w+)$/); if (ne) return String(S[ne[1]]) !== ne[2];
        const eq = r.match(/^(\w+)=(\w+)$/); if (eq) return String(S[eq[1]]) === eq[2];
        return !!S[r];
      });
    }
    function renderWho() {
      const list = S.target === 'thread' && threadList() ? threadList() : mainList();
      if (!list) { $('#who').innerHTML = `<span class="av av--none">${ICON.hash}</span><div><b>No chat open</b><small>Open a channel or a DM in Discord</small></div>`; return; }
      const m = meta(list);
      $('#who').innerHTML = m.kind === 'dm'
        ? `${avatar(m.icon, esc((m.channel || '?').slice(0, 1).toUpperCase()), 'av--round')}<div><b>${esc(m.channel)}</b><small>${m.username ? `@${esc(m.username)} · ` : ''}Direct message</small></div>`
        : `${avatar(m.icon, esc(m.serverInitials || (m.server || '?').slice(0, 1)))}<div><b>${esc(m.server || 'Server')}</b><small>${esc(m.channel)}${m.thread ? ' · thread' : ''}</small></div>`;
    }
    function refresh() {
      if (!root) return;
      renderWho();
      for (const segEl of $$('.seg')) {
        const v = String(S[segEl.dataset.key]);
        segEl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      }
      $('.seg[data-key="target"] button[data-v="thread"]').disabled = !threadList();
      $$('.sw').forEach((b) => b.setAttribute('aria-checked', String(!!S[b.dataset.key])));
      $$('input[data-key]').forEach((i) => { if (root.activeElement !== i) i.value = S[i.dataset.key] ?? ''; }); calLabels();
      $$('.fmt').forEach((b) => b.setAttribute('aria-pressed', String(S.fmts.includes(b.dataset.fmt))));
      $$('.chk').forEach((b) => b.setAttribute('aria-pressed', String(S.has.includes(b.dataset.has))));
      $$('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== S.tab; });
      $$('[data-show]').forEach((el) => { el.hidden = !shown(el.dataset.show); });
      $('#pickN').textContent = num(picked.size);
      const fl = [S.people && 'people', S.words && 'words', S.has.length && 'type', S.noBots && 'no bots', S.noSystem && 'no system'].filter(Boolean);
      $('#filterSum').textContent = fl.length ? fl.join(', ') : 'None';
      $('#moreSum').textContent = [S.split !== '0' && `split ${S.split}`, S.anon && 'names hidden', S.speed !== 'normal' && S.speed].filter(Boolean).join(', ');
      const names = new Set();
      for (const el of mainList()?.querySelectorAll('[id^="message-username-"]') || []) names.add(clean(el.textContent));
      $('#nx-people').innerHTML = [...names].slice(0, 60).map((n) => `<option value="${esc(n)}">`).join('');
      const go = $('#go');
      $('.ft').hidden = S.tab === 'history' || !!job;
      const word = S.emojiKind === 'sticker' ? 'stickers' : 'emojis';
      go.textContent = S.tab === 'emoji' && S.emojiKind === 'avatar' ? 'Save profile pictures from this chat' : S.tab === 'emoji' ? (S.emojiFrom === 'all' || meta(mainList()).kind === 'dm' ? `Save ${word} of all servers` : `Save this server's ${word}`) : S.tab === 'batch' ? (batchPicked.size ? `Export ${batchPicked.size} ${batchPicked.size === 1 ? 'chat' : 'chats'}` : 'Pick chats to export')
        : S.target === 'pick' ? (picked.size ? `Export ${num(picked.size)} picked` : 'Pick messages first') : 'Export';
      go.disabled = (S.tab === 'batch' && !batchPicked.size) || (S.tab === 'export' && S.target === 'pick' && !picked.size) || !S.fmts.length;
      setPicking(S.tab === 'export' && S.target === 'pick' && !host.hidden);
      if (S.tab === 'batch') renderBatch();
      if (S.tab === 'history') renderHistory();
      if (S.tab === 'emoji') renderEmoji();
      $$('.seg').forEach(pill);
      requestAnimationFrame(() => $$('.seg').forEach(pill));
    }
    function renderBatch() {
      const term = $('#bq').value.trim().toLowerCase();
      const list = batchChannels.filter((c) => !term || c.name.toLowerCase().includes(term));
      $('#blist').innerHTML = list.length ? list.map((c) => `<button type="button" class="bitem" data-ch="${c.id}" aria-pressed="${batchPicked.has(c.id)}"><span class="box">${ICON.check}</span>${c.dm ? avatar(c.icon, esc(c.name.slice(0, 1).toUpperCase()), 'av--sm av--round') : `<span class="av av--sm av--hash">${ICON.hash}</span>`}<span class="bname">${esc(c.name.replace(/^#/, ''))}</span></button>`).join('')
        : '<p class="empty">No chats found in the sidebar. Open a server or the DM list, then press the refresh button.</p>';
      $('#bn').textContent = batchPicked.size ? `${batchPicked.size} picked` : `${batchChannels.length} chats`;
    }
    function renderEmoji() {
      $('#eDesc').textContent = S.emojiKind === 'avatar'
        ? 'Reads the open chat back from the newest message and saves the profile picture of everyone who wrote, full size, animated ones as GIF.'
        : 'Saves them as pictures in a ZIP, animated ones as GIF, with a list of names. They are read from the emoji picker in the message box, so keep a channel open.';
      $('#eHint').hidden = guildId() !== '@me' || S.emojiKind === 'avatar';
      $('#eLast').hidden = !lastEmojis.length;
      if (!lastEmojis.length) return;
      $('#eLastT').textContent = `${num(lastEmojis.length)} ${{ sticker: 'stickers', avatar: 'profile pictures' }[lastEmojis[0].kind] || 'emojis'}`;
      $('#eGrid').innerHTML = lastEmojis.slice(0, 48).map((e) => `<img src="${esc(emojiUrl(e, 48))}" alt="" title="${esc(e.kind === 'emoji' || !e.kind ? `:${e.name}:` : e.name)}" loading="lazy"${e.kind === 'avatar' ? ' class="round"' : ''}>`).join('') + (lastEmojis.length > 48 ? `<span class="emore">+${num(lastEmojis.length - 48)}</span>` : '');
    }
    function renderHistory() {
      if (!alive()) return;
      chrome.storage.local.get('nxHistory', ({ nxHistory = [] }) => {
        $('#hclear').hidden = !nxHistory.length;
        $('#hlist').innerHTML = nxHistory.length ? nxHistory.map((h) => `<div class="hitem">${h.kind === 'dm' ? avatar(h.icon, esc((h.channel || '?').slice(0, 1).toUpperCase()), 'av--round') : avatar(h.icon, ICON.hash, h.icon ? '' : 'av--hash')}<div class="hitem-b"><b>${esc(h.channel)}</b><small>${num(h.count)} ${h.unit || 'messages'} · ${esc(h.fmts.map((f) => (FMTS.find((x) => x[0] === f) || [0, f])[1]).join(', '))}${h.size ? ` · ${NX.size(h.size)}` : ''}</small></div><time>${esc(new Date(h.when).toLocaleString(undefined, { day: 'numeric', month: 'short' }))}<br>${esc(new Date(h.when).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: !S.h24 }))}</time></div>`).join('')
          : `<div class="empty-state">${ICON.file}<b>No exports yet</b><small>Your exports show up here. The files go to your downloads folder.</small></div>`;
      });
    }
    /* ---------- our own date picker and number stepper (no browser defaults) ---------- */
    let calPop = null, calKey = '', calMonth = null;
    const calYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const calParse = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
    const calNice = (s) => { const d = calParse(s); return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
    const CAL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
    function calLabels() {
      $$('.datebtn').forEach((b) => {
        const k = b.dataset.date, v = S[k];
        b.innerHTML = `<span class="${v ? '' : 'ph'}">${v ? calNice(v) : (k === 'to' ? 'Today' : 'Any day')}</span>${CAL_ICON}`;
        b.setAttribute('aria-label', `${k === 'to' ? 'To' : 'From'}: ${v ? calNice(v) : (k === 'to' ? 'today' : 'any day')}. Pick a date`);
        b.setAttribute('aria-expanded', String(calPop && calKey === k));
      });
    }
    function calClose(focusBack) {
      if (!calPop) return;
      const k = calKey;
      calPop.remove(); calPop = null; calKey = '';
      document.removeEventListener('mousedown', calOutside, true);
      $('#bd')?.removeEventListener('scroll', calOnScroll);
      calLabels();
      if (focusBack) $(`.datebtn[data-date="${k}"]`)?.focus();
    }
    function calOutside(e) {
      const path = e.composedPath();
      if (calPop && !path.includes(calPop) && !path.some((n) => n.classList?.contains('datebtn'))) calClose();
    }
    function calOnScroll() { calClose(); }
    function calOpen(btn) {
      const k = btn.dataset.date;
      if (calPop && calKey === k) { calClose(true); return; }
      calClose();
      calKey = k;
      const sel = calParse(S[k]) || (k === 'from' && calParse(S.to)) || new Date(); // an empty end means today
      calMonth = new Date(sel.getFullYear(), sel.getMonth(), 1);
      calPop = document.createElement('div');
      calPop.className = 'calpop';
      calPop.setAttribute('role', 'dialog');
      calPop.setAttribute('aria-label', k === 'to' ? 'Pick the last day' : 'Pick the first day');
      $('.p').appendChild(calPop);
      calDraw();
      // under the button, or above it when there is no room below
      const p = $('.p').getBoundingClientRect(), r = btn.getBoundingClientRect(), w = calPop.offsetWidth, h = calPop.offsetHeight;
      const left = Math.max(10, Math.min(p.width - w - 10, r.left - p.left));
      const below = r.bottom - p.top + 6, above = r.top - p.top - h - 6;
      calPop.style.left = left + 'px';
      const hd = ($('.hd')?.getBoundingClientRect().bottom || p.top) - p.top + 4; // never over the title bar
      calPop.style.top = (below + h < p.height - 8 ? below : Math.max(hd, above)) + 'px';
      document.addEventListener('mousedown', calOutside, true);
      $('#bd')?.addEventListener('scroll', calOnScroll, { passive: true });
      calLabels();
      calPop.querySelector('.cd[tabindex="0"]')?.focus();
    }
    function calDraw(focusYmd) {
      if (!calPop) return;
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const tKey = calYmd(today), from = S.from || '', to = S.to || '', pick = S[calKey] || '';
      const y = calMonth.getFullYear(), m = calMonth.getMonth();
      const start = new Date(y, m, 1 - ((new Date(y, m, 1).getDay() + 6) % 7)); // weeks start on Monday
      const cells = Math.ceil(((new Date(y, m, 1).getDay() + 6) % 7 + new Date(y, m + 1, 0).getDate()) / 7) * 7; // only the weeks this month needs
      let g = '';
      for (let i = 0; i < cells; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), k = calYmd(d);
        const out = d.getMonth() !== m, future = d > today;
        const inRange = from && k >= from && k <= (to || tKey);
        const cls = ['cd', out && 'out', k === tKey && 'today', inRange && 'in', k === from && 'a', k === (to || '') && 'b'].filter(Boolean).join(' ');
        g += `<button type="button" class="${cls}" data-day="${k}" aria-pressed="${k === pick}" aria-label="${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}" tabindex="-1" ${future ? 'disabled' : ''}>${d.getDate()}</button>`;
      }
      const nextOff = new Date(y, m + 1, 1) > today;
      const wd = [1, 2, 3, 4, 5, 6, 0].map((n) => new Date(2024, 0, n === 0 ? 7 : n).toLocaleDateString(undefined, { weekday: 'narrow' }));
      calPop.innerHTML = `<div class="cal-h"><button type="button" class="cal-nav" data-cm="-1" aria-label="Previous month"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><b>${calMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b><button type="button" class="cal-nav" data-cm="1" aria-label="Next month" ${nextOff ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>
        <div class="cal-w">${wd.map((x) => `<span>${x}</span>`).join('')}</div>
        <div class="cal-g">${g}</div>
        <div class="cal-f"><button type="button" class="link" data-cset="">${calKey === 'to' ? 'Up to today' : 'Any day'}</button><button type="button" class="link" data-cset="${tKey}">Today</button></div>`;
      const f = focusYmd && calPop.querySelector(`.cd[data-day="${focusYmd}"]:not([disabled])`);
      calPop.querySelectorAll('.cd').forEach((b) => { b.tabIndex = -1; });
      const tab = f || calPop.querySelector('.cd[aria-pressed="true"]:not(.out)') || calPop.querySelector('.cd.today:not(.out)') || calPop.querySelector('.cd:not(.out):not([disabled])');
      if (tab) tab.tabIndex = 0;
      if (f) f.focus();
    }
    function calPick(v) {
      const patch = { [calKey]: v };
      // keep the range the right way round
      if (v && calKey === 'from' && S.to && v > S.to) patch.to = v;
      if (v && calKey === 'to' && S.from && v < S.from) patch.from = v;
      calClose(true);
      set(patch);
    }
    // returns true when the click belonged to the date picker or a stepper
    function calClick(e) {
      const db = e.target.closest('.datebtn');
      if (db) { calOpen(db); return true; }
      const st = e.target.closest('[data-step]');
      if (st) {
        const i = $(`input[data-key="${st.dataset.for}"]`);
        const step = +(i?.getAttribute('step') || 1), min = +(i?.min || 1), max = +(i?.max || 1e6);
        const cur = parseInt(S[st.dataset.for], 10) || min;
        // round to the step first, so 6 goes to 10 and not to 16
        const next = +st.dataset.step > 0 ? Math.floor(cur / step) * step + step : Math.ceil(cur / step) * step - step;
        set({ [st.dataset.for]: Math.max(min, Math.min(max, next)) });
        return true;
      }
      if (!calPop || !e.composedPath().includes(calPop)) return false;
      const nav = e.target.closest('[data-cm]');
      if (nav && !nav.disabled) { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + +nav.dataset.cm, 1); calDraw(); calPop.querySelector('.cd[tabindex="0"]')?.focus(); return true; }
      const day = e.target.closest('.cd');
      if (day && !day.disabled) { calPick(day.dataset.day); return true; }
      const cs = e.target.closest('[data-cset]');
      if (cs) { calPick(cs.dataset.cset); return true; }
      return true;
    }
    function calKeys(e) {
      if (!calPop) return;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); calClose(true); return; }
      const cur = e.target.closest?.('.cd');
      if (!cur) return;
      const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!mv) return;
      e.preventDefault(); e.stopPropagation();
      const d = calParse(cur.dataset.day); d.setDate(d.getDate() + mv);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (d > today) return;
      if (d.getMonth() !== calMonth.getMonth() || d.getFullYear() !== calMonth.getFullYear()) calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
      calDraw(calYmd(d));
    }
    function set(patch) {
      Object.assign(S, patch);
      if (alive()) chrome.storage.local.set({ nxSettings: S });
      refresh();
    }
    function onClick(e) {
      if (calClick(e)) return;
      const segB = e.target.closest('.seg button');
      if (segB) { set({ [segB.closest('.seg').dataset.key]: segB.dataset.v }); return; }
      const swB = e.target.closest('.sw');
      if (swB) { set({ [swB.dataset.key]: !S[swB.dataset.key] }); return; }
      const f = e.target.closest('.fmt');
      if (f) {
        const v = f.dataset.fmt;
        const fm = S.fmts.includes(v) ? S.fmts.filter((x) => x !== v) : [...S.fmts, v];
        if (fm.length) set({ fmts: fm });
        return;
      }
      const c = e.target.closest('.chk');
      if (c) { const v = c.dataset.has; set({ has: S.has.includes(v) ? S.has.filter((x) => x !== v) : [...S.has, v] }); return; }
      const bi = e.target.closest('.bitem');
      if (bi) { const id = bi.dataset.ch; if (batchPicked.has(id)) batchPicked.delete(id); else batchPicked.add(id); $('#result').hidden = true; refresh(); return; }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'close') close();
      else if (act === 'rate') { e.preventDefault(); rated(); if (alive()) chrome.runtime.sendMessage({ type: 'nx:rate' }, () => void chrome.runtime.lastError); }
      else if (act === 'norate') rated();
      else if (act === 'go') { if (S.tab === 'emoji') (S.emojiKind === 'avatar' ? runAvatars() : runEmoji()); else run(S.tab === 'batch' ? 'batch' : 'one'); }
      else if (act === 'pause' && job) { job.ctl.paused = !job.ctl.paused; $('[data-act="pause"]').innerHTML = job.ctl.paused ? `${ICON.play}<span>Resume</span>` : `${ICON.pause}<span>Pause</span>`; glow.phase(job.ctl.paused ? 'paused' : 'read'); }
      else if (act === 'stop' && job) job.ctl.stopped = true;
      else if (act === 'cancel' && job) job.ctl.cancelled = true;
      else if (act === 'okres') { $('#result').hidden = true; refresh(); }
      else if (act === 'clearpick') { picked.clear(); markPicked(); refresh(); }
      else if (act === 'rescan') { rescan(); refresh(); }
      else if (act === 'ball') { batchChannels.forEach((ch) => batchPicked.add(ch.id)); refresh(); }
      else if (act === 'bnone') { batchPicked.clear(); refresh(); }
      else if (act === 'hclear') chrome.storage.local.set({ nxHistory: [] }, refresh);
    }
    function onInput(e) {
      const i = e.target.closest('input[data-key]');
      if (!i) return;
      let v = i.value;
      if (i.type === 'number') v = Math.max(1, Math.min(1000000, parseInt(v, 10) || 1));
      Object.assign(S, { [i.dataset.key]: v });
      if (alive()) chrome.storage.local.set({ nxSettings: S });
      if (e.type === 'change') refresh();
    }
    function running(on) {
      if (!root) return;
      $('#run').hidden = !on;
      $('#bd').classList.toggle('locked', on);
      $('.ft').hidden = on || S.tab === 'history';
      clearTimeout(tuckTimer);
      if (on && !job?.noTuck) { userOpened = false; tuckTimer = setTimeout(() => { if (job && !userOpened) tuck(true); }, 900); }
      else tuck(false);
      if (on) { $('#result').hidden = true; $('[data-act="pause"]').innerHTML = `${ICON.pause}<span>Pause</span>`; $('#runBtns').hidden = false; $('#bar').style.width = '2%'; }
      refresh();
    }
    function progress({ phase, count, sub, pct, indet }) {
      if (!root) return;
      $('#phase').textContent = phase;
      const t = job?.t0 ? Math.floor((Date.now() - job.t0) / 1000) : -1;
      $('#count').textContent = [count, t >= 0 && `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`].filter(Boolean).join(' · ');
      $('#sub').textContent = sub || '';
      const bar = $('#bar');
      bar.parentElement.classList.toggle('indet', !!indet);
      if (!indet && pct != null) bar.style.width = Math.max(2, pct) + '%';
      $('#runBtns').hidden = job?.phase === 'pack';
    }
    function done(r) {
      if (!root) return;
      const box = $('#result');
      box.hidden = false;
      box.classList.toggle('bad', !!r.bad);
      box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
      $('#resI').innerHTML = r.bad ? ICON.alert : ICON.check;
      $('#resT').textContent = r.title || '';
      $('#resF').hidden = !r.file;
      $('#resF').innerHTML = r.file ? `${ICON.file}<span>${esc(r.file)}</span>` : '';
      $('#resS').textContent = r.sub || '';
      $('#resN').textContent = r.notes || '';
      $('#resN').hidden = !r.notes;
      $('#resR').hidden = true;
      // after the third saved export, ask once for a rating
      if (!r.bad && r.file && alive()) chrome.storage.local.get('nxRate', ({ nxRate = { n: 0, asked: false } }) => {
        nxRate.n += 1;
        chrome.storage.local.set({ nxRate });
        if (nxRate.n >= 3 && !nxRate.asked && root) $('#resR').hidden = false;
      });
    }
    function rated() { $('#resR').hidden = true; if (alive()) chrome.storage.local.get('nxRate', ({ nxRate = { n: 0 } }) => chrome.storage.local.set({ nxRate: { ...nxRate, asked: true } })); }
    return { open, close, toggle, peek, refresh, rescan, running, progress, done };
  })();

  /* ---------- a button in Discord's channel header ---------- */
  const HBTN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.2 3.3c-.5.4-1.3 0-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 7.5v5m0 0-2-2m2 2 2-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function injectHeader() {
    const bar = document.querySelector('section[class*="title_"] [class*="toolbar_"], [class*="upperContainer"] [class*="toolbar_"]');
    if (!bar || bar.querySelector('.nx-hbtn')) return;
    const b = document.createElement('div');
    b.className = 'nx-hbtn';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('aria-label', 'Export chat');
    b.title = 'Export chat';
    b.innerHTML = HBTN;
    b.addEventListener('click', (e) => { e.stopPropagation(); ui.toggle(); });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui.toggle(); } });
    bar.prepend(b);
  }
  let moTimer = 0;
  new MutationObserver(() => {
    clearTimeout(moTimer);
    moTimer = setTimeout(() => {
      injectHeader();
      if (document.documentElement.classList.contains('nx-picking')) markPicked();
    }, 250);
  }).observe(document.body, { childList: true, subtree: true });

  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) {
      const otherServer = location.pathname.split('/')[2] !== lastPath.split('/')[2];
      lastPath = location.pathname;
      if (!job) {
        picked.clear();
        // another server or the DM list: its own sidebar, nothing picked
        if (otherServer) setTimeout(() => { if (!job) { ui.rescan(); ui.refresh(); } }, 700);
        ui.refresh();
      }
    }
  }, 600);

  /* ---------- start ---------- */
  if (alive()) {
    chrome.storage.local.get('nxSettings', ({ nxSettings }) => { S = { ...DEF, ...(nxSettings || {}) }; if (!Array.isArray(S.fmts) || !S.fmts.length) S.fmts = ['html']; if (!Array.isArray(S.has)) S.has = []; });
    chrome.runtime.sendMessage({ type: 'nx:hello' }).catch(() => {});
    chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === 'nx:toggle') ui.toggle(); });
  }
  injectHeader();
})();
