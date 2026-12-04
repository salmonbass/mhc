import muxjs from 'mux.js';

interface Mp4Box {
  type: string;
  start: number;
  headerSize: number;
  end: number;
  data: Uint8Array;
  raw: Uint8Array;
}

interface SampleMeta {
  duration: number;
  size: number;
  ctsOffset: number;
  isSync: boolean;
}

interface ChunkMeta {
  data: Uint8Array;
  sampleCount: number;
  offsetPlaceholderPos: number;
}

interface CollectedTrack {
  trackId: number;
  handlerType: string;
  timescale: number;
  tkhd: Uint8Array;
  mdhd: Uint8Array;
  hdlr: Uint8Array;
  mediaInfoBox: Uint8Array; // vmhd / smhd / nmhd
  dinfBox: Uint8Array;
  stsdBox: Uint8Array;
  samples: SampleMeta[];
  chunks: ChunkMeta[];
  totalDuration: number;
}

function readU32(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function readI32(buf: Uint8Array, off: number): number {
  return (buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
}

function readU64(buf: Uint8Array, off: number): number {
  const hi = readU32(buf, off);
  const lo = readU32(buf, off + 4);
  return hi * 4294967296 + lo;
}

function writeU32(buf: Uint8Array, off: number, val: number): void {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function writeI32(buf: Uint8Array, off: number, val: number): void {
  writeU32(buf, off, val >>> 0);
}

function writeU64(buf: Uint8Array, off: number, val: number): void {
  const hi = Math.floor(val / 4294967296);
  const lo = val >>> 0;
  writeU32(buf, off, hi);
  writeU32(buf, off + 4, lo);
}

function asciiTag(buf: Uint8Array, off: number): string {
  return String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3]);
}

function parseBoxes(buf: Uint8Array, start = 0, end = buf.length): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = readU32(buf, pos);
    const type = asciiTag(buf, pos + 4);
    let headerSize = 8;
    if (size === 1 && pos + 16 <= end) {
      size = readU64(buf, pos + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    boxes.push({
      type,
      start: pos,
      headerSize,
      end: pos + size,
      data: buf.subarray(pos + headerSize, pos + size),
      raw: buf.subarray(pos, pos + size),
    });
    pos += size;
  }
  return boxes;
}

function makeBox(type: string, ...parts: Uint8Array[]): Uint8Array {
  let payloadLen = 0;
  for (const p of parts) payloadLen += p.length;
  const out = new Uint8Array(8 + payloadLen);
  writeU32(out, 0, out.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  let offset = 8;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function makeFullBox(type: string, version: number, flags: number, payload: Uint8Array): Uint8Array {
  const header = new Uint8Array(4);
  header[0] = version & 0xff;
  header[1] = (flags >>> 16) & 0xff;
  header[2] = (flags >>> 8) & 0xff;
  header[3] = flags & 0xff;
  return makeBox(type, header, payload);
}

function cloneBox(raw: Uint8Array): Uint8Array {
  const copy = new Uint8Array(raw.length);
  copy.set(raw);
  return copy;
}

function buildStts(samples: SampleMeta[]): Uint8Array {
  const runs: Array<{ count: number; delta: number }> = [];
  for (const s of samples) {
    const d = Math.max(0, Math.round(s.duration));
    const last = runs[runs.length - 1];
    if (last && last.delta === d) last.count += 1;
    else runs.push({ count: 1, delta: d });
  }
  const payload = new Uint8Array(4 + runs.length * 8);
  writeU32(payload, 0, runs.length);
  let off = 4;
  for (const r of runs) {
    writeU32(payload, off, r.count);
    writeU32(payload, off + 4, r.delta);
    off += 8;
  }
  return makeFullBox('stts', 0, 0, payload);
}

function buildCtts(samples: SampleMeta[]): Uint8Array | null {
  let hasNonZero = false;
  let hasNegative = false;
  const runs: Array<{ count: number; offset: number }> = [];
  for (const s of samples) {
    const offVal = Math.round(s.ctsOffset);
    if (offVal !== 0) hasNonZero = true;
    if (offVal < 0) hasNegative = true;
    const last = runs[runs.length - 1];
    if (last && last.offset === offVal) last.count += 1;
    else runs.push({ count: 1, offset: offVal });
  }
  if (!hasNonZero) return null;
  const payload = new Uint8Array(4 + runs.length * 8);
  writeU32(payload, 0, runs.length);
  let off = 4;
  for (const r of runs) {
    writeU32(payload, off, r.count);
    if (hasNegative) writeI32(payload, off + 4, r.offset);
    else writeU32(payload, off + 4, r.offset >>> 0);
    off += 8;
  }
  return makeFullBox('ctts', hasNegative ? 1 : 0, 0, payload);
}

function buildStss(samples: SampleMeta[]): Uint8Array | null {
  const syncNums: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i].isSync) syncNums.push(i + 1);
  }
  if (syncNums.length === 0 || syncNums.length === samples.length) return null;
  const payload = new Uint8Array(4 + syncNums.length * 4);
  writeU32(payload, 0, syncNums.length);
  let off = 4;
  for (const num of syncNums) {
    writeU32(payload, off, num);
    off += 4;
  }
  return makeFullBox('stss', 0, 0, payload);
}

function buildStsc(chunks: ChunkMeta[]): Uint8Array {
  const entries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
  let prevCount = -1;
  for (let i = 0; i < chunks.length; i += 1) {
    const c = chunks[i].sampleCount;
    if (c !== prevCount) {
      entries.push({ firstChunk: i + 1, samplesPerChunk: c });
      prevCount = c;
    }
  }
  const payload = new Uint8Array(4 + entries.length * 12);
  writeU32(payload, 0, entries.length);
  let off = 4;
  for (const e of entries) {
    writeU32(payload, off, e.firstChunk);
    writeU32(payload, off + 4, e.samplesPerChunk);
    writeU32(payload, off + 8, 1); // sample_description_index
    off += 12;
  }
  return makeFullBox('stsc', 0, 0, payload);
}

function buildStsz(samples: SampleMeta[]): Uint8Array {
  const payload = new Uint8Array(8 + samples.length * 4);
  writeU32(payload, 0, 0); // variable sample sizes
  writeU32(payload, 4, samples.length);
  let off = 8;
  for (const s of samples) {
    writeU32(payload, off, s.size);
    off += 4;
  }
  return makeFullBox('stsz', 0, 0, payload);
}

function patchDurationInFullBox(rawBox: Uint8Array, timescaleOffsetV0: number, duration: number, timescale?: number): Uint8Array {
  const copy = cloneBox(rawBox);
  const version = copy[8];
  if (version === 0) {
    if (timescale !== undefined) writeU32(copy, 8 + timescaleOffsetV0, timescale);
    writeU32(copy, 8 + timescaleOffsetV0 + 4, Math.min(0xffffffff, Math.round(duration)));
  } else {
    const tsOff = timescaleOffsetV0 + 8;
    if (timescale !== undefined) writeU32(copy, 8 + tsOff, timescale);
    writeU64(copy, 8 + tsOff + 4, Math.round(duration));
  }
  return copy;
}

function patchTkhdDuration(rawBox: Uint8Array, durationInMvhdScale: number): Uint8Array {
  const copy = cloneBox(rawBox);
  const version = copy[8];
  if (version === 0) {
    writeU32(copy, 8 + 20, Math.min(0xffffffff, Math.round(durationInMvhdScale)));
  } else {
    writeU64(copy, 8 + 28, Math.round(durationInMvhdScale));
  }
  return copy;
}

/**
 * Incrementally transmuxes unencrypted MPEG-TS segments (.ts) into a standard,
 * non-fragmented ISO BMFF MP4 Blob (ftyp + single moov + single mdat) playable
 * natively across desktop browsers and iPhone Safari / Home Screen PWA.
 */
export class TsToMp4Builder {
  private readonly transmuxer: InstanceType<typeof muxjs.mp4.Transmuxer>;
  private ftypBox: Uint8Array | null = null;
  private mvhdRaw: Uint8Array | null = null;
  private tracks = new Map<number, CollectedTrack>();

  constructor() {
    this.transmuxer = new muxjs.mp4.Transmuxer({ keepOriginalTimestamps: false });
    this.transmuxer.on('data', (seg) => {
      if (!this.mvhdRaw && seg.initSegment?.length) {
        this.parseInitSegment(new Uint8Array(seg.initSegment));
      }
      if (seg.data?.length) {
        this.parseMediaFragment(new Uint8Array(seg.data));
      }
    });
  }

  pushSegment(tsBytes: Uint8Array): void {
    this.transmuxer.push(tsBytes);
    this.transmuxer.flush();
  }

  private parseInitSegment(initBytes: Uint8Array): void {
    const top = parseBoxes(initBytes);
    const ftyp = top.find((b) => b.type === 'ftyp');
    if (ftyp) this.ftypBox = cloneBox(ftyp.raw);

    const moov = top.find((b) => b.type === 'moov');
    if (!moov) return;
    const moovChildren = parseBoxes(moov.data);
    const mvhd = moovChildren.find((b) => b.type === 'mvhd');
    if (mvhd) this.mvhdRaw = cloneBox(mvhd.raw);

    for (const trak of moovChildren.filter((b) => b.type === 'trak')) {
      const trakChildren = parseBoxes(trak.data);
      const tkhd = trakChildren.find((b) => b.type === 'tkhd');
      const mdia = trakChildren.find((b) => b.type === 'mdia');
      if (!tkhd || !mdia) continue;

      const tkhdVer = tkhd.data[0];
      const trackId = readU32(tkhd.data, tkhdVer === 0 ? 12 : 20);
      const mdiaChildren = parseBoxes(mdia.data);
      const mdhd = mdiaChildren.find((b) => b.type === 'mdhd');
      const hdlr = mdiaChildren.find((b) => b.type === 'hdlr');
      const minf = mdiaChildren.find((b) => b.type === 'minf');
      if (!mdhd || !hdlr || !minf) continue;

      const mdhdVer = mdhd.data[0];
      const timescale = readU32(mdhd.data, mdhdVer === 0 ? 12 : 20) || 90000;
      const handlerType = asciiTag(hdlr.data, 8);
      const minfChildren = parseBoxes(minf.data);
      const mediaInfoBox = minfChildren.find((b) => b.type === 'vmhd' || b.type === 'smhd' || b.type === 'nmhd');
      const dinfBox = minfChildren.find((b) => b.type === 'dinf');
      const stbl = minfChildren.find((b) => b.type === 'stbl');
      if (!dinfBox || !stbl) continue;
      const stsdBox = parseBoxes(stbl.data).find((b) => b.type === 'stsd');
      if (!stsdBox) continue;

      this.tracks.set(trackId, {
        trackId,
        handlerType,
        timescale,
        tkhd: cloneBox(tkhd.raw),
        mdhd: cloneBox(mdhd.raw),
        hdlr: cloneBox(hdlr.raw),
        mediaInfoBox: mediaInfoBox ? cloneBox(mediaInfoBox.raw) : makeFullBox(handlerType === 'vide' ? 'vmhd' : 'smhd', 0, handlerType === 'vide' ? 1 : 0, new Uint8Array(handlerType === 'vide' ? 8 : 4)),
        dinfBox: cloneBox(dinfBox.raw),
        stsdBox: cloneBox(stsdBox.raw),
        samples: [],
        chunks: [],
        totalDuration: 0,
      });
    }
  }

  private parseMediaFragment(fragBytes: Uint8Array): void {
    const boxes = parseBoxes(fragBytes);
    for (let i = 0; i < boxes.length; i += 1) {
      if (boxes[i].type !== 'moof') continue;
      const moof = boxes[i];
      const nextMdat = boxes[i + 1]?.type === 'mdat' ? boxes[i + 1] : null;
      if (!nextMdat) continue;

      const trafs = parseBoxes(moof.data).filter((b) => b.type === 'traf');
      for (const traf of trafs) {
        const children = parseBoxes(traf.data);
        const tfhd = children.find((b) => b.type === 'tfhd');
        if (!tfhd) continue;

        const tfhdFlags = ((tfhd.data[1] << 16) | (tfhd.data[2] << 8) | tfhd.data[3]) >>> 0;
        const trackId = readU32(tfhd.data, 4);
        const track = this.tracks.get(trackId);
        if (!track) continue;

        let pos = 8;
        if (tfhdFlags & 0x000001) pos += 8; // base_data_offset
        if (tfhdFlags & 0x000002) pos += 4; // sample_description_index
        const defaultDuration = tfhdFlags & 0x000008 ? readU32(tfhd.data, pos) : 0;
        if (tfhdFlags & 0x000008) pos += 4;
        const defaultSize = tfhdFlags & 0x000010 ? readU32(tfhd.data, pos) : 0;
        if (tfhdFlags & 0x000010) pos += 4;
        const defaultFlags = tfhdFlags & 0x000020 ? readU32(tfhd.data, pos) : 0;

        for (const trun of children.filter((b) => b.type === 'trun')) {
          const ver = trun.data[0];
          const trunFlags = ((trun.data[1] << 16) | (trun.data[2] << 8) | trun.data[3]) >>> 0;
          const sampleCount = readU32(trun.data, 4);
          let tPos = 8;
          const dataOffset = trunFlags & 0x000001 ? readI32(trun.data, tPos) : null;
          if (trunFlags & 0x000001) tPos += 4;
          const firstSampleFlags = trunFlags & 0x000004 ? readU32(trun.data, tPos) : defaultFlags;
          if (trunFlags & 0x000004) tPos += 4;

          let totalBytes = 0;
          for (let s = 0; s < sampleCount; s += 1) {
            const dur = trunFlags & 0x000100 ? readU32(trun.data, tPos) : defaultDuration;
            if (trunFlags & 0x000100) tPos += 4;
            const size = trunFlags & 0x000200 ? readU32(trun.data, tPos) : defaultSize;
            if (trunFlags & 0x000200) tPos += 4;
            const flags =
              trunFlags & 0x000400
                ? readU32(trun.data, tPos)
                : s === 0 && (trunFlags & 0x000004)
                  ? firstSampleFlags
                  : defaultFlags;
            if (trunFlags & 0x000400) tPos += 4;
            const ctsOffset =
              trunFlags & 0x000800
                ? ver === 0
                  ? readU32(trun.data, tPos)
                  : readI32(trun.data, tPos)
                : 0;
            if (trunFlags & 0x000800) tPos += 4;

            const isNonSync = (flags & 0x00010000) !== 0;
            track.samples.push({
              duration: dur,
              size,
              ctsOffset,
              isSync: track.handlerType === 'vide' ? !isNonSync : true,
            });
            track.totalDuration += dur;
            totalBytes += size;
          }

          if (sampleCount > 0 && totalBytes > 0) {
            let chunkBytes: Uint8Array;
            if (dataOffset !== null && moof.start + dataOffset >= nextMdat.start + nextMdat.headerSize) {
              const absStart = moof.start + dataOffset;
              const absEnd = Math.min(nextMdat.end, absStart + totalBytes);
              chunkBytes = cloneBox(fragBytes.subarray(absStart, absEnd));
            } else {
              chunkBytes = cloneBox(nextMdat.data.subarray(0, Math.min(nextMdat.data.length, totalBytes)));
            }
            track.chunks.push({
              data: chunkBytes,
              sampleCount,
              offsetPlaceholderPos: 0,
            });
          }
        }
      }
    }
  }

  finalize(): { blob: Blob; durationSeconds: number } {
    this.transmuxer.flush();
    const activeTracks = Array.from(this.tracks.values()).filter((t) => t.samples.length > 0 && t.chunks.length > 0);
    if (!this.mvhdRaw || activeTracks.length === 0) {
      throw new Error('Could not parse video or audio tracks from stream.');
    }

    const ftyp =
      this.ftypBox ||
      makeBox(
        'ftyp',
        new Uint8Array([
          0x69, 0x73, 0x6f, 0x6d, // isom
          0x00, 0x00, 0x02, 0x00, // minor 512
          0x69, 0x73, 0x6f, 0x6d, // isom
          0x69, 0x73, 0x6f, 0x32, // iso2
          0x61, 0x76, 0x63, 0x31, // avc1
          0x6d, 0x70, 0x34, 0x31, // mp41
        ])
      );

    const mvhdVer = this.mvhdRaw[8];
    const mvhdTimescale = readU32(this.mvhdRaw, 8 + (mvhdVer === 0 ? 12 : 20)) || 90000;
    let maxDurationSec = 0;
    for (const t of activeTracks) {
      maxDurationSec = Math.max(maxDurationSec, t.totalDuration / t.timescale);
    }
    const mvhdDuration = Math.round(maxDurationSec * mvhdTimescale);
    const patchedMvhd = patchDurationInFullBox(this.mvhdRaw, 12, mvhdDuration);

    let totalMdatPayloadBytes = 0;
    for (const t of activeTracks) {
      for (const c of t.chunks) totalMdatPayloadBytes += c.data.length;
    }

    // Reserve 8 bytes for standard mdat header (or 16 bytes if >4GB)
    const useLargeMdat = totalMdatPayloadBytes + 8 > 0xffffffff;
    const mdatHeaderSize = useLargeMdat ? 16 : 8;

    // Build preliminary trak boxes and calculate exact offset of co64/stco entries
    // Use co64 only when offsets exceed 32 bits; otherwise stco is universally compatible.
    const roughTotalEst = 65536 + activeTracks.reduce((acc, t) => acc + t.chunks.length * 8 + t.samples.length * 16, 0) + totalMdatPayloadBytes;
    const useCo64 = roughTotalEst > 0xffffff00;

    const trakOffsetSlots: Array<{ track: CollectedTrack; coTableOffsetInMoovPayload: number }> = [];
    const trakBoxes: Uint8Array[] = [];
    let moovPayloadRunning = patchedMvhd.length;

    for (const track of activeTracks) {
      const stts = buildStts(track.samples);
      const ctts = buildCtts(track.samples);
      const stsc = buildStsc(track.chunks);
      const stsz = buildStsz(track.samples);
      const stss = buildStss(track.samples);

      const entrySize = useCo64 ? 8 : 4;
      const coPayload = new Uint8Array(4 + track.chunks.length * entrySize);
      writeU32(coPayload, 0, track.chunks.length);
      const coBox = makeFullBox(useCo64 ? 'co64' : 'stco', 0, 0, coPayload);

      const stblChildren: Uint8Array[] = [track.stsdBox, stts];
      if (ctts) stblChildren.push(ctts);
      if (stss) stblChildren.push(stss);
      stblChildren.push(stsc, stsz);

      let offsetToCoEntriesInStbl = 8; // stbl header
      for (const b of stblChildren) offsetToCoEntriesInStbl += b.length;
      offsetToCoEntriesInStbl += 8 + 4 + 4; // co box header (8) + fullbox (4) + entry_count (4)
      stblChildren.push(coBox);

      const stbl = makeBox('stbl', ...stblChildren);
      const minf = makeBox('minf', track.mediaInfoBox, track.dinfBox, stbl);
      const patchedMdhd = patchDurationInFullBox(track.mdhd, 12, track.totalDuration);
      const mdia = makeBox('mdia', patchedMdhd, track.hdlr, minf);
      const patchedTkhd = patchTkhdDuration(track.tkhd, Math.round((track.totalDuration / track.timescale) * mvhdTimescale));
      const trak = makeBox('trak', patchedTkhd, mdia);

      // Compute offset of co entries relative to start of moov payload:
      // moovPayloadRunning + trak(8) + patchedTkhd + mdia(8) + patchedMdhd + hdlr + minf(8) + mediaInfoBox + dinfBox + offsetToCoEntriesInStbl
      const coInTrak =
        8 +
        patchedTkhd.length +
        8 +
        patchedMdhd.length +
        track.hdlr.length +
        8 +
        track.mediaInfoBox.length +
        track.dinfBox.length +
        offsetToCoEntriesInStbl;

      trakOffsetSlots.push({
        track,
        coTableOffsetInMoovPayload: moovPayloadRunning + coInTrak,
      });
      trakBoxes.push(trak);
      moovPayloadRunning += trak.length;
    }

    const moovBox = makeBox('moov', patchedMvhd, ...trakBoxes);
    const mdatDataStart = ftyp.length + moovBox.length + mdatHeaderSize;

    // Patch final chunk byte offsets directly into moovBox
    const mdatChunks: Uint8Array[] = [];
    let currentOffset = mdatDataStart;
    for (const slot of trakOffsetSlots) {
      let tablePos = 8 + slot.coTableOffsetInMoovPayload; // +8 for moov box header
      for (const chunk of slot.track.chunks) {
        if (useCo64) {
          writeU64(moovBox, tablePos, currentOffset);
          tablePos += 8;
        } else {
          writeU32(moovBox, tablePos, currentOffset);
          tablePos += 4;
        }
        mdatChunks.push(chunk.data);
        currentOffset += chunk.data.length;
      }
    }

    const mdatHeader = new Uint8Array(mdatHeaderSize);
    if (useLargeMdat) {
      writeU32(mdatHeader, 0, 1);
      mdatHeader[4] = 0x6d;
      mdatHeader[5] = 0x64;
      mdatHeader[6] = 0x61;
      mdatHeader[7] = 0x74;
      writeU64(mdatHeader, 8, totalMdatPayloadBytes + 16);
    } else {
      writeU32(mdatHeader, 0, totalMdatPayloadBytes + 8);
      mdatHeader[4] = 0x6d;
      mdatHeader[5] = 0x64;
      mdatHeader[6] = 0x61;
      mdatHeader[7] = 0x74;
    }

    const parts: BlobPart[] = [
      ftyp as unknown as BlobPart,
      moovBox as unknown as BlobPart,
      mdatHeader as unknown as BlobPart,
      ...(mdatChunks as unknown as BlobPart[]),
    ];
    return {
      blob: new Blob(parts, { type: 'video/mp4' }),
      durationSeconds: Math.round(maxDurationSec),
    };
  }
}
