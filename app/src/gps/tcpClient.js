/**
 * JS binding for the app-local TcpClient plugin (ios/App/App/TcpClientPlugin.swift).
 * `registerPlugin` resolves to the native implementation inside the Capacitor
 * shell; in a browser the methods reject with "not implemented", which the TCP
 * source never reaches because sources.js does not offer it there.
 *
 * Events:  'data'   { id, base64 }          bytes received
 *          'closed' { id, reason? }         peer closed or connection failed
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export const TcpClient = registerPlugin('TcpClient');

/**
 * True when the native side has registered the plugin. Calling a method on a
 * plugin the bridge does not know is silently dropped on iOS (the promise never
 * settles), so callers check this first and fail with a message instead.
 */
export const isTcpClientAvailable = () => Capacitor.isPluginAvailable('TcpClient');
