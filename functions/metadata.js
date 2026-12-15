// Book metadata generation with Claude, shared by the Cloud Function
// (index.js) and the batch importer (tools/import-books.js).
const { default: Anthropic } = require("@anthropic-ai/sdk");
const { zodOutputFormat } = require("@anthropic-ai/sdk/helpers/zod");
const { z } = require("zod");

// The library's topics. Each has a spine colour in styles/base.css
// (spaces and "/" become "-", e.g. --AI-Intelligence) and a filter button,
// so Claude may only choose from these. Add a colour there when adding one here.
const TOPIC_TAGS = [
  "History", "Cultural Criticism", "American Politics", "Social Commentary",
  "Science", "Philosophy", "Environmentalism", "Politics", "Fiction",
  "Psychology", "Memoir", "Self-Development", "Technology", "Spirituality",
  "Neuroscience", "Power Structures", "Sociology", "AI/Intelligence",
  "Digital Age", "Biography", "Climate", "Economics", "Dystopian",
  "Democracy", "Creativity", "Poetry", "Ethics", "Education",
];

// The shape Claude must return; structured outputs guarantee valid JSON
// and that every tag is one of TOPIC_TAGS.
const BookMetadata = z.object({
  summary: z.string(),
  pageCount: z.number().int(),
  yearPublished: z.number().int(), // negative for BCE
  contentTags: z.array(z.enum(TOPIC_TAGS)),
});

function buildPrompt(title, author) {
  return `
You are a digital librarian. Given the following book title and author, generate the following:
- A short summary (1-3 paragraphs, max 8 sentences per paragraph)
- Estimated page count
- Estimated year published (use most referenced or most recent edition; a negative number for BCE)
- contentTags: the 2-4 topics from this list that best describe the book, most important first: ${TOPIC_TAGS.join(", ")}

Title: ${title}
Author: ${author}
`;
}

class MetadataError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Returns { summary, pageCount, yearPublished, contentTags }.
// Throws MetadataError (with an HTTP-style status) or Anthropic.APIError.
async function generateBookMetadata(client, title, author) {
  const response = await client.messages.parse({
    model: "claude-haiku-5-5",
    max_tokens: 16000,
    // A short lookup task: low effort keeps it quick and cheap.
    output_config: {
      effort: "low",
      format: zodOutputFormat(BookMetadata),
    },
    messages: [{ role: "user", content: buildPrompt(title, author) }],
  });

  if (response.stop_reason === "refusal") {
    console.warn("Claude declined:", response.stop_details);
    throw new MetadataError("Claude declined to describe this book", 422);
  }
  if (!response.parsed_output) {
    console.error("No parsable output. stop_reason:", response.stop_reason);
    throw new MetadataError("Claude returned no usable metadata", 502);
  }
  return response.parsed_output;
}

module.exports = { Anthropic, MetadataError, generateBookMetadata };
