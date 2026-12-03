import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "../../../apps/api/src/jira-export-import/html";

describe("htmlToMarkdown", () => {
  it("passes plain text through", () => {
    expect(htmlToMarkdown("  Just a line.  ")).toBe("Just a line.");
    expect(htmlToMarkdown("")).toBe("");
  });

  it("keeps headings, emphasis, code, lists and quotes", () => {
    const html = `<h2>Steps</h2>
<p>Open the <b>login</b> page, then <em>wait</em> for <code>ready()</code>.<br/>Done.</p>
<ul><li>one</li><li>two<ol><li>inner</li></ol></li></ul>
<blockquote><p>quoted</p></blockquote>
<pre>line 1
  line 2</pre>
<hr/>
<table><tbody><tr><th>Name</th><th>Value</th></tr><tr><td>a</td><td>1</td></tr></tbody></table>`;
    expect(htmlToMarkdown(html)).toBe(
      [
        "## Steps",
        "Open the **login** page, then _wait_ for `ready()`.\nDone.",
        "- one\n- two\n  1. inner",
        "> quoted",
        "```\nline 1\n  line 2\n```",
        "---",
        "Name | Value",
        "a | 1",
      ].join("\n\n"),
    );
  });

  it("keeps links to web addresses only", () => {
    expect(
      htmlToMarkdown(
        '<p><a href="https://example.com/a?b=1">site</a> <a href="mailto:a@example.com">mail</a></p>',
      ),
    ).toBe("[site](https://example.com/a?b=1) [mail](mailto:a@example.com)");
    expect(
      htmlToMarkdown(
        '<p><a href="javascript:alert(1)">click</a> <a href="data:text/html,x">data</a> <a href="/secure/attachment/1">file</a></p>',
      ),
    ).toBe("click data file");
    expect(
      htmlToMarkdown(
        '<a href="https://example.com/a b">x</a><a href="https://e.com/(x)">y</a>',
      ),
    ).toBe("xy");
  });

  it("drops scripts, styles, frames and pictures", () => {
    const html = `<p>Before</p><script>alert(1)</script><style>p{}</style>
<iframe src="https://example.com"></iframe>
<p onclick="alert(1)">After <img src="https://example.com/x.png" alt="a chart" onerror="x()"></p>`;
    expect(htmlToMarkdown(html)).toBe("Before\n\nAfter a chart");
  });

  it("escapes text that would read as Markdown", () => {
    expect(
      htmlToMarkdown(
        "<p>[click](javascript:alert(1)) *not bold* a_b &lt;b&gt;</p>",
      ),
    ).toBe("\\[click\\](javascript:alert(1)) \\*not bold\\* a\\_b \\<b\\>");
  });
});
