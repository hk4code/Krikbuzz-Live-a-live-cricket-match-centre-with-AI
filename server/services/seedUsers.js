import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { env } from '../config/env.js';

const BCRYPT_ROUNDS = 10;

async function upsertUser({ email, password, name, role }) {
  if (!email || !password) return null;
  const normalized = email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalized });
  if (existing) return existing;

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  return User.create({
    email: normalized,
    name: (name || role).trim(),
    passwordHash,
    role,
  });
}

export async function seedDemoUsers(config = env) {
  const seeded = [];
  if (config.adminEmail && config.adminPassword) {
    const admin = await upsertUser({
      email: config.adminEmail,
      password: config.adminPassword,
      name: config.adminName || 'Demo Admin',
      role: 'admin',
    });
    if (admin) seeded.push(admin.toPublicJSON());
  }
  if (config.fanEmail && config.fanPassword) {
    const fan = await upsertUser({
      email: config.fanEmail,
      password: config.fanPassword,
      name: config.fanName || 'Demo Fan',
      role: 'fan',
    });
    if (fan) seeded.push(fan.toPublicJSON());
  }
  return seeded;
}
