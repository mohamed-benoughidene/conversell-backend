export const EMBEDDING_MODEL = "openai/text-embedding-3-small";

export const EMBEDDING_DIMENSIONS = 1536;

export const SIMILARITY_THRESHOLD = 0.6;

export const MIN_TEXT_LENGTH = 20;

export const RETRY_DELAYS = [1000, 2000, 4000];

export const BUDGET_DOWNGRADE_PCT = 0.8;

export const DEFAULT_SESSION_BUDGET = 0.10;

export const CONTENT_TYPE_FILTER = "contentType";

export const STORE_ID_FILTER = "storeId";

export type { IndexType, Complexity, ContentType } from "./types";
