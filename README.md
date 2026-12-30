<p align="center">
  <img src="docs/banner.png" alt="Nocturne Discord Chat Exporter, a free browser extension that saves Discord chats as files" width="100%">
</p>

# Nocturne Discord Chat Exporter

A free Chrome extension that saves Discord chats as files: HTML that looks like Discord and works offline, PDF, Excel, CSV, JSON, Markdown or plain text. Pictures, avatars, emojis and stickers come along, so the export still works when Discord's links expire.

It reads the chat you have open in your browser. No token, no login and no message limit.

[Website](https://nocturne.tools/extensions/chat-exporter?utm_medium=readme&utm_campaign=discord-chat-exporter) · [Report a problem](../../issues)

<p align="center">
  <img src="docs/screenshots/1.webp" alt="The export panel open next to a Discord channel, with format and date options" width="80%">
</p>

## What it does

- Export the open channel, DM or thread or just the messages you click.
- All messages, the latest N or a date range. It scrolls back through the chat by itself and you can pause, stop and save or cancel.
- Pick several formats at once and they come in one ZIP.
- The HTML export has search, a person picker, a calendar of active days, a picture viewer, playable videos and a dark and light theme. Its stats show who talks most, a weekday and hour heatmap, streaks, reply times and top words.
- Filters: from certain people, containing words, only messages with pictures, files, links or reactions, without bots.
- Export several chats in one go, one folder per chat.
- Save a server's emojis and stickers or the profile pictures of the people who wrote in the chat. There is no export of a server's whole member list, on purpose.
- Ask AI in the HTML export, with your own key from Gemini, Groq, OpenRouter, Mistral, OpenAI, Claude, DeepSeek or a local model in Ollama or LM Studio. The key stays in that browser.

<p align="center">
  <img src="docs/screenshots/2.webp" alt="An HTML export that looks like Discord, opened in the browser without internet" width="49%">
  <img src="docs/screenshots/4.webp" alt="Several channels ticked in the sidebar for one export" width="49%">
</p>

## Install

1. Download this repository: on GitHub click Code, then Download ZIP (on GitLab: Code, then zip). Unzip it to a folder you keep.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`) and turn on Developer mode.
3. Click Load unpacked and pick the unzipped folder, the one with `manifest.json` in it.
4. Open Discord in the browser and go to a chat and click the export button next to the channel name.

Or clone it:

```
git clone https://github.com/nocturne-tools/discord-chat-exporter.git
```

There is no build step: the folder is the extension. To update, download or pull again and press reload on `chrome://extensions`.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Settings and the list of your last exports, in this browser only. |
| Discord and its CDN | Reading the chat you have open and saving its pictures into the export. |

That's all. Nothing is sent anywhere unless you use Ask AI in an export and then only to the provider you picked.

## How it's built

Plain JavaScript, Manifest V3, no framework and no build step.

| Path | What's in it |
| --- | --- |
| `src/content.js` | Reads messages from the page, scrolls back, filters and draws the panel in a shadow root so it never mixes with Discord's styles. |
| `src/export.js` | Turns messages into HTML, TXT, Markdown, JSON, CSV and XLSX, plus a small ZIP writer. |
| `src/viewer/` | The script and styles copied into every HTML export: search, calendar, stats, AI, theme. |
| `src/background.js` | Fetches pictures the page can't read itself and opens the PDF page. |
| `print/` | The Save as PDF page. |
| `popup/` | Shown when you click the toolbar button outside Discord. |

To work on it, load the folder unpacked, change a file and press reload on `chrome://extensions`.

## License

MIT, see [LICENSE](LICENSE).

## More from Nocturne

- [Discord Translator](https://nocturne.tools/extensions/translator?utm_medium=readme&utm_campaign=discord-chat-exporter) translates messages, images and voice messages in the chat.
- [Discord Message Deleter](https://nocturne.tools/extensions/message-deleter?utm_medium=readme&utm_campaign=discord-chat-exporter) deletes your own messages and reactions.

Made by the team behind [Nocturne](https://nocturne.tools/?utm_medium=readme&utm_campaign=discord-chat-exporter). Not affiliated with or endorsed by Discord Inc.
