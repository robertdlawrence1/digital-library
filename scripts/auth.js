// Firebase & Firestore setup
import { initializeApp } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-analytics.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/9.22.0/firebase-auth.js";
import { OWNER_UID } from './config.js';

// Firebase config
const firebaseConfig = {
  apiKey: "AIzaSyAC2xKlseyouk18Dr8A-ocoqY77OP56Jtk",
  authDomain: "digital-library-4f53e.firebaseapp.com",
  projectId: "digital-library-4f53e",
  storageBucket: "digital-library-4f53e.appspot.com",
  messagingSenderId: "775289018267",
  appId: "1:775289018267:web:86ea3e5cad787a2a0e733e",
  measurementId: "G-4BVT6LVMHX"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
getAnalytics(app);
const db = getFirestore(app);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

export function initAuth() {
  const authContainer = document.getElementById('auth-container');

  function renderSignInButton() {
    authContainer.innerHTML = `
      <button class="auth-btn" id="sign-in-btn">Sign In with Google</button>
    `;
    document.getElementById('sign-in-btn').addEventListener('click', () => {
      signInWithPopup(auth, provider)
        .then((result) => {
          const user = result.user;
          console.log("Signed in as:", user.displayName, "uid:", user.uid);
        })
        .catch((error) => {
          console.error("Popup sign-in error:", error);
        });
    });
  }

  function renderSignOutButton(user) {
    authContainer.innerHTML = `
      <div class="user-info">
        <span>${user.displayName}</span>
        <button class="auth-btn" id="sign-out-btn">Sign Out</button>
      </div>
    `;
    document.getElementById('sign-out-btn').addEventListener('click', () => {
      signOut(auth);
    });
  }

  // Auto-update UI based on login state
  onAuthStateChanged(auth, (user) => {
    // Owner-only controls are hidden by CSS unless body has .is-owner.
    // Firestore rules and the Cloud Function enforce the same check.
    document.body.classList.toggle('is-owner', isOwner());
    if (user) {
      renderSignOutButton(user);
    } else {
      renderSignInButton();
    }
  });
}

export function isOwner() {
  return auth.currentUser?.uid === OWNER_UID;
}

export { db, auth };
