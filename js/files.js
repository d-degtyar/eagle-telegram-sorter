// Saves a post as a Markdown note with its media next to it, for Obsidian and
// for any app that reads or watches a folder (OrcaBox, Finder, Dropbox…).
(function (root) {
  const fs = require('fs');
  const path = require('path');
  const core = root.TelegramSorterCore;

  // Never overwrites: a note saved earlier may have been edited since.
  function freeName(folder, name, extensions) {
    for (let copy = 1; ; copy++) {
      const candidate = copy === 1 ? name : `${name} v${copy}`;
      if (!extensions.some(extension => fs.existsSync(path.join(folder, candidate + extension)))) return candidate;
    }
  }

  // sources: [{ from, kind }] with absolute paths. Returns the note's path.
  async function savePost(chat, post, sources, { root: base, subfolder = '', obsidian = false }) {
    // Not created when missing: the drive may be unplugged.
    if (!fs.existsSync(base)) throw new Error(`The folder ${base} is not there. Choose it again in Settings.`);
    const folder = path.join(base, subfolder, core.safeName(chat.name) || 'Telegram');
    const mediaFolder = obsidian ? path.join(folder, 'attachments') : folder;
    await fs.promises.mkdir(folder, { recursive: true });
    if (sources.length) await fs.promises.mkdir(mediaFolder, { recursive: true });
    const noteName = freeName(folder, core.noteName(chat, post), ['.md']);
    const written = [];
    try {
      const files = [];
      for (const [index, source] of sources.entries()) {
        const extension = path.extname(source.from).toLowerCase();
        const stem = sources.length > 1 ? `${noteName} ${String(index + 1).padStart(2, '0')}` : noteName;
        const name = freeName(mediaFolder, stem, [extension]) + extension;
        const target = path.join(mediaFolder, name);
        await fs.promises.copyFile(source.from, target, fs.constants.COPYFILE_EXCL);
        written.push(target);
        files.push({ kind: source.kind, name, link: name });
      }
      const note = path.join(folder, `${noteName}.md`);
      await fs.promises.writeFile(note, core.markdownNote(chat, post, files, { obsidian }), { flag: 'wx' });
      return note;
    } catch (error) {
      // Leave nothing half-saved, so the post can simply be sent again.
      for (const file of written) await fs.promises.unlink(file).catch(() => {});
      throw new Error(error.code === 'ENOSPC' ? 'The disk is full.' : error.code === 'EACCES' || error.code === 'EPERM' ? `No permission to write to ${folder}.` : error.message);
    }
  }

  root.TelegramSorterFiles = { savePost };
  if (typeof module === 'object' && module && module.exports) module.exports = root.TelegramSorterFiles;
})(globalThis);
