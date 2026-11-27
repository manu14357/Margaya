import { describe, expect, it } from "vitest";
import { PageTitleError } from "../../../apps/api/src/utils/fetch-page-title";
import {
  extractPageMetadata,
  fetchPageMetadata,
} from "../../../apps/api/src/utils/page-metadata";

const base = new URL("https://blog.example.com/posts/1");

describe("extractPageMetadata", () => {
  it("reads Open Graph tags first, in any attribute order and quoting", () => {
    const html = `<html><head>
      <title>Fallback title</title>
      <meta content='The &amp; post' property="og:title">
      <meta property=og:site_name content="Example Blog">
      <meta name="description" content="  A short
        summary  ">
      <meta property="og:image" content="/img/cover.png">
      <link rel="apple-touch-icon" href="/apple.png">
      <link rel="shortcut icon" href="https://cdn.example.com/fav.ico">
    </head>`;
    expect(extractPageMetadata(html, base)).toEqual({
      url: "https://blog.example.com/posts/1",
      title: "The & post",
      description: "A short summary",
      siteName: "Example Blog",
      iconUrl: "https://cdn.example.com/fav.ico",
      imageUrl: "https://blog.example.com/img/cover.png",
    });
  });

  it("falls back to the title, Twitter tags and /favicon.ico", () => {
    const html = `<title>Plain page</title>
      <meta name="twitter:description" content="From Twitter">
      <meta name="twitter:image" content="https://img.example.com/t.jpg">`;
    expect(extractPageMetadata(html, base)).toMatchObject({
      title: "Plain page",
      description: "From Twitter",
      siteName: null,
      iconUrl: "https://blog.example.com/favicon.ico",
      imageUrl: "https://img.example.com/t.jpg",
    });
  });

  it("drops scripts, private literals and logins from URLs", () => {
    const html = `<meta property="og:image" content="javascript:alert(1)">
      <link rel="icon" href="http://169.254.169.254/x.png">`;
    const metadata = extractPageMetadata(html, base);
    expect(metadata.imageUrl).toBeNull();
    // The icon link is refused, so the origin's favicon stands in.
    expect(metadata.iconUrl).toBe("https://blog.example.com/favicon.ico");
    expect(
      extractPageMetadata(
        '<meta property="og:image" content="https://u:p@x.example.com/a.png">',
        base,
      ).imageUrl,
    ).toBeNull();
  });

  it("trims long text and answers null for an empty head", () => {
    const long = "x".repeat(400);
    expect(
      extractPageMetadata(`<meta property="og:title" content="${long}">`, base)
        .title,
    ).toHaveLength(300);
    expect(extractPageMetadata("", base)).toMatchObject({
      title: null,
      description: null,
      imageUrl: null,
    });
  });
});

describe("fetchPageMetadata", () => {
  it("never connects to a private destination", async () => {
    await expect(fetchPageMetadata("http://127.0.0.1/")).rejects.toBeInstanceOf(
      PageTitleError,
    );
    await expect(
      fetchPageMetadata("http://localhost:8080/"),
    ).rejects.toBeInstanceOf(PageTitleError);
  });
});
