import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';
import './env';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  HOST: z.string().min(1).default('127.0.0.1'),
  DATA_DIR: z.string().min(1).default('./data'),
  DATABASE_PATH: z.string().min(1).optional(),
  ROUTIFY_USER_ID: z.string().min(1).max(100).default('traveler-01'),
  CORS_ORIGIN: z.string().default(''),
  DIST_DIR: z.string().min(1).default('./dist'),
});

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  dataDir: string;
  databasePath: string;
  userId: string;
  corsOrigins: string[];
  distDir: string;
  serviceVersion: string;
  actionTtlMs: number;
  maxActionLogPerUser: number;
}

export const SERVICE_VERSION = '0.1.0';

function parseCorsOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const env = parsed.data;
  const dataDir = path.resolve(process.cwd(), env.DATA_DIR);
  const databasePath = env.DATABASE_PATH
    ? env.DATABASE_PATH === ':memory:'
      ? ':memory:'
      : path.resolve(process.cwd(), env.DATABASE_PATH)
    : path.join(dataDir, 'routify.sqlite');

  const config: AppConfig = {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    host: env.HOST,
    dataDir,
    databasePath,
    userId: env.ROUTIFY_USER_ID,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGIN),
    distDir: path.resolve(process.cwd(), env.DIST_DIR),
    serviceVersion: SERVICE_VERSION,
    actionTtlMs: 7 * 24 * 60 * 60 * 1000,
    maxActionLogPerUser: 5000,
    ...overrides,
  };

  return config;
}
