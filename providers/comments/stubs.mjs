// Not implemented. Use the "file" provider.
const stub = (name, why) => ({
  name,
  async fetch() {
    throw new Error(`${name} is a stub: ${why} Put the comments in a file and run "shortforge comments triage <file>".`);
  },
});

// No comment scope for ordinary apps; only the Research API lists comments.
//   https://developers.tiktok.com/doc/tiktok-api-scopes/
//   https://developers.tiktok.com/doc/research-api-specs-query-video-comments
export const tiktok = stub('tiktok', 'TikTok documents no comment access for creators.');

// The Instagram comment permission also creates, hides and deletes comments.
//   https://developers.facebook.com/docs/instagram-platform/comment-moderation
//   https://developers.facebook.com/docs/permissions/
export const meta = stub('meta', 'the comment permissions found also allow writing.');
