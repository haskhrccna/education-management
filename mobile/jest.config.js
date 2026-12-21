module.exports = {
  roots: ['<rootDir>/modules'],
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      { tsconfig: { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', isolatedModules: true } },
    ],
  },
};
