# ADR-0030 — One file, `search.json`, for the search of a whole library

**Status:** accepted (2026-12-28)

## Context

A visitor's search read only titles. The notes of a library could not be searched at all: they are in the files of each
exhibit, and the gallery does not load those. Studio searches the titles, descriptions and details of the items, and the
text and tags of the notes. A visitor expects the same.

## Decision

Each publish writes `search.json` at the top of the tree, beside `images.json`
([ADR-0023](0023-library-level-image-index.md)). It has one entry for each item: the exhibit, the item, its words (as
`itemWords` gives them, the title first), and its notes with id, plain text and tags. `images.json` does not change.

- **Only what a visitor can read anyway** ([ADR-0028](0028-public-copies-hold-no-history.md)). No deleted note, no
  earlier wording, no exhibit that is hidden from the gallery, no author and no name of an original file. `public-copy.test.ts` checks the
  fields, and that each word is also in the manifest of the exhibit.
- **It is made from what the publish holds in memory.** An exhibit that the publish skips is in it too.
- **The gallery asks for it at the first typed letter**, never before, and once for each visit. Titles are found at once.
  Until the notes are here, the page says "Looking in the notes…" and guesses no typing mistake.
- **A failed load is said, with "Try again".** The page never says "nothing matches" when it did not search. A site of an
  older Archie has no such file, and the page says that only titles were searched.
- **Save-Data does not stop it.** The visitor asked for it by typing.
- **It is on the list of Archie's own files** ([ADR-0029](0029-archie-deletes-only-its-own-files.md)). A site of an older
  Archie gets it at the next publish. Where the person has a `search.json` of their own, that one stays, and Archie says so.
- An open exhibit does not use it: its items and notes are loaded already.

## Size

Measured with gzip, on text from this repository's documents, and ids as Archie makes them. A note of the sample site has
26 words on average.

| Library | Notes of | Size |
| --- | --- | --- |
| 10 exhibits, 100 items, 500 notes | 30 words | 62 KB |
| 60 exhibits, 1,200 items, 10,000 notes | 26 words | 1.0 MB |
| the same | 30 words | 1.1 MB |
| the same | 60 words | 1.7 MB or more |

In the largest one a key takes less than 10 ms, and a typing mistake about 50 ms (Node, on a desktop computer).

## Prior art

Quire makes a Pagefind index when it builds a publication (`packages/11ty/_plugins/search/search.js`): many small files,
and a WebAssembly program that loads those that a word needs. That is right for a book with many pages of text. Here one
plain file is enough. It needs no second program on the page, the search is the same code as in Studio, and it works in a
zip and in the browser's own storage, which have no server.

## Rejected

- **One file for each exhibit.** A search of the whole library needs all of them: for the largest library 60 requests and
  1.13 MB, against one request and 1.05 MB.
- **Read the notes of each exhibit when the visitor searches.** It is the same number of requests, with much larger files.
- **Shards by the first letters, as Pagefind has.** For more than 10,000 notes this can be needed. See the roadmap, 1.2.
