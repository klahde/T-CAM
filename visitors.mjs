/**
 * visitors.mjs — who may change things.
 *
 * The owner shares this computer with someone through Tailscale, and that person
 * may look and not touch. Tailscale's proxy puts the caller's login on every
 * request and strips any copy the caller sent, so it is believed. It is the only
 * way in from outside: the server itself listens to this computer alone.
 *
 * The rule fails closed. A request that came from elsewhere and is not known to be
 * the owner's is a visitor's, including when nobody has recorded who the owner is.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Set by anything that passes a request on, so it did not start on this computer. */
export const FORWARDED = ['x-forwarded-for', 'forwarded', 'tailscale-user-login'];
/** The owner's Tailscale login, written by Phone-Access.ps1. Never committed. */
export const OWNER_FILE = 'owner.txt';
// Tailscale's own addresses, for a server started with --host 0.0.0.0: a shared
// machine is reached on every port unless the tailnet's rules say otherwise.
const TAILNET = /^(::ffff:)?100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^fd7a:115c:a1e0:/i;

export function isVisitor(req, out) {
  if (!FORWARDED.some(h => req.headers[h] !== undefined)) return TAILNET.test(req.socket.remoteAddress ?? '');
  let owner = '';
  try { owner = fs.readFileSync(path.join(out, OWNER_FILE), 'utf8').trim().toLowerCase(); } catch { /* nobody on file */ }
  const login = String(req.headers['tailscale-user-login'] ?? '').trim().toLowerCase();
  return !owner || login !== owner;
}

/** Pages that are nothing but changing things, and the one made of locations. */
export const OWNER_PAGES = ['/review', '/review/', '/import', '/gameplan'];
export const VIEW_ONLY = 'This is view only. Just the owner can change things.';

/** Marks a page as a visitor's, which hides what they cannot use (page-shell.mjs). */
export const forVisitor = html => html.replace('<html lang="en">', '<html lang="en" class="visitor">');
