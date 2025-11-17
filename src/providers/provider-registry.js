'use strict';

const VeoProvider = require('./veo-provider');
const GrokProvider = require('./grok-provider');
const ReplicateProvider = require('./replicate-provider');

// Replicate-backed provider factories (class-like wrappers for the registry pattern)
class KlingV3Provider extends ReplicateProvider {
  constructor(config = {}) {
    super({
      ...config,
      providerId: 'kling-v3',
      modelId: 'kwaivgi/kling-v3-omni-video',
      modelLabel: 'Kling v3 Omni',
    });
  }
}

class RunwayGen45Provider extends ReplicateProvider {
  constructor(config = {}) {
    super({
      ...config,
      providerId: 'runway-gen45',
      modelId: 'runwayml/gen-4.5',
      modelLabel: 'Runway Gen-4.5',
    });
  }
}

/**
 * Provider registry - maps provider IDs to their constructor classes
 * and provides factory/lookup methods.
 */
const registry = new Map();
registry.set('veo-3.1', VeoProvider);
registry.set('grok-video', GrokProvider);
registry.set('kling-v3', KlingV3Provider);
registry.set('runway-gen45', RunwayGen45Provider);

/**
 * Create an instance of a provider by ID.
 *
 * @param {string} id - Provider identifier (e.g. 'veo-3.1', 'grok-video')
 * @param {object} config - Provider-specific config (must include apiKey at minimum)
 * @returns {BaseProvider} Instantiated provider
 * @throws {Error} If provider ID is not found in registry
 */
function getProvider(id, config = {}) {
  const ProviderClass = registry.get(id);
  if (!ProviderClass) {
    const available = Array.from(registry.keys()).join(', ');
    throw new Error(`Unknown provider "${id}". Available: ${available}`);
  }
  return new ProviderClass(config);
}

/**
 * List all registered provider IDs and names.
 *
 * @returns {Array<{ id: string, name: string, capabilities: object }>}
 */
function listProviders() {
  const result = [];
  for (const [id, ProviderClass] of registry) {
    // Instantiate with empty config to read static properties
    const instance = new ProviderClass({});
    result.push({
      id: instance.id,
      name: instance.name,
      capabilities: instance.capabilities,
    });
  }
  return result;
}

/**
 * Return only providers that have valid configuration (API keys set).
 *
 * @param {object} config - Full app config object with shape:
 *   { 'veo-3.1': { apiKey: '...' }, 'grok-video': { apiKey: '...' } }
 *   OR a flat object with provider-prefixed keys.
 * @returns {Array<{ id: string, name: string, capabilities: object, instance: BaseProvider }>}
 */
function getConfiguredProviders(config = {}) {
  const result = [];
  for (const [id, ProviderClass] of registry) {
    const providerConfig = config[id] || {};
    const instance = new ProviderClass(providerConfig);
    if (instance.isConfigured()) {
      result.push({
        id: instance.id,
        name: instance.name,
        capabilities: instance.capabilities,
        instance,
      });
    }
  }
  return result;
}

module.exports = {
  registry,
  getProvider,
  listProviders,
  getConfiguredProviders,
};
