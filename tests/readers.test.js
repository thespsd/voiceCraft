const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("all 20 American readers have distinct playable previews", () => {
  const folder = path.join(__dirname, "..", "previews");
  const files = fs.readdirSync(folder).filter(name => name.endsWith(".wav"));
  assert.equal(files.filter(name => name.startsWith("af_")).length, 11);
  assert.equal(files.filter(name => name.startsWith("am_")).length, 9);
  const clips = new Set();
  for (const file of files) {
    const audio = fs.readFileSync(path.join(folder, file));
    assert.equal(audio.toString("ascii",0,4), "RIFF");
    assert.equal(audio.toString("ascii",8,12), "WAVE");
    assert.equal(audio.readUInt32LE(24), 24000);
    assert.equal(audio.readUInt32LE(40), audio.length-44);
    assert.ok(audio.length > 96000);
    clips.add(audio.subarray(44).toString("base64"));
  }
  assert.equal(clips.size, 20);
});
