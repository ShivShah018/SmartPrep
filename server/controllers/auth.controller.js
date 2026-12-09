import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { db } from '../config/database.js';
import { config } from '../config.js';
import { AppError } from '../utils/errors.js';
import {
  createAuthToken,
  hashPassword,
  normalizeEmail,
  verifyPassword,
} from '../services/auth.service.js';

const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .email('Enter a valid email address.')
  .transform(normalizeEmail);

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be 128 characters or fewer.');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().max(80).optional().default(''),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

function publicUser(user) {
  return { id: user.id, email: user.email, name: user.name || '' };
}

export async function register(req, res, next) {
  try {
    const { email, password, name } = req.body;

    const existing = await db.getUserByEmail(email);
    if (existing) throw new AppError('An account with this email already exists.', 409);

    const user = await db.createUser({
      id: uuidv4(),
      email,
      name,
      passwordHash: await hashPassword(password),
    });

    if (config.legacyOwnerEmail && config.legacyOwnerEmail === email) {
      await db.claimLegacyData(user.id);
    }

    const token = createAuthToken(user);
    res.status(201).json({
      success: true,
      data: { token, user: publicUser(user) },
    });
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY') {
      return next(new AppError('An account with this email already exists.', 409));
    }
    next(err);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    const user = await db.getUserByEmail(email);
    const valid = user ? await verifyPassword(password, user.password_hash) : false;

    if (!user || !valid) {
      throw new AppError('Invalid email or password.', 401);
    }

    const token = createAuthToken(user);
    res.json({
      success: true,
      data: { token, user: publicUser(user) },
    });
  } catch (err) {
    next(err);
  }
}

export async function me(req, res, next) {
  try {
    const user = await db.getUserById(req.user.id);
    if (!user) throw new AppError('Account no longer exists.', 401);
    res.json({ success: true, data: { user: publicUser(user) } });
  } catch (err) {
    next(err);
  }
}
