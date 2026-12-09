// Not implemented. Use the "file" provider with an export from the platform.
const stub = (name, why) => ({
  name,
  async fetch() {
    throw new Error(`${name} is a stub: ${why} Download an export and run "shortforge metrics import <file>".`);
  },
});

// A read-only scope exists (video.list), but it gives no watch time or retention
// and needs an app reviewed by TikTok.
//   https://developers.tiktok.com/doc/tiktok-api-v2-video-list/
//   https://developers.tiktok.com/doc/tiktok-api-scopes/
export const tiktok = stub('tiktok', 'the Display API is not wired up.');

// Instagram insights have their own permissions; the Facebook video insights
// page also asks for a permission that can write.
//   https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights
//   https://developers.facebook.com/docs/graph-api/reference/video/video_insights/
export const meta = stub('meta', 'no read-only path was confirmed for both Instagram and Facebook.');
