import type { RAGContext } from "./types";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapChunks(
  chunks: { content: string; documentId: string }[],
  wrapperTag: string,
  itemTag: string,
): string {
  if (chunks.length === 0) return "";
  const inner = chunks
    .map(c => `    <${itemTag} id="${escapeXml(c.documentId)}">${escapeXml(c.content)}</${itemTag}>`)
    .join("\n");
  return `<${wrapperTag}>\n${inner}\n</${wrapperTag}>`;
}

export function injectRAGContext(ragContext: RAGContext): string {
  if (ragContext.empty) return "";

  const parts: string[] = [];

  const catalogXml = wrapChunks(ragContext.catalogChunks, "catalog_retrieval", "product");
  if (catalogXml) parts.push(catalogXml);

  const policyXml = wrapChunks(ragContext.policyChunks, "policy_retrieval", "policy");
  if (policyXml) parts.push(policyXml);

  const qaXml = wrapChunks(ragContext.qaChunks, "qa_retrieval", "pair");
  if (qaXml) parts.push(qaXml);

  const objectionXml = wrapChunks(ragContext.objectionChunks, "objection_retrieval", "objection");
  if (objectionXml) parts.push(objectionXml);

  return parts.join("\n\n");
}
