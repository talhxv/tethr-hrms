import { loadConfig } from './config.schema';

const validEnv = {
  DATABASE_HOST: 'localhost',
  DATABASE_USER: 'hrms',
  DATABASE_PASSWORD: 'hrms',
  DATABASE_NAME: 'hrms',
  JWT_SECRET: 'a'.repeat(32),
};

describe('loadConfig', () => {
  it('parses a valid environment and applies defaults', () => {
    const config = loadConfig(validEnv as NodeJS.ProcessEnv);
    expect(config.PORT).toBe(3000);
    expect(config.NODE_ENV).toBe('development');
    expect(config.DATABASE_PORT).toBe(5432);
    // Small by default: the hosted pooler's connection cap is shared by every API copy.
    expect(config.DATABASE_POOL_MAX).toBe(5);
    expect(config.DATABASE_POOL_IDLE_TIMEOUT_MS).toBe(10000);
  });

  it('reads an explicit connection pool size', () => {
    const config = loadConfig({ ...validEnv, DATABASE_POOL_MAX: '3' } as NodeJS.ProcessEnv);
    expect(config.DATABASE_POOL_MAX).toBe(3);
  });

  it('fails fast when a required variable is missing', () => {
    const { JWT_SECRET: _jwtSecret, ...withoutSecret } = validEnv;
    expect(() => loadConfig(withoutSecret as NodeJS.ProcessEnv)).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('requires CORS_ORIGINS in production and parses it into a trimmed list', () => {
    const production = {
      ...validEnv,
      NODE_ENV: 'production',
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'key',
    };
    expect(() => loadConfig(production as NodeJS.ProcessEnv)).toThrow(/CORS_ORIGINS/);
    const config = loadConfig({
      ...production,
      CORS_ORIGINS: ' https://hrms.example.com/ ,https://admin.example.com',
    } as NodeJS.ProcessEnv);
    expect(config.CORS_ORIGINS).toEqual(['https://hrms.example.com', 'https://admin.example.com']);
  });

  it('leaves CORS_ORIGINS unset in development', () => {
    expect(loadConfig(validEnv as NodeJS.ProcessEnv).CORS_ORIGINS).toBeUndefined();
  });

  it('refuses to boot production with DATABASE_SYNCHRONIZE enabled', () => {
    const production = {
      ...validEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://hrms.example.com',
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'key',
      DATABASE_SYNCHRONIZE: 'true',
    };
    expect(() => loadConfig(production as NodeJS.ProcessEnv)).toThrow(/DATABASE_SYNCHRONIZE/);
  });

  it('allows production with DATABASE_SYNCHRONIZE off', () => {
    const production = {
      ...validEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://hrms.example.com',
      STORAGE_DRIVER: 'supabase',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'key',
      DATABASE_SYNCHRONIZE: 'false',
    };
    expect(loadConfig(production as NodeJS.ProcessEnv).DATABASE_SYNCHRONIZE).toBe(false);
  });

  it('rejects a too-short JWT secret', () => {
    expect(() => loadConfig({ ...validEnv, JWT_SECRET: 'short' } as NodeJS.ProcessEnv)).toThrow(
      /JWT_SECRET/,
    );
  });

  it("parses booleans correctly — 'false' is false, not truthy", () => {
    const config = loadConfig({
      ...validEnv,
      DATABASE_SYNCHRONIZE: 'false',
      DATABASE_LOGGING: 'true',
    } as NodeJS.ProcessEnv);
    expect(config.DATABASE_SYNCHRONIZE).toBe(false);
    expect(config.DATABASE_LOGGING).toBe(true);
  });
});
