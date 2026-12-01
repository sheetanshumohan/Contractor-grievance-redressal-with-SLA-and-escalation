import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27017/grievance_portal?replicaSet=rs0'),
  JWT_SECRET: z.string().min(8).default('dev-only-jwt-secret-change-me'),
  JWT_EXPIRES_IN: z.string().default('1d'),
  DEV_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  TZ: z.string().default('Asia/Kolkata'),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://localhost:5173'),
  CLOCK_CACHE_TTL_MS: z.coerce.number().int().min(0).max(1000).default(1000),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function getEnv(): EnvConfig {
  if (!cachedEnv) {
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
