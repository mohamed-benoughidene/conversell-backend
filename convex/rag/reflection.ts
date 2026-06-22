import type { RAGContext } from "./types";

const FORMAT_REMINDER = '\n\nREMINDER: Your response MUST be valid JSON matching the OUTPUT FORMAT described above.';

export function getReflectionInstructions(ragContext: RAGContext): string {
  if (ragContext.empty) {
    return `You do NOT have any relevant product, policy, or other store information to answer this question. If the visitor is asking about a product, policy, or store-specific fact, respond: "I'm not sure about that. Let me connect you with the store owner." For general questions you CAN answer from our conversation alone, respond normally. Do NOT fabricate product details, prices, or policies.${FORMAT_REMINDER}`;
  }

  const chunkCount = ragContext.chunks.length;
  if (chunkCount === 0) {
    return `You have retrieved information but none of it meets the relevance threshold. Follow the same "I'm not sure" guidance as if no context were present.${FORMAT_REMINDER}`;
  }

  return `You have been provided with ${chunkCount} relevant piece(s) of retrieved information. Use this information to answer the visitor's question. Cite specific details from the provided context. If the retrieved information only partially answers the question, acknowledge what you don't know. Do not fabricate information beyond what is provided in the context.${FORMAT_REMINDER}`;
}
