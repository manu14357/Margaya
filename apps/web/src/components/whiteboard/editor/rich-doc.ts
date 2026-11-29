// The conversion between board rich text and the in-place editor's document
// lives in the board package, which also stores that document in the shared
// board (see parts.ts there).
export { type DocNode, docToRich, richToDoc } from "@margaya/whiteboard";
