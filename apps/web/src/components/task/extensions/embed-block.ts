import { mergeAttributes, Node } from "@tiptap/core";
import { embedSourceFor } from "@/lib/embed-providers";
import { i18n } from "@/lib/i18n";
import { escapeHtml, isValidUrl } from "./url-safety";

type EmbedMode = "embed" | "link";

export const EmbedBlock = Node.create({
  name: "embedBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      url: {
        default: "",
      },
      mode: {
        default: "embed",
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "margaya-embed[url]",
      },
      {
        tag: "div[data-type='margaya-embed'][data-url]",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const url = String(HTMLAttributes.url || "");
    const mode = String(HTMLAttributes.mode || "embed") as EmbedMode;
    const embedSource = mode === "embed" ? embedSourceFor(url) : null;
    const attrs = mergeAttributes(HTMLAttributes, {
      "data-type": "margaya-embed",
      "data-url": url,
      "data-mode": mode,
      contenteditable: "false",
    });

    if (!isValidUrl(url)) {
      return [
        "div",
        attrs,
        ["span", { class: "margaya-embed-invalid-link" }, url],
      ];
    }

    if (embedSource?.kind === "frame") {
      return [
        "div",
        { ...attrs, "data-provider": embedSource.provider },
        [
          "iframe",
          {
            src: embedSource.src,
            loading: "lazy",
            allow:
              "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
            allowfullscreen: "true",
            referrerpolicy: "strict-origin-when-cross-origin",
            // The players need their own scripts; nothing else is granted.
            sandbox:
              "allow-scripts allow-same-origin allow-popups allow-presentation",
            title: i18n.t("tasks:detail.editor.embed.embeddedContent"),
          },
        ],
      ];
    }

    if (embedSource) {
      // The browser's own player, for a plain audio or video file.
      return [
        "div",
        { ...attrs, "data-provider": embedSource.kind },
        [
          embedSource.kind,
          {
            src: embedSource.src,
            controls: "true",
            preload: "metadata",
            ...(embedSource.kind === "video" ? { playsinline: "true" } : {}),
            "aria-label": i18n.t("tasks:detail.editor.embed.embeddedContent"),
          },
        ],
      ];
    }

    if (mode === "embed") {
      return [
        "div",
        attrs,
        [
          "div",
          { class: "margaya-embed-unsupported" },
          i18n.t("tasks:detail.editor.embed.unsupportedInline"),
          " ",
          [
            "a",
            {
              href: url,
              target: "_blank",
              rel: "noopener noreferrer nofollow",
            },
            url,
          ],
        ],
      ];
    }

    return [
      "div",
      attrs,
      [
        "a",
        {
          href: url,
          target: "_blank",
          rel: "noopener noreferrer nofollow",
        },
        url,
      ],
    ];
  },

  renderMarkdown(
    node: { attrs?: { url?: string; mode?: string } },
    _helpers: unknown,
    _context: unknown,
  ) {
    const url = String(node.attrs?.url || "");
    const mode = node.attrs?.mode === "link" ? "link" : "embed";
    if (!isValidUrl(url)) {
      return `\n<span class="margaya-embed-invalid-link">${escapeHtml(url)}</span>\n`;
    }
    return `\n<margaya-embed url="${escapeHtml(url)}" mode="${mode}" />\n`;
  },
});
