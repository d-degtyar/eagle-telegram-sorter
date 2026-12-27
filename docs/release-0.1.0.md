# Реліз v0.1.0: кроки

## 1. Перевірка у справжньому Eagle

1. Злий гілку в `main`.
2. GitHub → **Actions** → **Build release archive** → **Run workflow**. Коли запуск стане зеленим, відкрий його й завантаж **packages** внизу сторінки. Усередині два архіви: плагін і вигаданий експорт.
3. Розпакуй обидва. В Eagle видали стару версію Telegram Sorter зі списку плагінів, тоді **Developer Options → Import Local Project** → папка `eagle-telegram-sorter` з архіву. Саме з архіву, а не папка репозиторію: Eagle пакує все, що в ній лежить.
4. Відкрий вигаданий експорт і перевір:
   - `E` на першому пості: фото й відео з'явились в Eagle, з тегами й нотаткою;
   - `E` на другому пості: дві закладки в тій самій папці Eagle;
   - Obsidian і Folder: нотатка й файли з'явились у вибраних папках;
   - Notion і Karakeep: кнопка Test у Settings, тоді один пост (якщо користуєшся);
   - «Send again», закриття і повторне відкриття плагіна.

## 2. Пакунок

В Eagle: панель плагінів (клавіша `P`) → правий клік на Telegram Sorter → **Pack Plugin** → зберегти як `eagle-telegram-sorter.eagleplugin`. Видали локальну версію, встанови цей файл і ще раз натисни `E` на одному пості. У магазин іде саме він.

## 3. Реліз на GitHub

1. **Releases → Draft a new release**.
2. **Choose a tag** → введи `v0.1.0` → **Create new tag on publish**, target `main`.
3. Назва: `Telegram Sorter 0.1.0`. Опис: текст нижче.
4. Перетягни в поле файлів `eagle-telegram-sorter.eagleplugin`.
5. **Publish release**. За хвилину GitHub сам додасть `eagle-telegram-sorter.zip` і `sample-telegram-export.zip`. Перевір, що всі три файли на місці: на архів з прикладом веде посилання для рев'юера.

## 4. Eagle Plugin Center

Submit → Submit Plugin → завантаж `.eagleplugin`. Усі поля, обкладинка, скриншоти й нотатки для рев'юера: [eagle-marketplace.md](eagle-marketplace.md). Подавай після кроку 3, інакше посилання на приклад не працюватиме.

---

## Текст релізу

Sort an exported Telegram channel into Eagle, post by post.

- **Media to Eagle**: a folder per channel, the text as note, hashtags as tags, a link back to the post. Posts with only links become bookmarks.
- **Links and notes to the app you use**: Obsidian, Notion, Karakeep, or any folder (for example one that OrcaBox watches). All optional.
- **Edit before sending**: title, text, tags and links.
- **Stop any time**: progress is saved next to the export, and a post is not sent to the same app twice by accident.
- **Private**: it reads a Telegram Desktop export from your disk, never signs in to Telegram, and has no analytics.

### Install

**Option 1.** Download `eagle-telegram-sorter.eagleplugin` and open it with Eagle.

**Option 2.** Download `eagle-telegram-sorter.zip`, unzip it into a folder you will keep, then in Eagle choose **Developer Options → Import Local Project** and select that folder.

No export at hand? `sample-telegram-export.zip` has two made-up posts to try.

Requires Eagle 4 and, for your own channel, Telegram Desktop. How to export and set up the apps: [README](https://github.com/d-degtyar/eagle-telegram-sorter#readme).
