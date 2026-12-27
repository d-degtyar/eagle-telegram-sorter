# Telegram Sorter for Eagle

Sort an exported Telegram channel into Eagle, post by post.

![Telegram Sorter: a post with its media, text and tags, and a button for each app](docs/store/1-sort-media-dark.png)

Decide where each post goes: media to Eagle, links and notes to Obsidian, Notion, Karakeep or any folder, the rest to Trash. Nothing is sent until you press a button.

Made for your own channels used as a scrapbook. It reads a Telegram Desktop export, so it never signs in to Telegram and never changes the channel.

## Install

1. Download `eagle-telegram-sorter.zip` from [Releases](../../releases) and unzip it into a folder you will keep.
2. In Eagle, open the plugin menu, choose **Developer Options → Import Local Project**, and select the unzipped folder (the one with `manifest.json`).

You need [Eagle](https://eagle.cool/) 4 and Telegram Desktop for the export. To try the plugin without a channel, download `sample-telegram-export.zip` from the same release.

## Export a channel

1. In **Telegram Desktop**, open the channel → ⋮ → **Export chat history**.
2. Tick **Photos**, **Videos** and **Files** (add **Video messages** or **GIFs** if you want them); set **Format** to **Machine-readable JSON**.
3. Export. You get a folder with `result.json` and the media folders.

## Sort

Open **Telegram Sorter** in Eagle, click **Open export…** and pick the exported folder. For each post:

| Key | Action |
|---|---|
| `E` | **Eagle**: every photo, video and file, into a folder named `Telegram · <channel>`. The text is the note, hashtags become tags, and the item links to the post (or the first link in it). A post with links and no media becomes Eagle bookmarks. |
| `O` `N` `K` `F` | **Obsidian**, **Notion**, **Karakeep**, **Folder**: the ones you turn on in Settings |
| `Del` | **Trash**: hides the post here. Restore it from the Trash tab. |
| `Space` / `→` | Next unsorted post |
| `←` | Previous post (including ones already sorted) |

One post can go to several apps. Keys work in any keyboard layout.

**Edit before sending.** The title, text, tags and links on the card are editable: remove text you do not want, drop tags (including the default `telegram` and channel tags) or add your own, and switch off links that should not be sent. Edits save as you type; **Reset edits** brings back the exported post. Press `Esc` to leave a field so the single-key shortcuts work again.

**Progress** is saved in `telegram-sorter-state.json` inside the export folder, so you can stop and continue later. A post is not sent to the same app twice unless you click **Send again**. Export the channel again later and the new export continues from the last one, as long as the earlier export folder is still in its place.

**Trash does not delete anything in Telegram.** The Trash tab can copy the `t.me/c/…` links of trashed posts, so you can open each one and delete it in Telegram yourself.

## Apps for links and notes

All optional. Open **⚙ Settings** and tick the ones you use.

| App | What a post becomes | Set up |
|---|---|---|
| **Obsidian** | A Markdown note in `Telegram/<channel>`, with its photos and files in `attachments` (can be turned off) | Choose your vault folder |
| **Notion** | A subpage, or a row if you point it at a database. Text, links and tags; files stay on your computer. Database columns named Tags, URL and Date are filled | Create an internal integration at [notion.so/profile/integrations](https://www.notion.so/profile/integrations), connect it to the page (••• → Connections), then paste its token and the page link |
| **Karakeep** | A bookmark per link with the text as its note; a post without links becomes a text note | Your server's address, for example `http://192.168.1.10:3000`, and an API key from Karakeep → Settings → API Keys |
| **Folder** | The post's files with a Markdown note beside them, in a folder per channel | Choose a folder. [OrcaBox](https://github.com/GarryGit888/OrcaBox-Release) indexes folders itself: pick one it already watches |

Notes already in Obsidian or the folder are never overwritten.

## Privacy

Everything runs on your computer. The plugin reads the export from disk and talks to Eagle through its local API (`localhost:41595`). A post leaves the computer only when you send it to an app that is elsewhere: to Notion (`api.notion.com`), or to the Karakeep address you entered. No analytics and no other servers.

Settings, including the Notion token and the Karakeep API key as plain text, are stored only on this computer, in `.eagle-telegram-sorter.json` in your user folder. If your Karakeep address starts with `http://`, posts and the key travel unencrypted, which is fine at home but not over the internet.

## Development

Import this folder in Eagle as a local project. `js/core.js` (the export parser and what each app receives) has no Eagle or UI dependencies.

```sh
node test/core.test.js                                              # parser, notes, Notion
npm i --no-save electron playwright && node test/e2e.js             # the whole plugin in Electron, with stand-in servers
node scripts/store-images.js                                        # docs/store
bash scripts/package.sh                                             # dist/*.zip
```

## Related

[Local Social Media Archiver](https://github.com/d-degtyar/Local-Social-Media-Archiver): a Chrome extension that saves posts from Instagram, Pinterest, YouTube and other sites to Eagle.

If the plugin saves you time, you can support it on [Patreon](https://www.patreon.com/c/d_degtyar).

Not affiliated with Telegram, Eagle or the other apps named here.

## License

[MIT](LICENSE)
