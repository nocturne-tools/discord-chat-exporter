/* Nocturne Discord Chat Exporter: turns captured messages into files.
   No Discord access here, only data in and files out. content.js does the reading.

   A message looks like this:
   { id, ts, edited, type: 'default'|'system', link,
     author: { id, name, avatar, bot, color },
     html, md, text,
     reply: { id, name, text } | null,
     attachments: [{ url, name, size, kind: 'image'|'video'|'audio'|'file' }],
     embeds: [{ color, author, title, url, desc, descText, fields: [{ name, value }], image, thumb, footer }],
     stickers: [{ name, url }], reactions: [{ emoji, url, count }], thread: { name, count } | null } */
'use strict';

var NX = (() => {
  const enc = new TextEncoder();

  /* ---------- ZIP (stored, no compression: pictures are already compressed) ---------- */
  const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(files) {
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const name = enc.encode(f.name);
      const crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(h, name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(c, name);
      offset += 30 + name.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, size, true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, e], { type: 'application/zip' });
  }

  /* ---------- helpers ---------- */
  const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  function fmt(ts, o = {}, kind = 'full') {
    const d = new Date(ts);
    const opt = { hour12: !o.h24 };
    if (kind === 'time') return d.toLocaleTimeString(undefined, { ...opt, hour: '2-digit', minute: '2-digit' });
    if (kind === 'day') return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (kind === 'date') return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    if (kind === 'long') return d.toLocaleString(undefined, { ...opt, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${o.h24 === false ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : `${pad(d.getHours())}:${pad(d.getMinutes())}`}`;
  }
  const size = (b) => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const num = (n) => n.toLocaleString('en-US');
  const local = (o, url) => (url && o.media?.get(url)) || url || '';
  const range = (msgs) => msgs.length ? [msgs[0].ts, msgs[msgs.length - 1].ts] : [0, 0];

  function stats(msgs) {
    const people = new Map(), days = new Map();
    let files = 0, links = 0;
    for (const m of msgs) {
      const d0 = dayKey(m.ts); days.set(d0, (days.get(d0) || 0) + 1);
      files += m.attachments.length;
      if (/https?:\/\//.test(m.text)) links++;
      if (m.type === 'system') continue;
      const k = m.author?.id || m.author?.name || '?';
      const p = people.get(k) || { name: m.author?.name || 'Unknown', color: m.author?.color || '', count: 0 };
      p.count++; people.set(k, p);
    }
    const top = [...people.values()].sort((a, b) => b.count - a.count);
    const busiest = [...days.entries()].sort((a, b) => b[1] - a[1])[0];
    return { people: top, days: [...days.entries()].sort(), files, links, busiest };
  }

  /* ---------- HTML ---------- */
  const SV = (d, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const IC = {
    search: SV('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    x: SV('<path d="M6 6l12 12M18 6 6 18"/>'),
    people: SV('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>'),
    cal: SV('<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    chart: SV('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    moon: SV('<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>'),
    spark: SV('<path d="M12 3.5 13.8 9a2 2 0 0 0 1.2 1.2l5.5 1.8-5.5 1.8a2 2 0 0 0-1.2 1.2L12 20.5 10.2 15a2 2 0 0 0-1.2-1.2L3.5 12 9 10.2A2 2 0 0 0 10.2 9z"/>'),
    chev: SV('<path d="m6 9 6 6 6-6"/>', 'i chev'),
    file: SV('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
    sys: SV('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  };
  function msgHTML(m, prev, o) {
    const grouped = prev && m.type !== 'system' && prev.type !== 'system' && !m.reply && !m.forwarded && prev.author?.id === m.author?.id && prev.author?.name === m.author?.name
      && m.ts - prev.ts < 7 * 60000 && dayKey(m.ts) === dayKey(prev.ts);
    const who = esc(m.author?.name || 'Unknown');
    const color = m.author?.color ? ` style="color:${esc(m.author.color)}"` : '';
    const akey = esc(m.author?.id || m.author?.name || '');
    if (m.type === 'system') {
      return `<div class="msg sys" id="m${m.id}" data-a="${akey}" data-d="${dayKey(m.ts)}"><span class="sys-i">${IC.sys}</span><div class="body"><span class="text">${m.html || esc(m.text)}</span> <time title="${esc(fmt(m.ts, o, 'long'))}">${esc(fmt(m.ts, o))}</time></div></div>`;
    }
    let h = `<div class="msg${grouped ? ' cont' : ''}" id="m${m.id}" data-a="${akey}" data-d="${dayKey(m.ts)}">`;
    if (grouped) h += `<time class="side" title="${esc(fmt(m.ts, o, 'long'))}">${esc(fmt(m.ts, o, 'time'))}</time>`;
    else h += m.author?.avatar && !o.anon ? `<img class="av" src="${esc(local(o, m.author.avatar))}" alt="" loading="lazy">` : `<span class="av av--none">${esc((m.author?.name || '?').slice(0, 1).toUpperCase())}</span>`;
    h += '<div class="body">';
    if (m.reply) h += `<a class="reply" href="#m${esc(m.reply.id)}" data-to="${esc(m.reply.id)}"><b>@${esc(m.reply.name || 'Unknown')}</b> <span>${esc((m.reply.text || 'Click to see the message').slice(0, 140))}</span></a>`;
    if (!grouped) h += `<div class="head"><span class="name"${color}>${who}</span>${m.author?.bot ? '<span class="bot">APP</span>' : ''}<time title="${esc(fmt(m.ts, o, 'long'))}">${esc(fmt(m.ts, o))}</time></div>`;
    if (m.forwarded) h += '<div class="fwd">Forwarded</div>';
    if (m.html) {
      let html = m.html;
      // emoji pictures inside the text point to the saved copies (one pass per message, not one per file)
      if (o.media?.size) html = html.replace(/src="([^"]+)"/g, (all, u) => { const p = o.media.get(unesc(u)); return p ? `src="${esc(p)}"` : all; });
      h += `<div class="text">${html}${m.edited ? ` <span class="edited" title="${esc(fmt(m.edited, o, 'long'))}">(edited)</span>` : ''}</div>`;
    }
    if (m.attachments.length) {
      h += '<div class="att">';
      for (const a of m.attachments) {
        const u = esc(local(o, a.url));
        if (a.kind === 'image') h += `<a class="img" href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${esc(a.name)}" loading="lazy"></a>`;
        else if (a.kind === 'video') h += `<video class="vid" src="${u}" controls preload="metadata"></video>`;
        else if (a.kind === 'audio') h += `<div class="file"><span class="file-i">${IC.file}</span><span><b>${esc(a.name || 'Voice message')}</b><audio src="${u}" controls preload="none"></audio></span></div>`;
        else h += `<a class="file" href="${u}" target="_blank" rel="noopener"><span class="file-i">${IC.file}</span><span><b>${esc(a.name || 'File')}</b>${a.size ? `<small>${esc(a.size)}</small>` : ''}</span></a>`;
      }
      h += '</div>';
    }
    for (const e of m.embeds) {
      // a link that is only a picture or video (gifs, image links) shows like an attachment, without the embed box
      if ((e.image || e.video) && !e.author && !e.title && !e.desc && !e.fields?.length && !e.footer) {
        h += e.video ? `<div class="att"><video class="vid" src="${esc(local(o, e.video))}" controls preload="metadata" loop${e.image ? ` poster="${esc(local(o, e.image))}"` : ''}></video></div>`
          : `<div class="att"><a class="img" href="${esc(local(o, e.image))}" target="_blank" rel="noopener"><img src="${esc(local(o, e.image))}" alt="" loading="lazy"></a></div>`;
        continue;
      }
      h += `<div class="embed"${e.color ? ` style="border-color:${esc(e.color)}"` : ''}><div class="embed-in">`;
      if (e.author) h += `<div class="e-author">${esc(e.author)}</div>`;
      if (e.title) h += e.url ? `<a class="e-title" href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : `<div class="e-title">${esc(e.title)}</div>`;
      if (e.desc) h += `<div class="e-desc">${e.desc}</div>`;
      if (e.fields?.length) h += `<div class="e-fields">${e.fields.map((f) => `<div><b>${esc(f.name)}</b><span>${esc(f.value)}</span></div>`).join('')}</div>`;
      if (e.video) h += `<video class="e-vid" src="${esc(local(o, e.video))}" controls preload="metadata"${e.image ? ` poster="${esc(local(o, e.image))}"` : ''}></video>`;
      else if (e.image) h += `<img class="e-img" src="${esc(local(o, e.image))}" alt="" loading="lazy">`;
      if (e.footer) h += `<div class="e-foot">${esc(e.footer)}</div>`;
      h += `</div>${e.thumb && !e.image ? `<img class="e-thumb" src="${esc(local(o, e.thumb))}" alt="" loading="lazy">` : ''}</div>`;
    }
    for (const s of m.stickers) h += `<img class="sticker" src="${esc(local(o, s.url))}" alt="${esc(s.name)}" title="${esc(s.name)}" loading="lazy">`;
    if (m.thread) h += `<div class="thread">Thread: <b>${esc(m.thread.name)}</b>${m.thread.count ? ` · ${esc(m.thread.count)}` : ''}</div>`;
    if (m.reactions.length) h += `<div class="reacts">${m.reactions.map((r) => `<span class="react">${r.url ? `<img src="${esc(local(o, r.url))}" alt="${esc(r.emoji)}" title="${esc(r.emoji)}">` : esc(r.emoji)}<b>${r.count}</b></span>`).join('')}</div>`;
    return h + '</div></div>';
  }

  // Compact copy of the chat for the viewer's stats and AI. Plain text only.
  function viewerData(meta, msgs, o) {
    const people = [], idx = new Map(), byId = new Map();
    msgs.forEach((m, i) => byId.set(m.id, i));
    const out = msgs.map((m) => {
      const k = m.author?.id || m.author?.name || '?';
      let p = idx.get(k);
      if (p == null) {
        p = people.length; idx.set(k, p);
        people.push({ k, n: m.author?.name || 'Unknown', c: m.author?.color || '', av: o.anon ? '' : local(o, m.author?.avatar), b: m.author?.bot ? 1 : 0 });
      }
      const bits = [m.text || ''];
      for (const a of m.attachments) bits.push(`[${a.kind === 'image' ? 'picture' : a.kind}: ${a.name || 'file'}]`);
      for (const e of m.embeds) bits.push(`[embed: ${[e.author, e.title, e.descText].filter(Boolean).join(' · ').slice(0, 300)}]`);
      for (const s of m.stickers) bits.push(`[sticker: ${s.name}]`);
      const r = { i: m.id, t: m.ts, p, x: bits.filter(Boolean).join(' ').slice(0, 4000) };
      if (m.type === 'system') r.s = 1;
      if (m.reply?.id && byId.has(m.reply.id)) r.r = byId.get(m.reply.id);
      const k2 = m.reactions.reduce((a, b) => a + (+b.count || 0), 0); if (k2) r.k = k2;
      const im = m.attachments.filter((a) => a.kind === 'image' || a.kind === 'video').length; if (im) r.im = im;
      const f = m.attachments.length - im; if (f) r.f = f;
      if (m.edited) r.e = 1;
      return r;
    });
    return { v: 1, meta: { kind: meta.kind || (meta.server ? 'server' : 'dm'), server: meta.server || '', channel: meta.channel || '', username: meta.username || '', channelId: meta.channelId || '', exported: Date.now(), h24: !!o.h24 }, people, m: out };
  }

  function toHTML(meta, msgs, o) {
    const [first, last] = range(msgs);
    const dm = meta.kind === 'dm' || (!meta.kind && !meta.server);
    const title = dm ? `${meta.channel}${meta.username ? ` (@${meta.username})` : ''}` : `${meta.channel} · ${meta.server}`;
    const span = msgs.length ? (dayKey(first) === dayKey(last) ? fmt(first, o, 'date') : `${fmt(first, o, 'date')} to ${fmt(last, o, 'date')}`) : 'No messages';
    let body = '', prev = null, day = '';
    for (const m of msgs) {
      const d = dayKey(m.ts);
      if (d !== day) { body += `<div class="day" data-day="${d}"><span>${esc(fmt(m.ts, o, 'day'))}</span></div>`; day = d; prev = null; }
      body += msgHTML(m, prev, o);
      prev = m;
    }
    const icon = meta.icon && !(o.anon && dm) ? `<img class="chat-i${dm ? ' round' : ''}" src="${esc(local(o, meta.icon))}" alt="">`
      : `<span class="chat-i chat-i--none${dm ? ' round' : ''}">${esc((dm ? meta.channel : meta.serverInitials || meta.server || '#').slice(0, 2))}</span>`;
    const h1 = dm ? `${esc(meta.channel)}${meta.username ? ` <small>@${esc(meta.username)}</small>` : ''}` : `${esc(meta.channel)} <small>${esc(meta.server)}</small>`;
    const tools = o.print ? '' : `<div class="tools">
    <label class="search">${IC.search}<input id="q" type="search" placeholder="Search messages" autocomplete="off" spellcheck="false"><span class="qn" id="qn"></span><button class="qx" id="qx" type="button" aria-label="Clear search" hidden>${IC.x}</button></label>
    <button class="tb" id="whoBtn" type="button" aria-haspopup="listbox" aria-expanded="false">${IC.people}<span class="val" id="whoVal">Everyone</span>${IC.chev}</button>
    <button class="tb" id="calBtn" type="button" aria-haspopup="dialog" aria-expanded="false">${IC.cal}<span>Go to date</span></button>
    <button class="tb" id="statsBtn" type="button" aria-pressed="false">${IC.chart}<span>Stats</span></button>
    <button class="tb tb--ai" id="aiBtn" type="button" aria-pressed="false">${IC.spark}<span>Ask AI</span></button>
    <button class="tb tb--icon" id="themeBtn" type="button" aria-label="Light or dark" title="Light or dark">${IC.moon}</button>
  </div>`;
    const data = o.print ? '' : `<script type="application/json" id="nx-data">${JSON.stringify(viewerData(meta, msgs, o)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>`;
    return `<!DOCTYPE html>
<html lang="en" data-theme="${o.theme === 'light' || o.print ? 'light' : 'dark'}"${o.print ? ' class="print"' : msgs.length > 4000 ? ' class="big"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Nocturne Discord Chat Exporter">
<title>${esc(title)}</title>
<style>${o.css || ''}</style>
</head>
<body>
<header class="top">
  <div class="top-l">${icon}
    <div><h1>${h1}</h1><p>${dm ? 'Direct messages · ' : ''}${num(msgs.length)} messages · ${esc(span)}${meta.part ? ` · part ${meta.part.n} of ${meta.part.of}` : ''}</p></div>
  </div>
  ${tools}
</header>
<main class="log" id="log">${body || '<p class="empty">No messages matched.</p>'}</main>
<footer class="foot">Exported ${esc(fmt(Date.now(), o, 'long'))} with <a href="https://nocturne.tools" target="_blank" rel="noopener">Nocturne Discord Chat Exporter</a>${meta.filters ? ` · Filters: ${esc(meta.filters)}` : ''}</footer>
${data}
${o.print ? '' : `<script>${o.js || ''}</script>`}
</body>
</html>`;
  }

  /* ---------- plain text and markdown ---------- */
  function header(meta, msgs, o, line) {
    const [a, b] = range(msgs);
    return [line, meta.kind === 'dm' || !meta.server ? `Chat:     ${meta.channel}${meta.username ? ` (@${meta.username})` : ''} (direct messages)` : `Server:   ${meta.server}\nChannel:  ${meta.channel}`, `Messages: ${num(msgs.length)}${msgs.length ? `  (${fmt(a, o)} to ${fmt(b, o)})` : ''}`,
      `Exported: ${fmt(Date.now(), o)} with Nocturne Discord Chat Exporter`, ...(meta.filters ? [`Filters:  ${meta.filters}`] : []), line, ''].join('\n');
  }
  function toTXT(meta, msgs, o) {
    const line = '='.repeat(62);
    let out = header(meta, msgs, o, line) + '\n';
    for (const m of msgs) {
      out += `[${fmt(m.ts, o)}] ${m.author?.name || 'Unknown'}${m.author?.bot ? ' [APP]' : ''}${m.type === 'system' ? ' (system)' : ''}\n`;
      if (m.reply) out += `  ↪ reply to ${m.reply.name || 'Unknown'}: ${(m.reply.text || '').slice(0, 100)}\n`;
      if (m.text) out += m.text + (m.edited ? ' (edited)' : '') + '\n';
      if (m.attachments.length) out += '{Attachments}\n' + m.attachments.map((a) => local(o, a.url)).join('\n') + '\n';
      for (const e of m.embeds) out += `{Embed}\n${[e.author, e.title, e.url, e.descText, ...(e.fields || []).map((f) => `${f.name}: ${f.value}`), e.footer].filter(Boolean).join('\n')}\n`;
      if (m.stickers.length) out += `{Stickers}\n${m.stickers.map((s) => s.name).join(', ')}\n`;
      if (m.reactions.length) out += `{Reactions}\n${m.reactions.map((r) => `${r.emoji} (${r.count})`).join('  ')}\n`;
      if (m.thread) out += `{Thread} ${m.thread.name}\n`;
      out += '\n';
    }
    return out;
  }
  function toMD(meta, msgs, o) {
    const [a, b] = range(msgs);
    let out = `# ${meta.channel}\n\n${meta.server ? `**${meta.server}** · ` : ''}${num(msgs.length)} messages${msgs.length ? ` · ${fmt(a, o, 'date')} to ${fmt(b, o, 'date')}` : ''}\n\n`;
    let day = '';
    for (const m of msgs) {
      const d = dayKey(m.ts);
      if (d !== day) { out += `\n## ${fmt(m.ts, o, 'day')}\n\n`; day = d; }
      out += `**${(m.author?.name || 'Unknown').replace(/\*/g, '\\*')}**${m.author?.bot ? ' `APP`' : ''} · ${fmt(m.ts, o, 'time')}${m.edited ? ' · edited' : ''}\n`;
      if (m.reply) out += `> ↪ **${m.reply.name || 'Unknown'}**: ${(m.reply.text || '').slice(0, 100).replace(/\n/g, ' ')}\n\n`;
      if (m.md) out += m.md + '\n';
      for (const at of m.attachments) out += at.kind === 'image' ? `![${at.name || 'image'}](${encodeURI(local(o, at.url))})\n` : `[${at.name || 'file'}](${encodeURI(local(o, at.url))})\n`;
      for (const e of m.embeds) out += `> ${[e.author && `*${e.author}*`, e.title && (e.url ? `[${e.title}](${e.url})` : `**${e.title}**`), e.descText, ...(e.fields || []).map((f) => `**${f.name}:** ${f.value}`)].filter(Boolean).join('\n> ').replace(/\n(?!>)/g, '\n> ')}\n`;
      if (m.reactions.length) out += m.reactions.map((r) => `${r.emoji} ${r.count}`).join(' · ') + '\n';
      out += '\n';
    }
    return out;
  }

  /* ---------- data ---------- */
  function toJSON(meta, msgs, o) {
    const [a, b] = range(msgs);
    return JSON.stringify({
      exporter: 'Nocturne Discord Chat Exporter', exportedAt: new Date().toISOString(),
      kind: meta.kind || null, server: meta.server || null, channel: meta.channel, username: meta.username || null, channelId: meta.channelId || null, url: meta.url || null,
      filters: meta.filters || null, messageCount: msgs.length,
      dateRange: msgs.length ? { from: new Date(a).toISOString(), to: new Date(b).toISOString() } : null,
      messages: msgs.map((m) => ({
        id: m.id, type: m.type, timestamp: new Date(m.ts).toISOString(), timestampEdited: m.edited ? new Date(m.edited).toISOString() : null,
        author: { id: m.author?.id || null, name: m.author?.name || null, isBot: !!m.author?.bot, color: m.author?.color || null, avatarUrl: o.anon ? null : local(o, m.author?.avatar) || null },
        content: m.text, contentMarkdown: m.md,
        reference: m.reply ? { messageId: m.reply.id || null, author: m.reply.name || null, preview: m.reply.text || null } : null,
        attachments: m.attachments.map((x) => ({ kind: x.kind, fileName: x.name, size: x.size || null, url: local(o, x.url) })),
        embeds: m.embeds.map((e) => ({ author: e.author || null, title: e.title || null, url: e.url || null, description: e.descText || null, color: e.color || null, fields: e.fields || [], image: local(o, e.image) || null, thumbnail: local(o, e.thumb) || null, footer: e.footer || null })),
        stickers: m.stickers.map((s) => ({ name: s.name, url: local(o, s.url) })),
        reactions: m.reactions.map((r) => ({ emoji: r.emoji, emojiUrl: local(o, r.url) || null, count: r.count })),
        thread: m.thread || null, link: o.anon ? null : m.link || null,
      })),
    }, null, 2);
  }

  const COLS = ['Date', 'Time', 'Author', 'Author ID', 'Message', 'Attachments', 'Reactions', 'Reply to', 'Edited', 'Message ID', 'Link'];
  function rows(msgs, o) {
    return msgs.map((m) => {
      const d = new Date(m.ts);
      return [dayKey(m.ts), `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, m.author?.name || '', o.anon ? '' : m.author?.id || '',
        [m.text, ...m.embeds.map((e) => [e.title, e.descText].filter(Boolean).join(': '))].filter(Boolean).join('\n'),
        m.attachments.map((a) => local(o, a.url)).join('\n'), m.reactions.map((r) => `${r.emoji} ${r.count}`).join(' '),
        m.reply ? `${m.reply.name || ''}: ${(m.reply.text || '').slice(0, 80)}` : '', m.edited ? 'yes' : '', m.id, o.anon ? '' : m.link || ''];
    });
  }
  function toCSV(meta, msgs, o) {
    // a cell starting with = + - @ would run as a formula in Excel, so it gets a leading apostrophe
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return '\uFEFF' + [COLS, ...rows(msgs, o)].map((r) => r.map(cell).join(',')).join('\r\n');
  }
  async function toXLSX(meta, msgs, o) {
    // cut first, then escape, so an escape code is never cut in half (Excel would call the file broken)
    const x = (s) => esc(String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').slice(0, 32000).replace(/[\uD800-\uDBFF]$/, ''));
    const col = (i) => String.fromCharCode(65 + i);
    const data = [COLS, ...rows(msgs, o)];
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/><col min="3" max="3" width="20" customWidth="1"/><col min="4" max="4" width="20" customWidth="1"/><col min="5" max="5" width="70" customWidth="1"/><col min="6" max="6" width="40" customWidth="1"/><col min="7" max="11" width="18" customWidth="1"/></cols>
<sheetData>${data.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"${ri === 0 ? ' s="1"' : ci === 4 ? ' s="2"' : ''}><is><t xml:space="preserve">${x(v)}</t></is></c>`).join('')}</row>`).join('')}</sheetData>
<autoFilter ref="A1:K${data.length}"/></worksheet>`;
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${x((meta.channel || 'Chat').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Chat')}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" applyFont="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', data: sheet },
    ];
    return new Uint8Array(await zip(files).arrayBuffer());
  }

  return { zip, crc32, esc, fmt, size, num, dayKey, stats, toHTML, toTXT, toMD, toJSON, toCSV, toXLSX };
})();
