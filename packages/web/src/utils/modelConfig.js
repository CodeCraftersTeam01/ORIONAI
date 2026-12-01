export const AVAILABLE_MODELS = [];

export const REASONING_TIER_CATALOG = {
  off: {
    id: 'off',
    name: 'Off',
    desc: 'No reasoning',
  },
  auto: {
    id: 'auto',
    name: 'Auto',
    desc: 'Auto-detect per prompt',
  },
  minimal: {
    id: 'minimal',
    name: 'Min',
    desc: 'Very brief reasoning (~1k tokens)',
  },
  low: {
    id: 'low',
    name: 'Low',
    desc: 'Light reasoning (~2k tokens)',
  },
  medium: {
    id: 'medium',
    name: 'Medium',
    desc: 'Moderate reasoning (~8k tokens)',
  },
  high: {
    id: 'high',
    name: 'High',
    desc: 'Deep reasoning (~16k tokens)',
  },
  xhigh: {
    id: 'xhigh',
    name: 'XHigh',
    desc: 'Extended reasoning (~32k tokens) · Agent Swarm (tugas kompleks)',
  },
  max: {
    id: 'max',
    name: 'Max',
    desc: 'Maximum reasoning · Agent Swarm (orkestrasi paralel)',
  },
};

export const REASONING_TIERS = [
  REASONING_TIER_CATALOG.off,
  REASONING_TIER_CATALOG.auto,
  REASONING_TIER_CATALOG.minimal,
  REASONING_TIER_CATALOG.low,
  REASONING_TIER_CATALOG.medium,
  REASONING_TIER_CATALOG.high,
  REASONING_TIER_CATALOG.xhigh,
  REASONING_TIER_CATALOG.max,
];

function normalizeEffortKey(tierId) {
  const key = String(tierId || '').toLowerCase().trim();
  if (key === 'min') return 'minimal';
  if (key === 'ultra') return 'xhigh';
  return key;
}

export const DEFAULT_MODEL_ID = null;
export const DEFAULT_REASONING_TIER = 'medium';

/**
 * Dynamically detect whether an AI model supports reasoning/thinking and up to which tier
 * (none, Low/Medium/High, or Low/Medium/High/Ultra) based on provider metadata or model family.
 */
export function getModelReasoningProfile(modelId = '', modelName = '', customMeta = undefined) {
  if (!modelId) {
    return { supported: false, tiers: [], defaultTier: null, maxTier: null };
  }

  // Handle explicit metadata object or boolean customFlag
  if (customMeta && typeof customMeta === 'object') {
    const rawTiers =
      (Array.isArray(customMeta.reasoningTiers) && customMeta.reasoningTiers.length > 0 && customMeta.reasoningTiers) ||
      (Array.isArray(customMeta.capabilities?.reasoningTiers) && customMeta.capabilities.reasoningTiers.length > 0 && customMeta.capabilities.reasoningTiers) ||
      null;
    if (rawTiers) {
      const tiers = rawTiers
        .map((t) => {
          if (typeof t === 'string') return REASONING_TIER_CATALOG[normalizeEffortKey(t)];
          if (t && t.id) return REASONING_TIER_CATALOG[normalizeEffortKey(t.id)] || t;
          return null;
        })
        .filter(Boolean);
      if (tiers.length > 0) {
        return {
          supported: true,
          tiers,
          defaultTier: tiers.some((t) => t.id === 'medium') ? 'medium' : tiers[0].id,
          maxTier: tiers[tiers.length - 1].id,
        };
      }
    }
    if (customMeta.supportsReasoning === false) {
      return { supported: false, tiers: [], defaultTier: null, maxTier: null };
    }
  } else if (customMeta === false) {
    return { supported: false, tiers: [], defaultTier: null, maxTier: null };
  }

  let cleanId = String(modelId);
  if (cleanId.includes('::')) {
    cleanId = cleanId.split('::')[1];
  }
  const lowerId = cleanId.toLowerCase().trim();
  const target = `${lowerId} ${String(modelName || '').toLowerCase()}`.trim();

  // Explicit non-reasoning fast/lite models
  if (
    lowerId === 'agnes' ||
    lowerId === 'agnes-2.5-flash' ||
    lowerId === 'agnes-3.0-flash' ||
    lowerId === 'nemotron-3' ||
    lowerId.includes('flash-lite') ||
    /^(gpt-4o|gpt-4-turbo|gpt-3\.5|llama-3\.[0123]|gemma-[23])/.test(lowerId)
  ) {
    return { supported: false, tiers: [], defaultTier: null, maxTier: null };
  }

  // Ultra-capable flagship reasoning models (Low / Medium / High / Ultra)
  const isUltraCapable =
    lowerId === 'orion' ||
    lowerId === 'orion-agent' ||
    lowerId === 'orion-ultra' ||
    lowerId === 'orion-pro' ||
    /claude-(?:4|opus|sonnet-4|3[.-]7)/.test(target) ||
    /gemini-(?:2\.5-pro|3(?:\.\d)?-pro|4)/.test(target) ||
    /\b(?:gpt-5|o3(?!-mini)|o4|grok-[34])\b/.test(target) ||
    /deepseek-(?:r1-0528|v3\.2)|qwen3-235b|ultra|max/.test(target);

  const isStandardReasoning =
    lowerId === 'orion-auto' ||
    lowerId === 'agnes-2.5-pro' ||
    /gemma-4/.test(target) ||
    /gemini-(?:2\.5-flash|3(?:\.\d)?-flash)/.test(target) ||
    /deepseek-(?:r1|reasoner|v3\.1|v4)/.test(target) ||
    /(^|[-_/:])r1([-:_]|$)/.test(target) ||
    /\b(?:o1|o3-mini|qwq|qwen3|marco-o1)\b/.test(target) ||
    /(?:thinking|reasoning|reasoner)/.test(target) ||
    customMeta === true ||
    (customMeta && (customMeta.supportsReasoning === true || customMeta.reasoning === true));

  if (isUltraCapable || isStandardReasoning) {
    return { supported: true, tiers: REASONING_TIERS, defaultTier: 'medium', maxTier: 'max' };
  }

  return { supported: false, tiers: [], defaultTier: null, maxTier: null };
}

export function isReasoningSupported(modelId = '', modelName = '', customFlag = undefined) {
  return getModelReasoningProfile(modelId, modelName, customFlag).supported;
}

export function getReasoningTiersForModel(modelId = '', modelName = '', customMeta = undefined) {
  return getModelReasoningProfile(modelId, modelName, customMeta).tiers;
}

export function getReasoningTierById(tierId, availableTiers = REASONING_TIERS) {
  const list = Array.isArray(availableTiers) && availableTiers.length > 0 ? availableTiers : REASONING_TIERS;
  const normalized = normalizeEffortKey(tierId);
  return list.find((t) => t.id === normalized) || list.find((t) => t.id === 'medium') || list[0];
}

export function getModelById(modelId, customProviders = []) {
  if (!modelId) {
    return null;
  }

  // Parse providerId::modelId
  if (typeof modelId === 'string' && modelId.includes('::')) {
    const [provId, modId] = modelId.split('::');
    const prov = (customProviders || []).find((p) => p.id === provId);
    const mod = (prov?.models || []).find((m) => (typeof m === 'string' ? m === modId : m.id === modId));
    const name = mod?.displayName || mod?.name || modId;
    const subtitle = prov?.displayName || prov?.name || 'Provider';
    const profile = getModelReasoningProfile(modId, name, mod);
    return {
      id: modelId,
      name,
      displayName: name,
      subtitle,
      providerId: provId,
      modelId: modId,
      supportsReasoning: profile.supported,
      reasoningTiers: profile.tiers,
      maxReasoningTier: profile.maxTier,
    };
  }

  // Fallback for plain model IDs: search across providers
  for (const prov of customProviders || []) {
    const mod = (prov?.models || []).find((m) => (typeof m === 'string' ? m === modelId : m.id === modelId));
    if (mod) {
      const name = mod.displayName || mod.name || modelId;
      const subtitle = prov.displayName || prov.name || 'Provider';
      const profile = getModelReasoningProfile(modelId, name, mod);
      return {
        id: `${prov.id}::${modelId}`,
        name,
        displayName: name,
        subtitle,
        providerId: prov.id,
        modelId,
        supportsReasoning: profile.supported,
        reasoningTiers: profile.tiers,
        maxReasoningTier: profile.maxTier,
      };
    }
  }

  const cleanId = typeof modelId === 'string' && modelId.includes('::') ? modelId.split('::')[1] : modelId;
  const profile = getModelReasoningProfile(cleanId);
  return {
    id: modelId,
    name: cleanId,
    displayName: cleanId,
    subtitle: 'Provider',
    providerId: null,
    modelId: cleanId,
    supportsReasoning: profile.supported,
    reasoningTiers: profile.tiers,
    maxReasoningTier: profile.maxTier,
  };
}
