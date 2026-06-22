import { RAG } from "@convex-dev/rag";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { components } from "../_generated/api";
import { EMBEDDING_DIMENSIONS, CONTENT_TYPE_FILTER, STORE_ID_FILTER } from "./config";

const openrouter = createOpenRouter();

export const rag = new RAG(components.rag, {
  embeddingDimension: EMBEDDING_DIMENSIONS,
  textEmbeddingModel: openrouter.textEmbeddingModel("openai/text-embedding-3-small"),
  filterNames: [CONTENT_TYPE_FILTER, STORE_ID_FILTER],
});
