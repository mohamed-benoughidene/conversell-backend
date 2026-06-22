import type { ClassificationResult } from "./types";
import { BUDGET_DOWNGRADE_PCT } from "./config";

const EPSILON = 1e-9;

export function applyDowngrade(
  classification: ClassificationResult,
  totalCost: number,
  budgetLimit: number,
): ClassificationResult & { hardStop: boolean } {
  const effectiveCost = totalCost + EPSILON;

  if (effectiveCost >= budgetLimit) {
    return {
      complexity: "simple",
      reason: `Hard stop — session cost ${totalCost.toFixed(4)} exceeds budget ${budgetLimit.toFixed(4)}`,
      downgradedFrom: classification.complexity === "simple" ? null : classification.complexity,
      hardStop: true,
    };
  }

  if (effectiveCost >= budgetLimit * BUDGET_DOWNGRADE_PCT) {
    if (classification.complexity === "complex") {
      return {
        ...classification,
        complexity: "medium",
        reason: `Downgraded from complex to medium — cost ${totalCost.toFixed(4)} at ${(totalCost / budgetLimit * 100).toFixed(0)}% of budget`,
        downgradedFrom: "complex",
        hardStop: false,
      };
    }
    if (classification.complexity === "medium") {
      return {
        ...classification,
        complexity: "simple",
        reason: `Downgraded from medium to simple — cost ${totalCost.toFixed(4)} at ${(totalCost / budgetLimit * 100).toFixed(0)}% of budget`,
        downgradedFrom: "medium",
        hardStop: false,
      };
    }
  }

  return {
    ...classification,
    hardStop: false,
  };
}
