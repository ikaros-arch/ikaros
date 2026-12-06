/**
 * JS binding for the app-local WebCache plugin
 * (ios/App/App/WebCachePlugin.swift) — WKWebView's own HTTP cache, which the
 * offline snapshot neither fills nor owns but which grew to ~2 GB of IIIF
 * imagery on a test iPad (2026-10-04).
 *
 * Everything here no-ops rather than throws when the plugin is missing: a
 * device still running an older native build must not have "Delete offline
 * data" hang on a promise the bridge will never settle (see tcpClient.js).
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

const WebCache = registerPlugin('WebCache');

const available = () => Capacitor.isPluginAvailable('WebCache');

/** @returns {Promise<number>} bytes WebKit is holding on disk, 0 if unknown */
export async function webCacheBytes() {
  if (!available()) return 0;
  try {
    return (await WebCache.size()).bytes ?? 0;
  } catch {
    return 0;
  }
}

/** @returns {Promise<number>} bytes freed */
export async function clearWebCache() {
  if (!available()) return 0;
  try {
    return (await WebCache.clear()).freed ?? 0;
  } catch (error) {
    console.error('Could not clear the web view cache:', error);
    return 0;
  }
}
