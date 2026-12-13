import path from "node:path";
import { fileURLToPath } from "node:url";

export function findPublishCallAnchors(source) {
  const publishCallRe = /(?<![A-Za-z0-9_$])(?:[A-Za-z_$][A-Za-z0-9_$]*\.)?publishFamilyActivity(?:ForScope)?\s*(?:\?\.|!)?\s*\(/g;
  return [...source.matchAll(publishCallRe)];
}

export function repoRootFromModuleUrl(moduleUrl) {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), "..");
}

/** A queue alone is not a publisher. Verify the delivery writer before
 * resolving the caller through the usual builder lookup. */
export function findProofPublishAnchors(source, writer) {
  const code = writer.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  if (!/import\s*\{\s*enqueueProofRequired\s*\}\s*from\s*["']\.\/proofRequiredDelivery["']/.test(source) ||
      !/\bexport\s+async\s+function\s+enqueueProofRequired\s*\(/.test(code) ||
      !/\breturn\s+await\s+deliver\s*\(\s*request\s*,/.test(code) ||
      !/\brequest\.input\.kind\s*!==\s*["']ops\.proof_required["']/.test(code) ||
      !/\bconst\s+row\s*=\s*\{[^}]*\bkind\s*:\s*request\.input\.kind\b/.test(code) ||
      !/\.from\(\s*["']family_activity_events["']\s*\)\s*\.insert\(\s*row\s*\)/.test(code)) return [];
  return [...source.matchAll(/\benqueueProofRequired\s*\(/g)];
}
