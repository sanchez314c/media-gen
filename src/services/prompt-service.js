'use strict';

/**
 * Built-in prompt style templates.
 * Each template provides a base style prompt that gets prepended to segment-specific prompts.
 */
const BUILTIN_TEMPLATES = [
  {
    id: 'cinematic',
    name: 'Cinematic',
    description: 'Hollywood-grade cinematic look with shallow depth of field and dramatic lighting',
    baseStyle: 'Cinematic film look. Shallow depth of field, anamorphic lens flares, warm golden hour lighting. Shot on 35mm film with natural grain. Smooth dolly and crane camera movements. Rich color grading with deep shadows and lifted highlights. Professional cinematography quality.',
  },
  {
    id: 'documentary',
    name: 'Documentary',
    description: 'Raw, authentic documentary footage with handheld camera feel',
    baseStyle: 'Documentary-style footage. Handheld camera with subtle natural movement. Available light, no artificial setups. Naturalistic color grading, slightly desaturated. Observational camera style, capturing authentic moments. 24fps with occasional slow motion for emphasis. Raw and unpolished visual tone.',
  },
  {
    id: 'anime',
    name: 'Anime',
    description: 'Japanese anime-inspired animation with vivid colors and dynamic action',
    baseStyle: 'Japanese anime animation style. Vivid saturated colors, bold outlines, expressive character animation. Dynamic camera angles with speed lines and impact frames. Cel-shaded lighting with dramatic shadows. Fluid action sequences with exaggerated motion. Studio-quality anime production values.',
  },
  {
    id: 'phone-footage',
    name: 'Phone Footage',
    description: 'Realistic smartphone-recorded video with vertical framing option',
    baseStyle: 'Realistic smartphone camera footage. Slightly shaky handheld movement, auto-exposure adjustments visible. Natural lighting with occasional lens flare from light sources. Slightly compressed video quality with digital noise in shadows. Authentic and unfiltered look, like real phone camera recording. Casual framing and spontaneous composition.',
  },
  {
    id: 'noir',
    name: 'Film Noir',
    description: 'Classic black and white noir with heavy shadows and venetian blind lighting',
    baseStyle: 'Classic film noir style. High contrast black and white with deep inky shadows. Hard key lighting casting dramatic shadows, venetian blind patterns on walls. Low camera angles, Dutch tilts. Fog and cigarette smoke catching light beams. 1940s atmosphere with rain-slicked streets reflecting neon. Moody and mysterious visual tone.',
  },
  {
    id: 'horror',
    name: 'Horror',
    description: 'Unsettling horror atmosphere with dark corridors and jump-scare pacing',
    baseStyle: 'Horror film atmosphere. Dark, underexposed imagery with pools of light. Desaturated cold color palette with sickly greens and deep reds. Slow creeping camera movements with sudden jolts. Flickering light sources, deep shadows hiding details. Grainy film texture adding unease. Wide-angle lens distortion for claustrophobic interiors. Unsettling and tense visual mood.',
  },
  {
    id: 'music-video',
    name: 'Music Video',
    description: 'Stylized music video with rapid cuts, color pops, and energetic movement',
    baseStyle: 'High-energy music video style. Stylized color grading with bold neon accents and color pops. Quick dynamic camera movements, tracking shots, and dramatic reveals. Lens flares, light leaks, and prismatic effects. Mix of slow motion and speed ramping. Performance-style lighting with colored gels and haze. Visually punchy and rhythmic editing feel.',
  },
  {
    id: 'street-journalism',
    name: 'Street Journalism',
    description: 'Gritty street-level news footage with urgency and raw authenticity',
    baseStyle: 'Street journalism footage. Run-and-gun camera style with raw handheld movement. Available light only, harsh shadows and blown highlights. Tight framing in crowds, over-the-shoulder perspectives. Slightly out of focus moments adding urgency. Naturalistic color, no grading. Feels like breaking news captured on the ground. Authentic, immediate, and visceral.',
  },
];

// User templates storage key for electron-store
const USER_TEMPLATES_KEY = 'userPromptTemplates';

// Reference to electron-store instance (set via init or passed per call)
let _store = null;

/**
 * Initialize the prompt service with an electron-store instance.
 * Call this once during app startup.
 *
 * @param {object} store - electron-store instance
 */
function init(store) {
  _store = store;
}

/**
 * Get the store instance, throwing if not initialized.
 * @returns {object}
 */
function getStore() {
  if (!_store) {
    throw new Error('PromptService not initialized. Call init(store) with an electron-store instance first.');
  }
  return _store;
}

/**
 * Get all built-in prompt templates.
 *
 * @returns {Array<{ id: string, name: string, description: string, baseStyle: string }>}
 */
function getBuiltinTemplates() {
  return BUILTIN_TEMPLATES.map((t) => ({ ...t }));
}

/**
 * Get all user-created prompt templates from electron-store.
 *
 * @returns {Array<{ id: string, name: string, description: string, baseStyle: string }>}
 */
function getUserTemplates() {
  const store = getStore();
  const templates = store.get(USER_TEMPLATES_KEY, []);
  return Array.isArray(templates) ? templates : [];
}

/**
 * Save a user-created prompt template.
 * If a template with the same ID already exists, it is overwritten.
 *
 * @param {object} template
 * @param {string} template.id - Unique identifier
 * @param {string} template.name - Display name
 * @param {string} template.description - Short description
 * @param {string} template.baseStyle - The base style prompt text
 * @returns {object} The saved template
 */
function saveUserTemplate(template) {
  if (!template || !template.id || !template.name || !template.baseStyle) {
    throw new Error('Template must have id, name, and baseStyle');
  }

  // Prevent collision with built-in IDs
  const builtinIds = BUILTIN_TEMPLATES.map((t) => t.id);
  if (builtinIds.includes(template.id)) {
    throw new Error(`Cannot use built-in template ID "${template.id}"`);
  }

  const store = getStore();
  const existing = store.get(USER_TEMPLATES_KEY, []);
  const templates = Array.isArray(existing) ? existing : [];

  const record = {
    id: template.id,
    name: template.name,
    description: template.description || '',
    baseStyle: template.baseStyle,
  };

  // Replace existing or append
  const idx = templates.findIndex((t) => t.id === record.id);
  if (idx >= 0) {
    templates[idx] = record;
  } else {
    templates.push(record);
  }

  store.set(USER_TEMPLATES_KEY, templates);
  return record;
}

/**
 * Delete a user-created prompt template by ID.
 *
 * @param {string} id - Template ID to remove
 * @returns {boolean} true if deleted, false if not found
 */
function deleteUserTemplate(id) {
  const store = getStore();
  const existing = store.get(USER_TEMPLATES_KEY, []);
  const templates = Array.isArray(existing) ? existing : [];

  const filtered = templates.filter((t) => t.id !== id);

  if (filtered.length === templates.length) {
    return false;
  }

  store.set(USER_TEMPLATES_KEY, filtered);
  return true;
}

/**
 * Get all templates (built-in + user), with built-in listed first.
 *
 * @returns {Array<{ id: string, name: string, description: string, baseStyle: string, isBuiltin: boolean }>}
 */
function getAllTemplates() {
  const builtins = getBuiltinTemplates().map((t) => ({ ...t, isBuiltin: true }));

  let userTemplates = [];
  try {
    userTemplates = getUserTemplates().map((t) => ({ ...t, isBuiltin: false }));
  } catch {
    // Store not initialized, return only builtins
  }

  return [...builtins, ...userTemplates];
}

/**
 * Compose a full prompt from a base style and segment prompt.
 * Adds continuation context for multi-segment sequences.
 *
 * @param {string} baseStyle - The base style prompt
 * @param {string} segmentPrompt - The segment-specific prompt
 * @param {number} segmentIndex - 0-based segment index
 * @param {number} totalSegments - Total number of segments
 * @returns {string}
 */
function composePrompt(baseStyle, segmentPrompt, segmentIndex = 0, totalSegments = 1) {
  const parts = [];

  if (baseStyle && baseStyle.trim().length > 0) {
    parts.push(baseStyle.trim());
  }

  if (segmentPrompt && segmentPrompt.trim().length > 0) {
    parts.push(segmentPrompt.trim());
  }

  if (segmentIndex > 0 && totalSegments > 1) {
    parts.push(
      `This is segment ${segmentIndex + 1} of ${totalSegments}. Continue smoothly from the previous scene, maintaining visual consistency in style, lighting, and color palette.`
    );
  }

  return parts.join('\n\n');
}

module.exports = {
  init,
  getBuiltinTemplates,
  getUserTemplates,
  saveUserTemplate,
  deleteUserTemplate,
  getAllTemplates,
  composePrompt,
};
