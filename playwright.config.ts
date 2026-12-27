import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	forbidOnly: !!process.env.CI,
	// Measurements must not compete with each other for the CPU.
	workers: 1,
	use: { ...devices['Pixel 7'], channel: 'chrome', baseURL: 'http://localhost:4173' },
	webServer: { command: 'bun run preview', url: 'http://localhost:4173/api/health' },
});
