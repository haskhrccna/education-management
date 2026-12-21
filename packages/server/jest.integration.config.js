/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__integration__/**/*.itest.ts'],
  moduleNameMapper: {
    '^@edu/shared$': '<rootDir>/../shared/src/index.ts',
    '^@quran-review/shared$': '<rootDir>/../shared/src/index.ts',
  },
  setupFiles: ['<rootDir>/src/__integration__/env.ts', '<rootDir>/src/__integration__/setup-mushaf-assets.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/__integration__/teardown.ts'],
  globalSetup: '<rootDir>/src/__integration__/global-setup.ts',
  testTimeout: 30000,
  maxWorkers: 1,
};
