import { db, auth, isOwner } from './auth.js';
import {
  collection,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";

const generateMetadata = async ({ title, author }) => {
  // The function only answers the library owner, proven by this ID token.
  const idToken = await auth.currentUser.getIdToken();
  const response = await fetch("https://generatemetadatav2-cbrgg4aahq-uc.a.run.app", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${idToken}`
    },
    body: JSON.stringify({ title, author })
  });

  if (!response.ok) {
    throw new Error(`Claude API failed: ${response.status}`);
  }

  return response.json();
};

// DOM elements
const titleInput = document.getElementById("book-title");
const authorInput = document.getElementById("book-author");
const generateBtn = document.getElementById("generate-metadata");
const previewSection = document.getElementById("book-preview");
const confirmBtn = document.getElementById("confirm-add-book");

let generatedBook = null;

// 🔍 Generate Metadata with Claude
generateBtn.addEventListener("click", async () => {
  const title = titleInput.value.trim();
  const author = authorInput.value.trim();

  if (!isOwner()) {
    alert("Sign in as the library owner to add books.");
    return;
  }

  if (!title || !author) {
    alert("Please enter both a title and author.");
    return;
  }

  try {
    const result = await generateMetadata({ title, author });
    // Claude only returns summary, pageCount, yearPublished and contentTags,
    // so keep the title and author the user typed.
    generatedBook = { ...result, title, author };

    document.getElementById("preview-title").textContent = generatedBook.title;
    document.getElementById("preview-author").textContent = generatedBook.author;
    document.getElementById("preview-summary").textContent = generatedBook.summary;
    document.getElementById("preview-year").textContent = generatedBook.yearPublished;
    document.getElementById("preview-pages").textContent = generatedBook.pageCount;
    document.getElementById("preview-tags").textContent = generatedBook.contentTags.join(", ");

    previewSection.style.display = "block";
  } catch (error) {
    console.error("❌ Error generating metadata:", error);
    alert("Failed to generate book metadata. Check the console for details.");
  }
});

// ✅ Confirm and add book to Firestore
confirmBtn.addEventListener("click", async () => {
  if (!generatedBook || !isOwner()) return;

  try {
    await addDoc(collection(db, "books"), { ...generatedBook, addedAt: serverTimestamp() });
    alert("✅ Book added to your library!");
    previewSection.style.display = "none";
    titleInput.value = "";
    authorInput.value = "";
  } catch (error) {
    console.error("❌ Error adding book to Firestore:", error);
    alert("Failed to add book to Firestore.");
  }
});
