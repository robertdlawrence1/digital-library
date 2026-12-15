#!/usr/bin/env node
// Batch-import books into the library's Firestore "books" collection.
//
// The list file has one book per line: "Title — Author" (em dash with spaces).
// Books already in the library (matched by main title, ignoring subtitles,
// case and punctuation) are not added again, so re-running is safe; if the
// list gives a different title for one (usually a fuller subtitle), the
// library's title is updated to the list's.
//
// Dry run (default; reads the public library, writes nothing):
//   node tools/import-books.js "~/Downloads/Reading List.txt"
// Import:
//   CLAUDE_API_KEY=... node tools/import-books.js "<list>" --write
// Options: --limit N (import at most N books), --concurrency N (default 5).
// Writing uses Google Application Default Credentials
// (gcloud auth application-default login).

const fs = require("fs");

const PROJECT_ID = "digital-library-4f53e";
const BOOKS_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
  "/databases/(default)/documents/books";

function parseArgs(argv) {
  const opts = { file: null, write: false, limit: Infinity, concurrency: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--write") opts.write = true;
    else if (a === "--limit") opts.limit = Number(argv[++i]);
    else if (a === "--concurrency") opts.concurrency = Number(argv[++i]);
    else if (!opts.file) opts.file = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }
  if (!opts.file) throw new Error("Usage: import-books.js <list file> [--write] [--limit N]");
  return opts;
}

function parseList(text) {
  const books = [];
  const problems = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const parts = trimmed.split(" — ");
    if (parts.length < 2) {
      problems.push(`line ${i + 1}: no " — " separator: ${trimmed}`);
      return;
    }
    const author = parts.pop().trim();
    books.push({ title: parts.join(" — ").trim(), author, line: i + 1 });
  });
  return { books, problems };
}

// "The Known Citizen: A History of Privacy" -> "known citizen"
function titleKey(title) {
  return title
    .split(/[:(]/)[0]
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(the|a|an) /, "");
}

// "Jonathan Haidt, Greg Lukianoff" -> ["haidt", "lukianoff"]
function authorSurnames(author) {
  return author
    .replace(/\(.*?\)/g, "")
    .split(/,| and | with | & /)
    .map((name) => name
      .normalize("NFKD").replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z\s-]/g, "")
      .trim()
      .split(/\s+/)
      .pop())
    .filter(Boolean);
}

// The books collection is publicly readable, so this needs no credentials.
async function fetchExistingBooks() {
  const books = [];
  let pageToken = "";
  do {
    const url = `${BOOKS_URL}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ""}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Reading library failed: ${res.status} ${await res.text()}`);
    const body = await res.json();
    for (const doc of body.documents || []) {
      const f = doc.fields || {};
      books.push({
        id: doc.name.split("/").pop(),
        title: f.title?.stringValue || "",
        author: f.author?.stringValue || "",
      });
    }
    pageToken = body.nextPageToken || "";
  } while (pageToken);
  return books;
}

function plan(listBooks, existing) {
  const byKey = new Map(existing.map((b) => [titleKey(b.title), b]));
  const seen = new Set();
  const toAdd = [];
  const alreadyHave = [];
  const retitle = [];
  const authorMismatch = [];
  const duplicatesInList = [];
  for (const b of listBooks) {
    const key = titleKey(b.title);
    if (seen.has(key)) {
      duplicatesInList.push(b);
      continue;
    }
    seen.add(key);
    // Also match a library entry saved under the subtitle
    // ("Fuzz: When Nature Breaks the Law" vs "When Nature Breaks the Law").
    const subtitle = b.title.includes(":") ? titleKey(b.title.split(":").slice(1).join(":")) : "";
    const match = byKey.get(key) || (subtitle && byKey.get(subtitle));
    if (!match) {
      toAdd.push(b);
      continue;
    }
    alreadyHave.push(b);
    if (match.title !== b.title) retitle.push({ id: match.id, from: match.title, to: b.title });
    const listAuthors = new Set(authorSurnames(b.author));
    if (!authorSurnames(match.author).some((s) => listAuthors.has(s))) {
      authorMismatch.push({ list: b, library: match });
    }
  }
  const listKeys = new Set(listBooks.flatMap((b) => [
    titleKey(b.title),
    ...(b.title.includes(":") ? [titleKey(b.title.split(":").slice(1).join(":"))] : []),
  ]));
  const notInList = existing.filter((b) => !listKeys.has(titleKey(b.title)));
  return { toAdd, alreadyHave, retitle, authorMismatch, duplicatesInList, notInList };
}

async function runPool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

let db = null;
let FieldValue = null;
function firestore() {
  if (!db) {
    const admin = require("firebase-admin");
    admin.initializeApp({ projectId: PROJECT_ID });
    db = admin.firestore();
    FieldValue = admin.firestore.FieldValue;
  }
  return db;
}

async function retitleBooks(changes) {
  for (const c of changes) {
    await firestore().collection("books").doc(c.id).update({ title: c.to });
    console.log(`✔ retitled "${c.from}" -> "${c.to}"`);
  }
}

async function importBooks(books, concurrency) {
  const apiKey = process.env.CLAUDE_API_KEY;
  if (!apiKey) throw new Error("Set CLAUDE_API_KEY to import (see the header comment).");

  const { Anthropic, generateBookMetadata } = require("../metadata");
  const db = firestore();
  const client = new Anthropic({ apiKey });

  const failed = [];
  let done = 0;
  await runPool(books, concurrency, async (book) => {
    try {
      const meta = await generateBookMetadata(client, book.title, book.author);
      await db.collection("books").add({
        ...meta,
        title: book.title,
        author: book.author,
        addedAt: FieldValue.serverTimestamp(),
      });
      done++;
      console.log(`✔ [${done}/${books.length}] ${book.title} — ${book.author}`);
    } catch (err) {
      failed.push({ ...book, error: err.message });
      console.error(`✘ ${book.title} — ${book.author}: ${err.message}`);
    }
  });
  return { added: done, failed };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { books, problems } = parseList(fs.readFileSync(opts.file, "utf8"));
  const existing = await fetchExistingBooks();
  const p = plan(books, existing);

  console.log(`List: ${books.length} books. Library: ${existing.length} books.`);
  console.log(`Already in library: ${p.alreadyHave.length}. New: ${p.toAdd.length}.`);
  for (const msg of problems) console.log(`Skipped unreadable ${msg}`);
  if (p.duplicatesInList.length) {
    console.log(`\nListed twice (imported once):`);
    for (const b of p.duplicatesInList) console.log(`  line ${b.line}: ${b.title}`);
  }
  if (p.authorMismatch.length) {
    console.log(`\nSame title, different author (skipped; check these):`);
    for (const m of p.authorMismatch) {
      console.log(`  "${m.list.title}": list says ${m.list.author}, library has ${m.library.author}`);
    }
  }
  if (p.notInList.length) {
    console.log(`\nIn the library but not on the list (left alone):`);
    for (const b of p.notInList) console.log(`  ${b.title} — ${b.author}`);
  }

  const retitles = p.retitle.slice(0, opts.limit);
  const batch = p.toAdd.slice(0, opts.limit);
  if (!opts.write) {
    console.log(`\nWould retitle ${retitles.length} books to match the list:`);
    for (const c of retitles) console.log(`  "${c.from}" -> "${c.to}"`);
    console.log(`\nWould add ${batch.length} books:`);
    for (const b of batch) console.log(`  ${b.title} — ${b.author}`);
    console.log("\nDry run: nothing written. Add --write to import.");
    return;
  }

  if (retitles.length) {
    console.log(`\nRetitling ${retitles.length} books...`);
    await retitleBooks(retitles);
  }

  console.log(`\nImporting ${batch.length} books...`);
  const { added, failed } = await importBooks(batch, opts.concurrency);
  console.log(`\nAdded ${added}. Failed ${failed.length}.`);
  if (failed.length) {
    const out = "import-failures.txt";
    fs.writeFileSync(out, failed.map((b) => `${b.title} — ${b.author}`).join("\n") + "\n");
    console.log(`Failed books written to ${out}; run again with that file to retry.`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
