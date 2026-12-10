// What a network's spec needs from an MP4, read from its boxes (ISO/IEC 14496-12)
// without FFmpeg: duration, frame size and the codec of each track. Enough to
// refuse a file locally before anything is sent; it decodes nothing.

function* boxes(buffer, start = 0, end = buffer.length) {
  let at = start;
  while (at + 8 <= end) {
    let size = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) return;
      size = Number(buffer.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) return;
    yield { type, start: at + header, end: at + size };
    at += size;
  }
}

const child = (buffer, box, type) => box && [...boxes(buffer, box.start, box.end)].find((b) => b.type === type);
const path = (buffer, box, ...types) => types.reduce((b, type) => child(buffer, b, type), box);

/** { seconds, width, height, video, audio } or null when it is not a readable MP4. */
export function probeMp4(buffer) {
  try {
    return read(buffer);
  } catch {
    // A truncated box reads past its end: not a file a network would take.
    return null;
  }
}

function read(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  const top = [...boxes(buffer)];
  const moov = top.find((b) => b.type === 'moov');
  if (!top.some((b) => b.type === 'ftyp') || !moov) return null;
  const mvhd = child(buffer, moov, 'mvhd');
  if (!mvhd) return null;
  const v1 = buffer[mvhd.start] === 1;
  const timescale = buffer.readUInt32BE(mvhd.start + (v1 ? 20 : 12));
  const duration = v1 ? Number(buffer.readBigUInt64BE(mvhd.start + 24)) : buffer.readUInt32BE(mvhd.start + 16);
  const info = { seconds: timescale ? duration / timescale : 0, width: 0, height: 0, video: null, audio: null };
  for (const trak of [...boxes(buffer, moov.start, moov.end)].filter((b) => b.type === 'trak')) {
    const hdlr = path(buffer, trak, 'mdia', 'hdlr');
    const stsd = path(buffer, trak, 'mdia', 'minf', 'stbl', 'stsd');
    if (!hdlr || !stsd || stsd.start + 16 > stsd.end) continue;
    const handler = buffer.toString('latin1', hdlr.start + 8, hdlr.start + 12);
    const codec = buffer.toString('latin1', stsd.start + 12, stsd.start + 16);
    if (handler === 'vide' && !info.video) {
      info.video = codec;
      const tkhd = child(buffer, trak, 'tkhd');
      if (tkhd) {
        info.width = buffer.readUInt32BE(tkhd.end - 8) / 65536;
        info.height = buffer.readUInt32BE(tkhd.end - 4) / 65536;
      }
    } else if (handler === 'soun' && !info.audio) {
      info.audio = codec;
    }
  }
  return info;
}
