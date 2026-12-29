import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	forbidOnly: !!process.env.CI,
	// Measurements must not compete with each other for the CPU: CI splits the tests across
	// machines (--shard), never within one. fullyParallel lets it split inside a file too.
	workers: 1,
	fullyParallel: true,
	use: { ...devices['Pixel 7'], channel: 'chrome', baseURL: 'http://localhost:4173' },
	webServer: { command: 'bun run preview', url: 'http://localhost:4173/api/health' },
});
