import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import { ZodError } from 'zod';
import { createRateLimitStore } from '../config/rate-limit-store.js';
import { requireAdmin, getAdminContext, requireSameOrigin } from '../middleware/admin-auth.js';
import { acceptAdminInvitationSchema, adminLoginSchema } from '../schemas/admin-auth.js';
import { acceptAdminInvitation } from '../services/admin-accounts.service.js';
import { createAdminSession, revokeAdminSession } from '../services/admin-auth.service.js';
import { clearAdminSessionCookie, setAdminSessionCookie } from '../utils/admin-session-cookie.js';

export const adminAuthRouter = Router();

const adminLoginRateLimit = rateLimit({
  store: createRateLimitStore('admin-login'),
  windowMs: 15 * 60 * 1000,
  limit: 5,
  passOnStoreError: false,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many sign-in attempts. Please wait and try again.',
  },
});

const adminInvitationAcceptRateLimit = rateLimit({
  store: createRateLimitStore('admin-invitation-accept'),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  passOnStoreError: false,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many invitation acceptance attempts. Please wait and try again.',
  },
});

adminAuthRouter.post('/login', requireSameOrigin, adminLoginRateLimit, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const input = adminLoginSchema.parse(req.body);
    const session = await createAdminSession(input.email, input.password);
    setAdminSessionCookie(res, session.token);
    res.status(200).json({
      success: true,
      data: { user: session.user, csrfToken: session.csrfToken, expiresAt: session.expiresAt },
    });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({
        success: false,
        message: 'Enter a valid email address and password.',
        errors: error.issues,
      });
      return;
    }
    next(error);
  }
});

adminAuthRouter.get('/session', requireAdmin, (_req, res) => {
  const { actor, csrfToken, expiresAt } = getAdminContext(res);
  res.status(200).json({
    success: true,
    data: {
      user: { email: actor.email, role: actor.role },
      csrfToken,
      expiresAt,
    },
  });
});

adminAuthRouter.post('/logout', requireAdmin, async (_req, res, next) => {
  try {
    await revokeAdminSession(getAdminContext(res));
    clearAdminSessionCookie(res);
    res.status(200).json({ success: true, data: { signedOut: true } });
  } catch (error) {
    next(error);
  }
});

adminAuthRouter.post(
  '/invitations/accept',
  requireSameOrigin,
  adminInvitationAcceptRateLimit,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const input = acceptAdminInvitationSchema.parse(req.body);
      const account = await acceptAdminInvitation(input.token, input.email, input.password);
      res.status(201).json({ success: true, data: { account } });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          message: 'Enter a valid invitation token, email address, and password.',
          errors: error.issues,
        });
        return;
      }
      next(error);
    }
  },
);
