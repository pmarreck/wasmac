// Writes "Wasmac Tone", a tiny 68k Macintosh application for tests: it plays
// a 440 Hz square wave through the Sound Driver, over and over, with
// synchronous free-form writes (PBWrite to refNum -4). It is written here,
// from the documented instruction and trap encodings, so it is free to
// redistribute.
//
// Output: OUT_DIR/"Wasmac Tone" (an empty data fork) and OUT_DIR/"%Wasmac
// Tone", the AppleDouble file Executor's LocalVolume reads for the resource
// fork and Finder information. `executor-tool mkdisk` puts it on a disk.
//
// usage: node scripts/make-tone-app.mjs OUT_DIR

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) { console.error('usage: make-tone-app.mjs OUT_DIR'); process.exit(2); }

const NAME = 'Wasmac Tone';
const RATE = 22254.54;          // the Sound Driver's rate at count 1.0
const SAMPLES = 11127;           // half a second
const pb = 50;                   // sizeof(IOParam)

// --- The code (CODE 1, after its 4-byte header) ------------------------
const words = [];
const w = (...xs) => words.push(...xs);
const at = () => words.length * 2;

const start = at();
w(0x9efc, pb);                   // SUBA.W  #50,A7        ; a parameter block
w(0x204f);                       // MOVEA.L A7,A0
w(0x42a8, 12);                   // CLR.L   12(A0)        ; ioCompletion
w(0x317c, 0xfffc, 24);           // MOVE.W  #-4,24(A0)    ; ioRefNum: .Sound
const lea = at();
w(0x43fa, 0);                    // LEA     record(PC),A1 ; patched below
w(0x2149, 32);                   // MOVE.L  A1,32(A0)     ; ioBuffer
w(0x217c, 0, 0, 36);             // MOVE.L  #n,36(A0)     ; ioReqCount, patched
const count = at() - 6;
w(0xa003);                       // _Write                ; synchronous
w(0xdefc, pb);                   // ADDA.W  #50,A7
const branch = at();
w(0x6000 | ((start - (branch + 2)) & 0xff));  // BRA.S start
const record = at();

const code = Buffer.alloc(record + 6 + SAMPLES);
words.forEach((word, i) => code.writeUInt16BE(word & 0xffff, i * 2));
code.writeInt16BE(record - (lea + 2), lea + 2);       // PC-relative from the extension word
code.writeUInt32BE(6 + SAMPLES, count);
code.writeInt16BE(0, record);                          // ffMode
code.writeUInt32BE(0x00010000, record + 2);            // count 1.0
const half = RATE / 880;
for (let i = 0; i < SAMPLES; i++)
  code[record + 6 + i] = Math.floor(i / half) % 2 ? 0xc0 : 0x40;

// CODE 1: first jump table entry 0, one entry; then the code.
const code1 = Buffer.concat([Buffer.from([0, 0, 0, 1]), code]);
// CODE 0: above A5 (32 + table), below A5 (globals), table size, table
// offset; one entry: offset 0 in segment 1, MOVE.W #1,-(SP), _LoadSeg.
const code0 = Buffer.alloc(16 + 8);
code0.writeUInt32BE(32 + 8, 0);
code0.writeUInt32BE(0x200, 4);
code0.writeUInt32BE(8, 8);
code0.writeUInt32BE(32, 12);
code0.writeUInt16BE(0, 16);
code0.writeUInt16BE(0x3f3c, 18);
code0.writeUInt16BE(1, 20);
code0.writeUInt16BE(0xa9f0, 22);

// --- The resource fork (Inside Macintosh I-128) ------------------------
function resourceFork(resources) {
  const data = [];
  let dataLength = 0;
  const refs = resources.map(({ id, bytes }) => {
    const offset = dataLength;
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    data.push(length, bytes);
    dataLength += 4 + bytes.length;
    return { id, offset };
  });
  // One type, CODE; its reference list follows the type list.
  const typeList = Buffer.alloc(2 + 8);
  typeList.writeUInt16BE(0, 0);                 // types - 1
  typeList.write('CODE', 2, 'latin1');
  typeList.writeUInt16BE(refs.length - 1, 6);
  typeList.writeUInt16BE(typeList.length, 8);   // from the type list's start
  const refList = Buffer.alloc(12 * refs.length);
  refs.forEach(({ id, offset }, i) => {
    refList.writeInt16BE(id, i * 12);
    refList.writeInt16BE(-1, i * 12 + 2);       // no name
    refList.writeUInt32BE(offset & 0xffffff, i * 12 + 4);  // attributes 0
  });
  const mapHeader = Buffer.alloc(28);
  const map = Buffer.concat([mapHeader, typeList, refList]);
  map.writeUInt16BE(28, 24);                    // type list offset
  map.writeUInt16BE(map.length, 26);            // name list offset (empty)
  const header = Buffer.alloc(256);
  header.writeUInt32BE(256, 0);
  header.writeUInt32BE(256 + dataLength, 4);
  header.writeUInt32BE(dataLength, 8);
  header.writeUInt32BE(map.length, 12);
  header.copy(map, 0, 0, 16);                   // the map repeats the header
  return Buffer.concat([header, ...data, map]);
}
const fork = resourceFork([{ id: 0, bytes: code0 }, { id: 1, bytes: code1 }]);

// --- AppleDouble: Finder information (entry 9) and resource fork (2) ---
const finder = Buffer.alloc(32);
finder.write('APPL', 0, 'latin1');
finder.write('WTON', 4, 'latin1');
const entries = [[9, finder], [2, fork]];
const head = Buffer.alloc(26 + 12 * entries.length);
head.writeUInt32BE(0x00051607, 0);
head.writeUInt32BE(0x00020000, 4);
head.writeUInt16BE(entries.length, 24);
let offset = head.length;
entries.forEach(([id, bytes], i) => {
  head.writeUInt32BE(id, 26 + i * 12);
  head.writeUInt32BE(offset, 30 + i * 12);
  head.writeUInt32BE(bytes.length, 34 + i * 12);
  offset += bytes.length;
});

await mkdir(out, { recursive: true });
await writeFile(join(out, NAME), Buffer.alloc(0));
await writeFile(join(out, '%' + NAME), Buffer.concat([head, ...entries.map(([, b]) => b)]));
console.log(`${NAME}: ${code.length} bytes of code and sound`);
