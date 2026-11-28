import { describe, expect, it } from "vitest";
import { embedSourceFor, isEmbeddableUrl } from "./embed-providers";

describe("embedSourceFor", () => {
  it.each([
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42",
    ],
    [
      "https://youtu.be/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    ],
    [
      "https://m.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    ],
    ["https://vimeo.com/76979871", "https://player.vimeo.com/video/76979871"],
    [
      "https://vimeo.com/76979871/abc123def4",
      "https://player.vimeo.com/video/76979871?h=abc123def4",
    ],
    [
      "https://www.loom.com/share/0123456789abcdef0123456789abcdef",
      "https://www.loom.com/embed/0123456789abcdef0123456789abcdef",
    ],
    [
      "https://www.dailymotion.com/video/x8abc12_some-title",
      "https://www.dailymotion.com/embed/video/x8abc12",
    ],
    [
      "https://dai.ly/x8abc12",
      "https://www.dailymotion.com/embed/video/x8abc12",
    ],
  ])("frames %s on its fixed player URL", (url, src) => {
    expect(embedSourceFor(url)).toMatchObject({ kind: "frame", src });
  });

  it("plays plain audio and video files in the browser's own player", () => {
    expect(embedSourceFor("https://cdn.example.com/talk.MP4?x=1")).toEqual({
      kind: "video",
      src: "https://cdn.example.com/talk.MP4?x=1",
    });
    expect(embedSourceFor("https://cdn.example.com/a/episode.mp3")).toEqual({
      kind: "audio",
      src: "https://cdn.example.com/a/episode.mp3",
    });
  });

  it("refuses other sites, bad ids and other schemes", () => {
    for (const url of [
      "https://example.com/page",
      "https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=<script>",
      "https://vimeo.com/channels/staffpicks",
      "https://www.loom.com/share/not-hex!",
      "javascript:alert(1)//x.mp4",
      "ftp://example.com/a.mp4",
      "not a url",
    ]) {
      expect(isEmbeddableUrl(url)).toBe(false);
    }
  });
});
