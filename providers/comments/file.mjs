// Default provider: comments you exported or copied into a CSV or JSON file.
// Author names are never read: replies do not need them.
import { readRows } from '../tabular.mjs';

const COLUMNS = {
  workId: ['work id'],
  videoId: ['video id'],
  title: ['video title'],
  platform: ['platform'],
  commentId: ['comment id'],
  text: ['comment', 'text'],
};

export default {
  name: 'file',
  async fetch({ path, platform }) {
    return readRows(path, COLUMNS).map((row, i) => {
      const out = { ...row, platform: (row.platform ?? platform)?.toLowerCase() };
      for (const [field, hint] of [['platform', 'pass --platform'], ['commentId', 'add "comment id"'], ['text', 'add "comment"']]) {
        if (!out[field]) throw new Error(`row ${i + 1}: no ${field} (${hint})`);
      }
      return out;
    });
  },
};
