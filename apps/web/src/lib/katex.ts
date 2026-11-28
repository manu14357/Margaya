import { useEffect, useState } from "react";

// KaTeX loads on first use, with its stylesheet, so pages without maths
// never download it. Rendering is strict about input: no \href, \url or
// HTML extensions (`trust: false`), and bounded sizes and macro expansion.

type Katex = typeof import("katex").default;

let loading: Promise<Katex> | null = null;

export function loadKatex(): Promise<Katex> {
  loading ??= Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
  ]).then(([module]) => module.default);
  return loading;
}

export type MathRender =
  | { status: "loading" }
  | { status: "ok"; html: string }
  | { status: "error" };

/** KaTeX's markup for `latex`, or an error for source it can't typeset. */
export function renderMath(
  katex: Katex,
  latex: string,
  displayMode: boolean,
): MathRender {
  try {
    return {
      status: "ok",
      html: katex.renderToString(latex, {
        displayMode,
        throwOnError: true,
        trust: false,
        strict: "ignore",
        // Commands KaTeX won't run show as text in the theme's error colour.
        errorColor: "var(--destructive)",
        maxSize: 40,
        maxExpand: 500,
        output: "htmlAndMathml",
      }),
    };
  } catch {
    return { status: "error" };
  }
}

/** The rendering of `latex`, updated as it changes. */
export function useMathRender(latex: string, displayMode: boolean) {
  const [state, setState] = useState<MathRender>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    void loadKatex()
      .then((katex) => {
        if (!cancelled) setState(renderMath(katex, latex, displayMode));
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [latex, displayMode]);
  return state;
}
