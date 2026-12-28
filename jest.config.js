module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // Mirror the tsconfig `paths` aliases; Jest's resolver does not read them.
  moduleNameMapper: {
    // Style and asset imports are handled by the bundler, not by Jest.
    '\\.svg\\?react$': '<rootDir>/tests/setup/svgReactMock.js',
    '\\.(css|scss|sass|less)$': '<rootDir>/tests/setup/styleMock.js',
    '\\.(svg|png|jpe?g|gif|webp|ico|bmp|woff2?|ttf|eot)$': '<rootDir>/tests/setup/styleMock.js',
    '^widgets/(.*)$': '<rootDir>/widgets/$1',
    '^resources/(.*)$': '<rootDir>/resources/$1',
    '^~resources/(.*)$': '<rootDir>/resources/$1',
    '^src/(.*)$': '<rootDir>/src/$1',
    '^common/(.*)$': '<rootDir>/common/$1',
    '^wasm/(.*)$': '<rootDir>/wasm/$1',
  },
  setupFiles: [
    // Crypto module is not stable in the node version we use, nor can we use the browser.
    '<rootDir>/tests/setup/jest.crypto.js',
  ],
};
