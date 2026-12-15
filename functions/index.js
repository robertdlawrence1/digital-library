const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const cors = require("cors")({ origin: true });
const { Anthropic, MetadataError, generateBookMetadata } = require("./metadata");

admin.initializeApp();

// Only the library owner may generate metadata (each call costs API credits).
// Keep in step with OWNER_UID in scripts/config.js and firestore.rules.
const OWNER_UID = "mhtk9YwTVxaN2bTTWa7K6YBFUL82";

// Returns the caller's uid if the request carries a valid Firebase ID token.
async function getCallerUid(req) {
  const match = (req.get("Authorization") || "").match(/^Bearer (.+)$/);
  if (!match) return null;
  try {
    const decoded = await admin.auth().verifyIdToken(match[1]);
    return decoded.uid;
  } catch (err) {
    console.warn("Rejected invalid ID token:", err.message);
    return null;
  }
}

exports.generateMetadataV2 = onRequest({
  region: "us-central1",
  secrets: ["CLAUDE_API_KEY"],
  // The account the function already runs as (it can read CLAUDE_API_KEY).
  // The old `serviceAccountEmail` key was ignored by firebase-functions.
  serviceAccount: "775289018267-compute@developer.gserviceaccount.com",
}, (req, res) => {
  cors(req, res, async () => {
    if (req.method === "OPTIONS") {
      res.set("Access-Control-Allow-Origin", "*");
      res.set("Access-Control-Allow-Methods", "POST");
      res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.set("Access-Control-Max-Age", "3600");
      return res.status(204).send("");
    }

    res.set("Access-Control-Allow-Origin", "*");

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Use POST" });
    }

    const callerUid = await getCallerUid(req);
    if (!callerUid) {
      return res.status(401).json({ error: "Sign in required" });
    }
    if (callerUid !== OWNER_UID) {
      return res.status(403).json({ error: "Only the library owner can add books" });
    }

    const apiKey = process.env.CLAUDE_API_KEY;

    if (!apiKey) {
      console.error("Claude API key is missing.");
      return res.status(500).json({ error: "Claude API key not found" });
    }

    const { title, author } = req.body;

    if (!title || !author) {
      return res.status(400).json({ error: "Missing title or author in request body" });
    }

    try {
      const client = new Anthropic({ apiKey });
      const metadata = await generateBookMetadata(client, title, author);
      return res.status(200).json(metadata);
    } catch (err) {
      if (err instanceof MetadataError) {
        return res.status(err.status).json({ error: err.message });
      }
      if (err instanceof Anthropic.APIError) {
        console.error(`Claude API error ${err.status}:`, err.message);
      } else {
        console.error("Claude metadata generation failed:", err);
      }
      return res.status(500).json({ error: "Failed to generate metadata", details: err.message });
    }
  });
});
