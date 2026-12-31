const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  sessionVersion: { type: Number, default: 0 },
  passwordHash: { type: String, required: true, select: false },
  github: {
    connected: { type: Boolean, default: false },
    method: { type: String, enum: ['oauth', 'pat', null], default: null },
    login: { type: String },
    accountId: { type: String },
    avatarUrl: { type: String },
    tokenCipher: { type: String, select: false },
    tokenSuffix: { type: String, default: null },
    scopes: [{ type: String }],
    connectedAt: { type: Date },
  },
}, { timestamps: true, toJSON: { virtuals: false }, toObject: { virtuals: false } });

userSchema.methods.toClient = function toClient() {
  return {
    id: String(this._id),
    name: this.name,
    email: this.email,
    github: {
      connected: Boolean(this.github && this.github.connected),
      method: (this.github && this.github.method) || null,
      login: (this.github && this.github.login) || null,
      avatarUrl: (this.github && this.github.avatarUrl) || null,
      tokenSuffix: (this.github && this.github.tokenSuffix) || null,
      connectedAt: (this.github && this.github.connectedAt) || null,
    },
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('User', userSchema);
