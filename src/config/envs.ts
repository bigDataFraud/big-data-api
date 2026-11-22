import 'dotenv/config';
import Joi from 'joi';

interface EnvVars {
  DATABASE_URL: string;
  JWT_SECRET: string;
  JWT_TTL_SECONDS: number;
  ML_PREDICT_URL: string;
  CORS_ORIGINS: string;
  PORT: number;
  WORKER_ENABLED: boolean;
  WORKER_CONCURRENCY: number;
}

const envsSchema = Joi.object<EnvVars>({
  DATABASE_URL: Joi.string().required(),
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_TTL_SECONDS: Joi.number().integer().min(60).max(86400).default(900),
  ML_PREDICT_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .required(),
  CORS_ORIGINS: Joi.string().default('http://localhost:3001'),
  PORT: Joi.number().port().default(3000),
  WORKER_ENABLED: Joi.boolean().default(true),
  WORKER_CONCURRENCY: Joi.number().integer().min(1).max(8).default(4),
}).unknown(true);

const { error, value: envVars } = envsSchema.validate(process.env);

if (error) {
  throw new Error(error.message);
}

export const envs = {
  databaseUrl: envVars.DATABASE_URL,
  jwtSecret: envVars.JWT_SECRET,
  jwtTtlSeconds: envVars.JWT_TTL_SECONDS,
  mlPredictUrl: envVars.ML_PREDICT_URL,
  corsOrigins: envVars.CORS_ORIGINS.split(',').map((s: string) => s.trim()),
  port: envVars.PORT,
  workerEnabled: envVars.WORKER_ENABLED,
  workerConcurrency: envVars.WORKER_CONCURRENCY,
};
