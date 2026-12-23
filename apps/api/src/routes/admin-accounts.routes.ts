import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import { ZodError } from 'zod';
import { createRateLimitStore } from '../config/rate-limit-store.js';
import { getAdminContext, requireAdmin, requireSameOrigin } from '../middleware/admin-auth.js';
import {
  adminAccountIdSchema,
  createAdminInvitationSchema,
  listAdminInvitationsQuerySchema,
} from '../schemas/admin-auth.js';
import {
  activateAdminAccount,
  createAdminInvitation,
  deactivateAdminAccount,
  listAdminAccounts,
  listAdminInvitations,
  revokeAdminInvitation,
} from '../services/admin-accounts.service.js';

export const adminAccountsRouter = Router();

const adminInvitationCreateRateLimit = rateLimit({
  store: createRateLimitStore('admin-invitation-create'),
  windowMs: 15 * 60 * 1000,
  limit: 20,
  passOnStoreError: false,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many administrator invitation attempts. Please wait and try again.',
  },
});

const adminAccountMutationRateLimit = rateLimit({
  store: createRateLimitStore('admin-account-mutation'),
  windowMs: 15 * 60 * 1000,
  limit: 30,
  passOnStoreError: false,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many administrator account updates. Please wait and try again.',
  },
});

adminAccountsRouter.get('/', requireAdmin, async (_req, res, next) => {
  try {
    const accounts = await listAdminAccounts();
    res.status(200).json({ success: true, data: { accounts } });
  } catch (error) {
    next(error);
  }
});

adminAccountsRouter.get('/invitations', requireAdmin, async (req, res, next) => {
  try {
    const query = listAdminInvitationsQuerySchema.parse(req.query);
    const result = await listAdminInvitations(query);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error instanceof ZodError) {
      res.status(400).json({
        success: false,
        message: 'Invalid invitation list query.',
        errors: error.issues,
      });
      return;
    }
    next(error);
  }
});

adminAccountsRouter.post(
  '/invitations',
  requireSameOrigin,
  requireAdmin,
  adminInvitationCreateRateLimit,
  async (req, res, next) => {
    try {
      const input = createAdminInvitationSchema.parse(req.body);
      const invitation = await createAdminInvitation(getAdminContext(res).actor.id, input.email);
      res.status(201).json({ success: true, data: { invitation } });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          message: 'Enter a valid email address.',
          errors: error.issues,
        });
        return;
      }
      next(error);
    }
  },
);

adminAccountsRouter.post(
  '/invitations/:id/revoke',
  requireSameOrigin,
  requireAdmin,
  adminAccountMutationRateLimit,
  async (req, res, next) => {
    try {
      const invitationId = adminAccountIdSchema.parse(req.params.id);
      const invitation = await revokeAdminInvitation(getAdminContext(res).actor.id, invitationId);
      res.status(200).json({ success: true, data: { invitation } });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          message: 'Invalid administrator invitation identifier.',
          errors: error.issues,
        });
        return;
      }
      next(error);
    }
  },
);

adminAccountsRouter.patch(
  '/:id/activate',
  requireSameOrigin,
  requireAdmin,
  adminAccountMutationRateLimit,
  async (req, res, next) => {
    try {
      const targetId = adminAccountIdSchema.parse(req.params.id);
      const account = await activateAdminAccount(getAdminContext(res).actor.id, targetId);
      res.status(200).json({ success: true, data: { account } });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          message: 'Invalid administrator account identifier.',
          errors: error.issues,
        });
        return;
      }
      next(error);
    }
  },
);

adminAccountsRouter.patch(
  '/:id/deactivate',
  requireSameOrigin,
  requireAdmin,
  adminAccountMutationRateLimit,
  async (req, res, next) => {
    try {
      const targetId = adminAccountIdSchema.parse(req.params.id);
      const account = await deactivateAdminAccount(getAdminContext(res).actor.id, targetId);
      res.status(200).json({ success: true, data: { account } });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          message: 'Invalid administrator account identifier.',
          errors: error.issues,
        });
        return;
      }
      next(error);
    }
  },
);

adminAccountsRouter.post(
  '/invitations/:id/revoke',
  requireSameOrigin,
  requireAdmin,
  adminAccountMutationRateLimit,
  async (req, res, next) => {
    try {
      const invitationId = adminAccountIdSchema.parse(req.params.id);
      const invitation = await revokeAdminInvitation(getAdminContext(res).actor.id, invitationId);
      res.status(200).json({ success: true, data: { invitation } });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          message: 'Invalid administrator invitation identifier.',
          errors: error.issues,
        });
        return;
      }
      next(error);
    }
  },
);
