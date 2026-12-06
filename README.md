# Internet Archive, a plugin for Aurral

The Internet Archive holds a lot of music that no store or streaming service carries: radio broadcasts, archive recordings of concerts, digitised 78 rpm records and cassettes. This plugin is an Aurral download source that takes a file from the Archive when it is clearly the requested recording.

It is searched after the built-in sources, so a copy from a store or a streaming service always wins.

## How it decides

For each track it asks the Archive for items that name the artist, reads the files of the best few, and accepts a file only when all of these hold:

- **Length.** The file is within a few seconds of the track's length. A track with no known length is never accepted: the length is the one thing both sides know for certain.
- **Title.** The words of the song's title are in the file's own title or name. A name found only on the item (its title or description) counts when the item holds a single recording and the name appears as written, in order. A cassette of several ragas, or a title that merely lists the words ("Raga Lalit, Raga Bhatiyar"), cannot vouch for one file. A spelling variant of a word counts (`Saigal` and `Sehgal`, `Joshi` and `Joshee`), a different word does not. A title made only of generic words (`Raga`) names nothing and is refused.
- **Artist.** The artist's name is in the item's title, creator or the file's credit. An honorific (Pandit, Ustad, Smt.) is not part of the name. You can turn this off for tracks whose artist is not named on any item. For a compilation (`Various Artists`) the album's name has to be the item's.
- **Same show.** A live album names its night (`1997-06-28: Glastonbury`). A file or item from another year is another recording and is refused.
- **Not a different kind of recording.** Karaoke, remix, cover, tribute and similar words skip the file, unless the track's own title has the word.

When the Archive keeps both a lossless original and its MP3 derivative, one copy is offered. It offers the best few; Aurral then judges them like any other source and checks the downloaded file again.

## Why it tags the file

Files on the Archive carry the uploader's tags, if any. The plugin has already decided, by the rules above, that the file is the requested recording, so it writes the requested title, artist and album into the file's tags with ffmpeg (a copy of the audio, not a re-encode) and keeps the item and file name in the comment. Aurral still checks the file's length and tags afterwards, but those tags are now the plugin's word, which is why the rules above lean toward refusing.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Length tolerance (seconds) | 5 | How far the file's length may differ from the track's (1 to 30). |
| Accept an item that does not name the artist | off | Off means the artist's name must be on the item. |
| Results offered per track | 3 | 1 to 10. |
| Skip items whose title has | karaoke, remix, cover, tribute, tutorial, ringtone, mashup, slowed, reverb, 8d | Comma-separated. |

## Install

In Aurral, open **Settings > Plugins**, paste `https://github.com/AtlasPilotPuppy/aurral-internet-archive`, and install it. Then, on the plugin's page, press **Test** and turn the plugin on. It starts at priority 55: after the built-in yt-dlp source (default 50). Lower numbers are searched first. An empty setting uses its default, shown as grey text on the page.

It needs `ffmpeg` on the Aurral server, which the official Aurral image has, and it reaches only `archive.org`.

## What to expect

Most commercial releases are not on the Archive, and the Archive's recordings of the same artists are usually other performances: a radio broadcast or a concert, not the studio album. Where it has the exact recording, it finds it. Measured on one library: of 132 tracks that every other source had failed (old Indian classical and film music, and live bootlegs), the plugin found a verified match for 1. The nearest others were another performance of the same raga, 54 seconds to 5 minutes away in length. It is a last resort for the rare track that only the Archive has, not a way to fill a library.

The Archive's search sees an item's title, creator and description, not the song names inside a recital, so the plugin reads the files of the artist's best few items instead. A song that is one part of a long single recording is not found.

## Be aware

The Archive does not vouch for rights: items are uploaded by many people, and some are licensed for non-commercial use only. You are responsible for what you download and keep. The plugin identifies a recording by title, length and artist, so it can still pick another take of the same song; keep the length tolerance small when that matters more than finding the track. It makes one search and at most a handful of metadata requests per track, a little apart, and sends a User-Agent that names the plugin.

## Tests

```
node --test tests/*.test.mjs
```

The tests cover the judging rules and need no network. Plugins are in beta, and so is Aurral's plugin API, so a future Aurral release can need an update here.

## License

MIT.
