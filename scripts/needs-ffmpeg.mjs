// The Windows job installs no FFmpeg. It says so with SHORTFORGE_SKIP_FFMPEG, and
// only then are the tests that need FFmpeg skipped, each with this reason.
// Anywhere else a missing FFmpeg still fails them.
export const needsFfmpeg = { skip: process.env.SHORTFORGE_SKIP_FFMPEG === '1' && 'needs FFmpeg, which this job does not install' };
