import bcrypt from 'bcrypt';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { AUTH_COOKIE_NAME, requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { UserModel } from '../models/index.js';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export function createAuthRouter(): Router {
  const router = Router();
  const env = getEnv();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.LOGIN_RATE_LIMIT_MAX ?? (env.NODE_ENV === 'test' ? 100 : 20),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many login attempts. Please try again later.',
      },
    },
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.parse(req.body);
      const email = parsed.email.toLowerCase();

      const user = await UserModel.findOne({ email }).lean();
      if (!user || !user.isActive) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const validPassword = await bcrypt.compare(parsed.password, user.passwordHash);
      if (!validPassword) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const token = jwt.sign(
        {
          sub: user._id.toString(),
          role: user.role,
          companyId: user.companyId ? user.companyId.toString() : null,
        },
        env.JWT_SECRET,
        { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] },
      );

      res.cookie(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production',
        path: '/',
        maxAge: 24 * 60 * 60 * 1000,
      });

      res.status(200).json({
        user: {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          role: user.role,
          companyId: user.companyId ? user.companyId.toString() : null,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
    });
    res.status(200).json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  router.get('/admin-check', requireAuth, requireRole('admin'), (req, res) => {
    res.status(200).json({ ok: true, role: req.user?.role });
  });

  router.get(
    '/officer-check',
    requireAuth,
    requireRole('l1_officer', 'l2_officer', 'l3_officer'),
    (req, res) => {
      res.status(200).json({ ok: true, role: req.user?.role });
    },
  );

  return router;
}
