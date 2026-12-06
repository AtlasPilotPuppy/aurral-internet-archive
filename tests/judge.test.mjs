import { test } from "node:test";
import assert from "node:assert/strict";
import { artistWords, bestPerRecording, coreTitle, findFiles, judge, plain, queriesFor, readSettings, seconds, toResult } from "../index.js";

// Aurral hands a plugin its settings with every boolean false and every other key absent until the admin sets them.
const config = readSettings({ allowUnnamedArtist: false });
const track = { artist: "Pandit Bhimsen Joshi", title: "Raga Marwa - Vilambit Khayal", album: "Sadabahar Sangeetkar", durationMs: 2789000 };
const item = (over = {}) => ({ identifier: "dni.ncaa.SF-SFC001274-AC", title: "Hindustani Vocal Recital by Bhimsen Joshi", creator: "Bhimsen Joshi", description: "<p>Side A: Raga Marwa</p>", ...over });
const file = (over = {}) => ({ name: "SIDE_A.mp3", format: "VBR MP3", source: "original", length: "2789.23", ...over });

test("untouched settings mean the safe behaviour", () => {
  const settings = readSettings({ allowUnnamedArtist: false });
  assert.equal(settings.requireArtistName, true);
  assert.equal(settings.lengthToleranceSeconds, 5);
  assert.equal(settings.maxResults, 3);
  assert.ok(settings.excluded.includes("karaoke"));
  assert.equal(readSettings({}).requireArtistName, true);
  assert.equal(readSettings({ lengthToleranceSeconds: "" }).lengthToleranceSeconds, 5);
  assert.equal(readSettings({ lengthToleranceSeconds: 99 }).lengthToleranceSeconds, 5);
});

test("a title's qualifiers and an honorific are not part of the song or the name", () => {
  assert.equal(coreTitle("Raga Marwa - Vilambit Khayal"), "Raga Marwa");
  assert.equal(coreTitle('Do Naina Matware (From "My Sister")'), "Do Naina Matware");
  assert.deepEqual(artistWords("Pandit Bhimsen Joshi"), ["bhimsen", "joshi"]);
  assert.equal(seconds("46:29"), 2789);
  assert.equal(seconds("1:02:03"), 3723);
  assert.equal(seconds("2789.23"), 2789.23);
  assert.equal(plain("<table><tr><td>Raga&nbsp;Marwa</td></tr></table>"), "Raga Marwa");
});

test("a recording whose item names the song and artist and whose length matches is accepted", () => {
  const verdict = judge(track, item(), file(), config, 1);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.evidence, "description");
});

test("length decides: outside the tolerance is refused, a track with no length is never accepted", () => {
  assert.equal(judge(track, item(), file({ length: "2800" }), config, 1).ok, false);
  assert.equal(judge(track, item(), file({ length: "2800" }), readSettings({ lengthToleranceSeconds: 15 }), 1).ok, true);
  assert.equal(judge({ ...track, durationMs: null }, item(), file(), config, 1).ok, false);
  assert.equal(judge(track, item(), file({ length: undefined }), config, 1).ok, false);
});

test("a song named only on the item does not vouch for one file of an item that holds several recordings", () => {
  assert.equal(judge(track, item(), file(), config, 2).ok, false);
  assert.equal(judge(track, item(), file(), config, 12).ok, false);
  // Not even when the title lists the words: "Raga Lalit, Raga Bhatiyar" is two ragas, not "Raga Lalit Bhatiyar".
  const lalit = { artist: "Bhimsen Joshi", title: "Raga Lalit Bhatiyar", album: "x", durationMs: 1117000 };
  const collection = item({ title: "A Collection of Bandishes in Raga Lalit, Raga Bhatiyar and Raga Bibhas", creator: "Pandit Bhimsen Joshi, Vidushi Kishori Amonkar", description: "" });
  assert.equal(judge(lalit, collection, file({ length: "1113" }), config, 1).ok, false);
  assert.equal(judge(lalit, { ...collection, title: "Raga Lalit Bhatiyar" }, file({ length: "1113" }), config, 1).ok, true);
  assert.equal(judge(lalit, { ...collection, title: "Raga Lalit Bhatiyar" }, file({ length: "1113" }), config, 2).ok, false);
  assert.equal(judge(track, item(), file({ name: "07 Raga Marwa.mp3" }), config, 12).ok, true);
  assert.equal(judge(track, item({ description: "" }), file({ title: "Marwa" }), config, 12).evidence, "file");
});

test("the artist must be on the item unless that is turned off", () => {
  const other = item({ creator: "Kumar Gandharva", title: "Hindustani Vocal Recital", description: "Raga Marwa" });
  assert.equal(judge(track, other, file(), config, 1).ok, false);
  assert.equal(judge(track, other, file(), readSettings({ allowUnnamedArtist: true }), 1).ok, true);
  // A different spelling of the name is the same name.
  assert.equal(judge(track, item({ creator: "Bhimsen Joshee" }), file(), config, 1).ok, true);
});

test("a different raga, a karaoke version and a file that is not audio are skipped", () => {
  assert.equal(judge(track, item({ description: "Raga Malkauns" }), file(), config, 1).ok, false);
  assert.equal(judge(track, item({ title: "Raga Marwa karaoke" }), file(), config, 1).ok, false);
  assert.equal(judge({ ...track, title: "Raga Marwa (Karaoke)" }, item({ title: "Raga Marwa karaoke" }), file(), config, 1).ok, true);
  assert.equal(judge(track, item(), file({ format: "Spectrogram", name: "x.png" }), config, 1).ok, false);
});

test("a compilation is judged by its album, not by an artist", () => {
  const compilation = { artist: "Various Artists", title: "Sitar", album: "Colors of Indian Music, Volume 1: Strings of India", durationMs: 166000 };
  const strings = item({ title: "Colors of Indian Music Volume 1 Strings of India", creator: "Various", description: "" });
  assert.equal(judge(compilation, strings, file({ name: "02 Sitar.mp3", length: "166.2" }), config, 8).ok, true);
  assert.equal(judge(compilation, item({ title: "Sitar recital", creator: "Someone" }), file({ name: "02 Sitar.mp3", length: "166.2" }), config, 8).ok, false);
});

test("one file per recording: a lossless original beats its MP3 derivative", () => {
  const entries = [
    { item: item(), file: file({ name: "a.mp3", length: "2789.1" }), verdict: { ok: true, kind: "mp3", score: 120 } },
    { item: item(), file: file({ name: "a.flac", format: "Flac", length: "2789.2" }), verdict: { ok: true, kind: "flac", score: 118 } },
    { item: item({ identifier: "other" }), file: file({ name: "b.mp3", length: "2789.0" }), verdict: { ok: true, kind: "mp3", score: 90 } },
  ];
  assert.deepEqual(bestPerRecording(entries).map((entry) => entry.file.name), ["a.flac", "b.mp3"]);
});

test("the search names the artist spelled together and apart, and the title when it is distinctive", () => {
  const [withTitle, byArtist] = queriesFor({ artist: "Shivkumar Sharma", title: "Raga Hansadhwani", album: "x", durationMs: 1 });
  assert.match(withTitle, /"shivkumar" AND "sharma"/u);
  assert.match(withTitle, /"shivkumarsharma"/u);
  assert.match(withTitle, /"hansadhwani"/u);
  assert.doesNotMatch(byArtist, /hansadhwani/u);
  assert.equal(queriesFor({ artist: "Various Artists", title: "Sitar", album: "Colors of Indian Music, Volume 1", durationMs: 1 }).length, 1);
});

function archiveWith(items, { searchFails = false, itemFails = new Set() } = {}) {
  const calls = { search: 0, item: 0 };
  return {
    calls,
    async search() {
      calls.search += 1;
      if (searchFails) throw new Error("the Archive answered 503");
      return items.map((entry) => ({ identifier: entry.item.identifier, title: entry.item.title, creator: entry.item.creator, downloads: 1 }));
    },
    async item(identifier) {
      calls.item += 1;
      if (itemFails.has(identifier)) throw new Error("timed out");
      return items.find((entry) => entry.item.identifier === identifier);
    },
  };
}

test("findFiles offers a matching file, skips a restricted item and survives an item that fails", async () => {
  const api = archiveWith(
    [
      { item: item({ identifier: "locked" }), restricted: true, files: [file()] },
      { item: item({ identifier: "broken" }), restricted: false, files: [file()] },
      { item: item(), restricted: false, files: [file(), file({ name: "SIDE_A_spectrogram.png", format: "Spectrogram", length: undefined })] },
    ],
    { itemFails: new Set(["broken"]) },
  );
  const { accepted } = await findFiles(track, {}, api);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].item.identifier, "dni.ncaa.SF-SFC001274-AC");
});

test("an Archive that cannot be searched is an error, not 'nothing found'", async () => {
  await assert.rejects(findFiles(track, {}, archiveWith([], { searchFails: true })), /could not be searched/u);
});

test("Aurral is offered the requested title and artist, with the Archive's own name for the file kept in the album", () => {
  const found = { item: item(), file: file(), verdict: { ok: true } };
  const result = toResult(track, found);
  assert.equal(result.title, track.title);
  assert.equal(result.artist, track.artist);
  assert.equal(result.durationMs, 2789230);
  assert.equal(result.format, "mp3");
  assert.match(result.album, /dni\.ncaa\.SF-SFC001274-AC/u);
  assert.equal(result.data.identifier, "dni.ncaa.SF-SFC001274-AC");
});

test("the same song from another year's show is another recording", () => {
  const live = { artist: "Radiohead", title: "Bones", album: "1997-06-28: Glastonbury Festival of Contemporary Performing Arts", durationMs: 199000 };
  const bootleg = (name, title = "Radiohead Secrets To Be Told") => [item({ title, creator: "Radiohead", description: "" }), file({ name, length: "200.1" })];
  assert.equal(judge(live, ...bootleg("10 - Bones [Stockholm, 12-1-1995].flac"), config, 20).ok, false);
  assert.equal(judge(live, ...bootleg("10 - Bones [Glastonbury, 28-6-1997].flac"), config, 20).ok, true);
  // No year on the file or the item is no evidence against it.
  assert.equal(judge(live, ...bootleg("10 - Bones.flac"), config, 20).ok, true);
  assert.equal(judge(track, item(), file(), config, 1).ok, true);
});

test("a raga's name is the whole name: the word 'Raga' alone names nothing", () => {
  const khamaj = { artist: "Shivkumar Sharma", title: "Raag: Mishra Khamaj", album: "x", durationMs: 600000 };
  const recital = item({ title: "Santoor recital by Shivkumar Sharma", creator: "Shivkumar Sharma", description: "" });
  assert.equal(judge(khamaj, recital, file({ name: "Raag Mishra Khamaj.mp3", length: "601" }), config, 8).ok, true);
  assert.equal(judge(khamaj, recital, file({ name: "Raag Bhairavi.mp3", length: "601" }), config, 8).ok, false);
  assert.equal(judge({ ...khamaj, title: "Raga" }, recital, file({ name: "Raga Bhairavi.mp3", length: "601" }), config, 8).ok, false);
});
