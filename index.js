import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { readdir, rename, unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const SITE = "https://archive.org";
const AGENT = "aurral-internet-archive/0.1 (+https://github.com/AtlasPilotPuppy/aurral-internet-archive)";
const DEFAULT_EXCLUDED = "karaoke, remix, cover, tribute, tutorial, ringtone, mashup, slowed, reverb, 8d";
// Words that open a raga's name and say nothing about which raga it is.
const GENERIC = new Set(["raga", "raag", "rag", "raaga", "ragam", "the", "and", "feat", "featuring", "live", "audio"]);
const HONORIFICS = new Set(["pandit", "pt", "pandita", "ustad", "ustaad", "ud", "vidushi", "vidwan", "smt", "shri", "sri", "shrimati", "begum", "dr", "mr", "mrs", "miss", "sir", "bhai"]);
// Audio the Archive stores, best first. Anything else (images, spectrograms, torrents, metadata) is not music.
const FORMATS = [
  ["flac", /^(24bit )?flac$/iu],
  ["wav", /^(wave|aiff)$/iu],
  ["alac", /^apple lossless audio$/iu],
  ["mp3", /^(vbr mp3|mp3|(320|256|192|160|128|64)kbps mp3)$/iu],
  ["ogg", /^ogg vorbis$/iu],
];

// Marks are kept after non-Latin letters: they are part of the word in Devanagari and many other scripts.
const fold = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase();

export const words = (value) =>
  fold(value)
    .replace(/&/gu, " and ")
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean);

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = row[j];
      row[j] = next;
    }
  }
  return row[b.length];
}

// How a Latin-letter spelling sounds: "pyaari" and "pyari", "sooraton" and "suraton" are one word. Other scripts are left alone.
const sound = (word) =>
  word
    .replace(/aa+/gu, "a")
    .replace(/ee+/gu, "i")
    .replace(/oo+/gu, "u")
    .replace(/([a-z])\1+/gu, "$1");
const squash = (list) => list.map(sound).join("");

// "saigal" and "sehgal", "joshi" and "joshee": the same word spelled twice in Latin letters.
export function sameWord(wanted, found) {
  if (wanted === found) return true;
  const a = sound(wanted);
  const b = sound(found);
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  return distance(a, b) <= (a.length >= 7 ? 2 : 1);
}

// "Do Naina Matware (From "My Sister")" is the song "Do Naina Matware"; "Raga Marwa - Vilambit Khayal" is "Raga Marwa".
export function coreTitle(title) {
  return String(title ?? "")
    .replace(/\s*[([][^)\]]*[)\]]/gu, " ")
    .split(/\s+[-–—|]\s+/u)[0]
    .replace(/\s+/gu, " ")
    .trim();
}

const titleWords = (title) => {
  // "Raag: Mishra Shivranjani" is that raga; a title made only of words like "Raga" names nothing and would match any of them.
  return words(coreTitle(title)).filter((word) => word.length >= 2 && !GENERIC.has(word));
};

export const artistWords = (artist) =>
  words(artist).filter((word) => word.length >= 3 && !HONORIFICS.has(word) && !["various", "artists", "and", "the"].includes(word));

const isVariousArtists = (artist) => /^various(\s+artists)?$/iu.test(String(artist ?? "").trim());

const hasWords = (wanted, text) => wanted.every((word) => text.some((found) => sameWord(word, found)));

// The words one after another, in order, each allowing a spelling variant.
const hasPhrase = (wanted, found) => wanted.length > 0 && found.some((_, start) => wanted.every((word, offset) => start + offset < found.length && sameWord(word, found[start + offset])));

export function readSettings(settings = {}) {
  const number = (value, fallback, min, max) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
  };
  return {
    lengthToleranceSeconds: number(settings.lengthToleranceSeconds, 5, 1, 30),
    // Aurral gives a boolean setting the value false until it is turned on, so the safe behaviour is what false means.
    requireArtistName: settings.allowUnnamedArtist !== true,
    maxResults: Math.round(number(settings.maxResults, 3, 1, 10)),
    excluded: String(settings.excludeWords || DEFAULT_EXCLUDED)
      .split(",")
      .map((word) => fold(word).trim())
      .filter(Boolean),
  };
}

// "46:29", "1:02:03" or "2789.23" seconds.
export function seconds(value) {
  const text = String(value ?? "").trim();
  if (!text) return 0;
  if (!text.includes(":")) return Number(text) || 0;
  return text.split(":").reduce((total, part) => total * 60 + (Number(part) || 0), 0);
}

export const plain = (html) =>
  String(Array.isArray(html) ? html.join(" ") : (html ?? ""))
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;|&#160;/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/\s+/gu, " ")
    .trim();

export function audioFormat(file) {
  const name = String(file.format ?? "").trim();
  for (const [kind, pattern] of FORMATS) if (pattern.test(name)) return kind;
  return null;
}

const years = (value) => new Set(String(value ?? "").match(/(?<!\d)(?:19|20)\d{2}(?!\d)/gu) ?? []);

const text = (value) => (Array.isArray(value) ? value.join(", ") : String(value ?? ""));

// Judges one file of one item for one track. Returns why not, or a score and the evidence behind it.
// `item` is {identifier, title, creator, description}; `file` is a row of the item's file list; `audioFiles` is how many music files the item has.
export function judge(track, item, file, config, audioFiles = 1) {
  const kind = audioFormat(file);
  if (!kind) return { ok: false, why: "not an audio file" };
  const wanted = titleWords(track.title);
  if (!wanted.length) return { ok: false, why: "the track has no distinctive title" };
  const length = seconds(file.length);
  if (!length) return { ok: false, why: "the file has no length" };
  if (!track.durationMs) return { ok: false, why: "the track has no length to compare" };
  const gap = Math.abs(length - track.durationMs / 1000);
  if (gap > config.lengthToleranceSeconds) return { ok: false, why: `length differs by ${Math.round(gap)}s` };

  const fileName = String(file.name ?? "").replace(/\.[^.]+$/u, "").replace(/[_.]+/gu, " ");
  const named = words(`${text(file.title)} ${fileName}`);
  const itemTitle = words(item.title);
  const description = words(plain(item.description));
  const heading = words(`${text(item.title)} ${text(item.creator)}`);

  // Where the song's name was found. A name on the file is the strong case. A name only on the item (its title or description)
  // counts when the item holds one recording and the name appears as written, in order: a cassette of several ragas, or a title
  // that merely lists the words ("Raga Lalit, Raga Bhatiyar"), cannot vouch for one file.
  const phrase = words(coreTitle(track.title)).filter((word) => word.length >= 2);
  let evidence = null;
  if (hasWords(wanted, named)) evidence = "file";
  else if (audioFiles === 1 && hasPhrase(phrase, itemTitle)) evidence = "item";
  else if (audioFiles === 1 && hasPhrase(phrase, description)) evidence = "description";
  if (!evidence) return { ok: false, why: `nothing names ${wanted.join(" ")}` };

  // A live album names its night ("1997-06-28: Glastonbury"). The same song from another year's show is another recording, so a year
  // on the file or the item's title that is not one of the requested years refuses it.
  const requestedYears = years(`${text(track.album)} ${text(track.title)}`);
  const foundYears = years(`${text(file.title)} ${fileName} ${text(item.title)}`);
  if (requestedYears.size && foundYears.size && ![...foundYears].some((year) => requestedYears.has(year))) return { ok: false, why: `it is from ${[...foundYears].join(", ")}, not ${[...requestedYears].join(", ")}` };

  const haystack = ` ${[...named, ...itemTitle].join(" ")} `;
  const asked = ` ${words(track.title).join(" ")} `;
  for (const word of config.excluded) {
    const phrase = ` ${words(word).join(" ")} `;
    if (phrase.trim() && haystack.includes(phrase) && !asked.includes(phrase)) return { ok: false, why: `title has "${word}"` };
  }

  let artistSeen = false;
  if (isVariousArtists(track.artist)) {
    // A compilation has no artist to look for: the album's name has to be the item's.
    const album = words(coreTitle(track.album)).filter((word) => !GENERIC.has(word));
    artistSeen = album.length > 0 && hasWords(album, [...itemTitle, ...words(plain(item.description))]);
    if (config.requireArtistName && !artistSeen) return { ok: false, why: "the album is not the item's" };
  } else {
    const wantedArtist = artistWords(track.artist);
    const credited = [...heading, ...words(`${text(file.creator)} ${text(file.artist)}`), ...(audioFiles === 1 ? description : [])];
    artistSeen = wantedArtist.length > 0 && wantedArtist.some((word) => credited.some((found) => sameWord(word, found)));
    if (config.requireArtistName && wantedArtist.length && !artistSeen) return { ok: false, why: "the artist's name is not on the item" };
  }
  const score = 100 - gap * 4 + (artistSeen ? 15 : 0) + { file: 12, item: 8, description: 0 }[evidence] + { flac: 6, wav: 5, alac: 5, mp3: 2, ogg: 1 }[kind];
  return { ok: true, score, gap, evidence, kind };
}

// One file per recording: the Archive keeps an original and derivatives of it (a FLAC and its MP3), and one copy is enough.
export function bestPerRecording(entries) {
  const rank = ["flac", "wav", "alac", "mp3", "ogg"];
  const kept = [];
  for (const entry of entries.slice().sort((a, b) => rank.indexOf(a.verdict.kind) - rank.indexOf(b.verdict.kind) || b.verdict.score - a.verdict.score)) {
    if (kept.some((other) => other.item.identifier === entry.item.identifier && Math.abs(seconds(other.file.length) - seconds(entry.file.length)) < 2)) continue;
    kept.push(entry);
  }
  return kept.sort((a, b) => b.verdict.score - a.verdict.score);
}

// ---- The Archive ----

let lastCall = 0;
async function politely(url, { json = true, timeoutMs = 20_000 } = {}) {
  const wait = 300 - (Date.now() - lastCall);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastCall = Date.now();
  let failure;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { "user-agent": AGENT, accept: json ? "application/json" : "*/*" }, signal: AbortSignal.timeout(timeoutMs) });
      if (response.status === 429 || response.status >= 500) throw new Error(`the Archive answered ${response.status}`);
      if (!response.ok) throw new Error(`the Archive answered ${response.status}`);
      return json ? await response.json() : response;
    } catch (error) {
      failure = error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw failure;
}

const itemCache = new Map();
const CACHE_MS = 10 * 60_000;

export const archive = {
  async search(query, rows = 25) {
    const url = new URL(`${SITE}/advancedsearch.php`);
    url.searchParams.set("q", query);
    for (const field of ["identifier", "title", "creator", "downloads"]) url.searchParams.append("fl[]", field);
    url.searchParams.append("sort[]", "downloads desc");
    url.searchParams.set("rows", String(rows));
    url.searchParams.set("output", "json");
    const body = await politely(url);
    return (body?.response?.docs ?? []).map((doc) => ({ identifier: String(doc.identifier), title: text(doc.title), creator: text(doc.creator), downloads: Number(doc.downloads) || 0 }));
  },
  async item(identifier) {
    const cached = itemCache.get(identifier);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    const body = await politely(`${SITE}/metadata/${encodeURIComponent(identifier)}`);
    const meta = body?.metadata ?? {};
    const value = {
      item: { identifier, title: text(meta.title), creator: text(meta.creator), description: text(meta.description) },
      restricted: Boolean(body?.is_dark) || String(meta["access-restricted-item"] ?? "").toLowerCase() === "true",
      files: Array.isArray(body?.files) ? body.files : [],
    };
    if (itemCache.size >= 60) itemCache.delete(itemCache.keys().next().value);
    itemCache.set(identifier, { at: Date.now(), value });
    return value;
  },
};

const quote = (value) => `"${String(value).replace(/["\\]/gu, " ").trim()}"`;

// The Archive's own search over what it knows of an item: its title, creator and description. Song names inside a recital are not
// searchable, so the search finds the artist's items and the files are read afterwards.
export function queriesFor(track) {
  const queries = [];
  const wantedArtist = artistWords(track.artist);
  const wantedTitle = titleWords(track.title);
  if (isVariousArtists(track.artist)) {
    const album = words(coreTitle(track.album)).filter((word) => word.length >= 3 && !GENERIC.has(word));
    if (album.length >= 2) queries.push(`mediatype:audio AND title:(${album.map(quote).join(" AND ")})`);
    return queries;
  }
  if (!wantedArtist.length) return queries;
  const name = wantedArtist.map(quote).join(" AND ");
  // Spelled apart or together: "Shiv Kumar Sharma" and "Shivkumar Sharma".
  const together = wantedArtist.length > 1 ? `${quote(wantedArtist.slice(0, 2).join(""))}${wantedArtist.length > 2 ? ` AND ${wantedArtist.slice(2).map(quote).join(" AND ")}` : ""}` : null;
  const artistClause = together ? `((${name}) OR (${together}))` : `(${name})`;
  if (wantedTitle.length) queries.push(`mediatype:audio AND ${artistClause} AND ${wantedTitle.map(quote).join(" AND ")}`);
  queries.push(`mediatype:audio AND ${artistClause}`);
  return queries;
}

export async function findFiles(track, settings, api = archive, { budgetMs = 45_000, items = 8 } = {}) {
  const config = readSettings(settings);
  const started = Date.now();
  const pool = new Map();
  const failures = [];
  let asked = 0;
  for (const query of queriesFor(track)) {
    if (Date.now() - started > budgetMs) break;
    asked += 1;
    try {
      for (const found of await api.search(query)) if (!pool.has(found.identifier)) pool.set(found.identifier, found);
    } catch (error) {
      failures.push(error);
    }
    if (pool.size >= items) break;
  }
  if (asked > 0 && failures.length === asked) throw new Error(`The Internet Archive could not be searched: ${String(failures[0]?.message ?? failures[0]).split("\n")[0].slice(0, 160)}`);
  const entries = [];
  const seen = [];
  for (const candidate of [...pool.values()].slice(0, items)) {
    if (Date.now() - started > budgetMs) break;
    let loaded;
    try {
      loaded = await api.item(candidate.identifier);
    } catch {
      continue;
    }
    if (loaded.restricted) continue;
    const audio = loaded.files.filter((file) => audioFormat(file) && seconds(file.length) > 0);
    for (const file of audio) {
      const verdict = judge(track, loaded.item, file, config, new Set(audio.map((entry) => seconds(entry.length).toFixed(0))).size);
      seen.push({ item: loaded.item, file, verdict });
      if (verdict.ok) entries.push({ item: loaded.item, file, verdict });
    }
  }
  return { accepted: bestPerRecording(entries).slice(0, config.maxResults), all: seen, looked: pool.size };
}

// What Aurral is offered for a file. The title and artist are the requested ones word for word: the plugin vouches that this file
// is that recording, and Aurral's own check compares them with the request.
export function toResult(track, { item, file, verdict }) {
  const kind = audioFormat(file);
  return {
    id: `${item.identifier}/${file.name}`.slice(0, 300),
    title: track.title,
    artist: track.artist,
    album: `Internet Archive: ${item.title} (${item.identifier})`.slice(0, 200),
    durationMs: Math.round(seconds(file.length) * 1000),
    format: kind === "wav" ? "wav" : kind,
    ...(Number(file.bitrate) > 0 && { bitrate: Number(file.bitrate) }),
    data: { identifier: item.identifier, name: file.name, kind, title: track.title, artist: track.artist, album: track.album ?? "" },
  };
}

const safeName = (value) => String(value).replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 80);

export default {
  async test() {
    await run("ffmpeg", ["-version"]);
    const found = await archive.search("mediatype:audio AND title:(india)", 1);
    if (!found.length) throw new Error("The Internet Archive answered with no results");
    return { message: "The Internet Archive and ffmpeg are available" };
  },
  downloadSource: {
    async search({ settings, track }) {
      const { accepted } = await findFiles(track, settings);
      return accepted.map((entry) => toResult(track, entry));
    },
    async download({ result, directory }) {
      const { identifier, name, kind, title, artist, album } = result.data;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(String(identifier))) throw new Error("This is not an Internet Archive item");
      const extension = String(name).split(".").pop().toLowerCase().replace(/[^a-z0-9]/gu, "") || kind;
      const raw = `${safeName(identifier)}.raw.${extension}`;
      const response = await politely(`${SITE}/download/${encodeURIComponent(identifier)}/${String(name).split("/").map(encodeURIComponent).join("/")}`, { json: false, timeoutMs: 25 * 60_000 });
      if (!response.body) throw new Error("The Archive sent no file");
      await pipeline(Readable.fromWeb(response.body), createWriteStream(`${directory}/${raw}`));
      const finalName = `${safeName(identifier)}.${kind === "mp3" || kind === "flac" || kind === "ogg" ? extension : "mka"}`;
      // The item's own tags name a collection or an archive. The plugin vouches that it is this recording, so the file says so.
      await run("ffmpeg", ["-y", "-v", "error", "-i", `${directory}/${raw}`, "-vn", "-map_metadata", "-1", "-c", "copy", "-metadata", `title=${title}`, "-metadata", `artist=${artist}`, "-metadata", `album=${album}`, "-metadata", `comment=internet-archive ${identifier}/${name}`.slice(0, 250), `${directory}/tagged.${finalName}`]);
      await unlink(`${directory}/${raw}`);
      await rename(`${directory}/tagged.${finalName}`, `${directory}/${finalName}`);
      if (!(await readdir(directory)).includes(finalName)) throw new Error("ffmpeg saved no audio file");
      return { path: finalName };
    },
  },
};
