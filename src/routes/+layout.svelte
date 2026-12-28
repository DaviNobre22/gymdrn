<script lang="ts">
import './layout.css';
import { i18n } from '#lib/i18n/index.svelte.ts';
import { theme } from '#lib/theme.svelte.ts';
import TabBar from '#lib/ui/TabBar.svelte';
import type { LayoutProps } from './$types';

let { children }: LayoutProps = $props();

$effect(() => {
	const scheme = matchMedia('(prefers-color-scheme: dark)');
	const onSchemeChange = () => theme.sync();
	const onLanguageChange = () => {
		void i18n.sync();
	};

	theme.sync();
	scheme.addEventListener('change', onSchemeChange);
	window.addEventListener('languagechange', onLanguageChange);

	return () => {
		scheme.removeEventListener('change', onSchemeChange);
		window.removeEventListener('languagechange', onLanguageChange);
	};
});
</script>

{@render children()}
<TabBar />
