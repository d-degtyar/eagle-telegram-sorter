# Eagle Plugin Center listing

Copy for the submission form, checked against Eagle's [review criteria](https://developer.eagle.cool/plugin-api/plugin-review/criteria). Keep it in sync with the plugin.

**Name:** Telegram Sorter (15 characters; limit 30 characters / 6 words)

**Keywords (max 6):** telegram, export, obsidian, notion, karakeep, sort

**Description** (limit 200 characters):

Sort an exported Telegram channel post by post: media to Eagle, links and notes to Obsidian, Notion, Karakeep or a folder. Requires a JSON export made in Telegram Desktop.

**Introduction:**

Telegram Sorter helps you clear out a Telegram channel you use as a scrapbook. It opens an export of the channel, shows one post at a time, and you decide where it goes. Nothing is sent until you press a button.

What you need:
- Telegram Desktop, to export the channel. The plugin reads the export from your disk; it does not sign in to Telegram and does not change the channel.
- Nothing else for Eagle. Obsidian, Notion, Karakeep and a local folder are optional.

Get started:
1. In Telegram Desktop, open the channel → ⋮ → Export chat history. Tick Photos, Videos and Files, and set Format to "Machine-readable JSON".
2. Open the plugin, click "Open export…" and pick the exported folder.
3. For each post, press a key:
- E: add its photos, videos and files to Eagle, in a folder named after the channel, with the text as the note, hashtags as tags, and a link. A post with links and no media becomes Eagle bookmarks.
- O, N, K, F: send it to Obsidian, Notion, Karakeep or a folder, if you turned them on in Settings.
- Del: move it to the plugin's Trash. This only hides it in the plugin.
- Space: go to the next post.

You can edit the title, text, tags and links before sending. Progress is saved in the export folder, so you can stop and continue later, and a post is not sent to the same app twice by accident.

Optional apps:
- Obsidian: a Markdown note per post in your vault, with its files. No account needed.
- Folder: the files with a Markdown note beside them, for OrcaBox or any app that reads a folder.
- Notion: needs a free Notion account and an integration token. Sends text, links and tags; files are not uploaded.
- Karakeep: needs your own Karakeep server and an API key.

Files and data:
- The plugin adds new items to Eagle. It does not change or delete existing items or the files of the export.
- It writes a progress file (telegram-sorter-state.json) into the export folder and a settings file (.eagle-telegram-sorter.json) into your user folder. The settings file holds the Notion token and Karakeep key as plain text. Delete both files after uninstalling if you do not need them.
- It connects to Eagle's local API (localhost:41595). Post content is sent to api.notion.com or to your Karakeep address only if you set them up and press their button. No analytics.

Voice messages, audio and stickers are skipped. The interface is in English. Not affiliated with Telegram.

Source and help: https://github.com/d-degtyar/eagle-telegram-sorter

**Change Log (0.1.0):**

Initial release.
- Sort a Telegram Desktop JSON export post by post, with single-key shortcuts.
- Send media and links to Eagle, and links and notes to Obsidian, Notion, Karakeep or a folder.
- Edit the title, text, tags and links before sending.
- Saved progress, Trash with restore, light and dark theme.

**Support contact:** https://github.com/d-degtyar/eagle-telegram-sorter/issues

**Support the project:** https://www.patreon.com/c/d_degtyar

**Cover:** `docs/store/cover-1800x1200.png` (minimum was 1560 × 1040 for the first plugin)

**Screenshots** (`docs/store/`, 2080 × 1520, made-up data):
1. `1-sort-media-dark.png`
2. `2-links-and-notes-dark.png`
3. `3-sort-media-light.png`
4. `4-choose-apps.png`
5. `5-start.png`

**Notes for the reviewer:**

No account is needed to test the main flow.
1. Download and unzip the sample export (made-up posts): https://github.com/d-degtyar/eagle-telegram-sorter/releases/download/v0.1.0/sample-telegram-export.zip
2. Open the plugin, click "Open export…" and select the unzipped folder.
3. Press E: the photo and the video are added to Eagle in the folder "Telegram · Sample channel".
4. Press Space, then E: the two links are added as bookmarks.
5. Optional: in Settings (gear icon) tick Folder, choose any empty folder, press Done, then F.
Notion needs a free Notion account and Karakeep a self-hosted server (https://karakeep.app). Both are optional and off by default.
