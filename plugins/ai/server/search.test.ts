import { MaxPageChars, extractPageText, parseSearchResponse } from "./search";

describe("parseSearchResponse", () => {
  it("should keep up to five web results with an address", () => {
    const results = parseSearchResponse({
      results: [
        { title: " First ", url: "https://a.example/1", content: "one\n two" },
        { title: "No address" },
        { title: "Script", url: "javascript:alert(1)" },
        { title: "Duplicate", url: "https://a.example/1" },
        { url: "https://a.example/2" },
        { title: "3", url: "https://a.example/3" },
        { title: "4", url: "https://a.example/4" },
        { title: "5", url: "http://a.example/5" },
        { title: "6", url: "https://a.example/6" },
      ],
    });

    expect(results).toEqual([
      { title: "First", url: "https://a.example/1", snippet: "one two" },
      { title: "https://a.example/2", url: "https://a.example/2", snippet: "" },
      { title: "3", url: "https://a.example/3", snippet: "" },
      { title: "4", url: "https://a.example/4", snippet: "" },
      { title: "5", url: "http://a.example/5", snippet: "" },
    ]);
  });

  it("should return nothing for unexpected responses", () => {
    expect(parseSearchResponse(undefined)).toEqual([]);
    expect(parseSearchResponse({ results: "none" })).toEqual([]);
  });
});

describe("extractPageText", () => {
  // Loading jsdom the first time can be slow while other tests run.
  beforeAll(async () => {
    await import("jsdom");
  }, 30000);

  it("should keep the main text and drop scripts and navigation", async () => {
    const page = await extractPageText(`
      <html>
        <head><title> 뉴스 제목 </title><style>.a{}</style></head>
        <body>
          <nav>메뉴</nav>
          <article>
            <h1>생애 최초 매수</h1>
            <p>비율은   48.2%였다.</p>
            <script>track()</script>
          </article>
          <footer>저작권</footer>
        </body>
      </html>
    `);

    expect(page.title).toEqual("뉴스 제목");
    expect(page.text).toContain("생애 최초 매수");
    expect(page.text).toContain("비율은 48.2%였다.");
    expect(page.text).not.toContain("메뉴");
    expect(page.text).not.toContain("track()");
    expect(page.text).not.toContain("저작권");
  });

  it("should shorten long pages", async () => {
    const page = await extractPageText(
      `<body><p>${"가".repeat(MaxPageChars * 2)}</p></body>`
    );

    expect(page.text.length).toEqual(MaxPageChars);
  });
});
