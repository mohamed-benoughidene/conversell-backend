import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const signalEntry = v.object({
  firstFiredAt: v.number(),
  lastFiredAt: v.number(),
  count: v.number(),
  probeTriggered: v.boolean(),
  stale: v.optional(v.boolean()),
  pageContext: v.optional(v.object({
    postid: v.optional(v.string()),
    url: v.optional(v.string()),
  })),
});

const themeColorTokens = v.object({
  accent: v.optional(v.string()),
  accentRgb: v.optional(v.string()),
  onAccent: v.optional(v.string()),
  textPrimary: v.optional(v.string()),
  textSecondary: v.optional(v.string()),
  textPlaceholder: v.optional(v.string()),
  textDisclaimer: v.optional(v.string()),
  iconMuted: v.optional(v.string()),
  surfacePanel: v.optional(v.string()),
  surfaceInput: v.optional(v.string()),
  surfaceSecondary: v.optional(v.string()),
  surfaceInteractiveHover: v.optional(v.string()),
  surfaceInteractiveActive: v.optional(v.string()),
  surfaceInteractiveElevatedHover: v.optional(v.string()),
  borderSubtle: v.optional(v.string()),
  borderGlass: v.optional(v.string()),
  borderChip: v.optional(v.string()),
  link: v.optional(v.string()),
  codeSurface: v.optional(v.string()),
  codeBorder: v.optional(v.string()),
  accentFillSoft: v.optional(v.string()),
  accentFillStrong: v.optional(v.string()),
  focusRing: v.optional(v.string()),
  overlayBackdrop: v.optional(v.string()),
});

export default defineSchema({
  sessions: defineTable({
    sessionId: v.string(),
    storeId: v.string(),
    visitorCookie: v.string(),
    createdAt: v.number(),
    lastSeen: v.number(),
    pageUrl: v.string(),
    referrer: v.optional(v.string()),
    userAgent: v.optional(v.string()),
    productViews: v.array(v.string()),
    conversationId: v.optional(v.string()),
    conversationNumber: v.optional(v.number()),
    consecutiveFailures: v.optional(v.number()),
    circuitOpen: v.optional(v.boolean()),
    totalCost: v.optional(v.number()),
    retrievalCalls: v.optional(v.number()),
    successStreak: v.optional(v.number()),
    signals: v.optional(v.object({
      dwell: v.optional(signalEntry),
      exitIntent: v.optional(signalEntry),
      scrollConfusion: v.optional(signalEntry),
      productComparison: v.optional(signalEntry),
      addThenRemove: v.optional(signalEntry),
      pricingRevisit: v.optional(signalEntry),
      reviewTabSwitch: v.optional(signalEntry),
      emptyCartBrowse: v.optional(signalEntry),
      cartDwell: v.optional(signalEntry),
      searchNoClick: v.optional(signalEntry),
      imageZoom: v.optional(signalEntry),
      collectionStagnation: v.optional(signalEntry),
      pageNoActivity: v.optional(signalEntry),
      cartToggle: v.optional(signalEntry),
      sectionDwell: v.optional(signalEntry),
      productRevisit: v.optional(signalEntry),
      contentDwell: v.optional(signalEntry),
      scrollSmoothness: v.optional(signalEntry),
      mouseIdleBurst: v.optional(signalEntry),
      rageClick: v.optional(signalEntry),
      deviceFingerprint: v.optional(signalEntry),
    })),
    probeAlreadyFired: v.optional(v.boolean()),
    probeTriggerReason: v.optional(v.object({
      chosenSignal: v.string(),
      evidenceScore: v.number(),
      contenders: v.array(v.object({
        signalType: v.string(),
        score: v.number(),
      })),
    })),
    activeResearch: v.optional(v.boolean()),
    state: v.union(
      v.literal('idle'),
      v.literal('probing'),
      v.literal('active'),
      v.literal('paused'),
      v.literal('dismissed'),
      v.literal('resolved'),
    ),
    lastProbeSent: v.optional(v.number()),
    orderId: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
    leadScore: v.optional(v.object({
      total: v.number(),
      needClarity: v.number(),
      budgetFit: v.number(),
      timelineUrgency: v.number(),
      authorityLevel: v.number(),
      engagementScore: v.number(),
      classification: v.union(
        v.literal('hot'),
        v.literal('warm'),
        v.literal('cold'),
      ),
    })),
    currentStage: v.optional(v.union(
      v.literal('icebreaker'),
      v.literal('preference_discovery'),
      v.literal('constraint_id'),
      v.literal('recommendation'),
      v.literal('objection_handling'),
      v.literal('commitment_building'),
      v.literal('disqualified'),
    )),
    persuasionDisabled: v.optional(v.boolean()),
    transient: v.optional(v.boolean()),
    messageCount: v.optional(v.number()),
    hasUncertainMessages: v.optional(v.boolean()),
    hasFlaggedMessages: v.optional(v.boolean()),
    regressionCount: v.optional(v.number()),
    stageHistory: v.optional(v.array(v.string())),
    messages: v.optional(v.array(v.object({
      role: v.union(v.literal('visitor'), v.literal('agent')),
      content: v.string(),
      thought: v.optional(v.string()),
      intent: v.optional(v.union(
        v.literal('buying_signal'),
        v.literal('neutral_browse'),
        v.literal('disqualifier'),
      )),
      action: v.optional(v.union(
        v.literal('prob_preference'),
        v.literal('prob_category'),
        v.literal('suggestion'),
        v.literal('objection_handle'),
        v.literal('topic_transition'),
      )),
      qualificationStage: v.optional(v.union(
        v.literal('icebreaker'),
        v.literal('preference_discovery'),
        v.literal('constraint_id'),
        v.literal('recommendation'),
        v.literal('objection_handling'),
        v.literal('commitment_building'),
        v.literal('disqualified'),
      )),
      persona: v.optional(v.union(
        v.literal('active'),
        v.literal('neutral'),
        v.literal('passive'),
      )),
      decisionStyle: v.optional(v.union(
        v.literal('rational'),
        v.literal('dependent'),
        v.literal('intuitive'),
      )),
      persuasionTechnique: v.optional(v.array(v.string())),
      language: v.optional(v.string()),
      transient: v.optional(v.boolean()),
      originalContent: v.optional(v.string()),
      policyCheck: v.optional(v.object({
        passed: v.boolean(),
        violations: v.array(v.string()),
      })),
      productCards: v.optional(
        v.array(v.object({
          productId: v.string(),
          name: v.string(),
          price: v.string(),
          salePrice: v.optional(v.string()),
          image: v.string(),
          permalink: v.string(),
          stockStatus: v.string(),
          averageRating: v.optional(v.float64()),
          ratingCount: v.optional(v.number()),
          variants: v.array(v.object({
            label: v.string(),
            options: v.array(v.string()),
          })),
          attributes: v.record(v.string(), v.string()),
        })),
      ),
      timestamp: v.number(),
    }))),
  }).index('by_sessionId', ['sessionId'])
    .index('by_orderId', ['orderId'])
    .index('by_state', ['state'])
    .index('by_storeId', ['storeId'])
    .index('by_storeId_visitorCookie', ['storeId', 'visitorCookie'])
    .index('by_storeId_createdAt', ['storeId', 'createdAt'])
    .index('by_storeId_state_createdAt', ['storeId', 'state', 'createdAt'])
    .index('by_probeAlreadyFired_lastProbeSent', ['probeAlreadyFired', 'lastProbeSent']),

  sessionHeartbeats: defineTable({
    sessionId: v.string(),
    storeId: v.string(),
    lastSeen: v.number(),
    pageUrl: v.string(),
  }).index('by_sessionId', ['sessionId']),

  stores: defineTable({
    storeId: v.string(),
    wpSiteUrl: v.string(),
    ownerEmail: v.string(),
    apiKeyEncrypted: v.string(),
    apiKeyStatus: v.union(
      v.literal('unvalidated'),
      v.literal('valid'),
      v.literal('invalid'),
    ),
    status: v.union(
      v.literal('pending_activation'),
      v.literal('email_verified'),
      v.literal('active'),
      v.literal('disconnected'),
    ),
    syncStatus: v.union(
      v.literal('never_synced'),
      v.literal('syncing'),
      v.literal('synced'),
      v.literal('sync_failed'),
    ),
    lastSyncedAt: v.optional(v.number()),
    lastSyncError: v.optional(v.string()),
    webhookSecret: v.optional(v.string()),
    adminSecret: v.optional(v.string()),
    webhookIds: v.optional(v.array(v.number())),
    subscriptionTier: v.union(
      v.literal('free'),
      v.literal('starter'),
      v.literal('growth'),
      v.literal('pro'),
    ),
    subscriptionStatus: v.union(
      v.literal('active'),
      v.literal('trialing'),
      v.literal('past_due'),
      v.literal('cancelled'),
    ),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    subscriptionPeriodEnd: v.optional(v.number()),
    polarCustomerId: v.optional(v.string()),
    polarSubscriptionId: v.optional(v.string()),
    conversationsThisMonth: v.number(),
    conversationMonth: v.string(),
    hasUsedTrial: v.optional(v.boolean()),
    trialStart: v.optional(v.number()),
    trialEnd: v.optional(v.number()),
    emailSent80Percent: v.optional(v.boolean()),
    emailSent100Percent: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
    allowedLanguages: v.optional(v.array(v.string())),
    currency: v.optional(v.string()),
    sessionBudgetLimit: v.optional(v.number()),
    totalAiCost: v.optional(v.float64()),
    totalSessions: v.optional(v.number()),
    themeConfig: v.optional(v.object({
          activeMode: v.optional(v.union(v.literal('light'), v.literal('dark'))),
          lightTheme: v.optional(v.string()),
          darkTheme: v.optional(v.string()),
          light: v.optional(themeColorTokens),
      dark: v.optional(themeColorTokens),
      accent: v.optional(v.string()),
      accentRgb: v.optional(v.string()),
      onAccent: v.optional(v.string()),
      textPrimary: v.optional(v.string()),
      textSecondary: v.optional(v.string()),
      textPlaceholder: v.optional(v.string()),
      textDisclaimer: v.optional(v.string()),
      iconMuted: v.optional(v.string()),
      surfacePanel: v.optional(v.string()),
      surfaceInput: v.optional(v.string()),
      surfaceSecondary: v.optional(v.string()),
      surfaceInteractiveHover: v.optional(v.string()),
      surfaceInteractiveActive: v.optional(v.string()),
      surfaceInteractiveElevatedHover: v.optional(v.string()),
      borderSubtle: v.optional(v.string()),
      borderGlass: v.optional(v.string()),
      borderChip: v.optional(v.string()),
      link: v.optional(v.string()),
      codeSurface: v.optional(v.string()),
      codeBorder: v.optional(v.string()),
      accentFillSoft: v.optional(v.string()),
      accentFillStrong: v.optional(v.string()),
      focusRing: v.optional(v.string()),
      overlayBackdrop: v.optional(v.string()),
      fontFamily: v.optional(v.string()),
      fontWeightRegular: v.optional(v.number()),
      fontWeightInput: v.optional(v.number()),
      fontWeightMedium: v.optional(v.number()),
      fontWeightStrong: v.optional(v.number()),
      fontWeightCtaPrimary: v.optional(v.number()),
      fontSizeBody: v.optional(v.string()),
      fontSizeLabel: v.optional(v.string()),
      radiusShellCompact: v.optional(v.string()),
      radiusShellPanel: v.optional(v.string()),
      radiusCard: v.optional(v.string()),
      radiusCta: v.optional(v.string()),
      radiusPill: v.optional(v.string()),
      shadowShellElevated: v.optional(v.string()),
      shadowShellSide: v.optional(v.string()),
      shadowInteractiveHover: v.optional(v.string()),
      glassBlur: v.optional(v.string()),
      glassSaturate: v.optional(v.string()),
      glassEffectAlphaStart: v.optional(v.number()),
      glassEffectAlphaEnd: v.optional(v.number()),
    })),
  })
    .index('by_storeId', ['storeId'])
    .index('by_wpSiteUrl', ['wpSiteUrl'])
    .index('by_polarCustomerId', ['polarCustomerId'])
    .index('by_status', ['status']),

  products: defineTable({
    storeId: v.string(),
    woocommerceId: v.number(),
    name: v.string(),
    slug: v.string(),
    permalink: v.string(),
    type: v.string(),
    status: v.string(),
    description: v.optional(v.string()),
    shortDescription: v.optional(v.string()),
    sku: v.optional(v.string()),
    price: v.string(),
    regularPrice: v.string(),
    salePrice: v.optional(v.string()),
    onSale: v.boolean(),
    purchasable: v.boolean(),
    stockStatus: v.string(),
    stockQuantity: v.optional(v.number()),
    manageStock: v.boolean(),
    categories: v.array(v.object({
      id: v.number(),
      name: v.string(),
      slug: v.string(),
    })),
    tags: v.array(v.object({
      id: v.number(),
      name: v.string(),
      slug: v.string(),
    })),
    images: v.array(v.object({
      id: v.number(),
      src: v.string(),
      alt: v.string(),
    })),
    attributes: v.array(v.object({
      id: v.number(),
      name: v.string(),
      position: v.number(),
      visible: v.boolean(),
      variation: v.boolean(),
      options: v.array(v.string()),
    })),
    variations: v.array(v.object({
      id: v.number(),
      attributes: v.array(v.object({
        name: v.string(),
        option: v.string(),
      })),
      price: v.string(),
      regularPrice: v.string(),
      salePrice: v.optional(v.string()),
      stockStatus: v.string(),
      stockQuantity: v.optional(v.number()),
      sku: v.optional(v.string()),
    })),
    totalSales: v.number(),
    averageRating: v.string(),
    ratingCount: v.number(),
    featured: v.boolean(),
    upsellIds: v.optional(v.array(v.number())),
    crossSellIds: v.optional(v.array(v.number())),
    dateCreated: v.string(),
    dateModified: v.string(),
    lastSyncedAt: v.number(),
    ragSyncStatus: v.optional(v.union(
      v.literal('pending'),
      v.literal('synced'),
      v.literal('failed'),
    )),
  })
    .index('by_woocommerceId', ['storeId', 'woocommerceId'])
    .index('by_storeId_status', ['storeId', 'status'])
    .index('by_storeId_categories', ['storeId', 'categories'])
    .index('by_ragSyncStatus', ['ragSyncStatus']),

  rateLimits: defineTable({
    key: v.string(),
    count: v.number(),
    firstFailure: v.number(),
    bannedUntil: v.number(),
  }).index('by_key', ['key']),

  leads: defineTable({
    storeId: v.string(),
    sessionId: v.string(),
    visitorEmail: v.string(),
    visitorMessage: v.optional(v.string()),
    transcript: v.array(v.object({
      role: v.union(v.literal('visitor'), v.literal('agent')),
      content: v.string(),
      timestamp: v.number(),
    })),
    leadScore: v.optional(v.number()),
    source: v.union(v.literal('l2_static'), v.literal('l3_handoff')),
    createdAt: v.number(),
    notifiedAt: v.optional(v.number()),
  })
    .index('by_storeId', ['storeId'])
    .index('by_sessionId', ['sessionId']),

  magicLinkTokens: defineTable({
    token: v.string(),
    storeId: v.string(),
    email: v.string(),
    wpSiteUrl: v.string(),
    expiresAt: v.number(),
    used: v.boolean(),
    createdAt: v.number(),
  })
    .index('by_token', ['token'])
    .index('by_storeId', ['storeId']),

  memories: defineTable({
    storeId: v.string(),
    sessionId: v.string(),
    visitorCookie: v.string(),
    content: v.string(),
    source: v.string(),
    timestamp: v.number(),
    ttl: v.number(),
  })
    .index('by_storeId', ['storeId'])
    .index('by_storeId_visitorCookie', ['storeId', 'visitorCookie'])
    .index('by_storeId_sessionId', ['storeId', 'sessionId']),

  auditLogs: defineTable({
    memoryId: v.id('memories'),
    storeId: v.string(),
    discrepancyType: v.string(),
    claimedValue: v.string(),
    sourceContext: v.string(),
    flaggedAt: v.number(),
  })
    .index('by_storeId', ['storeId'])
    .index('by_memoryId', ['memoryId']),

  policies: defineTable({
    storeId: v.string(),
    policyType: v.union(
      v.literal('shipping'),
      v.literal('returns'),
      v.literal('warranty'),
      v.literal('terms'),
      v.literal('faq'),
    ),
    title: v.string(),
    body: v.string(),
    updatedAt: v.number(),
    ragSyncStatus: v.optional(v.union(
      v.literal('pending'),
      v.literal('synced'),
      v.literal('failed'),
    )),
  })
    .index('by_storeId_policyType', ['storeId', 'policyType'])
    .index('by_ragSyncStatus', ['ragSyncStatus']),

  qa_pairs: defineTable({
    storeId: v.string(),
    question: v.string(),
    answer: v.string(),
    source: v.union(
      v.literal('dashboard'),
      v.literal('transcript_review'),
    ),
    approvedBy: v.string(),
    approvedAt: v.number(),
    ragSyncStatus: v.optional(v.union(
      v.literal('pending'),
      v.literal('synced'),
      v.literal('failed'),
    )),
  })
    .index('by_storeId', ['storeId'])
    .index('by_ragSyncStatus', ['ragSyncStatus']),

  objections: defineTable({
    storeId: v.string(),
    objection: v.string(),
    triggerPhrases: v.array(v.string()),
    responseTemplate: v.string(),
    tags: v.array(v.string()),
    variables: v.record(v.string(), v.string()),
    ragSyncStatus: v.optional(v.union(
      v.literal('pending'),
      v.literal('synced'),
      v.literal('failed'),
    )),
  })
    .index('by_storeId', ['storeId'])
    .index('by_ragSyncStatus', ['ragSyncStatus']),

  embeddingHealth: defineTable({
    storeId: v.string(),
    lastSweepAt: v.number(),
    successCount: v.number(),
    failureCount: v.number(),
    apiReachable: v.boolean(),
  }).index('by_storeId', ['storeId']),

  alerts: defineTable({
    alertType: v.union(
      v.literal('unfaithful_claim_rate'),
      v.literal('high_latency'),
      v.literal('high_unanswered_rate'),
    ),
    threshold: v.float64(),
    currentValue: v.float64(),
    windowStart: v.number(),
    windowEnd: v.number(),
    status: v.union(
      v.literal('active'),
      v.literal('resolved'),
    ),
    triggeredAt: v.number(),
    resolvedAt: v.optional(v.number()),
    affectedStores: v.optional(v.array(v.string())),
    severity: v.union(
      v.literal('warning'),
      v.literal('critical'),
    ),
  })
    .index('by_type_status', ['alertType', 'status'])
    .index('by_status', ['status'])
    .index('by_triggeredAt', ['triggeredAt']),

  costSnapshots: defineTable({
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    totalCost: v.float64(),
    llmCost: v.float64(),
    embeddingCost: v.float64(),
    sessionCount: v.number(),
    estimatedCount: v.number(),
    budgetLimit: v.optional(v.number()),
    utilizationPercent: v.optional(v.float64()),
    costSource: v.union(
      v.literal('openrouter'),
      v.literal('estimated'),
    ),
    syncedAt: v.number(),
  })
    .index('by_storeId_windowStart', ['storeId', 'windowStart'])
    .index('by_storeId', ['storeId']),

  messages: defineTable({
    sessionId: v.string(),
    storeId: v.string(),
    role: v.union(v.literal('visitor'), v.literal('agent')),
    content: v.string(),
    timestamp: v.number(),
    intent: v.optional(v.union(v.literal('buying_signal'), v.literal('neutral_browse'), v.literal('disqualifier'))),
    thought: v.optional(v.string()),
    persona: v.optional(v.union(v.literal('active'), v.literal('neutral'), v.literal('passive'))),
    decisionStyle: v.optional(v.union(v.literal('rational'), v.literal('dependent'), v.literal('intuitive'))),
    persuasionTechnique: v.optional(v.array(v.string())),
    action: v.optional(v.union(v.literal('prob_preference'), v.literal('prob_category'), v.literal('suggestion'), v.literal('objection_handle'), v.literal('topic_transition'))),
    qualificationStage: v.optional(v.union(v.literal('icebreaker'), v.literal('preference_discovery'), v.literal('constraint_id'), v.literal('recommendation'), v.literal('objection_handling'), v.literal('commitment_building'), v.literal('disqualified'))),
    language: v.optional(v.string()),
    originalContent: v.optional(v.string()),
    policyCheck: v.optional(v.object({ passed: v.boolean(), violations: v.array(v.string()) })),
    flagged: v.optional(v.boolean()),
    correctionEntryId: v.optional(v.string()),
    correctionType: v.optional(v.union(v.literal('qa'), v.literal('objection'))),
    uncertaintyReasons: v.optional(v.array(v.string())),
    ragChunks: v.optional(v.array(v.object({ content: v.string(), similarity: v.float64(), contentType: v.string() }))),
    hasUncertainty: v.optional(v.boolean()),
    productCards: v.optional(
      v.array(v.object({
        productId: v.string(),
        name: v.string(),
        price: v.string(),
        salePrice: v.optional(v.string()),
        image: v.string(),
        permalink: v.string(),
        stockStatus: v.string(),
        averageRating: v.optional(v.float64()),
        ratingCount: v.optional(v.number()),
        variants: v.array(v.object({
          label: v.string(),
          options: v.array(v.string()),
        })),
        attributes: v.record(v.string(), v.string()),
      }))
    ),
  })
    .index('by_session', ['sessionId'])
    .index('by_storeId', ['storeId'])
    .index('by_storeId_timestamp', ['storeId', 'timestamp'])
    .index('by_storeId_flagged', ['storeId', 'flagged'])
    .index('by_storeId_hasUncertainty', ['storeId', 'hasUncertainty']),

  productCardInteractions: defineTable({
    sessionId: v.string(),
    storeId: v.string(),
    productWooId: v.string(),
    productName: v.string(),
    action: v.union(
      v.literal('card_impression'),
      v.literal('card_tap'),
      v.literal('view_product_click'),
      v.literal('carousel_scroll'),
      v.literal('comparison_pair_switch'),
      v.literal('overlay_open'),
      v.literal('overlay_close'),
    ),
    timestamp: v.number(),
  })
    .index('by_sessionId', ['sessionId'])
    .index('by_storeId', ['storeId', 'timestamp']),

  revenueAttributions: defineTable({
    storeId: v.string(),
    orderId: v.string(),
    orderTotal: v.number(),
    sessionId: v.string(),
    conversationId: v.string(),
    attributionTimestamp: v.number(),
    turnCount: v.number(),
    lastAgentMessageTimestamp: v.number(),
    status: v.union(v.literal('attributed'), v.literal('disputed'), v.literal('anonymized')),
    disputedAt: v.optional(v.number()),
    disputeReason: v.optional(v.string()),
    storeOwnerId: v.optional(v.string()),
  })
    .index('by_storeId', ['storeId'])
    .index('by_sessionId', ['sessionId'])
    .index('by_orderId', ['storeId', 'orderId'])
    .index('by_storeId_status', ['storeId', 'status'])
    .index('by_storeId_status_timestamp', ['storeId', 'status', 'attributionTimestamp'])
    .index('by_storeId_timestamp', ['storeId', 'attributionTimestamp']),

  webhookConfigs: defineTable({
    storeId: v.string(),
    webhookUrl: v.string(),
    authHeader: v.optional(v.string()),
    enabled: v.boolean(),
    updatedAt: v.number(),
  })
    .index('by_storeId', ['storeId']),

  webhookDeliveries: defineTable({
    storeId: v.string(),
    sessionId: v.string(),
    attempt: v.number(),
    status: v.union(v.literal('pending'), v.literal('delivered'), v.literal('failed')),
    requestBody: v.optional(v.string()),
    responseStatus: v.optional(v.number()),
    responseBody: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    attemptedAt: v.number(),
    deliveryConfirmedAt: v.optional(v.number()),
  })
    .index('by_storeId', ['storeId'])
    .index('by_sessionId', ['sessionId'])
    .index('by_storeId_status', ['storeId', 'status']),

  metricSnapshots: defineTable({
    storeId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    engagementRate: v.number(),
    avgTurnLength: v.number(),
    objectionSuccessRate: v.number(),
    dropOffDistribution: v.string(),
    recoveryRate: v.number(),
    unansweredRate: v.number(),
    unfaithfulClaimRate: v.number(),
    totalSessions: v.number(),
    totalAttributedRevenue: v.number(),
    ragHealthStatus: v.union(v.literal('green'), v.literal('yellow'), v.literal('red')),
    computedAt: v.number(),
    aovUplift: v.optional(v.union(v.number(), v.null())),
    productCardImpressions: v.optional(v.number()),
    productCardClicks: v.optional(v.number()),
    productCardClickRate: v.optional(v.float64()),
  })
    .index('by_storeId_windowStart', ['storeId', 'windowStart'])
    .index('by_storeId', ['storeId'])
    .index('by_storeId_computedAt', ['storeId', 'computedAt']),

  retentionConfigs: defineTable({
    storeId: v.string(),
    retentionDays: v.number(),
    updatedAt: v.number(),
  })
    .index('by_storeId', ['storeId']),

  storeSettings: defineTable({
    storeId: v.string(),
    personaTone: v.union(v.literal('friendly'), v.literal('professional'), v.literal('casual'), v.literal('formal')),
    personaResponseLength: v.union(v.literal('short'), v.literal('standard'), v.literal('detailed')),
    allowedLanguages: v.array(v.string()),
    sessionBudgetLimit: v.float64(),
    updatedAt: v.number(),

  })
    .index('by_storeId', ['storeId']),

  abTests: defineTable({
    storeId: v.string(),
    name: v.string(),
    status: v.union(v.literal('active'), v.literal('concluded'), v.literal('cancelled')),
    variantA: v.object({
      label: v.string(),
      systemPromptOverride: v.optional(v.string()),
      objectionStrategy: v.optional(v.string()),
      probeDelaySec: v.optional(v.number()),
    }),
    variantB: v.object({
      label: v.string(),
      systemPromptOverride: v.optional(v.string()),
      objectionStrategy: v.optional(v.string()),
      probeDelaySec: v.optional(v.number()),
    }),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    observationDays: v.number(),
    winner: v.optional(v.union(v.literal('A'), v.literal('B'))),
    statsA: v.object({
      totalSessions: v.number(),
      conversions: v.number(),
      engagedSessions: v.number(),
      probedSessions: v.number(),
    }),
    statsB: v.object({
      totalSessions: v.number(),
      conversions: v.number(),
      engagedSessions: v.number(),
      probedSessions: v.number(),
    }),
  })
    .index('by_storeId', ['storeId'])
    .index('by_storeId_status', ['storeId', 'status']),

  abVariantAssignments: defineTable({
    sessionId: v.string(),
    storeId: v.string(),
    testId: v.id('abTests'),
    variant: v.union(v.literal('A'), v.literal('B')),
    assignedAt: v.number(),
  })
    .index('by_sessionId', ['sessionId'])
    .index('by_testId', ['testId'])
    .index('by_testId_variant', ['testId', 'variant']),

  regressionTests: defineTable({
    storeId: v.string(),
    messageId: v.id('messages'),
    correctionEntryId: v.string(),
    correctionType: v.union(v.literal('qa'), v.literal('objection')),
    originalVisitorMessage: v.string(),
    correctedAnswerEmbedding: v.optional(v.array(v.float64())),
    embeddingStatus: v.union(v.literal('pending'), v.literal('embedded'), v.literal('failed')),
    sessionContext: v.object({
      sessionId: v.string(),
      pageUrl: v.optional(v.string()),
      productViews: v.optional(v.array(v.string())),
    }),
    status: v.union(v.literal('active'), v.literal('stale')),
    lastEvaluatedAt: v.optional(v.number()),
    lastResult: v.optional(v.union(v.literal('pass'), v.literal('fail'), v.literal('pending'))),
    lastActualResponse: v.optional(v.string()),
    lastSimilarityScore: v.optional(v.float64()),
    createdAt: v.number(),
  })
    .index('by_storeId', ['storeId'])
    .index('by_storeId_status', ['storeId', 'status']),

  sessionCounters: defineTable({
    storeId: v.string(),
    nextNumber: v.number(),
  }).index('by_storeId', ['storeId']),

  activeResearchFlags: defineTable({
    sessionId: v.string(),
    active: v.boolean(),
  }).index('by_sessionId', ['sessionId']),

  sessionSignals: defineTable({
    sessionId: v.string(),
    storeId: v.string(),
    signalType: v.string(),
    firstFiredAt: v.number(),
    lastFiredAt: v.number(),
    count: v.number(),
    probeTriggered: v.boolean(),
    stale: v.optional(v.boolean()),
    pageContext: v.optional(v.object({
      postid: v.optional(v.string()),
      url: v.optional(v.string()),
    })),
  })
    .index('by_sessionId', ['sessionId'])
    .index('by_sessionId_signalType', ['sessionId', 'signalType']),

  feedback: defineTable({
    storeId: v.string(),
    type: v.union(v.literal('bug'), v.literal('feature')),
    title: v.string(),
    description: v.string(),
    email: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_storeId', ['storeId']),
});
