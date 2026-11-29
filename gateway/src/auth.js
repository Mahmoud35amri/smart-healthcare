// Authentification centralisée : JWT signé HS256 dans un cookie httpOnly (navigateur) ou en-tête Bearer (SoapUI, Postman).
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const COOKIE = 'sh_token';
export const TTL_SECONDS = 8 * 3600;
const ISSUER = 'smart-healthcare-gateway';
const SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) console.warn('[auth] JWT_SECRET absent : secret aléatoire généré, les sessions expirent au redémarrage');

// Comptes de démonstration (mots de passe affichés sur la page de connexion), stockés hachés : scrypt + sel aléatoire.
const USERS = [
  {
    username: 'medecin', name: 'Dr. Sami Bouaziz', role: 'medecin', doctorId: 'DOC-01',
    hash: 'fe088643c4ca504d1db3c6b5e5678455:16d2b54a862134e4d47c4bc2d25586bb8b8256b4dd3d393d6bf33d18ca7003ba7b074e8252b6691454185ee3e820eaa745a290c8694bffa5e8ad5fc9a3729a7c',
  },
  {
    username: 'patient', name: 'Amira Jlassi', role: 'patient', patientId: 'PAT-1004',
    hash: '7b3cab4639517b6126e42cec11fe4016:df34618f1ba7ed0b35dbbf9bbc9d3c620cf4cac5811247486883f928ce1451dc9d31ef4d28368b541c051b32a391345974d30174d2042e0608fc6fbe61e43477',
  },
  {
    username: 'admin', name: 'Administrateur SI', role: 'admin',
    hash: 'f80d9b208a86b63b26fed74e7f6a9eb8:a03b817c4cf448460d7d7cab746dee737aa25030462931fec8211be4fce34eb8aefb09c85ee78c712fdbbf963de99f0cce6c8a37fe2a5ad9054890989de853e7',
  },
];
const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`; // compare quand même : pas de fuite par le temps de réponse

const publicUser = ({ hash, ...user }) => user;

export function authenticate(username, password) {
  const user = USERS.find((u) => u.username === username);
  const [salt, expected] = (user?.hash ?? DUMMY_HASH).split(':');
  const actual = scryptSync(String(password), Buffer.from(salt, 'hex'), 64);
  const matches = timingSafeEqual(actual, Buffer.from(expected, 'hex'));
  return user && matches ? publicUser(user) : null;
}

export const issueToken = (user) => jwt.sign(user, SECRET, { expiresIn: TTL_SECONDS, issuer: ISSUER });

function readCookie(header, name) {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export const problem = (res, status, detail) => res.status(status).type('application/problem+json').json({
  type: 'about:blank',
  title: { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 502: 'Bad Gateway' }[status] ?? 'Error',
  status,
  detail,
});

export function requireAuth(req, res, next) {
  const bearer = req.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const token = readCookie(req.headers.cookie, COOKIE) ?? bearer;
  if (!token) return problem(res, 401, 'Authentification requise');
  try {
    const { iat, exp, iss, ...user } = jwt.verify(token, SECRET, { issuer: ISSUER, algorithms: ['HS256'] });
    req.user = user;
    return next();
  } catch {
    return problem(res, 401, 'Session invalide ou expirée');
  }
}

export const requireRole = (...roles) => (req, res, next) => (roles.includes(req.user.role)
  ? next()
  : problem(res, 403, `Accès réservé aux rôles : ${roles.join(', ')}`));
