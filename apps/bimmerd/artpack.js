'use strict';
/**
 * artpack.js - the baked art (fonts, pictures, tiles) as the build ships it: one compressed file.
 *
 * The kit's build packs an app's data folder into <folder>.pack (kit/tools/pack_data.py: 'MGUPACK1', a u32 index
 * length, the index as raw deflate of JSON { files: { name: [offset, length] } }, then each file deflated on its
 * own). The kit's own reader (kit/runtime/pack.js) only hands out JSON; our art is bytes, so this reads the same
 * file and gives a file's bytes. Without a pack (development) the plain folder is read.
 *
 *   const read = require('./artpack').open(path.join(__dirname, 'art'));
 *   read('assets.json') -> Buffer
 * Plain Node 8 (the car's 8.16.2).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAGIC = 'MGUPACK1';

function open(dir) {
    const file = dir.replace(/[\\/]+$/, '') + '.pack';
    if (!fs.existsSync(file)) return function (name) { return fs.readFileSync(path.join(dir, name)); };
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(12);
    fs.readSync(fd, head, 0, 12, 0);
    if (head.toString('latin1', 0, 8) !== MAGIC) { fs.closeSync(fd); throw new Error(file + ': not a data pack'); }
    const ilen = head.readUInt32LE(8);
    // a damaged pack must not ask for hundreds of megabytes
    if (ilen <= 0 || ilen > fs.fstatSync(fd).size - 12) { fs.closeSync(fd); throw new Error(file + ': damaged data pack'); }
    const ibuf = Buffer.alloc(ilen);
    fs.readSync(fd, ibuf, 0, ilen, 12);
    const index = JSON.parse(zlib.inflateRawSync(ibuf).toString('utf8'));
    const base = 12 + ilen;
    return function (name) {
        const part = (e) => {
            const b = Buffer.alloc(e[1]);
            fs.readSync(fd, b, 0, e[1], base + e[0]);
            return zlib.inflateRawSync(b);
        };
        if (index.files[name]) return part(index.files[name]);
        if (index.split && index.split[name]) {
            // a big JSON object is stored in parts ("name#XX", by the first two letters of its keys): put it back together
            const whole = {};
            Object.keys(index.files).filter((n) => n.indexOf(name + '#') === 0)
                .forEach((n) => Object.assign(whole, JSON.parse(part(index.files[n]).toString('utf8'))));
            return Buffer.from(JSON.stringify(whole), 'utf8');
        }
        throw new Error('art: no ' + name + ' in the pack');
    };
}

module.exports = { open: open };
