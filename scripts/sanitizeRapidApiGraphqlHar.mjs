import fs from "node:fs";
import path from "node:path";

const DEFAULT_INPUT = "D:/mahad1/New folder (7)/rapidapi.com4.har";
const DEFAULT_OUTPUT = path.resolve("reports/rapidapi-graphql-sanitized.har");
const MAX_OUTPUT_BYTES = 9 * 1024 * 1024;

const inputPath = path.resolve(process.argv[2] ?? DEFAULT_INPUT);
const outputPath = path.resolve(process.argv[3] ?? DEFAULT_OUTPUT);

const SAFE_REQUEST_HEADERS = new Set([
  "accept",
  "content-type",
  "origin",
  "rapid-client",
]);

const SAFE_RESPONSE_HEADERS = new Set([
  "content-type",
  "content-encoding",
]);

function redactScalar(value, key = "") {
  if (key === "__typename") return value;
  if (value === null) return null;
  if (typeof value === "string") return `[REDACTED:string:${value.length}]`;
  if (typeof value === "number") return 0;
  if (typeof value === "boolean") return value;
  return value;
}

function redactRuntimeValues(value, key = "") {
  if (Array.isArray(value)) {
    return value.map((item) => redactRuntimeValues(item));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        redactRuntimeValues(childValue, childKey),
      ]),
    );
  }

  return redactScalar(value, key);
}

function sanitizeGraphqlRequestText(text) {
  if (!text) return text;

  try {
    const payload = JSON.parse(text);
    const sanitized = { ...payload };

    // Preserve the complete GraphQL document and operation name. Only values
    // supplied at runtime are redacted.
    if ("variables" in sanitized) {
      sanitized.variables = redactRuntimeValues(sanitized.variables);
    }
    if ("extensions" in sanitized) {
      sanitized.extensions = redactRuntimeValues(sanitized.extensions);
    }

    return JSON.stringify(sanitized);
  } catch {
    return "[REDACTED:non-json-request-body]";
  }
}

function sanitizeGraphqlResponseText(text) {
  if (!text) return text;

  try {
    // Preserve every field, object, array, error, and __typename while
    // replacing personal/runtime scalar values.
    return JSON.stringify(redactRuntimeValues(JSON.parse(text)));
  } catch {
    return "[REDACTED:non-json-response-body]";
  }
}

function filterHeaders(headers, allowlist) {
  return (headers ?? []).filter((header) =>
    allowlist.has(header.name.toLowerCase()),
  );
}

function classifyEntry(entry) {
  try {
    const url = new URL(entry.request.url);
    if (url.hostname !== "rapidapi.com") return null;
    if (url.pathname === "/gateway/graphql") return "graphql";

    const decodedPath = decodeURIComponent(url.pathname);
    if (
      decodedPath.startsWith(
        "/hub/_next/static/chunks/app/(platform)/console/[ctxId]/inbox/",
      ) && decodedPath.endsWith(".js")
    ) {
      return "inbox-javascript";
    }

    return null;
  } catch {
    return null;
  }
}

function sanitizeEntry(entry) {
  const requestText = sanitizeGraphqlRequestText(entry.request.postData?.text);
  const responseText = sanitizeGraphqlResponseText(entry.response.content?.text);

  const request = {
    ...entry.request,
    url: "https://rapidapi.com/gateway/graphql",
    headers: filterHeaders(entry.request.headers, SAFE_REQUEST_HEADERS),
    cookies: [],
    queryString: [],
    headersSize: -1,
    bodySize: requestText ? Buffer.byteLength(requestText) : 0,
  };

  if (entry.request.postData) {
    request.postData = {
      mimeType: entry.request.postData.mimeType ?? "application/json",
      text: requestText,
    };
  }

  const response = {
    ...entry.response,
    headers: filterHeaders(entry.response.headers, SAFE_RESPONSE_HEADERS),
    cookies: [],
    headersSize: -1,
    bodySize: responseText ? Buffer.byteLength(responseText) : 0,
    content: {
      ...(entry.response.content ?? {}),
      size: responseText ? Buffer.byteLength(responseText) : 0,
      text: responseText,
      encoding: undefined,
    },
  };

  return {
    ...entry,
    request,
    response,
    serverIPAddress: undefined,
    connection: undefined,
  };
}

function sanitizeInboxJavascriptEntry(entry) {
  const contentText = entry.response.content?.text ?? "";
  const contentBytes = Buffer.byteLength(contentText);

  return {
    ...entry,
    request: {
      ...entry.request,
      headers: filterHeaders(entry.request.headers, SAFE_REQUEST_HEADERS),
      cookies: [],
      queryString: [],
      headersSize: -1,
      bodySize: 0,
    },
    response: {
      ...entry.response,
      headers: filterHeaders(entry.response.headers, SAFE_RESPONSE_HEADERS),
      cookies: [],
      headersSize: -1,
      bodySize: contentBytes,
      content: {
        ...(entry.response.content ?? {}),
        size: contentBytes,
        text: contentText,
        encoding: undefined,
      },
    },
    serverIPAddress: undefined,
    connection: undefined,
  };
}

const source = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const sourceEntries = source.log?.entries ?? [];
const retainedEntries = sourceEntries.flatMap((entry) => {
  const entryType = classifyEntry(entry);
  if (entryType === "graphql") return [sanitizeEntry(entry)];
  if (entryType === "inbox-javascript") {
    return [sanitizeInboxJavascriptEntry(entry)];
  }
  return [];
});

const graphqlEntries = retainedEntries.filter(
  (entry) => classifyEntry(entry) === "graphql",
);
const inboxJavascriptEntries = retainedEntries.filter(
  (entry) => classifyEntry(entry) === "inbox-javascript",
);

const operationCounts = {};
for (const entry of graphqlEntries) {
  try {
    const payload = JSON.parse(entry.request.postData?.text ?? "{}");
    const operationName = payload.operationName ?? "anonymous";
    operationCounts[operationName] = (operationCounts[operationName] ?? 0) + 1;
  } catch {
    operationCounts.unparsed = (operationCounts.unparsed ?? 0) + 1;
  }
}

const output = {
  log: {
    version: source.log?.version ?? "1.2",
    creator: {
      name: "sanitizeRapidApiGraphqlHar.mjs",
      version: "1.0.0",
      comment:
        "All RapidAPI /gateway/graphql operations preserved; credentials and runtime/personal values redacted.",
    },
    pages: [],
    entries: retainedEntries,
    comment: JSON.stringify({
      sourceEntries: sourceEntries.length,
      retainedEntries: retainedEntries.length,
      graphqlEntries: graphqlEntries.length,
      inboxJavascriptEntries: inboxJavascriptEntries.length,
      operationCounts,
    }),
  },
};

const serialized = JSON.stringify(output, null, 2);
const outputBytes = Buffer.byteLength(serialized);

if (outputBytes > MAX_OUTPUT_BYTES) {
  throw new Error(
    `Sanitized HAR is ${(outputBytes / 1024 / 1024).toFixed(2)} MB, above the 9 MB limit.`,
  );
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, serialized);

console.log(
  JSON.stringify(
    {
      inputPath,
      outputPath,
      sourceEntries: sourceEntries.length,
      retainedEntries: retainedEntries.length,
      graphqlEntries: graphqlEntries.length,
      inboxJavascriptEntries: inboxJavascriptEntries.length,
      operationCounts,
      outputBytes,
      outputMiB: Number((outputBytes / 1024 / 1024).toFixed(3)),
    },
    null,
    2,
  ),
);
