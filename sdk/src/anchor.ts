/**
 * @anchor-lang/core interop.
 * - Node ESM (tsx / scripts) loads the CJS build: only `default` (= module.exports) is reliable.
 * - Bundlers (Next.js) load the `browser` ESM build, which has NO default export.
 * A namespace import + runtime pick works in both (`import anchor from` breaks in the browser).
 */
import * as anchorNs from "@anchor-lang/core";

type AnchorModule = typeof anchorNs;
const DEFAULT_KEY = "default"; // computed access: keeps bundlers from warning about a missing default export
const maybeDefault = (anchorNs as unknown as Record<string, AnchorModule | undefined>)[DEFAULT_KEY];
const anchor: AnchorModule = maybeDefault && typeof maybeDefault.Program === "function" ? maybeDefault : anchorNs;

export default anchor;
export const { Program, AnchorProvider, BorshCoder, EventParser } = anchor;
