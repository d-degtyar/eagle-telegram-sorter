# Changelog

## 0.1.0

First release.

- Open a Telegram Desktop JSON export and sort it post by post. `E` sends a post's media to Eagle (a folder per channel, the text as note, hashtags as tags, a link back to the post). A post with links and no media becomes Eagle bookmarks.
- Links and notes go to the apps you turn on in Settings: Obsidian (`O`), Notion (`N`), Karakeep (`K`) or any folder (`F`), for example one that OrcaBox watches. None of them is required.
- `Del` moves a post to an in-plugin Trash with restore and a list of Telegram links for deleting posts by hand.
- Edit before sending: title, text, tags and links. Edits are saved with the progress and can be reset.
- Progress is saved next to the export. A post is not sent to the same app twice unless you choose **Send again**; if a part of a post fails, only that part is sent again; a newer export of the same channel continues where the last one stopped.
- Albums are merged back into one post. Stickers, voice and audio are skipped and counted; files missing from the export are flagged.
- Sending runs in the background, so you can go on to the next post.
- Light and dark theme that follow Eagle. Media sits beside the text in a wide window and above it in a narrow one.

Moved here from [Local Social Media Archiver](https://github.com/d-degtyar/Local-Social-Media-Archiver), with its history.
