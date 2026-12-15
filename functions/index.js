const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const cors = require("cors")({ origin: true });
const { default: Anthropic } = require("@anthropic-ai/sdk");
const { zodOutputFormat } = require("@anthropic-ai/sdk/helpers/zod");
const { z } = require("zod");

admin.initializeApp();

// The shape Claude must return; structured outputs guarantee valid JSON.
const BookMetadata = z.object({
  summary: z.string(),
  pageCount: z.number().int(),
  yearPublished: z.number().int(), // negative for BCE
  contentTags: z.array(z.string()),
});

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

// Gen 2, region + secret declaration (using serviceAccountEmail explicitly)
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

    const prompt = `
You are a digital librarian. Given the following book title and author, generate the following:
- A short summary (1-3 paragraphs, max 8 sentences per paragraph)
- Estimated page count
- Estimated year published (use most referenced or most recent edition; a negative number for BCE)
- A list of contentTags (3-8 keywords describing genre, themes, or topics; match existing Firestore tag list if possible)

Title: ${title}
Author: ${author}
`;

    try {
      const client = new Anthropic({ apiKey });
      const response = await client.messages.parse({
        model: "claude-haiku-5-5",
        max_tokens: 16000,
        // A short lookup task: low effort keeps it quick and cheap.
        output_config: {
          effort: "low",
          format: zodOutputFormat(BookMetadata),
        },
        messages: [{ role: "user", content: prompt }],
      });

      if (response.stop_reason === "refusal") {
        console.warn("Claude declined:", response.stop_details);
        return res.status(422).json({ error: "Claude declined to describe this book" });
      }
      if (!response.parsed_output) {
        console.error("No parsable output. stop_reason:", response.stop_reason);
        return res.status(502).json({ error: "Claude returned no usable metadata" });
      }

      return res.status(200).json(response.parsed_output);
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        console.error(`Claude API error ${err.status}:`, err.message);
      } else {
        console.error("Claude metadata generation failed:", err);
      }
      return res.status(500).json({ error: "Failed to generate metadata", details: err.message });
    }
  });
});
