'use strict';

const fs = require('fs').promises;
const path = require('path');
const os = require('os');

const PROJECTS_DIR = path.join(os.homedir(), '.media-gen', 'projects');
const SCHEMA_VERSION = 1;

/**
 * Ensure the projects directory exists.
 */
async function ensureProjectsDir() {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
}

/**
 * Sanitize a project name for use as a filename.
 * Strips anything that isn't alphanumeric, dash, underscore, or space, then trims.
 *
 * @param {string} name
 * @returns {string}
 */
function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9 _-]/g, '').trim();
}

/**
 * Get the JSON file path for a project name.
 *
 * @param {string} name
 * @returns {string}
 */
function projectFilePath(name) {
  const safeName = sanitizeName(name);
  if (!safeName) {
    throw new Error('Invalid project name');
  }
  return path.join(PROJECTS_DIR, `${safeName}.json`);
}

/**
 * Save a project to disk. Creates or overwrites the project file.
 *
 * @param {object} project - Project data object
 * @param {string} project.name - Project name (required)
 * @param {string} [project.baseStylePrompt='']
 * @param {Array} [project.segments=[]]
 * @param {string|null} [project.firstFramePath=null]
 * @param {boolean} [project.useLastFrameCarry=true]
 * @param {string} [project.outputDir='']
 * @param {string|null} [project.finalVideoPath=null]
 * @param {object} [project.settings={}]
 * @returns {Promise<object>} The saved project with version and timestamps
 */
async function saveProject(project) {
  if (!project || !project.name) {
    throw new Error('Project must have a name');
  }

  await ensureProjectsDir();

  const filePath = projectFilePath(project.name);
  const now = new Date().toISOString();

  // Try to read existing to preserve created date
  let created = now;
  try {
    const existing = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(existing);
    if (parsed.created) {
      created = parsed.created;
    }
  } catch {
    // New project
  }

  const record = {
    version: SCHEMA_VERSION,
    name: project.name,
    created,
    updated: now,
    baseStylePrompt: project.baseStylePrompt || '',
    segments: Array.isArray(project.segments) ? project.segments : [],
    firstFramePath: project.firstFramePath || null,
    useLastFrameCarry: project.useLastFrameCarry !== false,
    outputDir: project.outputDir || '',
    finalVideoPath: project.finalVideoPath || null,
    settings: project.settings || {},
  };

  await fs.writeFile(filePath, JSON.stringify(record, null, 2), 'utf8');
  return record;
}

/**
 * Load a project by name.
 *
 * @param {string} name - Project name
 * @returns {Promise<object>} The project data
 * @throws {Error} If project not found
 */
async function loadProject(name) {
  const filePath = projectFilePath(name);

  let content;
  try {
    content = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`Project "${name}" not found`);
    }
    throw err;
  }

  return JSON.parse(content);
}

/**
 * List all saved projects. Returns an array of summary objects,
 * sorted by last updated (most recent first).
 *
 * @returns {Promise<Array<{ name: string, created: string, updated: string, segmentCount: number, finalVideoPath: string|null }>>}
 */
async function listProjects() {
  await ensureProjectsDir();

  let files;
  try {
    files = await fs.readdir(PROJECTS_DIR);
  } catch {
    return [];
  }

  const jsonFiles = files.filter((f) => f.endsWith('.json'));
  const projects = [];

  for (const file of jsonFiles) {
    try {
      const content = await fs.readFile(path.join(PROJECTS_DIR, file), 'utf8');
      const data = JSON.parse(content);
      projects.push({
        name: data.name || path.basename(file, '.json'),
        created: data.created || '',
        updated: data.updated || '',
        segmentCount: Array.isArray(data.segments) ? data.segments.length : 0,
        finalVideoPath: data.finalVideoPath || null,
      });
    } catch {
      // Skip malformed project files
    }
  }

  // Sort by updated date descending
  projects.sort((a, b) => {
    if (!a.updated) return 1;
    if (!b.updated) return -1;
    return b.updated.localeCompare(a.updated);
  });

  return projects;
}

/**
 * Delete a project by name.
 *
 * @param {string} name - Project name
 * @returns {Promise<boolean>} true if deleted, false if not found
 */
async function deleteProject(name) {
  const filePath = projectFilePath(name);

  try {
    await fs.unlink(filePath);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

module.exports = {
  saveProject,
  loadProject,
  listProjects,
  deleteProject,
  PROJECTS_DIR,
};
