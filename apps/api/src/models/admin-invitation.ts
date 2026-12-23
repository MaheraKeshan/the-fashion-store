import { Schema, model } from 'mongoose';

const adminInvitationSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    tokenHash: { type: String, required: true, unique: true, select: false },
    invitedByUserId: { type: Schema.Types.ObjectId, ref: 'AdminUser', required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'revoked'],
      required: true,
      default: 'pending',
    },
    expiresAt: { type: Date, required: true, expires: 0 },
    acceptedAt: { type: Date, default: null },
    acceptedUserId: { type: Schema.Types.ObjectId, ref: 'AdminUser', default: null },
    revokedAt: { type: Date, default: null },
    revokedByUserId: { type: Schema.Types.ObjectId, ref: 'AdminUser', default: null },
    encryptedToken: { type: String, select: false, default: null },
    deliveryStatus: {
      type: String,
      enum: ['queued', 'delivering', 'delivered', 'retry_scheduled', 'failed'],
      required: true,
      default: 'queued',
    },
    deliveryAttempts: { type: Number, required: true, default: 0 },
    deliveryNextAttemptAt: { type: Date, default: null },
    deliveryLastAttemptAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    deliveryLastError: { type: String, default: null },
    deliveryClaimedAt: { type: Date, default: null },
    deliveryClaimId: { type: String, default: null },
  },
  { timestamps: true, collection: 'admin_invitations' },
);

adminInvitationSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'pending' },
  },
);

adminInvitationSchema.index(
  { deliveryStatus: 1, deliveryNextAttemptAt: 1, deliveryClaimedAt: 1 },
  { partialFilterExpression: { status: 'pending' } },
);

adminInvitationSchema.index({ createdAt: -1, _id: -1 });

export const AdminInvitation = model('AdminInvitation', adminInvitationSchema);
