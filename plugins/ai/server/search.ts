import Logger from "@server/logging/Logger";
import fetch from "@server/utils/fetch";
import env from "./env";

/**
 * A web search result passed to the model.
 */
export interface SearchResult {
  /** The page title. */
  title: string;
  /** The page address. */
  url: string;
  /** A short extract of the page from the search engine. */
  snippet: string;
}

/**
 * The text of a web page passed to the model.
 */
export interface PageContent {
  /** The page title. */
  title: string;
  /** The readable text of the page, shortened. */
  text: string;
}

/** The number of search results passed to the model. */
const MaxResults = 5;

/** The longest page text passed to the model, in characters. */
export const MaxPageChars = 4000;

/** The largest page that is downloaded, in bytes. */
const MaxPageBytes = 2 * 1024 * 1024;

/** Time limit for a search or a page download. */
const RequestTimeout = 10 * 1000;

/** Elements that never hold the main text of a page. */
const NoiseSelectors =
  "script, style, noscript, template, svg, iframe, nav, header, footer, aside, form, button";

/**
 * An error raised when the web cannot be searched or read. The message is
 * passed to the model and never contains internal addresses.
 */
export class WebSearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebSearchError";
  }
}

/**
 * Converts the JSON response of SearXNG into search results.
 *
 * @param json the parsed response body.
 * @returns up to five results with a title and an http(s) address.
 */
export function parseSearchResponse(json: unknown): SearchResult[] {
  const results =
    json && typeof json === "object" && "results" in json
      ? (json as { results?: unknown }).results
      : undefined;
  if (!Array.isArray(results)) {
    return [];
  }

  const seen = new Set<string>();
  const parsed: SearchResult[] = [];

  for (const item of results) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const { title, url, content } = item as Record<string, unknown>;
    if (
      typeof url !== "string" ||
      !/^https?:\/\//i.test(url) ||
      seen.has(url)
    ) {
      continue;
    }
    seen.add(url);
    parsed.push({
      title: typeof title === "string" && title.trim() ? title.trim() : url,
      url,
      snippet: typeof content === "string" ? collapse(content) : "",
    });
    if (parsed.length === MaxResults) {
      break;
    }
  }

  return parsed;
}

/**
 * Extracts the readable text of an HTML page.
 *
 * @param html the page HTML.
 * @returns the title and text of the page, shortened.
 */
export async function extractPageText(html: string): Promise<PageContent> {
  const { JSDOM } = await import("jsdom");
  const { document } = new JSDOM(html).window;

  const title = collapse(document.title ?? "");
  for (const element of document.querySelectorAll(NoiseSelectors)) {
    element.remove();
  }

  const root =
    document.querySelector("main, article, [role=main]") ?? document.body;
  const blocks = (root?.textContent ?? "")
    .split(/\n+/)
    .map(collapse)
    .filter(Boolean);

  return {
    title,
    text: blocks.join("\n").slice(0, MaxPageChars),
  };
}

/**
 * Searches the web with the configured SearXNG instance.
 *
 * @param query the search query.
 * @param signal aborts the request.
 * @returns the top results.
 * @throws {WebSearchError} if the search fails.
 */
export async function searchWeb(
  query: string,
  signal: AbortSignal
): Promise<SearchResult[]> {
  if (!env.AI_SEARCH_URL) {
    throw new WebSearchError("Web search is not configured.");
  }

  const url = new URL(`${env.AI_SEARCH_URL}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("language", env.AI_SEARCH_LANGUAGE);

  let response;
  try {
    response = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal,
      timeout: RequestTimeout,

      // The address comes only from server configuration, and the search
      // server is expected to live on the internal network.
      allowPrivateIPAddress: true,
    });
  } catch (err) {
    Logger.warn("AI web search request failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    throw new WebSearchError("The web search failed.");
  }

  if (!response.ok) {
    Logger.warn("AI web search returned an error", {
      status: response.status,
    });
    throw new WebSearchError("The web search failed.");
  }

  try {
    return parseSearchResponse(await response.json());
  } catch {
    throw new WebSearchError("The web search failed.");
  }
}

/**
 * Downloads a public web page and extracts its text. Private network
 * addresses are refused by the shared fetch helper.
 *
 * @param url the page address.
 * @param signal aborts the request.
 * @returns the title and text of the page.
 * @throws {WebSearchError} if the page cannot be read.
 */
export async function readPage(
  url: string,
  signal: AbortSignal
): Promise<PageContent> {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "text/html,application/xhtml+xml" },
      signal,
      timeout: RequestTimeout,
      size: MaxPageBytes,
    });
  } catch {
    throw new WebSearchError("The page could not be opened.");
  }

  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !/html/i.test(type)) {
    throw new WebSearchError("The page could not be read.");
  }

  try {
    return await extractPageText(await response.text());
  } catch {
    throw new WebSearchError("The page could not be read.");
  }
}

/**
 * Collapses runs of whitespace into single spaces.
 *
 * @param value the text.
 * @returns the trimmed text.
 */
function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Web access used by the API, an object so that tests can replace it.
 */
export const WebSearchClient = { searchWeb, readPage };
