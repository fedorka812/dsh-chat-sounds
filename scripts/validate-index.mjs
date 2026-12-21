#!/usr/bin/env node
/**
 * Minimal, dependency-free validation of index.json against the DSH plugin
 * market format 1. Run with `npm run validate`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = path.join(root, 'index.json');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const errors = [];
const fail = (message) => errors.push(message);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isLocalized = (value) => typeof value === 'string'
  || (isObject(value) && typeof value.en === 'string' && value.en.trim() !== '');

let index;
try {
  index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
} catch (error) {
  console.error(`Cannot read index.json: ${error.message}`);
  process.exit(1);
}

if (index.format !== 1) fail('format must be 1');
if (!isLocalized(index.title)) fail('title must be a localized string with an English member');
if (!Array.isArray(index.plugins) || index.plugins.length === 0) fail('plugins must be a non-empty array');

for (const [pluginIndex, plugin] of (index.plugins ?? []).entries()) {
  const at = `plugins[${pluginIndex}]`;
  if (!isObject(plugin)) { fail(`${at} must be an object`); continue; }
  if (typeof plugin.name !== 'string' || plugin.name === '') fail(`${at}.name must be a string`);
  if (!isLocalized(plugin.title)) fail(`${at}.title must be localized`);
  if (!isLocalized(plugin.description)) fail(`${at}.description must be localized`);
  if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) fail(`${at}.versions must be non-empty`);
  if (plugin.repository !== undefined && !/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(plugin.repository.url ?? '')) {
    fail(`${at}.repository.url must be a canonical GitHub URL`);
  }
  for (const [versionIndex, version] of (plugin.versions ?? []).entries()) {
    const vat = `${at}.versions[${versionIndex}]`;
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version.version ?? '')) fail(`${vat}.version is not SemVer`);
    if (!Number.isInteger(version.publishTimestamp)) fail(`${vat}.publishTimestamp must be an integer`);
    if (!isObject(version.engines)) fail(`${vat}.engines must be an object`);
    const source = version.source;
    if (!isObject(source)) { fail(`${vat}.source must be an object`); continue; }
    if (source.type === 'npm') {
      if (source.registry !== undefined && !/^https?:\/\//.test(source.registry)) fail(`${vat}.source.registry must be a URL`);
    } else if (source.type === 'git') {
      if (!/^https:\/\/[^/]+\/[^/]+\/[^/]+$/.test(source.url ?? '')) fail(`${vat}.source.url must be a canonical repository URL`);
      if (!/^[0-9a-f]{40}$/.test(source.commit ?? '')) fail(`${vat}.source.commit must be a 40-hex commit`);
      if (source.path !== undefined && /(^|\/)\.\.(\/|$)/.test(source.path)) fail(`${vat}.source.path must stay inside the repository`);
    } else {
      fail(`${vat}.source.type must be npm or git`);
    }
  }
}

const ours = (index.plugins ?? []).find(plugin => plugin.name === manifest.name);
if (ours === undefined) fail(`index.json does not list ${manifest.name}`);
else {
  const listed = ours.versions?.some(version => version.version === manifest.version);
  if (!listed) fail(`index.json does not list version ${manifest.version}`);
  const directory = path.dirname(fileURLToPath(import.meta.url));
  if (ours.icon !== undefined) {
    const iconPath = ours.icon.startsWith('data:') ? undefined : path.resolve(directory, ours.icon);
    if (iconPath !== undefined && !fs.existsSync(iconPath)) fail(`icon file is missing: ${ours.icon}`);
  }
}

if (errors.length > 0) {
  console.error(`index.json is invalid:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
console.log(`index.json is valid: ${index.plugins.length} plugin(s), ${manifest.name}@${manifest.version}`);
