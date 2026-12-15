import { initAuth, db } from './auth.js';
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { renderBookshelf } from './bookshelf.js';
import { initFilters } from './filters.js';
import { initThemeToggle } from './theme-toggle.js';
import {
  SORT_OPTIONS, sortBooks, matchesSearch, loadSortChoice, saveSortChoice,
} from './sort.js';
import { debounce } from './utils.js';

// What the shelf currently shows: search text, selected topics, sort order.
const view = { query: '', tags: [], sort: loadSortChoice() };
let books = [];

initAuth();
initThemeToggle();
initSearch();
initSort();
loadLibrary();

// Fetch the library once and share it with the shelf and the filters.
async function loadLibrary() {
  const snapshot = await getDocs(collection(db, "books"));
  books = snapshot.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
  renderBookshelf(books, {
    // A new status can move the book when sorting by status.
    onStatusChange: () => { if (view.sort === 'status') applyView(); },
  });
  initFilters(books, (tags) => {
    view.tags = tags;
    applyView();
  });
  applyView();
}

function initSearch() {
  const input = document.getElementById('book-search');
  const update = debounce(() => {
    view.query = input.value;
    applyView();
  }, 150);
  input.addEventListener('input', update);
}

function initSort() {
  const select = document.getElementById('book-sort');
  for (const [value, label] of Object.entries(SORT_OPTIONS)) {
    select.add(new Option(label, value, false, value === view.sort));
  }
  select.addEventListener('change', () => {
    view.sort = select.value;
    saveSortChoice(view.sort);
    applyView();
  });
}

// Show the books that match the search and topics, in the chosen order.
function applyView() {
  const shelf = document.getElementById('bookshelf');
  const ordered = sortBooks(books, view.sort);
  let shown = 0;
  const fragment = document.createDocumentFragment();
  for (const book of ordered) {
    const tags = book.contentTags || [];
    const visible = matchesSearch(book, view.query) &&
      (view.tags.length === 0 || view.tags.some((tag) => tags.includes(tag)));
    book.el.style.display = visible ? '' : 'none';
    if (visible) shown++;
    fragment.appendChild(book.el);
  }
  shelf.appendChild(fragment);

  const count = document.getElementById('result-count');
  const total = books.length;
  if (shown === total) count.textContent = `${total} books`;
  else if (shown === 0) count.textContent = 'No books match';
  else count.textContent = `${shown} of ${total} books`;
}
