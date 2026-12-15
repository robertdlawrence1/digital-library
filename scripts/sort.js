// Sorting and search matching for the bookshelf.

const SORT_KEY = 'sort';

export const SORT_OPTIONS = {
  author: 'Author (A–Z)',
  title: 'Title (A–Z)',
  'year-new': 'Year published (newest)',
  'year-old': 'Year published (oldest)',
  added: 'Recently added',
  status: 'Reading status',
};

// Lowercase, strip accents and punctuation: "Benjamín" -> "benjamin".
export function normalize(text = '') {
  return text
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const SURNAME_PARTICLES = new Set(['le', 'la', 'de', 'du', 'da', 'van', 'von', 'der', 'den', 'del']);
const NAME_SUFFIXES = /^(jr\.?|sr\.?|ii|iii|iv)$/i;

// "Ursula K. Le Guin" -> "le guin ursula k"; uses the first listed author.
function authorKey(author = '') {
  const first = author
    .replace(/\(.*?\)/g, '')
    .replace(/,\s*Lord\b/, ' Lord')
    .split(/,|\s+and\s+|\s+with\s+|\s+&\s+/)[0]
    .trim();
  const words = first.split(/\s+/).filter((w) => w && !NAME_SUFFIXES.test(w));
  const surname = [words.pop() || ''];
  while (words.length && SURNAME_PARTICLES.has(words[words.length - 1].toLowerCase())) {
    surname.unshift(words.pop());
  }
  return normalize(`${surname.join(' ')} ${words.join(' ')}`);
}

// "The Power Broker" -> "power broker"
function titleKey(title = '') {
  return normalize(title).replace(/^(the|a|an) /, '');
}

const STATUS_ORDER = { reading: 0, read: 1, unread: 2 };

function compareText(a, b) {
  return a.localeCompare(b);
}

// Missing values sort last whichever way the list runs.
function compareNumber(a, b, direction) {
  const aMissing = !Number.isFinite(a);
  const bMissing = !Number.isFinite(b);
  if (aMissing || bMissing) return aMissing - bMissing;
  return direction * (a - b);
}

function addedMillis(book) {
  return book.addedAt?.toMillis ? book.addedAt.toMillis() : NaN;
}

const byAuthor = (a, b) =>
  compareText(authorKey(a.author), authorKey(b.author)) || compareText(titleKey(a.title), titleKey(b.title));

const COMPARATORS = {
  author: byAuthor,
  title: (a, b) => compareText(titleKey(a.title), titleKey(b.title)) || byAuthor(a, b),
  'year-new': (a, b) => compareNumber(a.yearPublished, b.yearPublished, -1) || byAuthor(a, b),
  'year-old': (a, b) => compareNumber(a.yearPublished, b.yearPublished, 1) || byAuthor(a, b),
  added: (a, b) => compareNumber(addedMillis(a), addedMillis(b), -1) || byAuthor(a, b),
  status: (a, b) => {
    const rank = (book) => STATUS_ORDER[(book.readingStatus || '').toLowerCase()] ?? 3;
    return rank(a) - rank(b) || byAuthor(a, b);
  },
};

export function sortBooks(books, sort) {
  return [...books].sort(COMPARATORS[sort] || COMPARATORS.author);
}

// Every word of the query must appear in the title or author.
export function matchesSearch(book, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const haystack = normalize(`${book.title} ${book.author}`);
  return words.every((word) => haystack.includes(word));
}

export function loadSortChoice() {
  try {
    const saved = localStorage.getItem(SORT_KEY);
    if (saved in SORT_OPTIONS) return saved;
  } catch (err) {
    // Storage can be blocked; fall back to the default.
  }
  return 'author';
}

export function saveSortChoice(sort) {
  try {
    localStorage.setItem(SORT_KEY, sort);
  } catch (err) {
    // Not remembering the choice is harmless.
  }
}
