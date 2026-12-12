import { Schema, model } from 'mongoose';

const adminBootstrapStateSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    initialBootstrapCompletedAt: { type: Date },
    initialAdminId: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
    lastProvisionedAt: { type: Date, required: true },
    lastProvisionedAdminId: { type: Schema.Types.ObjectId, ref: 'AdminUser', required: true },
    lastMode: { type: String, enum: ['bootstrap', 'recovery'], required: true },
  },
  { timestamps: true, collection: 'admin_bootstrap_state' },
);

export const AdminBootstrapState = model('AdminBootstrapState', adminBootstrapStateSchema);
