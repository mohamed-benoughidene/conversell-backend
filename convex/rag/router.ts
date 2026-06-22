import type { Complexity, RetrievalPlan } from "./types";

export function getRetrievalPlan(complexity: Complexity): RetrievalPlan {
  switch (complexity) {
    case "simple":
      return { indexes: [], limit: 0 };
    case "medium":
      return { indexes: ["catalog"], limit: 3 };
    case "complex":
      return { indexes: ["catalog", "policies"], limit: 3 };
    case "persuasion":
      return { indexes: ["qa", "objections"], limit: 3 };
  }
}
