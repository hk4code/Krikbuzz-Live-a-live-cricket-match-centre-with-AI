import 'dotenv/config';

export const env = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz',
  jwtSecret: process.env.JWT_SECRET || 'dev-placeholder-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@krikbuzz.demo',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminName: process.env.ADMIN_NAME || 'Demo Admin',
  fanEmail: process.env.FAN_EMAIL || 'fan@krikbuzz.demo',
  fanPassword: process.env.FAN_PASSWORD || '',
  fanName: process.env.FAN_NAME || 'Demo Fan',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  llmRpmLimit: Number(process.env.LLM_RPM_LIMIT) || 10,
  llmRpdLimit: Number(process.env.LLM_RPD_LIMIT) || 200,
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS) || 3000,
  redisUrl: process.env.REDIS_URL || '',
};
