module.exports = {
  preset: 'jest-expo/ios',
  testMatch: ['<rootDir>/test/**/*.test.tsx'],
  modulePaths: ['<rootDir>/node_modules'],
  moduleNameMapper: { '^@open-wagon/shared/(.*)$': '<rootDir>/../shared/$1' },
}
