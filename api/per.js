// Perplexity (/per) — single Serverless Function router.
// Vercel Hobby allows max 12 functions per deployment; the 7 per-* handlers
// live in lib/per/ and are served here. The api/per-*.js copies are listed
// in .vercelignore so they do not deploy as separate functions.
import login from '../lib/per/login.js';
import fetchCodes from '../lib/per/fetch-codes.js';
import getUser from '../lib/per/get-user.js';
import saveUser from '../lib/per/save-user.js';
import adminUsers from '../lib/per/admin-users.js';
import imapConfig from '../lib/per/imap-config.js';
import deletedUsers from '../lib/per/deleted-users.js';

const routes = {
  'login': login,
  'fetch-codes': fetchCodes,
  'get-user': getUser,
  'save-user': saveUser,
  'admin-users': adminUsers,
  'imap-config': imapConfig,
  'deleted-users': deletedUsers,
};

export default async function handler(req, res) {
  const route = req.query && req.query.route;
  const fn = routes[route];
  if (!fn) {
    return res.status(404).json({ error: 'Unknown per route' });
  }
  return fn(req, res);
}
