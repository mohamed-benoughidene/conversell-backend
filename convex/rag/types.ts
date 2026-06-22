export type EmbeddingStatus = "pending" | "embedded" | "failed" | "skipped";

export type Complexity = "simple" | "medium" | "complex" | "persuasion";

export type IndexType = "catalog" | "policies" | "qa" | "objections";

export type DocumentType = "product" | "policy" | "qa_pair" | "objection";

export type ContentType = "product" | "policy" | "qa" | "objection";

export interface VectorSearchResult {
  _id: string;
  _score: number;
}

export interface RetrievedChunk {
  indexType: IndexType;
  documentId: string;
  content: string;
  similarity: number;
}

export interface ClassificationResult {
  complexity: Complexity;
  reason: string;
  downgradedFrom: Complexity | null;
}

export interface RetrievalPlan {
  indexes: IndexType[];
  limit: number;
}

export interface RAGContext {
  chunks: RetrievedChunk[];
  catalogChunks: RetrievedChunk[];
  policyChunks: RetrievedChunk[];
  qaChunks: RetrievedChunk[];
  objectionChunks: RetrievedChunk[];
  retrievalCalls: number;
  empty: boolean;
}

export interface EmbeddingHealth {
  storeId: string;
  lastSweepAt: number;
  successCount: number;
  failureCount: number;
  apiReachable: boolean;
  health: "green" | "yellow" | "red";
}

export interface EmbedRequest {
  storeId: string;
  documentId: string;
  documentType: DocumentType;
  text: string;
}

export interface EmbedResult {
  documentId: string;
  status: EmbeddingStatus;
  error?: string;
}
