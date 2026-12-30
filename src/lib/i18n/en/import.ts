const numberFormat = new Intl.NumberFormat('en-US');
const fmt = (count: number) => numberFormat.format(count);

export const importMessages = {
	title: 'Import from Hevy',
	settingsBack: 'Settings',
	intro: 'Bring your past workouts here, so your last numbers, charts and records are ready.',
	howToTitle: 'Get the file in Hevy',
	steps: [
		'Profile, then Settings',
		'Export & Import Data',
		'Export Data, then Export Workouts',
	] as readonly string[],
	chooseFile: 'Choose file',
	chooseAnother: 'Choose another file',
	reassurance: 'You see everything before it is saved. Works with no signal.',
	errors: {
		notHevy:
			'This isn’t a Hevy workouts file. In Hevy, choose Export Workouts, not Export Measurements. Nothing was saved.',
		empty: 'This file has no workouts to import. Nothing was saved.',
		date: 'We couldn’t read the dates in this file. Set Hevy to English or Portuguese and export it again. Nothing was saved.',
		broken: 'This file is damaged or incomplete. Export it again in Hevy. Nothing was saved.',
		openFailed: 'Couldn’t open this file. Try again. Nothing was saved.',
	},
	reviewTitle: 'Check your import',
	formatCount: fmt,
	workoutsLabel: (count: number): string => (count === 1 ? 'workout' : 'workouts'),
	setsLabel: (count: number): string => (count === 1 ? 'set' : 'sets'),
	exercisesLabel: (count: number): string => (count === 1 ? 'exercise' : 'exercises'),
	alreadyInApp: (count: number) =>
		count === 1
			? '1 workout in this file is already in gymdrn.'
			: `${fmt(count)} workouts in this file are already in gymdrn.`,
	groups: {
		own: {
			title: (count: number) => `Added as your own exercises · ${fmt(count)}`,
			hint: 'We couldn’t find a sure match in our library. Tap one to choose it.',
		},
		matched: {
			title: (count: number) => `Matched to our library · ${fmt(count)}`,
			hint: 'Tap one if it is wrong.',
		},
		alreadyOwn: {
			title: (count: number) => `Already your own exercises · ${fmt(count)}`,
			hint: 'Tap one if it is wrong.',
		},
	},
	yourOwn: 'Your own exercise',
	sameName: 'Same name in Hevy',
	hevyName: (name: string) => `Hevy: ${name}`,
	setCount: (count: number) => (count === 1 ? '1 set' : `${fmt(count)} sets`),
	showAll: (count: number) => `Show all ${fmt(count)}`,
	someStays: 'Some details stay in Hevy. They are listed at the end.',
	staysTitle: 'Stays in Hevy',
	left: {
		warmups: (count: number) => (count === 1 ? '1 warm-up set' : `${fmt(count)} warm-up sets`),
		notes: (count: number) => (count === 1 ? '1 exercise note' : `${fmt(count)} exercise notes`),
		descriptions: (count: number) =>
			count === 1 ? '1 workout description' : `${fmt(count)} workout descriptions`,
		supersets: (count: number) =>
			count === 1
				? 'Supersets on 1 exercise. Its sets are kept.'
				: `Supersets on ${fmt(count)} exercises. Their sets are kept.`,
		efforts: (count: number) =>
			count === 1
				? 'The effort (RPE) of 1 set. The sets are kept.'
				: `The effort (RPE) of ${fmt(count)} sets. The sets are kept.`,
		distances: (count: number) =>
			count === 1
				? 'The distance of 1 set. The sets are kept.'
				: `The distance of ${fmt(count)} sets. The sets are kept.`,
		sets: (count: number) =>
			count === 1 ? '1 set with no reps or time' : `${fmt(count)} sets with no reps or time`,
		weights: (count: number) =>
			count === 1
				? 'The weight of 1 timed set. Its time is kept.'
				: `The weight of ${fmt(count)} timed sets. Their time is kept.`,
		times: (count: number) =>
			count === 1
				? 'The time of 1 set with reps. Its reps are kept.'
				: `The time of ${fmt(count)} sets with reps. Their reps are kept.`,
	},
	cantUndo: 'An import can’t be undone.',
	importButton: (count: number) =>
		count === 1 ? 'Import 1 workout' : `Import ${fmt(count)} workouts`,
	importing: 'Importing…',
	saveFailed:
		'Couldn’t save the import. Nothing was added. Check the free space on this phone and try again.',
	sheet: {
		setsInHevy: (count: number) => (count === 1 ? '1 set in Hevy' : `${fmt(count)} sets in Hevy`),
		keepOwn: 'Keep as my own exercise',
		keepOwnHint: 'Same name as in Hevy',
		searchLibrary: 'Search the library',
		searchLabel: 'Search exercises',
		moreResults: 'Type more to see others.',
		noResults: 'No exercises found.',
		back: 'Back',
		done: 'Done',
	},
	doneTitle: (count: number) => (count === 1 ? '1 workout added' : `${fmt(count)} workouts added`),
	savedOnPhone: 'They are saved on this phone.',
	backupCatchesUp: 'Your backup catches up when there is signal.',
	seeHistory: 'See history',
	nothingNewTitle: 'Nothing new',
	allAlreadyIn: (count: number) =>
		count === 1
			? 'The workout in this file is already in gymdrn. Nothing was changed.'
			: `All ${fmt(count)} workouts in this file are already in gymdrn. Nothing was changed.`,
};
