import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import type { UserRole } from '../../shared/types.js';

export interface TokenPayload {
  userId: number;
  username: string;
  role: UserRole;
  tokenVersion: number;
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  return bcrypt.compareSync(plain, hash);
}

export function signAuthToken(payload: TokenPayload, secret: string): string {
  return jwt.sign(payload, secret, { expiresIn: '7d' });
}

export function verifyAuthToken(token: string, secret: string): TokenPayload {
  const decoded = jwt.verify(token, secret) as TokenPayload;
  if (!decoded || typeof decoded.userId !== 'number' || !decoded.role) {
    throw new Error('Invalid token payload');
  }
  return decoded;
}
